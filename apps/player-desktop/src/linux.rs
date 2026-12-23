//! Ce qui change sous Linux (WebKitGTK).

use std::path::PathBuf;

use tao::{
    event_loop::EventLoopProxy,
    platform::unix::WindowExtUnix,
    window::{Icon, Window},
};
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtUnix};

use crate::{
    pack::{self, Game, PackError},
    Ask,
};

/// Le jeu est à la fin de ce programme.
pub fn pack() -> Result<Vec<u8>, PackError> {
    let file = std::env::current_exe()
        .and_then(std::fs::read)
        .map_err(|_| PackError::Damaged)?;
    pack::tail(&file).map(<[u8]>::to_vec)
}

pub fn tell(title: &str, text: &str) {
    eprintln!("{title} : {text}");
    std::process::exit(1);
}

pub fn cannot_open(problem: &str) {
    tell("Le jeu ne peut pas s’ouvrir", problem);
}

pub fn icon(game: &Game) -> Option<Icon> {
    Icon::from_rgba(game.icon.clone()?, pack::ICON_SIDE, pack::ICON_SIDE).ok()
}

/// `~/.local/share/jeux-forge`, ou l'endroit choisi par le système.
pub fn data_folder() -> Option<PathBuf> {
    let absolute = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    let data =
        absolute("XDG_DATA_HOME").or_else(|| Some(absolute("HOME")?.join(".local/share")))?;
    Some(data.join("jeux-forge"))
}

pub fn prepare(context: &mut WebContext) {
    // Sans dossier « Téléchargements », une photo du jeu va dans le dossier personnel.
    if let Some(home) = std::env::var_os("HOME") {
        let _ = std::env::set_current_dir(home);
    }
    // Les essais de Forge pilotent la page comme un joueur (WebDriver), si on le demande au lancement.
    context.set_allows_automation(std::env::var_os("FORGE_LECTEUR_ESSAI").is_some());
}

/// WebKitGTK met lui-même la fenêtre en plein écran.
pub fn build(
    builder: WebViewBuilder,
    window: &Window,
    _ask: EventLoopProxy<Ask>,
) -> Result<WebView, Box<dyn std::error::Error>> {
    Ok(builder.build_gtk(window.default_vbox().ok_or("La fenêtre est incomplète.")?)?)
}
