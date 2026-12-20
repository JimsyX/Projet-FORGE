//! Forge Control côté backend (Rust) : la décision finale pour toute action sensible.
//!
//! Même politique que `@eco/control` (web) :
//! - « modifier un projet » est autorisé d'office pour toi, demandé pour un agent IA ;
//! - tout le reste est demandé ; une action inconnue est refusée ;
//! - « publier » et « envoyer des données confidentielles à une IA distante » sont toujours demandés.
//!
//! La différence avec le web : la demande s'affiche dans une **fenêtre du système**,
//! que le code de la page (ni donc une IA qui la piloterait) ne peut pas cliquer.
//! Les autorisations sont à usage unique, liées à une action et à une cible, et expirent.
//! Le journal est chaîné par empreintes SHA-256 : une modification est détectée.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use crate::storage::Store;

pub const KINDS: [&str; 12] = [
    "project.edit",
    "deps.install",
    "fs.delete",
    "data.migrate",
    "system.exec",
    "deploy",
    "ai.cloud.sensitive",
    "net.download",
    "lab.approve",
    "github.push",
    "module.enable",
    "app.publish",
];
pub const ALWAYS_ASK: [&str; 6] = [
    "deploy",
    "ai.cloud.sensitive",
    "lab.approve",
    "github.push",
    "module.enable",
    "app.publish",
];
/// Demandées seulement par l'humain lui-même, jamais par un agent ou un module.
pub const HUMAN_ONLY: [&str; 4] = ["lab.approve", "github.push", "module.enable", "app.publish"];
pub const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Actor {
    Human {
        #[serde(rename = "userId")]
        user_id: String,
    },
    Agent {
        role: String,
        #[serde(rename = "sessionId")]
        session_id: String,
    },
    Module {
        #[serde(rename = "moduleId")]
        module_id: String,
    },
    System {
        id: String,
    },
}

impl Actor {
    pub fn label(&self) -> String {
        match self {
            Actor::Human { user_id } => format!("humain:{user_id}"),
            Actor::Agent { role, session_id } => format!("agent:{role}:{session_id}"),
            Actor::Module { module_id } => format!("module:{module_id}"),
            Actor::System { id } => format!("système:{id}"),
        }
    }
    pub fn describe(&self) -> String {
        match self {
            Actor::Human { .. } => "toi".into(),
            Actor::Agent { role, .. } => format!("l’agent IA « {role} »"),
            Actor::Module { module_id } => format!("le module « {module_id} »"),
            Actor::System { id } => format!("le système ({id})"),
        }
    }
    fn is_agent(&self) -> bool {
        matches!(self, Actor::Agent { .. })
    }
    fn is_human(&self) -> bool {
        matches!(self, Actor::Human { .. })
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    Allow,
    Ask,
    Deny,
}

impl Decision {
    fn as_str(self) -> &'static str {
        match self {
            Decision::Allow => "allow",
            Decision::Ask => "ask",
            Decision::Deny => "deny",
        }
    }
    fn parse(s: &str) -> Option<Self> {
        match s {
            "allow" => Some(Decision::Allow),
            "ask" => Some(Decision::Ask),
            "deny" => Some(Decision::Deny),
            _ => None,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Decision::Allow => "Autoriser d’office",
            Decision::Ask => "Demander",
            Decision::Deny => "Interdire",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub kind: String,
    pub target: String,
    pub reason: String,
    #[serde(default)]
    pub details: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Grant {
    pub token: String,
    pub kind: String,
    pub target: String,
    #[serde(rename = "expiresAt")]
    pub expires_at: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "code", content = "message", rename_all = "lowercase")]
pub enum Refusal {
    /// Interdit par la politique.
    Denied(String),
    /// Refusé par l'humain.
    Rejected(String),
    /// Autorisation expirée, déjà utilisée ou ne correspondant pas à l'action.
    Expired(String),
    /// Demande mal formée.
    Invalid(String),
    /// Erreur interne (base indisponible…).
    Internal(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuditEntry {
    pub seq: i64,
    pub at: String,
    #[serde(rename = "type")]
    pub kind_of_event: String,
    pub actor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub prev: String,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Integrity {
    pub ok: bool,
    pub count: usize,
    #[serde(rename = "brokenAt", skip_serializing_if = "Option::is_none")]
    pub broken_at: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// Qui répond aux demandes : en vrai, une fenêtre du système ; en test, un script.
pub trait Approver: Send + Sync {
    fn ask(&self, actor: &Actor, request: &Request) -> bool;
    fn confirm(&self, title: &str, message: &str) -> bool;
}

pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    })
}

pub struct Control {
    store: Arc<Store>,
    approver: Box<dyn Approver>,
    grants: Mutex<HashMap<String, Grant>>,
    /// Une seule demande à la fois : les fenêtres ne s'empilent pas et le journal reste ordonné.
    asking: Mutex<()>,
    clock: Clock,
    grant_ttl_ms: u64,
}

impl Control {
    pub fn new(store: Arc<Store>, approver: Box<dyn Approver>, clock: Clock) -> Self {
        Self {
            store,
            approver,
            grants: Mutex::new(HashMap::new()),
            asking: Mutex::new(()),
            clock,
            grant_ttl_ms: 2 * 60 * 1000,
        }
    }

    fn rule(&self, kind: &str) -> Option<Decision> {
        self.store
            .with(|c| {
                use rusqlite::OptionalExtension;
                c.query_row("SELECT decision FROM rules WHERE kind = ?1", [kind], |r| {
                    r.get::<_, String>(0)
                })
                .optional()
            })
            .ok()
            .flatten()
            .and_then(|d| Decision::parse(&d))
    }

    /// Décision pour cet acteur et ce type d'action (sans rien demander).
    pub fn check(&self, actor: &Actor, kind: &str) -> Decision {
        if !KINDS.contains(&kind) || (HUMAN_ONLY.contains(&kind) && !actor.is_human()) {
            return Decision::Deny;
        }
        let default = if kind == "project.edit" && !actor.is_agent() {
            Decision::Allow
        } else {
            Decision::Ask
        };
        // Les règles réglées par l'humain ne concernent que ses propres actions.
        let decided = if actor.is_human() {
            self.rule(kind).unwrap_or(default)
        } else {
            default
        };
        if decided == Decision::Allow && ALWAYS_ASK.contains(&kind) {
            Decision::Ask
        } else {
            decided
        }
    }

    /// Politique en vigueur pour tes propres actions.
    pub fn policy(&self) -> Vec<(String, Decision)> {
        let me = Actor::Human {
            user_id: "local".into(),
        };
        KINDS
            .iter()
            .map(|k| (k.to_string(), self.check(&me, k)))
            .collect()
    }

    /// Décide, demande si nécessaire, puis délivre une autorisation à usage unique.
    pub fn authorize(&self, actor: &Actor, request: &Request) -> Result<Grant, Refusal> {
        validate(request)?;
        let label = actor.label();
        let reason = redact(&request.reason);
        match self.check(actor, &request.kind) {
            Decision::Deny => {
                self.append(
                    "denied",
                    &label,
                    Some(&request.kind),
                    Some(&request.target),
                    Some(&reason),
                )?;
                return Err(Refusal::Denied(format!("Action interdite : {reason}")));
            }
            Decision::Allow => {
                self.append(
                    "allowed",
                    &label,
                    Some(&request.kind),
                    Some(&request.target),
                    Some(&reason),
                )?;
            }
            Decision::Ask => {
                let _one_at_a_time = self
                    .asking
                    .lock()
                    .map_err(|_| Refusal::Internal("Control indisponible".into()))?;
                self.append(
                    "requested",
                    &label,
                    Some(&request.kind),
                    Some(&request.target),
                    Some(&reason),
                )?;
                let approved = self.approver.ask(
                    actor,
                    &Request {
                        reason: reason.clone(),
                        details: request.details.as_ref().map(redact_value),
                        ..request.clone()
                    },
                );
                let event = if approved { "approved" } else { "rejected" };
                self.append(
                    event,
                    "humain:local",
                    Some(&request.kind),
                    Some(&request.target),
                    None,
                )?;
                if !approved {
                    return Err(Refusal::Rejected(format!("Refusé : {reason}")));
                }
            }
        }
        let grant = Grant {
            token: random_token(),
            kind: request.kind.clone(),
            target: request.target.clone(),
            expires_at: (self.clock)() + self.grant_ttl_ms,
        };
        self.grants
            .lock()
            .map_err(|_| Refusal::Internal("Control indisponible".into()))?
            .insert(grant.token.clone(), grant.clone());
        Ok(grant)
    }

    /// Utilise une autorisation : une seule fois, pour exactement cette action et cette cible, avant expiration.
    pub fn consume(
        &self,
        actor: &Actor,
        token: &str,
        kind: &str,
        target: &str,
    ) -> Result<(), Refusal> {
        let grant = self
            .grants
            .lock()
            .map_err(|_| Refusal::Internal("Control indisponible".into()))?
            .remove(token);
        let problem = match &grant {
            None => Some("autorisation inconnue ou déjà utilisée"),
            Some(g) if g.expires_at < (self.clock)() => Some("autorisation expirée"),
            Some(g) if g.kind != kind || g.target != target => {
                Some("autorisation donnée pour une autre action")
            }
            Some(_) => None,
        };
        match problem {
            None => {
                self.append("grant.used", &actor.label(), Some(kind), Some(target), None)?;
                Ok(())
            }
            Some(p) => {
                self.append(
                    "grant.refused",
                    &actor.label(),
                    Some(kind),
                    Some(target),
                    Some(p),
                )?;
                Err(Refusal::Expired(p.into()))
            }
        }
    }

    /// Utilise une autorisation dont la cible a été fixée au moment de la demande
    /// (le backend agit pour elle, sans connaître le projet). Renvoie cette cible.
    pub fn consume_kind(&self, actor: &Actor, token: &str, kind: &str) -> Result<String, Refusal> {
        let target = self
            .grants
            .lock()
            .map_err(|_| Refusal::Internal("Control indisponible".into()))?
            .get(token)
            .map(|g| g.target.clone())
            .unwrap_or_else(|| "?".into());
        self.consume(actor, token, kind, &target)?;
        Ok(target)
    }

    /// Autorise et utilise aussitôt : pour une action exécutée juste après par l'appelant.
    pub fn run(&self, actor: &Actor, request: &Request) -> Result<(), Refusal> {
        let grant = self.authorize(actor, request)?;
        self.consume(actor, &grant.token, &request.kind, &request.target)
    }

    /// Change une règle pour tes propres actions. Toujours confirmé dans une fenêtre du système :
    /// la page ne peut pas s'accorder elle-même plus de droits.
    pub fn set_rule(&self, kind: &str, decision: Decision) -> Result<(), Refusal> {
        if !KINDS.contains(&kind) {
            return Err(Refusal::Invalid(format!("action inconnue : {kind}")));
        }
        if decision == Decision::Allow && ALWAYS_ASK.contains(&kind) {
            return Err(Refusal::Denied(
                "Cette action demande toujours une approbation.".into(),
            ));
        }
        let _one_at_a_time = self
            .asking
            .lock()
            .map_err(|_| Refusal::Internal("Control indisponible".into()))?;
        let message = format!(
            "Nouvelle règle pour tes propres actions :\n\n{} → {}",
            kind_label(kind),
            decision.label()
        );
        if !self
            .approver
            .confirm("Forge · Modifier une règle", &message)
        {
            self.append(
                "rejected",
                "humain:local",
                Some(kind),
                Some("règles"),
                Some("changement de règle refusé"),
            )?;
            return Err(Refusal::Rejected("Règle inchangée.".into()));
        }
        self.store
            .with(|c| {
                c.execute(
                    "INSERT INTO rules (kind, decision) VALUES (?1, ?2) ON CONFLICT(kind) DO UPDATE SET decision = excluded.decision",
                    [kind, decision.as_str()],
                )
            })
            .map_err(Refusal::Internal)?;
        self.append(
            "rule.changed",
            "humain:local",
            Some(kind),
            Some("*"),
            Some(&format!("human → {}", decision.as_str())),
        )?;
        Ok(())
    }

    /// Ajoute une entrée au journal (jamais modifiée ensuite).
    pub fn append(
        &self,
        event: &str,
        actor: &str,
        kind: Option<&str>,
        target: Option<&str>,
        note: Option<&str>,
    ) -> Result<AuditEntry, Refusal> {
        let at = iso((self.clock)());
        let target = target.map(redact);
        let note = note.map(redact);
        self.store
            .with(|c| {
                let tx = c.unchecked_transaction()?;
                let last: Option<(i64, String)> = {
                    use rusqlite::OptionalExtension;
                    tx.query_row("SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?
                };
                let (seq, prev) = match last {
                    Some((s, h)) => (s + 1, h),
                    None => (0, GENESIS.to_string()),
                };
                let mut entry = AuditEntry {
                    seq,
                    at: at.clone(),
                    kind_of_event: event.into(),
                    actor: actor.into(),
                    kind: kind.map(Into::into),
                    target: target.clone(),
                    note: note.clone(),
                    prev,
                    hash: String::new(),
                };
                entry.hash = hash_of(&entry);
                tx.execute(
                    "INSERT INTO audit (seq, at, type, actor, kind, target, note, prev, hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    rusqlite::params![entry.seq, entry.at, entry.kind_of_event, entry.actor, entry.kind, entry.target, entry.note, entry.prev, entry.hash],
                )?;
                tx.commit()?;
                Ok(entry)
            })
            .map_err(Refusal::Internal)
    }

    pub fn audit(&self, limit: usize) -> Result<Vec<AuditEntry>, String> {
        let mut all = self.all_entries()?;
        let start = all.len().saturating_sub(limit);
        Ok(all.split_off(start))
    }

    fn all_entries(&self) -> Result<Vec<AuditEntry>, String> {
        self.store.with(|c| {
            let mut stmt = c.prepare("SELECT seq, at, type, actor, kind, target, note, prev, hash FROM audit ORDER BY seq")?;
            let rows = stmt.query_map([], |r| {
                Ok(AuditEntry {
                    seq: r.get(0)?,
                    at: r.get(1)?,
                    kind_of_event: r.get(2)?,
                    actor: r.get(3)?,
                    kind: r.get(4)?,
                    target: r.get(5)?,
                    note: r.get(6)?,
                    prev: r.get(7)?,
                    hash: r.get(8)?,
                })
            })?;
            rows.collect()
        })
    }

    /// Vérifie que le journal n'a pas été modifié en dehors de Forge.
    pub fn verify(&self) -> Result<Integrity, String> {
        let entries = self.all_entries()?;
        let mut prev = GENESIS.to_string();
        for (i, e) in entries.iter().enumerate() {
            let problem = if e.seq != i as i64 {
                Some("numérotation rompue")
            } else if e.prev != prev {
                Some("chaînage rompu")
            } else if hash_of(e) != e.hash {
                Some("entrée modifiée")
            } else {
                None
            };
            if let Some(p) = problem {
                return Ok(Integrity {
                    ok: false,
                    count: entries.len(),
                    broken_at: Some(i),
                    problem: Some(p.into()),
                });
            }
            prev = e.hash.clone();
        }
        Ok(Integrity {
            ok: true,
            count: entries.len(),
            broken_at: None,
            problem: None,
        })
    }
}

fn validate(r: &Request) -> Result<(), Refusal> {
    if r.target.trim().is_empty() || r.reason.trim().is_empty() {
        return Err(Refusal::Invalid(
            "demande incomplète (cible et raison obligatoires)".into(),
        ));
    }
    if r.reason.len() > 2000 || r.target.len() > 500 {
        return Err(Refusal::Invalid("demande trop longue".into()));
    }
    Ok(())
}

pub fn kind_label(kind: &str) -> &str {
    match kind {
        "project.edit" => "Modifier un projet",
        "deps.install" => "Installer ou mettre à jour",
        "fs.delete" => "Supprimer",
        "data.migrate" => "Migrer ou restaurer des données",
        "system.exec" => "Exécuter un programme",
        "deploy" => "Publier ou déployer",
        "ai.cloud.sensitive" => "Envoyer des données confidentielles à une IA distante",
        "net.download" => "Télécharger depuis Internet",
        "lab.approve" => "Approuver une amélioration de Forge",
        "github.push" => "Envoyer une amélioration sur GitHub",
        "module.enable" => "Activer un module créé avec Forge",
        "app.publish" => "Publier un jeu en application Android (APK)",
        other => other,
    }
}

/// Texte de la fenêtre d'approbation.
pub fn approval_text(actor: &Actor, request: &Request) -> String {
    let mut text = format!(
        "{}\n\nDemandé par : {}\nAction : {}\nCible : {}",
        request.reason,
        actor.describe(),
        kind_label(&request.kind),
        request.target
    );
    if let Some(Value::Object(details)) = &request.details {
        if !details.is_empty() {
            text.push_str("\n\nDétails :");
            for (k, v) in details.iter().take(12) {
                match v {
                    Value::Array(items) => {
                        text.push_str(&format!("\n• {} :", key_label(k)));
                        for item in items.iter().take(20) {
                            text.push_str(&format!("\n   – {}", short(&readable(item))));
                        }
                        if items.len() > 20 {
                            text.push_str(&format!("\n   … et {} autre(s)", items.len() - 20));
                        }
                    }
                    other => text.push_str(&format!(
                        "\n• {} : {}",
                        key_label(k),
                        short(&readable(other))
                    )),
                }
            }
        }
    }
    text.push_str("\n\nRien ne sera fait sans ton accord.");
    text
}

/// Noms de détails courants, en français.
fn key_label(k: &str) -> &str {
    match k {
        "items" => "Éléments",
        "from" => "Version actuelle",
        "to" => "Nouvelle version",
        "channel" => "Canal",
        "date" => "Date",
        other => other,
    }
}

/// Une valeur lisible par un humain : « Nom : 1.0.0 → 1.1.0 » plutôt que du JSON.
fn readable(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Object(o) => {
            let text = |k: &str| o.get(k).and_then(Value::as_str);
            match (text("name").or(text("id")), text("from"), text("to")) {
                (Some(n), Some(f), Some(t)) => format!("{n} : {f} → {t}"),
                _ => o
                    .iter()
                    .map(|(k, v)| format!("{k} : {}", readable(v)))
                    .collect::<Vec<_>>()
                    .join(", "),
            }
        }
        Value::Array(a) => a.iter().map(readable).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

fn short(s: &str) -> String {
    let mut out: String = s.chars().take(160).collect();
    if s.chars().count() > 160 {
        out.push('…');
    }
    out
}

fn hash_of(e: &AuditEntry) -> String {
    // Clés triées (serde_json::Map est ordonné) : même entrée → même empreinte.
    let mut v = json!({ "seq": e.seq, "at": e.at, "type": e.kind_of_event, "actor": e.actor, "prev": e.prev });
    let obj = v.as_object_mut().expect("objet");
    if let Some(k) = &e.kind {
        obj.insert("kind".into(), json!(k));
    }
    if let Some(t) = &e.target {
        obj.insert("target".into(), json!(t));
    }
    if let Some(n) = &e.note {
        obj.insert("note".into(), json!(n));
    }
    sha256_hex(v.to_string().as_bytes())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn random_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).expect("générateur aléatoire du système indisponible");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn iso(ms: u64) -> String {
    let t = time::OffsetDateTime::from_unix_timestamp_nanos(ms as i128 * 1_000_000)
        .unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    t.format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

pub const MASK: &str = "[masqué]";

fn patterns() -> &'static [Regex] {
    static P: OnceLock<Vec<Regex>> = OnceLock::new();
    P.get_or_init(|| {
        [
            r"AIza[0-9A-Za-z_-]{35}",
            r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}",
            r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}",
            r"\bgithub_pat_[A-Za-z0-9_]{20,}",
            r"\bxox[abprs]-[A-Za-z0-9-]{10,}",
            r"\bAKIA[0-9A-Z]{16}\b",
            r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
        ]
        .iter()
        .map(|p| Regex::new(p).expect("motif valide"))
        .collect()
    })
}

/// Masque ce qui ressemble à un secret (même règles que `core/src/secrets.ts`).
pub fn redact(text: &str) -> String {
    static BEARER: OnceLock<Regex> = OnceLock::new();
    static KEY_VALUE: OnceLock<Regex> = OnceLock::new();
    let mut out = text.to_string();
    for re in patterns() {
        out = re.replace_all(&out, MASK).into_owned();
    }
    let bearer = BEARER.get_or_init(|| {
        Regex::new(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}").expect("motif")
    });
    out = bearer
        .replace_all(&out, |c: &regex::Captures| format!("{} {MASK}", &c[1]))
        .into_owned();
    let kv = KEY_VALUE.get_or_init(|| {
        Regex::new(r#"(?i)\b(api[_-]?key|secret|token|password|mot[_ ]de[_ ]passe)(\s*[:=]\s*)("?)([^\s"',;]{4,})("?)"#).expect("motif")
    });
    out = kv
        .replace_all(&out, |c: &regex::Captures| {
            // Une référence « secret://… » n'est pas une valeur.
            if c[4].starts_with("//") {
                c[0].to_string()
            } else {
                format!("{}{}{MASK}", &c[1], &c[2])
            }
        })
        .into_owned();
    out
}

fn redact_value(v: &Value) -> Value {
    match v {
        Value::String(s) => Value::String(redact(s)),
        Value::Array(a) => Value::Array(a.iter().map(redact_value).collect()),
        Value::Object(o) => Value::Object(
            o.iter()
                .map(|(k, v)| (k.clone(), redact_value(v)))
                .collect(),
        ),
        other => other.clone(),
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// Répond selon un script ; retient ce qui a été demandé.
    pub struct Scripted {
        pub answers: Mutex<Vec<bool>>,
        pub asked: Mutex<Vec<String>>,
    }
    impl Scripted {
        pub fn new(answers: &[bool]) -> Self {
            Self {
                answers: Mutex::new(answers.iter().rev().copied().collect()),
                asked: Mutex::new(vec![]),
            }
        }
    }
    impl Approver for Arc<Scripted> {
        fn ask(&self, actor: &Actor, request: &Request) -> bool {
            self.asked
                .lock()
                .unwrap()
                .push(approval_text(actor, request));
            self.answers.lock().unwrap().pop().unwrap_or(false)
        }
        fn confirm(&self, _title: &str, message: &str) -> bool {
            self.asked.lock().unwrap().push(message.into());
            self.answers.lock().unwrap().pop().unwrap_or(false)
        }
    }

    pub fn human() -> Actor {
        Actor::Human {
            user_id: "local".into(),
        }
    }
    pub fn agent() -> Actor {
        Actor::Agent {
            role: "developer".into(),
            session_id: "s1".into(),
        }
    }
    pub fn req(kind: &str, target: &str) -> Request {
        Request {
            kind: kind.into(),
            target: target.into(),
            reason: format!("Test {kind}"),
            details: None,
        }
    }

    pub fn setup(answers: &[bool]) -> (Control, Arc<Scripted>, Arc<AtomicU64>, Arc<Store>) {
        let store = Arc::new(Store::memory().unwrap());
        let approver = Arc::new(Scripted::new(answers));
        let now = Arc::new(AtomicU64::new(1_800_000_000_000));
        let n = now.clone();
        let control = Control::new(
            store.clone(),
            Box::new(approver.clone()),
            Arc::new(move || n.load(Ordering::SeqCst)),
        );
        (control, approver, now, store)
    }

    #[test]
    fn politique_par_defaut() {
        let (c, ..) = setup(&[]);
        assert_eq!(c.check(&human(), "project.edit"), Decision::Allow);
        assert_eq!(c.check(&agent(), "project.edit"), Decision::Ask);
        for k in [
            "deps.install",
            "fs.delete",
            "data.migrate",
            "system.exec",
            "deploy",
            "ai.cloud.sensitive",
            "net.download",
            "lab.approve",
            "github.push",
            "module.enable",
            "app.publish",
        ] {
            assert_eq!(c.check(&human(), k), Decision::Ask, "{k}");
        }
        // Approuver une amélioration de Forge : l'humain seulement.
        assert_eq!(c.check(&agent(), "lab.approve"), Decision::Deny);
        assert_eq!(c.check(&agent(), "github.push"), Decision::Deny);
        assert_eq!(c.check(&agent(), "module.enable"), Decision::Deny);
        assert_eq!(c.check(&agent(), "app.publish"), Decision::Deny);
        assert_eq!(c.check(&human(), "inconnu"), Decision::Deny);
    }

    #[test]
    fn modification_ordinaire_autorisee_et_journalisee_sans_fenetre() {
        let (c, approver, ..) = setup(&[]);
        c.run(&human(), &req("project.edit", "prj_1")).unwrap();
        assert!(approver.asked.lock().unwrap().is_empty());
        let types: Vec<_> = c
            .audit(10)
            .unwrap()
            .into_iter()
            .map(|e| e.kind_of_event)
            .collect();
        assert_eq!(types, vec!["allowed", "grant.used"]);
    }

    #[test]
    fn action_sensible_demandee_refus_puis_accord() {
        let (c, approver, ..) = setup(&[false, true]);
        assert!(matches!(
            c.run(&human(), &req("fs.delete", "prj_1")),
            Err(Refusal::Rejected(_))
        ));
        c.run(&human(), &req("fs.delete", "prj_1")).unwrap();
        assert_eq!(approver.asked.lock().unwrap().len(), 2);
        assert!(approver.asked.lock().unwrap()[0].contains("Supprimer"));
        let types: Vec<_> = c
            .audit(10)
            .unwrap()
            .into_iter()
            .map(|e| e.kind_of_event)
            .collect();
        assert_eq!(
            types,
            vec![
                "requested",
                "rejected",
                "requested",
                "approved",
                "grant.used"
            ]
        );
    }

    #[test]
    fn action_inconnue_interdite() {
        let (c, approver, ..) = setup(&[true]);
        assert!(matches!(
            c.run(&human(), &req("format.disk", "/")),
            Err(Refusal::Denied(_))
        ));
        assert!(approver.asked.lock().unwrap().is_empty());
    }

    #[test]
    fn autorisation_a_usage_unique_liee_a_l_action_et_qui_expire() {
        let (c, _, now, _) = setup(&[true, true, true]);
        let g = c
            .authorize(&human(), &req("deps.install", "forge.audio"))
            .unwrap();
        assert!(matches!(
            c.consume(&human(), &g.token, "deps.install", "autre"),
            Err(Refusal::Expired(_))
        ));
        // Une tentative ratée consomme l'autorisation.
        assert!(c
            .consume(&human(), &g.token, "deps.install", "forge.audio")
            .is_err());

        let g = c
            .authorize(&human(), &req("deps.install", "forge.audio"))
            .unwrap();
        c.consume(&human(), &g.token, "deps.install", "forge.audio")
            .unwrap();
        assert!(c
            .consume(&human(), &g.token, "deps.install", "forge.audio")
            .is_err());

        let g = c
            .authorize(&human(), &req("deps.install", "forge.audio"))
            .unwrap();
        now.fetch_add(3 * 60 * 1000, Ordering::SeqCst);
        assert_eq!(
            c.consume(&human(), &g.token, "deps.install", "forge.audio"),
            Err(Refusal::Expired("autorisation expirée".into()))
        );
    }

    #[test]
    fn autorisation_consommee_par_le_backend_pour_sa_cible() {
        let (c, ..) = setup(&[true]);
        let g = c
            .authorize(&human(), &req("ai.cloud.sensitive", "prj_1"))
            .unwrap();
        assert!(c.consume_kind(&human(), &g.token, "deploy").is_err());
        let g = c
            .authorize(&human(), &req("project.edit", "prj_1"))
            .unwrap();
        assert_eq!(
            c.consume_kind(&human(), &g.token, "project.edit").unwrap(),
            "prj_1"
        );
        assert!(c.consume_kind(&human(), "inconnu", "project.edit").is_err());
    }

    #[test]
    fn regles_confirmees_dans_une_fenetre_du_systeme() {
        let (c, ..) = setup(&[false, true]);
        assert!(matches!(
            c.set_rule("fs.delete", Decision::Allow),
            Err(Refusal::Rejected(_))
        ));
        assert_eq!(c.check(&human(), "fs.delete"), Decision::Ask);
        c.set_rule("fs.delete", Decision::Allow).unwrap();
        assert_eq!(c.check(&human(), "fs.delete"), Decision::Allow);
        // La règle ne vaut que pour tes actions, jamais pour un agent IA.
        assert_eq!(c.check(&agent(), "fs.delete"), Decision::Ask);
        assert!(matches!(
            c.set_rule("deploy", Decision::Allow),
            Err(Refusal::Denied(_))
        ));
        assert!(matches!(
            c.set_rule("inconnu", Decision::Ask),
            Err(Refusal::Invalid(_))
        ));
    }

    #[test]
    fn journal_chaine_et_alteration_detectee() {
        let (c, _, _, store) = setup(&[true]);
        c.run(&human(), &req("project.edit", "a")).unwrap();
        c.run(&human(), &req("data.migrate", "b")).unwrap();
        let ok = c.verify().unwrap();
        assert!(ok.ok);
        assert_eq!(ok.count, 5);
        store
            .with(|db| db.execute("UPDATE audit SET target = 'falsifié' WHERE seq = 1", []))
            .unwrap();
        let bad = c.verify().unwrap();
        assert_eq!(
            (bad.ok, bad.broken_at, bad.problem.as_deref()),
            (false, Some(1), Some("entrée modifiée"))
        );
        store
            .with(|db| db.execute("DELETE FROM audit WHERE seq = 2", []))
            .unwrap();
        assert!(!c.verify().unwrap().ok);
    }

    #[test]
    fn secrets_masques_dans_le_journal_et_la_fenetre() {
        let (c, approver, ..) = setup(&[true]);
        let key = format!("AIza{}", "x".repeat(35));
        let r = Request {
            kind: "deploy".into(),
            target: "site".into(),
            reason: format!("Publier avec {key}"),
            details: Some(json!({ "jeton": format!("token={}", "y".repeat(20)) })),
        };
        c.run(&human(), &r).unwrap();
        let text = approver.asked.lock().unwrap()[0].clone();
        assert!(!text.contains(&key) && text.contains(MASK), "{text}");
        assert!(!text.contains(&"y".repeat(20)));
        assert!(c.audit(10).unwrap().iter().all(|e| !e
            .note
            .clone()
            .unwrap_or_default()
            .contains(&key)));
    }

    #[test]
    fn masquage_identique_au_web() {
        assert_eq!(
            redact("Authorization: Bearer abcdefghijklmnop"),
            format!("Authorization: Bearer {MASK}")
        );
        assert_eq!(redact("api_key=\"abcd1234\""), format!("api_key={MASK}"));
        assert_eq!(
            redact("ref secret://forge/proj/cle"),
            "ref secret://forge/proj/cle"
        );
        assert_eq!(redact("rien à cacher"), "rien à cacher");
    }

    #[test]
    fn details_lisibles_dans_la_fenetre() {
        let r = Request {
            kind: "deps.install".into(),
            target: "forge.ai.references".into(),
            reason: "Installer Références v1.1.0".into(),
            details: Some(
                json!({ "items": [{ "id": "forge.ai.references", "name": "Références", "from": "1.0.0", "to": "1.1.0", "notes": "x" }], "canal": "stable" }),
            ),
        };
        let text = approval_text(&human(), &r);
        assert!(
            text.contains("• Éléments :\n   – Références : 1.0.0 → 1.1.0"),
            "{text}"
        );
        assert!(text.contains("• canal : stable"));
        assert!(!text.contains('{'));
    }

    #[test]
    fn demande_mal_formee() {
        let (c, ..) = setup(&[]);
        assert!(matches!(
            c.authorize(&human(), &req("project.edit", " ")),
            Err(Refusal::Invalid(_))
        ));
        let parsed: Result<Actor, _> =
            serde_json::from_value(json!({ "kind": "human", "userId": "local", "role": "x" }));
        assert!(parsed.is_err(), "champ inconnu refusé");
    }
}
