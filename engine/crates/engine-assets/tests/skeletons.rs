//! Squelettes et mouvements (14q) : lecture juste, et un fichier abîmé reste un modèle immobile.

mod common;

use engine_assets::mannequin::mannequin_glb;
use engine_assets::{AlphaMode, Bundle, Limits, ModelData, decode_model};
use engine_core::face::{MOODS, MOUTHS, Show};
use engine_core::frame::Bend;
use engine_core::glam::{Affine3A, Quat, Vec3};
use engine_core::human::{FOOT, HAND, HEAD, PARTS, THIGH, part};
use engine_core::rig::{Role, from_rows};

fn load(bytes: &[u8]) -> ModelData {
    decode_model(bytes, Bundle::new(), Limits::default()).expect("le modèle se charge")
}

/// Le texte et les données d'un GLB, pour les abîmer.
fn split(bytes: &[u8]) -> (String, Vec<u8>) {
    let long = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let json = String::from_utf8(bytes[20..20 + long].to_vec()).unwrap();
    (json, bytes[28 + long..].to_vec())
}

fn changed(moves: bool, from: &str, to: &str) -> ModelData {
    let (json, bin) = split(&mannequin_glb(moves));
    assert!(json.contains(from), "{from} introuvable");
    load(&common::glb(&json.replacen(from, to, 1), &bin))
}

#[test]
fn a_skinned_human_stands_with_its_arms_down() {
    let model = load(&mannequin_glb(false));
    assert_eq!(model.stiff, None);
    let skeleton = model.skeleton.as_ref().expect("un squelette");
    assert!(model.lively() && skeleton.rig.clips.is_empty());
    let human = skeleton.rig.human.as_ref().expect("un corps humain");
    // Immobile, le modèle reste tel que le fichier le range : les bras écartés.
    assert!((model.bounds.size() - Vec3::new(1.76, 1.78, 0.28)).length() < 0.05);
    // Debout : aussi grand, bien plus étroit.
    let size = skeleton.bounds.size();
    assert!((size.y - model.bounds.size().y).abs() < 0.01, "{size}");
    assert!(size.x < 0.62, "{size}");
    // Les pieds sont au sol, le talon derrière la cheville et les orteils devant.
    for (left, sole) in [true, false].into_iter().zip(human.soles) {
        let ankle = human.pivots[part(FOOT, left)];
        assert!(sole[0].y.abs() < 0.03 && sole[0].z < ankle.z && sole[1].z > ankle.z + 0.1);
        assert!((sole[0].x - ankle.x).abs() < 0.02, "{sole:?} {ankle}");
    }
    // Chaque sommet est tenu, et ses forces font 255.
    for instance in &model.instances {
        let part = &model.parts[instance.part];
        assert_eq!(instance.bend, Bend::Skin);
        assert_eq!(part.grips.len(), part.positions.len());
        for [bones, weights] in &part.grips {
            assert_eq!(weights.iter().map(|&w| u32::from(w)).sum::<u32>(), 255);
            assert!(
                bones
                    .iter()
                    .all(|&b| usize::from(b) < skeleton.rig.bones.len())
            );
        }
    }
    assert_eq!(skeleton.standing.len(), skeleton.rig.bones.len());
}

#[test]
fn movements_are_read_by_name_and_walk_on_the_spot() {
    let model = load(&mannequin_glb(true));
    let rig = &model.skeleton.as_ref().unwrap().rig;
    let names: Vec<_> = rig
        .clips
        .iter()
        .map(|c| (c.name.as_str(), c.role))
        .collect();
    assert_eq!(
        names,
        [
            ("Idle", Some(Role::Idle)),
            ("Walk", Some(Role::Walk)),
            ("Danse", None)
        ]
    );
    let walk = rig.clip_for(Role::Walk).unwrap();
    assert_eq!(walk.seconds, 1.0);
    let at = |t: f32| {
        let mut places = rig.rest();
        walk.pose(t, &mut places);
        let worlds = rig.worlds(&places);
        let of = |name: usize| {
            let j = rig.human.as_ref().unwrap();
            let slot = j.follows.iter().position(|&p| usize::from(p) == name);
            Vec3::from(worlds[slot.unwrap()].translation)
        };
        (of(HEAD), of(part(FOOT, true)), of(part(HAND, true)))
    };
    let ((head, foot, hand), (end, ..)) = (at(0.0), at(1.0));
    assert!((head - end).length() < 1e-4, "il avance : {head} {end}");
    assert!((foot.z - at(0.5).1.z).abs() > 0.5, "la jambe se balance");
    assert!(hand.y < 1.1, "les bras sont baissés : {hand}");
}

#[test]
fn a_raised_leg_bends_the_skin_and_leaves_the_rest() {
    let model = load(&mannequin_glb(false));
    let skeleton = model.skeleton.as_ref().unwrap();
    let human = skeleton.rig.human.as_ref().unwrap();
    let mut turns = [Quat::IDENTITY; PARTS];
    turns[part(THIGH, true)] = Quat::from_rotation_x(-1.0);
    let moved = human.moved(&turns, Vec3::ZERO);
    let place = |raised: bool| -> Vec<Vec3> {
        let palette: Vec<Affine3A> = (skeleton.rig.bones.iter().zip(skeleton.standing.iter()))
            .map(|(bone, stand)| {
                let own = from_rows(stand);
                let part = usize::from(human.follows[usize::from(bone.joint)]);
                if raised { moved[part] * own } else { own }
            })
            .collect();
        (model.parts.iter())
            .flat_map(|p| p.positions.iter().zip(&p.grips))
            .map(|(p, [bones, weights])| {
                (bones.iter().zip(weights))
                    .map(|(b, w)| {
                        let at = palette[usize::from(*b)].transform_point3((*p).into());
                        at * f32::from(*w) / 255.0
                    })
                    .sum()
            })
            .collect()
    };
    let (still, raised) = (place(false), place(true));
    let gone: Vec<bool> = (still.iter().zip(&raised))
        .map(|(a, b)| (*a - *b).length() > 1e-4)
        .collect();
    for (at, gone) in still.iter().zip(&gone) {
        if at.x < 0.0 || at.y > 1.05 {
            assert!(!gone, "ce point ne devait pas bouger : {at}");
        }
        if at.x > 0.05 && at.y < 0.6 {
            assert!(gone, "ce point devait suivre la jambe : {at}");
        }
    }
}

#[test]
fn a_weapon_is_carried_by_the_hand() {
    // Un second objet, rigide, accroché à la main droite.
    let (json, mut bin) = split(&mannequin_glb(false));
    let at = bin.len();
    for v in [[0.0f32, 0.0, 0.0], [0.1, 0.0, 0.0], [0.0, 0.0, 0.6]] {
        bin.extend(v.iter().flat_map(|c| c.to_le_bytes()));
    }
    let n = json.matches(r#"{"buffer":0"#).count();
    let mut json = json;
    for (from, to) in [
        (
            r#""name":"mixamorig:RightHand","#.to_string(),
            r#""name":"mixamorig:RightHand","mesh":1,"#.to_string(),
        ),
        (
            r#""material":3}]}]"#.into(),
            format!(r#""material":3}}]}},{{"primitives":[{{"attributes":{{"POSITION":{n}}}}}]}}]"#),
        ),
        (
            r#"],"bufferViews""#.into(),
            format!(
                r#",{{"bufferView":{n},"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[0.1,0,0.6]}}],"bufferViews""#
            ),
        ),
        (
            r#"],"buffers""#.into(),
            format!(r#",{{"buffer":0,"byteOffset":{at},"byteLength":36}}],"buffers""#),
        ),
        (
            format!(r#""buffers":[{{"byteLength":{at}"#),
            format!(r#""buffers":[{{"byteLength":{}"#, bin.len()),
        ),
    ] {
        assert!(json.contains(&from), "{from} introuvable");
        json = json.replacen(&from, &to, 1);
    }
    let model = load(&common::glb(&json, &bin));
    let skeleton = model.skeleton.as_ref().expect("un squelette");
    let sword = (model.instances.iter())
        .find(|i| i.bend != Bend::Skin)
        .unwrap();
    let Bend::Carried(bone) = sword.bend else {
        panic!("{:?}", sword.bend)
    };
    // Dans le fichier, au bout du bras écarté ; debout, contre la cuisse.
    let still = sword.transform.w_axis.truncate();
    assert!(
        (still - Vec3::new(-0.69, 1.42, 0.0)).length() < 1e-4,
        "{still}"
    );
    let hand = from_rows(&skeleton.standing[usize::from(bone)]).transform_point3(still);
    let human = skeleton.rig.human.as_ref().unwrap();
    assert!(
        (hand - human.pivots[part(HAND, false)]).length() < 1e-3,
        "{hand}"
    );
}

#[test]
fn a_damaged_skeleton_leaves_a_still_model() {
    for (what, from, to) in [
        ("os inexistant", r#""joints":[2, 3, 4, 5"#, r#""joints":[2"#),
        (
            "deux parents",
            r#""children":[1,2]"#,
            r#""children":[1,2,4]"#,
        ),
        ("places d'origine", r#""type":"MAT4""#, r#""type":"VEC4""#),
        (
            "os illisibles",
            r#""componentType":5121"#,
            r#""componentType":5120"#,
        ),
    ] {
        let model = changed(false, from, to);
        assert!(model.skeleton.is_none() && model.stiff.is_some(), "{what}");
        assert_eq!(model.instances.len(), 4, "{what}");
        assert!(model.instances.iter().all(|i| i.bend == Bend::Stiff));
        assert!(model.parts.iter().all(|p| p.grips.is_empty()));
    }
    // Un mouvement qui vise un os inexistant, ou une sorte de mouvement inconnue.
    for (from, to) in [
        (r#""target":{"node":2,"#, r#""target":{"node":99,"#),
        ("rotation\"}", "rot\"}"),
    ] {
        let model = changed(true, from, to);
        assert!(model.skeleton.is_none() && model.stiff.is_some(), "{to}");
    }
    // Un modèle dont rien ne peut bouger n'a pas de squelette, et ce n'est pas une panne.
    let (json, bin) = split(&mannequin_glb(false));
    let model = load(&common::glb(&json.replace("Leg", "Zed"), &bin));
    assert!(model.skeleton.is_none() && model.stiff.is_none());
}

/// Le mannequin des essais du navigateur et du téléphone (`tests/data/mannequin.glb`) est celui d'ici : même
/// corps, mêmes os, mêmes mouvements. `FORGE_MANNEQUIN=1` l'écrit.
#[test]
fn the_browser_tests_use_this_mannequin() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data/mannequin.glb");
    if std::env::var_os("FORGE_MANNEQUIN").is_some() {
        std::fs::write(path, mannequin_glb(true)).unwrap();
    }
    let [file, here] = [std::fs::read(path).unwrap(), mannequin_glb(true)].map(|b| load(&b));
    let facts = |m: &ModelData| {
        let rig = &m.skeleton.as_ref().unwrap().rig;
        let clips: Vec<_> = (rig.clips.iter())
            .map(|c| (c.name.clone(), c.tracks.len()))
            .collect();
        (rig.bones.len(), rig.human.is_some(), clips, m.triangles())
    };
    assert_eq!(facts(&file), facts(&here));
    assert!((file.bounds.size() - here.bounds.size()).length() < 1e-4);
}

/// Les personnages rangés dans Forge se chargent, tiennent debout, et leur visage sait tout faire.
#[test]
fn the_ready_humans_load() {
    let folder = "/../../../apps/forge-web/src/views/engine/humans/";
    for (name, tall) in [("lea", 1.5..1.7), ("malik", 1.7..1.9)] {
        let path = format!("{}{folder}{name}.glb", env!("CARGO_MANIFEST_DIR"));
        let model = load(&std::fs::read(path).unwrap());
        assert_eq!(model.stiff, None, "{name}");
        let skeleton = model.skeleton.as_ref().unwrap();
        assert!(skeleton.rig.human.is_some() && skeleton.rig.clips.is_empty());
        assert_eq!(skeleton.rig.eyes.len(), 2, "{name} regarde");
        let size = skeleton.bounds.size();
        assert!(tall.contains(&size.y) && size.x < 0.8, "{name} {size}");
        // Cils, sourcils et cheveux sont découpés ; chaque humeur, chaque son et les paupières bougent.
        let cut = (model.materials.iter()).filter(|m| matches!(m.alpha, AlphaMode::Mask(_)));
        assert!(cut.count() >= 3, "{name}");
        let face = model.face.as_ref().expect("un visage");
        assert_eq!(face.names.len(), 25, "{name}");
        let shows = (0..MOODS + MOUTHS + 1).map(|i| {
            let mut show = Show::default();
            match i {
                0..MOODS => show.moods[i] = 1.0,
                _ if i < MOODS + MOUTHS => show.mouths[i - MOODS] = 1.0,
                _ => show.lids = 1.0,
            }
            show
        });
        for show in shows {
            assert!(face.weights(&show).is_some(), "{name} {show:?}");
        }
    }
}
