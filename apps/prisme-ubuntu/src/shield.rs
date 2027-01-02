//! Shield : le compte Prisme, chiffré par une clé que garde le trousseau d'Ubuntu. Les mêmes règles et la même
//! copie de secours que sur Android (`Vault.java`). Rien ne passe par Internet.

use crate::{codes, kept};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

const AAD: &[u8] = b"prisme-shield";
const JOURNAL_MAX: usize = 200;
const ACTION: &str = "app.ecosysteme.shield.verifier";

/// Le trousseau d'Ubuntu (« Mots de passe et clés ») : ouvert avec ta session, fermé aux autres personnes.
fn keyring(make: bool) -> Result<Option<[u8; 32]>, String> {
    use libsecret::{Schema, SchemaAttributeType, SchemaFlags, COLLECTION_DEFAULT};
    let schema = Schema::new(
        "app.ecosysteme.shield",
        SchemaFlags::NONE,
        HashMap::from([("quoi", SchemaAttributeType::String)]),
    );
    let what = HashMap::from([("quoi", "compte")]);
    let none = gtk::gio::Cancellable::NONE;
    let closed =
        |e: gtk::glib::Error| format!("Le trousseau d’Ubuntu ne répond pas ({}).", e.message());
    let find = || libsecret::password_lookup_sync(Some(&schema), what.clone(), none);
    if let Some(text) = find().map_err(closed)? {
        let key = B64
            .decode(text.as_bytes())
            .ok()
            .and_then(|k| k.try_into().ok());
        return key
            .map(Some)
            .ok_or("La clé gardée dans le trousseau est abîmée.".into());
    }
    if !make {
        return Ok(None);
    }
    let key = codes::random::<32>();
    libsecret::password_store_sync(
        Some(&schema),
        what.clone(),
        Some(COLLECTION_DEFAULT),
        "Shield : la clé de ton compte Prisme",
        &B64.encode(key),
        none,
    )
    .map_err(closed)?;
    // Relue tout de suite : une clé qu'on n'a pas vérifiée perdrait le compte.
    match find().map_err(closed)? {
        Some(text) if text == B64.encode(key) => Ok(Some(key)),
        _ => Err("Le trousseau d’Ubuntu n’a pas gardé la clé.".into()),
    }
}

/// La première sécurité : Ubuntu demande ton mot de passe de session. Shield ne le voit jamais.
pub fn ask_ubuntu() -> Result<(), String> {
    let stat = fs::read_to_string("/proc/self/stat").map_err(|e| e.to_string())?;
    // Le nom du programme, entre parenthèses, peut contenir des espaces : on compte après lui.
    let born = stat
        .rsplit_once(") ")
        .and_then(|(_, rest)| rest.split(' ').nth(19))
        .ok_or("l’heure de départ de Shield est illisible")?;
    let me = format!("{},{born}", std::process::id());
    let done = Command::new("/usr/bin/pkcheck")
        .args([
            "--action-id",
            ACTION,
            "--allow-user-interaction",
            "--process",
            &me,
        ])
        .output()
        .map_err(|e| format!("Ubuntu ne peut pas demander ton mot de passe ({e})."))?;
    match done.status.code() {
        Some(0) => Ok(()),
        Some(2) => Err("Ubuntu ne peut pas demander ton mot de passe ici : ouvre Shield depuis ta session habituelle.".into()),
        _ => Err("Ton mot de passe n’a pas été confirmé. Rien n’a changé.".into()),
    }
}

pub struct Vault {
    folder: PathBuf,
    /// La carte que Prisme et Hope ont le droit de lire : un nom, et qui est relié. Aucun secret.
    card: PathBuf,
    key: Option<[u8; 32]>,
    account: Option<Value>,
    /// Le fichier existe, mais ne s'ouvre pas : on le dit, et on n'écrit jamais par-dessus.
    pub broken: Option<String>,
}

impl Vault {
    pub fn open(folder: PathBuf, card: PathBuf) -> Self {
        Self::with(folder, card, keyring(false))
    }

    fn with(folder: PathBuf, card: PathBuf, key: Result<Option<[u8; 32]>, String>) -> Self {
        let mut vault = Self {
            folder,
            card,
            key: None,
            account: None,
            broken: None,
        };
        vault.key = key.as_ref().ok().copied().flatten();
        let path = vault.path();
        if path.exists() {
            let read = key.and_then(|key| {
                let key = key.ok_or("sa clé n’est plus dans le trousseau d’Ubuntu")?;
                let bytes = fs::read(&path).map_err(|e| e.to_string())?;
                let plain = codes::decrypt(&key, &bytes, AAD).ok_or("sa clé ne correspond pas")?;
                serde_json::from_slice::<Value>(&plain).map_err(|e| e.to_string())
            });
            match read {
                Ok(account) => vault.account = Some(account),
                Err(why) => {
                    vault.broken = Some(format!("Le compte gardé ici ne s’ouvre plus : {why}"));
                }
            }
        }
        vault
    }

    fn path(&self) -> PathBuf {
        self.folder.join("compte.bin")
    }

    fn here(&self) -> Result<Value, String> {
        self.account
            .clone()
            .ok_or("Il n’y a pas de compte ici.".into())
    }

    /// Enregistre, puis seulement change ce qui est en mémoire.
    fn save(&mut self, next: Value) -> Result<(), String> {
        let key = match self.key {
            Some(key) => key,
            None => keyring(true)?.ok_or("Le trousseau d’Ubuntu n’a pas donné de clé.")?,
        };
        kept::write(
            &self.path(),
            &codes::encrypt(&key, next.to_string().as_bytes(), AAD),
        )?;
        self.key = Some(key);
        self.account = Some(next);
        self.show()
    }

    /// La carte pour Prisme et Hope.
    fn show(&self) -> Result<(), String> {
        match &self.account {
            Some(a) => kept::write(
                &self.card,
                json!({"format": 1, "name": a["name"], "apps": a["apps"]})
                    .to_string()
                    .as_bytes(),
            ),
            None if self.card.exists() => fs::remove_file(&self.card).map_err(|e| e.to_string()),
            None => Ok(()),
        }
    }

    /// Crée le compte, avec le code que tu as choisi. Rend les codes de secours.
    pub fn create(&mut self, name: &str, code: &str) -> Result<Vec<String>, String> {
        if self.account.is_some() || self.broken.is_some() {
            return Err("Il y a déjà un compte ici.".into());
        }
        let name: String = name.trim().chars().filter(|c| !c.is_control()).collect();
        if name.is_empty() || name.chars().count() > 40 {
            return Err("Ton nom : entre 1 et 40 lettres.".into());
        }
        let mut a = json!({
            "id": codes::base32(&codes::random::<15>()),
            "name": name,
            // Servira à chiffrer ce que tes appareils s'échangeront. Elle ne sort que dans la copie de secours.
            "key": B64.encode(codes::random::<32>()),
            "apps": [],
        });
        lock_with(&mut a, code)?;
        let list = recovery(&mut a);
        self.save(a)?;
        self.note(&format!("Compte « {name} » créé"));
        Ok(list)
    }

    pub fn change(&mut self, code: &str) -> Result<(), String> {
        let mut a = self.here()?;
        lock_with(&mut a, code)?;
        a["backup"] = json!(0);
        self.save(a)?;
        self.note("Nouveau code Shield ; refais une copie de secours");
        Ok(())
    }

    pub fn wait(&self) -> u64 {
        let until = self
            .account
            .as_ref()
            .and_then(|a| a["until"].as_u64())
            .unwrap_or(0);
        until.saturating_sub(kept::now())
    }

    /// La deuxième sécurité : ton code, ou un code de secours (qui ne sert qu'une fois).
    pub fn second(&mut self, typed: &str) -> Result<(), String> {
        let mut a = self.here()?;
        let wait = self.wait();
        if wait > 0 {
            return Err(format!("Trop d’erreurs. Réessaie dans {wait} secondes."));
        }
        let mut ok = false;
        if let Some(pin) = a["pin"].as_str() {
            ok = codes::same(&codes::pin(typed.trim(), &bytes(&a["salt"])), pin);
        } else {
            // Un compte plus ancien attend encore le code d'une application d'authentification.
            let last = a["last"].as_u64().unwrap_or(0);
            if let Some(step) = codes::matching(&bytes(&a["totp"]), typed, kept::now(), last) {
                a["last"] = json!(step);
                ok = true;
            }
        }
        if !ok {
            let print = codes::print(a["id"].as_str().unwrap_or(""), typed);
            if let Some(list) = a["recovery"].as_array_mut() {
                if let Some(at) = list.iter().position(|p| *p == print) {
                    list.remove(at);
                    ok = true;
                    self.note(&format!(
                        "Code de secours utilisé, il en reste {}",
                        list.len()
                    ));
                }
            }
        }
        let fails = if ok {
            0
        } else {
            a["fails"].as_u64().unwrap_or(0) + 1
        };
        a["fails"] = json!(fails);
        // À partir de 5 erreurs : 30 s, 1 min, 2 min… jusqu'à une heure.
        if fails >= 5 {
            a["until"] = json!(kept::now() + (30 << (fails - 5).min(7)).min(3600));
        }
        self.save(a)?;
        if ok {
            return Ok(());
        }
        self.note("Code refusé");
        Err("Ce code n’est pas le bon, ou il a déjà servi.".into())
    }

    pub fn new_recovery(&mut self) -> Result<Vec<String>, String> {
        let mut a = self.here()?;
        let list = recovery(&mut a);
        self.save(a)?;
        self.note("Nouveaux codes de secours ; les anciens ne marchent plus");
        Ok(list)
    }

    pub fn allow(&mut self, app: &str, name: &str, yes: bool) -> Result<(), String> {
        let mut a = self.here()?;
        let list = a["apps"].as_array_mut().ok_or("Ce compte est abîmé.")?;
        list.retain(|x| x != app);
        if yes {
            list.push(json!(app));
        }
        self.save(a)?;
        let what = if yes {
            "Connexion acceptée"
        } else {
            "Connexion retirée"
        };
        self.note(&format!("{what} : {name}"));
        Ok(())
    }

    /// Ce qui va dans la copie de secours. Les accords donnés aux applications restent ici.
    pub fn plain(&self) -> Result<Vec<u8>, String> {
        let mut a = self.here()?;
        a["apps"] = json!([]);
        for gone in ["fails", "until", "backup"] {
            a.as_object_mut()
                .ok_or("Ce compte est abîmé.")?
                .remove(gone);
        }
        Ok(a.to_string().into_bytes())
    }

    pub fn copied(&mut self) -> Result<(), String> {
        let mut a = self.here()?;
        a["backup"] = json!(kept::now());
        self.save(a)?;
        self.note("Copie de secours enregistrée");
        Ok(())
    }

    pub fn restore(&mut self, plain: &[u8]) -> Result<(), String> {
        if self.account.is_some() {
            return Err("Il y a déjà un compte ici.".into());
        }
        let mut a: Value =
            serde_json::from_slice(plain).map_err(|_| "Cette copie de secours est abîmée.")?;
        if a["app"] == "hope" {
            return Err("C’est la copie de Hope : ouvre-la dans Hope, pas ici.".into());
        }
        let locked = match a["format"].as_u64() {
            Some(1) => bytes(&a["totp"]).len() >= 16,
            Some(2) => {
                a["pin"].as_str().is_some_and(|s| !s.is_empty()) && bytes(&a["salt"]).len() == 16
            }
            _ => false,
        };
        let whole = locked
            && a["id"].as_str().is_some_and(|s| !s.is_empty())
            && a["name"].is_string()
            && a["recovery"].is_array();
        if !whole {
            return Err("Cette copie de secours n’est pas complète.".into());
        }
        // Un compte qui ne s'ouvre plus est mis de côté, jamais effacé.
        if self.path().exists() {
            kept::put_aside(&self.path())?;
        }
        a["backup"] = json!(kept::now());
        a["apps"] = json!([]);
        let name = a["name"].as_str().unwrap_or("").to_owned();
        self.save(a)?;
        self.broken = None;
        self.note(&format!(
            "Compte « {name} » retrouvé depuis la copie de secours"
        ));
        Ok(())
    }

    pub fn backed_up(&self) -> bool {
        self.account
            .as_ref()
            .is_some_and(|a| a["backup"].as_u64().unwrap_or(0) > 0)
    }

    pub fn forget(&mut self) -> Result<(), String> {
        if !self.backed_up() {
            return Err("Fais d’abord une copie de secours : sans elle, ton compte serait perdu pour toujours.".into());
        }
        fs::remove_file(self.path())
            .map_err(|e| format!("Le compte n’a pas pu être retiré ({e})."))?;
        self.account = None;
        self.show()?;
        self.note("Compte retiré de cet ordinateur");
        Ok(())
    }

    pub fn note(&self, what: &str) {
        let mut all = self.notes();
        all.push(json!({"at": kept::now(), "what": what}));
        let from = all.len().saturating_sub(JOURNAL_MAX);
        // Un journal qui ne s'écrit pas n'empêche pas l'action, mais se voit dans le terminal.
        if let Err(e) = kept::write(
            &self.folder.join("journal.json"),
            json!(all[from..]).to_string().as_bytes(),
        ) {
            eprintln!("journal : {e}");
        }
    }

    pub fn notes(&self) -> Vec<Value> {
        fs::read(self.folder.join("journal.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    /// Ce que l'écran a le droit de savoir : aucun secret.
    pub fn view(&self) -> Value {
        json!({
            "account": self.account.as_ref().map(|a| json!({
                "name": a["name"],
                "recovery": a["recovery"].as_array().map_or(0, Vec::len),
                "apps": a["apps"],
                "pin": a["pin"].is_string(),
                "backup": a["backup"].as_u64().unwrap_or(0),
            })),
            "broken": self.broken,
            "journal": self.notes(),
        })
    }
}

fn bytes(v: &Value) -> Vec<u8> {
    B64.decode(v.as_str().unwrap_or("")).unwrap_or_default()
}

/// On ne garde que l'empreinte de ton code. Le format 2 dit aux versions plus anciennes qu'elles ne savent pas le lire.
fn lock_with(a: &mut Value, code: &str) -> Result<(), String> {
    if let Some(why) = codes::weak(code) {
        return Err(why.into());
    }
    let salt = codes::random::<16>();
    let o = a.as_object_mut().ok_or("Ce compte est abîmé.")?;
    o.remove("totp");
    o.remove("last");
    o.insert("format".into(), json!(2));
    o.insert("salt".into(), json!(B64.encode(salt)));
    o.insert("pin".into(), json!(codes::pin(code, &salt)));
    Ok(())
}

fn recovery(a: &mut Value) -> Vec<String> {
    let list: Vec<String> = (0..8).map(|_| codes::recovery()).collect();
    let id = a["id"].as_str().unwrap_or("").to_owned();
    a["recovery"] = list.iter().map(|c| json!(codes::print(&id, c))).collect();
    list
}

/// Le nom du compte, si Shield l'a relié à cette application (Prisme le voit toujours).
pub fn connected(card: &Path, app: &str) -> Option<String> {
    let v: Value = serde_json::from_slice(&fs::read(card).ok()?).ok()?;
    let allowed = app == "prisme" || v["apps"].as_array()?.iter().any(|a| a == app);
    allowed
        .then(|| v["name"].as_str().map(Into::into))
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("shield-essai-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn open(folder: &Path, key: [u8; 32]) -> Vault {
        Vault::with(folder.into(), folder.join("carte.json"), Ok(Some(key)))
    }

    const CODE: &str = "271828";

    fn made(folder: &Path, key: [u8; 32]) -> (Vault, Vec<String>) {
        let mut v = open(folder, key);
        assert!(v.create("Léa", "123456").is_err());
        let list = v.create(" Léa ", CODE).unwrap();
        (v, list)
    }

    #[test]
    fn an_account_lives_closes_and_comes_back() {
        let (folder, key) = (place("vie"), codes::random());
        let (mut v, list) = made(&folder, key);
        v.allow("prisme-hope", "Hope", true).unwrap();
        let card = folder.join("carte.json");
        assert_eq!(connected(&card, "prisme-hope").as_deref(), Some("Léa"));
        assert_eq!(connected(&card, "forge"), None);
        // Ni le fichier, ni la carte, ni l'écran ne montrent le secret.
        let secret = v.account.as_ref().unwrap()["pin"]
            .as_str()
            .unwrap()
            .to_owned();
        let raw = fs::read(folder.join("compte.bin")).unwrap();
        for seen in [
            raw,
            fs::read(&card).unwrap(),
            v.view().to_string().into_bytes(),
        ] {
            assert!(!String::from_utf8_lossy(&seen).contains(&secret));
        }
        assert!(v.forget().is_err());
        v.second(CODE).unwrap();
        assert!(v.second("271829").is_err());
        // Un code de secours ne sert qu'une fois.
        v.second(&list[0].to_lowercase()).unwrap();
        assert!(v.second(&list[0]).is_err());

        let plain = v.plain().unwrap();
        v.copied().unwrap();
        v.forget().unwrap();
        assert!(!card.exists());
        let mut again = open(&folder, key);
        assert!(again.account.is_none());
        again.restore(&plain).unwrap();
        assert_eq!(again.view()["account"]["name"], "Léa");
        assert_eq!(again.view()["account"]["recovery"], 7);
        again.second(CODE).unwrap();
        // Un nouveau code remplace l'ancien, et demande une nouvelle copie.
        again.change("141421").unwrap();
        assert!(again.second(CODE).is_err());
        again.second("141421").unwrap();
        assert!(!again.backed_up());
    }

    /// Un compte créé avec une application d'authentification (format 1) marche toujours, et peut s'en passer.
    #[test]
    fn an_older_account_still_opens_then_takes_its_own_code() {
        let secret = codes::random::<20>();
        let old = json!({"format": 1, "id": "ABC", "name": "Léa", "totp": B64.encode(secret), "key": "", "last": 0, "recovery": []});
        let mut v = open(&place("ancien"), codes::random());
        v.restore(old.to_string().as_bytes()).unwrap();
        assert_eq!(v.view()["account"]["pin"], false);
        assert!(v.second(CODE).is_err());
        let now = codes::code(&secret, kept::now() / 30);
        v.second(&now).unwrap();
        assert!(v.second(&now).is_err());
        v.change(CODE).unwrap();
        v.second(CODE).unwrap();
        assert!(!String::from_utf8(v.plain().unwrap())
            .unwrap()
            .contains("totp"));
    }

    #[test]
    fn a_wrong_key_never_overwrites() {
        let folder = place("cle");
        let (v, _) = made(&folder, codes::random());
        let plain = v.plain().unwrap();
        let mut other = open(&folder, codes::random());
        assert!(other.broken.is_some());
        assert!(other.create("Moi", CODE).is_err());
        other.restore(&plain).unwrap();
        let aside = fs::read_dir(&folder).unwrap().filter(|f| {
            f.as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("compte-abime-")
        });
        assert_eq!(aside.count(), 1);
        assert!(other.restore(br#"{"app":"hope"}"#).is_err());
    }

    #[test]
    fn guessing_slows_down() {
        let folder = place("devine");
        let (mut v, _) = made(&folder, codes::random());
        for _ in 0..5 {
            assert!(v.second("AAAAA-AAAAA").is_err());
        }
        assert!(v.wait() > 20);
        assert!(v.second(CODE).unwrap_err().contains("Réessaie"));
    }
}
