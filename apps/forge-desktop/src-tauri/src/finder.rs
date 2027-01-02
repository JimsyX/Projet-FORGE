//! Retrouver un mot dans tous les projets, sans jamais les charger ensemble en mémoire.
//!
//! Un index SQLite FTS5 sans le texte (`content=''`, `detail=none`) : il sait seulement quels morceaux de
//! 40 lignes contiennent quels mots. Le texte reste là où il est, et l'interface ne relit que les fichiers
//! trouvés. Ce fichier est à part : l'effacer ne perd rien, il se refait tout seul.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

const CHUNK: usize = 40;
/// Un numéro de morceau est `fichier * PER_FILE + rang` : pas besoin d'une table de plus.
const PER_FILE: i64 = 100_000;
const MAX_FILE: usize = 400_000;
const MAX_WORDS: usize = 8;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS source (name TEXT PRIMARY KEY NOT NULL, version TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS file (id INTEGER PRIMARY KEY, source TEXT NOT NULL, path TEXT NOT NULL, chunks INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS file_source ON file (source);
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(
  text, content='', contentless_delete=1, detail=none, tokenize='unicode61 remove_diacritics 2');
";

#[derive(Deserialize)]
pub struct File {
    pub path: String,
    pub text: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Hit {
    pub source: String,
    pub path: String,
    /// Première ligne du morceau (à partir de 1).
    pub line: usize,
}

pub struct Finder {
    conn: Mutex<Connection>,
}

impl Finder {
    /// Un index abîmé est refait : il ne contient rien d'unique.
    pub fn open(path: &Path) -> Result<Self, String> {
        Self::at(path).or_else(|_| {
            for end in ["", "-wal", "-shm"] {
                let _ = std::fs::remove_file(format!("{}{end}", path.display()));
            }
            Self::at(path)
        })
    }

    fn at(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;
        Self::init(conn)
    }

    fn init(conn: Connection) -> Result<Self, String> {
        conn.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Result<T, String> {
        let mut conn = self.conn.lock().map_err(|_| "index indisponible")?;
        f(&mut conn).map_err(|e| format!("index : {e}"))
    }

    /// Ce qui est déjà indexé, et dans quelle version.
    pub fn versions(&self) -> Result<HashMap<String, String>, String> {
        self.with(|c| {
            let mut q = c.prepare("SELECT name, version FROM source")?;
            let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect()
        })
    }

    /// Remplace un projet entier, d'un seul coup : une coupure laisse l'ancien index, jamais un demi.
    pub fn put(&self, source: &str, version: &str, files: &[File]) -> Result<(), String> {
        self.with(|c| {
            let tx = c.transaction()?;
            forget(&tx, source)?;
            {
                let mut file =
                    tx.prepare("INSERT INTO file (source, path, chunks) VALUES (?1, ?2, ?3)")?;
                let mut word = tx.prepare("INSERT INTO words (rowid, text) VALUES (?1, ?2)")?;
                for f in files.iter().filter(|f| f.text.len() <= MAX_FILE) {
                    let lines: Vec<&str> = f.text.lines().collect();
                    let count = lines.chunks(CHUNK).len().min(PER_FILE as usize - 1);
                    file.execute(params![source, f.path, count as i64])?;
                    let id = tx.last_insert_rowid() * PER_FILE;
                    for (i, part) in lines.chunks(CHUNK).take(count).enumerate() {
                        // Le chemin aussi se cherche, avec le premier morceau.
                        let text = part.join("\n");
                        let text = if i == 0 {
                            format!("{}\n{text}", f.path)
                        } else {
                            text
                        };
                        word.execute(params![id + i as i64, text])?;
                    }
                }
            }
            tx.execute(
                "INSERT INTO source (name, version) VALUES (?1, ?2)",
                [source, version],
            )?;
            tx.commit()
        })
    }

    pub fn drop_source(&self, source: &str) -> Result<(), String> {
        self.with(|c| {
            let tx = c.transaction()?;
            forget(&tx, source)?;
            tx.commit()
        })
    }

    /// Les morceaux qui contiennent tous ces mots (ou un mot qui commence pareil), les meilleurs d'abord.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<Hit>, String> {
        // Lettres et chiffres seulement : ce qui est tapé ne peut pas devenir un ordre pour FTS5.
        let words: Vec<String> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .take(MAX_WORDS)
            .map(|w| format!("\"{w}\"*"))
            .collect();
        if words.is_empty() {
            return Ok(vec![]);
        }
        self.with(|c| {
            let mut q = c.prepare(
                "SELECT file.source, file.path, words.rowid % ?3 FROM words JOIN file ON file.id = words.rowid / ?3
                 WHERE words MATCH ?1 ORDER BY words.rank, words.rowid LIMIT ?2",
            )?;
            let rows = q.query_map(params![words.join(" "), limit.min(100) as i64, PER_FILE], |r| {
                Ok(Hit {
                    source: r.get(0)?,
                    path: r.get(1)?,
                    line: r.get::<_, i64>(2)? as usize * CHUNK + 1,
                })
            })?;
            rows.collect()
        })
    }
}

fn forget(c: &Connection, source: &str) -> rusqlite::Result<()> {
    let files: Vec<(i64, i64)> = c
        .prepare("SELECT id, chunks FROM file WHERE source = ?1")?
        .query_map([source], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut word = c.prepare("DELETE FROM words WHERE rowid = ?1")?;
    for (id, chunks) in files {
        for i in 0..chunks {
            word.execute([id * PER_FILE + i])?;
        }
    }
    c.execute("DELETE FROM file WHERE source = ?1", [source])?;
    c.execute("DELETE FROM source WHERE name = ?1", [source])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finder() -> Finder {
        Finder::init(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn file(path: &str, text: &str) -> File {
        File {
            path: path.into(),
            text: text.into(),
        }
    }

    fn hit(source: &str, path: &str, line: usize) -> Hit {
        Hit {
            source: source.into(),
            path: path.into(),
            line,
        }
    }

    #[test]
    fn trouve_le_bon_morceau_sans_accents_ni_pluriel() {
        let f = finder();
        let long = format!("{}Les hérissons dorment\n", "rien\n".repeat(85));
        f.put(
            "a",
            "1",
            &[file("docs/long.md", &long), file("x.ts", "const z = 1")],
        )
        .unwrap();
        for q in ["hérisson", "HERISSON dort", "herissons"] {
            let want = if q.ends_with("dort") {
                vec![]
            } else {
                vec![hit("a", "docs/long.md", 81)]
            };
            assert_eq!(f.search(q, 10).unwrap(), want, "{q}");
        }
        assert_eq!(
            f.search("long md", 10).unwrap(),
            vec![hit("a", "docs/long.md", 1)]
        );
    }

    #[test]
    fn remplacer_un_projet_oublie_l_ancien_et_laisse_les_autres() {
        let f = finder();
        f.put("a", "1", &[file("un.md", "pomme")]).unwrap();
        f.put("b", "1", &[file("deux.md", "pomme")]).unwrap();
        f.put("a", "2", &[file("trois.md", "poire")]).unwrap();
        assert_eq!(f.search("pomme", 10).unwrap(), vec![hit("b", "deux.md", 1)]);
        assert_eq!(
            f.search("poire", 10).unwrap(),
            vec![hit("a", "trois.md", 1)]
        );
        assert_eq!(f.versions().unwrap()["a"], "2");
        f.drop_source("b").unwrap();
        assert_eq!(f.search("pomme", 10).unwrap(), vec![]);
        assert_eq!(f.versions().unwrap().len(), 1);
    }

    #[test]
    fn ce_qui_est_tape_n_est_jamais_un_ordre() {
        let f = finder();
        f.put("a", "1", &[file("un.md", "pomme OR poire")]).unwrap();
        for q in [
            "\"",
            "* OR",
            "text:pomme NEAR(",
            "'; DROP TABLE file; --",
            "",
            "   ",
        ] {
            f.search(q, 10).unwrap();
        }
        assert_eq!(f.search("pomme-poire", 10).unwrap().len(), 1);
    }

    #[test]
    fn un_index_abime_est_refait() {
        let dir = std::env::temp_dir().join(format!("forge-finder-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("recherche.sqlite");
        std::fs::write(&path, "pas une base".repeat(500)).unwrap();
        let f = Finder::open(&path).unwrap();
        f.put("a", "1", &[file("un.md", "pomme")]).unwrap();
        assert_eq!(f.search("pomme", 10).unwrap().len(), 1);
        drop(f);
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Mesure sur de vrais dossiers : `FINDER_DIRS=/a:/b cargo test --lib mesure -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn mesure() {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<File>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let (p, name) = (e.path(), e.file_name().into_string().unwrap_or_default());
                if p.is_dir()
                    && !["node_modules", "target", "dist", "build", ".git"].contains(&name.as_str())
                {
                    walk(&p, root, out);
                } else if let Ok(text) = std::fs::read_to_string(&p) {
                    out.push(File {
                        path: p.strip_prefix(root).unwrap().display().to_string(),
                        text,
                    });
                }
            }
        }
        let path = std::env::temp_dir().join("mesure-recherche.sqlite");
        let _ = std::fs::remove_file(&path);
        let f = Finder::open(&path).unwrap();
        let mut bytes = 0;
        let start = std::time::Instant::now();
        for dir in std::env::var("FINDER_DIRS").unwrap().split(':') {
            let mut files = vec![];
            walk(Path::new(dir), Path::new(dir), &mut files);
            bytes += files.iter().map(|f| f.text.len()).sum::<usize>();
            f.put(dir, "1", &files).unwrap();
        }
        let built = start.elapsed();
        f.with(|c| c.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())))
            .unwrap();
        println!(
            "texte {} Ko, index {} Ko, fait en {built:?}",
            bytes / 1000,
            std::fs::metadata(&path).unwrap().len() / 1000
        );
        for q in ["ombre soleil", "signature", "conductor", "manette pause"] {
            let t = std::time::Instant::now();
            let n = f.search(q, 20).unwrap().len();
            println!("« {q} » : {n} en {:?}", t.elapsed());
        }
        let _ = std::fs::remove_file(path);
    }
}
