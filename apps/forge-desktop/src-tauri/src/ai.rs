//! Intelligence Hub côté backend : le passage obligé de toute requête d'IA sur ordinateur.
//!
//! - **IA locale** (Ollama, llama.cpp) : adresses de cette machine uniquement, et seulement
//!   les chemins utiles (liste des modèles, conversation). La page ne peut pas s'en servir
//!   pour joindre autre chose.
//! - **IA distante** : la clé reste dans le trousseau du système ; elle est ajoutée ici, jamais
//!   dans la page. Le backend **revérifie** le contenu : un secret n'est jamais envoyé, et des
//!   données confidentielles ne partent qu'avec une autorisation de Forge Control (jeton à usage
//!   unique, ou demande dans une fenêtre du système). La page ne peut pas tricher en déclarant
//!   ses données « internes ».

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

use crate::control::{redact, Actor, Control, Refusal, Request};
use crate::secrets::{parse_ref, Vault};
use crate::storage::Store;

pub const SENSITIVITIES: [&str; 4] = ["public", "internal", "confidential", "secret"];
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

fn rank(level: &str) -> usize {
    SENSITIVITIES.iter().position(|s| *s == level).unwrap_or(1)
}

fn max_level<'a>(a: &'a str, b: &'a str) -> &'a str {
    if rank(b) > rank(a) {
        b
    } else {
        a
    }
}

// ---------------------------------------------------------------- Classification

fn personal_patterns() -> &'static [(Regex, &'static str)] {
    static P: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    P.get_or_init(|| {
        [
            (r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "adresse e-mail"),
            (r"(?:\+33|\b0)\s?[1-9](?:[\s.-]?\d{2}){4}\b", "numéro de téléphone"),
            (r"\+\d{1,3}[\s.-]?\d{2,4}(?:[\s.-]?\d{2,4}){2,4}\b", "numéro de téléphone"),
            (r"\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b", "IBAN"),
            (
                r"\b[12]\s?\d{2}\s?(?:0[1-9]|1[0-2])\s?(?:\d{2}|2[AB])\s?\d{3}\s?\d{3}(?:\s?\d{2})?\b",
                "numéro de sécurité sociale",
            ),
        ]
        .into_iter()
        .map(|(p, w)| (Regex::new(p).expect("motif valide"), w))
        .collect()
    })
}

fn has_card_number(text: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"\b(?:\d[ -]?){13,19}\b").expect("motif"));
    re.find_iter(text).any(|m| {
        let digits: Vec<u32> = m.as_str().chars().filter_map(|c| c.to_digit(10)).collect();
        let sum: u32 = digits
            .iter()
            .rev()
            .enumerate()
            .map(|(i, &d)| {
                if i % 2 == 1 {
                    let x = d * 2;
                    if x > 9 {
                        x - 9
                    } else {
                        x
                    }
                } else {
                    d
                }
            })
            .sum();
        digits.len() >= 13 && sum.is_multiple_of(10)
    })
}

/// Mêmes règles que `intelligence/hub/src/classify.ts` : secret > donnée personnelle > le reste.
pub fn detect(text: &str) -> (&'static str, Vec<String>) {
    if redact(text) != text {
        return ("secret", vec!["secret détecté".into()]);
    }
    let mut reasons: Vec<String> = personal_patterns()
        .iter()
        .filter(|(re, _)| re.is_match(text))
        .map(|(_, what)| what.to_string())
        .collect();
    if has_card_number(text) {
        reasons.push("numéro de carte bancaire".into());
    }
    reasons.dedup();
    if reasons.is_empty() {
        ("public", reasons)
    } else {
        ("confidential", reasons)
    }
}

// ---------------------------------------------------------------- HTTP

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct HttpReply {
    pub status: u16,
    pub text: String,
}

pub trait Http: Send + Sync {
    fn send(
        &self,
        method: &str,
        url: &str,
        body: Option<&str>,
        bearer: Option<&str>,
    ) -> Result<HttpReply, String>;

    /// Un fichier de l'API de GitHub, de `max` octets au plus. La clé n'est pas donnée à l'adresse où GitHub renvoie.
    fn download(&self, _url: &str, _bearer: Option<&str>, _max: u64) -> Result<Vec<u8>, String> {
        Err("téléchargement non prévu".into())
    }
}

/// Client HTTP : sans intermédiaire pour la machine locale, proxy du système pour l'extérieur.
pub struct UreqHttp {
    local: ureq::Agent,
    remote: ureq::Agent,
}

impl UreqHttp {
    pub fn new() -> Self {
        let local = ureq::Agent::config_builder()
            .proxy(None)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(300)))
            .build()
            .into();
        let remote = ureq::Agent::config_builder()
            .proxy(ureq::Proxy::try_from_env())
            .http_status_as_error(false)
            .https_only(true)
            .timeout_global(Some(Duration::from_secs(120)))
            .build()
            .into();
        Self { local, remote }
    }
}

impl Default for UreqHttp {
    fn default() -> Self {
        Self::new()
    }
}

impl Http for UreqHttp {
    fn send(
        &self,
        method: &str,
        url: &str,
        body: Option<&str>,
        bearer: Option<&str>,
    ) -> Result<HttpReply, String> {
        let agent = if is_loopback(url) {
            &self.local
        } else {
            &self.remote
        };
        let auth = bearer.map(|k| format!("Bearer {k}"));
        let result = match method {
            "GET" => {
                let mut r = agent.get(url);
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.call()
            }
            "POST" => {
                let mut r = agent.post(url).header("Content-Type", "application/json");
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.send(body.unwrap_or("{}"))
            }
            other => return Err(format!("méthode non permise : {other}")),
        };
        // Le message d'erreur ne doit jamais contenir la clé.
        let mut resp = result.map_err(|e| redact(&e.to_string()))?;
        let status = resp.status().as_u16();
        let text = resp
            .body_mut()
            .with_config()
            .limit(MAX_BODY_BYTES as u64)
            .read_to_string()
            .map_err(|e| e.to_string())?;
        Ok(HttpReply { status, text })
    }

    fn download(&self, url: &str, bearer: Option<&str>, max: u64) -> Result<Vec<u8>, String> {
        let mut request = self
            .remote
            .get(url)
            .config()
            // Des dizaines de Mo, sur un réseau de téléphone.
            .timeout_global(Some(Duration::from_secs(900)))
            .redirect_auth_headers(ureq::config::RedirectAuthHeaders::Never)
            .build()
            .header("Accept", "application/octet-stream");
        if let Some(key) = bearer {
            request = request.header("Authorization", format!("Bearer {key}"));
        }
        let mut reply = request.call().map_err(|e| redact(&e.to_string()))?;
        if reply.status().as_u16() != 200 {
            return Err(format!("réponse {}", reply.status().as_u16()));
        }
        reply
            .body_mut()
            .with_config()
            .limit(max + 1)
            .read_to_vec()
            .map_err(|e| e.to_string())
    }
}

/// Vrai si l'adresse désigne cette machine (localhost, 127.0.0.1, [::1]).
pub fn is_loopback(url: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(/.*)?$").expect("motif")
    })
    .is_match(url)
}

// ---------------------------------------------------------------- IA locale

/// Adresses des moteurs locaux (variables FORGE_OLLAMA_URL et FORGE_LLAMACPP_URL, locales uniquement).
#[derive(Debug, Clone)]
pub struct LocalEngines {
    pub ollama: String,
    pub llamacpp: String,
}

impl LocalEngines {
    pub fn from_env() -> Self {
        let pick = |var: &str, default: &str| match std::env::var(var) {
            Ok(v) if is_loopback(&v) => v.trim_end_matches('/').to_string(),
            Ok(v) => {
                eprintln!("{var} ignorée : « {v} » n'est pas une adresse de cette machine");
                default.to_string()
            }
            Err(_) => default.to_string(),
        };
        Self {
            ollama: pick("FORGE_OLLAMA_URL", "http://127.0.0.1:11434"),
            llamacpp: pick("FORGE_LLAMACPP_URL", "http://127.0.0.1:8080"),
        }
    }
}

/// Seuls chemins joignables : version, liste des modèles, conversation.
pub const LOCAL_ROUTES: [(&str, &str); 5] = [
    ("GET", "/api/version"),
    ("GET", "/api/tags"),
    ("POST", "/api/chat"),
    ("GET", "/v1/models"),
    ("POST", "/v1/chat/completions"),
];

pub fn local_request(
    engines: &LocalEngines,
    http: &dyn Http,
    engine: &str,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<HttpReply, Refusal> {
    let base = match engine {
        "ollama" => &engines.ollama,
        "llamacpp" => &engines.llamacpp,
        other => return Err(Refusal::Invalid(format!("moteur local inconnu : {other}"))),
    };
    if !LOCAL_ROUTES.contains(&(method, path)) {
        return Err(Refusal::Denied(format!(
            "chemin non permis : {method} {path}"
        )));
    }
    if !is_loopback(base) {
        return Err(Refusal::Denied(
            "un moteur local doit être sur cette machine".into(),
        ));
    }
    let body = body.map(Value::to_string);
    if body.as_ref().is_some_and(|b| b.len() > MAX_BODY_BYTES) {
        return Err(Refusal::Invalid("demande trop volumineuse".into()));
    }
    http.send(method, &format!("{base}{path}"), body.as_deref(), None)
        .map_err(|e| Refusal::Internal(format!("moteur local injoignable : {e}")))
}

// ---------------------------------------------------------------- IA distante

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CloudCost {
    pub input: f64,
    pub output: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CloudModel {
    pub name: String,
    pub quality: u8,
    #[serde(rename = "contextTokens")]
    pub context_tokens: u32,
    #[serde(
        rename = "costPerMTokens",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub cost: Option<CloudCost>,
}

fn default_chat_path() -> String {
    "/v1/chat/completions".into()
}

/// Fournisseur distant compatible OpenAI. La clé n'est jamais ici : seulement sa référence.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct CloudProvider {
    pub id: String,
    pub label: String,
    #[serde(rename = "baseUrl")]
    pub base_url: String,
    #[serde(rename = "chatPath", default = "default_chat_path")]
    pub chat_path: String,
    #[serde(rename = "secretRef")]
    pub secret_ref: String,
    pub models: Vec<CloudModel>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CloudProviderView {
    #[serde(flatten)]
    pub provider: CloudProvider,
    #[serde(rename = "hasKey")]
    pub has_key: bool,
}

pub fn validate_provider(p: &CloudProvider, brand: &str) -> Result<(), Refusal> {
    let bad = |m: &str| Err(Refusal::Invalid(m.to_string()));
    static ID: OnceLock<Regex> = OnceLock::new();
    if !ID
        .get_or_init(|| Regex::new(r"^[a-z][a-z0-9-]{1,30}$").expect("motif"))
        .is_match(&p.id)
        || p.id == "ollama"
        || p.id == "llamacpp"
    {
        return bad("identifiant de fournisseur non valable");
    }
    if p.label.trim().is_empty() || p.label.len() > 60 {
        return bad("nom de fournisseur non valable");
    }
    let https = p.base_url.starts_with("https://") && !p.base_url.contains('@');
    if !https && !(cfg!(test) && is_loopback(&p.base_url)) {
        return bad("une IA distante doit être jointe en HTTPS");
    }
    if !p.chat_path.starts_with('/') || p.chat_path.contains("..") || p.chat_path.len() > 100 {
        return bad("chemin de conversation non valable");
    }
    parse_ref(&p.secret_ref, brand).map_err(Refusal::Invalid)?;
    if p.models.is_empty() || p.models.len() > 50 {
        return bad("déclare entre 1 et 50 modèles");
    }
    for m in &p.models {
        if m.name.trim().is_empty()
            || m.name.len() > 100
            || !(1..=5).contains(&m.quality)
            || m.context_tokens == 0
        {
            return bad("modèle déclaré non valable");
        }
    }
    Ok(())
}

pub fn cloud_list(store: &Store, vault: &dyn Vault) -> Result<Vec<CloudProviderView>, Refusal> {
    let raw: Vec<String> = store
        .with(|c| {
            let mut stmt = c.prepare("SELECT json FROM ai_cloud ORDER BY id")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.collect()
        })
        .map_err(Refusal::Internal)?;
    Ok(raw
        .iter()
        .filter_map(|j| serde_json::from_str::<CloudProvider>(j).ok())
        .map(|provider| CloudProviderView {
            has_key: vault.exists(&provider.secret_ref).unwrap_or(false),
            provider,
        })
        .collect())
}

fn cloud_get(store: &Store, id: &str) -> Result<CloudProvider, Refusal> {
    use rusqlite::OptionalExtension;
    let json = store
        .with(|c| {
            c.query_row("SELECT json FROM ai_cloud WHERE id = ?1", [id], |r| {
                r.get::<_, String>(0)
            })
            .optional()
        })
        .map_err(Refusal::Internal)?
        .ok_or_else(|| Refusal::Invalid(format!("fournisseur d'IA inconnu : {id}")))?;
    serde_json::from_str(&json).map_err(|e| Refusal::Internal(e.to_string()))
}

pub fn cloud_save(
    store: &Store,
    control: &Control,
    actor: &Actor,
    brand: &str,
    p: &CloudProvider,
) -> Result<(), Refusal> {
    validate_provider(p, brand)?;
    control.run(
        actor,
        &Request {
            kind: "project.edit".into(),
            target: format!("ia:{}", p.id),
            reason: format!("Configurer l’IA distante « {} » ({})", p.label, p.base_url),
            details: Some(
                json!({ "modèles": p.models.iter().map(|m| m.name.clone()).collect::<Vec<_>>() }),
            ),
        },
    )?;
    let json = serde_json::to_string(p).map_err(|e| Refusal::Internal(e.to_string()))?;
    store
        .with(|c| {
            c.execute(
                "INSERT INTO ai_cloud (id, json) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET json = excluded.json",
                [&p.id, &json],
            )
        })
        .map_err(Refusal::Internal)?;
    control.append(
        "ai.cloud.configured",
        &actor.label(),
        None,
        Some(&p.id),
        Some(&p.base_url),
    )?;
    Ok(())
}

pub fn cloud_remove(
    store: &Store,
    control: &Control,
    actor: &Actor,
    id: &str,
) -> Result<(), Refusal> {
    let p = cloud_get(store, id)?;
    control.run(
        actor,
        &Request {
            kind: "fs.delete".into(),
            target: format!("ia:{id}"),
            reason: format!("Retirer l’IA distante « {} »", p.label),
            details: None,
        },
    )?;
    store
        .with(|c| c.execute("DELETE FROM ai_cloud WHERE id = ?1", [id]))
        .map_err(Refusal::Internal)?;
    control.append("ai.cloud.removed", &actor.label(), None, Some(id), None)?;
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CloudChat {
    pub provider: String,
    /// Corps « chat/completions » : seuls model, messages, max_tokens, temperature et response_format sont transmis.
    pub body: Value,
    #[serde(default)]
    pub grant: Option<String>,
    #[serde(default)]
    pub sensitivity: Option<String>,
}

/// Le texte des messages, tel qu'il partirait.
fn messages_text(body: &Value) -> Result<String, Refusal> {
    let messages = body
        .get("messages")
        .and_then(Value::as_array)
        .ok_or_else(|| Refusal::Invalid("messages manquants".into()))?;
    let mut text = String::new();
    for m in messages {
        match m.get("content") {
            Some(Value::String(s)) => {
                text.push_str(s);
                text.push('\n');
            }
            _ => {
                return Err(Refusal::Invalid(
                    "seuls les messages texte sont permis".into(),
                ))
            }
        }
    }
    Ok(text)
}

pub fn cloud_chat(
    store: &Store,
    control: &Control,
    vault: &dyn Vault,
    http: &dyn Http,
    actor: &Actor,
    input: &CloudChat,
) -> Result<HttpReply, Refusal> {
    let p = cloud_get(store, &input.provider)?;
    let model = input
        .body
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !p.models.iter().any(|m| m.name == model) {
        return Err(Refusal::Invalid(format!(
            "modèle non déclaré pour {} : {model}",
            p.label
        )));
    }
    let text = messages_text(&input.body)?;
    if text.len() > MAX_BODY_BYTES {
        return Err(Refusal::Invalid("demande trop volumineuse".into()));
    }

    // Le backend revérifie : la sensibilité retenue est le maximum de la déclarée et de la détectée.
    let declared = input
        .sensitivity
        .as_deref()
        .filter(|s| SENSITIVITIES.contains(s))
        .unwrap_or("internal");
    let (detected, reasons) = detect(&text);
    let level = max_level(declared, detected);
    let note = |status: &str| format!("modèle {model} · données {level} · {status}");

    if level == "secret" {
        control.append(
            "ai.cloud.refused",
            &actor.label(),
            None,
            Some(&p.id),
            Some(&note("secret détecté")),
        )?;
        return Err(Refusal::Denied(
            "La demande contient un secret (clé, mot de passe…) : elle n’est pas envoyée.".into(),
        ));
    }
    if level == "confidential" {
        match &input.grant {
            // Autorisation déjà donnée par toi pour cet envoi (jeton à usage unique).
            Some(token) => {
                control.consume_kind(actor, token, "ai.cloud.sensitive")?;
            }
            // Pas d'autorisation : on te demande, dans une fenêtre du système.
            None => control.run(
                actor,
                &Request {
                    kind: "ai.cloud.sensitive".into(),
                    target: format!("ia:{}", p.id),
                    reason: format!(
                        "Envoyer des données confidentielles à « {} » ({model}) ?",
                        p.label
                    ),
                    details: Some(json!({ "raisons": reasons.join(", ") })),
                },
            )?,
        }
    }

    let key = vault
        .read(&p.secret_ref)
        .map_err(Refusal::Internal)?
        .ok_or_else(|| Refusal::Invalid(format!("Aucune clé enregistrée pour « {} ».", p.label)))?;
    let mut body = json!({ "model": model, "messages": input.body["messages"], "stream": false });
    for field in ["max_tokens", "temperature", "response_format"] {
        if let Some(v) = input.body.get(field) {
            body[field] = v.clone();
        }
    }
    let url = format!("{}{}", p.base_url.trim_end_matches('/'), p.chat_path);
    let reply = http.send("POST", &url, Some(&body.to_string()), Some(&key));
    let reply = match reply {
        Ok(r) => r,
        Err(e) => {
            control.append(
                "ai.cloud",
                &actor.label(),
                None,
                Some(&p.id),
                Some(&note("injoignable")),
            )?;
            return Err(Refusal::Internal(format!("{} injoignable : {e}", p.label)));
        }
    };
    control.append(
        "ai.cloud",
        &actor.label(),
        None,
        Some(&p.id),
        Some(&note(&format!("réponse {}", reply.status))),
    )?;
    Ok(HttpReply {
        status: reply.status,
        text: redact(&reply.text).replace(&key, "[masqué]"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::control::tests::{human, setup};
    use crate::secrets::MemoryVault;
    use std::sync::Mutex;

    type Call = (String, String, Option<String>, Option<String>);

    /// Serveur simulé : retient ce qu'il reçoit.
    #[derive(Default)]
    pub struct FakeHttp {
        pub calls: Mutex<Vec<Call>>,
    }
    impl Http for FakeHttp {
        fn send(
            &self,
            method: &str,
            url: &str,
            body: Option<&str>,
            bearer: Option<&str>,
        ) -> Result<HttpReply, String> {
            self.calls.lock().unwrap().push((
                method.into(),
                url.into(),
                body.map(Into::into),
                bearer.map(Into::into),
            ));
            Ok(HttpReply {
                status: 200,
                text: r#"{"choices":[{"message":{"content":"ok"}}]}"#.into(),
            })
        }
    }

    fn provider() -> CloudProvider {
        CloudProvider {
            id: "nuage".into(),
            label: "Nuage".into(),
            base_url: "https://api.nuage.example".into(),
            chat_path: default_chat_path(),
            secret_ref: "secret://forge/ia/nuage".into(),
            models: vec![CloudModel {
                name: "grand".into(),
                quality: 5,
                context_tokens: 128_000,
                cost: None,
            }],
        }
    }

    fn chat(text: &str, sensitivity: Option<&str>, grant: Option<String>) -> CloudChat {
        CloudChat {
            provider: "nuage".into(),
            body: json!({ "model": "grand", "messages": [{ "role": "user", "content": text }], "tools": ["x"] }),
            grant,
            sensitivity: sensitivity.map(Into::into),
        }
    }

    /// Vrai client HTTP contre un petit serveur local : la requête part bien, sans proxy.
    #[test]
    fn client_http_reel_vers_un_moteur_local() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let body = r#"{"models":[{"name":"qwen2.5:0.5b"}]}"#;
            write!(sock, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            req
        });
        let engines = LocalEngines {
            ollama: format!("http://127.0.0.1:{port}"),
            llamacpp: "http://127.0.0.1:1".into(),
        };
        let reply = local_request(
            &engines,
            &UreqHttp::new(),
            "ollama",
            "GET",
            "/api/tags",
            None,
        )
        .unwrap();
        assert_eq!(reply.status, 200);
        assert!(reply.text.contains("qwen2.5"));
        let seen = server.join().unwrap();
        assert!(seen.starts_with("GET /api/tags HTTP/1.1"));
        assert!(!seen.to_lowercase().contains("authorization"));
    }

    /// Avec un vrai Ollama (FORGE_OLLAMA_TEST=1 et un modèle installé) : une vraie réponse.
    #[test]
    fn ollama_reel_si_disponible() {
        if std::env::var_os("FORGE_OLLAMA_TEST").is_none() {
            return;
        }
        let engines = LocalEngines::from_env();
        let http = UreqHttp::new();
        let tags = local_request(&engines, &http, "ollama", "GET", "/api/tags", None).unwrap();
        let tags: Value = serde_json::from_str(&tags.text).unwrap();
        let model = tags["models"][0]["name"]
            .as_str()
            .expect("un modèle installé")
            .to_string();
        let body = json!({ "model": model, "stream": false, "messages": [{ "role": "user", "content": "Réponds seulement : bonjour" }] });
        let reply =
            local_request(&engines, &http, "ollama", "POST", "/api/chat", Some(&body)).unwrap();
        assert_eq!(reply.status, 200);
        let v: Value = serde_json::from_str(&reply.text).unwrap();
        assert!(!v["message"]["content"]
            .as_str()
            .unwrap_or_default()
            .is_empty());
    }

    #[test]
    fn detection_identique_au_hub() {
        assert_eq!(detect("bonjour, version 1.2.0 du 2026-12-15").0, "public");
        assert_eq!(detect("écris à jean@example.com").0, "confidential");
        assert_eq!(detect("06 12 34 56 78").0, "confidential");
        assert_eq!(detect("carte 4111 1111 1111 1111").0, "confidential");
        assert_eq!(detect(&format!("clé AIza{}", "x".repeat(35))).0, "secret");
    }

    #[test]
    fn ia_locale_seulement_sur_cette_machine_et_chemins_permis() {
        let http = FakeHttp::default();
        let engines = LocalEngines {
            ollama: "http://127.0.0.1:11434".into(),
            llamacpp: "http://127.0.0.1:8080".into(),
        };
        local_request(
            &engines,
            &http,
            "ollama",
            "POST",
            "/api/chat",
            Some(&json!({})),
        )
        .unwrap();
        assert_eq!(
            http.calls.lock().unwrap()[0].1,
            "http://127.0.0.1:11434/api/chat"
        );
        assert!(matches!(
            local_request(&engines, &http, "ollama", "POST", "/api/pull", None),
            Err(Refusal::Denied(_))
        ));
        assert!(matches!(
            local_request(&engines, &http, "ollama", "DELETE", "/api/delete", None),
            Err(Refusal::Denied(_))
        ));
        assert!(matches!(
            local_request(&engines, &http, "autre", "GET", "/api/tags", None),
            Err(Refusal::Invalid(_))
        ));
        let far = LocalEngines {
            ollama: "http://10.0.0.5:11434".into(),
            llamacpp: "http://127.0.0.1:8080".into(),
        };
        assert!(local_request(&far, &http, "ollama", "GET", "/api/tags", None).is_err());
        assert!(is_loopback("http://localhost:3000/x") && is_loopback("http://[::1]:1/"));
        assert!(
            !is_loopback("http://localhost.evil.com/") && !is_loopback("http://127.0.0.1.evil.com")
        );
    }

    #[test]
    fn configuration_d_un_fournisseur_distant() {
        let (control, ..) = setup(&[]);
        let store = Store::memory().unwrap();
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        let mut bad = provider();
        bad.base_url = "http://api.nuage.example".into();
        assert!(cloud_save(&store, &control, &human(), "forge", &bad).is_err());
        let mut other_brand = provider();
        other_brand.secret_ref = "secret://hope/ia/nuage".into();
        assert!(cloud_save(&store, &control, &human(), "forge", &other_brand).is_err());
        let vault = MemoryVault::default();
        let list = cloud_list(&store, &vault).unwrap();
        assert_eq!(list.len(), 1);
        assert!(!list[0].has_key);
    }

    #[test]
    fn envoi_distant_la_cle_reste_dans_le_backend() {
        let (control, ..) = setup(&[]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        // Sans clé : rien ne part.
        assert!(cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat("idée", None, None)
        )
        .is_err());
        vault
            .set("secret://forge/ia/nuage", "sk-cle-tres-secrete-123456")
            .unwrap();
        let reply = cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat("idée de jeu", Some("public"), None),
        )
        .unwrap();
        assert_eq!(reply.status, 200);
        let calls = http.calls.lock().unwrap();
        let (_, url, body, bearer) = &calls[0];
        assert_eq!(url, "https://api.nuage.example/v1/chat/completions");
        assert_eq!(bearer.as_deref(), Some("sk-cle-tres-secrete-123456"));
        let body: Value = serde_json::from_str(body.as_ref().unwrap()).unwrap();
        assert!(
            body.get("tools").is_none(),
            "seuls les champs permis sont transmis"
        );
        let journal = serde_json::to_string(&control.audit(100).unwrap()).unwrap();
        assert!(!journal.contains("sk-cle") && !journal.contains("idée de jeu"));
    }

    #[test]
    fn la_page_ne_peut_pas_tricher_sur_la_sensibilite() {
        // La page déclare « public », mais le texte contient un e-mail : on te demande ; refusé → rien ne part.
        let (control, approver, ..) = setup(&[false]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        vault
            .set("secret://forge/ia/nuage", "sk-x-0000000000000000")
            .unwrap();
        let r = cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat("client : jean@example.com", Some("public"), None),
        );
        assert!(matches!(r, Err(Refusal::Rejected(_))));
        assert!(http.calls.lock().unwrap().is_empty());
        assert!(approver.asked.lock().unwrap()[0].contains("confidentielles"));
        // Un secret ne part jamais, même déclaré « public ».
        let r = cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat("mot de passe = hunter2hunter2", Some("public"), None),
        );
        assert!(matches!(r, Err(Refusal::Denied(_))));
        assert!(http.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn jeton_d_autorisation_consomme_une_seule_fois() {
        let (control, approver, ..) = setup(&[true]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        vault
            .set("secret://forge/ia/nuage", "sk-x-0000000000000000")
            .unwrap();
        let grant = control
            .authorize(
                &human(),
                &Request {
                    kind: "ai.cloud.sensitive".into(),
                    target: "prj_1".into(),
                    reason: "Envoyer".into(),
                    details: None,
                },
            )
            .unwrap();
        cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat(
                "tel 06 12 34 56 78",
                Some("confidential"),
                Some(grant.token.clone()),
            ),
        )
        .unwrap();
        assert_eq!(
            approver.asked.lock().unwrap().len(),
            1,
            "pas de seconde fenêtre"
        );
        let again = cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat(
                "tel 06 12 34 56 78",
                Some("confidential"),
                Some(grant.token),
            ),
        );
        assert!(matches!(again, Err(Refusal::Expired(_))));
        assert_eq!(http.calls.lock().unwrap().len(), 1);
    }
}
