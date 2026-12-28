//! L'IA du téléphone (ADR-170) : un modèle rangé sur l'appareil, qui répond sans Internet.
//!
//! Le calcul est fait par LiteRT-LM, le moteur libre de Google (`BrainPlugin.kt`). Ici :
//!
//! - **Télécharger** : seulement un modèle de la liste de Forge, après ton accord, si le téléphone a la
//!   mémoire et la place. Le téléchargement reprend où il s'était arrêté, et le fichier ne sert que si son
//!   empreinte est la bonne.
//! - **Répondre** : à la page, le téléphone parle comme Ollama (`/api/chat`, `/api/tags`…). La conversation,
//!   l'arrêt et le journal sont donc les mêmes que sur un ordinateur.
//! - **Mesurer** : la vitesse réelle de ce téléphone. Le processeur sert toujours en premier ; la puce
//!   graphique seulement si elle a été essayée, qu'elle répond juste et qu'elle va nettement plus vite.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use crate::ai::{
    allow_model, Chunk, Http, HttpReply, ModelInstall, Stop, StreamReply, Streams, STOPPED,
};
use crate::control::{Actor, Control, Refusal, Request};

/// Le nom de ce moteur pour la page.
pub const ENGINE: &str = "telephone";
/// Place laissée libre sur le téléphone après le téléchargement.
const MARGIN_MB: u64 = 500;
const DEFAULT_ANSWER_TOKENS: u32 = 1024;
/// Le moteur a refusé : consignes, conversation et message dépassent ce que le modèle peut lire d'un coup.
const TOO_LONG: &str =
    "ce texte est trop long pour lui ; raccourcis ton message ou commence une autre conversation";
const MAX_MESSAGES: usize = 400;

/// Un modèle fait pour les téléphones : la même liste que la page (`intelligence/hub/src/phone-models.json`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneModel {
    pub name: String,
    pub size_gb: f64,
    pub licence: String,
    pub parameters: String,
    pub context_tokens: u32,
    /// Mémoire du téléphone, telle qu'Android l'annonce : un peu moins que sur la boîte.
    pub min_memory_mb: u64,
    /// Copie préparée par le moteur au premier chargement, en plus du modèle.
    pub cache_mb: u64,
    pub bytes: u64,
    pub sha256: String,
    pub url: String,
}

pub fn phone_models() -> &'static [PhoneModel] {
    static M: OnceLock<Vec<PhoneModel>> = OnceLock::new();
    M.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../../intelligence/hub/src/phone-models.json"
        ))
        .expect("liste de modèles pour téléphone valide")
    })
}

// ---------------------------------------------------------------- Le téléphone

/// Ce que le téléphone dit de lui-même.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    pub supported: bool,
    pub memory_mb: u64,
    /// Mémoire prise par Forge en ce moment.
    pub used_mb: u64,
    pub free_bytes: u64,
    /// De 0 (normal) à 6 ; -1 si le téléphone ne le dit pas.
    pub heat: i32,
    pub dir: PathBuf,
    pub device: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Said {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    pub id: String,
    pub model: PathBuf,
    pub cache: PathBuf,
    pub gpu: bool,
    pub context_tokens: u32,
    pub max_tokens: u32,
    pub messages: Vec<Said>,
}

/// La fin d'une réponse : `stop`, `length`, `stopped` (arrêtée) ou `left` (Forge quitté), et ses mesures.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ended {
    pub end: String,
    #[serde(default)]
    pub load_ms: u64,
    #[serde(default)]
    pub first_ms: u64,
    #[serde(default)]
    pub input_tokens: u32,
    #[serde(default)]
    pub output_tokens: u32,
    #[serde(default)]
    pub read_per_second: f64,
    #[serde(default)]
    pub write_per_second: f64,
}

/// Le moteur du téléphone : `BrainPlugin.kt`, ou un faux dans les essais.
pub trait Phone: Send + Sync {
    fn facts(&self) -> Result<Facts, String>;
    /// Répond, morceau par morceau, et ne revient qu'à la fin.
    fn answer(&self, ask: &Ask, on_text: &mut dyn FnMut(&str)) -> Result<Ended, String>;
    fn stop(&self, id: &str);
    /// Sort le modèle de la mémoire.
    fn close(&self) -> Result<(), String>;
    /// Garde l'écran allumé (téléchargement).
    fn awake(&self, on: bool);
}

// ---------------------------------------------------------------- Mesures et choix de la puce

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Speed {
    pub load_ms: u64,
    /// Entre la question et le premier mot, modèle déjà chargé.
    pub first_ms: u64,
    pub read_per_second: f64,
    pub write_per_second: f64,
    pub memory_mb: u64,
    pub heat: i32,
    /// Secondes pour une question courte à Forge et sa réponse (440 jetons lus, 170 écrits), d'après ces mesures.
    pub short_answer: f64,
}

/// Ce que Forge retient de ce modèle sur ce téléphone.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Tuning {
    pub gpu: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_speed: Option<Speed>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gpu_speed: Option<Speed>,
    /// Pourquoi la puce graphique n'est pas utilisée. Elle n'est alors plus proposée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gpu_problem: Option<String>,
}

/// La puce graphique doit prendre au plus cette part du temps du processeur : sinon, pas la peine.
const GPU_WORTH: f64 = 0.8;

struct Files {
    model: PathBuf,
    part: PathBuf,
    cache: PathBuf,
    tuning: PathBuf,
    /// Présent pendant l'essai de la puce graphique. S'il est encore là au démarrage, Forge s'est fermé.
    trial: PathBuf,
}

impl Files {
    fn new(dir: &Path, name: &str) -> Self {
        let at = |end: &str| dir.join(format!("{name}{end}"));
        Self {
            model: at(".litertlm"),
            part: at(".part"),
            cache: at("-prepare"),
            tuning: at(".reglages.json"),
            trial: at(".essai"),
        }
    }
    fn ready(&self) -> bool {
        self.model.is_file()
    }
    fn received(&self) -> u64 {
        fs::metadata(&self.part).map_or(0, |m| m.len())
    }
    fn tuning(&self) -> Tuning {
        fs::read_to_string(&self.tuning)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }
    fn keep(&self, tuning: &Tuning) -> Result<(), Refusal> {
        let text = serde_json::to_string(tuning).map_err(internal)?;
        fs::write(&self.tuning, text).map_err(internal)
    }
}

fn internal(e: impl ToString) -> Refusal {
    Refusal::Internal(e.to_string())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelState {
    pub name: String,
    pub ready: bool,
    /// Déjà reçu, si le téléchargement s'est arrêté en route.
    pub received: u64,
    /// Pourquoi ce téléphone ne peut pas l'avoir, en clair.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
    pub tuning: Tuning,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub device: String,
    pub free_gb: f64,
    pub models: Vec<ModelState>,
}

/// Une mesure demandée par la page. `system` : les consignes de Forge, pour lire autant que dans une vraie
/// conversation.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Measure {
    pub id: String,
    pub model: String,
    pub gpu: bool,
    pub system: String,
}

pub struct PhoneAi {
    phone: Arc<dyn Phone>,
    /// Essai de la puce graphique en cours.
    trying: AtomicBool,
    fetching: AtomicBool,
    /// Attente avant de reprendre un téléchargement coupé.
    pause: Duration,
}

fn find(name: &str) -> Result<&'static PhoneModel, Refusal> {
    phone_models()
        .iter()
        .find(|m| m.name == name)
        .ok_or_else(|| Refusal::Denied("Forge ne propose pas ce modèle.".into()))
}

fn gb(bytes: u64) -> String {
    format!("{:.1}", bytes as f64 / 1e9).replace('.', ",")
}

/// Ce qui empêche ce téléphone d'avoir ce modèle.
fn problem(facts: &Facts, model: &PhoneModel, received: u64) -> Option<String> {
    if !facts.supported {
        return Some("Ce téléphone est trop ancien pour l’IA (il lui faut un système 64 bits). Forge y répond sans IA.".into());
    }
    if facts.memory_mb < model.min_memory_mb {
        return Some(format!(
            "Ce modèle demande un téléphone avec 8 Go de mémoire ou plus. Le tien en annonce {}. Forge y répond sans IA.",
            gb(facts.memory_mb * 1_000_000)
        ));
    }
    let needed = model.bytes.saturating_sub(received) + (model.cache_mb + MARGIN_MB) * 1_000_000;
    if facts.free_bytes < needed {
        return Some(format!(
            "Il manque de la place : il faut {} Go libres (le modèle, sa copie préparée et un peu de marge), il en reste {}.",
            gb(needed),
            gb(facts.free_bytes)
        ));
    }
    None
}

impl PhoneAi {
    pub fn new(phone: Arc<dyn Phone>) -> Self {
        Self {
            phone,
            trying: AtomicBool::new(false),
            fetching: AtomicBool::new(false),
            pause: Duration::from_secs(2),
        }
    }

    fn facts(&self) -> Result<Facts, Refusal> {
        self.phone.facts().map_err(internal)
    }

    pub fn state(&self) -> Result<State, Refusal> {
        let facts = self.facts()?;
        let models = phone_models()
            .iter()
            .map(|m| {
                let files = Files::new(&facts.dir, &m.name);
                let ready = files.ready();
                let received = files.received();
                Ok(ModelState {
                    name: m.name.clone(),
                    ready,
                    received,
                    problem: if ready {
                        None
                    } else {
                        problem(&facts, m, received)
                    },
                    tuning: self.tuning(&files)?,
                })
            })
            .collect::<Result<_, Refusal>>()?;
        Ok(State {
            device: facts.device,
            free_gb: facts.free_bytes as f64 / 1e9,
            models,
        })
    }

    /// Les réglages de ce modèle. Un essai de la puce graphique resté ouvert a fermé Forge : plus jamais elle.
    fn tuning(&self, files: &Files) -> Result<Tuning, Refusal> {
        let mut tuning = files.tuning();
        if files.trial.exists() && !self.trying.load(Ordering::SeqCst) {
            tuning.gpu = false;
            tuning.gpu_problem = Some("Forge s’est fermé pendant l’essai.".into());
            files.keep(&tuning)?;
            fs::remove_file(&files.trial).map_err(internal)?;
        }
        Ok(tuning)
    }

    /// Les deux questions simples d'Ollama : « es-tu là ? » et « quels modèles as-tu ? ».
    pub fn request(&self, method: &str, path: &str) -> Result<HttpReply, Refusal> {
        let text = match (method, path) {
            ("GET", "/api/version") => json!({ "version": "litert-lm" }),
            ("GET", "/api/tags") => {
                let dir = self.facts()?.dir;
                let here = phone_models()
                    .iter()
                    .filter(|m| Files::new(&dir, &m.name).ready())
                    .map(|m| json!({ "name": m.name, "details": { "parameter_size": m.parameters, "context_length": m.context_tokens } }))
                    .collect::<Vec<_>>();
                json!({ "models": here })
            }
            _ => {
                return Err(Refusal::Denied(format!(
                    "chemin non permis : {method} {path}"
                )))
            }
        };
        Ok(HttpReply {
            status: 200,
            text: text.to_string(),
        })
    }

    /// Une réponse au fil de l'eau, dans les mots d'Ollama.
    pub fn chat(
        &self,
        streams: &Streams,
        id: &str,
        body: &Value,
        on_line: &mut dyn FnMut(&str),
    ) -> Result<StreamReply, Refusal> {
        let name = body.get("model").and_then(Value::as_str).unwrap_or("");
        let model = find(name)?;
        let messages = messages_of(body)?;
        let max_tokens = body
            .pointer("/options/num_predict")
            .and_then(Value::as_u64)
            .map_or(DEFAULT_ANSWER_TOKENS, |n| {
                n.clamp(1, model.context_tokens as u64) as u32
            });
        let files = Files::new(&self.facts()?.dir, name);
        if !files.ready() {
            return Err(Refusal::Invalid(
                "Ce modèle n’est pas sur ton téléphone.".into(),
            ));
        }
        let tuning = self.tuning(&files)?;
        let mut lines = 0;
        let last = streams.during(id, |stop| {
            let mut gpu = tuning.gpu;
            let ended = loop {
                let ended = self.ask(
                    stop,
                    ask(id, model, &files, gpu, max_tokens, &messages),
                    &mut |text| {
                        lines += 1;
                        on_line(
                            &json!({ "message": { "content": text }, "done": false }).to_string(),
                        );
                    },
                );
                let too_long = matches!(&ended, Err(e) if e == TOO_LONG);
                if !gpu || lines > 0 || ended.is_ok() || too_long || stop.requested() {
                    break ended;
                }
                // La puce graphique ne veut plus : le processeur prend la suite, pour de bon.
                gpu = false;
                files.keep(&Tuning {
                    gpu,
                    gpu_problem: Some("Elle a cessé de répondre.".into()),
                    ..tuning.clone()
                })?;
            };
            match ended {
                _ if stop.requested() => Err(Refusal::Rejected(STOPPED.into())),
                Ok(e) if e.end == "left" => Ok(json!({ "error": "tu as quitté Forge" })),
                Ok(e) => Ok(json!({
                    "message": { "content": "" },
                    "done": true,
                    "done_reason": e.end,
                    "prompt_eval_count": e.input_tokens,
                    "eval_count": e.output_tokens,
                })),
                Err(e) => Ok(json!({ "error": e })),
            }
        })?;
        on_line(&last.to_string());
        Ok(StreamReply {
            status: 200,
            text: String::new(),
            lines: lines + 1,
        })
    }

    fn ask(&self, stop: &Stop, ask: Ask, on_text: &mut dyn FnMut(&str)) -> Result<Ended, String> {
        let (phone, id) = (self.phone.clone(), ask.id.clone());
        stop.hold(move || phone.stop(&id));
        if stop.requested() {
            return Err(STOPPED.into());
        }
        self.phone.answer(&ask, on_text).map_err(|e| {
            let full = e.contains("too long") || e.contains("ContextLimitReached");
            if full {
                TOO_LONG.into()
            } else {
                e
            }
        })
    }

    // ------------------------------------------------------------ Télécharger, supprimer

    pub fn install(
        &self,
        http: &dyn Http,
        streams: &Streams,
        control: &Control,
        actor: &Actor,
        input: &ModelInstall,
        on_line: &mut dyn FnMut(&str),
    ) -> Result<StreamReply, Refusal> {
        let model = find(&input.model)?;
        let facts = self.facts()?;
        let files = Files::new(&facts.dir, &model.name);
        if files.ready() {
            return Err(Refusal::Invalid(
                "Ce modèle est déjà sur ton téléphone.".into(),
            ));
        }
        if let Some(problem) = problem(&facts, model, files.received()) {
            return Err(Refusal::Invalid(problem));
        }
        let target = allow_model(
            control,
            actor,
            input,
            &format!(
                "Télécharger le modèle d’IA « {} » sur ce téléphone ({} Go, licence {})",
                model.name,
                model.size_gb.to_string().replace('.', ","),
                model.licence
            ),
        )?;
        let mut lines = 0;
        let mut say = |value: Value| {
            lines += 1;
            on_line(&value.to_string());
        };
        streams.during(&input.id, |stop| {
            if self.fetching.swap(true, Ordering::SeqCst) {
                return Err(Refusal::Invalid(
                    "Un téléchargement est déjà en cours.".into(),
                ));
            }
            self.phone.awake(true);
            let result = self.fetch(http, stop, model, &files, &mut say);
            self.phone.awake(false);
            self.fetching.store(false, Ordering::SeqCst);
            let outcome = match &result {
                Ok(()) => "installé",
                Err(_) if stop.requested() => "arrêté",
                Err(_) => "échec",
            };
            control.append(
                "ai.model.installed",
                &actor.label(),
                None,
                Some(&target),
                Some(outcome),
            )?;
            match result {
                Ok(()) => say(json!({ "status": "success" })),
                Err(_) if stop.requested() => return Err(Refusal::Rejected(STOPPED.into())),
                Err(e) => say(json!({ "error": e })),
            }
            Ok(())
        })?;
        Ok(StreamReply {
            status: 200,
            text: String::new(),
            lines,
        })
    }

    /// Reçoit le fichier, en reprenant où il en était, puis le range si son empreinte est la bonne.
    fn fetch(
        &self,
        http: &dyn Http,
        stop: &Stop,
        model: &PhoneModel,
        files: &Files,
        say: &mut dyn FnMut(Value),
    ) -> Result<(), String> {
        let progress = |done: u64| json!({ "status": "pulling", "digest": model.name, "total": model.bytes, "completed": done });
        // Pas `append` : Windows refuserait alors de remettre le fichier à zéro.
        let mut part = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&files.part)
            .map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut done = already(&files.part, &mut hasher, stop)?;
        if done > model.bytes {
            restart(&mut part)?;
            hasher = Sha256::new();
            done = 0;
        }
        part.seek(SeekFrom::Start(done))
            .map_err(|e| e.to_string())?;
        say(progress(done));
        // Le réseau d'un téléphone se coupe souvent : on reprend, tant que ça avance.
        let mut failures = 0;
        while done < model.bytes {
            let from = done;
            let mut told = Instant::now();
            let received = http.download(&model.url, from, stop, &mut |event| {
                match event {
                    Chunk::FromStart => {
                        restart(&mut part)?;
                        hasher = Sha256::new();
                        done = 0;
                    }
                    Chunk::Bytes(bytes) => {
                        done += bytes.len() as u64;
                        if done > model.bytes {
                            // Son empreinte sera forcément fausse : inutile de recevoir le reste.
                            return Err("fichier plus gros que prévu".into());
                        }
                        part.write_all(bytes)
                            .map_err(|e| format!("écriture impossible ({e})"))?;
                        hasher.update(bytes);
                        if told.elapsed() > Duration::from_millis(250) {
                            told = Instant::now();
                            say(progress(done));
                        }
                    }
                }
                Ok(())
            });
            if stop.requested() {
                return Err(STOPPED.into());
            }
            if let Err(e) = received {
                failures = if done > from { 1 } else { failures + 1 };
                if failures >= 5 {
                    return Err(format!(
                        "il s’est arrêté ({e}). Ce qui est reçu est gardé : relance quand tu veux"
                    ));
                }
                if !stop.wait(self.pause * failures) {
                    return Err(STOPPED.into());
                }
            }
        }
        say(progress(done));
        part.sync_all().map_err(|e| e.to_string())?;
        drop(part);
        let print: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if print != model.sha256 {
            fs::remove_file(&files.part).map_err(|e| e.to_string())?;
            return Err(
                "le fichier reçu n’est pas celui attendu : il a été effacé, recommence".into(),
            );
        }
        fs::rename(&files.part, &files.model).map_err(|e| e.to_string())
    }

    /// Supprime le modèle, sa copie préparée, ce qui était à moitié reçu et ses mesures.
    pub fn remove(&self, control: &Control, actor: &Actor, name: &str) -> Result<(), Refusal> {
        let model = find(name)?;
        let target = format!("modele:{name}");
        control.run(
            actor,
            &Request {
                kind: "fs.delete".into(),
                target: target.clone(),
                reason: format!(
                    "Supprimer de ce téléphone le modèle d’IA « {name} » ({} Go). Tes conversations restent.",
                    model.size_gb.to_string().replace('.', ",")
                ),
                details: None,
            },
        )?;
        self.phone.close().map_err(internal)?;
        let files = Files::new(&self.facts()?.dir, name);
        if files.cache.is_dir() {
            fs::remove_dir_all(&files.cache).map_err(internal)?;
        }
        for file in [&files.model, &files.part, &files.tuning, &files.trial] {
            if file.exists() {
                fs::remove_file(file).map_err(internal)?;
            }
        }
        control.append(
            "ai.model.removed",
            &actor.label(),
            None,
            Some(&target),
            None,
        )?;
        Ok(())
    }

    // ------------------------------------------------------------ Mesurer

    /// Mesure la vitesse de ce téléphone : une question dont on connaît la réponse, puis une vraie.
    pub fn measure(&self, streams: &Streams, input: &Measure) -> Result<Tuning, Refusal> {
        let model = find(&input.model)?;
        let files = Files::new(&self.facts()?.dir, &model.name);
        if !files.ready() {
            return Err(Refusal::Invalid(
                "Ce modèle n’est pas sur ton téléphone.".into(),
            ));
        }
        if input.system.len() > 20_000 {
            return Err(Refusal::Invalid("consignes trop longues".into()));
        }
        let mut tuning = self.tuning(&files)?;
        if input.gpu && tuning.gpu_problem.is_some() {
            return Err(Refusal::Invalid(
                "La puce graphique de ce téléphone ne convient pas : elle n’est plus essayée."
                    .into(),
            ));
        }
        let result = streams.during(&input.id, |stop| {
            if !input.gpu {
                return Ok(self.speed(stop, input, model, &files));
            }
            fs::write(&files.trial, "").map_err(internal)?;
            self.trying.store(true, Ordering::SeqCst);
            let result = self.speed(stop, input, model, &files);
            self.trying.store(false, Ordering::SeqCst);
            fs::remove_file(&files.trial).map_err(internal)?;
            Ok(result)
        })?;
        match result {
            Err(e) if e == STOPPED => return Err(Refusal::Rejected(e)),
            Err(e) if !input.gpu => return Err(internal(e)),
            Err(e) => {
                tuning.gpu = false;
                tuning.gpu_problem = Some(e);
            }
            Ok(speed) if input.gpu => tuning.gpu_speed = Some(speed),
            Ok(speed) => tuning.cpu_speed = Some(speed),
        }
        if let (Some(cpu), Some(gpu), None) =
            (&tuning.cpu_speed, &tuning.gpu_speed, &tuning.gpu_problem)
        {
            tuning.gpu = gpu.short_answer < cpu.short_answer * GPU_WORTH;
        }
        files.keep(&tuning)?;
        Ok(tuning)
    }

    fn speed(
        &self,
        stop: &Stop,
        input: &Measure,
        model: &PhoneModel,
        files: &Files,
    ) -> Result<Speed, String> {
        let run = |question: &str, max_tokens: u32| {
            let messages =
                [("system", input.system.as_str()), ("user", question)].map(|(role, content)| {
                    Said {
                        role: role.into(),
                        content: content.into(),
                    }
                });
            let mut text = String::new();
            let ended = self.ask(
                stop,
                ask(&input.id, model, files, input.gpu, max_tokens, &messages),
                &mut |t| text.push_str(t),
            )?;
            match ended.end.as_str() {
                "stopped" | "left" => Err(STOPPED.to_string()),
                _ => Ok((ended, text)),
            }
        };
        // Le premier chargement prépare des fichiers : le deuxième est celui de tous les jours.
        self.phone.close()?;
        let (_, sum) = run("Combien font 7 × 8 ? Réponds seulement par le nombre.", 16)?;
        // Le processeur calcule juste : un petit modèle peut se tromper sans que le téléphone y soit pour rien.
        if input.gpu && !sum.contains("56") {
            return Err("Elle a répondu faux à un calcul simple.".into());
        }
        self.phone.close()?;
        let (ended, _) = run(
            "Explique en quelques phrases comment fonctionne un jeu de plateforme.",
            170,
        )?;
        let facts = self.phone.facts()?;
        let (read, write) = (ended.read_per_second, ended.write_per_second);
        if read <= 0.0 || write <= 0.0 {
            return Err("Le moteur n’a pas donné sa vitesse.".into());
        }
        Ok(Speed {
            load_ms: ended.load_ms,
            first_ms: ended.first_ms,
            read_per_second: read,
            write_per_second: write,
            memory_mb: facts.used_mb,
            heat: facts.heat,
            short_answer: 440.0 / read + 170.0 / write,
        })
    }
}

fn ask(
    id: &str,
    model: &PhoneModel,
    files: &Files,
    gpu: bool,
    max_tokens: u32,
    messages: &[Said],
) -> Ask {
    // Le moteur y range sa copie préparée. S'il ne peut pas, il dira lui-même ce qui manque.
    let _ = fs::create_dir_all(&files.cache);
    Ask {
        id: id.into(),
        model: files.model.clone(),
        cache: files.cache.clone(),
        gpu,
        context_tokens: model.context_tokens,
        max_tokens,
        messages: messages.to_vec(),
    }
}

fn messages_of(body: &Value) -> Result<Vec<Said>, Refusal> {
    let bad = || Refusal::Invalid("conversation non valable".into());
    let list = body
        .get("messages")
        .and_then(Value::as_array)
        .ok_or_else(bad)?;
    if list.len() > MAX_MESSAGES {
        return Err(bad());
    }
    let messages = list
        .iter()
        .map(|m| {
            let role = m.get("role").and_then(Value::as_str)?;
            let content = m.get("content").and_then(Value::as_str)?;
            ["system", "user", "assistant"]
                .contains(&role)
                .then(|| Said {
                    role: role.into(),
                    content: content.into(),
                })
        })
        .collect::<Option<Vec<_>>>()
        .ok_or_else(bad)?;
    match messages.last() {
        Some(m) if m.role == "user" => Ok(messages),
        _ => Err(bad()),
    }
}

/// Vide le fichier et revient à son début.
fn restart(part: &mut File) -> Result<(), String> {
    part.set_len(0)
        .and_then(|()| part.rewind())
        .map_err(|e| e.to_string())
}

/// Relit ce qui est déjà reçu, pour l'empreinte.
fn already(path: &Path, hasher: &mut Sha256, stop: &Stop) -> Result<u64, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut buffer = vec![0; 256 * 1024];
    let mut total = 0;
    loop {
        if stop.requested() {
            return Err(STOPPED.into());
        }
        match file.read(&mut buffer).map_err(|e| e.to_string())? {
            0 => return Ok(total),
            n => {
                hasher.update(&buffer[..n]);
                total += n as u64;
            }
        }
    }
}

// ---------------------------------------------------------------- Android

#[cfg(target_os = "android")]
mod screen {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{mpsc, Mutex};
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Manager, Wry};

    /// Ce que `BrainPlugin.kt` envoie : des morceaux de texte, puis la fin ou une erreur.
    #[derive(Deserialize)]
    struct Event {
        id: String,
        /// Les lettres par leur numéro : un émoji ne traverse pas ce chemin tel quel.
        #[serde(default)]
        text: Vec<u16>,
        #[serde(default)]
        error: Option<Vec<u16>>,
        #[serde(flatten)]
        rest: Value,
    }

    type Waiting = Arc<Mutex<HashMap<String, mpsc::Sender<Event>>>>;

    pub struct AndroidPhone {
        handle: PluginHandle<Wry>,
        /// Un seul chemin pour toutes les réponses : Tauri garde chaque chemin jusqu'à la fermeture de Forge.
        events: Channel<Value>,
        waiting: Waiting,
    }

    impl AndroidPhone {
        fn new(handle: PluginHandle<Wry>) -> Self {
            let waiting = Waiting::default();
            let inbox = waiting.clone();
            let events = Channel::new(move |body| {
                if let InvokeResponseBody::Json(text) = body {
                    if let Ok(event) = serde_json::from_str::<Event>(&text) {
                        if let Some(to) = inbox.lock().ok().and_then(|w| w.get(&event.id).cloned())
                        {
                            let _ = to.send(event);
                        }
                    }
                }
                Ok(())
            });
            Self {
                handle,
                events,
                waiting,
            }
        }

        fn call<T: serde::de::DeserializeOwned>(
            &self,
            command: &str,
            payload: impl Serialize,
        ) -> Result<T, String> {
            self.handle
                .run_mobile_plugin(command, payload)
                .map_err(|e| format!("IA du téléphone indisponible ({e})"))
        }
    }

    #[derive(Serialize)]
    struct AskWithEvents<'a> {
        #[serde(flatten)]
        ask: &'a Ask,
        events: Channel<Value>,
    }

    impl Phone for AndroidPhone {
        fn facts(&self) -> Result<Facts, String> {
            self.call("info", json!({}))
        }

        fn answer(&self, ask: &Ask, on_text: &mut dyn FnMut(&str)) -> Result<Ended, String> {
            let (to, from) = mpsc::channel();
            let lost = |_| "IA du téléphone indisponible".to_string();
            self.waiting
                .lock()
                .map_err(|_| "IA du téléphone indisponible")?
                .insert(ask.id.clone(), to);
            let started = self.call::<Value>(
                "answer",
                AskWithEvents {
                    ask,
                    events: self.events.clone(),
                },
            );
            let result = started.and_then(|_| loop {
                let event = from.recv().map_err(lost)?;
                if let Some(error) = event.error {
                    break Err(String::from_utf16_lossy(&error));
                }
                if event.rest.get("end").is_some() {
                    break serde_json::from_value(event.rest).map_err(|e| e.to_string());
                }
                on_text(&String::from_utf16_lossy(&event.text));
            });
            if let Ok(mut waiting) = self.waiting.lock() {
                waiting.remove(&ask.id);
            }
            result
        }

        fn stop(&self, id: &str) {
            let _ = self.call::<Value>("stop", json!({ "id": id }));
        }

        fn close(&self) -> Result<(), String> {
            self.call::<Value>("close", json!({})).map(drop)
        }

        fn awake(&self, on: bool) {
            let _ = self.call::<Value>("awake", json!({ "on": on }));
        }
    }

    struct Ready(Arc<AndroidPhone>);

    /// Greffon interne, sans permission : la page web ne peut pas l'appeler, seul le backend le fait.
    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("forge-ia")
            .setup(|app, api| {
                let handle = api.register_android_plugin("app.ecosysteme.forge", "BrainPlugin")?;
                app.manage(Ready(Arc::new(AndroidPhone::new(handle))));
                Ok(())
            })
            .build()
    }

    pub fn of(app: &tauri::App) -> Option<PhoneAi> {
        Some(PhoneAi::new(app.state::<Ready>().0.clone()))
    }
}

#[cfg(target_os = "android")]
pub use screen::{of, plugin};

/// Sur ordinateur, l'IA locale passe par Ollama ou llama.cpp.
#[cfg(not(target_os = "android"))]
pub fn of(_app: &tauri::App) -> Option<PhoneAi> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::UreqHttp;
    use crate::control::tests::{human, setup};
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::Mutex;

    /// Un dossier d'essai, effacé à la fin.
    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let mut id = [0; 8];
            getrandom::fill(&mut id).unwrap();
            let dir =
                std::env::temp_dir().join(format!("forge-telephone-{:x?}", u64::from_le_bytes(id)));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    type Script = Box<dyn Fn(&Ask, &mut dyn FnMut(&str)) -> Result<Ended, String> + Send + Sync>;

    struct FakePhone {
        facts: Mutex<Facts>,
        script: Script,
        seen: Mutex<Vec<(bool, usize)>>,
        stopped: AtomicBool,
        closed: Mutex<usize>,
        awake: Mutex<Vec<bool>>,
    }

    impl Phone for FakePhone {
        fn facts(&self) -> Result<Facts, String> {
            Ok(self.facts.lock().unwrap().clone())
        }
        fn answer(&self, ask: &Ask, on_text: &mut dyn FnMut(&str)) -> Result<Ended, String> {
            self.seen
                .lock()
                .unwrap()
                .push((ask.gpu, ask.messages.len()));
            (self.script)(ask, on_text)
        }
        fn stop(&self, _id: &str) {
            self.stopped.store(true, Ordering::SeqCst);
        }
        fn close(&self) -> Result<(), String> {
            *self.closed.lock().unwrap() += 1;
            Ok(())
        }
        fn awake(&self, on: bool) {
            self.awake.lock().unwrap().push(on);
        }
    }

    fn ended(end: &str) -> Ended {
        Ended {
            end: end.into(),
            load_ms: 1500,
            first_ms: 900,
            input_tokens: 440,
            output_tokens: 170,
            read_per_second: 220.0,
            write_per_second: 17.0,
        }
    }

    fn phone(dir: &Dir, script: Script) -> (PhoneAi, Arc<FakePhone>) {
        let fake = Arc::new(FakePhone {
            facts: Mutex::new(Facts {
                supported: true,
                memory_mb: 7600,
                used_mb: 1900,
                free_bytes: 60_000_000_000,
                heat: 0,
                dir: dir.0.clone(),
                device: "Google Pixel 6 · Android 16".into(),
            }),
            script,
            seen: Mutex::default(),
            stopped: AtomicBool::default(),
            closed: Mutex::default(),
            awake: Mutex::default(),
        });
        let mut ai = PhoneAi::new(fake.clone());
        ai.pause = Duration::from_millis(1);
        (ai, fake)
    }

    fn quiet() -> Script {
        Box::new(|_, _| Ok(ended("stop")))
    }

    fn name() -> &'static str {
        &phone_models()[0].name
    }

    fn put_model(dir: &Dir) -> Files {
        let files = Files::new(&dir.0, name());
        fs::write(&files.model, "modèle").unwrap();
        files
    }

    fn body(text: &str) -> Value {
        json!({ "model": name(), "stream": true, "options": { "num_predict": 300 },
            "messages": [{ "role": "system", "content": "Tu es Forge AI." }, { "role": "user", "content": text }] })
    }

    fn chat(ai: &PhoneAi, body: &Value) -> (Result<StreamReply, Refusal>, Vec<Value>) {
        let mut lines = vec![];
        let reply = ai.chat(&Streams::default(), "r1", body, &mut |l| {
            lines.push(serde_json::from_str(l).unwrap())
        });
        (reply, lines)
    }

    #[test]
    fn la_liste_des_modeles_pour_telephone_est_sure() {
        for m in phone_models() {
            assert!(m
                .url
                .starts_with("https://huggingface.co/litert-community/"));
            // Une version précise du fichier : « main » pourrait changer sous nos pieds.
            assert!(!m.url.contains("/main/"), "{}", m.url);
            assert_eq!(m.sha256.len(), 64);
            assert!((m.size_gb - m.bytes as f64 / 1e9).abs() < 0.06);
            assert!(
                m.min_memory_mb > 6_443,
                "un téléphone de 6 Go est trop juste"
            );
            assert!(m.licence == "Apache 2.0" || m.licence == "MIT");
        }
    }

    #[test]
    fn repond_dans_les_mots_d_ollama() {
        let dir = Dir::new();
        let (ai, fake) = phone(
            &dir,
            Box::new(|_, say| {
                say("Salut ");
                say("🐉 !");
                Ok(ended("length"))
            }),
        );
        // Sans modèle : rien n'est promis.
        assert_eq!(
            ai.request("GET", "/api/tags").unwrap().text,
            r#"{"models":[]}"#
        );
        assert!(matches!(
            chat(&ai, &body("Bonjour")).0,
            Err(Refusal::Invalid(_))
        ));
        put_model(&dir);
        let tags: Value =
            serde_json::from_str(&ai.request("GET", "/api/tags").unwrap().text).unwrap();
        assert_eq!(tags["models"][0]["name"], name());
        assert!(matches!(
            ai.request("POST", "/api/pull"),
            Err(Refusal::Denied(_))
        ));

        let (reply, lines) = chat(&ai, &body("Bonjour"));
        assert_eq!(reply.unwrap().lines, 3);
        assert_eq!(lines[1]["message"]["content"], "🐉 !");
        assert_eq!(lines[2]["done_reason"], "length");
        assert_eq!(lines[2]["eval_count"], 170);
        assert_eq!(*fake.seen.lock().unwrap(), [(false, 2)]);

        for bad in [
            json!({ "model": name(), "messages": [] }),
            json!({ "model": name(), "messages": [{ "role": "assistant", "content": "x" }] }),
            json!({ "model": name(), "messages": [{ "role": "outil", "content": "x" }] }),
            json!({ "model": "autre", "messages": [{ "role": "user", "content": "x" }] }),
        ] {
            assert!(chat(&ai, &bad).0.is_err(), "{bad}");
        }
        assert_eq!(fake.seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn arret_demande_ou_forge_quitte() {
        let dir = Dir::new();
        put_model(&dir);
        let (ai, _) = phone(&dir, Box::new(|_, _| Ok(ended("left"))));
        let (reply, lines) = chat(&ai, &body("Bonjour"));
        assert!(reply.is_ok());
        assert_eq!(lines[0]["error"], "tu as quitté Forge");

        // Un texte trop long se dit clairement, et la puce graphique n'y est pour rien.
        Files::new(&dir.0, &name())
            .keep(&Tuning {
                gpu: true,
                ..Tuning::default()
            })
            .unwrap();
        let (ai, fake) = phone(
            &dir,
            Box::new(|_, _| {
                Err("RESOURCE_EXHAUSTED: Input token ids are too long. 4100 >= 4096".into())
            }),
        );
        let (_, lines) = chat(&ai, &body("Un roman"));
        assert_eq!(lines[0]["error"], TOO_LONG);
        assert_eq!(*fake.seen.lock().unwrap(), [(true, 2)]);
        assert!(ai.state().unwrap().models[0].tuning.gpu);

        // « Arrêter » pendant la réponse : le moteur du téléphone est prévenu, et la page le sait.
        let streams = Arc::new(Streams::default());
        let (inside, bell) = (streams.clone(), Arc::new(AtomicBool::new(false)));
        let rang = bell.clone();
        let (ai, fake) = phone(
            &dir,
            Box::new(move |_, say| {
                say("Un début");
                inside.stop(Some("r1")).unwrap();
                rang.store(true, Ordering::SeqCst);
                Ok(ended("stopped"))
            }),
        );
        let reply = ai.chat(&streams, "r1", &body("Bonjour"), &mut |_| {});
        assert!(matches!(reply, Err(Refusal::Rejected(_))));
        assert!(bell.load(Ordering::SeqCst) && fake.stopped.load(Ordering::SeqCst));
        // Le numéro est libre à nouveau.
        assert!(ai
            .chat(&streams, "r1", &body("Encore"), &mut |_| {})
            .is_err());
    }

    #[test]
    fn un_telephone_trop_juste_est_refuse_avant_de_telecharger() {
        let dir = Dir::new();
        let (ai, fake) = phone(&dir, quiet());
        let why = |ai: &PhoneAi| {
            ai.state().unwrap().models[0]
                .problem
                .clone()
                .unwrap_or_default()
        };
        assert_eq!(why(&ai), "");
        fake.facts.lock().unwrap().free_bytes = 3_000_000_000;
        assert!(why(&ai).contains("Il manque de la place"), "{}", why(&ai));
        fake.facts.lock().unwrap().memory_mb = 5_900;
        assert!(why(&ai).contains("8 Go"), "{}", why(&ai));
        fake.facts.lock().unwrap().supported = false;
        assert!(why(&ai).contains("64 bits"));
        let (control, approver, _, _) = setup(&[true]);
        let r = ai.install(
            &UreqHttp::new(),
            &Streams::default(),
            &control,
            &human(),
            &ModelInstall {
                id: "t".into(),
                model: name().into(),
                grant: None,
            },
            &mut |_| {},
        );
        assert!(matches!(r, Err(Refusal::Invalid(_))));
        assert_eq!(
            approver.asked.lock().unwrap().len(),
            0,
            "rien n'est demandé pour rien"
        );
    }

    /// Un petit site qui donne ce fichier, et coupe la première fois au milieu.
    fn site(file: Vec<u8>, ranges: bool) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/modele", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(vec![]));
        let log = asked.clone();
        std::thread::spawn(move || {
            for (turn, stream) in listener.incoming().enumerate() {
                let mut stream = stream.unwrap();
                let mut range = String::new();
                for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                    let line = line.unwrap().to_ascii_lowercase();
                    if let Some(r) = line.strip_prefix("range: ") {
                        range = r.into();
                    }
                    if line.is_empty() {
                        break;
                    }
                }
                log.lock().unwrap().push(range.clone());
                let from: usize = match range
                    .strip_prefix("bytes=")
                    .and_then(|r| r.strip_suffix('-'))
                {
                    Some(n) if ranges => n.parse().unwrap(),
                    _ => 0,
                };
                let head = if from > 0 {
                    format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes {from}-{}/{}\r\n",
                        file.len() - 1,
                        file.len()
                    )
                } else {
                    "HTTP/1.1 200 OK\r\n".into()
                };
                let rest = &file[from..];
                let _ = write!(
                    stream,
                    "{head}Content-Length: {}\r\nConnection: close\r\n\r\n",
                    rest.len()
                );
                let end = if turn == 0 {
                    rest.len() / 2
                } else {
                    rest.len()
                };
                let _ = stream.write_all(&rest[..end]);
            }
        });
        (url, asked)
    }

    fn model(url: &str, file: &[u8]) -> PhoneModel {
        let print = Sha256::digest(file);
        PhoneModel {
            bytes: file.len() as u64,
            sha256: print.iter().map(|b| format!("{b:02x}")).collect(),
            url: url.into(),
            ..phone_models()[0].clone()
        }
    }

    fn fetch(ai: &PhoneAi, dir: &Dir, m: &PhoneModel) -> (Result<(), String>, Vec<Value>) {
        let mut said = vec![];
        let files = Files::new(&dir.0, &m.name);
        let r = ai.fetch(&UreqHttp::new(), &Stop::default(), m, &files, &mut |v| {
            said.push(v)
        });
        (r, said)
    }

    #[test]
    fn un_telechargement_coupe_reprend_ou_il_en_etait() {
        let file: Vec<u8> = (0..700_000u32).map(|i| (i * 31 % 251) as u8).collect();
        for ranges in [true, false] {
            let dir = Dir::new();
            let (ai, _) = phone(&dir, quiet());
            let (url, asked) = site(file.clone(), ranges);
            let m = model(&url, &file);
            let (r, said) = fetch(&ai, &dir, &m);
            assert_eq!(r, Ok(()));
            assert_eq!(said.last().unwrap()["completed"], 700_000);
            assert_eq!(fs::read(Files::new(&dir.0, &m.name).model).unwrap(), file);
            assert_eq!(
                *asked.lock().unwrap(),
                ["", "bytes=350000-"],
                "reprise demandée"
            );
        }
    }

    #[test]
    fn ce_qui_reste_d_une_autre_fois_sert_ou_est_remplace() {
        let file: Vec<u8> = (0..90_000u32).map(|i| (i * 31 % 251) as u8).collect();
        // La bonne moitié (Forge fermé pendant le téléchargement), puis un reste trop gros.
        for left in [file[..40_000].to_vec(), vec![1u8; 100_000]] {
            let dir = Dir::new();
            let (ai, _) = phone(&dir, quiet());
            let (url, _) = site(file.clone(), true);
            let m = model(&url, &file);
            let files = Files::new(&dir.0, &m.name);
            fs::create_dir_all(files.part.parent().unwrap()).unwrap();
            fs::write(&files.part, left).unwrap();
            assert_eq!(fetch(&ai, &dir, &m).0, Ok(()));
            assert_eq!(fs::read(files.model).unwrap(), file);
        }
    }

    #[test]
    fn un_fichier_trafique_ou_trop_gros_n_est_jamais_garde() {
        let file = vec![7u8; 90_000];
        let dir = Dir::new();
        let (ai, _) = phone(&dir, quiet());
        let (url, _) = site(file.clone(), true);
        let mut m = model(&url, &file);
        m.sha256 = "0".repeat(64);
        let (r, _) = fetch(&ai, &dir, &m);
        let files = Files::new(&dir.0, &m.name);
        assert!(r.unwrap_err().contains("effacé"));
        assert!(!files.ready() && files.received() == 0);

        let (url, _) = site(file.clone(), true);
        let mut m = model(&url, &file);
        m.bytes = 1000;
        assert!(fetch(&ai, &dir, &m).0.unwrap_err().contains("effacé"));
        assert!(!files.ready() && files.received() == 0);
    }

    #[test]
    fn telecharger_demande_l_accord_et_le_note() {
        let dir = Dir::new();
        let (ai, fake) = phone(&dir, quiet());
        let (control, approver, _, _) = setup(&[false]);
        let input = ModelInstall {
            id: "t".into(),
            model: name().into(),
            grant: None,
        };
        let r = ai.install(
            &UreqHttp::new(),
            &Streams::default(),
            &control,
            &human(),
            &input,
            &mut |_| {},
        );
        assert!(matches!(r, Err(Refusal::Rejected(_))));
        assert!(approver.asked.lock().unwrap()[0].contains("2,5 Go"));
        assert!(
            fake.awake.lock().unwrap().is_empty() && fs::read_dir(&dir.0).unwrap().count() == 0
        );
    }

    #[test]
    fn supprimer_demande_l_accord_et_ne_laisse_rien() {
        let dir = Dir::new();
        let files = put_model(&dir);
        fs::create_dir_all(&files.cache).unwrap();
        fs::write(files.cache.join("copie"), "x").unwrap();
        fs::write(&files.part, "x").unwrap();
        let (ai, fake) = phone(&dir, quiet());
        let (control, _, _, _) = setup(&[false, true]);
        assert!(ai.remove(&control, &human(), name()).is_err());
        assert!(files.ready());
        ai.remove(&control, &human(), name()).unwrap();
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
        assert_eq!(
            *fake.closed.lock().unwrap(),
            1,
            "le modèle sort d'abord de la mémoire"
        );
    }

    fn measure(gpu: bool) -> Measure {
        Measure {
            id: "m".into(),
            model: name().into(),
            gpu,
            system: "Consignes".into(),
        }
    }

    /// Un téléphone dont la puce graphique va `times` fois plus vite, et répond `sum` au calcul.
    fn measured(dir: &Dir, times: f64, sum: &'static str) -> PhoneAi {
        phone(
            dir,
            Box::new(move |ask, say| {
                say(if ask.max_tokens < 20 && ask.gpu {
                    sum
                } else {
                    "56"
                });
                let mut e = ended("stop");
                if ask.gpu {
                    e.read_per_second *= times;
                    e.write_per_second *= times;
                }
                Ok(e)
            }),
        )
        .0
    }

    #[test]
    fn la_puce_graphique_ne_sert_que_juste_et_nettement_plus_rapide() {
        let streams = Streams::default();
        let dir = Dir::new();
        let files = put_model(&dir);
        let ai = measured(&dir, 3.0, "Cela fait 56.");
        let t = ai.measure(&streams, &measure(false)).unwrap();
        assert_eq!((t.gpu, t.gpu_speed.is_none()), (false, true));
        let cpu = t.cpu_speed.unwrap();
        assert!(
            (cpu.short_answer - 12.0).abs() < 0.1,
            "{}",
            cpu.short_answer
        );
        assert!(ai.measure(&streams, &measure(true)).unwrap().gpu);
        assert!(!files.trial.exists());

        for (times, sum, problem) in [(1.1, "56", None), (3.0, "57", Some("faux"))] {
            let dir = Dir::new();
            put_model(&dir);
            let ai = measured(&dir, times, sum);
            ai.measure(&streams, &measure(false)).unwrap();
            let t = ai.measure(&streams, &measure(true)).unwrap();
            assert!(!t.gpu);
            assert_eq!(t.gpu_problem.is_some(), problem.is_some());
            // Refusée une fois, elle n'est plus proposée ; seulement trop lente, on peut réessayer.
            assert_eq!(
                ai.measure(&streams, &measure(true)).is_err(),
                problem.is_some()
            );
        }
    }

    #[test]
    fn forge_ferme_par_la_puce_graphique_ne_recommence_pas() {
        let dir = Dir::new();
        let files = put_model(&dir);
        files
            .keep(&Tuning {
                gpu: true,
                ..Tuning::default()
            })
            .unwrap();
        fs::write(&files.trial, "").unwrap();
        let (ai, fake) = phone(&dir, quiet());
        let state = ai.state().unwrap();
        assert!(state.models[0]
            .tuning
            .gpu_problem
            .as_ref()
            .unwrap()
            .contains("fermé"));
        assert!(!files.trial.exists());
        chat(&ai, &body("Bonjour")).0.unwrap();
        assert_eq!(*fake.seen.lock().unwrap(), [(false, 2)]);
    }

    #[test]
    fn une_puce_graphique_qui_lache_laisse_la_place_au_processeur() {
        let dir = Dir::new();
        let files = put_model(&dir);
        files
            .keep(&Tuning {
                gpu: true,
                ..Tuning::default()
            })
            .unwrap();
        let (ai, fake) = phone(
            &dir,
            Box::new(|ask, say| {
                if ask.gpu {
                    return Err("puce refusée".into());
                }
                say("Bonjour !");
                Ok(ended("stop"))
            }),
        );
        let (reply, lines) = chat(&ai, &body("Bonjour"));
        assert_eq!(reply.unwrap().lines, 2);
        assert_eq!(lines[0]["message"]["content"], "Bonjour !");
        assert_eq!(*fake.seen.lock().unwrap(), [(true, 2), (false, 2)]);
        assert!(!files.tuning().gpu && files.tuning().gpu_problem.is_some());
    }
}
