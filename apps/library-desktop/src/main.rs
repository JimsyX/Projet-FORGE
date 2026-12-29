//! BoréalFX · Ludothèque pour Ubuntu (ADR-174) : une fenêtre qui montre la page de la ludothèque.
//!
//! En clair : la même page que sur Android et sur le web (`brands/boreal/apps/boreal-home`), affichée avec
//! le navigateur du système (WebKitGTK). Ce programme lui donne les fichiers installés avec lui, garde ses
//! jeux et ses parties dans un dossier à elle, n'ouvre aucune adresse d'Internet, et ne donne aucun pouvoir
//! à la page : un jeu n'entre dans la ludothèque que choisi par la personne, dans la fenêtre du système.

mod files;
/// Le même réglage que les jeux publiés par Forge.
#[path = "../../player-desktop/src/webkit.rs"]
mod webkit;

use std::{
    borrow::Cow,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use tao::{
    dpi::LogicalSize,
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopWindowTarget},
    platform::unix::{EventLoopBuilderExtUnix, WindowExtUnix},
    window::{Window, WindowBuilder},
};
use wry::{
    http::{
        header::{CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS},
        Response,
    },
    NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtUnix,
};

const NAME: &str = "BoréalFX · Ludothèque";
/// Le nom qui réserve la place : une seule ludothèque ouverte par personne.
const ID: &str = "app.ecosysteme.boreal";
const PAGE: &str = "ludotheque://localhost/";
/// La boîte fermée où tourne un jeu web (`packages/web-app`) : la seule autre page, dans un cadre.
const BOX: &str = "ludotheque://localhost/boite.html";

/// Le temps laissé, au plus, à un jeu web pour garder sa partie quand on ferme la fenêtre.
const LEAVE: Duration = Duration::from_millis(1500);
const LOOK: Duration = Duration::from_millis(40);
/// Fait sortir du jeu web ouvert, une fois (la page change ce geste quand un réglage est ouvert devant le
/// jeu : on le refait alors). Faux quand il n'y a pas de jeu, ou plus : sa partie est gardée.
const LEAVE_GAME: &str = r"
(() => {
  const leave = window.forgeLeaveWebGame;
  if (leave && leave !== window.ludothequeSort) (window.ludothequeSort = leave)();
  return !!leave;
})()
";

/// Le jeu a gardé sa partie : la fenêtre peut se fermer.
struct Kept;

/// Une application n'est pas un site : pas de menu du clic droit, et F11 met en plein écran.
const SCRIPT: &str = r"
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
  if (e.key !== 'F11') return;
  e.preventDefault();
  (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
});
";

/// Un fichier que la page vient de faire elle-même : la photo d'un jeu.
fn made_here(url: &str) -> bool {
    url.strip_prefix("blob:")
        .is_some_and(|made| made.starts_with(PAGE))
}

fn may_open(url: &str) -> bool {
    url == PAGE || url == BOX || url == "about:blank" || made_here(url)
}

/// Les fichiers installés par le paquet : `/usr/bin/…` et `/usr/share/borealfx-ludotheque/web`.
fn web_folder() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?;
    let web = program
        .parent()?
        .parent()?
        .join("share/borealfx-ludotheque/web");
    web.join("index.html").is_file().then_some(web)
}

/// `~/.local/share/borealfx-ludotheque`, ou l'endroit choisi par le système.
fn data_folder() -> Option<PathBuf> {
    let absolute = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    let data =
        absolute("XDG_DATA_HOME").or_else(|| Some(absolute("HOME")?.join(".local/share")))?;
    Some(data.join("borealfx-ludotheque"))
}

fn give(web: &Path, asked: &str) -> Response<Cow<'static, [u8]>> {
    let found = files::find(web, asked)
        .and_then(|file| Some((files::kind(&file), std::fs::read(file).ok()?)));
    match found {
        Some((kind, bytes)) => Response::builder()
            .header(CONTENT_TYPE, kind)
            .header(X_CONTENT_TYPE_OPTIONS, "nosniff")
            .body(Cow::from(bytes)),
        None => Response::builder().status(404).body(Cow::from(Vec::new())),
    }
    .expect("une réponse simple est toujours valable")
}

/// La fenêtre, sa page, et ce qui doit vivre aussi longtemps qu'elles.
struct Library {
    view: WebView,
    window: Window,
    _context: WebContext,
}

fn main() {
    webkit::steady(wry::webview_version().ok());
    // Une seule ludothèque à la fois : la rouvrir ramène devant celle qui est déjà là. Le second programme
    // s'arrête de lui-même avant le premier événement : la fenêtre n'est donc faite qu'à ce moment-là.
    let events = EventLoopBuilder::<Kept>::with_user_event()
        .with_app_id(ID)
        .build();
    let answers = events.create_proxy();
    let mut library: Option<Library> = None;
    let mut leaving: Option<Instant> = None;
    events.run(move |event, target, flow| {
        match event {
            Event::NewEvents(StartCause::Init) => match &library {
                Some(open) => {
                    open.window.set_minimized(false);
                    open.window.set_focus();
                }
                None => match open(target) {
                    Ok(open) => library = Some(open),
                    Err(problem) => {
                        eprintln!("{NAME} ne peut pas s’ouvrir : {problem}");
                        *flow = ControlFlow::ExitWithCode(1);
                        return;
                    }
                },
            },
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } if leaving.is_none() => {
                if let Some(open) = &library {
                    open.window.set_visible(false);
                }
                leaving = Some(Instant::now() + LEAVE);
            }
            Event::UserEvent(Kept) => {
                *flow = ControlFlow::Exit;
                return;
            }
            _ => {}
        }
        *flow = match (leaving, &library) {
            (Some(until), Some(open)) if Instant::now() < until => {
                if matches!(event, Event::NewEvents(_) | Event::WindowEvent { .. }) {
                    let answers = answers.clone();
                    let _ = open
                        .view
                        .evaluate_script_with_callback(LEAVE_GAME, move |playing| {
                            if playing == "false" {
                                let _ = answers.send_event(Kept);
                            }
                        });
                }
                ControlFlow::WaitUntil(Instant::now() + LOOK)
            }
            (Some(_), _) => ControlFlow::Exit,
            (None, _) => ControlFlow::Wait,
        };
    });
}

fn open(target: &EventLoopWindowTarget<Kept>) -> Result<Library, Box<dyn std::error::Error>> {
    let web = web_folder().ok_or("ses fichiers sont introuvables ; installe-la de nouveau.")?;
    let data = data_folder().ok_or("le dossier de tes données est introuvable.")?;
    std::fs::create_dir_all(&data)?;
    // Sans dossier « Téléchargements », une photo du jeu va dans le dossier personnel.
    if let Some(home) = std::env::var_os("HOME") {
        let _ = std::env::set_current_dir(home);
    }

    let window = WindowBuilder::new()
        .with_title(NAME)
        .with_inner_size(LogicalSize::new(1200.0, 780.0))
        .with_min_inner_size(LogicalSize::new(360.0, 480.0))
        .build(target)?;
    let mut context = WebContext::new(Some(data));
    // Les essais pilotent la page comme une personne (WebDriver), si on le demande au lancement.
    context.set_allows_automation(std::env::var_os("FORGE_LECTEUR_ESSAI").is_some());
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((11, 16, 32, 255))
        .with_initialization_script_for_main_only(SCRIPT, true)
        .with_custom_protocol("ludotheque".into(), move |_, request| {
            give(&web, request.uri().path())
        })
        // Rien d'autre que ces pages : ni adresse d'Internet, ni nouvelle fenêtre.
        .with_navigation_handler(|url| may_open(&url))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_download_started_handler(|url, _| made_here(&url))
        .with_url(PAGE)
        .build_gtk(window.default_vbox().ok_or("la fenêtre est incomplète.")?)?;
    Ok(Library {
        view,
        window,
        _context: context,
    })
}

#[cfg(test)]
mod tests {
    use super::may_open;

    #[test]
    fn the_window_opens_the_library_only() {
        for page in [
            "ludotheque://localhost/",
            "ludotheque://localhost/boite.html",
            "about:blank",
            "blob:ludotheque://localhost/6ed8a4f0-0000",
        ] {
            assert!(may_open(page), "{page}");
        }
        for other in [
            "https://example.com/",
            "blob:https://example.com/x",
            "ludotheque://ailleurs/",
            "ludotheque://localhost/lecteurs/flash/ruffle.js",
            "ludotheque://localhost/boite.html?vol=1",
            "file:///etc/passwd",
            "data:text/html,a",
        ] {
            assert!(!may_open(other), "{other}");
        }
    }
}
