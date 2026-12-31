//! Intelligence Hub côté backend : le passage obligé de toute requête d'IA sur ordinateur.
//!
//! - **IA locale** (Ollama, llama.cpp) : adresses de cette machine uniquement, et seulement
//!   les chemins utiles (liste des modèles, conversation). La page ne peut pas s'en servir
//!   pour joindre autre chose, ni pour utiliser un modèle « cloud » d'Ollama : il passe par cette
//!   machine, mais calcule sur Internet.
//! - **Télécharger un modèle** : seulement ceux que Forge propose, et après ton accord.
//! - **IA distante** : éteinte au départ. L'interrupteur est gardé ici ; l'allumer se confirme dans
//!   une fenêtre du système. La clé reste dans le trousseau du système ; elle est ajoutée ici, jamais
//!   dans la page. Le backend **revérifie** le contenu : un secret n'est jamais envoyé, et ce qui
//!   vient d'un projet ne part qu'avec une autorisation de Forge Control pour cet envoi (jeton à
//!   usage unique, ou demande dans une fenêtre du système). La page ne peut pas tricher en
//!   déclarant « public » un texte qui contient une donnée personnelle.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::control::{redact, Actor, Control, Refusal, Request};
use crate::secrets::{parse_ref, Vault};
use crate::storage::Store;

pub const SENSITIVITIES: [&str; 4] = ["public", "internal", "confidential", "secret"];
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Au fil de l'eau : une ligne porte quelques mots, enveloppés dans du JSON.
const MAX_LINE_BYTES: u64 = 1024 * 1024;
const MAX_STREAM_BYTES: usize = 32 * 1024 * 1024;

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

    /// Envoie (POST) à un moteur local et remet chaque ligne de la réponse dès qu'elle arrive.
    /// Une erreur du moteur revient dans `text`, comme avec `send`.
    fn stream(
        &self,
        url: &str,
        body: &str,
        stop: &Stop,
        on_line: &mut dyn FnMut(&str),
    ) -> Result<HttpReply, String> {
        let reply = self.send("POST", url, Some(body), None)?;
        if !(200..300).contains(&reply.status) {
            return Ok(reply);
        }
        for line in reply.text.lines().filter(|l| !l.trim().is_empty()) {
            if stop.requested() {
                return Err(STOPPED.into());
            }
            on_line(line);
        }
        Ok(HttpReply {
            status: reply.status,
            text: String::new(),
        })
    }

    /// Reçoit un fichier d'Internet, à partir de l'octet `from`, morceau par morceau.
    fn receive(
        &self,
        _url: &str,
        _from: u64,
        _stop: &Stop,
        _on_chunk: &mut dyn FnMut(Chunk) -> Result<(), String>,
    ) -> Result<(), String> {
        Err("téléchargement indisponible".into())
    }
}

/// Ce qui arrive d'un téléchargement.
pub enum Chunk<'a> {
    /// Le site renvoie tout le fichier au lieu de la suite : on recommence.
    FromStart,
    Bytes(&'a [u8]),
}

/// Une réponse qui n'est pas du texte (une image, un modèle 3D) : le client ne rend que du texte.
pub const NOT_TEXT: &str = "le contenu reçu n'est pas du texte";

pub const STOPPED: &str = "arrêté à ta demande";

/// Demande d'arrêt d'un travail en cours (réponse, téléchargement, mesure).
#[derive(Default)]
pub struct Stop {
    asked: AtomicBool,
    /// Ce qu'il faut couper pour que le calcul cesse vraiment : la connexion, ou le moteur du téléphone.
    cut: Mutex<Option<Box<dyn Fn() + Send>>>,
}

impl Stop {
    pub fn requested(&self) -> bool {
        self.asked.load(Ordering::SeqCst)
    }

    /// Peut être appelé plusieurs fois : la page répète sa demande tant que le travail continue.
    pub fn now(&self) {
        self.asked.store(true, Ordering::SeqCst);
        if let Ok(cut) = self.cut.lock() {
            if let Some(cut) = cut.as_ref() {
                cut();
            }
        }
    }

    /// Confie ce qu'il faudra couper ; coupé tout de suite si l'arrêt est déjà demandé.
    pub(crate) fn hold(&self, cut: impl Fn() + Send + 'static) {
        if let Ok(mut held) = self.cut.lock() {
            *held = Some(Box::new(cut));
        }
        if self.requested() {
            self.now();
        }
    }

    fn hold_agent(&self, agent: ureq::Agent) {
        self.hold(move || agent.clone().shutdown());
    }

    /// Attend. Faux si l'arrêt est demandé entre-temps.
    pub(crate) fn wait(&self, time: Duration) -> bool {
        let until = Instant::now() + time;
        while !self.requested() {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return true;
            }
            std::thread::sleep(left.min(Duration::from_millis(100)));
        }
        false
    }
}

/// Réponses en cours, par numéro donné par la page.
#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, Arc<Stop>>>);

impl Streams {
    const MAX: usize = 4;

    fn begin(&self, id: &str) -> Result<Arc<Stop>, Refusal> {
        if id.is_empty() || id.len() > 64 {
            return Err(Refusal::Invalid("numéro de réponse non valable".into()));
        }
        let mut running = self.lock()?;
        if running.contains_key(id) {
            return Err(Refusal::Invalid("réponse déjà en cours".into()));
        }
        if running.len() >= Self::MAX {
            return Err(Refusal::Denied("trop de réponses en même temps".into()));
        }
        let stop = Arc::new(Stop::default());
        running.insert(id.into(), stop.clone());
        Ok(stop)
    }

    fn end(&self, id: &str) {
        if let Ok(mut running) = self.lock() {
            running.remove(id);
        }
    }

    /// Fait ce travail sous ce numéro : il s'arrête avec `stop`.
    pub(crate) fn during<T>(
        &self,
        id: &str,
        work: impl FnOnce(&Stop) -> Result<T, Refusal>,
    ) -> Result<T, Refusal> {
        let stop = self.begin(id)?;
        let result = work(&stop);
        self.end(id);
        result
    }

    /// Arrête une réponse, ou toutes (la page vient de redémarrer : plus personne ne les lit).
    pub fn stop(&self, id: Option<&str>) -> Result<(), Refusal> {
        for (key, stop) in self.lock()?.iter() {
            if id.is_none_or(|wanted| wanted == key) {
                stop.now();
            }
        }
        Ok(())
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, HashMap<String, Arc<Stop>>>, Refusal> {
        self.0
            .lock()
            .map_err(|_| Refusal::Internal("réponses indisponibles".into()))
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
            .read_to_vec()
            .map_err(|e| e.to_string())
            .and_then(|bytes| String::from_utf8(bytes).map_err(|_| NOT_TEXT.to_string()))?;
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

    fn stream(
        &self,
        url: &str,
        body: &str,
        stop: &Stop,
        on_line: &mut dyn FnMut(&str),
    ) -> Result<HttpReply, String> {
        if !is_loopback(url) {
            return Err("seul un moteur de cette machine répond au fil de l’eau".into());
        }
        // Un client par réponse : l'arrêter ne touche pas aux autres. Pas de durée totale (un modèle
        // peut écrire longtemps) : la page coupe un moteur muet, et l'arrêt est toujours possible.
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(None)
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(5)))
            .build()
            .into();
        stop.hold_agent(agent.clone());
        let failed = |e: String| {
            if stop.requested() {
                STOPPED.to_string()
            } else {
                e
            }
        };
        let mut resp = agent
            .post(url)
            .header("Content-Type", "application/json")
            .send(body)
            .map_err(|e| failed(e.to_string()))?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            let text = resp
                .body_mut()
                .with_config()
                .limit(MAX_BODY_BYTES as u64)
                .read_to_string()
                .map_err(|e| failed(e.to_string()))?;
            return Ok(HttpReply { status, text });
        }
        let mut reader = BufReader::new(resp.body_mut().as_reader());
        let mut line = Vec::new();
        let mut total = 0;
        loop {
            line.clear();
            let n = (&mut reader)
                .take(MAX_LINE_BYTES)
                .read_until(b'\n', &mut line)
                .map_err(|e| failed(e.to_string()))?;
            if stop.requested() {
                return Err(STOPPED.into());
            }
            total += n;
            if n == 0 {
                return Ok(HttpReply {
                    status,
                    text: String::new(),
                });
            }
            if total > MAX_STREAM_BYTES || n as u64 == MAX_LINE_BYTES {
                return Err("réponse trop volumineuse".into());
            }
            let text = String::from_utf8_lossy(&line);
            let text = text.trim_end();
            if !text.is_empty() {
                on_line(text);
            }
        }
    }

    fn receive(
        &self,
        url: &str,
        from: u64,
        stop: &Stop,
        on_chunk: &mut dyn FnMut(Chunk) -> Result<(), String>,
    ) -> Result<(), String> {
        // Pas de durée totale : plusieurs gigaoctets prennent le temps qu'il faut, tant qu'ils avancent.
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(if is_loopback(url) {
                None
            } else {
                ureq::Proxy::try_from_env()
            })
            .http_status_as_error(false)
            .https_only(!is_loopback(url))
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(30)))
            .build()
            .into();
        stop.hold_agent(agent.clone());
        let mut request = agent.get(url).header("Accept-Encoding", "identity");
        if from > 0 {
            request = request.header("Range", format!("bytes={from}-"));
        }
        let mut resp = request.call().map_err(|e| e.to_string())?;
        match resp.status().as_u16() {
            200 => on_chunk(Chunk::FromStart)?,
            206 => {
                let range = resp.headers().get("Content-Range");
                let range = range.and_then(|r| r.to_str().ok()).unwrap_or("");
                if !range.starts_with(&format!("bytes {from}-")) {
                    return Err("le site a renvoyé une autre partie du fichier".into());
                }
            }
            status => return Err(format!("le site a répondu {status}")),
        }
        let mut reader = resp.body_mut().as_reader();
        let mut buffer = vec![0; 256 * 1024];
        loop {
            let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
            if stop.requested() {
                return Err(STOPPED.into());
            }
            if n == 0 {
                return Ok(());
            }
            on_chunk(Chunk::Bytes(&buffer[..n]))?;
        }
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

/// Adresse d'un moteur de cette machine.
fn local_base<'a>(engines: &'a LocalEngines, engine: &str) -> Result<&'a str, Refusal> {
    let base = match engine {
        "ollama" => &engines.ollama,
        "llamacpp" => &engines.llamacpp,
        other => return Err(Refusal::Invalid(format!("moteur local inconnu : {other}"))),
    };
    if !is_loopback(base) {
        return Err(Refusal::Denied(
            "un moteur local doit être sur cette machine".into(),
        ));
    }
    Ok(base)
}

/// Un modèle « cloud » d'Ollama (« nom:cloud », « nom:120b-cloud ») calcule sur Internet : ce n'est pas
/// de l'IA locale, même s'il passe par le moteur de cette machine.
fn is_ollama_cloud(model: &str) -> bool {
    let model = model.trim().to_ascii_lowercase();
    model.ends_with(":cloud") || model.ends_with("-cloud")
}

fn checked_body(body: Option<&Value>) -> Result<Option<String>, Refusal> {
    let model = body.and_then(|b| b.get("model")).and_then(Value::as_str);
    if model.is_some_and(is_ollama_cloud) {
        return Err(Refusal::Denied(
            "Ce modèle calcule sur Internet, pas sur cette machine : Forge ne l’utilise pas."
                .into(),
        ));
    }
    let body = body.map(Value::to_string);
    if body.as_ref().is_some_and(|b| b.len() > MAX_BODY_BYTES) {
        return Err(Refusal::Invalid("demande trop volumineuse".into()));
    }
    Ok(body)
}

pub fn local_request(
    engines: &LocalEngines,
    http: &dyn Http,
    engine: &str,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<HttpReply, Refusal> {
    let base = local_base(engines, engine)?;
    if !LOCAL_ROUTES.contains(&(method, path)) {
        return Err(Refusal::Denied(format!(
            "chemin non permis : {method} {path}"
        )));
    }
    let body = checked_body(body)?;
    http.send(method, &format!("{base}{path}"), body.as_deref(), None)
        .map_err(|e| Refusal::Internal(format!("moteur local injoignable : {e}")))
}

/// Une conversation au fil de l'eau avec un moteur local.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalStream {
    /// Numéro choisi par la page, pour pouvoir arrêter cette réponse.
    pub id: String,
    pub engine: String,
    pub path: String,
    pub body: Value,
}

/// Fin d'une réponse au fil de l'eau. `lines` : nombre de lignes remises, pour que la page sache
/// attendre les dernières (elles arrivent par un autre chemin que cette fin). `text` : l'erreur du moteur.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StreamReply {
    pub status: u16,
    pub text: String,
    pub lines: usize,
}

/// Chemins qui répondent au fil de l'eau.
const STREAM_ROUTES: [&str; 2] = ["/api/chat", "/v1/chat/completions"];

fn run_stream(
    http: &dyn Http,
    streams: &Streams,
    id: &str,
    url: &str,
    body: &str,
    on_line: &mut dyn FnMut(&str),
) -> Result<StreamReply, Refusal> {
    let mut lines = 0;
    streams.during(id, |stop| {
        let reply = http.stream(url, body, stop, &mut |line| {
            lines += 1;
            on_line(line);
        });
        match reply {
            Ok(r) => Ok(StreamReply {
                status: r.status,
                text: r.text,
                lines,
            }),
            Err(e) if e == STOPPED => Err(Refusal::Rejected(e)),
            Err(e) => Err(Refusal::Internal(format!("moteur local injoignable : {e}"))),
        }
    })
}

pub fn local_stream(
    engines: &LocalEngines,
    http: &dyn Http,
    streams: &Streams,
    input: &LocalStream,
    on_line: &mut dyn FnMut(&str),
) -> Result<StreamReply, Refusal> {
    let base = local_base(engines, &input.engine)?;
    if !STREAM_ROUTES.contains(&input.path.as_str()) {
        return Err(Refusal::Denied(format!(
            "chemin non permis : {}",
            input.path
        )));
    }
    let body = checked_body(Some(&input.body))?.unwrap_or_default();
    let url = format!("{base}{}", input.path);
    run_stream(http, streams, &input.id, &url, &body, on_line)
}

// ---------------------------------------------------------------- Télécharger un modèle

/// Un modèle proposé par Forge : la même liste que la page (`intelligence/hub/src/models.json`).
#[derive(Debug, Clone, Deserialize)]
pub struct ProposedModel {
    pub name: String,
    #[serde(rename = "sizeGb")]
    pub size_gb: f64,
    pub licence: String,
}

pub fn proposed_models() -> &'static [ProposedModel] {
    static M: OnceLock<Vec<ProposedModel>> = OnceLock::new();
    M.get_or_init(|| {
        serde_json::from_str(include_str!("../../../../intelligence/hub/src/models.json"))
            .expect("liste de modèles valide")
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModelInstall {
    pub id: String,
    pub model: String,
    /// Autorisation « net.download » déjà donnée pour ce modèle.
    #[serde(default)]
    pub grant: Option<String>,
}

/// L'accord pour télécharger ce modèle : celui que la page a déjà obtenu, ou une fenêtre du système.
pub(crate) fn allow_model(
    control: &Control,
    actor: &Actor,
    input: &ModelInstall,
    reason: &str,
) -> Result<String, Refusal> {
    let target = format!("modele:{}", input.model);
    match &input.grant {
        Some(token) => {
            if control.consume_kind(actor, token, "net.download")? != target {
                return Err(Refusal::Denied(
                    "Cette autorisation concerne un autre téléchargement.".into(),
                ));
            }
        }
        None => control.run(
            actor,
            &Request {
                kind: "net.download".into(),
                target: target.clone(),
                reason: reason.into(),
                details: None,
            },
        )?,
    }
    Ok(target)
}

/// Demande à Ollama de télécharger un modèle de la liste, après ton accord. Les octets viennent
/// d'Ollama : Forge n'envoie rien d'autre que le nom du modèle.
pub fn model_install(
    engines: &LocalEngines,
    http: &dyn Http,
    streams: &Streams,
    control: &Control,
    actor: &Actor,
    input: &ModelInstall,
    on_line: &mut dyn FnMut(&str),
) -> Result<StreamReply, Refusal> {
    let model = proposed_models()
        .iter()
        .find(|m| m.name == input.model)
        .ok_or_else(|| Refusal::Denied("Forge ne propose pas ce modèle.".into()))?;
    let base = local_base(engines, "ollama")?;
    let target = allow_model(
        control,
        actor,
        input,
        &format!(
            "Télécharger le modèle d’IA « {} » avec Ollama ({} Go, licence {})",
            model.name,
            model.size_gb.to_string().replace('.', ","),
            model.licence
        ),
    )?;
    let body = json!({ "model": model.name, "stream": true }).to_string();
    let url = format!("{base}/api/pull");
    let mut done = false;
    let reply = run_stream(http, streams, &input.id, &url, &body, &mut |line| {
        done = done || line.contains(r#""status":"success""#);
        on_line(line);
    });
    let outcome = match &reply {
        Ok(_) if done => "installé",
        Err(Refusal::Rejected(_)) => "arrêté",
        _ => "échec",
    };
    control.append(
        "ai.model.installed",
        &actor.label(),
        None,
        Some(&target),
        Some(outcome),
    )?;
    reply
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

/// L'interrupteur de l'IA distante. Il n'est pas rangé avec les données de la page (table `kv`) :
/// elle peut le lire et demander à l'allumer, jamais le changer seule.
pub fn cloud_enabled(store: &Store) -> Result<bool, Refusal> {
    use rusqlite::OptionalExtension;
    let value: Option<String> = store
        .with(|c| {
            c.query_row(
                "SELECT value FROM switches WHERE name = 'ai.cloud'",
                [],
                |r| r.get(0),
            )
            .optional()
        })
        .map_err(Refusal::Internal)?;
    Ok(value.as_deref() == Some("on"))
}

/// Allumer demande toujours ton accord ; éteindre, jamais.
pub fn cloud_enable(
    store: &Store,
    control: &Control,
    actor: &Actor,
    on: bool,
) -> Result<(), Refusal> {
    if cloud_enabled(store)? == on {
        return Ok(());
    }
    if on {
        control.run(
            actor,
            &Request {
                kind: "ai.cloud.sensitive".into(),
                target: "ia:distante".into(),
                reason: "Allumer l’IA distante : tes messages pourront être envoyés sur Internet. Ce qui vient d’un projet te sera demandé à chaque envoi.".into(),
                details: None,
            },
        )?;
    }
    let value = if on { "on" } else { "off" };
    store
        .with(|c| {
            c.execute(
                "INSERT INTO switches (name, value) VALUES ('ai.cloud', ?1) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
                [value],
            )
        })
        .map_err(Refusal::Internal)?;
    let event = if on { "ai.cloud.on" } else { "ai.cloud.off" };
    control.append(event, &actor.label(), None, Some("ia:distante"), None)?;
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
    if !cloud_enabled(store)? {
        return Err(Refusal::Denied(
            "L’IA distante est éteinte : rien n’est envoyé.".into(),
        ));
    }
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
    let what = if level == "confidential" {
        "des données confidentielles"
    } else {
        "du contenu de ton projet"
    };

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
    if level != "public" {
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
                    reason: format!("Envoyer {what} à « {} » ({model}) ?", p.label),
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

    /// IA distante allumée par toi : consomme la première réponse prévue (`true`).
    fn switch_on(store: &Store, control: &Control) {
        cloud_enable(store, control, &human(), true).unwrap();
    }

    /// Petit moteur local : écrit ses morceaux un par un et dit quand la page raccroche.
    fn engine(
        chunks: Vec<(u64, &'static str)>,
    ) -> (LocalEngines, std::thread::JoinHandle<(String, bool)>) {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut sock, _) = listener.accept().unwrap();
            let mut buf = vec![0u8; 8192];
            let mut request = String::new();
            // En-têtes puis corps : selon la machine, en un ou deux paquets.
            while !request.contains("}") {
                let n = sock.read(&mut buf).unwrap();
                request.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            write!(sock, "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
            for (wait, text) in chunks {
                sock.set_read_timeout(Some(Duration::from_millis(wait.max(1))))
                    .unwrap();
                // Lire pendant l'attente : zéro octet veut dire que la page a raccroché.
                if matches!(sock.read(&mut buf), Ok(0)) {
                    return (request, true);
                }
                if write!(sock, "{:x}\r\n{}\r\n", text.len(), text).is_err() {
                    return (request, true);
                }
            }
            let _ = write!(sock, "0\r\n\r\n");
            (request, false)
        });
        let engines = LocalEngines {
            ollama: format!("http://127.0.0.1:{port}"),
            llamacpp: "http://127.0.0.1:1".into(),
        };
        (engines, server)
    }

    fn ask(id: &str) -> LocalStream {
        LocalStream {
            id: id.into(),
            engine: "ollama".into(),
            path: "/api/chat".into(),
            body: json!({ "model": "qwen3:1.7b", "stream": true, "messages": [] }),
        }
    }

    #[test]
    fn reponse_au_fil_de_l_eau_ligne_par_ligne() {
        // La deuxième ligne arrive coupée en deux, au milieu d'un « é ».
        let (engines, server) = engine(vec![
            (0, "{\"a\":1}\n{\"b\":\""),
            (30, "été\"}\n\n{\"c\":3}"),
        ]);
        let streams = Streams::default();
        let mut lines = vec![];
        let reply = local_stream(&engines, &UreqHttp::new(), &streams, &ask("r1"), &mut |l| {
            lines.push(l.to_string())
        })
        .unwrap();
        assert_eq!((reply.status, reply.lines), (200, 3));
        assert_eq!(lines, ["{\"a\":1}", "{\"b\":\"été\"}", "{\"c\":3}"]);
        let (request, _) = server.join().unwrap();
        assert!(request.starts_with("POST /api/chat HTTP/1.1"));
        assert!(streams.0.lock().unwrap().is_empty(), "plus rien en cours");
    }

    #[test]
    fn arreter_coupe_tout_de_suite_meme_avant_le_premier_mot() {
        for early in [true, false] {
            // Un moteur qui met très longtemps : sans arrêt, ce test durerait une minute.
            let first = if early { 60_000 } else { 0 };
            let (engines, server) = engine(vec![(first, "{\"a\":1}\n"), (60_000, "{}\n")]);
            let streams = Arc::new(Streams::default());
            let (seen, started) = (Arc::new(Mutex::new(0)), std::time::Instant::now());
            let run = {
                let (streams, seen) = (streams.clone(), seen.clone());
                std::thread::spawn(move || {
                    local_stream(
                        &engines,
                        &UreqHttp::new(),
                        &streams,
                        &ask("r1"),
                        &mut |_| *seen.lock().unwrap() += 1,
                    )
                })
            };
            std::thread::sleep(Duration::from_millis(300));
            assert_eq!(*seen.lock().unwrap(), if early { 0 } else { 1 });
            // Un autre numéro ne touche pas à cette réponse ; « tout arrêter », si.
            streams.stop(Some("autre")).unwrap();
            assert!(!run.is_finished());
            streams.stop(if early { Some("r1") } else { None }).unwrap();
            let refused = run.join().unwrap().unwrap_err();
            assert!(
                matches!(&refused, Refusal::Rejected(m) if m == STOPPED),
                "{refused:?}"
            );
            assert!(started.elapsed() < Duration::from_secs(5));
            assert!(
                server.join().unwrap().1,
                "le moteur voit la connexion coupée"
            );
        }
    }

    #[test]
    fn au_fil_de_l_eau_seulement_les_conversations_de_cette_machine() {
        let http = FakeHttp::default();
        let engines = LocalEngines {
            ollama: "http://127.0.0.1:11434".into(),
            llamacpp: "http://127.0.0.1:8080".into(),
        };
        let streams = Streams::default();
        let run = |input: LocalStream| local_stream(&engines, &http, &streams, &input, &mut |_| {});
        for path in ["/api/pull", "/api/tags", "/api/delete"] {
            let input = LocalStream {
                path: path.into(),
                ..ask("r")
            };
            assert!(matches!(run(input), Err(Refusal::Denied(_))), "{path}");
        }
        // Un modèle « cloud » d'Ollama passe par cette machine mais calcule sur Internet : refusé partout.
        for model in [
            "gpt-oss:120b-cloud",
            "deepseek-v4.1-flash:cloud",
            " X:CLOUD ",
        ] {
            let body = json!({ "model": model, "messages": [] });
            let input = LocalStream {
                body: body.clone(),
                ..ask("r")
            };
            assert!(matches!(run(input), Err(Refusal::Denied(_))), "{model}");
            let whole = local_request(&engines, &http, "ollama", "POST", "/api/chat", Some(&body));
            assert!(matches!(whole, Err(Refusal::Denied(_))), "{model}");
        }
        assert!(http.calls.lock().unwrap().is_empty());
        assert!(
            run(ask("")).is_err(),
            "un numéro est nécessaire pour pouvoir arrêter"
        );
        assert!(run(ask("r")).is_ok());
        assert!(UreqHttp::new()
            .stream("https://exemple.org/", "{}", &Stop::default(), &mut |_| {})
            .is_err());
    }

    #[test]
    fn telecharger_un_modele_propose_et_seulement_avec_ton_accord() {
        let models = proposed_models();
        assert!(models
            .iter()
            .all(|m| m.licence == "Apache 2.0" && m.size_gb > 0.0));
        let install = |model: &str, grant: Option<String>| ModelInstall {
            id: "m1".into(),
            model: model.into(),
            grant,
        };
        let http = FakeHttp::default();
        let streams = Streams::default();
        let engines = LocalEngines {
            ollama: "http://127.0.0.1:11434".into(),
            llamacpp: "http://127.0.0.1:8080".into(),
        };
        let (control, approver, ..) = setup(&[false, true, true]);
        let run = |input: ModelInstall| {
            model_install(
                &engines,
                &http,
                &streams,
                &control,
                &human(),
                &input,
                &mut |_| {},
            )
        };
        // Un modèle hors de la liste : refusé sans même demander.
        assert!(matches!(
            run(install("llama3:70b", None)),
            Err(Refusal::Denied(_))
        ));
        assert!(approver.asked.lock().unwrap().is_empty());
        // Tu refuses : rien ne part.
        let name = &models[0].name;
        assert!(matches!(
            run(install(name, None)),
            Err(Refusal::Rejected(_))
        ));
        assert!(http.calls.lock().unwrap().is_empty());
        {
            let asked = approver.asked.lock().unwrap();
            assert!(
                asked[0].contains(name.as_str()) && asked[0].contains(" Go"),
                "{}",
                asked[0]
            );
        }
        // Tu acceptes : seul le nom du modèle part, vers Ollama.
        run(install(name, None)).unwrap();
        {
            let calls = http.calls.lock().unwrap();
            assert_eq!(calls[0].1, "http://127.0.0.1:11434/api/pull");
            let body: Value = serde_json::from_str(calls[0].2.as_ref().unwrap()).unwrap();
            assert_eq!(body, json!({ "model": name, "stream": true }));
        }
        // Une autorisation donnée pour un autre téléchargement ne sert pas ici.
        let grant = control
            .authorize(
                &human(),
                &Request {
                    kind: "net.download".into(),
                    target: "autre".into(),
                    reason: "x".into(),
                    details: None,
                },
            )
            .unwrap();
        assert!(matches!(
            run(install(name, Some(grant.token))),
            Err(Refusal::Denied(_))
        ));
        assert_eq!(http.calls.lock().unwrap().len(), 1);
        let journal = serde_json::to_string(&control.audit(100).unwrap()).unwrap();
        assert!(journal.contains("ai.model.installed"));
    }

    #[test]
    fn ia_distante_eteinte_au_depart_et_allumee_seulement_par_toi() {
        let (control, approver, ..) = setup(&[false, true]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        vault
            .set("secret://forge/ia/nuage", "sk-x-0000000000000000")
            .unwrap();
        let send = || {
            let input = chat("bonjour", Some("public"), None);
            cloud_chat(&store, &control, &vault, &http, &human(), &input)
        };
        // Éteinte : même un texte public ne part pas, et rien n'est demandé.
        assert!(!cloud_enabled(&store).unwrap());
        assert!(matches!(send(), Err(Refusal::Denied(_))));
        assert!(approver.asked.lock().unwrap().is_empty());
        // Écrire dans les données de la page n'allume rien.
        store.set("ai.cloud", "on").unwrap();
        assert!(!cloud_enabled(&store).unwrap());
        // Refusée, elle reste éteinte ; acceptée, elle s'allume ; l'éteindre ne demande rien.
        assert!(cloud_enable(&store, &control, &human(), true).is_err());
        assert!(!cloud_enabled(&store).unwrap());
        cloud_enable(&store, &control, &human(), true).unwrap();
        assert!(send().is_ok());
        cloud_enable(&store, &control, &human(), false).unwrap();
        assert!(matches!(send(), Err(Refusal::Denied(_))));
        assert_eq!(approver.asked.lock().unwrap().len(), 2);
        assert_eq!(http.calls.lock().unwrap().len(), 1);
        let journal = serde_json::to_string(&control.audit(100).unwrap()).unwrap();
        assert!(journal.contains("ai.cloud.on") && journal.contains("ai.cloud.off"));
    }

    #[test]
    fn ce_qui_vient_d_un_projet_attend_ton_accord_a_chaque_envoi() {
        let (control, approver, ..) = setup(&[true, true, false, false]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        switch_on(&store, &control);
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        vault
            .set("secret://forge/ia/nuage", "sk-x-0000000000000000")
            .unwrap();
        // Sans niveau déclaré, le texte est traité comme venant d'un projet.
        for (level, passes) in [
            (Some("internal"), true),
            (Some("internal"), false),
            (None, false),
        ] {
            let input = chat("export const vies = 3;", level, None);
            let sent = cloud_chat(&store, &control, &vault, &http, &human(), &input);
            assert_eq!(sent.is_ok(), passes);
        }
        assert_eq!(http.calls.lock().unwrap().len(), 1);
        assert!(approver.asked.lock().unwrap()[1].contains("contenu de ton projet"));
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

        // Au fil de l'eau, puis arrêtée au troisième morceau d'une très longue réponse.
        let streams = Streams::default();
        let input = LocalStream {
            body: json!({ "model": model, "stream": true, "think": false, "messages": [{ "role": "user", "content": "Raconte une très longue histoire." }] }),
            ..ask("reel")
        };
        let mut lines = 0;
        let stopped = local_stream(&engines, &http, &streams, &input, &mut |l| {
            assert!(serde_json::from_str::<Value>(l).is_ok());
            lines += 1;
            if lines == 3 {
                streams.stop(Some("reel")).unwrap();
            }
        });
        assert!(matches!(stopped, Err(Refusal::Rejected(_))));
        assert_eq!(lines, 3);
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
        let (control, ..) = setup(&[true]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        switch_on(&store, &control);
        cloud_save(&store, &control, &human(), "forge", &provider()).unwrap();
        // Sans clé : rien ne part.
        assert!(cloud_chat(
            &store,
            &control,
            &vault,
            &http,
            &human(),
            &chat("idée", Some("public"), None)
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
        let (control, approver, ..) = setup(&[true, false]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        switch_on(&store, &control);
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
        assert!(approver.asked.lock().unwrap()[1].contains("confidentielles"));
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
        let (control, approver, ..) = setup(&[true, true]);
        let store = Store::memory().unwrap();
        let vault = MemoryVault::default();
        let http = FakeHttp::default();
        switch_on(&store, &control);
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
            2,
            "allumer, puis cet envoi : pas de seconde fenêtre"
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
