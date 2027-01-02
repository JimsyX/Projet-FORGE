//! Hope : le calendrier, les tâches et l'épicerie, dans trois fichiers de cet ordinateur. Les mêmes formes que
//! sur Android : une copie de secours passe de l'un à l'autre.

use crate::kept;
use serde_json::{json, Map, Value};
use std::{path::PathBuf, sync::Mutex};

const PAGES: [(&str, &str); 3] = [
    ("calendrier", "events"),
    ("taches", "items"),
    ("epicerie", "items"),
];

pub struct Hope {
    folder: PathBuf,
    /// Un seul changement à la fois, et jamais pendant une copie.
    lock: Mutex<()>,
}

fn text(v: &Value, name: &str) -> bool {
    v[name].is_string()
}

/// La forme attendue, et rien de trop grand : ce qui n'y ressemble pas n'est ni gardé, ni ouvert.
fn good(page: &str, v: &Value) -> bool {
    let Some((_, list)) = PAGES.iter().find(|(name, _)| *name == page) else {
        return false;
    };
    let entry = |e: &Value| {
        text(e, "id")
            && if page == "calendrier" {
                let time = &e["time"];
                e["date"].as_str().is_some_and(date)
                    && text(e, "title")
                    && (time.is_null() || time.as_str().is_some_and(hour))
            } else {
                text(e, "text")
            }
    };
    v["format"] == 1
        && v[list]
            .as_array()
            .is_some_and(|all| all.len() <= 20_000 && all.iter().all(entry))
}

fn digits(s: &str, shape: &str) -> bool {
    s.len() == shape.len()
        && s.bytes().zip(shape.bytes()).all(|(c, wanted)| {
            if wanted == b'0' {
                c.is_ascii_digit()
            } else {
                c == wanted
            }
        })
}

fn date(s: &str) -> bool {
    if !digits(s, "0000-00-00") {
        return false;
    }
    let n = |r: std::ops::Range<usize>| s[r].parse::<u32>().unwrap_or(0);
    let (year, month, day) = (n(0..4), n(5..7), n(8..10));
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let last = match month {
        2 => 28 + u32::from(leap),
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => 0,
    };
    (1..=last).contains(&day)
}

fn hour(s: &str) -> bool {
    digits(s, "00:00") && s[..2] < *"24" && s[3..] < *"60"
}

/// Ce que la copie contient de plus. Ce qui est déjà ici ne change pas, et rien n'est retiré.
fn merge(page: &str, here: &Value, copy: &Value) -> (Value, usize) {
    let list = PAGES
        .iter()
        .find(|(name, _)| *name == page)
        .map_or("items", |p| p.1);
    let mut all = here[list].as_array().cloned().unwrap_or_default();
    let mut added = 0;
    for e in copy[list].as_array().into_iter().flatten() {
        let same_id = all.iter().any(|h| h["id"] == e["id"]);
        if page != "calendrier" {
            if !same_id {
                all.push(e.clone());
                added += 1;
            }
            continue;
        }
        let same = |h: &Value| {
            ["date", "time", "title"].iter().all(|k| h[k] == e[k])
                && h["note"].as_str().unwrap_or("") == e["note"].as_str().unwrap_or("")
        };
        if all.iter().any(same) {
            continue;
        }
        // Changé ici depuis la copie : on garde les deux, à toi de choisir.
        let mut e = e.clone();
        if same_id {
            e["id"] = json!(crate::codes::base32(&crate::codes::random::<15>()));
        }
        all.push(e);
        added += 1;
    }
    (json!({"format": 1, list: all}), added)
}

impl Hope {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            lock: Mutex::new(()),
        }
    }

    fn path(&self, page: &str) -> PathBuf {
        self.folder.join(format!("{page}.json"))
    }

    pub fn read(&self) -> Result<Value, String> {
        let _one = self.lock.lock().unwrap();
        let mut out = Map::new();
        let mut problem = Value::Null;
        for (page, list) in PAGES {
            let (found, says) = kept::read(&self.path(page), |v| good(page, v))?;
            out.insert(
                page.into(),
                found.unwrap_or_else(|| json!({"format": 1, list: []})),
            );
            if let Some(says) = says {
                problem = json!(says);
            }
        }
        out.insert("problem".into(), problem);
        out.insert("copy".into(), json!(self.last_copy()));
        Ok(Value::Object(out))
    }

    pub fn keep(&self, page: &str, doc: &Value) -> Result<(), String> {
        let _one = self.lock.lock().unwrap();
        if !good(page, doc) {
            return Err("Pas enregistré : ce n’est pas ce que j’attendais.".into());
        }
        kept::write(&self.path(page), doc.to_string().as_bytes())
    }

    fn last_copy(&self) -> Option<u64> {
        let text = std::fs::read_to_string(self.folder.join("copie.txt")).ok()?;
        text.trim().parse().ok()
    }

    pub fn copied(&self) -> Result<(), String> {
        kept::write(
            &self.folder.join("copie.txt"),
            kept::now().to_string().as_bytes(),
        )
    }

    /// Ce qui va dans la copie de secours, avant d'être fermé par la phrase de passe.
    pub fn all(&self) -> Result<Vec<u8>, String> {
        let mut v = self.read()?;
        let o = v.as_object_mut().expect("toujours un objet");
        o.remove("problem");
        o.remove("copy");
        o.insert("format".into(), json!(1));
        o.insert("app".into(), json!("hope"));
        Ok(v.to_string().into_bytes())
    }

    /// Ajoute ce que la copie a de plus, et dit combien. Tout est vérifié avant le premier changement.
    pub fn add(&self, plain: &[u8]) -> Result<usize, String> {
        let copy: Value =
            serde_json::from_slice(plain).map_err(|_| "Cette copie de secours est abîmée.")?;
        if copy["app"] != "hope" {
            return Err(
                "C’est la copie de ton compte Prisme : ouvre-la dans Shield, pas ici.".into(),
            );
        }
        if copy["format"] != 1 || !PAGES.iter().all(|(page, _)| good(page, &copy[page])) {
            return Err("Cette copie de secours vient d’une version plus récente de Hope, ou elle est abîmée.".into());
        }
        let here = self.read()?;
        let mut total = 0;
        for (page, _) in PAGES {
            let (next, added) = merge(page, &here[page], &copy[page]);
            if added > 0 {
                self.keep(page, &next)?;
                total += added;
            }
        }
        Ok(total)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> Hope {
        let folder = std::env::temp_dir().join(format!("hope-essai-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        Hope::new(folder)
    }

    fn event(id: &str, title: &str) -> Value {
        json!({"id": id, "date": "2027-01-02", "time": "09:30", "title": title, "note": ""})
    }

    #[test]
    fn a_copy_adds_and_never_removes_or_replaces() {
        let (a, b) = (place("a"), place("b"));
        a.keep(
            "calendrier",
            &json!({"format": 1, "events": [event("1", "Dentiste"), event("2", "Marché")]}),
        )
        .unwrap();
        a.keep(
            "epicerie",
            &json!({"format": 1, "items": [{"id": "9", "text": "Œufs", "done": false}]}),
        )
        .unwrap();
        let copy = a.all().unwrap();
        b.keep(
            "calendrier",
            &json!({"format": 1, "events": [event("1", "Dentiste, reporté"), event("3", "Ici")]}),
        )
        .unwrap();
        b.keep(
            "epicerie",
            &json!({"format": 1, "items": [{"id": "9", "text": "Œufs", "done": true}]}),
        )
        .unwrap();
        assert_eq!(b.add(&copy).unwrap(), 2);
        let now = b.read().unwrap();
        let titles: Vec<_> = now["calendrier"]["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["title"].as_str().unwrap())
            .collect();
        assert_eq!(titles, ["Dentiste, reporté", "Ici", "Dentiste", "Marché"]);
        assert_eq!(now["epicerie"]["items"][0]["done"], true);
        // Une deuxième fois ne change plus rien.
        assert_eq!(b.add(&copy).unwrap(), 0);
        assert!(b
            .add(br#"{"format":1,"totp":"x"}"#)
            .unwrap_err()
            .contains("Shield"));
    }

    #[test]
    fn what_does_not_look_right_is_refused_or_put_aside() {
        let h = place("c");
        for bad in ["2027-02-29", "2027-13-01", "2027-1-1", "éé27-01-01"] {
            assert!(!date(bad), "{bad}");
        }
        assert!(date("2028-02-29") && hour("23:59") && !hour("24:00"));
        assert!(h
            .keep("calendrier", &json!({"format": 1, "events": [{"id": "1"}]}))
            .is_err());
        assert!(h
            .keep("../ailleurs", &json!({"format": 1, "items": []}))
            .is_err());
        std::fs::write(h.path("taches"), "{à moitié").unwrap();
        assert!(h.read().unwrap()["problem"].is_string());
        let aside = std::fs::read_dir(&h.folder).unwrap().any(|f| {
            let name = f.unwrap().file_name();
            name.to_string_lossy().starts_with("taches-abime-")
        });
        assert!(aside);
    }
}
