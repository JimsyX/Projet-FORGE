//! Lecteur pour ordinateur (14l-2) : une fenêtre qui montre un seul jeu publié par Forge.
//!
//! En clair : Forge range la page web du jeu (celle de « Publier en page web », 14l-1) dans ce petit
//! programme. Il l'affiche avec le navigateur du système (WebView2 sous Windows, WebKitGTK sous Linux)
//! et range la partie du joueur dans un dossier à elle. Il ne lit rien d'autre, n'ouvre aucune adresse
//! d'Internet, et ne donne aucun pouvoir à la page.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod pack;
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(not(windows), path = "linux.rs")]
mod system;

use std::{borrow::Cow, path::PathBuf};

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
}

/// L'adresse de la page, connue de ce programme seulement ; Windows l'écrit à sa façon.
const PAGE: &str = "jeu://localhost/";
const ADDRESSES: [&str; 2] = [PAGE, "https://jeu.localhost/"];

/// Un fichier que la page vient de faire elle-même (une photo du jeu) : il n'a pas d'autre adresse.
fn made_here(url: &str) -> bool {
    url.strip_prefix("blob:")
        .is_some_and(|made| ADDRESSES.iter().any(|page| made.starts_with(page)))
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

fn main() {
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

/// Une fenêtre en 16:9 au départ, sans dépasser l'écran ; le jeu suit ensuite sa forme (14o).
fn window_size(events: &EventLoop<Ask>) -> LogicalSize<f64> {
    let screen = events
        .primary_monitor()
        .map(|m| m.size().to_logical::<f64>(m.scale_factor()));
    let width = screen.map_or(1280.0, |s| (s.width * 0.8).min(s.height * 0.8 * 16.0 / 9.0));
    let width = width.clamp(640.0, 1600.0);
    LogicalSize::new(width, width * 9.0 / 16.0)
}

fn play(game: Game) -> Result<(), Box<dyn std::error::Error>> {
    let events = EventLoopBuilder::<Ask>::with_user_event().build();
    let window: Window = WindowBuilder::new()
        .with_title(&game.name)
        .with_inner_size(window_size(&events))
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

    let page = game.page;
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((0, 0, 0, 255))
        .with_initialization_script_for_main_only(SCRIPT, true)
        .with_custom_protocol("jeu".into(), move |_, request| {
            let answer = Response::builder();
            if request.uri().path() == "/" {
                answer
                    .header(CONTENT_TYPE, "text/html; charset=utf-8")
                    .body(Cow::from(page.clone()))
            } else {
                answer.status(404).body(Cow::from(Vec::new()))
            }
            .expect("une réponse simple est toujours valable")
        })
        // Rien d'autre que cette page : ni adresse d'Internet, ni fichier déposé, ni nouvelle fenêtre.
        .with_navigation_handler(|url| ADDRESSES.contains(&url.as_str()) || made_here(&url))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        // Une photo du jeu (📷), faite par la page elle-même, va dans « Téléchargements ».
        .with_download_started_handler(|url, _| made_here(&url))
        .with_url(PAGE);
    let view = system::build(builder, &window, events.create_proxy())?;

    events.run(move |event, _, flow| {
        let _keep = (&view, &context);
        *flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *flow = ControlFlow::Exit,
            Event::UserEvent(Ask::Fullscreen(on)) => {
                window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)))
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::made_here;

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
}
