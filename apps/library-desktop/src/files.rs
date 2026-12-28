//! Les fichiers de la ludothèque : ceux que le paquet installe, et rien d'autre de l'ordinateur.

use std::path::{Component, Path, PathBuf};

/// Le fichier demandé par la page, s'il est bien un de ceux de la ludothèque. `/` est sa page d'accueil.
pub fn find(folder: &Path, asked: &str) -> Option<PathBuf> {
    let name = match asked.strip_prefix('/')? {
        "" => "index.html",
        name => name,
    };
    // Des noms simples seulement : ni « .. », ni chemin complet, ni caractère écrit autrement (`%2e`).
    let simple = !name.contains(['%', '\\', '\0'])
        && Path::new(name)
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
    let file = folder.join(name);
    // Un raccourci (lien) ne fait pas sortir du dossier non plus.
    let real = simple.then(|| file.canonicalize().ok()).flatten()?;
    (real.is_file() && real.starts_with(folder.canonicalize().ok()?)).then_some(real)
}

/// La sorte de fichier, comme l'annonce un site : le moteur graphique (`.wasm`) ne démarre pas sans elle.
pub fn kind(file: &Path) -> &'static str {
    match file.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("txt" | "lua") => "text/plain; charset=utf-8",
        Some("json") => "application/json",
        Some("wasm") => "application/wasm",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::{find, kind};
    use std::{fs, path::Path};

    #[test]
    fn only_the_files_of_the_library_are_given() {
        let place = std::env::temp_dir().join(format!("ludotheque-essai-{}", std::process::id()));
        let web = place.join("web");
        fs::create_dir_all(web.join("assets")).unwrap();
        fs::write(web.join("index.html"), "page").unwrap();
        fs::write(web.join("assets/moteur.wasm"), "moteur").unwrap();
        fs::write(place.join("secret.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(place.join("secret.txt"), web.join("lien.txt")).unwrap();

        assert!(find(&web, "/").unwrap().ends_with("web/index.html"));
        assert!(find(&web, "/assets/moteur.wasm").is_some());
        for other in [
            "",
            "index.html",
            "/absent.html",
            "/assets",
            "/../secret.txt",
            "/assets/../../secret.txt",
            "/%2e%2e/secret.txt",
            "/..\\secret.txt",
            "//etc/passwd",
            "/lien.txt",
        ] {
            assert_eq!(find(&web, other), None, "{other}");
        }
        fs::remove_dir_all(&place).unwrap();
    }

    #[test]
    fn the_engine_is_announced_as_a_program() {
        assert_eq!(kind(Path::new("a/moteur.wasm")), "application/wasm");
        assert_eq!(kind(Path::new("a/inconnu.xyz")), "application/octet-stream");
    }
}
