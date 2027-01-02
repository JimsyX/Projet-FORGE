//! Un fichier à toi, écrit en entier ou pas du tout. Illisible, il est mis de côté, jamais effacé.

use serde_json::Value;
use std::{
    fs,
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// `~/.local/share/<nom>`, ou l'endroit choisi par le système. Fermé aux autres personnes de l'ordinateur.
pub fn folder(name: &str) -> Result<PathBuf, String> {
    let absolute = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    let data = absolute("XDG_DATA_HOME")
        .or_else(|| Some(absolute("HOME")?.join(".local/share")))
        .ok_or("le dossier de tes données est introuvable")?;
    let folder = data.join(name);
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&folder)
        .map_err(|e| format!("le dossier de tes données ne s’ouvre pas ({e})"))?;
    Ok(folder)
}

/// Écrit à côté, puis prend la place d'un coup : une panne de courant laisse l'ancien fichier entier.
pub fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let aside = path.with_extension("nouveau");
    let put = || -> io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&aside)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&aside, path)
    };
    put().map_err(|e| format!("Pas enregistré : {e}"))
}

pub fn put_aside(path: &Path) -> Result<(), String> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let end = path.extension().unwrap_or_default().to_string_lossy();
    let aside = path.with_file_name(format!("{stem}-abime-{}.{end}", now()));
    fs::rename(path, aside)
        .map_err(|e| format!("L’ancien fichier n’a pas pu être mis de côté ({e})."))
}

/// Ce que contient le fichier, et ce qu'il faut dire à l'écran s'il ne s'ouvrait plus.
pub fn read(
    path: &Path,
    good: impl Fn(&Value) -> bool,
) -> Result<(Option<Value>, Option<String>), String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok((None, None)),
        // Un disque débranché n'est pas un fichier abîmé : on n'y touche pas.
        Err(e) => return Err(format!("Un de tes fichiers ne se lit pas ({e}).")),
    };
    match serde_json::from_slice(&bytes).ok().filter(|v| good(v)) {
        Some(value) => Ok((Some(value), None)),
        None => {
            put_aside(path)?;
            Ok((None, Some("Un de tes fichiers ne s’ouvrait plus. Il est gardé à côté, et tu repars d’une page vide.".into())))
        }
    }
}
