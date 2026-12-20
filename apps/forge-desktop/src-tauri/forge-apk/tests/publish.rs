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
//! La clé est **jetable** : créée en mémoire pour l'essai, oubliée à la fin.

use forge_apk::{app_id_for, publish_game, verify_apk, GameApp, SigningKey};

const NOW: i64 = 1_797_770_096; // 20/12/2026

#[test]
#[ignore]
fn vrai_lecteur() {
    let template = std::env::var("FORGE_LECTEUR_IN").expect("FORGE_LECTEUR_IN : le lecteur modèle");
    let game = std::env::var("FORGE_JEU_IN").expect("FORGE_JEU_IN : un jeu .forgejeu");
    let output = std::env::var("FORGE_APK_OUT").expect("FORGE_APK_OUT : où écrire l'APK du jeu");
    let template = std::fs::read(template).unwrap();
    let game = std::fs::read(game).unwrap();
    let key = SigningKey::create("Forge (essai de publication, clé jetable)", NOW).unwrap();
    let app_id = app_id_for(&key.certificate_sha256(), "proj_aurore_boreale");
    let app = GameApp {
        app_id: &app_id,
        name: "Aurore boréale",
        version: "1.2.3",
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
        "forge-apk: package={app_id} versionCode=1002003 versionName=1.2.3 label=Aurore boréale"
    );
    println!("APK du jeu : {} octets", apk.len());
}
