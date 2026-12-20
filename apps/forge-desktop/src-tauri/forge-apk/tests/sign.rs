//! Signature des APK (14h-1) : chaque test crée une clé **jetable**, en mémoire, oubliée à la fin.

use forge_apk::zip::{self, alignment, Item};
use forge_apk::{read_apk, sign_apk, sign_items, verify_apk, ApkError, SigningKey};

const NOW: i64 = 1_797_770_096; // 20/12/2026

fn key() -> SigningKey {
    SigningKey::create("Essai de Forge", NOW).unwrap()
}

/// Un petit APK de test : un manifeste compressé, une image, une bibliothèque native, un fichier de
/// signature v1 périmé.
fn sample(extra: &[(&str, &[u8])]) -> Vec<u8> {
    let manifest = b"\x03\x00\x08\x00faux manifeste compresse".to_vec();
    let lib = vec![0x7f; 5000];
    let mut files: Vec<(&str, Vec<u8>, u16)> = vec![
        ("AndroidManifest.xml", manifest, 8),
        (
            "res/drawable/icone.png",
            vec![0x89, b'P', b'N', b'G', 1, 2, 3],
            0,
        ),
        ("lib/arm64-v8a/libjeu.so", lib, 0),
        ("META-INF/CERT.SF", b"ancienne signature".to_vec(), 0),
    ];
    for (name, data) in extra {
        files.push((name, data.to_vec(), 0));
    }
    let entries: Vec<_> = files
        .iter()
        .map(|(name, data, method)| {
            let mut e = zip::stored(name, data).unwrap();
            if *method == 8 {
                // Des octets « compressés » : Forge ne les décompresse pas, il les recopie.
                e.method = 8;
                e.uncompressed_size = 999;
            }
            Item { entry: e, data }
        })
        .collect();
    zip::write(&entries).unwrap().0
}

#[test]
fn un_apk_signe_par_forge_est_verifie() {
    let key = key();
    let apk = sign_apk(&sample(&[]), &key).unwrap();
    let signers = verify_apk(&apk).unwrap();
    assert_eq!(signers.len(), 1);
    assert_eq!(signers[0].certificate_sha256, key.certificate_sha256());
    assert_eq!(signers[0].certificate, key.certificate());
    // Les fichiers sont tous là, sauf l'ancienne signature v1.
    let names: Vec<_> = read_apk(&apk)
        .unwrap()
        .iter()
        .map(|i| i.entry.name.clone())
        .collect();
    assert_eq!(
        names,
        [
            "AndroidManifest.xml",
            "res/drawable/icone.png",
            "lib/arm64-v8a/libjeu.so"
        ]
    );
}

#[test]
fn les_fichiers_non_compresses_sont_alignes() {
    let apk = sign_apk(&sample(&[("assets/jeu.forgejeu", b"PK jeu")]), &key()).unwrap();
    for item in read_apk(&apk).unwrap() {
        let offset = item.data.as_ptr() as usize - apk.as_ptr() as usize;
        assert_eq!(offset % alignment(&item.entry), 0, "{}", item.entry.name);
    }
    let lib = read_apk(&apk)
        .unwrap()
        .into_iter()
        .find(|i| i.entry.name.ends_with(".so"))
        .unwrap();
    assert_eq!(
        (lib.data.as_ptr() as usize - apk.as_ptr() as usize) % 16384,
        0
    );
}

#[test]
fn signer_deux_fois_remplace_la_signature() {
    let (first, second) = (key(), key());
    let once = sign_apk(&sample(&[]), &first).unwrap();
    let twice = sign_apk(&once, &second).unwrap();
    let signers = verify_apk(&twice).unwrap();
    assert_eq!(signers.len(), 1);
    assert_eq!(signers[0].certificate_sha256, second.certificate_sha256());
    assert_ne!(first.certificate_sha256(), second.certificate_sha256());
    // Mêmes fichiers, mêmes octets.
    let a: Vec<_> = read_apk(&once)
        .unwrap()
        .into_iter()
        .map(|i| (i.entry, i.data.to_vec()))
        .collect();
    let b: Vec<_> = read_apk(&twice)
        .unwrap()
        .into_iter()
        .map(|i| (i.entry, i.data.to_vec()))
        .collect();
    assert_eq!(a, b);
}

#[test]
fn un_octet_change_rend_la_signature_fausse() {
    let apk = sign_apk(&sample(&[]), &key()).unwrap();
    let items = read_apk(&apk).unwrap();
    let png = items
        .iter()
        .find(|i| i.entry.name.ends_with(".png"))
        .unwrap();
    let in_file = png.data.as_ptr() as usize - apk.as_ptr() as usize + 4;
    let layout = zip::layout(&apk).unwrap();
    // Dans un fichier, dans le répertoire central, dans la fiche de fin : toujours refusé.
    for at in [
        in_file,
        layout.central_directory + 12,
        layout.end_record + 10,
    ] {
        let mut changed = apk.clone();
        changed[at] ^= 0x01;
        let error = verify_apk(&changed).unwrap_err();
        assert!(
            matches!(error, ApkError::Tampered(_) | ApkError::Bad(_)),
            "octet {at} : {error}"
        );
    }
    let mut changed = apk.clone();
    changed[in_file] ^= 0x01;
    assert_eq!(
        verify_apk(&changed).unwrap_err(),
        ApkError::Tampered("le contenu de l'APK a été modifié après la signature".into())
    );
}

#[test]
fn un_apk_sans_signature_le_dit() {
    let error = verify_apk(&sample(&[])).unwrap_err();
    assert!(matches!(error, ApkError::NotSigned(_)), "{error}");
    assert!(error.to_string().starts_with("APK non signé"));
}

#[test]
fn les_archives_dangereuses_sont_refusees() {
    let key = key();
    let refuse = |apk: Vec<u8>, why: &str| {
        let error = sign_apk(&apk, &key).unwrap_err();
        assert!(
            error.to_string().contains(why),
            "attendu « {why} », reçu « {error} »"
        );
    };
    refuse(
        b"pas un zip du tout, vraiment pas".to_vec(),
        "pas une archive ZIP",
    );
    refuse(sample(&[])[..100].to_vec(), "pas une archive ZIP");
    // Un nom qui sort du dossier : écrit à la main (zip::stored le refuse déjà).
    let mut apk = sample(&[("assets/aaa/bbb", b"x")]);
    for _ in 0..2 {
        let at = apk
            .windows(14)
            .position(|w| w == b"assets/aaa/bbb")
            .unwrap();
        apk[at..at + 14].copy_from_slice(b"assets/../bbbb");
    }
    refuse(apk, "nom de fichier refusé");
    // Un fichier en double.
    let mut apk = sample(&[("assets/a", b"1"), ("assets/b", b"2")]);
    for _ in 0..2 {
        let at = apk.windows(8).position(|w| w == b"assets/b").unwrap();
        apk[at + 7] = b'a';
    }
    refuse(apk, "fichier en double");
    // Un fichier chiffré (bit 0 des options, dans le répertoire central).
    let mut apk = sample(&[]);
    let cd = zip::layout(&apk).unwrap().central_directory;
    apk[cd + 8] |= 1;
    refuse(apk, "chiffré");
    // Pas de manifeste : ce n'est pas une application.
    let data = b"x";
    let only = zip::write(&[Item {
        entry: zip::stored("assets/x", data).unwrap(),
        data,
    }])
    .unwrap()
    .0;
    refuse(only, "AndroidManifest.xml manquant");
    assert!(zip::stored("../evasion", b"").is_err());
    assert!(zip::stored("/racine", b"").is_err());
}

#[test]
fn la_cle_se_garde_et_se_reprend() {
    let key = key();
    let again = SigningKey::from_parts(key.pkcs8(), key.certificate()).unwrap();
    assert_eq!(again.certificate_sha256(), key.certificate_sha256());
    let apk = sign_apk(&sample(&[]), &again).unwrap();
    assert_eq!(
        verify_apk(&apk).unwrap()[0].certificate_sha256,
        key.certificate_sha256()
    );
    // Un certificat qui n'est pas le sien est refusé.
    let other = SigningKey::create("Quelqu'un d'autre", NOW).unwrap();
    assert!(SigningKey::from_parts(key.pkcs8(), other.certificate()).is_err());
    assert!(SigningKey::from_parts(b"pas une cle", key.certificate()).is_err());
    // La clé privée n'apparaît jamais à l'affichage.
    let shown = format!("{key:?}");
    assert!(shown.contains(&key.certificate_sha256()));
    assert!(!shown.contains(&format!("{:?}", key.pkcs8())));
    assert!(SigningKey::create("", NOW).is_err());
    assert!(SigningKey::create(&"x".repeat(65), NOW).is_err());
}

#[test]
fn le_certificat_porte_le_nom_et_trente_ans() {
    let key = key();
    let cert = key.certificate();
    assert_eq!(cert[0], 0x30);
    let has = |needle: &[u8]| cert.windows(needle.len()).any(|w| w == needle);
    assert!(has("Essai de Forge".as_bytes()));
    assert!(has(b"Forge"));
    assert!(has(b"261220123456Z") && has(b"20561220123456Z"));
    assert!(has(&key.public_key_info()));
}

#[test]
fn signer_assemble_des_fichiers_ajoutes() {
    // 14h-2 ajoutera le jeu ainsi : les fichiers du lecteur, plus le .forgejeu rangé tel quel.
    let template = sample(&[]);
    let mut items = read_apk(&template).unwrap();
    let game = vec![7u8; 3000];
    items.push(Item {
        entry: zip::stored("assets/jeu.forgejeu", &game).unwrap(),
        data: &game,
    });
    let apk = sign_items(&items, &key()).unwrap();
    let back = read_apk(&apk).unwrap();
    let found = back
        .iter()
        .find(|i| i.entry.name == "assets/jeu.forgejeu")
        .unwrap();
    assert_eq!(found.data, game.as_slice());
    assert_eq!(found.entry.crc32, crc32fast_hash(&game));
}

fn crc32fast_hash(data: &[u8]) -> u32 {
    zip::stored("x", data).unwrap().crc32
}

/// Le vrai APK de Forge (construction Android de la CI) : signé par Forge, puis vérifié ici et par
/// l'outil officiel `apksigner`. Lancé seulement quand `FORGE_APK_IN` est donné.
#[test]
#[ignore]
fn vrai_apk() {
    let input = std::env::var("FORGE_APK_IN").expect("FORGE_APK_IN : l'APK non signé");
    let output = std::env::var("FORGE_APK_OUT").expect("FORGE_APK_OUT : où écrire l'APK signé");
    let apk = std::fs::read(&input).unwrap();
    let key = SigningKey::create("Forge (essai de signature, clé jetable)", NOW).unwrap();
    let signed = sign_apk(&apk, &key).unwrap();
    assert_eq!(
        verify_apk(&signed).unwrap()[0].certificate_sha256,
        key.certificate_sha256()
    );
    std::fs::write(&output, &signed).unwrap();
    println!(
        "APK signé par Forge : {} octets, certificat {}",
        signed.len(),
        key.certificate_sha256()
    );
}
