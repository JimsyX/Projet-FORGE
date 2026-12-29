//! Lecteur pour ordinateur (14l-2) : une fenêtre qui montre un seul jeu publié par Forge.
//!
//! En clair : Forge range la page web du jeu (celle de « Publier en page web », 14l-1) dans ce petit
//! programme. Il l'affiche avec le navigateur du système (WebView2 sous Windows, WebKitGTK sous Linux)
//! et range la partie du joueur dans un dossier à elle. Il ne lit rien d'autre, n'ouvre aucune adresse
//! d'Internet, et ne donne aucun pouvoir à la page.
//!
//! Un jeu web (15-2), dont le code vient d'ailleurs, a la même fenêtre : sa page l'ouvre dans un cadre
//! fermé (`packages/web-app`), et ce programme ne donne que trois fichiers, la page, le cadre et le jeu.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod pack;
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(windows), path = "linux.rs")]
mod system;
#[cfg(target_os = "linux")]
mod webkit;

use std::{
    borrow::Cow,
    path::PathBuf,
    time::{Duration, Instant},
};

use pack::{Game, PackError};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop, EventLoopBuilder},
    window::{Fullscreen, Window, WindowBuilder},
};
use wry::{
    http::{header::CONTENT_TYPE, Response},
    NewWindowResponse, WebContext, WebViewBuilder,
};

/// Ce que la page demande à la fenêtre.
pub enum Ask {
    /// Le jeu veut tout l'écran, ou le rend (bouton ⛶, F11).
    #[cfg_attr(not(windows), allow(dead_code))]
    Fullscreen(bool),
    /// Le jeu a gardé sa partie : la fenêtre peut se fermer.
    Kept,
}

/// L'adresse de la page, connue de ce programme seulement ; Windows l'écrit à sa façon.
const PAGE: &str = "jeu://localhost/";
const ADDRESSES: [&str; 2] = [PAGE, "https://jeu.localhost/"];
/// Les deux fichiers de plus d'un jeu web : la page de son cadre, et le jeu.
const FRAME: &str = "boite.html";
const FILES: &str = "jeu.forgeweb";

/// Le temps laissé au jeu pour garder sa partie quand on le ferme ; il répond presque toujours bien avant.
const LEAVE: Duration = Duration::from_millis(1500);
const LOOK: Duration = Duration::from_millis(40);
const ASK_TO_KEEP: &str = "window.ecoFermer && window.ecoFermer()";
/// Vrai quand la partie est gardée, ou quand la page n'a pas eu le temps de s'ouvrir.
const IS_KEPT: &str = "!window.ecoFermer || document.documentElement.dataset.ferme === 'oui'";

/// Un fichier que la page vient de faire elle-même (une photo du jeu) : il n'a pas d'autre adresse.
fn made_here(url: &str) -> bool {
    url.strip_prefix("blob:")
        .is_some_and(|made| ADDRESSES.iter().any(|page| made.starts_with(page)))
}

/// Les adresses que la fenêtre peut ouvrir. Un jeu web a en plus celle de son cadre, qui peut aussi se vider.
fn may_open(url: &str, web: bool) -> bool {
    ADDRESSES
        .iter()
        .any(|page| url == *page || (web && url.strip_prefix(page) == Some(FRAME)))
        || (web && url == "about:blank")
        || made_here(url)
}

/// Un jeu n'est pas un site : pas de menu du clic droit. F11 met en plein écran, comme le bouton ⛶.
const SCRIPT: &str = r"
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
  if (e.key !== 'F11') return;
  e.preventDefault();
  (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);
});
";

/// Pour un jeu web, ces touches arrivent à son cadre : c'est lui qui prend tout l'écran. La page autour ne
/// fait que le rendre, sinon le cadre ne pourrait plus en sortir. Pour montrer le jeu, le cadre réécrit sa
/// page, et WebView2 oublie alors ce qui écoutait les touches : elles sont reposées à chaque nouvelle page.
const WEB_SCRIPT: &str = r"
(() => {
  const menu = (e) => e.preventDefault();
  const key = (e) => {
    if (e.key !== 'F11' || e.defaultPrevented) return;
    e.preventDefault();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else if (window !== top) document.documentElement.requestFullscreen().catch(() => undefined);
  };
  const listen = () => {
    addEventListener('contextmenu', menu);
    addEventListener('keydown', key);
  };
  listen();
  new MutationObserver(listen).observe(document, { childList: true });
})();
";

fn main() {
    #[cfg(target_os = "linux")]
    webkit::steady(wry::webview_version().ok());
    let game = match system::pack().and_then(|p| pack::read(&p)) {
        Ok(game) => game,
        Err(PackError::Empty) => {
            return system::tell(
                "Lecteur de Forge",
                "Ce lecteur est vide : Forge y range un jeu quand tu le publies.",
            )
        }
        Err(PackError::Damaged) => {
            return system::tell(
                "Jeu abîmé",
                "Ce fichier est abîmé. Télécharge le jeu de nouveau.",
            )
        }
    };
    if let Err(problem) = play(game) {
        system::cannot_open(&problem.to_string());
    }
}

/// Une fenêtre en 16:9 au départ (9:16 pour un jeu debout), sans dépasser l'écran ; le jeu suit ensuite sa
/// forme (14o).
fn window_size(events: &EventLoop<Ask>, upright: bool) -> LogicalSize<f64> {
    let screen = events
        .primary_monitor()
        .map(|m| m.size().to_logical::<f64>(m.scale_factor()));
    if upright {
        let height = screen
            .map_or(720.0, |s| s.height * 0.85)
            .clamp(480.0, 1200.0);
        return LogicalSize::new(height * 9.0 / 16.0, height);
    }
    let width = screen.map_or(1280.0, |s| (s.width * 0.8).min(s.height * 0.8 * 16.0 / 9.0));
    let width = width.clamp(640.0, 1600.0);
    LogicalSize::new(width, width * 9.0 / 16.0)
}

fn play(game: Game) -> Result<(), Box<dyn std::error::Error>> {
    let events = EventLoopBuilder::<Ask>::with_user_event().build();
    let window: Window = WindowBuilder::new()
        .with_title(&game.name)
        .with_inner_size(window_size(
            &events,
            game.web.as_ref().is_some_and(|w| w.upright),
        ))
        .with_min_inner_size(LogicalSize::new(320.0, 240.0))
        .with_window_icon(system::icon(&game))
        .build(&events)?;

    // La partie du joueur : un dossier par jeu, dans ses données à lui.
    let folder: PathBuf = system::data_folder()
        .ok_or("Le dossier de tes données est introuvable.")?
        .join(&game.id);
    std::fs::create_dir_all(&folder)?;
    let mut context = WebContext::new(Some(folder));
    system::prepare(&mut context);

    let (page, web) = (game.page, game.web);
    let is_web = web.is_some();
    let give = move |path: &str| -> Option<(&'static str, Vec<u8>)> {
        const HTML: &str = "text/html; charset=utf-8";
        let file = path.strip_prefix('/')?;
        match (file, &web) {
            ("", _) => Some((HTML, page.clone())),
            (FRAME, Some(web)) => Some((HTML, web.frame.clone())),
            (FILES, Some(web)) => Some(("application/zip", web.files.clone())),
            _ => None,
        }
    };
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((0, 0, 0, 255))
        .with_initialization_script_for_main_only(if is_web { WEB_SCRIPT } else { SCRIPT }, !is_web)
        .with_custom_protocol("jeu".into(), move |_, request| {
            let answer = Response::builder();
            match give(request.uri().path()) {
                Some((kind, bytes)) => answer.header(CONTENT_TYPE, kind).body(Cow::from(bytes)),
                None => answer.status(404).body(Cow::from(Vec::new())),
            }
            .expect("une réponse simple est toujours valable")
        })
        // Rien d'autre que ces pages : ni adresse d'Internet, ni fichier déposé, ni nouvelle fenêtre.
        .with_navigation_handler(move |url| may_open(&url, is_web))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        // Une photo du jeu (📷), faite par la page elle-même, va dans « Téléchargements ».
        .with_download_started_handler(|url, _| made_here(&url))
        .with_url(PAGE);
    let view = system::build(builder, &window, events.create_proxy())?;

    let answers = events.create_proxy();
    // Jusqu'à quand attendre que le jeu garde sa partie, une fois la fenêtre fermée.
    let mut leaving: Option<Instant> = None;
    events.run(move |event, _, flow| {
        let _keep = &context;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } if !is_web => {
                *flow = ControlFlow::Exit;
                return;
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } if leaving.is_none() => {
                // Un jeu web garde souvent sa partie en partant. La fenêtre est cachée tout de suite, comme
                // le veut le joueur, et fermée quand la partie est gardée.
                window.set_visible(false);
                let _ = view.evaluate_script(ASK_TO_KEEP);
                leaving = Some(Instant::now() + LEAVE);
            }
            Event::UserEvent(Ask::Fullscreen(on)) => {
                window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)))
            }
            Event::UserEvent(Ask::Kept) => {
                *flow = ControlFlow::Exit;
                return;
            }
            _ => {}
        }
        *flow = match leaving {
            None => ControlFlow::Wait,
            Some(until) if Instant::now() >= until => ControlFlow::Exit,
            Some(_) => {
                if matches!(event, Event::NewEvents(_) | Event::WindowEvent { .. }) {
                    let answers = answers.clone();
                    let _ = view.evaluate_script_with_callback(IS_KEPT, move |kept| {
                        if kept == "true" {
                            let _ = answers.send_event(Ask::Kept);
                        }
                    });
                }
                ControlFlow::WaitUntil(Instant::now() + LOOK)
            }
        };
    });
}

#[cfg(test)]
mod tests {
    use super::{made_here, may_open};

    #[test]
    fn only_files_made_by_the_page_are_saved() {
        assert!(made_here("blob:jeu://localhost/6ed8a4f0-0000"));
        assert!(made_here("blob:https://jeu.localhost/6ed8a4f0-0000"));
        for other in [
            "https://example.com/a.exe",
            "blob:https://example.com/x",
            "blob:https://jeu.localhost.example.com/x",
            "data:text/html,a",
            "file:///etc/passwd",
        ] {
            assert!(!made_here(other), "{other}");
        }
    }

    #[test]
    fn the_window_opens_its_own_pages_only() {
        for web in [false, true] {
            assert!(may_open("jeu://localhost/", web));
            assert!(may_open("https://jeu.localhost/", web));
            assert_eq!(may_open("jeu://localhost/boite.html", web), web);
            assert_eq!(may_open("https://jeu.localhost/boite.html", web), web);
            assert_eq!(may_open("about:blank", web), web);
            for other in [
                "https://example.com/",
                "https://jeu.localhost/jeu.forgeweb",
                "https://jeu.localhost/boite.html?vol=1",
                "https://jeu.localhost.example.com/boite.html",
                "file:///etc/passwd",
                "about:srcdoc",
            ] {
                assert!(!may_open(other, web), "{other}");
            }
        }
    }
}
