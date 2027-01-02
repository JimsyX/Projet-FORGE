//! Choisir plusieurs objets, les lier, et dessiner la carte : autant d'étapes que l'on peut annuler.

use engine_map::{Cell, MapOp, Rect, Starter};

use super::*;

fn down(x: f32, z: f32) -> Ray {
    Ray {
        origin: Vec3::new(x, 20.0, z),
        direction: Vec3::NEG_Y,
    }
}

/// Une table et deux chaises, à un mètre de chaque côté.
fn table() -> (Editor, [ObjectId; 3]) {
    let mut e = Editor::new();
    let ids = [0, -1000, 1000].map(|x| e.add(ObjectKind::Cube, IVec3::new(x, 0, 0)).unwrap());
    (e, ids)
}

fn places(e: &Editor, ids: &[ObjectId]) -> Vec<(IVec3, i32, i32)> {
    (ids.iter())
        .map(|id| e.doc().get(*id).unwrap())
        .map(|o| (o.position, o.yaw, o.size.x))
        .collect()
}

#[test]
fn a_set_is_chosen_moved_turned_and_resized_together() {
    let (mut e, ids) = table();
    e.select(Some(ids[1]));
    assert!(!e.bind(true), "un ensemble a au moins deux objets");
    e.toggle(ids[0]);
    e.toggle(ids[2]);
    assert_eq!(e.chosen(), ids);
    assert!(e.bind(true));
    e.select(None);
    assert!(e.chosen().is_empty());

    // Glisser une chaise emmène la table : une seule étape.
    let before = places(&e, &ids);
    assert!(e.begin(ids[2], Tool::Move, &down(1.0, 0.0)));
    assert_eq!(e.chosen(), ids, "toucher un objet choisit son ensemble");
    e.drag(&down(1.0, 2.0));
    e.end();
    for ((now, ..), (old, ..)) in places(&e, &ids).iter().zip(&before) {
        assert_eq!(*now - *old, IVec3::new(0, 0, 2000));
    }
    e.undo();
    assert_eq!(places(&e, &ids), before);

    // Tourner la table d'un quart de tour : les chaises passent devant et derrière.
    assert!(e.begin(ids[0], Tool::Turn, &down(0.5, 0.0)));
    e.drag(&down(0.0, -0.5));
    e.end();
    let quarter = places(&e, &ids);
    assert_eq!(quarter[1].0, IVec3::new(0, 0, 1000));
    assert_eq!(quarter[2].0, IVec3::new(0, 0, -1000));
    assert!(quarter.iter().all(|p| p.1 == 90));
    e.undo();

    // Agrandir écarte aussi les objets.
    assert!(e.begin(ids[0], Tool::Resize, &down(0.5, 0.0)));
    assert!(e.resize_by(2.0));
    e.end();
    assert_eq!(places(&e, &ids)[2], (IVec3::new(2000, 0, 0), 0, 2000));
    e.undo();
    // Un geste abandonné remet tout le monde à sa place.
    e.begin(ids[0], Tool::Move, &down(0.0, 0.0));
    e.drag(&down(3.0, 3.0));
    e.cancel();
    assert_eq!(places(&e, &ids), before);
}

#[test]
fn copies_of_a_set_make_another_set_and_deleting_is_one_step() {
    let (mut e, ids) = table();
    for id in &ids[..2] {
        e.toggle(*id);
    }
    e.toggle(ids[2]);
    // `add` avait laissé la dernière chaise choisie : la retoucher l'a retirée.
    assert_eq!(e.chosen(), &ids[..2]);
    e.bind(true);
    e.toggle(ids[2]);
    assert!(e.duplicate_chosen().unwrap());
    assert_eq!((e.doc().len(), e.chosen().len()), (6, 3));
    let copies = e.chosen().to_vec();
    let set = |id: ObjectId| e.doc().get(id).unwrap().set;
    assert!(
        set(copies[0]) != 0 && set(copies[0]) == set(copies[1]) && set(copies[0]) != set(ids[0])
    );
    assert_eq!(set(copies[2]), 0);
    assert!(e.remove_chosen());
    assert_eq!((e.doc().len(), e.selection()), (3, None));
    e.undo();
    e.undo();
    assert_eq!(e.doc().len(), 3);
    // Séparer : chacun redevient libre.
    e.select(Some(ids[0]));
    assert!(e.bind(false));
    e.select(Some(ids[0]));
    assert_eq!(e.chosen(), [ids[0]]);
}

#[test]
fn nobody_moves_if_one_of_them_cannot() {
    let mut e = Editor::new();
    let a = e
        .add(ObjectKind::Cube, IVec3::new(MAX_POSITION_MM, 0, 0))
        .unwrap();
    let b = e.add(ObjectKind::Cube, IVec3::ZERO).unwrap();
    e.toggle(a);
    e.begin(b, Tool::Move, &down(0.0, 0.0));
    assert!(!e.drag(&down(2.0, 0.0)));
    assert!(e.drag(&down(-2.0, 0.0)));
    e.end();
    assert_eq!(places(&e, &[a])[0].0.x, MAX_POSITION_MM - 2000);
}

fn room(x1: u8) -> MapOp {
    MapOp::Room(Rect {
        from: Cell { x: 30, z: 30 },
        to: Cell { x: x1, z: 33 },
    })
}

#[test]
fn a_whole_stroke_on_the_map_is_one_step() {
    let mut e = Editor::new();
    for x in 30..36 {
        assert!(e.draw_map(room(x), true).unwrap());
    }
    // Revenir en arrière pendant le tracé rétrécit la pièce.
    assert!(e.draw_map(room(32), false).unwrap());
    let map = e.doc().map().unwrap().clone();
    assert_eq!(
        (map.at(32, 30), map.at(33, 30), map.rooms().len()),
        (1, 0, 1)
    );
    assert!(e.undo());
    assert!(e.doc().map().is_none() && !e.can_undo());
    assert!(e.redo());
    assert_eq!(e.doc().map(), Some(&map));

    // Un tracé abandonné ne laisse rien ; un ordre refusé non plus.
    e.draw_map(room(40), true).unwrap();
    assert!(e.cancel_map());
    assert_eq!(e.doc().map(), Some(&map));
    e.draw_map(room(40), true).unwrap();
    assert!(e.draw_map(MapOp::Height(1), false).is_err());
    assert_eq!(e.doc().map(), Some(&map));

    assert!(e.set_map(Some(Map::starter(Starter::Arena))));
    assert!(e.set_map(None));
    e.undo();
    assert_eq!(e.doc().map(), Some(&Map::starter(Starter::Arena)));
}
