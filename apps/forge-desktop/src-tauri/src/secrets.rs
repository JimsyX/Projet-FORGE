//! Coffre-fort : les clés API sont rangées dans le trousseau du système
//! (Trousseau macOS, Gestionnaire d'identification Windows, Secret Service sous Linux).
//!
//! - Une valeur n'est **jamais** renvoyée à l'interface : seules les fonctions Rust
//!   (par exemple, plus tard, l'appel à une IA distante) peuvent la lire.
//! - Chaque marque a ses propres secrets : Forge refuse une référence de Hope ou de Boreal.
//! - Si le trousseau du système est indisponible, rien n'est enregistré ailleurs (pas de repli en clair).
//! - Android : le coffre est le Keystore du téléphone (`AndroidVault`, greffon Kotlin `VaultPlugin`).
//! - iOS : pas encore de coffre (Keychain) ; enregistrer une clé est refusé.

use regex::Regex;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// Même format que le Blueprint : `secret://marque/projet/nom`.
pub fn parse_ref(reference: &str, brand: &str) -> Result<(), String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^secret://(forge|hope|boreal)/[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9._-]*$")
            .expect("motif")
    });
    let caps = re
        .captures(reference)
        .ok_or("référence attendue : secret://marque/projet/nom")?;
    if &caps[1] != brand {
        return Err(format!(
            "ce secret appartient à « {} » : {brand} n'y a pas accès",
            &caps[1]
        ));
    }
    Ok(())
}

pub trait Vault: Send + Sync {
    fn set(&self, reference: &str, value: &str) -> Result<(), String>;
    fn exists(&self, reference: &str) -> Result<bool, String>;
    fn delete(&self, reference: &str) -> Result<(), String>;
    /// Lecture réservée au backend. Aucune commande ne l'expose.
    #[allow(dead_code)]
    fn read(&self, reference: &str) -> Result<Option<String>, String>;
}

/// Trousseau du système.
#[cfg(desktop)]
pub struct SystemVault {
    service: String,
}

#[cfg(desktop)]
impl SystemVault {
    pub fn new(brand: &str) -> Self {
        Self {
            service: format!("eco.{brand}"),
        }
    }
    fn entry(&self, reference: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(&self.service, reference).map_err(unavailable)
    }
}

#[cfg(desktop)]
fn unavailable(e: keyring::Error) -> String {
    format!("coffre-fort du système indisponible ({e}) : rien n'a été enregistré")
}

#[cfg(desktop)]
impl Vault for SystemVault {
    fn set(&self, reference: &str, value: &str) -> Result<(), String> {
        self.entry(reference)?
            .set_password(value)
            .map_err(unavailable)
    }
    fn exists(&self, reference: &str) -> Result<bool, String> {
        Ok(self.read(reference)?.is_some())
    }
    fn delete(&self, reference: &str) -> Result<(), String> {
        match self.entry(reference)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(unavailable(e)),
        }
    }
    fn read(&self, reference: &str) -> Result<Option<String>, String> {
        match self.entry(reference)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(unavailable(e)),
        }
    }
}

/// Android : coffre du téléphone. La clé AES-256-GCM naît dans le Keystore et n'en sort jamais ;
/// chaque secret est un fichier chiffré du dossier « sans sauvegarde » de Forge
/// (`gen/android/app/src/main/java/app/ecosysteme/forge/VaultPlugin.kt`).
///
/// Le greffon Kotlin n'est joignable que d'ici : la page web n'a aucune capacité « forge-coffre ».
/// Chaque appel attend la réponse du téléphone : ne jamais l'appeler depuis le fil de l'interface
/// (les commandes qui touchent au coffre sont `async` et passent par `blocking`).
#[cfg(target_os = "android")]
#[derive(Clone)]
pub struct AndroidVault(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
impl AndroidVault {
    pub fn new(handle: tauri::plugin::PluginHandle<tauri::Wry>) -> Self {
        Self(handle)
    }
    fn call<T: serde::de::DeserializeOwned>(
        &self,
        command: &str,
        payload: serde_json::Value,
    ) -> Result<T, String> {
        self.0
            .run_mobile_plugin(command, payload)
            .map_err(|e| format!("coffre-fort du téléphone indisponible ({e})"))
    }
}

#[cfg(target_os = "android")]
impl Vault for AndroidVault {
    fn set(&self, reference: &str, value: &str) -> Result<(), String> {
        self.call::<serde_json::Value>(
            "set",
            serde_json::json!({ "reference": reference, "value": value }),
        )
        .map(drop)
        .map_err(|e| format!("{e} : rien n'a été enregistré"))
    }
    fn exists(&self, reference: &str) -> Result<bool, String> {
        #[derive(serde::Deserialize)]
        struct Exists {
            exists: bool,
        }
        let r: Exists = self.call("exists", serde_json::json!({ "reference": reference }))?;
        Ok(r.exists)
    }
    fn delete(&self, reference: &str) -> Result<(), String> {
        self.call::<serde_json::Value>("delete", serde_json::json!({ "reference": reference }))
            .map(drop)
    }
    fn read(&self, reference: &str) -> Result<Option<String>, String> {
        #[derive(serde::Deserialize)]
        struct Read {
            #[serde(default)]
            value: Option<String>,
        }
        let r: Read = self.call("read", serde_json::json!({ "reference": reference }))?;
        Ok(r.value)
    }
}

/// iOS : le coffre du système (Keychain) n'est pas encore relié.
/// Rien n'est enregistré, et l'interface l'explique : pas de repli en clair, jamais.
#[cfg(all(mobile, not(target_os = "android")))]
pub struct SystemVault;

#[cfg(all(mobile, not(target_os = "android")))]
impl SystemVault {
    pub fn new(_brand: &str) -> Self {
        Self
    }
}

#[cfg(all(mobile, not(target_os = "android")))]
const MOBILE_VAULT: &str =
    "coffre-fort pas encore disponible sur iPhone : rien n'a été enregistré (utilise l'ordinateur pour les clés)";

#[cfg(all(mobile, not(target_os = "android")))]
impl Vault for SystemVault {
    fn set(&self, _reference: &str, _value: &str) -> Result<(), String> {
        Err(MOBILE_VAULT.into())
    }
    fn exists(&self, _reference: &str) -> Result<bool, String> {
        Ok(false)
    }
    fn delete(&self, _reference: &str) -> Result<(), String> {
        Ok(())
    }
    fn read(&self, _reference: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
}

/// Coffre en mémoire, pour les tests.
#[derive(Default)]
pub struct MemoryVault(Mutex<HashMap<String, String>>);

impl Vault for MemoryVault {
    fn set(&self, reference: &str, value: &str) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "coffre indisponible")?
            .insert(reference.into(), value.into());
        Ok(())
    }
    fn exists(&self, reference: &str) -> Result<bool, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "coffre indisponible")?
            .contains_key(reference))
    }
    fn delete(&self, reference: &str) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "coffre indisponible")?
            .remove(reference);
        Ok(())
    }
    fn read(&self, reference: &str) -> Result<Option<String>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "coffre indisponible")?
            .get(reference)
            .cloned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn references_et_isolation_des_marques() {
        assert!(parse_ref("secret://forge/luciole/openai", "forge").is_ok());
        assert!(parse_ref("secret://hope/app/gemini", "forge")
            .unwrap_err()
            .contains("hope"));
        assert!(parse_ref("secret://forge/../x", "forge").is_err());
        assert!(parse_ref("AIza123", "forge").is_err());
        assert!(parse_ref("secret://forge/Luciole/x", "forge").is_err());
    }
}
