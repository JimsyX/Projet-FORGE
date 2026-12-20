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
//! La clé est **jetable** : créée pour l'essai, jamais utilisée ailleurs.

use forge_apk::{
    app_id_for, publish_game, verify_apk, version_code, GameApp, SigningKey, StoredKey,
};

const NOW: i64 = 1_797_770_096; // 20/12/2026
const OWNER: &str = "Forge (essai de publication, clé jetable)";

/// La clé d'essai : relue depuis `FORGE_CLE` si le fichier existe, sinon créée (et gardée là si demandé).
fn test_key() -> SigningKey {
    let Ok(path) = std::env::var("FORGE_CLE") else {
        return SigningKey::create(OWNER, NOW).unwrap();
    };
    if let Ok(bytes) = std::fs::read(&path) {
        return StoredKey::decode(&bytes).unwrap().key;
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

#[test]
#[ignore]
fn vrai_lecteur() {
    let template = std::env::var("FORGE_LECTEUR_IN").expect("FORGE_LECTEUR_IN : le lecteur modèle");
    let game = std::env::var("FORGE_JEU_IN").expect("FORGE_JEU_IN : un jeu .forgejeu");
    let output = std::env::var("FORGE_APK_OUT").expect("FORGE_APK_OUT : où écrire l'APK du jeu");
    let template = std::fs::read(template).unwrap();
    let game = std::fs::read(game).unwrap();
    let version = std::env::var("FORGE_VERSION").unwrap_or_else(|_| "1.2.3".into());
    let code = version_code(&version).unwrap();
    let key = test_key();
    let app_id = app_id_for(&key.certificate_sha256(), "proj_aurore_boreale");
    let app = GameApp {
        app_id: &app_id,
        name: "Aurore boréale",
        version: &version,
        game: &game,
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
