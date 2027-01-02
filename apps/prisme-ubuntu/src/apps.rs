//! Les applications de Prisme sur cet ordinateur, et leurs mises à jour.
//!
//! La liste des versions et les paquets viennent de la publication « ubuntu-latest », qui n'existe que quand la
//! branche principale est au vert. Un paquet n'est installé que si son empreinte est celle de la liste, par un
//! petit programme d'administration (`installer`) qu'Ubuntu n'ouvre qu'avec ton mot de passe.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use soup::prelude::*;
use std::{
    fs,
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
    process::{Command, Stdio},
};

const SOURCE: &str = "https://github.com/JimsyX/Projet-FORGE/releases/download/ubuntu-latest/";
const MAX_LIST: usize = 100_000;
const MAX_FILE: u64 = 300_000_000;

pub struct App {
    /// Le nom de son paquet.
    pub id: &'static str,
    pub name: &'static str,
    role: &'static str,
    program: &'static str,
}

const fn app(
    id: &'static str,
    name: &'static str,
    role: &'static str,
    program: &'static str,
) -> App {
    App {
        id,
        name,
        role,
        program,
    }
}

pub const ALL: [App; 5] = [
    app(
        "prisme",
        "Prisme",
        "Ouvre et met à jour tout l’écosystème",
        "prisme",
    ),
    app(
        "prisme-shield",
        "Shield",
        "Ton compte, la sécurité et la réparation",
        "prisme-shield",
    ),
    app(
        "forge",
        "Forge",
        "Créer des jeux, des sites et des objets 3D",
        "forge-desktop",
    ),
    app(
        "borealfx-ludotheque",
        "BoréalFX",
        "Ta ludothèque de jeux",
        "borealfx-ludotheque",
    ),
    app(
        "prisme-hope",
        "Hope",
        "Calendrier, tâches et épicerie",
        "prisme-hope",
    ),
];

pub fn find(id: &str) -> Option<&'static App> {
    ALL.iter().find(|a| a.id == id)
}

fn installed(id: &str) -> Option<String> {
    let out = Command::new("/usr/bin/dpkg-query")
        .args(["-W", "-f", "${db:Status-Status} ${Version}", id])
        .output()
        .ok()?;
    let text = String::from_utf8(out.stdout).ok()?;
    text.strip_prefix("installed ").map(Into::into)
}

fn numbers(version: &str) -> Vec<u64> {
    version.split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

pub fn list() -> Value {
    ALL.iter()
        .map(|a| json!({"id": a.id, "name": a.name, "role": a.role, "version": installed(a.id)}))
        .collect()
}

pub fn launch(id: &str) -> Result<(), String> {
    let a = find(id).ok_or("Application inconnue.")?;
    let mut child = Command::new(format!("/usr/bin/{}", a.program))
        // Un réglage de notre fenêtre, pas de la sienne.
        .env_remove("JSC_useConcurrentJIT")
        .stdin(Stdio::null())
        .spawn()
        .map_err(|e| format!("{} ne s’ouvre pas ({e}). Répare-la.", a.name))?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

// ---------------------------------------------------------------- Internet

/// Pour les essais seulement, une adresse de cet ordinateur même : jamais un autre site.
fn source() -> String {
    std::env::var("PRISME_ESSAI_SOURCE")
        .ok()
        .filter(|s| s.starts_with("http://127.0.0.1:"))
        .unwrap_or_else(|| SOURCE.into())
}

/// Lit un fichier publié, par morceaux. Rien sur toi ni sur ton ordinateur dans la demande.
fn fetch(file: &str, mut each: impl FnMut(&[u8]) -> Result<(), String>) -> Result<(), String> {
    let session = soup::Session::builder()
        .user_agent("Prisme")
        .timeout(30)
        .build();
    let message =
        soup::Message::new("GET", &format!("{}{file}", source())).map_err(|e| e.to_string())?;
    let none = gtk::gio::Cancellable::NONE;
    let offline = |e: gtk::glib::Error| format!("Pas de réponse d’Internet ({}).", e.message());
    let stream = session.send(&message, none).map_err(offline)?;
    match message.status_code() {
        200 => {}
        404 => return Err("Rien n’est encore publié ici.".into()),
        other => {
            return Err(format!(
                "Le site des versions répond mal ({other}). Réessaie plus tard."
            ))
        }
    }
    let mut buffer = vec![0; 65536];
    loop {
        match stream.read(&mut buffer, none).map_err(offline)? {
            0 => return Ok(()),
            n => each(&buffer[..n])?,
        }
    }
}

#[derive(Debug)]
struct Release {
    id: String,
    version: String,
    file: String,
    sha256: String,
    bytes: u64,
}

/// La liste des versions, relue avec méfiance : tout ce qui n'a pas la forme prévue est refusé.
fn read_list(text: &[u8]) -> Result<Vec<Release>, String> {
    let bad = "La liste des versions est abîmée.";
    let v: Value = serde_json::from_slice(text).map_err(|_| bad)?;
    if v["format"] != 1 {
        return Err("Cette liste de versions est plus récente que cette application : mets-la d’abord à jour.".into());
    }
    let one = |a: &Value| -> Option<Release> {
        let text = |k: &str| a[k].as_str().map(String::from);
        let r = Release {
            id: text("id")?,
            version: text("version")?,
            file: text("file")?,
            sha256: text("sha256")?,
            bytes: a["bytes"].as_u64()?,
        };
        let all = |s: &str, ok: fn(u8) -> bool| !s.is_empty() && s.len() <= 80 && s.bytes().all(ok);
        let good = all(&r.id, |c| matches!(c, b'a'..=b'z' | b'0'..=b'9' | b'-'))
            && all(&r.version, |c| matches!(c, b'0'..=b'9' | b'.'))
            && all(
                &r.file,
                |c| matches!(c, b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.'),
            )
            && !r.id.starts_with('-')
            && !r.file.starts_with(['.', '-'])
            && r.file.ends_with(".deb")
            && sha(&r.sha256)
            && (1..=MAX_FILE).contains(&r.bytes);
        good.then_some(r)
    };
    v["apps"]
        .as_array()
        .and_then(|all| all.iter().take(50).map(one).collect())
        .ok_or(bad.into())
}

fn sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn releases() -> Result<Vec<Release>, String> {
    let mut text = Vec::new();
    fetch("prisme-update.json", |part| {
        text.extend_from_slice(part);
        if text.len() > MAX_LIST {
            return Err("La liste des versions est trop grande.".into());
        }
        Ok(())
    })?;
    read_list(&text)
}

/// Les versions publiées, et celles qui sont plus récentes qu'ici.
pub fn latest() -> Result<Value, String> {
    let all = releases()?;
    Ok(all
        .iter()
        .filter(|r| find(&r.id).is_some())
        .map(|r| {
            let late = installed(&r.id).is_some_and(|v| numbers(&r.version) > numbers(&v));
            (
                r.id.clone(),
                json!({"version": r.version, "late": late, "bytes": r.bytes}),
            )
        })
        .collect::<serde_json::Map<_, _>>()
        .into())
}

/// Télécharge, vérifie, puis confie à `installer`, qu'Ubuntu n'ouvre qu'avec ton mot de passe.
pub fn install(id: &str, folder: &Path, mut percent: impl FnMut(u64)) -> Result<String, String> {
    let a = find(id).ok_or("Application inconnue.")?;
    let r = releases()?
        .into_iter()
        .find(|r| r.id == id)
        .ok_or("Cette application n’est pas encore publiée.")?;
    let path = folder.join("maj.deb");
    let _ = fs::remove_file(&path);
    let done = (|| {
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| format!("Pas de place pour le fichier ({e})."))?;
        let (mut hash, mut got, mut shown) = (Sha256::new(), 0, 101);
        fetch(&r.file, |part| {
            got += part.len() as u64;
            if got > r.bytes {
                return Err(
                    "Le fichier reçu n’est pas celui qui a été publié. Rien n’a été installé."
                        .into(),
                );
            }
            hash.update(part);
            out.write_all(part)
                .map_err(|e| format!("Le fichier ne s’écrit pas ({e})."))?;
            let now = got * 100 / r.bytes;
            if now != shown {
                shown = now;
                percent(now);
            }
            Ok(())
        })?;
        if got != r.bytes || hex(&hash.finalize()) != r.sha256 {
            return Err(
                "Le fichier reçu n’est pas celui qui a été publié. Rien n’a été installé.".into(),
            );
        }
        let me = std::env::current_exe().map_err(|e| e.to_string())?;
        let asked = Command::new("/usr/bin/pkexec")
            .arg("--disable-internal-agent")
            .arg(me)
            .arg("installer")
            .arg(&path)
            .args([&r.sha256, id])
            .output()
            .map_err(|e| format!("Ubuntu ne peut pas demander ton accord ({e})."))?;
        match asked.status.code() {
            Some(0) => Ok(format!("{} {} est installé.", a.name, r.version)),
            Some(126) => Err("Installation annulée.".into()),
            Some(127) => Err("Ubuntu ne peut pas demander ton mot de passe ici, ou il l’a refusé. Rien n’a été installé.".into()),
            _ => {
                let text = String::from_utf8_lossy(&asked.stderr);
                let last = text.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("sans explication");
                Err(format!("Ubuntu n’a pas pu installer {} : {last}", a.name))
            }
        }
    })();
    let _ = fs::remove_file(&path);
    done
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------- Côté administrateur

/// `<programme> installer <fichier> <empreinte> <paquet>`, lancé par `pkexec`. Il ne croit rien de ce qu'il reçoit :
/// il copie le fichier là où personne d'autre n'écrit, puis le vérifie lui-même.
pub fn installer(args: &[String]) -> Result<(), String> {
    let [file, sha256, id] = args else {
        return Err("Demande incomplète.".into());
    };
    if find(id).is_none() || !sha(sha256) {
        return Err("Ce n’est pas une application de Prisme.".into());
    }
    let box_ = format!("/var/tmp/prisme-{}", hex(&crate::codes::random::<8>()));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&box_)
        .map_err(|e| e.to_string())?;
    let done = put(file, sha256, id, &format!("{box_}/paquet.deb"));
    let _ = fs::remove_dir_all(&box_);
    done
}

fn put(file: &str, sha256: &str, id: &str, safe: &str) -> Result<(), String> {
    let mut bytes = Vec::new();
    let from = fs::File::open(file).map_err(|e| e.to_string())?;
    if !from.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Ce n’est pas un fichier.".into());
    }
    from.take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if hex(&Sha256::digest(&bytes)) != *sha256 {
        return Err("Le fichier a changé depuis sa vérification.".into());
    }
    fs::write(safe, &bytes).map_err(|e| e.to_string())?;
    let run = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .env_clear()
            .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
            .env("LC_ALL", "C.UTF-8")
            .env("DEBIAN_FRONTEND", "noninteractive")
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())
    };
    let field = |name: &str| -> Result<String, String> {
        let out = run("/usr/bin/dpkg-deb", &["-f", safe, name])?;
        Ok(String::from_utf8_lossy(&out.stdout).trim().into())
    };
    if field("Package")? != id {
        return Err("Ce fichier n’est pas l’application attendue.".into());
    }
    if let Some(mine) = installed(id) {
        if numbers(&field("Version")?) < numbers(&mine) {
            return Err("Ce fichier est plus ancien que ta version.".into());
        }
    }
    // `--reinstall` : remettre la même version par-dessus, c'est réparer.
    let out = run(
        "/usr/bin/apt-get",
        &["install", "-y", "--reinstall", "--no-remove", safe],
    )?;
    if out.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().into())
}

// ---------------------------------------------------------------- La santé

pub fn health() -> Vec<(bool, String, String)> {
    let mut out = Vec::new();
    let mut add = |ok: bool, good: &str, bad: String, fix: &str| {
        out.push(if ok {
            (true, good.to_owned(), String::new())
        } else {
            (false, bad, fix.to_owned())
        });
    };
    // Ce que dit Ubuntu lui-même, quand il le dit : « toutes;sécurité ».
    if let Ok(said) = Command::new("/usr/lib/update-notifier/apt-check").output() {
        let text = String::from_utf8_lossy(&said.stderr).into_owned();
        if let Some(n) = text
            .trim()
            .split_once(';')
            .and_then(|(_, n)| n.parse::<u32>().ok())
        {
            add(
                n == 0,
                "Les correctifs de sécurité d’Ubuntu sont installés",
                format!("Ubuntu a {n} correctif(s) de sécurité en attente"),
                "Ouvre « Mise à jour des logiciels » d’Ubuntu.",
            );
        }
    }
    add(
        !Path::new("/run/reboot-required").exists(),
        "Ubuntu n’attend pas de redémarrage",
        "Ubuntu attend un redémarrage pour finir une mise à jour".into(),
        "Redémarre quand tu peux.",
    );
    for a in ALL.iter().filter(|a| installed(a.id).is_some()) {
        let check = Command::new("/usr/bin/dpkg")
            .args(["--verify", a.id])
            .output();
        let whole = check.is_ok_and(|c| c.status.success() && c.stdout.is_empty());
        add(
            whole,
            &format!("{} est intacte", a.name),
            format!("Des fichiers de {} ont changé ou manquent", a.name),
            "Répare-la ci-dessous.",
        );
    }
    if let Some(home) = std::env::var_os("HOME") {
        let info = gtk::gio::File::for_path(home)
            .query_filesystem_info("filesystem::free", gtk::gio::Cancellable::NONE);
        if let Ok(info) = info {
            let free = info.attribute_uint64("filesystem::free") / 1_000_000;
            add(
                free > 1000,
                "Il reste assez de place",
                format!("Il ne reste que {free} Mo"),
                "Libère un peu de place : une mise à jour peut échouer.",
            );
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(key: &str, value: Value) -> Vec<u8> {
        let mut a = json!({"id": "forge", "version": "0.0.12", "file": "forge-ubuntu.deb", "sha256": "a".repeat(64), "bytes": 10});
        a[key] = value;
        json!({"format": 1, "apps": [a]}).to_string().into_bytes()
    }

    #[test]
    fn a_strange_list_is_refused_whole() {
        assert_eq!(read_list(&one("bytes", json!(10))).unwrap()[0].id, "forge");
        for (key, value) in [
            ("file", json!("../forge.deb")),
            ("file", json!("-o.deb")),
            ("file", json!("forge.apk")),
            ("sha256", json!("A".repeat(64))),
            ("version", json!("1 || rm")),
            ("bytes", json!(0)),
            ("bytes", json!(MAX_FILE + 1)),
            ("id", json!("--force")),
        ] {
            assert!(
                read_list(&one(key, value.clone())).is_err(),
                "{key} {value}"
            );
        }
        assert!(read_list(br#"{"format":2,"apps":[]}"#)
            .unwrap_err()
            .contains("plus récente"));
    }

    #[test]
    fn versions_compare_as_numbers() {
        assert!(numbers("0.0.100") > numbers("0.0.99"));
        assert!(numbers("0.0.9") <= numbers("0.0.9"));
    }

    #[test]
    fn the_administrator_side_trusts_nothing() {
        let file = std::env::temp_dir().join(format!("prisme-essai-{}.deb", std::process::id()));
        fs::write(&file, "pas un paquet").unwrap();
        let path = file.to_str().unwrap().to_owned();
        let right = hex(&Sha256::digest("pas un paquet"));
        let ask =
            |sha: &str, id: &str| installer(&[path.clone(), sha.into(), id.into()]).unwrap_err();
        assert!(ask(&right, "sudo").contains("pas une application"));
        assert!(ask("x", "forge").contains("pas une application"));
        assert!(ask(&"0".repeat(64), "forge").contains("a changé"));
        assert!(ask(&right, "forge").contains("attendue"));
        fs::remove_file(file).unwrap();
    }
}
