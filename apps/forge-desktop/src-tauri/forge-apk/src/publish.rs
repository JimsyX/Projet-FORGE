//! Publier un jeu en APK (14h) : le **lecteur modèle** (une petite application Android, construite
//! une fois par la CI et rangée dans Forge) devient l'application du jeu.
//!
//! En clair, Forge :
//! 1. relit le lecteur modèle et vérifie que c'en est bien un (ses textes provisoires) ;
//! 2. y écrit l'identifiant de l'application, son nom et sa version ;
//! 3. y range le jeu (`assets/web/jeu.forgejeu`), que le lecteur lance tout seul ;
//! 4. aligne et signe le tout avec la clé de publication de l'auteur, puis vérifie la signature.
//!
//! Aucun code n'est ajouté : le jeu est une donnée, lue par le lecteur universel (14g).
//!
//! Un jeu web (15-2), fait ailleurs, est rangé de la même façon, dans son propre fichier
//! (`assets/web/jeu.forgeweb`) : le lecteur l'ouvre dans une boîte fermée, sans Internet ni pont.

use crate::icon::{check_icon, template_icon};
pub(crate) use crate::res::MAX_RES_BYTES;
use crate::res::{edit_manifest, edit_table, ManifestEdit};
use crate::zip::{stored, Item};
use crate::{read_apk, sign_items, ApkError, SigningKey};
use std::io::Read;

/// Les textes provisoires du lecteur modèle (apps/player-android/app/build.gradle.kts).
pub const TEMPLATE_ID: &str = "app.forge.jeu.p0000000000000000";
pub const TEMPLATE_VERSION: &str = "0000000000.0000000000.0000000000";
/// Le nom provisoire : 100 caractères, la place d'un nom de jeu (80 au plus).
pub const TEMPLATE_LABEL: &str =
    "FORGE_NOM_DU_JEU____________________________________________________________________________________";

/// Où le jeu est rangé dans l'APK (le lecteur le cherche là).
pub const GAME_PATH: &str = "assets/web/jeu.forgejeu";
/// Où est rangé un jeu web, et comment il veut l'écran (un mot, voir [`Screen`]).
pub const WEB_GAME_PATH: &str = "assets/web/jeu.forgeweb";
pub const SCREEN_PATH: &str = "assets/web/ecran.txt";
/// Le premier fichier d'un jeu web rangé par Forge (`packages/web-app/src/pack.ts`).
const WEB_CARD: &[u8] = b"forge-web.json";
/// La même limite que les jeux (`GAME_LIMITS.maxBytes`, @eco/engine).
pub const MAX_GAME_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_NAME_CHARS: usize = 80;
pub const MAX_VERSION_CHARS: usize = 40;

/// Comment un jeu web se tient sur un téléphone. Sur une tablette ou un pliable ouvert, le joueur choisit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Screen {
    Landscape,
    Portrait,
    Any,
}

impl Screen {
    /// Le même mot dans l'appel de Forge, dans l'application et dans son lecteur (`MainActivity.java`).
    pub fn from_word(word: &str) -> Option<Self> {
        [Self::Landscape, Self::Portrait, Self::Any]
            .into_iter()
            .find(|s| s.word() == word.as_bytes())
    }

    fn word(self) -> &'static [u8] {
        match self {
            Self::Landscape => b"couche",
            Self::Portrait => b"debout",
            Self::Any => b"libre",
        }
    }
}

/// Ce qui fait l'application d'un jeu.
#[derive(Clone, Debug)]
pub struct GameApp<'a> {
    /// L'identifiant Android (ex. `app.forge.jeu.p1a2b…`), voir [`app_id_for`].
    pub app_id: &'a str,
    /// Le nom affiché sous l'icône.
    pub name: &'a str,
    /// La version du jeu (`1.2.3`) ; le numéro de version d'Android en est tiré ([`version_code`]).
    pub version: &'a str,
    /// Le fichier `.forgejeu`, ou celui d'un jeu web (`.forgeweb`).
    pub game: &'a [u8],
    /// Un jeu web, et comment il veut l'écran ; `None` : un jeu de Forge.
    pub web: Option<Screen>,
    /// Son icône (PNG carré) ; sans elle, l'étoile du lecteur.
    pub icon: Option<&'a [u8]>,
}

impl<'a> GameApp<'a> {
    /// Les fichiers à ajouter au lecteur.
    pub(crate) fn files(&self) -> Vec<(&'static str, &'a [u8])> {
        match self.web {
            None => vec![(GAME_PATH, self.game)],
            Some(screen) => vec![(WEB_GAME_PATH, self.game), (SCREEN_PATH, screen.word())],
        }
    }
}

/// Un lecteur qui a déjà un de ces fichiers n'est plus un modèle.
pub(crate) fn is_game_file(name: &str) -> bool {
    [GAME_PATH, WEB_GAME_PATH, SCREEN_PATH].contains(&name)
}

/// L'identifiant d'un jeu publié : le même pour le même auteur (sa clé) et le même projet, pour que
/// chaque nouvelle version **remplace** la précédente sur le téléphone ; différent sinon.
pub fn app_id_for(certificate_sha256: &str, project_id: &str) -> String {
    app_id_with('p', &format!("{certificate_sha256}:{project_id}"))
}

/// `app.forge.jeu.` + une lettre (la sorte de publication) + 16 chiffres tirés de `seed`.
pub(crate) fn app_id_with(letter: char, seed: &str) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, seed.as_bytes());
    let hex: String = digest.as_ref()[..8]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("app.forge.jeu.{letter}{hex}")
}

/// Le numéro de version d'Android tiré de `x.y.z` : x·1 000 000 + y·1 000 + z (y et z < 1000), pour
/// que l'ordre des versions soit respecté (Android refuse de « remplacer » par un numéro plus petit).
pub fn version_code(version: &str) -> Result<u32, ApkError> {
    let parts: Vec<&str> = version.split('.').collect();
    let refused = || {
        ApkError::bad(format!(
            "version « {} » : il faut x.y.z, avec y et z de 0 à 999 et x de 0 à 2000",
            version.chars().take(MAX_VERSION_CHARS).collect::<String>()
        ))
    };
    let [x, y, z] = parts.as_slice() else {
        return Err(refused());
    };
    let num = |s: &str, max: u32| -> Result<u32, ApkError> {
        if s.is_empty() || s.len() > 6 || !s.bytes().all(|b| b.is_ascii_digit()) {
            return Err(refused());
        }
        s.parse::<u32>()
            .ok()
            .filter(|n| *n <= max)
            .ok_or_else(refused)
    };
    let code = num(x, 2000)? * 1_000_000 + num(y, 999)? * 1_000 + num(z, 999)?;
    // 0.0.0 → 1 : Android veut un numéro positif.
    Ok(code.max(1))
}

/// Un identifiant Android valable : des mots (lettre d'abord, puis lettres, chiffres, `_`) séparés
/// par des points, au moins deux.
pub fn valid_app_id(id: &str) -> bool {
    let parts: Vec<&str> = id.split('.').collect();
    id.len() <= 100
        && parts.len() >= 2
        && parts.iter().all(|p| {
            p.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        })
}

fn valid_text(text: &str, max: usize) -> bool {
    let n = text.chars().count();
    n >= 1 && n <= max && text.trim() == text && !text.chars().any(char::is_control)
}

/// Les octets d'un fichier de l'APK (décompressés s'il le faut), vérifiés par leur CRC ; `max` octets au
/// plus.
pub(crate) fn inflate(item: &Item<'_>, max: usize) -> Result<Vec<u8>, ApkError> {
    let e = &item.entry;
    if e.uncompressed_size as usize > max {
        return Err(ApkError::bad(format!("{} trop gros", e.name)));
    }
    let bytes = match e.method {
        0 => item.data.to_vec(),
        8 => {
            let mut out = Vec::with_capacity(e.uncompressed_size as usize);
            flate2::read::DeflateDecoder::new(item.data)
                .take(e.uncompressed_size as u64 + 1)
                .read_to_end(&mut out)
                .map_err(|_| ApkError::bad(format!("{} illisible", e.name)))?;
            out
        }
        _ => return Err(ApkError::bad(format!("{} : compression inconnue", e.name))),
    };
    if bytes.len() != e.uncompressed_size as usize || crc32fast::hash(&bytes) != e.crc32 {
        return Err(ApkError::bad(format!("{} abîmé", e.name)));
    }
    Ok(bytes)
}

fn contents(item: &Item<'_>) -> Result<Vec<u8>, ApkError> {
    inflate(item, MAX_RES_BYTES)
}

/// Vérifie ce qu'on publie (identifiant, nom, version, jeu, icône) ; renvoie son numéro de version.
pub(crate) fn check_game(app: &GameApp<'_>) -> Result<u32, ApkError> {
    if !valid_app_id(app.app_id) {
        return Err(ApkError::bad("identifiant d'application refusé"));
    }
    if !valid_text(app.name, MAX_NAME_CHARS) {
        return Err(ApkError::bad(format!(
            "le nom du jeu doit faire de 1 à {MAX_NAME_CHARS} caractères, sans espace au bord"
        )));
    }
    if !valid_text(app.version, MAX_VERSION_CHARS) {
        return Err(ApkError::bad("version illisible"));
    }
    let code = version_code(app.version)?;
    if app.game.len() > MAX_GAME_BYTES {
        return Err(ApkError::bad(format!(
            "jeu trop lourd ({} Mo au plus)",
            MAX_GAME_BYTES / (1024 * 1024)
        )));
    }
    if !app.game.starts_with(b"PK\x03\x04") {
        return Err(ApkError::bad(
            "ce fichier n'est pas un jeu de Forge (.forgejeu)",
        ));
    }
    if app.web.is_some() && !app.game[30.min(app.game.len())..].starts_with(WEB_CARD) {
        return Err(ApkError::bad(
            "ce fichier n'est pas un jeu web rangé par Forge",
        ));
    }
    app.icon.map_or(Ok(()), check_icon)?;
    Ok(code)
}

/// Fait l'APK d'un jeu à partir du lecteur modèle, signé par `key` (et vérifié).
pub fn publish_game(
    template: &[u8],
    app: &GameApp<'_>,
    key: &SigningKey,
) -> Result<Vec<u8>, ApkError> {
    let code = check_game(app)?;
    let items = read_apk(template)?;
    let not_template =
        |why: &str| ApkError::bad(format!("ce n'est pas un lecteur modèle de Forge ({why})"));
    let find = |name: &str| items.iter().find(|i| i.entry.name == name);
    if find("assets/web/index.html").is_none() {
        return Err(not_template("page du lecteur absente"));
    }
    if items.iter().any(|i| is_game_file(&i.entry.name)) {
        return Err(not_template("il contient déjà un jeu"));
    }
    let manifest =
        contents(find("AndroidManifest.xml").ok_or_else(|| not_template("manifeste absent"))?)?;
    let table =
        contents(find("resources.arsc").ok_or_else(|| not_template("ressources absentes"))?)?;
    let icon_name =
        template_icon(&items).ok_or_else(|| not_template("icône à remplacer absente"))?;

    let manifest = edit_manifest(
        &manifest,
        &ManifestEdit {
            template_id: TEMPLATE_ID,
            app_id: app.app_id,
            template_version: TEMPLATE_VERSION,
            version_name: app.version,
            version_code: code,
        },
    )?;
    let table = edit_table(&table, TEMPLATE_LABEL, app.name, TEMPLATE_ID, app.app_id)?;

    // Le manifeste et la table, réécrits, sont rangés tels quels (la table doit l'être, alignée) ;
    // le jeu est ajouté à la fin.
    let mut out: Vec<Item<'_>> = Vec::with_capacity(items.len() + 2);
    for item in &items {
        out.push(match item.entry.name.as_str() {
            "AndroidManifest.xml" => Item {
                entry: stored("AndroidManifest.xml", &manifest)?,
                data: &manifest,
            },
            "resources.arsc" => Item {
                entry: stored("resources.arsc", &table)?,
                data: &table,
            },
            name => match app.icon {
                Some(icon) if name == icon_name => Item {
                    entry: stored(name, icon)?,
                    data: icon,
                },
                _ => item.clone(),
            },
        });
    }
    for (path, data) in app.files() {
        out.push(Item {
            entry: stored(path, data)?,
            data,
        });
    }
    sign_items(&out, key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn textes_provisoires() {
        assert_eq!(TEMPLATE_LABEL.len(), 100);
        assert!(TEMPLATE_LABEL.starts_with("FORGE_NOM_DU_JEU_"));
        assert!(valid_app_id(TEMPLATE_ID));
    }

    #[test]
    fn numeros_de_version() {
        assert_eq!(version_code("0.1.0").unwrap(), 1_000);
        assert_eq!(version_code("1.2.3").unwrap(), 1_002_003);
        assert_eq!(version_code("2000.999.999").unwrap(), 2_000_999_999);
        assert_eq!(version_code("0.0.0").unwrap(), 1);
        assert!(version_code("0.1.0").unwrap() < version_code("0.1.1").unwrap());
        assert!(version_code("0.999.999").unwrap() < version_code("1.0.0").unwrap());
        for bad in [
            "1.2", "1.2.3.4", "1.1000.0", "2001.0.0", "a.b.c", "1.-2.3", "1..3", " 1.2.3", "+1.2.3",
        ] {
            assert!(version_code(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn identifiants() {
        let a = app_id_for("ab".repeat(32).as_str(), "proj_1");
        assert_eq!(a.len(), TEMPLATE_ID.len());
        assert!(a.starts_with("app.forge.jeu.p") && valid_app_id(&a));
        assert_eq!(a, app_id_for("ab".repeat(32).as_str(), "proj_1"));
        assert_ne!(a, app_id_for("ab".repeat(32).as_str(), "proj_2"));
        assert_ne!(a, app_id_for("cd".repeat(32).as_str(), "proj_1"));
        for ok in ["app.ecosysteme.boreal", "a.b", "com.x_y.z9"] {
            assert!(valid_app_id(ok), "{ok}");
        }
        for bad in [
            "boreal", "app..x", "app.9x", "app.x-y", ".app.x", "app.x.", "app.é",
        ] {
            assert!(!valid_app_id(bad), "{bad}");
        }
    }

    /// Un lecteur modèle miniature, fait comme celui de Gradle : manifeste compilé (compressé),
    /// table des ressources, page du lecteur.
    fn template() -> Vec<u8> {
        use crate::res::StringPool;
        use crate::zip::{stored, write};
        use std::io::Write;
        let derived = format!("{TEMPLATE_ID}.PERMISSION_INTERNE");
        let texts = [
            "versionCode",
            "versionName",
            "package",
            "manifest",
            TEMPLATE_VERSION,
            TEMPLATE_ID,
            &derived,
        ];
        let mut xml = vec![3, 0, 8, 0, 0, 0, 0, 0];
        xml.extend(StringPool::new(false, &texts).write());
        // La carte des ressources : les textes 0 et 1 sont versionCode et versionName.
        for v in [0x0008_0180u32, 16, 0x0101_021b, 0x0101_021c] {
            xml.extend(v.to_le_bytes());
        }
        // <manifest versionCode=1 versionName=… package=…>
        let mut element = Vec::new();
        for v in [
            0x0010_0102u32,
            96,
            1,
            u32::MAX,
            u32::MAX,
            3,
            0x0014_0014,
            3,
            0,
        ] {
            element.extend(v.to_le_bytes());
        }
        for (name, raw, kind, data) in [(0u32, u32::MAX, 0x10u8, 1u32), (1, 4, 3, 4), (2, 5, 3, 5)]
        {
            element.extend(u32::MAX.to_le_bytes());
            element.extend(name.to_le_bytes());
            element.extend(raw.to_le_bytes());
            element.extend([8, 0, 0, kind]);
            element.extend(data.to_le_bytes());
        }
        assert_eq!(element.len(), 96);
        xml.extend(element);
        let size = xml.len() as u32;
        xml[4..8].copy_from_slice(&size.to_le_bytes());

        let mut arsc = vec![2, 0, 12, 0, 0, 0, 0, 0, 1, 0, 0, 0];
        arsc.extend(StringPool::new(true, &["res/qC.xml", TEMPLATE_LABEL]).write());
        let mut package = vec![0u8; 288];
        package[..8].copy_from_slice(&[0, 2, 0x20, 1, 0x20, 1, 0, 0]);
        package[8] = 0x7f;
        for (k, u) in TEMPLATE_ID.encode_utf16().enumerate() {
            package[12 + 2 * k..14 + 2 * k].copy_from_slice(&u.to_le_bytes());
        }
        arsc.extend(package);
        let size = arsc.len() as u32;
        arsc[4..8].copy_from_slice(&size.to_le_bytes());

        let mut deflated =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        deflated.write_all(&xml).unwrap();
        let deflated = deflated.finish().unwrap();
        let mut manifest = stored("AndroidManifest.xml", &xml).unwrap();
        manifest.method = 8;
        manifest.version_needed = 20;
        manifest.compressed_size = deflated.len() as u32;
        let page = b"<!DOCTYPE html><title>Boreal</title>".to_vec();
        let star = crate::icon::sample(48, [12, 11, 20]);
        let items = [
            Item {
                entry: manifest,
                data: &deflated,
            },
            Item {
                entry: stored("resources.arsc", &arsc).unwrap(),
                data: &arsc,
            },
            Item {
                entry: stored("res/Rz.png", &star).unwrap(),
                data: &star,
            },
            Item {
                entry: stored("assets/web/index.html", &page).unwrap(),
                data: &page,
            },
        ];
        write(&items).unwrap().0
    }

    fn key() -> SigningKey {
        SigningKey::create("Essai de publication", 1_797_770_096).unwrap()
    }

    const GAME: &[u8] = b"PK\x03\x04 un jeu de Forge";

    #[test]
    fn publie_un_jeu() {
        use crate::res::StringPool;
        let key = key();
        let app_id = app_id_for(&key.certificate_sha256(), "proj_aurore");
        let icon = crate::icon::sample(288, [230, 80, 40]);
        let app = GameApp {
            app_id: &app_id,
            name: "Aurore boréale ✦",
            version: "1.2.3",
            game: GAME,
            web: None,
            icon: Some(&icon),
        };
        let apk = publish_game(&template(), &app, &key).unwrap();
        let signers = crate::verify_apk(&apk).unwrap();
        assert_eq!(signers[0].certificate_sha256, key.certificate_sha256());

        let items = read_apk(&apk).unwrap();
        let names: Vec<&str> = items.iter().map(|i| i.entry.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "AndroidManifest.xml",
                "resources.arsc",
                "res/Rz.png",
                "assets/web/index.html",
                GAME_PATH
            ]
        );
        let file =
            |name: &str| contents(items.iter().find(|i| i.entry.name == name).unwrap()).unwrap();
        assert_eq!(file(GAME_PATH), GAME);
        assert_eq!(file("res/Rz.png"), icon, "l'icône du jeu remplace l'étoile");
        let plain = publish_game(
            &template(),
            &GameApp {
                icon: None,
                ..app.clone()
            },
            &key,
        )
        .unwrap();
        assert!(
            read_apk(&plain).unwrap()[2].data == crate::icon::sample(48, [12, 11, 20]),
            "sans photo : l'étoile reste"
        );
        assert!(items
            .iter()
            .all(|i| i.entry.method == 0 || i.entry.name == "assets/web/index.html"));

        // Le manifeste : identifiant (partout), version affichée, numéro de version.
        let xml = file("AndroidManifest.xml");
        let (pool, pool_size) = StringPool::read(&xml, 8).unwrap();
        assert_eq!(pool.get(4).unwrap(), "1.2.3");
        assert_eq!(pool.get(5).unwrap(), app_id);
        assert_eq!(pool.get(6).unwrap(), format!("{app_id}.PERMISSION_INTERNE"));
        assert_eq!(pool.get(3).unwrap(), "manifest");
        let code_at = 8 + pool_size + 16 + 36 + 16;
        assert_eq!(
            u32::from_le_bytes(xml[code_at..code_at + 4].try_into().unwrap()),
            1_002_003
        );
        assert_eq!(
            u32::from_le_bytes(xml[4..8].try_into().unwrap()) as usize,
            xml.len()
        );

        // La table : le nom affiché et le nom du paquet.
        let arsc = file("resources.arsc");
        let (pool, pool_size) = StringPool::read(&arsc, 12).unwrap();
        assert_eq!(pool.get(1).unwrap(), "Aurore boréale ✦");
        assert_eq!(pool.get(0).unwrap(), "res/qC.xml");
        let package = 12 + pool_size;
        let name: Vec<u16> = (0..app_id.len())
            .map(|k| u16::from_le_bytes([arsc[package + 12 + 2 * k], arsc[package + 13 + 2 * k]]))
            .collect();
        assert_eq!(String::from_utf16(&name).unwrap(), app_id);
        assert_eq!(arsc[package + 12 + 2 * app_id.len()], 0);
        assert_eq!(
            u32::from_le_bytes(arsc[4..8].try_into().unwrap()) as usize,
            arsc.len()
        );

        // Le même jeu, la même clé : les mêmes fichiers, rangés pareil (seule la signature change :
        // ECDSA tire un nombre au hasard à chaque signature).
        let again = publish_game(&template(), &app, &key).unwrap();
        let unsigned = |apk: &[u8]| -> Vec<(String, Vec<u8>)> {
            read_apk(apk)
                .unwrap()
                .iter()
                .map(|i| (i.entry.name.clone(), i.data.to_vec()))
                .collect()
        };
        assert!(unsigned(&again) == unsigned(&apk));
    }

    #[test]
    fn publie_un_jeu_web_avec_son_ecran() {
        let key = key();
        let web = [b"PK\x03\x04".as_slice(), &[0; 26], WEB_CARD, b"{}"].concat();
        let app = GameApp {
            app_id: "app.forge.jeu.p0123456789abcdef",
            name: "Bastion",
            version: "0.1.0",
            game: &web,
            web: Some(Screen::Landscape),
            icon: None,
        };
        for (screen, word) in [
            (Screen::Landscape, "couche"),
            (Screen::Portrait, "debout"),
            (Screen::Any, "libre"),
        ] {
            assert_eq!(Screen::from_word(word), Some(screen));
            let app = GameApp {
                web: Some(screen),
                ..app.clone()
            };
            let apk = publish_game(&template(), &app, &key).unwrap();
            let items = read_apk(&apk).unwrap();
            let added: Vec<_> = items[4..]
                .iter()
                .map(|i| (i.entry.name.as_str(), i.data))
                .collect();
            assert_eq!(
                added,
                [
                    (WEB_GAME_PATH, web.as_slice()),
                    (SCREEN_PATH, word.as_bytes())
                ]
            );
            let again = publish_game(&apk, &app, &key).unwrap_err().to_string();
            assert!(again.contains("contient déjà un jeu"));
        }
        assert_eq!(Screen::from_word("de travers"), None);
        // Un jeu de Forge n'est pas un jeu web : le lecteur ne saurait pas l'ouvrir dans la boîte.
        for game in [GAME, b"PK\x03\x04"] {
            let wrong = GameApp {
                game,
                ..app.clone()
            };
            let refused = publish_game(&template(), &wrong, &key).unwrap_err();
            assert!(refused.to_string().contains("jeu web rangé par Forge"));
        }
    }

    #[test]
    fn refuse_ce_qui_n_est_pas_un_lecteur_ou_un_jeu() {
        let key = key();
        let tpl = template();
        let ok = GameApp {
            app_id: "app.forge.jeu.p0123456789abcdef",
            name: "Aurore",
            version: "0.1.0",
            game: GAME,
            web: None,
            icon: None,
        };
        let err =
            |app: &GameApp<'_>, apk: &[u8]| publish_game(apk, app, &key).unwrap_err().to_string();
        assert!(err(
            &GameApp {
                app_id: "aurore",
                ..ok.clone()
            },
            &tpl
        )
        .contains("identifiant"));
        assert!(err(
            &GameApp {
                name: "",
                ..ok.clone()
            },
            &tpl
        )
        .contains("nom du jeu"));
        assert!(err(
            &GameApp {
                name: " Aurore",
                ..ok.clone()
            },
            &tpl
        )
        .contains("nom du jeu"));
        assert!(err(
            &GameApp {
                name: &"a".repeat(81),
                ..ok.clone()
            },
            &tpl
        )
        .contains("nom du jeu"));
        assert!(err(
            &GameApp {
                version: "1.0",
                ..ok.clone()
            },
            &tpl
        )
        .contains("x.y.z"));
        assert!(err(
            &GameApp {
                game: b"<html>",
                ..ok.clone()
            },
            &tpl
        )
        .contains(".forgejeu"));
        assert!(err(
            &GameApp {
                icon: Some(b"GIF89a"),
                ..ok.clone()
            },
            &tpl
        )
        .contains("icône du jeu"));
        // Un APK déjà publié n'est plus un lecteur modèle (il contient un jeu, et ses textes ont changé).
        let published = publish_game(&tpl, &ok, &key).unwrap();
        assert!(err(&ok, &published).contains("contient déjà un jeu"));
        // Un APK quelconque (sans les textes provisoires) est refusé.
        let other = tpl
            .windows(TEMPLATE_LABEL.len())
            .position(|w| w == TEMPLATE_LABEL.as_bytes())
            .map(|at| {
                let mut b = tpl.clone();
                b[at] = b'X';
                b
            })
            .unwrap();
        // (La table est rangée telle quelle : la modifier change son CRC, l'APK est refusé.)
        assert!(err(&ok, &other).contains("abîmé"));
        assert!(err(&ok, b"pas un apk").contains("APK refusé"));
    }
}
