//! Prisme, Shield et Hope pour Ubuntu (ADR-190) : un seul programme, livré en trois paquets. Son nom dit laquelle
//! des trois ouvrir.
//!
//! En clair : une petite fenêtre montre une page rangée dans le programme (`page/`). La page n'a ni Internet, ni
//! accès aux fichiers : elle demande, et ce programme n'accepte que les demandes prévues pour son application.

mod apps;
mod codes;
mod hope;
mod kept;
mod shield;
/// Le même réglage que les jeux publiés par Forge.
#[path = "../../player-desktop/src/webkit.rs"]
mod webkit;

use gtk::prelude::*;
use serde_json::{json, Value};
use std::{
    borrow::Cow,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::ExitCode,
    sync::{mpsc, Arc, Mutex},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget},
    platform::unix::{EventLoopBuilderExtUnix, WindowExtUnix},
    window::{Window, WindowBuilder},
};
use wry::{
    http::{
        header::{CONTENT_SECURITY_POLICY, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS},
        Response,
    },
    NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtUnix,
};

const PAGE: &str = "prisme://localhost/";
/// La page n'a que ses propres fichiers, et les images qu'on lui donne en réponse (le carré à photographier).
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; base-uri 'none'; form-action 'none'";
/// Une copie de secours tient largement là-dedans.
const MAX_COPY: u64 = 20_000_000;

/// Laquelle des trois.
struct Which {
    /// Son paquet, son programme, son icône, son dossier.
    id: &'static str,
    title: &'static str,
    /// Le nom qui réserve la place : une seule fenêtre par application.
    app_id: &'static str,
    script: &'static str,
    back: (u8, u8, u8, u8),
}

const PRISME: Which = Which {
    id: "prisme",
    title: "Prisme",
    app_id: "app.ecosysteme.prisme",
    script: include_str!("../page/prisme.js"),
    back: (14, 11, 22, 255),
};
const SHIELD: Which = Which {
    id: "prisme-shield",
    title: "Shield",
    app_id: "app.ecosysteme.shield",
    script: include_str!("../page/shield.js"),
    back: (11, 18, 32, 255),
};
const HOPE: Which = Which {
    id: "prisme-hope",
    title: "Hope",
    app_id: "app.ecosysteme.hope",
    script: include_str!("../page/hope.js"),
    back: (246, 251, 247, 255),
};

fn which() -> &'static Which {
    let program = std::env::current_exe().unwrap_or_default();
    match program.file_name().and_then(|n| n.to_str()) {
        Some("prisme-shield") => &SHIELD,
        Some("prisme-hope") => &HOPE,
        _ => &PRISME,
    }
}

fn give(me: &Which, asked: &str) -> Response<Cow<'static, [u8]>> {
    let (kind, text) = match asked {
        "/" => (
            "text/html; charset=utf-8",
            Cow::from(
                include_str!("../page/page.html")
                    .replace("{{app}}", me.id)
                    .replace("{{titre}}", me.title),
            ),
        ),
        "/style.css" => (
            "text/css; charset=utf-8",
            include_str!("../page/style.css").into(),
        ),
        "/commun.js" => (
            "text/javascript; charset=utf-8",
            include_str!("../page/commun.js").into(),
        ),
        "/app.js" => ("text/javascript; charset=utf-8", me.script.into()),
        _ => {
            return Response::builder()
                .status(404)
                .body(Cow::from(Vec::new()))
                .expect("une réponse simple est toujours valable")
        }
    };
    Response::builder()
        .header(CONTENT_TYPE, kind)
        .header(X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(CONTENT_SECURITY_POLICY, POLICY)
        .body(Cow::from(text.into_owned().into_bytes()))
        .expect("une réponse simple est toujours valable")
}

/// Ce que le travail, fait à part, demande à la fenêtre.
enum Say {
    /// Une fonction de la page, avec ses réponses.
    Page(&'static str, Value),
    /// La fenêtre « Enregistrer » (avec un nom proposé) ou « Ouvrir » du système.
    Choose(Option<String>, mpsc::Sender<Option<PathBuf>>),
    Copy(String),
}

/// Ce que les trois applications savent faire, hors de l'écran.
struct Work {
    me: &'static Which,
    folder: PathBuf,
    card: PathBuf,
    out: EventLoopProxy<Say>,
    hope: Option<hope::Hope>,
    vault: Option<Mutex<shield::Vault>>,
    /// La copie choisie, en attente de sa phrase de passe.
    chosen: Mutex<Option<Vec<u8>>>,
    /// Une installation à la fois.
    installing: Mutex<()>,
}

type Answer = Result<Value, String>;

impl Work {
    fn new(me: &'static Which, folder: PathBuf, out: EventLoopProxy<Say>) -> Result<Self, String> {
        let card = kept::folder("prisme")?.join("compte.json");
        Ok(Self {
            me,
            hope: (me.id == HOPE.id).then(|| hope::Hope::new(folder.clone())),
            vault: (me.id == SHIELD.id)
                .then(|| Mutex::new(shield::Vault::open(folder.clone(), card.clone()))),
            folder,
            card,
            out,
            chosen: Mutex::new(None),
            installing: Mutex::new(()),
        })
    }

    fn tell(&self, what: Say) {
        // La fenêtre se ferme : plus personne n'attend la réponse.
        let _ = self.out.send_event(what);
    }

    fn choose(&self, name: Option<String>) -> Option<PathBuf> {
        let (give, wait) = mpsc::channel();
        self.tell(Say::Choose(name, give));
        wait.recv().ok().flatten()
    }

    /// Ferme la copie avec la phrase, la range où la personne veut, puis la relit.
    fn save_copy(&self, plain: &[u8], phrase: &str, name: &str) -> Result<bool, String> {
        if phrase.chars().count() < 12 {
            return Err("La phrase de passe : au moins 12 caractères.".into());
        }
        let Some(path) = self.choose(Some(name.into())) else {
            return Ok(false);
        };
        let sealed = codes::seal(plain, phrase);
        kept::write(&path, &sealed)?;
        let again = fs::read(&path).map_err(|e| format!("La copie ne se relit pas ({e})."))?;
        if codes::unseal(&again, phrase)? != plain {
            return Err("La copie relue n’est pas identique. Recommence ailleurs.".into());
        }
        Ok(true)
    }

    fn open_copy(&self) -> Answer {
        let Some(path) = self.choose(None) else {
            return Ok(json!(false));
        };
        let mut bytes = Vec::new();
        fs::File::open(&path)
            .and_then(|f| f.take(MAX_COPY).read_to_end(&mut bytes))
            .map_err(|e| format!("Ce fichier ne s’ouvre pas ({e})."))?;
        if !codes::is_sealed(&bytes) {
            return Err("Ce fichier n’est pas une copie de secours de Prisme.".into());
        }
        *self.chosen.lock().unwrap() = Some(bytes);
        Ok(json!(true))
    }

    fn unseal(&self, phrase: &str) -> Result<Vec<u8>, String> {
        let sealed = self.chosen.lock().unwrap().clone();
        codes::unseal(&sealed.ok_or("Choisis d’abord la copie.")?, phrase)
    }

    fn answer(&self, what: &str, with: &Value) -> Answer {
        let text = |k: &str| with[k].as_str().unwrap_or("");
        match what {
            "compte" => return Ok(json!(shield::connected(&self.card, self.me.id))),
            "ouvrir" => return apps::launch(text("app")).map(|()| Value::Null),
            "apps" => return Ok(apps::list()),
            _ => {}
        }
        if let Some(hope) = &self.hope {
            return match what {
                "lire" => hope.read(),
                "garder" => hope.keep(text("page"), &with["doc"]).map(|()| Value::Null),
                "copie" => {
                    let done = self.save_copy(&hope.all()?, text("phrase"), text("nom"))?;
                    if done {
                        hope.copied()?;
                    }
                    Ok(json!(done))
                }
                "choisir" => self.open_copy(),
                "retrouver" => Ok(json!(hope.add(&self.unseal(text("phrase"))?)?)),
                _ => Err("Demande inconnue.".into()),
            };
        }
        // Les mises à jour : dans Prisme et Shield seulement. Hope n'en a pas le droit, ni Internet.
        match what {
            "versions" => return apps::latest(),
            "installer" => {
                let _one = self
                    .installing
                    .try_lock()
                    .map_err(|_| "Une installation est déjà en cours.")?;
                let id = text("app");
                let done = apps::install(id, &self.folder, |percent| {
                    self.tell(Say::Page("prismeAvance", json!([id, percent])));
                });
                if let Some(vault) = &self.vault {
                    vault
                        .lock()
                        .unwrap()
                        .note(done.as_ref().unwrap_or_else(|e| e));
                }
                return done.map(Value::from);
            }
            _ => {}
        }
        let Some(vault) = &self.vault else {
            return Err("Demande inconnue.".into());
        };
        self.shield(vault, what, with)
    }

    fn shield(&self, vault: &Mutex<shield::Vault>, what: &str, with: &Value) -> Answer {
        let text = |k: &str| with[k].as_str().unwrap_or("");
        let v = || vault.lock().unwrap();
        // Les deux sécurités : le mot de passe d'Ubuntu, puis le code.
        let both = || -> Result<(), String> {
            shield::ask_ubuntu()?;
            v().second(text("code"))
        };
        match what {
            "etat" => Ok(v().view()),
            "sante" => {
                let all = apps::health().into_iter();
                Ok(all
                    .map(|(ok, says, fix)| json!({"ok": ok, "says": says, "fix": fix}))
                    .collect())
            }
            // Un code trop facile se dit avant de déranger Ubuntu.
            "creer" | "changer" if codes::weak(text("nouveau")).is_some() => {
                Err(codes::weak(text("nouveau")).unwrap_or_default().into())
            }
            "creer" => {
                shield::ask_ubuntu()?;
                v().create(text("nom"), text("nouveau")).map(Value::from)
            }
            "changer" => {
                both()?;
                v().change(text("nouveau")).map(|()| Value::Null)
            }
            "codes" => {
                both()?;
                v().new_recovery().map(Value::from)
            }
            "relier" => {
                let yes = with["oui"] == true;
                let app = apps::find(text("app")).ok_or("Application inconnue.")?;
                if yes {
                    both()?;
                }
                v().allow(app.id, app.name, yes).map(|()| Value::Null)
            }
            "copie" => {
                both()?;
                let plain = v().plain()?;
                let done = self.save_copy(&plain, text("phrase"), text("nom"))?;
                if done {
                    v().copied()?;
                }
                Ok(json!(done))
            }
            "choisir" => self.open_copy(),
            "retrouver" => {
                let plain = self.unseal(text("phrase"))?;
                shield::ask_ubuntu()?;
                v().restore(&plain)?;
                *self.chosen.lock().unwrap() = None;
                Ok(Value::Null)
            }
            "oublier" => {
                if !v().backed_up() {
                    return Err("Fais d’abord une copie de secours : sans elle, ton compte serait perdu pour toujours.".into());
                }
                both()?;
                v().forget().map(|()| Value::Null)
            }
            "presse-papiers" => {
                self.tell(Say::Copy(text("texte").into()));
                Ok(Value::Null)
            }
            _ => Err("Demande inconnue.".into()),
        }
    }
}

/// La fenêtre, sa page, et ce qui doit vivre aussi longtemps qu'elles.
struct Open {
    view: WebView,
    window: Window,
    _context: WebContext,
}

impl Open {
    fn hear(&self, say: Say) {
        match say {
            Say::Page(name, values) => {
                // Un tableau JSON est aussi une liste de valeurs JavaScript : rien à découper, rien à deviner.
                let _ = self.view.evaluate_script(&format!("{name}(...{values})"));
            }
            Say::Copy(text) => {
                gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_text(&text);
            }
            Say::Choose(name, answer) => choose(self.window.gtk_window(), name, answer),
        }
    }
}

fn choose(
    on: &gtk::ApplicationWindow,
    name: Option<String>,
    answer: mpsc::Sender<Option<PathBuf>>,
) {
    let (title, action, accept) = match name {
        Some(_) => (
            "Où ranger ta copie de secours ?",
            gtk::FileChooserAction::Save,
            "Enregistrer",
        ),
        None => (
            "Ta copie de secours",
            gtk::FileChooserAction::Open,
            "Ouvrir",
        ),
    };
    let window =
        gtk::FileChooserNative::new(Some(title), Some(on), action, Some(accept), Some("Annuler"));
    window.set_modal(true);
    window.set_do_overwrite_confirmation(true);
    if let Some(name) = name {
        window.set_current_name(&name);
    }
    let here = window.clone();
    window.connect_response(move |w, response| {
        let path = (response == gtk::ResponseType::Accept)
            .then(|| w.filename())
            .flatten();
        let _ = answer.send(path);
        // Gardée vivante jusqu'ici : sinon la fenêtre disparaîtrait avant la réponse.
        here.destroy();
    });
    window.show();
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "installer") {
        return match apps::installer(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(why) => {
                eprintln!("{why}");
                ExitCode::from(3)
            }
        };
    }
    let me = which();
    webkit::steady(wry::webview_version().ok());
    // Une seule fenêtre par application : la rouvrir ramène devant celle qui est déjà là.
    let events = EventLoopBuilder::<Say>::with_user_event()
        .with_app_id(me.app_id)
        .build();
    let out = events.create_proxy();
    let mut view: Option<Open> = None;
    events.run(move |event, target, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => match &view {
                Some(open) => {
                    open.window.set_minimized(false);
                    open.window.set_focus();
                }
                None => match open(me, target, out.clone()) {
                    Ok(open) => view = Some(open),
                    Err(problem) => {
                        eprintln!("{} ne peut pas s’ouvrir : {problem}", me.title);
                        *flow = ControlFlow::ExitWithCode(1);
                    }
                },
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *flow = ControlFlow::Exit,
            Event::UserEvent(say) => {
                if let Some(open) = &view {
                    open.hear(say);
                }
            }
            _ => {}
        }
    });
}

fn open(
    me: &'static Which,
    target: &EventLoopWindowTarget<Say>,
    out: EventLoopProxy<Say>,
) -> Result<Open, Box<dyn std::error::Error>> {
    let folder = kept::folder(me.id)?;
    let work = Arc::new(Work::new(me, folder.clone(), out)?);
    let window = WindowBuilder::new()
        .with_title(me.title)
        .with_inner_size(LogicalSize::new(760.0, 820.0))
        .with_min_inner_size(LogicalSize::new(360.0, 480.0))
        .build(target)?;
    let mut context = WebContext::new(Some(page_folder(&folder)));
    // Les essais pilotent la page comme une personne (WebDriver), si on le demande au lancement.
    context.set_allows_automation(std::env::var_os("PRISME_ESSAI").is_some());
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color(me.back)
        .with_custom_protocol("prisme".into(), move |_, request| {
            give(me, request.uri().path())
        })
        .with_ipc_handler(move |request| {
            let Ok(ask) = serde_json::from_str::<Value>(request.body()) else {
                return;
            };
            // Hors de l'écran : il reste vivant, même quand une réponse prend quelques secondes.
            let work = work.clone();
            std::thread::spawn(move || {
                let done = work.answer(ask["quoi"].as_str().unwrap_or(""), &ask["avec"]);
                let (ok, value) = match done {
                    Ok(value) => (true, value),
                    Err(why) => (false, json!(why)),
                };
                work.tell(Say::Page("prismeRepond", json!([ask["n"], ok, value])));
            });
        })
        .with_navigation_handler(|url| url == PAGE)
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_url(PAGE)
        .build_gtk(window.default_vbox().ok_or("la fenêtre est incomplète.")?)?;
    Ok(Open {
        view,
        window,
        _context: context,
    })
}

/// Ce que le navigateur du système écrit pour lui-même, loin de tes données.
fn page_folder(folder: &Path) -> PathBuf {
    folder.join("page")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_files_of_the_page_are_given() {
        for me in [&PRISME, &SHIELD, &HOPE] {
            for file in ["/", "/style.css", "/commun.js", "/app.js"] {
                let got = give(me, file);
                assert_eq!(got.status(), 200, "{file}");
                assert!(got.headers()[CONTENT_SECURITY_POLICY]
                    .to_str()
                    .unwrap()
                    .starts_with("default-src 'none'"));
            }
            assert!(String::from_utf8_lossy(give(me, "/").body()).contains(me.id));
            for other in ["", "/compte.bin", "/../compte.bin", "//etc/passwd"] {
                assert_eq!(give(me, other).status(), 404, "{other}");
            }
        }
    }
}
