//! Publier un jeu pour Google Play (14l-3) : le même lecteur modèle que l'APK, rangé comme Google le
//! demande (un « Android App Bundle », fichier `.aab`), puis signé par la clé d'envoi de l'auteur.
//!
//! En clair : un AAB contient presque les mêmes fichiers qu'un APK, dans d'autres dossiers. Forge emporte
//! donc le lecteur une seule fois (l'APK modèle), plus un **complément** de quelques ko : les fichiers
//! propres à l'AAB et la liste de tous les autres. [`complement`] le fabrique (GitHub, une fois) ;
//! [`publish_google`] s'en sert (dans Forge, à chaque publication).
//!
//! Google fabrique ensuite lui-même les applications que les joueurs installent, et les signe avec sa
//! clé. Un téléphone refuserait donc de remplacer l'APK de Forge par la version de Google Play : les deux
//! ont chacune leur identifiant ([`google_app_id_for`]).

use crate::proto::{replace, set_version_code};
use crate::publish::{
    app_id_with, check_game, inflate, is_game_file, GameApp, MAX_RES_BYTES, TEMPLATE_ID,
    TEMPLATE_LABEL, TEMPLATE_VERSION,
};
use crate::zip::{self, stored, Item};
use crate::{jar, key, read_apk, ApkError, UploadKey};

/// Dans le complément : la liste des fichiers de l'AAB.
const LIST: &str = "forge/fichiers.txt";
const LIST_TITLE: &str = "forge-google 1 ";
const MANIFEST: &str = "base/manifest/AndroidManifest.xml";
const RESOURCES: &str = "base/resources.pb";

/// L'identifiant Google Play d'un jeu : stable pour le même auteur et le même projet, et différent de
/// celui de l'APK. Il vient de la clé de publication de Forge (qui ne change jamais), pas de la clé
/// d'envoi (que Google permet de remplacer) : une fois un jeu publié, son identifiant est définitif.
pub fn google_app_id_for(certificate_sha256: &str, project_id: &str) -> String {
    app_id_with('g', &format!("google:{certificate_sha256}:{project_id}"))
}

fn sha256(bytes: &[u8]) -> String {
    key::hex(ring::digest::digest(&ring::digest::SHA256, bytes).as_ref())
}

/// Fabrique le complément : ce que l'AAB construit par Gradle a de plus que l'APK du même lecteur.
pub fn complement(apk: &[u8], aab: &[u8]) -> Result<Vec<u8>, ApkError> {
    let apk_items = read_apk(apk)?;
    let aab_items = read_apk(aab)?;
    let mut list = format!("{LIST_TITLE}{}\n", sha256(apk));
    let mut own = Vec::new();
    for item in &aab_items {
        let name = &item.entry.name;
        let bytes = inflate(item, zip::MAX_APK_BYTES)?;
        let mut twin = None;
        for i in apk_items
            .iter()
            .filter(|i| i.entry.crc32 == item.entry.crc32)
        {
            if inflate(i, zip::MAX_APK_BYTES)? == bytes {
                twin = Some(i);
                break;
            }
        }
        match twin {
            Some(i) => list += &format!("{name}\t{}\n", i.entry.name),
            None => {
                list += &format!("{name}\n");
                own.push(item.clone());
            }
        }
    }
    let mut all = vec![Item {
        entry: stored(LIST, list.as_bytes())?,
        data: list.as_bytes(),
    }];
    all.extend(own);
    Ok(zip::write(&all)?.0)
}

/// Remet l'AAB modèle ensemble : ses fichiers, dans l'ordre de Gradle.
fn template<'a>(apk: &'a [u8], part: &'a [u8]) -> Result<Vec<Item<'a>>, ApkError> {
    let refused = |why: &str| ApkError::bad(format!("complément Google Play du lecteur : {why}"));
    let part_items = read_apk(part)?;
    let find =
        |items: &[Item<'a>], name: &str| items.iter().find(|i| i.entry.name == name).cloned();
    let list = find(&part_items, LIST).ok_or_else(|| refused("liste absente"))?;
    let list = String::from_utf8(inflate(&list, MAX_RES_BYTES)?)
        .map_err(|_| refused("liste illisible"))?;
    let mut lines = list.lines();
    let made_for = lines.next().and_then(|l| l.strip_prefix(LIST_TITLE));
    if made_for != Some(sha256(apk).as_str()) {
        return Err(refused("il va avec un autre lecteur"));
    }
    let apk_items = read_apk(apk)?;
    lines
        .map(|l| {
            let (name, item) = match l.split_once('\t') {
                Some((name, source)) => (name, find(&apk_items, source)),
                None => (l, find(&part_items, l)),
            };
            let mut item = item.ok_or_else(|| refused("fichier absent"))?;
            item.entry.name = name.to_string();
            Ok(item)
        })
        .collect()
}

/// Fait le fichier Google Play (AAB) d'un jeu : le lecteur modèle (`apk`) et son complément (`part`), le
/// jeu, son nom, son icône et sa version, signés par la clé d'envoi `key` ; le résultat est vérifié.
pub fn publish_google(
    apk: &[u8],
    part: &[u8],
    app: &GameApp<'_>,
    key: &UploadKey,
) -> Result<Vec<u8>, ApkError> {
    let code = check_game(app)?;
    let items = template(apk, part)?;
    let not_template =
        |why: &str| ApkError::bad(format!("ce n'est pas un lecteur modèle de Forge ({why})"));
    if items
        .iter()
        .filter_map(|i| i.entry.name.strip_prefix("base/"))
        .any(is_game_file)
    {
        return Err(not_template("il contient déjà un jeu"));
    }
    if !items
        .iter()
        .any(|i| i.entry.name == "base/assets/web/index.html")
    {
        return Err(not_template("page du lecteur absente"));
    }
    let file = |name: &str| {
        let item = items.iter().find(|i| i.entry.name == name);
        inflate(item.ok_or_else(|| not_template(name))?, MAX_RES_BYTES)
    };

    let manifest = file(MANIFEST)?;
    let manifest = replace(&manifest, "identifiant", TEMPLATE_ID, app.app_id)?;
    let manifest = replace(&manifest, "version", TEMPLATE_VERSION, app.version)?;
    let manifest = set_version_code(&manifest, code)?;
    let resources = file(RESOURCES)?;
    let resources = replace(&resources, "nom", TEMPLATE_LABEL, app.name)?;
    let resources = replace(&resources, "identifiant", TEMPLATE_ID, app.app_id)?;

    let is_icon = |name: &str| name.starts_with("base/res/") && name.ends_with(".png");
    if items.iter().filter(|i| is_icon(&i.entry.name)).count() != 1 {
        return Err(not_template("icône à remplacer absente"));
    }
    let mut out: Vec<Item<'_>> = Vec::with_capacity(items.len() + 2);
    for item in &items {
        let name = item.entry.name.as_str();
        let data = match name {
            MANIFEST => &manifest[..],
            RESOURCES => &resources[..],
            _ => match app.icon {
                Some(icon) if is_icon(name) => icon,
                _ => {
                    out.push(item.clone());
                    continue;
                }
            },
        };
        out.push(Item {
            entry: stored(name, data)?,
            data,
        });
    }
    for (path, data) in app.files() {
        out.push(Item {
            entry: stored(&format!("base/{path}"), data)?,
            data,
        });
    }
    jar::sign(&out, key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::icon::sample;
    use crate::proto::tests::{manifest, message, text};
    use crate::publish::Screen;
    use crate::upload_key::tests::key;

    const GAME: &[u8] = b"PK\x03\x04 un jeu de Forge";

    fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
        let items: Vec<Item<'_>> = files
            .iter()
            .map(|(name, data)| Item {
                entry: stored(name, data).unwrap(),
                data,
            })
            .collect();
        zip::write(&items).unwrap().0
    }

    /// Un lecteur en miniature : son APK et son AAB, comme Gradle les range.
    fn reader() -> (Vec<u8>, Vec<u8>) {
        let star = sample(48, [12, 11, 20]);
        let page = b"<!DOCTYPE html><title>Boreal</title>";
        let apk = archive(&[
            ("classes.dex", b"programme"),
            ("AndroidManifest.xml", b"manifeste d'APK"),
            ("res/Rz.png", &star),
            ("assets/web/index.html", page),
        ]);
        let resources = [
            message(1, &text(1, TEMPLATE_LABEL)),
            message(2, &text(3, TEMPLATE_ID)),
        ]
        .concat();
        let aab = archive(&[
            ("BundleConfig.pb", b"reglages"),
            ("base/dex/classes.dex", b"programme"),
            ("base/assets/web/index.html", page),
            ("base/res/mipmap-xxxhdpi-v4/ic_jeu_image.png", &star),
            (MANIFEST, &manifest(TEMPLATE_ID, TEMPLATE_VERSION, 1)),
            (RESOURCES, &resources),
        ]);
        (apk, aab)
    }

    fn app<'a>(app_id: &'a str, icon: Option<&'a [u8]>) -> GameApp<'a> {
        GameApp {
            app_id,
            name: "Aurore boréale",
            version: "1.2.3",
            game: GAME,
            web: None,
            icon,
        }
    }

    #[test]
    fn identifiant_google_distinct_et_stable() {
        let id = google_app_id_for("ab12", "proj_1");
        assert!(id.starts_with("app.forge.jeu.g") && id.len() == "app.forge.jeu.g".len() + 16);
        assert_eq!(id, google_app_id_for("ab12", "proj_1"));
        assert_ne!(id, google_app_id_for("ab12", "proj_2"));
        assert_ne!(id, google_app_id_for("ab13", "proj_1"));
        let apk = crate::app_id_for("ab12", "proj_1");
        assert_ne!(id[15..], apk[15..], "rien ne relie les deux identifiants");
    }

    #[test]
    fn publie_un_jeu_pour_google_play() {
        let (apk, aab) = reader();
        let part = complement(&apk, &aab).unwrap();
        let names: Vec<String> = read_apk(&part)
            .unwrap()
            .iter()
            .map(|i| i.entry.name.clone())
            .collect();
        assert_eq!(
            names,
            [LIST, "BundleConfig.pb", MANIFEST, RESOURCES],
            "le complément ne répète rien de l'APK"
        );

        let id = google_app_id_for(&key().certificate_sha256(), "proj_aurore");
        let icon = sample(288, [230, 80, 40]);
        let file = publish_google(&apk, &part, &app(&id, Some(&icon)), key()).unwrap();
        jar::verify(&file, key()).unwrap();
        let items = read_apk(&file).unwrap();
        let read = |name: &str| {
            let item = items.iter().find(|i| i.entry.name == name).expect(name);
            inflate(item, MAX_RES_BYTES).unwrap()
        };
        assert_eq!(read(MANIFEST), manifest(&id, "1.2.3", 1_002_003));
        let resources = read(RESOURCES);
        assert!(key::contains(&resources, "Aurore boréale".as_bytes()));
        assert!(!key::contains(&resources, TEMPLATE_LABEL.as_bytes()));
        assert_eq!(read("base/res/mipmap-xxxhdpi-v4/ic_jeu_image.png"), icon);
        assert_eq!(read("base/assets/web/jeu.forgejeu"), GAME);
        assert_eq!(read("base/dex/classes.dex"), b"programme");
        assert_eq!(items.len(), 3 + 6 + 1, "signature, lecteur, jeu");

        // Un jeu web : son fichier et son écran, à la place du jeu de Forge.
        let web = [b"PK\x03\x04".as_slice(), &[0; 26], b"forge-web.json{}"].concat();
        let web = GameApp {
            game: &web,
            web: Some(Screen::Any),
            ..app(&id, None)
        };
        let file = publish_google(&apk, &part, &web, key()).unwrap();
        let names: Vec<String> = read_apk(&file)
            .unwrap()
            .iter()
            .map(|i| i.entry.name.clone())
            .filter(|n| n.starts_with("base/assets/"))
            .collect();
        assert_eq!(
            names,
            [
                "base/assets/web/index.html",
                "base/assets/web/jeu.forgeweb",
                "base/assets/web/ecran.txt"
            ]
        );

        // Sans photo, l'étoile reste.
        let plain = publish_google(&apk, &part, &app(&id, None), key()).unwrap();
        let plain = read_apk(&plain).unwrap();
        let star = plain.iter().find(|i| i.entry.name.ends_with(".png"));
        assert_eq!(star.unwrap().data, sample(48, [12, 11, 20]));
    }

    #[test]
    fn refuse_un_complement_qui_ne_va_pas() {
        let (apk, aab) = reader();
        let part = complement(&apk, &aab).unwrap();
        let err = |apk: &[u8], part: &[u8], app: &GameApp<'_>| {
            publish_google(apk, part, app, key())
                .unwrap_err()
                .to_string()
        };
        let ok = app("app.forge.jeu.g0123456789abcdef", None);
        // Un autre lecteur que celui du complément.
        let other = archive(&[("classes.dex", b"un autre programme")]);
        assert!(err(&other, &part, &ok).contains("un autre lecteur"));
        assert!(err(&apk, &apk, &ok).contains("liste absente"));
        assert!(err(&apk, b"", &ok).len() > 5);
        // Une liste qui désigne un fichier absent.
        let list = format!("{LIST_TITLE}{}\nbase/x\tabsent\n", sha256(&apk));
        assert!(err(&apk, &archive(&[(LIST, list.as_bytes())]), &ok).contains("fichier absent"));
        // Un AAB sans page, sans icône, ou qui a déjà un jeu.
        let without = |change: &dyn Fn(&mut Vec<Item<'_>>)| {
            let mut items = read_apk(&aab).unwrap();
            change(&mut items);
            complement(&apk, &zip::write(&items).unwrap().0).unwrap()
        };
        let part = without(&|all| all.retain(|i| !i.entry.name.ends_with("index.html")));
        assert!(err(&apk, &part, &ok).contains("page du lecteur absente"));
        let part = without(&|all| all.retain(|i| !i.entry.name.ends_with(".png")));
        assert!(err(&apk, &part, &ok).contains("icône"));
        let part = without(&|all| all.retain(|i| i.entry.name != MANIFEST));
        assert!(err(&apk, &part, &ok).contains(MANIFEST));
        let part = without(&|all| {
            all.push(Item {
                entry: stored("base/assets/web/jeu.forgejeu", GAME).unwrap(),
                data: GAME,
            })
        });
        assert!(err(&apk, &part, &ok).contains("déjà un jeu"));
        // Le jeu lui-même est vérifié comme pour un APK.
        let not_game = GameApp { game: b"PK", ..ok };
        assert!(err(&apk, &complement(&apk, &aab).unwrap(), &not_game).contains(".forgejeu"));
    }
}
