//! Publication d'un jeu en APK (14h-2), sur le **vrai** lecteur modèle construit par Gradle.
//!
//! Lancé seulement quand le lecteur et le jeu sont donnés (la CI le fait, puis vérifie l'APK avec
//! les outils officiels d'Android : `apksigner`, `aapt2`) :
//!
//! ```text
//! FORGE_LECTEUR_IN=lecteur-modele.apk FORGE_JEU_IN=aurore.forgejeu FORGE_APK_OUT=jeu.apk \
//!   cargo test -p forge-apk --test publish -- --ignored --exact vrai_lecteur --nocapture
//! ```
//!
//! 14h-3 : le même essai tourne **sur un émulateur Android** (le code de publication de Forge sur
//! l'appareil même), avec deux réglages de plus :
//!
//! - `FORGE_VERSION` : la version publiée (1.2.3 par défaut) ;
//! - `FORGE_CLE` : un fichier où garder la clé d'essai entre deux publications (format de
//!   [`StoredKey`], celui du coffre-fort), pour vérifier qu'Android installe la nouvelle version
//!   par-dessus l'ancienne quand elle est signée par la même clé (une autre clé donnerait une autre
//!   application : l'identifiant vient de la clé).
//!
//! 14l-3 : `vrai_google` fait de même pour le fichier Google Play (AAB) ; il lui faut en plus
//! `FORGE_GOOGLE_IN` (le complément du lecteur). La CI le donne ensuite à l'outil officiel de Google
//! (`bundletool`) et à celui de Java (`jarsigner`). `FORGE_ICONE_IN` : une icône PNG, si on veut.
//!
//! 15-2 : `FORGE_ECRAN` (`couche`, `debout` ou `libre`) publie un jeu web ; `FORGE_JEU_IN` est alors le
//! fichier `.forgeweb` fait par `tests/android/make-web-app.ts`. `FORGE_PROJET` : un autre projet, donc
//! une autre application, à côté de la première.
//!
//! Les clés sont **jetables** : créées pour l'essai, jamais utilisées ailleurs.

use forge_apk::{
    app_id_for, google_app_id_for, publish_game, publish_google, verify_apk, version_code, GameApp,
    Screen, SigningKey, StoredKey, UploadKey,
};

const NOW: i64 = 1_797_770_096; // 20/12/2026
const OWNER: &str = "Forge (essai de publication, clé jetable)";

/// La clé d'essai : relue depuis `FORGE_CLE` si le fichier existe, sinon créée (et gardée là si demandé).
fn test_key() -> SigningKey {
    let Ok(path) = std::env::var("FORGE_CLE") else {
        return SigningKey::create(OWNER, NOW).unwrap();
    };
    if let Ok(bytes) = std::fs::read(&path) {
        return StoredKey::<SigningKey>::decode(&bytes).unwrap().key;
    }
    let key = SigningKey::create(OWNER, NOW).unwrap();
    let stored = StoredKey {
        owner: OWNER.into(),
        created: NOW,
        key,
    };
    std::fs::write(&path, stored.encode()).unwrap();
    stored.key
}

fn path(name: &str, what: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} : {what}"))
}

/// Un jeu web (15-2), et comment il veut l'écran ; sans ce réglage, un jeu de Forge.
fn screen() -> Option<Screen> {
    let word = std::env::var("FORGE_ECRAN").ok()?;
    Some(Screen::from_word(&word).expect("FORGE_ECRAN : couche, debout ou libre"))
}

/// Le numéro du projet publié : il fait, avec la clé, l'identifiant de l'application.
fn project() -> String {
    std::env::var("FORGE_PROJET").unwrap_or_else(|_| "proj_aurore_boreale".into())
}

fn icon() -> Option<Vec<u8>> {
    let path = std::env::var("FORGE_ICONE_IN").ok()?;
    Some(std::fs::read(path).unwrap())
}

#[test]
#[ignore]
fn vrai_google() {
    let template = std::fs::read(path("FORGE_LECTEUR_IN", "le lecteur modèle")).unwrap();
    let part = std::fs::read(path("FORGE_GOOGLE_IN", "le complément du lecteur")).unwrap();
    let game = std::fs::read(path("FORGE_JEU_IN", "un jeu .forgejeu")).unwrap();
    let output = path("FORGE_AAB_OUT", "où écrire l'AAB du jeu");
    let version = std::env::var("FORGE_VERSION").unwrap_or_else(|_| "1.2.3".into());
    let code = version_code(&version).unwrap();
    let start = std::time::Instant::now();
    let upload = UploadKey::create(OWNER, NOW).unwrap();
    println!("Clé d'envoi créée en {} ms", start.elapsed().as_millis());
    let app_id = google_app_id_for(&test_key().certificate_sha256(), &project());
    let icon = icon();
    let app = GameApp {
        app_id: &app_id,
        name: "Aurore boréale",
        version: &version,
        game: &game,
        web: screen(),
        icon: icon.as_deref(),
    };
    let start = std::time::Instant::now();
    let aab = publish_google(&template, &part, &app, &upload).unwrap();
    println!("AAB fait en {} ms", start.elapsed().as_millis());
    std::fs::write(&output, &aab).unwrap();
    println!(
        "forge-apk: package={app_id} versionCode={code} versionName={version} label=Aurore boréale"
    );
    println!("certificat: {}", upload.certificate_sha256());
    println!("AAB du jeu : {} octets", aab.len());
}

#[test]
#[ignore]
fn vrai_lecteur() {
    let template = std::fs::read(path("FORGE_LECTEUR_IN", "le lecteur modèle")).unwrap();
    let game = std::fs::read(path("FORGE_JEU_IN", "un jeu .forgejeu")).unwrap();
    let output = path("FORGE_APK_OUT", "où écrire l'APK du jeu");
    let icon = icon();
    let version = std::env::var("FORGE_VERSION").unwrap_or_else(|_| "1.2.3".into());
    let code = version_code(&version).unwrap();
    let key = test_key();
    let app_id = app_id_for(&key.certificate_sha256(), &project());
    let app = GameApp {
        app_id: &app_id,
        name: "Aurore boréale",
        version: &version,
        game: &game,
        web: screen(),
        icon: icon.as_deref(),
    };
    let apk = publish_game(&template, &app, &key).unwrap();
    assert_eq!(
        verify_apk(&apk).unwrap()[0].certificate_sha256,
        key.certificate_sha256()
    );
    std::fs::write(&output, &apk).unwrap();
    // Ce que la CI vérifie ensuite avec aapt2 (identifiant, nom, version).
    println!(
        "forge-apk: package={app_id} versionCode={code} versionName={version} label=Aurore boréale"
    );
    println!("APK du jeu : {} octets", apk.len());
}
