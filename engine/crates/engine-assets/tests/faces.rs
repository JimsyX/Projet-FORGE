//! Le visage d'un modèle (14q-2) : ses expressions sont lues, seule la peau qui bouge est mise à part, et
//! un visage abîmé n'empêche jamais de charger le personnage.

mod common;

use engine_assets::mannequin::{mannequin_glb, mannequin_with_face_glb};
use engine_assets::{AlphaMode, Bundle, Limits, ModelData, decode_model};
use engine_core::face::{Mood, Mouth, Show};
use engine_core::human::HEAD;

fn load(bytes: &[u8]) -> ModelData {
    decode_model(bytes, Bundle::new(), Limits::default()).expect("le modèle se charge")
}

/// Le personnage, son texte changé.
fn changed(from: &str, to: &str) -> ModelData {
    let bytes = mannequin_with_face_glb(false);
    let long = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let json = String::from_utf8(bytes[20..20 + long].to_vec()).unwrap();
    assert!(json.contains(from), "{from} introuvable");
    load(&common::glb(
        &json.replacen(from, to, 1),
        &bytes[28 + long..],
    ))
}

#[test]
fn a_face_is_read_with_its_expressions_eyes_and_lashes() {
    let model = load(&mannequin_with_face_glb(false));
    let face = model.face.as_ref().expect("un visage");
    assert_eq!(model.stiff, None);
    assert!(face.shows(Mood::Joy) && face.talks() && face.blinks());
    // Il n'a rien pour la colère : elle ne montre rien, plutôt qu'une grimace au hasard.
    assert!(!face.shows(Mood::Angry));
    let rig = &model.skeleton.as_ref().unwrap().rig;
    let human = rig.human.as_ref().unwrap();
    assert_eq!(rig.eyes.len(), 2);
    for &eye in &rig.eyes {
        assert_eq!(usize::from(human.follows[usize::from(eye)]), HEAD);
    }
    // Les cils : une image découpée.
    let cut: Vec<_> = (model.materials.iter())
        .filter(|m| m.alpha != AlphaMode::Opaque)
        .collect();
    assert_eq!(cut.len(), 1);
    assert!(
        cut[0].base_color_image.is_some() && matches!(cut[0].alpha, AlphaMode::Mask(c) if c == 0.5)
    );
}

#[test]
fn only_the_skin_that_moves_is_set_apart() {
    let (plain, model) = (
        load(&mannequin_glb(false)),
        load(&mannequin_with_face_glb(false)),
    );
    assert!(plain.face.is_none() && plain.parts.iter().all(|p| p.morph.is_none()));
    // La peau est coupée en deux : ce qui bouge, et le reste. Rien ne manque.
    assert_eq!((plain.parts.len(), model.parts.len()), (4, 7));
    let count = |m: &ModelData, material: usize| -> usize {
        (m.parts.iter().filter(|p| p.material == Some(material)))
            .map(|p| p.indices.len())
            .sum()
    };
    assert_eq!(count(&plain, 0), count(&model, 0));
    let moving: Vec<_> = model.parts.iter().filter(|p| p.morph.is_some()).collect();
    assert_eq!(moving.len(), 1);
    let (own, all) = (moving[0], &plain.parts[0]);
    assert!(own.positions.len() * 2 < all.positions.len());
    assert!(own.grips.len() == own.positions.len() && own.normals.len() == own.positions.len());

    // Le sourire lève les coins de la bouche, et rien d'autre.
    let (face, morph) = (model.face.as_ref().unwrap(), own.morph.as_ref().unwrap());
    let mut show = Show::default();
    show.moods[Mood::Joy as usize] = 1.0;
    let weights = face.weights(&show).unwrap();
    let mut moved = 0;
    morph.moved(&weights, |i, p, n| {
        let from = own.positions[i];
        let long = n.iter().map(|v| v * v).sum::<f32>().sqrt();
        assert!((long - 1.0).abs() < 1e-4);
        if p != from {
            assert!(p[1] > from[1] && from[2] > 0.0, "{from:?} → {p:?}");
            moved += 1;
        }
    });
    assert!(moved >= 4, "{moved}");
    // La bouche s'ouvre vers le bas.
    let mut show = Show::default();
    show.mouths[Mouth::A as usize] = 1.0;
    let mut low = 0.0f32;
    morph.moved(&face.weights(&show).unwrap(), |i, p, _| {
        low = low.min(p[1] - own.positions[i][1]);
    });
    assert!(low < -0.008, "{low}");
}

#[test]
fn a_broken_face_leaves_the_character_whole() {
    let whole = load(&mannequin_glb(false));
    for (from, to) in [
        // Des noms inconnus, puis des noms qui n'en sont pas.
        (
            r#""targetNames":["jawOpen","mouthSmileLeft","mouthSmileRight","eyeBlinkLeft","eyeBlinkRight","browInnerUp"]"#,
            r#""targetNames":["Clé 1","gonflé"]"#,
        ),
        (r#""targetNames":["#, r#""targetNames":{},"autre":["#),
        (r#""targetNames":["#, r#""autre":["#),
        // Trop de points, des points ailleurs, une vue trop courte, un mauvais type.
        (r#""sparse":{"count":"#, r#""sparse":{"count":9"#),
        (
            r#""componentType":5123},"values""#,
            r#""componentType":5125},"values""#,
        ),
        (r#""type":"VEC3","sparse""#, r#""type":"VEC2","sparse""#),
        (
            r#"{"componentType":5126,"count":"#,
            r#"{"componentType":5126,"count":1"#,
        ),
    ] {
        let model = changed(from, to);
        assert!(model.face.is_none(), "{to}");
        assert!(model.parts.iter().all(|p| p.morph.is_none()), "{to}");
        // Il marche encore, et rien ne manque à sa peau.
        assert_eq!(model.stiff, None, "{to}");
        assert!(model.skeleton.is_some());
        let skin = |m: &ModelData| -> usize {
            (m.parts.iter().filter(|p| p.material == Some(0)))
                .map(|p| p.indices.len())
                .sum()
        };
        assert_eq!(skin(&model), skin(&whole), "{to}");
    }
}
