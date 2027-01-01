//! Forge Lab, niveau 2 (phase 12d, voir docs/DOGFOODING.md) : envoyer une amélioration autorisée
//! sur GitHub, puis lire ses résultats.
//!
//! - Le jeton GitHub reste dans le trousseau du système (`TOKEN_REF`) : aucune commande ne le renvoie,
//!   il n'apparaît ni dans les erreurs ni dans le journal.
//! - L'envoi consomme une autorisation « github.push » (toujours demandée, humaine seulement) donnée
//!   pour l'**empreinte exacte** de la demande : le backend la recalcule et refuse tout écart.
//! - Le backend revérifie lui-même chaque fichier avec la carte des zones de CETTE application
//!   (embarquée à la construction) : Forge Builder et le Core ouvert, jamais le coffre.
//! - Il ne sait que **créer** : des objets Git, une branche `forge/lab/…` (jamais écraser une branche,
//!   jamais toucher `main`), puis une demande de fusion vers `main`. Ni modification, ni suppression,
//!   ni fusion : ces méthodes n'existent pas dans le client HTTP (GET et POST seulement).

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::OnceLock;

use crate::ai::Http;
use crate::control::{Actor, Control, Refusal};
use crate::forge_source::REPO;
use crate::secrets::Vault;

/// Le jeton GitHub de Forge Lab, dans le trousseau du système.
pub const TOKEN_REF: &str = "secret://forge/forge-lab/github";
const API: &str = "https://api.github.com";
pub const MAX_FILES: usize = 200;
pub const MAX_FILE_BYTES: usize = 1_000_000;
const MAX_BODY_BYTES: usize = 60_000;

/// Carte des zones de cette version de Forge, embarquée à la construction (la même que la page).
const ZONES_JSON: &str = include_str!("../../../../forge.zones.json");

#[derive(Deserialize)]
struct ZoneMap {
    format: u8,
    builder: Vec<String>,
    core: Vec<String>,
    protect: Vec<String>,
}

fn zones() -> &'static ZoneMap {
    static Z: OnceLock<ZoneMap> = OnceLock::new();
    Z.get_or_init(|| {
        let z: ZoneMap = serde_json::from_str(ZONES_JSON).expect("carte des zones lisible");
        assert_eq!(z.format, 2, "carte des zones : format 2 attendu");
        z
    })
}

/// Même règle que `pathProblem` (core/src/zones.ts) : chemin relatif, propre, hors de `.git`.
fn path_ok(path: &str) -> bool {
    if path.is_empty() || path.len() > 4096 || path.starts_with('/') {
        return false;
    }
    if path.chars().any(|c| c.is_control() || c == '\\') {
        return false;
    }
    path.split('/').all(|seg| {
        !seg.is_empty()
            && seg != "."
            && seg != ".."
            && !seg.ends_with('.')
            && !seg.ends_with(' ')
            && !seg.eq_ignore_ascii_case(".git")
    })
}

fn matches(pattern: &str, path: &str, ignore_case: bool) -> bool {
    let (pat, p) = if ignore_case {
        (pattern.to_lowercase(), path.to_lowercase())
    } else {
        (pattern.to_string(), path.to_string())
    };
    if let Some(name) = pat.strip_prefix("**/") {
        return p == name || p.ends_with(&format!("/{name}"));
    }
    if pat.ends_with('/') {
        return p.starts_with(&pat);
    }
    p == pat
}

/// Vrai si Forge peut proposer de modifier ce chemin : Forge Builder ou le Core ouvert, jamais le coffre
/// (même logique que `canPropose`).
pub fn can_propose(path: &str) -> bool {
    let z = zones();
    path_ok(path)
        && !z.protect.iter().any(|p| matches(p, path, true))
        && z.builder
            .iter()
            .chain(&z.core)
            .any(|p| matches(p, path, false))
}

/// Chemins acceptés dans un patch (même règle que `PATCH_PATH`, packages/lab/src/patch.ts).
fn simple_path(path: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re =
        RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9._+@-]+(/[A-Za-z0-9._+@-]+)*$").expect("motif"));
    re.is_match(path) && path_ok(path)
}

pub fn valid_branch(branch: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^forge/lab/[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$").expect("motif")
    })
    .is_match(branch)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn sha256(text: &str) -> String {
    hex(&Sha256::digest(text.as_bytes()))
}
fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PushFile {
    pub path: String,
    pub content: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PushRequest {
    pub base: String,
    pub branch: String,
    pub title: String,
    pub body: String,
    pub sha256: String,
    pub files: Vec<PushFile>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PushResult {
    pub branch: String,
    pub commit: String,
    pub pr: u64,
    pub url: String,
}

/// Empreinte de la demande : la même que `pushDigest` (packages/lab/src/level2.ts).
pub fn digest(req: &PushRequest) -> String {
    let mut lines = vec![
        "forge-lab-push/1".to_string(),
        req.base.clone(),
        req.branch.clone(),
        req.title.clone(),
        sha256(&req.body),
        req.sha256.clone(),
    ];
    for f in &req.files {
        let h = f
            .content
            .as_deref()
            .map(sha256)
            .unwrap_or_else(|| "-".into());
        lines.push(format!("{}\t{h}", f.path));
    }
    sha256(&format!("{}\n", lines.join("\n")))
}

/// Cible de l'autorisation (la même que `pushTarget`).
pub fn target(digest: &str) -> String {
    format!("github:{REPO}#{digest}")
}

/// Vérifie la demande : forme, taille, et aucun fichier du coffre.
pub fn validate(req: &PushRequest) -> Result<(), String> {
    if !is_hex(&req.base, 40) {
        return Err("commit de départ invalide".into());
    }
    if !is_hex(&req.sha256, 64) {
        return Err("empreinte invalide".into());
    }
    if !valid_branch(&req.branch) {
        return Err("nom de branche refusé : seulement forge/lab/…".into());
    }
    let title = req.title.trim();
    if title.is_empty()
        || req.title.chars().count() > 200
        || req.title.chars().any(char::is_control)
    {
        return Err("titre vide, trop long ou avec un caractère de contrôle".into());
    }
    if req.body.len() > MAX_BODY_BYTES {
        return Err("texte de la demande trop long".into());
    }
    if req.files.is_empty() || req.files.len() > MAX_FILES {
        return Err(format!("entre 1 et {MAX_FILES} fichiers"));
    }
    let mut seen = HashSet::new();
    let mut previous: Option<&str> = None;
    for f in &req.files {
        if previous.is_some_and(|p| p >= f.path.as_str()) || !seen.insert(f.path.as_str()) {
            return Err("fichiers non triés ou en double".into());
        }
        previous = Some(&f.path);
        if !simple_path(&f.path) {
            return Err(format!("chemin refusé : {}", f.path));
        }
        if !can_propose(&f.path) {
            return Err(format!("fichier au coffre de Forge : {}", f.path));
        }
        if let Some(c) = &f.content {
            if c.len() > MAX_FILE_BYTES || c.contains('\0') {
                return Err(format!("fichier binaire ou trop gros : {}", f.path));
            }
        }
    }
    Ok(())
}

fn token(vault: &dyn Vault) -> Result<String, Refusal> {
    vault
        .read(TOKEN_REF)
        .map_err(Refusal::Internal)?
        .filter(|t| !t.trim().is_empty())
        .ok_or_else(|| {
            Refusal::Invalid(
                "aucun jeton GitHub enregistré : ajoute-le dans « Améliorer Forge »".into(),
            )
        })
}

/// Message clair pour une réponse d'erreur de GitHub (sans jamais reprendre le jeton).
fn github_error(what: &str, status: u16) -> Refusal {
    let why = match status {
        401 => "jeton refusé par GitHub (expiré ou révoqué)",
        403 => "le jeton n'a pas ce droit, ou GitHub limite les requêtes pour le moment",
        404 => "dépôt ou commit introuvable avec ce jeton (le jeton doit donner accès à ce dépôt)",
        409 | 422 => "GitHub a refusé la demande (branche déjà existante, ou contenu refusé)",
        _ => "réponse inattendue de GitHub",
    };
    Refusal::Internal(format!("{what} : {why} (code {status})"))
}

/// Un appel à l'API de GitHub sur le dépôt de Forge, avec le jeton.
fn call(
    http: &dyn Http,
    token: &str,
    method: &str,
    path: &str,
    body: Option<Value>,
    what: &str,
    expect: &[u16],
) -> Result<Value, Refusal> {
    let url = format!("{API}/repos/{REPO}/{path}");
    let text = body.map(|b| b.to_string());
    let reply = http
        .send(method, &url, text.as_deref(), Some(token))
        .map_err(|e| Refusal::Internal(format!("{what} : {e}")))?;
    if !expect.contains(&reply.status) {
        return Err(github_error(what, reply.status));
    }
    serde_json::from_str(&reply.text)
        .map_err(|_| Refusal::Internal(format!("{what} : réponse illisible")))
}

fn sha_of(v: &Value, pointer: &str, what: &str) -> Result<String, Refusal> {
    v.pointer(pointer)
        .and_then(Value::as_str)
        .filter(|s| is_hex(s, 40))
        .map(str::to_string)
        .ok_or_else(|| Refusal::Internal(format!("{what} : réponse illisible")))
}

/// Envoie l'amélioration : consomme l'autorisation, revérifie tout, crée la branche et la demande de fusion.
pub fn push(
    control: &Control,
    vault: &dyn Vault,
    http: &dyn Http,
    actor: &Actor,
    grant: &str,
    req: &PushRequest,
) -> Result<PushResult, Refusal> {
    validate(req).map_err(Refusal::Invalid)?;
    let digest = digest(req);
    // L'autorisation a été donnée pour cette empreinte exacte (fichiers et commit montrés dans la demande).
    control.consume(actor, grant, "github.push", &target(&digest))?;
    let token = token(vault)?;
    let t = token.as_str();

    let base = call(
        http,
        t,
        "GET",
        &format!("git/commits/{}", req.base),
        None,
        "Lecture du commit de départ",
        &[200],
    )?;
    let base_tree = sha_of(&base, "/tree/sha", "Lecture du commit de départ")?;

    let mut entries = Vec::with_capacity(req.files.len());
    for f in &req.files {
        let sha = match &f.content {
            Some(content) => {
                let blob = call(
                    http,
                    t,
                    "POST",
                    "git/blobs",
                    Some(json!({ "content": content, "encoding": "utf-8" })),
                    "Envoi d'un fichier",
                    &[201],
                )?;
                Value::String(sha_of(&blob, "/sha", "Envoi d'un fichier")?)
            }
            None => Value::Null,
        };
        entries.push(json!({ "path": f.path, "mode": "100644", "type": "blob", "sha": sha }));
    }
    let tree = call(
        http,
        t,
        "POST",
        "git/trees",
        Some(json!({ "base_tree": base_tree, "tree": entries })),
        "Création de l'arbre",
        &[201],
    )?;
    let tree_sha = sha_of(&tree, "/sha", "Création de l'arbre")?;
    let message = format!(
        "{}\n\nForge Lab (niveau 2) · empreinte du patch autorisé : {}\nEmpreinte de l'envoi : {digest}",
        req.title.trim(),
        req.sha256
    );
    let commit = call(
        http,
        t,
        "POST",
        "git/commits",
        Some(json!({ "message": message, "tree": tree_sha, "parents": [req.base] })),
        "Création du commit",
        &[201],
    )?;
    let commit_sha = sha_of(&commit, "/sha", "Création du commit")?;
    // Création seulement : si la branche existe déjà, GitHub refuse (422) et rien n'est écrasé.
    call(
        http,
        t,
        "POST",
        "git/refs",
        Some(json!({ "ref": format!("refs/heads/{}", req.branch), "sha": commit_sha })),
        "Création de la branche",
        &[201],
    )?;
    let pr = call(
        http,
        t,
        "POST",
        "pulls",
        Some(
            json!({ "title": req.title.trim(), "head": req.branch, "base": "main", "body": req.body }),
        ),
        "Ouverture de la demande de fusion",
        &[201],
    )?;
    let number = pr.get("number").and_then(Value::as_u64).ok_or_else(|| {
        Refusal::Internal("Ouverture de la demande de fusion : réponse illisible".into())
    })?;
    let url = format!("https://github.com/{REPO}/pull/{number}");
    control.append(
        "github.pushed",
        &actor.label(),
        Some("github.push"),
        Some(&req.branch),
        Some(&format!(
            "demande n°{number} · commit {commit_sha} · {} fichier(s)",
            req.files.len()
        )),
    )?;
    Ok(PushResult {
        branch: req.branch.clone(),
        commit: commit_sha,
        pr: number,
        url,
    })
}

fn checks_of(v: &Value) -> Vec<Value> {
    v.get("check_runs")
        .and_then(Value::as_array)
        .map(|runs| {
            runs.iter()
                .map(|r| {
                    json!({
                        "name": r.get("name").and_then(Value::as_str).unwrap_or(""),
                        "status": r.get("status").and_then(Value::as_str).unwrap_or(""),
                        "conclusion": r.get("conclusion").and_then(Value::as_str),
                        "url": r.get("html_url").and_then(Value::as_str).unwrap_or(""),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn statuses_of(v: &Value) -> Vec<Value> {
    v.get("statuses")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .map(|s| {
                    json!({
                        "context": s.get("context").and_then(Value::as_str).unwrap_or(""),
                        "state": s.get("state").and_then(Value::as_str).unwrap_or(""),
                        "description": s.get("description").and_then(Value::as_str).unwrap_or(""),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Lit l'état d'une branche de Forge Lab : sa demande de fusion, les vérifications et la Garde du noyau.
/// Lecture seule ; le jeton sert seulement à ne pas être limité par GitHub.
pub fn status(
    vault: &dyn Vault,
    http: &dyn Http,
    branch: &str,
    installed: Option<&str>,
) -> Result<Value, Refusal> {
    if !valid_branch(branch) {
        return Err(Refusal::Invalid(
            "nom de branche refusé : seulement forge/lab/…".into(),
        ));
    }
    let token = token(vault)?;
    let t = token.as_str();
    let owner = REPO.split('/').next().unwrap_or_default();
    let pulls = call(
        http,
        t,
        "GET",
        &format!("pulls?state=all&head={owner}:{branch}"),
        None,
        "Lecture de la demande de fusion",
        &[200],
    )?;
    let Some(pr) = pulls.as_array().and_then(|a| a.first()) else {
        return Ok(json!({ "pr": null, "checks": [], "statuses": [] }));
    };
    let head = sha_of(pr, "/head/sha", "Lecture de la demande de fusion")?;
    let checks = call(
        http,
        t,
        "GET",
        &format!("commits/{head}/check-runs?per_page=100"),
        None,
        "Lecture des vérifications",
        &[200],
    )?;
    let statuses = call(
        http,
        t,
        "GET",
        &format!("commits/{head}/status"),
        None,
        "Lecture de la Garde du noyau",
        &[200],
    )?;
    let merged = pr.get("merged_at").is_some_and(|m| !m.is_null());
    let merge_commit = pr
        .get("merge_commit_sha")
        .and_then(Value::as_str)
        .filter(|s| merged && is_hex(s, 40));
    // 12e : après ta fusion, la construction de la nouvelle version (sur le commit de fusion),
    // puis : cette application contient-elle ce commit ? (comparaison avec le commit embarqué)
    let release = match merge_commit {
        None => Value::Null,
        Some(sha) => {
            let built = call(
                http,
                t,
                "GET",
                &format!("commits/{sha}/check-runs?per_page=100"),
                None,
                "Lecture de la construction",
                &[200],
            )?;
            let contains = match installed.filter(|c| is_hex(c, 40)) {
                None => Value::Null,
                Some(app) => {
                    let cmp = call(
                        http,
                        t,
                        "GET",
                        &format!("compare/{sha}...{app}"),
                        None,
                        "Comparaison avec cette application",
                        &[200, 404],
                    )?;
                    match cmp.get("status").and_then(Value::as_str) {
                        Some("identical") | Some("ahead") => Value::Bool(true),
                        Some("behind") | Some("diverged") => Value::Bool(false),
                        // Commit inconnu de GitHub (construction locale non envoyée) : on ne sait pas.
                        _ => Value::Null,
                    }
                }
            };
            json!({ "commit": sha, "checks": checks_of(&built), "installed": contains })
        }
    };
    Ok(json!({
        "pr": {
            "number": pr.get("number").and_then(Value::as_u64).unwrap_or(0),
            "url": pr.get("html_url").and_then(Value::as_str).unwrap_or(""),
            "state": pr.get("state").and_then(Value::as_str).unwrap_or("open"),
            "merged": merged,
            "mergeCommit": merge_commit,
            "head": head,
        },
        "checks": checks_of(&checks),
        "statuses": statuses_of(&statuses),
        "release": release,
    }))
}

/// État du jeton : enregistré ou non, et s'il permet d'écrire dans le dépôt de Forge.
pub fn token_status(vault: &dyn Vault, http: &dyn Http) -> Result<Value, Refusal> {
    let Some(token) = vault
        .read(TOKEN_REF)
        .map_err(Refusal::Internal)?
        .filter(|t| !t.trim().is_empty())
    else {
        return Ok(json!({ "configured": false, "canPush": false }));
    };
    let repo = call(
        http,
        &token,
        "GET",
        "",
        None,
        "Vérification du jeton",
        &[200],
    );
    Ok(match repo {
        Ok(v) => json!({
            "configured": true,
            "canPush": v.pointer("/permissions/push").and_then(Value::as_bool).unwrap_or(false),
        }),
        Err(
            Refusal::Internal(m)
            | Refusal::Invalid(m)
            | Refusal::Denied(m)
            | Refusal::Rejected(m)
            | Refusal::Expired(m),
        ) => {
            json!({ "configured": true, "canPush": false, "problem": m })
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::HttpReply;
    use crate::control::tests::{agent, human, setup};
    use crate::control::Request;
    use crate::secrets::MemoryVault;
    use std::sync::Mutex;

    const BASE: &str = "0123456789abcdef0123456789abcdef01234567";
    const TOKEN: &str = "github_pat_JETON_SECRET_0000000000";

    /// Faux GitHub : enregistre chaque appel et répond comme l'API.
    #[derive(Default)]
    struct FakeGitHub {
        calls: Mutex<Vec<(String, String, Option<String>, Option<String>)>>,
        refuse_ref: bool,
        merged: bool,
    }
    impl Http for FakeGitHub {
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
                body.map(str::to_string),
                bearer.map(str::to_string),
            ));
            let path = url
                .strip_prefix(&format!("{API}/repos/{REPO}/"))
                .unwrap_or(url);
            let (status, text) = match (method, path) {
                ("GET", p) if p.starts_with("git/commits/") => {
                    (200, json!({ "tree": { "sha": "a".repeat(40) } }))
                }
                ("POST", "git/blobs") => (201, json!({ "sha": "b".repeat(40) })),
                ("POST", "git/trees") => (201, json!({ "sha": "c".repeat(40) })),
                ("POST", "git/commits") => (201, json!({ "sha": "d".repeat(40) })),
                ("POST", "git/refs") if self.refuse_ref => {
                    (422, json!({ "message": "Reference already exists" }))
                }
                ("POST", "git/refs") => (201, json!({ "ref": "x" })),
                ("POST", "pulls") => (201, json!({ "number": 42 })),
                ("GET", p) if p.starts_with("pulls?") => (
                    200,
                    json!([{ "number": 42, "html_url": "https://github.com/x/pull/42", "state": if self.merged { "closed" } else { "open" }, "merged_at": if self.merged { json!("2026-12-19T10:00:00Z") } else { Value::Null }, "merge_commit_sha": "e".repeat(40), "head": { "sha": "d".repeat(40) } }]),
                ),
                ("GET", p) if p.starts_with("compare/") => {
                    let app = p.rsplit("...").next().unwrap_or_default();
                    match app.chars().next() {
                        Some('a') => (200, json!({ "status": "ahead" })),
                        Some('b') => (200, json!({ "status": "behind" })),
                        _ => (404, json!({ "message": "Not Found" })),
                    }
                }
                ("GET", p) if p.ends_with("/check-runs?per_page=100") => (
                    200,
                    json!({ "check_runs": [{ "name": "Forge Lab · comparaison", "status": "completed", "conclusion": "success", "html_url": "https://github.com/x/runs/1", "output": { "text": "beaucoup de texte" } }] }),
                ),
                ("GET", p) if p.ends_with("/status") => (
                    200,
                    json!({ "statuses": [{ "context": "Garde du noyau", "state": "success", "description": "Acceptée", "target_url": "x" }] }),
                ),
                ("GET", "") => (200, json!({ "permissions": { "push": true } })),
                _ => (404, json!({})),
            };
            Ok(HttpReply {
                status,
                text: text.to_string(),
            })
        }
    }

    fn request() -> PushRequest {
        PushRequest {
            base: BASE.into(),
            branch: "forge/lab/titre-plus-clair-0a1b2c3d".into(),
            title: "Titre plus clair".into(),
            body: "Rapport".into(),
            sha256: "f".repeat(64),
            files: vec![
                PushFile {
                    path: "apps/forge-web/src/views/Projects.tsx".into(),
                    content: Some("export const titre = 'Mes projets';\n".into()),
                },
                PushFile {
                    path: "studio/code/src/vieux.ts".into(),
                    content: None,
                },
            ],
        }
    }

    fn vault() -> MemoryVault {
        let v = MemoryVault::default();
        v.set(TOKEN_REF, TOKEN).unwrap();
        v
    }

    fn grant(c: &Control, req: &PushRequest) -> String {
        c.authorize(
            &human(),
            &Request {
                kind: "github.push".into(),
                target: target(&digest(req)),
                reason: "Envoyer".into(),
                details: None,
            },
        )
        .unwrap()
        .token
    }

    #[test]
    fn zones_identiques_a_la_page() {
        assert!(can_propose("apps/forge-web/src/views/Projects.tsx"));
        assert!(can_propose("modules/exemple/index.ts"));
        assert!(
            !can_propose("apps/forge-web/src/views/Control.tsx"),
            "protégé dans un dossier Builder"
        );
        assert!(
            !can_propose("apps/forge-web/src/views/control.tsx"),
            "casse ignorée pour les fichiers protégés"
        );
        assert!(!can_propose("studio/code/package.json"));
        assert!(can_propose("core/src/cache.ts"), "Core ouvert");
        assert!(!can_propose("core/src/Cache.ts"), "casse respectée");
        assert!(!can_propose("core/src/gate.ts"));
        assert!(!can_propose("packages/web-app/src/box/page.ts"));
        assert!(!can_propose("core/src/kernel.ts"));
        assert!(!can_propose(".github/workflows/ci.yml"));
        assert!(!can_propose("forge.zones.json"));
        assert!(!can_propose("modules/../core/x.ts"));
        assert!(!can_propose("modules/.git/config"));
    }

    #[test]
    fn empreinte_identique_a_celle_de_la_page() {
        // Même calcul que pushDigest (packages/lab/test/level2.test.ts vérifie la même valeur).
        assert_eq!(
            digest(&request()),
            "720bfa6056cc415496ee01541cb045469014deb898971aac663aa8e8d82e8173"
        );
        let mut other = request();
        other.files[0].content = Some("autre".into());
        assert_ne!(digest(&request()), digest(&other));
    }

    #[test]
    fn demandes_refusees() {
        let bad = |f: &dyn Fn(&mut PushRequest)| {
            let mut r = request();
            f(&mut r);
            validate(&r).unwrap_err()
        };
        assert!(validate(&request()).is_ok());
        assert!(bad(&|r| r.branch = "main".into()).contains("branche"));
        assert!(bad(&|r| r.branch = "forge/lab/../main".into()).contains("branche"));
        assert!(bad(&|r| r.branch = "forge/autre/x".into()).contains("branche"));
        assert!(
            bad(&|r| r.files[0].path = "core/src/kernel.ts".into()).contains("au coffre de Forge")
        );
        assert!(
            bad(&|r| r.files[0].path = ".github/workflows/ci.yml".into())
                .contains("au coffre de Forge")
        );
        assert!(
            bad(&|r| r.files[0].path = "apps/forge-web/src/views/Control.tsx".into())
                .contains("au coffre de Forge")
        );
        assert!(bad(&|r| r.files.reverse()).contains("triés"));
        assert!(bad(&|r| r.files[1].path = r.files[0].path.clone()).contains("triés"));
        assert!(bad(&|r| r.files[0].content = Some("a\0b".into())).contains("binaire"));
        assert!(bad(&|r| r.base = "main".into()).contains("départ"));
        assert!(bad(&|r| r.title = "a\nb".into()).contains("titre"));
        assert!(bad(&|r| r.files.clear()).contains("fichiers"));
    }

    #[test]
    fn envoi_complet_avec_l_autorisation_de_cette_empreinte() {
        let (c, ..) = setup(&[true]);
        let (v, http) = (vault(), FakeGitHub::default());
        let req = request();
        let g = grant(&c, &req);
        let out = push(&c, &v, &http, &human(), &g, &req).unwrap();
        assert_eq!(
            out,
            PushResult {
                branch: req.branch.clone(),
                commit: "d".repeat(40),
                pr: 42,
                url: format!("https://github.com/{REPO}/pull/42")
            }
        );
        let calls = http.calls.lock().unwrap();
        let steps: Vec<_> = calls
            .iter()
            .map(|(m, u, ..)| {
                format!(
                    "{m} {}",
                    u.trim_start_matches(&format!("{API}/repos/{REPO}/"))
                )
            })
            .collect();
        assert_eq!(
            steps,
            vec![
                format!("GET git/commits/{BASE}"),
                "POST git/blobs".into(),
                "POST git/trees".into(),
                "POST git/commits".into(),
                "POST git/refs".into(),
                "POST pulls".into()
            ]
        );
        // Le jeton part seulement vers GitHub, dans l'en-tête ; la suppression est une entrée sans contenu.
        assert!(calls.iter().all(
            |(_, u, _, b)| u.starts_with(&format!("{API}/repos/{REPO}/"))
                && b.as_deref() == Some(TOKEN)
        ));
        let tree: Value = serde_json::from_str(calls[2].2.as_deref().unwrap()).unwrap();
        assert_eq!(
            tree["tree"][1],
            json!({ "path": "studio/code/src/vieux.ts", "mode": "100644", "type": "blob", "sha": null })
        );
        let r: Value = serde_json::from_str(calls[4].2.as_deref().unwrap()).unwrap();
        assert_eq!(r["ref"], "refs/heads/forge/lab/titre-plus-clair-0a1b2c3d");
        let pr: Value = serde_json::from_str(calls[5].2.as_deref().unwrap()).unwrap();
        assert_eq!(pr["base"], "main");
        // Journalisé, sans le jeton.
        let audit = c.audit(20).unwrap();
        assert!(audit.iter().any(|e| e.kind_of_event == "github.pushed"));
        assert!(!serde_json::to_string(&audit).unwrap().contains(TOKEN));
    }

    #[test]
    fn rien_n_est_envoye_sans_l_autorisation_exacte() {
        let (c, ..) = setup(&[true, true]);
        let (v, http) = (vault(), FakeGitHub::default());
        let req = request();
        let g = grant(&c, &req);
        // Contenu changé après l'autorisation : refusé, aucun appel à GitHub.
        let mut changed = req.clone();
        changed.files[0].content = Some("autre chose".into());
        assert!(push(&c, &v, &http, &human(), &g, &changed).is_err());
        // L'autorisation est consommée par la tentative : elle ne resservira pas.
        assert!(push(&c, &v, &http, &human(), &g, &req).is_err());
        // Un agent ne peut pas obtenir cette autorisation.
        assert!(c
            .authorize(
                &agent(),
                &Request {
                    kind: "github.push".into(),
                    target: target(&digest(&req)),
                    reason: "x".into(),
                    details: None
                }
            )
            .is_err());
        assert!(http.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn sans_jeton_rien_ne_part() {
        let (c, ..) = setup(&[true]);
        let http = FakeGitHub::default();
        let req = request();
        let g = grant(&c, &req);
        let err = push(&c, &MemoryVault::default(), &http, &human(), &g, &req).unwrap_err();
        assert!(format!("{err:?}").contains("aucun jeton"));
        assert!(http.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn une_branche_existante_n_est_jamais_ecrasee() {
        let (c, ..) = setup(&[true]);
        let (v, http) = (
            vault(),
            FakeGitHub {
                refuse_ref: true,
                ..Default::default()
            },
        );
        let req = request();
        let g = grant(&c, &req);
        let err = push(&c, &v, &http, &human(), &g, &req).unwrap_err();
        assert!(format!("{err:?}").contains("Création de la branche"));
        assert!(!format!("{err:?}").contains(TOKEN));
        // Aucune demande de fusion ouverte, et aucune méthode autre que GET/POST.
        let calls = http.calls.lock().unwrap();
        assert!(calls.iter().all(|(m, ..)| m == "GET" || m == "POST"));
        assert!(!calls.iter().any(|(_, u, ..)| u.ends_with("/pulls")));
    }

    #[test]
    fn suivi_resume_sans_details_inutiles() {
        let (v, http) = (vault(), FakeGitHub::default());
        let s = status(&v, &http, "forge/lab/titre-plus-clair-0a1b2c3d", None).unwrap();
        assert_eq!(s["pr"]["number"], 42);
        assert_eq!(s["pr"]["merged"], false);
        assert_eq!(s["pr"]["mergeCommit"], Value::Null);
        assert_eq!(
            s["checks"][0],
            json!({ "name": "Forge Lab · comparaison", "status": "completed", "conclusion": "success", "url": "https://github.com/x/runs/1" })
        );
        assert_eq!(s["statuses"][0]["context"], "Garde du noyau");
        assert_eq!(s["release"], Value::Null);
        assert!(status(&v, &http, "main", None).is_err());
        assert_eq!(
            token_status(&v, &http).unwrap(),
            json!({ "configured": true, "canPush": true })
        );
        assert_eq!(
            token_status(&MemoryVault::default(), &http).unwrap(),
            json!({ "configured": false, "canPush": false })
        );
    }

    #[test]
    fn apres_la_fusion_construite_puis_contenue_dans_cette_application() {
        let v = vault();
        let http = FakeGitHub {
            merged: true,
            ..Default::default()
        };
        let branch = "forge/lab/titre-plus-clair-0a1b2c3d";
        let merge = "e".repeat(40);
        let s = status(&v, &http, branch, Some(&"a".repeat(40))).unwrap();
        assert_eq!(s["pr"]["mergeCommit"], json!(merge));
        assert_eq!(s["release"]["commit"], json!(merge));
        assert_eq!(s["release"]["installed"], json!(true));
        assert_eq!(s["release"]["checks"][0]["name"], "Forge Lab · comparaison");
        let s = status(&v, &http, branch, Some(&"b".repeat(40))).unwrap();
        assert_eq!(s["release"]["installed"], json!(false));
        // Commit inconnu de GitHub, ou absent : « on ne sait pas », sans erreur.
        let s = status(&v, &http, branch, Some(&"c".repeat(40))).unwrap();
        assert_eq!(s["release"]["installed"], Value::Null);
        let s = status(&v, &http, branch, Some("pas-un-commit")).unwrap();
        assert_eq!(s["release"]["installed"], Value::Null);
        let calls = http.calls.lock().unwrap();
        assert!(calls
            .iter()
            .any(|(_, u, ..)| u.ends_with(&format!("commits/{merge}/check-runs?per_page=100"))));
        assert!(calls.iter().all(|(m, ..)| m == "GET"));
    }
}
