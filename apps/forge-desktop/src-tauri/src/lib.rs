//! Forge pour ordinateur : la même interface que Forge web, avec un backend Rust qui
//! garde les données (SQLite), les secrets (trousseau du système) et la décision finale
//! sur les actions sensibles (Forge Control, fenêtres du système).

pub mod ai;
pub mod control;
pub mod finder;
pub mod forge_source;
pub mod game_update;
pub mod github;
pub mod phone;
pub mod publication;
pub mod secrets;
pub mod storage;
pub mod web_game;
/// Le même réglage que les jeux publiés pour Linux.
#[cfg(target_os = "linux")]
#[path = "../../../player-desktop/src/webkit.rs"]
mod webkit;

use control::{Actor, Approver, Control, Decision, Refusal, Request};
#[cfg(not(target_os = "android"))]
use secrets::SystemVault;
use secrets::{parse_ref, Vault};
use serde::Serialize;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use storage::Store;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Cette application est celle de Forge : les données et secrets des autres marques lui sont fermés.
pub const BRAND: &str = "forge";
const MAX_SECRET_BYTES: usize = 16 * 1024;
const MAX_EXPORT_BYTES: usize = 64 * 1024 * 1024;
/// Un fichier binaire enregistré tel quel : assez pour un installateur Forge (plus de 64 Mo).
const MAX_BINARY_EXPORT_BYTES: usize = 160 * 1024 * 1024;

pub struct Backend {
    pub store: Arc<Store>,
    pub control: Arc<Control>,
    pub vault: Arc<dyn Vault>,
    pub http: Arc<dyn ai::Http>,
    pub engines: ai::LocalEngines,
    pub streams: ai::Streams,
    pub downloads: forge_source::Downloads,
    /// L'IA du téléphone (Android seulement).
    pub phone: Option<phone::PhoneAi>,
    pub updates: game_update::Updates,
    /// Le fichier que la page est en train de donner (voir `parcel_add`).
    pub parcel: Mutex<Vec<u8>>,
}

impl Backend {
    fn phone(&self) -> CmdResult<&phone::PhoneAi> {
        self.phone
            .as_ref()
            .ok_or_else(|| Refusal::Denied("Réservé à Forge sur Android.".into()))
    }
}

type Shared = Arc<Backend>;
pub(crate) type CmdResult<T> = Result<T, Refusal>;

pub(crate) fn internal(e: impl ToString) -> Refusal {
    Refusal::Internal(e.to_string())
}

/// Exécute un travail qui peut attendre une réponse humaine, hors du fil de l'interface.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(internal)?
}

// ---------------------------------------------------------------- Stockage

#[tauri::command]
fn storage_get(state: State<'_, Shared>, key: String) -> CmdResult<Option<String>> {
    state.store.get(&key).map_err(internal)
}

#[tauri::command]
fn storage_set(state: State<'_, Shared>, key: String, value: String) -> CmdResult<()> {
    state.store.set(&key, &value).map_err(Refusal::Invalid)
}

#[tauri::command]
fn storage_delete(state: State<'_, Shared>, key: String) -> CmdResult<()> {
    state.store.delete(&key).map_err(internal)
}

#[tauri::command]
fn storage_keys(state: State<'_, Shared>, prefix: String) -> CmdResult<Vec<String>> {
    state.store.keys(&prefix).map_err(internal)
}

// ---------------------------------------------------------------- Recherche dans les projets

type Index = Arc<finder::Finder>;

#[tauri::command]
fn finder_versions(
    index: State<'_, Index>,
) -> CmdResult<std::collections::HashMap<String, String>> {
    index.versions().map_err(internal)
}

#[tauri::command]
async fn finder_put(
    index: State<'_, Index>,
    source: String,
    version: String,
    files: Vec<finder::File>,
) -> CmdResult<()> {
    let index = index.inner().clone();
    blocking(move || index.put(&source, &version, &files).map_err(internal)).await
}

#[tauri::command]
fn finder_drop(index: State<'_, Index>, source: String) -> CmdResult<()> {
    index.drop_source(&source).map_err(internal)
}

#[tauri::command]
fn finder_search(
    index: State<'_, Index>,
    query: String,
    limit: usize,
) -> CmdResult<Vec<finder::Hit>> {
    index.search(&query, limit).map_err(internal)
}

// ---------------------------------------------------------------- Forge Control

/// Porte d'autorisation de l'interface : décide, demande si nécessaire, journalise.
#[tauri::command]
async fn control_authorize(
    state: State<'_, Shared>,
    actor: Actor,
    request: Request,
) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || b.control.run(&actor, &request)).await
}

/// Comme `control_authorize`, mais l'autorisation n'est pas utilisée tout de suite : le jeton
/// (usage unique, 5 minutes) accompagne l'opération que le backend effectuera ensuite.
/// Seules les opérations que le backend sait consommer lui-même sont acceptées.
#[tauri::command]
async fn control_grant(
    state: State<'_, Shared>,
    actor: Actor,
    request: Request,
) -> CmdResult<control::Grant> {
    if !GRANTABLE.contains(&request.kind.as_str()) {
        return Err(Refusal::Invalid(format!(
            "autorisation différée impossible pour « {} »",
            request.kind
        )));
    }
    let b = state.inner().clone();
    blocking(move || b.control.authorize(&actor, &request)).await
}

/// Opérations dont le backend consomme lui-même l'autorisation.
const GRANTABLE: [&str; 2] = ["ai.cloud.sensitive", "net.download"];

#[derive(Serialize)]
struct PolicyLine {
    kind: String,
    decision: Decision,
    locked: bool,
}

#[tauri::command]
fn control_policy(state: State<'_, Shared>) -> Vec<PolicyLine> {
    state
        .control
        .policy()
        .into_iter()
        .map(|(kind, decision)| PolicyLine {
            locked: control::ALWAYS_ASK.contains(&kind.as_str()),
            kind,
            decision,
        })
        .collect()
}

#[tauri::command]
async fn control_set_rule(
    state: State<'_, Shared>,
    kind: String,
    decision: Decision,
) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || b.control.set_rule(&kind, decision)).await
}

#[derive(Serialize)]
struct AuditView {
    entries: Vec<control::AuditEntry>,
    integrity: control::Integrity,
}

#[tauri::command]
fn control_audit(state: State<'_, Shared>, limit: Option<usize>) -> CmdResult<AuditView> {
    Ok(AuditView {
        entries: state
            .control
            .audit(limit.unwrap_or(200).min(1000))
            .map_err(internal)?,
        integrity: state.control.verify().map_err(internal)?,
    })
}

// ---------------------------------------------------------------- Coffre-fort

pub fn secret_set_op(b: &Backend, actor: &Actor, reference: &str, value: &str) -> CmdResult<()> {
    parse_ref(reference, BRAND).map_err(Refusal::Invalid)?;
    if value.trim().is_empty() || value.len() > MAX_SECRET_BYTES {
        return Err(Refusal::Invalid(
            "valeur de secret vide ou trop longue".into(),
        ));
    }
    let exists = b.vault.exists(reference).map_err(internal)?;
    let (kind, reason) = if exists {
        (
            "fs.delete",
            format!("Remplacer le secret « {reference} » : l’ancienne valeur sera perdue"),
        )
    } else {
        (
            "project.edit",
            format!("Enregistrer le secret « {reference} » dans le coffre-fort du système"),
        )
    };
    b.control.run(
        actor,
        &Request {
            kind: kind.into(),
            target: reference.into(),
            reason,
            details: None,
        },
    )?;
    b.vault.set(reference, value).map_err(internal)?;
    b.control
        .append("secret.saved", &actor.label(), None, Some(reference), None)?;
    Ok(())
}

pub fn secret_delete_op(b: &Backend, actor: &Actor, reference: &str) -> CmdResult<()> {
    parse_ref(reference, BRAND).map_err(Refusal::Invalid)?;
    let reason = format!("Supprimer le secret « {reference} » du coffre-fort du système");
    b.control.run(
        actor,
        &Request {
            kind: "fs.delete".into(),
            target: reference.into(),
            reason,
            details: None,
        },
    )?;
    b.vault.delete(reference).map_err(internal)?;
    b.control.append(
        "secret.deleted",
        &actor.label(),
        None,
        Some(reference),
        None,
    )?;
    Ok(())
}

#[tauri::command]
async fn secret_set(
    state: State<'_, Shared>,
    actor: Actor,
    reference: String,
    value: String,
) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || secret_set_op(&b, &actor, &reference, &value)).await
}

/// Dit seulement si un secret existe : sa valeur ne quitte jamais le backend.
#[tauri::command]
async fn secret_exists(state: State<'_, Shared>, reference: String) -> CmdResult<bool> {
    parse_ref(&reference, BRAND).map_err(Refusal::Invalid)?;
    let b = state.inner().clone();
    blocking(move || b.vault.exists(&reference).map_err(internal)).await
}

#[tauri::command]
async fn secret_delete(state: State<'_, Shared>, actor: Actor, reference: String) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || secret_delete_op(&b, &actor, &reference)).await
}

// ---------------------------------------------------------------- Fichiers

pub fn safe_file_name(name: &str) -> Result<String, Refusal> {
    let ok = !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('.')
        && !name
            .chars()
            .any(|c| matches!(c, '/' | '\\' | ':' | '\0') || c.is_control());
    if ok {
        Ok(name.to_string())
    } else {
        Err(Refusal::Invalid("nom de fichier non valable".into()))
    }
}

/// Enregistre un fichier là où tu le choisis (fenêtre « Enregistrer sous » du système).
/// Renvoie le nom du fichier écrit, ou rien si tu as annulé.
#[tauri::command]
async fn export_file(
    app: AppHandle,
    state: State<'_, Shared>,
    name: String,
    contents: String,
) -> CmdResult<Option<String>> {
    let name = safe_file_name(&name)?;
    if contents.len() > MAX_EXPORT_BYTES {
        return Err(Refusal::Invalid("fichier trop volumineux".into()));
    }
    let b = state.inner().clone();
    blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .set_title("Enregistrer")
            .set_file_name(&name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let saved = write_chosen_file(&app, chosen, &name, contents.as_bytes())?;
        b.control
            .append("export", "humain:local", None, Some(&saved), None)?;
        Ok(Some(saved))
    })
    .await
}

/// Décode un nom passé dans un en-tête (« %C3%A9 » → « é ») ; `None` s'il est mal formé.
pub fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Le plus gros fichier que la page donne au backend.
const MAX_PARCEL_BYTES: usize = 160 * 1024 * 1024;

/// Android ne transmet pas les octets bruts d'un appel (limite de sa WebView, dite par Tauri) : la page donne alors le
/// fichier d'avance, en morceaux de texte (base64) ; `first` en commence un nouveau.
pub fn parcel_add_op(parcel: &Mutex<Vec<u8>>, first: bool, part: &str) -> CmdResult<()> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(part)
        .map_err(|_| Refusal::Invalid("morceau de fichier illisible".into()))?;
    let mut parcel = parcel.lock().map_err(internal)?;
    if first {
        parcel.clear();
    }
    if parcel.len() + bytes.len() > MAX_PARCEL_BYTES {
        *parcel = Vec::new();
        return Err(Refusal::Invalid("fichier trop volumineux".into()));
    }
    parcel.extend_from_slice(&bytes);
    Ok(())
}

#[tauri::command]
async fn parcel_add(state: State<'_, Shared>, first: bool, part: String) -> CmdResult<()> {
    parcel_add_op(&state.parcel, first, &part)
}

/// Les octets qui accompagnent un appel : dans son corps, ou donnés d'avance (Android).
fn given_bytes(b: &Backend, request: &tauri::ipc::Request<'_>) -> CmdResult<Vec<u8>> {
    if let tauri::ipc::InvokeBody::Raw(data) = request.body() {
        return Ok(data.clone());
    }
    let data = std::mem::take(&mut *b.parcel.lock().map_err(internal)?);
    if data.is_empty() {
        return Err(Refusal::Invalid("contenu binaire attendu".into()));
    }
    Ok(data)
}

/// Comme [`export_file`], pour un contenu binaire (un jeu `.forgejeu`, un modèle `.glb`…) : les
/// octets arrivent tels quels (corps brut de l'appel), le nom dans l'en-tête `x-forge-file-name`.
/// Sur Android, c'est le seul moyen d'enregistrer un fichier : la page ne peut pas télécharger.
#[tauri::command]
async fn export_binary_file(
    app: AppHandle,
    state: State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<Option<String>> {
    let data = given_bytes(&state, &request)?;
    let name = request
        .headers()
        .get("x-forge-file-name")
        .and_then(|v| v.to_str().ok())
        .and_then(percent_decode)
        .ok_or_else(|| Refusal::Invalid("nom de fichier absent".into()))?;
    let name = safe_file_name(&name)?;
    if data.len() > MAX_BINARY_EXPORT_BYTES {
        return Err(Refusal::Invalid("fichier trop volumineux".into()));
    }
    let b = state.inner().clone();
    blocking(move || {
        let Some(chosen) = app
            .dialog()
            .file()
            .set_title("Enregistrer")
            .set_file_name(&name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let saved = write_chosen_file(&app, chosen, &name, &data)?;
        b.control
            .append("export", "humain:local", None, Some(&saved), None)?;
        Ok(Some(saved))
    })
    .await
}

// ---------------------------------------------------------------- Publier un jeu en APK (14h)

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Ce qu'on sait de la clé de publication (son auteur, son empreinte) : jamais la clé elle-même.
#[tauri::command]
async fn publish_key_status(state: State<'_, Shared>) -> CmdResult<publication::KeyStatus> {
    let b = state.inner().clone();
    blocking(move || publication::key_status_op(&b)).await
}

#[tauri::command]
async fn publish_key_create(
    state: State<'_, Shared>,
    actor: Actor,
    owner: String,
) -> CmdResult<publication::KeyStatus> {
    let b = state.inner().clone();
    blocking(move || publication::key_create_op(&b, &actor, &owner, now_seconds())).await
}

/// La copie de secours chiffrée, enregistrée là où tu le choisis. Renvoie le nom du fichier, ou
/// rien si tu as annulé.
#[tauri::command]
async fn publish_key_backup(
    app: AppHandle,
    state: State<'_, Shared>,
    actor: Actor,
    password: String,
) -> CmdResult<Option<String>> {
    let b = state.inner().clone();
    blocking(move || {
        let file = publication::key_backup_op(&b, &actor, &password)?;
        let name = format!(
            "Clé de publication Forge{}",
            forge_apk::backup::BACKUP_EXTENSION
        );
        let Some(chosen) = app
            .dialog()
            .file()
            .set_title("Enregistrer la copie de ta clé")
            .set_file_name(&name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let saved = write_chosen_file(&app, chosen, &name, &file)?;
        b.control
            .append("export", &actor.label(), None, Some(&saved), None)?;
        Ok(Some(saved))
    })
    .await
}

#[tauri::command]
async fn publish_key_restore(
    state: State<'_, Shared>,
    actor: Actor,
    file: Vec<u8>,
    password: String,
) -> CmdResult<publication::KeyStatus> {
    let b = state.inner().clone();
    blocking(move || publication::key_restore_op(&b, &actor, &file, &password)).await
}

/// Crée la clé d'envoi pour Google Play (14l-3), au nom de l'auteur de la clé de publication.
#[tauri::command]
async fn publish_google_key_create(
    state: State<'_, Shared>,
    actor: Actor,
) -> CmdResult<publication::KeyStatus> {
    let b = state.inner().clone();
    blocking(move || publication::google_key_create_op(&b, &actor, now_seconds())).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublishedView {
    #[serde(flatten)]
    published: publication::Published,
    /// Le nom du fichier enregistré ; absent si tu as annulé l'enregistrement.
    saved: Option<String>,
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> CmdResult<String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(percent_decode)
        .ok_or_else(|| Refusal::Invalid(format!("en-tête {name} absent")))
}

/// Un fichier du lecteur Android livré avec Forge. Un fichier absent n'est pas « rien » pour Tauri : il
/// renvoie la page d'accueil à la place. Seul un vrai fichier ZIP compte donc.
fn reader_asset(app: &AppHandle, path: &str) -> Option<Vec<u8>> {
    app.asset_resolver()
        .get(path.to_string())
        .map(|a| a.bytes)
        .filter(|bytes| bytes.starts_with(b"PK\x03\x04"))
}

/// Publie un jeu : son icône (s'il en a une) puis le jeu (`.forgejeu`, ou un jeu web) arrivent tels quels
/// (corps brut), le reste dans les en-têtes. Un jeu web (15-2) a en plus `x-forge-screen`. Le lecteur vient de Forge lui-même ; le fichier signé est vérifié, puis
/// enregistré là où tu le choisis.
async fn publish(
    app: AppHandle,
    state: State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
    place: publication::Place,
) -> CmdResult<PublishedView> {
    let body = given_bytes(&state, &request)?;
    let icon_bytes: usize = header(&request, "x-forge-icon-bytes")?
        .parse()
        .ok()
        .filter(|&n| n <= forge_apk::icon::MAX_ICON_BYTES && n <= body.len())
        .ok_or_else(|| Refusal::Invalid("icône illisible".into()))?;
    if body.len() - icon_bytes > forge_apk::publish::MAX_GAME_BYTES {
        return Err(Refusal::Invalid("jeu trop lourd (64 Mo au plus)".into()));
    }
    let actor: Actor = serde_json::from_str(&header(&request, "x-forge-actor")?)
        .map_err(|_| Refusal::Invalid("demandeur illisible".into()))?;
    let project = header(&request, "x-forge-project")?;
    let name = header(&request, "x-forge-name")?;
    let version = header(&request, "x-forge-version")?;
    let web = match request.headers().get("x-forge-screen") {
        None => None,
        Some(word) => Some(
            word.to_str()
                .ok()
                .and_then(forge_apk::Screen::from_word)
                .ok_or_else(|| Refusal::Invalid("sens de l'écran inconnu".into()))?,
        ),
    };
    let b = state.inner().clone();
    blocking(move || {
        let (icon, game) = body.split_at(icon_bytes);
        let template = reader_asset(&app, publication::TEMPLATE_ASSET);
        let google = reader_asset(&app, publication::GOOGLE_ASSET);
        let (file, published) = publication::publish_op(
            &b,
            &actor,
            place,
            publication::Reader {
                template: template.as_deref(),
                google: google.as_deref(),
            },
            &publication::Publication {
                project_id: &project,
                name: &name,
                version: &version,
                game,
                web,
                icon: (!icon.is_empty()).then_some(icon),
            },
        )?;
        let (extension, title) = match place {
            publication::Place::Apk => ("apk", "Enregistrer l'application du jeu"),
            publication::Place::GooglePlay => ("aab", "Enregistrer le fichier pour Google Play"),
        };
        let file_name = format!(
            "{} {version}.{extension}",
            name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], " ")
        );
        let file_name =
            safe_file_name(file_name.trim()).unwrap_or_else(|_| format!("jeu.{extension}"));
        let saved = match app
            .dialog()
            .file()
            .set_title(title)
            .set_file_name(&file_name)
            .blocking_save_file()
        {
            Some(chosen) => {
                let saved = write_chosen_file(&app, chosen, &file_name, &file)?;
                b.control
                    .append("export", &actor.label(), None, Some(&saved), None)?;
                Some(saved)
            }
            None => None,
        };
        Ok(PublishedView { published, saved })
    })
    .await
}

/// Publie un jeu en application Android (APK).
#[tauri::command]
async fn publish_apk(
    app: AppHandle,
    state: State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<PublishedView> {
    publish(app, state, request, publication::Place::Apk).await
}

/// Prépare le fichier Google Play (AAB) d'un jeu. Rien n'est envoyé à Google.
#[tauri::command]
async fn publish_google(
    app: AppHandle,
    state: State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<PublishedView> {
    publish(app, state, request, publication::Place::GooglePlay).await
}

// ---------------------------------------------------------------- Intelligence Hub

/// Moteur local (Ollama, llama.cpp) : uniquement cette machine et les chemins permis.
#[tauri::command]
async fn ai_local(
    state: State<'_, Shared>,
    engine: String,
    method: String,
    path: String,
    body: Option<Value>,
) -> CmdResult<ai::HttpReply> {
    let b = state.inner().clone();
    blocking(move || {
        if engine == phone::ENGINE {
            return b.phone()?.request(&method, &path);
        }
        ai::local_request(
            &b.engines,
            b.http.as_ref(),
            &engine,
            &method,
            &path,
            body.as_ref(),
        )
    })
    .await
}

/// La même chose au fil de l'eau : chaque ligne du moteur est remise à la page dès qu'elle arrive.
#[tauri::command]
async fn ai_local_stream(
    state: State<'_, Shared>,
    request: ai::LocalStream,
    on_line: Channel<String>,
) -> CmdResult<ai::StreamReply> {
    let b = state.inner().clone();
    blocking(move || {
        let mut say = |line: &str| {
            let _ = on_line.send(line.to_string());
        };
        if request.engine == phone::ENGINE {
            return b
                .phone()?
                .chat(&b.streams, &request.id, &request.body, &mut say);
        }
        ai::local_stream(&b.engines, b.http.as_ref(), &b.streams, &request, &mut say)
    })
    .await
}

/// Arrête une réponse (ou toutes, sans numéro) : la connexion est coupée, le moteur cesse de calculer.
#[tauri::command]
async fn ai_local_stop(state: State<'_, Shared>, id: Option<String>) -> CmdResult<()> {
    let b = state.inner().clone();
    // Hors du fil de l'interface : le moteur du téléphone répond depuis ce fil-là.
    blocking(move || b.streams.stop(id.as_deref())).await
}

/// Télécharge un modèle proposé par Forge, après ton accord.
#[tauri::command]
async fn ai_model_install(
    state: State<'_, Shared>,
    actor: Actor,
    request: ai::ModelInstall,
    on_line: Channel<String>,
) -> CmdResult<ai::StreamReply> {
    let b = state.inner().clone();
    blocking(move || {
        let mut say = |line: &str| {
            let _ = on_line.send(line.to_string());
        };
        let http = b.http.as_ref();
        match &b.phone {
            Some(phone) => phone.install(http, &b.streams, &b.control, &actor, &request, &mut say),
            None => ai::model_install(
                &b.engines, http, &b.streams, &b.control, &actor, &request, &mut say,
            ),
        }
    })
    .await
}

/// Ce que ce téléphone peut faire, les modèles qu'il a, et la vitesse mesurée.
#[tauri::command]
async fn ai_phone_state(state: State<'_, Shared>) -> CmdResult<phone::State> {
    let b = state.inner().clone();
    blocking(move || b.phone()?.state()).await
}

#[tauri::command]
async fn ai_phone_measure(
    state: State<'_, Shared>,
    request: phone::Measure,
) -> CmdResult<phone::Tuning> {
    let b = state.inner().clone();
    blocking(move || b.phone()?.measure(&b.streams, &request)).await
}

/// Supprime un modèle du téléphone, après ton accord.
#[tauri::command]
async fn ai_phone_remove(state: State<'_, Shared>, actor: Actor, model: String) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || b.phone()?.remove(&b.control, &actor, &model)).await
}

/// L'interrupteur de l'IA distante : lu par la page, changé seulement par ici.
#[tauri::command]
fn ai_cloud_enabled(state: State<'_, Shared>) -> CmdResult<bool> {
    ai::cloud_enabled(&state.store)
}

#[tauri::command]
async fn ai_cloud_enable(state: State<'_, Shared>, actor: Actor, on: bool) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || ai::cloud_enable(&b.store, &b.control, &actor, on)).await
}

#[tauri::command]
async fn ai_cloud_list(state: State<'_, Shared>) -> CmdResult<Vec<ai::CloudProviderView>> {
    let b = state.inner().clone();
    blocking(move || ai::cloud_list(&b.store, b.vault.as_ref())).await
}

#[tauri::command]
async fn ai_cloud_save(
    state: State<'_, Shared>,
    actor: Actor,
    provider: ai::CloudProvider,
) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || ai::cloud_save(&b.store, &b.control, &actor, BRAND, &provider)).await
}

#[tauri::command]
async fn ai_cloud_remove(state: State<'_, Shared>, actor: Actor, id: String) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || ai::cloud_remove(&b.store, &b.control, &actor, &id)).await
}

/// IA distante : le backend revérifie le contenu, demande ton accord si besoin et ajoute la clé.
#[tauri::command]
async fn ai_cloud_chat(
    state: State<'_, Shared>,
    actor: Actor,
    request: ai::CloudChat,
) -> CmdResult<ai::HttpReply> {
    let b = state.inner().clone();
    blocking(move || {
        ai::cloud_chat(
            &b.store,
            &b.control,
            b.vault.as_ref(),
            b.http.as_ref(),
            &actor,
            &request,
        )
    })
    .await
}

// ---------------------------------------------------------------- Code de Forge (dogfooding)

/// Consomme une autorisation « net.download » et ouvre la fenêtre de téléchargement (10 minutes).
#[tauri::command]
async fn forge_source_open(state: State<'_, Shared>, actor: Actor, token: String) -> CmdResult<()> {
    let b = state.inner().clone();
    blocking(move || b.downloads.open(&b.control, &actor, &token)).await
}

/// Lit une adresse du dépôt public de Forge (trois formes permises), pendant la fenêtre seulement.
#[tauri::command]
async fn forge_source_get(
    state: State<'_, Shared>,
    url: String,
) -> CmdResult<forge_source::SourceReply> {
    let b = state.inner().clone();
    blocking(move || b.downloads.get(b.http.as_ref(), &url)).await
}

/// Ferme la fenêtre de téléchargement.
#[tauri::command]
fn forge_source_close(state: State<'_, Shared>) {
    state.downloads.close();
}

// ---------------------------------------------------------------- Forge Lab, niveau 2 (GitHub)

/// Envoie une amélioration autorisée sur GitHub (branche `forge/lab/…` et demande de fusion).
/// `token` : l'autorisation « github.push » donnée pour l'empreinte exacte de la demande.
#[tauri::command]
async fn github_push(
    state: State<'_, Shared>,
    actor: Actor,
    token: String,
    request: github::PushRequest,
) -> CmdResult<github::PushResult> {
    let b = state.inner().clone();
    blocking(move || {
        github::push(
            &b.control,
            b.vault.as_ref(),
            b.http.as_ref(),
            &actor,
            &token,
            &request,
        )
    })
    .await
}

/// État d'une branche de Forge Lab sur GitHub (lecture seule).
#[tauri::command]
async fn github_status(
    state: State<'_, Shared>,
    branch: String,
    installed: Option<String>,
) -> CmdResult<Value> {
    let b = state.inner().clone();
    blocking(move || {
        github::status(
            b.vault.as_ref(),
            b.http.as_ref(),
            &branch,
            installed.as_deref(),
        )
    })
    .await
}

/// Le jeton GitHub est-il enregistré, et permet-il d'écrire dans le dépôt de Forge ? (jamais sa valeur)
#[tauri::command]
async fn github_token_status(state: State<'_, Shared>) -> CmdResult<Value> {
    let b = state.inner().clone();
    blocking(move || github::token_status(b.vault.as_ref(), b.http.as_ref())).await
}

// ---------------------------------------------------------------- Jeux web

/// ▶ Jouer un jeu web (15-1e) : dans sa fenêtre à lui, qui n'a droit à aucune commande de Forge.
#[tauri::command]
async fn web_game_open(
    app: AppHandle,
    state: State<'_, Shared>,
    project: String,
    name: String,
) -> CmdResult<()> {
    web_game::check_project(&project)?;
    let b = state.inner().clone();
    blocking(move || {
        web_game::open(&app, &project, &name)?;
        b.control
            .append("webgame.opened", "humain:local", None, Some(&project), None)?;
        Ok(())
    })
    .await
}

/// Y a-t-il une nouvelle version de ce jeu ? `token` : ton accord « net.download » pour son dépôt.
#[tauri::command]
async fn game_update_look(
    state: State<'_, Shared>,
    actor: Actor,
    token: String,
    source: game_update::Source,
) -> CmdResult<game_update::Latest> {
    let b = state.inner().clone();
    blocking(move || {
        b.updates.look(
            &b.control,
            b.vault.as_ref(),
            b.http.as_ref(),
            &actor,
            &token,
            &source,
        )
    })
    .await
}

/// Les fichiers de la version que l'on vient de regarder, vérifiés.
#[tauri::command]
async fn game_update_get(state: State<'_, Shared>) -> CmdResult<tauri::ipc::Response> {
    let b = state.inner().clone();
    blocking(move || {
        b.updates
            .get(b.vault.as_ref(), b.http.as_ref())
            .map(tauri::ipc::Response::new)
    })
    .await
}

/// Envoie le jeu (son `.zip`, dans le corps) à l'application installée sur ce téléphone, qui demande si tu acceptes.
#[tauri::command]
async fn game_update_send(
    app: AppHandle,
    state: State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
) -> CmdResult<game_update::Sent> {
    let id = header(&request, "x-forge-app")?;
    game_update::check_app(&id)?;
    let zip = given_bytes(&state, &request)?;
    let b = state.inner().clone();
    blocking(move || {
        let sent = game_update::send(&app, &id, &zip)?;
        if sent == game_update::Sent::Done {
            b.control
                .append("game.updated", "humain:local", None, Some(&id), None)?;
        }
        Ok(sent)
    })
    .await
}

// ---------------------------------------------------------------- Démarrage

/// Ce que le test de fumée demande à l'interface, en plus de démarrer.
#[derive(Serialize)]
struct Smoke {
    /// Le jeu web d'essai (`FORGE_SMOKE_JEU` : son `.zip`), à ouvrir dans sa fenêtre (15-1e).
    game: Option<Vec<u8>>,
}

/// L'interface signale qu'elle a démarré. En mode vérification (FORGE_SMOKE=1), l'application
/// demande en plus de charger le moteur graphique, d'essayer l'éditeur de site et d'ouvrir un jeu web, affiche
/// le rapport complet et se ferme : c'est le test de fumée du desktop. Rien de cela n'a lieu au démarrage normal.
#[tauri::command]
fn app_ready(app: AppHandle, report: Value) -> Option<Smoke> {
    std::env::var_os("FORGE_SMOKE")?;
    let Some(engine) = report.pointer("/engine").and_then(Value::as_str) else {
        return Some(Smoke {
            game: std::env::var_os("FORGE_SMOKE_JEU").and_then(|zip| std::fs::read(zip).ok()),
        });
    };
    println!("FORGE_SMOKE {report}");
    let active = report
        .pointer("/modules/active")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let total = report
        .pointer("/modules/total")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let storage = report.pointer("/storage").and_then(Value::as_str) == Some("desktop");
    // « not-built » : Forge construit sans Rust pour le moteur ; la CI, elle, l'exige (smoke.mjs).
    let engine = engine == "ready" || engine == "not-built";
    let ready = |what: &str| {
        report
            .pointer(what)
            .is_none_or(|state| state.as_str() == Some("ready"))
    };
    let (site, game) = (ready("/site"), ready("/webGame"));
    // La page de Forge reste protégée (`web_game::frozen_prototype`).
    let frozen = report.pointer("/frozen") == Some(&Value::Bool(true));
    app.exit(
        if total > 0 && active == total && storage && engine && site && game && frozen {
            0
        } else {
            3
        },
    );
    None
}

/// Fenêtre d'approbation du système : la page ne peut ni l'ouvrir elle-même, ni y répondre.
struct DialogApprover {
    app: AppHandle,
}

impl DialogApprover {
    fn show(&self, title: &str, message: String, approve: &str, reject: &str) -> bool {
        let (tx, rx) = std::sync::mpsc::channel();
        let dialog = self
            .app
            .dialog()
            .message(message)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                approve.into(),
                reject.into(),
            ));
        // Sur ordinateur, la fenêtre d'approbation est attachée à Forge (impossible sur mobile).
        #[cfg(desktop)]
        let dialog = match self.app.get_webview_window("main") {
            Some(window) => dialog.parent(&window),
            None => dialog,
        };
        dialog.show(move |ok| {
            let _ = tx.send(ok);
        });
        // Pas de réponse (fenêtre fermée, application quittée) = refus.
        rx.recv().unwrap_or(false)
    }
}

impl Approver for DialogApprover {
    fn ask(&self, actor: &Actor, request: &Request) -> bool {
        self.show(
            "Forge · Approbation requise",
            control::approval_text(actor, request),
            "Approuver",
            "Refuser",
        )
    }
    fn confirm(&self, title: &str, message: &str) -> bool {
        self.show(title, message.into(), "Confirmer", "Annuler")
    }
}

/// Écrit le fichier choisi dans la fenêtre « Enregistrer ». Renvoie le nom affiché.
#[cfg(desktop)]
fn write_chosen_file(
    _app: &AppHandle,
    chosen: tauri_plugin_dialog::FilePath,
    name: &str,
    contents: &[u8],
) -> CmdResult<String> {
    let path = chosen.into_path().map_err(internal)?;
    std::fs::write(&path, contents)
        .map_err(|e| Refusal::Internal(format!("écriture impossible : {e}")))?;
    Ok(path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_owned()))
}

/// Mobile : Android renvoie une adresse de document (`content://…`), pas un chemin ; le greffon
/// « fs » de Tauri l'ouvre en écriture. Aucune commande « fs » n'est ouverte à la page.
#[cfg(mobile)]
fn write_chosen_file(
    app: &AppHandle,
    chosen: tauri_plugin_dialog::FilePath,
    name: &str,
    contents: &[u8],
) -> CmdResult<String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app
        .fs()
        .open(chosen, options)
        .map_err(|e| Refusal::Internal(format!("écriture impossible : {e}")))?;
    file.write_all(contents)
        .map_err(|e| Refusal::Internal(format!("écriture impossible : {e}")))?;
    Ok(name.to_owned())
}

/// Le coffre-fort de l'appareil : trousseau du système sur ordinateur, Keystore sur Android.
#[cfg(not(target_os = "android"))]
fn system_vault(_app: &tauri::App) -> Arc<dyn Vault> {
    Arc::new(SystemVault::new(BRAND))
}

#[cfg(target_os = "android")]
fn system_vault(app: &tauri::App) -> Arc<dyn Vault> {
    Arc::new(app.state::<secrets::AndroidVault>().inner().clone())
}

/// Greffon interne qui relie le coffre Kotlin (`VaultPlugin`). Il n'a aucune permission :
/// la page web ne peut pas l'appeler, seul le backend le fait (`secrets::AndroidVault`).
#[cfg(target_os = "android")]
fn android_vault_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("forge-coffre")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.ecosysteme.forge", "VaultPlugin")?;
            app.manage(secrets::AndroidVault::new(handle));
            Ok(())
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    webkit::steady(tauri::webview_version().ok());
    if std::env::var_os("FORGE_SMOKE").is_some() {
        // Filet de sécurité du test de fumée : ne jamais rester bloqué.
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(90));
            eprintln!("FORGE_SMOKE délai dépassé");
            std::process::exit(2);
        });
    }
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Sous Linux, la fenêtre de Forge s'ouvre plus bas, avec de quoi servir aussi celle d'un jeu web.
    #[cfg(target_os = "linux")]
    {
        context.config_mut().app.windows[0].create = false;
    }
    let builder = tauri::Builder::default()
        .plugin(web_game::frozen_prototype())
        .plugin(tauri_plugin_dialog::init());
    // Mobile : nécessaire pour écrire le fichier choisi (voir `write_chosen_file`).
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_fs::init());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(android_vault_plugin())
        .plugin(phone::plugin())
        .plugin(web_game::plugin());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let store = Arc::new(Store::open(&dir.join("forge.sqlite"))?);
            app.manage::<Index>(Arc::new(finder::Finder::open(
                &dir.join("recherche.sqlite"),
            )?));
            let control = Arc::new(Control::new(
                store.clone(),
                Box::new(DialogApprover {
                    app: app.handle().clone(),
                }),
                control::system_clock(),
            ));
            app.manage::<Shared>(Arc::new(Backend {
                store,
                control,
                vault: system_vault(app),
                http: Arc::new(ai::UreqHttp::new()),
                engines: ai::LocalEngines::from_env(),
                streams: ai::Streams::default(),
                downloads: forge_source::Downloads::default(),
                phone: phone::of(app),
                updates: game_update::Updates::default(),
                parcel: Mutex::default(),
            }));
            #[cfg(target_os = "linux")]
            web_game::open_forge(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            storage_get,
            storage_set,
            storage_delete,
            storage_keys,
            finder_versions,
            finder_put,
            finder_drop,
            finder_search,
            control_authorize,
            control_grant,
            control_policy,
            control_set_rule,
            control_audit,
            secret_set,
            secret_exists,
            secret_delete,
            export_file,
            export_binary_file,
            publish_key_status,
            publish_key_create,
            publish_key_backup,
            publish_key_restore,
            publish_apk,
            publish_google_key_create,
            publish_google,
            ai_local,
            ai_local_stream,
            ai_local_stop,
            ai_model_install,
            ai_phone_state,
            ai_phone_measure,
            ai_phone_remove,
            ai_cloud_enabled,
            ai_cloud_enable,
            ai_cloud_list,
            ai_cloud_save,
            ai_cloud_remove,
            ai_cloud_chat,
            forge_source_open,
            forge_source_get,
            forge_source_close,
            github_push,
            github_status,
            github_token_status,
            web_game_open,
            game_update_look,
            game_update_get,
            game_update_send,
            parcel_add,
            app_ready
        ])
        .run(context)
        .expect("Forge n'a pas pu démarrer");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::control::tests::{agent, human, setup};
    use crate::secrets::MemoryVault;

    fn backend(answers: &[bool]) -> (Backend, Arc<control::tests::Scripted>) {
        let (control, approver, _, store) = setup(answers);
        (
            Backend {
                store,
                control: Arc::new(control),
                vault: Arc::new(MemoryVault::default()),
                http: Arc::new(ai::UreqHttp::new()),
                engines: ai::LocalEngines::from_env(),
                streams: ai::Streams::default(),
                downloads: forge_source::Downloads::default(),
                phone: None,
                updates: game_update::Updates::default(),
                parcel: Mutex::default(),
            },
            approver,
        )
    }

    #[test]
    fn un_fichier_donne_en_morceaux() {
        let parcel = Mutex::default();
        parcel_add_op(&parcel, true, "Ym9u").unwrap();
        parcel_add_op(&parcel, false, "am91cg==").unwrap();
        assert_eq!(*parcel.lock().unwrap(), b"bonjour");
        assert!(parcel_add_op(&parcel, false, "pas du base64 !").is_err());
        parcel_add_op(&parcel, true, "T0s=").unwrap();
        assert_eq!(*parcel.lock().unwrap(), b"OK");
    }

    #[test]
    fn secret_enregistre_jamais_renvoye_et_remplacement_demande() {
        let (b, approver) = backend(&[false, true]);
        let r = "secret://forge/luciole/openai";
        secret_set_op(&b, &human(), r, "sk-premiere-valeur-0000000000").unwrap();
        assert!(
            approver.asked.lock().unwrap().is_empty(),
            "première fois : modification ordinaire"
        );
        // Remplacer = perdre l'ancienne valeur : demandé ; refusé → inchangé.
        assert!(matches!(
            secret_set_op(&b, &human(), r, "sk-autre"),
            Err(Refusal::Rejected(_))
        ));
        assert_eq!(
            b.vault.read(r).unwrap().as_deref(),
            Some("sk-premiere-valeur-0000000000")
        );
        secret_set_op(&b, &human(), r, "sk-autre").unwrap();
        assert_eq!(b.vault.read(r).unwrap().as_deref(), Some("sk-autre"));
        // La valeur n'apparaît nulle part dans le journal.
        let journal = serde_json::to_string(&b.control.audit(100).unwrap()).unwrap();
        assert!(!journal.contains("sk-premiere") && !journal.contains("sk-autre"));
    }

    #[test]
    fn secret_d_une_autre_marque_refuse() {
        let (b, _) = backend(&[]);
        assert!(matches!(
            secret_set_op(&b, &human(), "secret://hope/app/gemini", "x-valeur"),
            Err(Refusal::Invalid(_))
        ));
        assert!(matches!(
            secret_delete_op(&b, &human(), "secret://boreal/jeu/cle"),
            Err(Refusal::Invalid(_))
        ));
    }

    #[test]
    fn un_agent_ne_supprime_pas_un_secret_sans_vous() {
        let (b, _) = backend(&[false]);
        let r = "secret://forge/luciole/openai";
        b.vault.set(r, "valeur").unwrap();
        assert!(matches!(
            secret_delete_op(&b, &agent(), r),
            Err(Refusal::Rejected(_))
        ));
        assert!(b.vault.exists(r).unwrap());
    }

    #[test]
    fn telechargement_du_code_de_forge_seulement_apres_votre_accord() {
        let (b, approver) = backend(&[true]);
        let url = format!(
            "https://api.github.com/repos/{}/commits/main",
            forge_source::REPO
        );
        // Sans autorisation : rien ne part.
        assert!(matches!(
            b.downloads.get(b.http.as_ref(), &url),
            Err(Refusal::Expired(_))
        ));
        // Une autorisation d'un autre type ne suffit pas.
        let other = b
            .control
            .authorize(
                &human(),
                &control::tests::req("ai.cloud.sensitive", "openai"),
            )
            .unwrap();
        assert!(b
            .downloads
            .open(&b.control, &human(), &other.token)
            .is_err());
        assert_eq!(
            approver.asked.lock().unwrap().len(),
            1,
            "accord demandé dans une fenêtre du système"
        );
        // « net.download » : demandé à l'humain, accordé une fois.
        let (b, approver) = backend(&[true]);
        let g = b
            .control
            .authorize(
                &human(),
                &control::tests::req("net.download", forge_source::REPO),
            )
            .unwrap();
        assert_eq!(approver.asked.lock().unwrap().len(), 1);
        b.downloads.open(&b.control, &human(), &g.token).unwrap();
        assert!(
            matches!(
                b.downloads.open(&b.control, &human(), &g.token),
                Err(Refusal::Expired(_))
            ),
            "autorisation à usage unique"
        );
        // Fenêtre ouverte : une adresse hors du dépôt reste refusée.
        assert!(matches!(
            b.downloads.get(b.http.as_ref(), "https://example.com/"),
            Err(Refusal::Invalid(_))
        ));
        let journal = serde_json::to_string(&b.control.audit(100).unwrap()).unwrap();
        assert!(journal.contains("net.download"), "l'accord est journalisé");
    }

    #[test]
    fn noms_de_fichiers_exportes() {
        assert!(safe_file_name("luciole-v0.1.0.forge.json").is_ok());
        for bad in ["", "../x", "a/b", "a\\b", ".bashrc", "c:x", "a\nb"] {
            assert!(safe_file_name(bad).is_err(), "{bad:?}");
        }
    }
}

#[cfg(test)]
mod file_name_tests {
    use super::{percent_decode, safe_file_name};

    #[test]
    fn a_file_name_sent_in_a_header_is_decoded_then_checked() {
        assert_eq!(
            percent_decode("Bor%C3%A9alFX.forgejeu").as_deref(),
            Some("BoréalFX.forgejeu")
        );
        assert_eq!(
            percent_decode("ma%20sc%C3%A8ne.glb").as_deref(),
            Some("ma scène.glb")
        );
        // Mal formé : refusé.
        assert_eq!(percent_decode("a%2"), None);
        assert_eq!(percent_decode("a%zz"), None);
        assert_eq!(percent_decode("%FF%FE"), None);
        // Décodé, un nom qui sort du dossier reste refusé.
        let sneaky = percent_decode("..%2Fsecret").unwrap();
        assert!(safe_file_name(&sneaky).is_err());
        assert!(safe_file_name(&percent_decode("jeu%00.forgejeu").unwrap()).is_err());
        assert!(safe_file_name("BoréalFX.forgejeu").is_ok());
    }
}
