//! Des milliers de fichiers abîmés au hasard : aucun ne doit faire planter le moteur.
//! Longs : `cargo test -p engine-assets --test fuzz -- --ignored`.

mod common;

use common::*;
use engine_assets::{Assets, Bundle, Limits, decode_model};
use engine_core::face::Show;

fn noise(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

fn damage(bytes: &mut [u8], seed: &mut u64) {
    for _ in 0..1 + noise(seed) % 4 {
        let i = (noise(seed) % bytes.len() as u64) as usize;
        bytes[i] = noise(seed) as u8;
    }
}

/// Change les nombres du texte d'un modèle (indices, longueurs, décalages).
#[test]
#[ignore]
fn models_with_random_numbers_never_panic() {
    let json = triangle_json(r#"{"byteLength": 44}"#, INDICES, ONE_NODE);
    let values = [
        "0",
        "1",
        "2",
        "3",
        "4",
        "7",
        "36",
        "44",
        "4294967295",
        "18446744073709551615",
        "-1",
    ];
    let mut seed = 0x9E37_79B9_7F4A_7C15;
    for _ in 0..20_000 {
        let mut out = String::new();
        let mut rest = json.as_str();
        while let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
            let end = rest[start..]
                .find(|c: char| !c.is_ascii_digit())
                .map_or(rest.len(), |e| start + e);
            out.push_str(&rest[..start]);
            if noise(&mut seed).is_multiple_of(6) {
                out.push_str(values[(noise(&mut seed) % values.len() as u64) as usize]);
            } else {
                out.push_str(&rest[start..end]);
            }
            rest = &rest[end..];
        }
        out.push_str(rest);
        let _ = decode_model(
            &glb(&out, &triangle_bin()),
            Bundle::new(),
            Limits::default(),
        );
    }
}

/// Un personnage et ses mouvements, abîmés au hasard : les nombres du texte, puis les données.
#[test]
#[ignore]
fn damaged_skeletons_never_panic() {
    use engine_assets::mannequin::{mannequin_glb, mannequin_with_face_glb};
    let (mut seed, mut faces) = (0x51F1_5EED_CAFE_F00D, [0, 0]);
    for whole in [mannequin_glb(true), mannequin_with_face_glb(false)] {
        let found = damaged_skeletons(&whole, &mut seed, &mut faces);
        assert!(found.0 > 100 && found.1 > 100, "{found:?}");
    }
    assert!(faces[0] > 100 && faces[1] > 100, "{faces:?}");
}

/// Combien bougent encore, et combien sont devenus immobiles. `faces` : ceux qui ont gardé leur visage, et
/// ceux qui l'ont perdu.
fn damaged_skeletons(whole: &[u8], seed: &mut u64, faces: &mut [u32; 2]) -> (u32, u32) {
    let long = u32::from_le_bytes(whole[12..16].try_into().unwrap()) as usize;
    let (mut moving, mut still) = (0, 0);
    for round in 0..6_000 {
        let mut bytes = whole.to_vec();
        for _ in 0..1 + noise(seed) % 3 {
            if round % 2 == 0 {
                // Un chiffre du texte change : un numéro d'os, un parent, une longueur…
                let digits: Vec<usize> = (20..20 + long)
                    .filter(|&i| bytes[i].is_ascii_digit())
                    .collect();
                let i = digits[(noise(seed) % digits.len() as u64) as usize];
                bytes[i] = b'0' + (noise(seed) % 10) as u8;
            } else {
                damage(&mut bytes[28 + long..], seed);
            }
        }
        if let Ok(model) = decode_model(&bytes, Bundle::new(), Limits::default()) {
            faces[usize::from(model.face.is_none())] += 1;
            if let Some(face) = &model.face {
                let mut show = Show::default();
                show.moods[0] = 1.0;
                show.mouths[0] = 1.0;
                let weights = face.weights(&show).unwrap_or_default();
                for part in &model.parts {
                    let mut seen = 0;
                    if let Some(morph) = &part.morph {
                        morph.moved(&weights, |i, _, _| {
                            seen += usize::from(i < part.positions.len())
                        });
                        assert_eq!(seen, part.positions.len());
                    }
                }
            }
            match &model.skeleton {
                None => still += 1,
                Some(s) => {
                    moving += 1;
                    let rig = &s.rig;
                    for clip in &rig.clips {
                        let mut places = rig.rest();
                        clip.pose(clip.seconds * 0.4, &mut places);
                        assert_eq!(rig.palette(&rig.worlds(&places)).len(), rig.bones.len());
                    }
                    for part in &model.parts {
                        assert!(part.grips.is_empty() || part.grips.len() == part.positions.len());
                        for [bones, _] in &part.grips {
                            assert!(bones.iter().all(|&b| usize::from(b) < rig.bones.len()));
                        }
                    }
                }
            }
        }
    }
    (moving, still)
}

/// Images et sons abîmés, chargés par le magasin comme dans le moteur.
#[test]
#[ignore]
fn damaged_images_and_sounds_never_panic() {
    let samples = [
        png(16, 16),
        wav(8_000, 300),
        include_bytes!("data/photo.jpg").to_vec(),
        include_bytes!("data/la.ogg").to_vec(),
    ];
    let mut seed = 0x2545_F491_4F6C_DD1D;
    let mut assets = Assets::new(Limits::default());
    let mut now = {
        let mut t = 0.0;
        move || {
            t += 1.0;
            t
        }
    };
    for round in 0..20_000 {
        let mut bytes = samples[round % samples.len()].clone();
        damage(&mut bytes, &mut seed);
        if let Ok(id) = assets.load("x", bytes, Bundle::new()) {
            while assets.pending() > 0 {
                assets.pump(5.0, &mut now);
            }
            assets.remove(id);
        }
    }
}
