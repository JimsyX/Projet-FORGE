//! Jouer dans une carte : on marche sur ses sols, ses murs arrêtent, ses portes laissent passer.

use engine_map::{Map, Starter};
use glam::IVec3;

use super::*;
use crate::Scene;
use crate::editor::{BodyKind, ObjectKind};

fn hero(position: [i32; 3]) -> Object {
    Object {
        id: ObjectId(7),
        name: "Héros".into(),
        kind: ObjectKind::Cylinder,
        position: IVec3::from(position),
        yaw: 0,
        size: IVec3::new(700, 1750, 700),
        color: [200; 3],
        group: String::new(),
        body: BodyKind::Fixed,
        bounce: 0,
        matter: None,
        life: None,
        mood: None,
        alive: false,
        set: 0,
    }
}

fn setup() -> PlaySetup {
    PlaySetup {
        hero: Some(Hero {
            object: ObjectId(7),
            speed: 2000,
            turn: true,
        }),
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        gait: Some(Gait::Smooth),
        ..Default::default()
    }
}

fn walk(position: [i32; 3], input: (i32, i32), steps: u32) -> [i64; 3] {
    let doc = SceneDoc::from_objects(vec![hero(position)])
        .unwrap()
        .with_map(Some(Map::starter(Starter::Room)));
    let mut play = Play::new(&doc, &setup(), 0).unwrap();
    play.set_input(input.0, input.1);
    for _ in 0..steps {
        play.step();
    }
    (play.hero().unwrap().position / FINE).to_array()
}

#[test]
fn the_floor_carries_and_the_walls_stop() {
    // La pièce va de x = -4 à 4 et de z = -3 à 3 m ; la porte est devant, entre x = 0 et 1.
    assert_eq!(walk([-2000, 0, 0], (0, 0), 120), [-2000, 0, 0]);
    let [x, y, _] = walk([-2000, 0, 0], (-1, 0), 240);
    assert!((-3560..=-3540).contains(&x) && y == 0, "{x} {y}");
    let [_, _, z] = walk([-2000, 0, 0], (0, -1), 240);
    assert!((2540..=2560).contains(&z), "{z}");
}

#[test]
fn a_door_lets_a_character_out() {
    let [_, y, z] = walk([500, 0, 0], (0, -1), 120);
    assert!(z > 3000 && y <= 0, "{z} {y}");
}

#[test]
fn walls_are_neither_shown_twice_nor_touched_by_a_finger() {
    let doc = SceneDoc::from_objects(vec![hero([0, 0, 0])])
        .unwrap()
        .with_map(Some(Map::starter(Starter::Halls)));
    let mut play = Play::new(&doc, &setup(), 0).unwrap();
    let mut scene = Scene::new();
    let mut view = PlayView::new();
    view.sync(&play, &mut scene, &crate::editor::NoAssets, false);
    assert_eq!(view.entity_count(), 1);
    let down = |x: f32| Ray {
        origin: Vec3::new(x, 20.0, 0.0),
        direction: Vec3::NEG_Y,
    };
    assert_eq!(play.tap(&down(-1.9)), None);
    assert_eq!(play.tap(&down(0.0)), Some(ObjectId(7)));
}

#[test]
fn the_same_map_gives_the_same_game() {
    let print = || {
        let doc = SceneDoc::from_objects(vec![hero([500, 0, 0])])
            .unwrap()
            .with_map(Some(Map::starter(Starter::Home)));
        let mut play = Play::new(&doc, &setup(), 0).unwrap();
        for (dx, dy) in [(1, 0), (0, 1), (-1, -1), (0, -1)] {
            play.set_input(dx, dy);
            for _ in 0..90 {
                play.step();
            }
        }
        play.fingerprint()
    };
    assert_eq!(print(), print());
}

/// `cargo test --release -p engine-scene --lib mesure_carte -- --ignored --nocapture`
#[test]
#[ignore = "une mesure, pas un essai"]
fn mesure_carte() {
    use engine_map::{Cell, MapOp, Rect};
    let mut heavy = Map::default();
    let rect = |x0, z0, x1, z1| Rect {
        from: Cell { x: x0, z: z0 },
        to: Cell { x: x1, z: z1 },
    };
    heavy = heavy.with(MapOp::Room(rect(0, 0, 63, 63))).unwrap();
    'all: for z in 0..32 {
        for x in 0..32 {
            let at = rect(x * 2, z * 2, x * 2, z * 2);
            match heavy.with(MapOp::Block(at)) {
                Ok(m) => heavy = m,
                Err(_) => break 'all,
            }
        }
    }
    for (name, map) in [
        ("sans carte", None),
        ("logement", Some(Map::starter(Starter::Home))),
        ("la plus lourde", Some(heavy)),
    ] {
        let boxes = map.as_ref().map_or(0, |m| m.solids().len());
        let doc = SceneDoc::from_objects(vec![hero([1500, 0, 1500])])
            .unwrap()
            .with_map(map);
        let t = std::time::Instant::now();
        let mut play = Play::new(
            &doc,
            &PlaySetup {
                lively: true,
                ..setup()
            },
            0,
        )
        .unwrap();
        let start = t.elapsed();
        play.set_input(1, 0);
        let t = std::time::Instant::now();
        for _ in 0..600 {
            play.step();
        }
        println!(
            "{name} : {boxes} boîtes, départ {start:?}, un pas {:?}",
            t.elapsed() / 600
        );
    }
}
