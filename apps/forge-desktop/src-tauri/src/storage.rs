//! Stockage de Forge sur l'ordinateur : une base SQLite locale.
//!
//! - `kv` : les données de l'interface (projets, modules, historiques Evolution…),
//!   lisibles et modifiables par l'interface via les commandes `storage_*`.
//! - `audit` et `rules` : réservées à Forge Control. Aucune commande ne permet à
//!   l'interface de les écrire directement.

use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;

pub struct Store {
    conn: Mutex<Connection>,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY NOT NULL,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  kind TEXT,
  target TEXT,
  note TEXT,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rules (kind TEXT PRIMARY KEY NOT NULL, decision TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_cloud (id TEXT PRIMARY KEY NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS switches (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
";

/// Taille maximale d'une valeur : protège la base contre un remplissage abusif.
pub const MAX_VALUE_BYTES: usize = 16 * 1024 * 1024;

impl Store {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("dossier de données : {e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("base locale : {e}"))?;
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;
        Self::init(conn)
    }

    pub fn memory() -> Result<Self, String> {
        Self::init(Connection::open_in_memory().map_err(|e| e.to_string())?)
    }

    fn init(conn: Connection) -> Result<Self, String> {
        conn.execute_batch(SCHEMA)
            .map_err(|e| format!("base locale : {e}"))?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Accès direct à la connexion, pour Forge Control.
    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| "base locale indisponible".to_string())?;
        f(&conn).map_err(|e| e.to_string())
    }

    pub fn get(&self, key: &str) -> Result<Option<String>, String> {
        self.with(|c| {
            c.query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
                .optional()
        })
    }

    pub fn set(&self, key: &str, value: &str) -> Result<(), String> {
        if key.is_empty() {
            return Err("clé vide".into());
        }
        if value.len() > MAX_VALUE_BYTES {
            return Err("valeur trop volumineuse".into());
        }
        self.with(|c| {
            c.execute(
                "INSERT INTO kv (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map(|_| ())
        })
    }

    pub fn delete(&self, key: &str) -> Result<(), String> {
        self.with(|c| {
            c.execute("DELETE FROM kv WHERE key = ?1", [key])
                .map(|_| ())
        })
    }

    /// Clés commençant par `prefix`, triées.
    pub fn keys(&self, prefix: &str) -> Result<Vec<String>, String> {
        let len = prefix.chars().count() as i64;
        self.with(|c| {
            let mut stmt =
                c.prepare("SELECT key FROM kv WHERE substr(key, 1, ?1) = ?2 ORDER BY key")?;
            let rows = stmt.query_map(params![len, prefix], |r| r.get::<_, String>(0))?;
            rows.collect()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_ecrit_supprime_et_liste_par_prefixe() {
        let s = Store::memory().unwrap();
        assert_eq!(s.get("a").unwrap(), None);
        s.set("eco:forge:a", "1").unwrap();
        s.set("eco:forge:b", "2").unwrap();
        s.set("eco:hope:a", "3").unwrap();
        s.set("eco:forge:a", "4").unwrap();
        assert_eq!(s.get("eco:forge:a").unwrap().as_deref(), Some("4"));
        assert_eq!(
            s.keys("eco:forge:").unwrap(),
            vec!["eco:forge:a", "eco:forge:b"]
        );
        assert_eq!(s.keys("").unwrap().len(), 3);
        s.delete("eco:forge:a").unwrap();
        assert_eq!(s.keys("eco:forge:").unwrap(), vec!["eco:forge:b"]);
    }

    #[test]
    fn les_prefixes_speciaux_ne_sont_pas_des_motifs() {
        let s = Store::memory().unwrap();
        s.set("a%b", "1").unwrap();
        s.set("axb", "2").unwrap();
        s.set("é:1", "3").unwrap();
        assert_eq!(s.keys("a%").unwrap(), vec!["a%b"]);
        assert_eq!(s.keys("é:").unwrap(), vec!["é:1"]);
    }

    #[test]
    fn persiste_sur_disque() {
        let dir = std::env::temp_dir().join(format!("forge-store-{}", std::process::id()));
        let path = dir.join("forge.sqlite");
        {
            let s = Store::open(&path).unwrap();
            s.set("k", "v").unwrap();
        }
        let s = Store::open(&path).unwrap();
        assert_eq!(s.get("k").unwrap().as_deref(), Some("v"));
        drop(s);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn refuse_cle_vide_et_valeur_geante() {
        let s = Store::memory().unwrap();
        assert!(s.set("", "x").is_err());
        assert!(s.set("k", &"x".repeat(MAX_VALUE_BYTES + 1)).is_err());
    }
}
