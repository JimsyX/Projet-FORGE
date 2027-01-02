use super::*;
use crate::Scene;
use engine_core::camera::{Camera, Projection};
use glam::Vec2;

/// Un rayon qui descend verticalement sur le point (x, z) du sol, en mètres.
fn down(x: f32, z: f32) -> Ray {
    Ray {
        origin: Vec3::new(x, 20.0, z),
        direction: Vec3::NEG_Y,
    }
}

/// Un rayon horizontal, de face (vers -z), qui passe à la hauteur `y`.
fn front(x: f32, y: f32) -> Ray {
    Ray {
        origin: Vec3::new(x, y, 20.0),
        direction: Vec3::NEG_Z,
    }
}

fn with_cube() -> (Editor, ObjectId) {
    let mut e = Editor::new();
    let id = e.add(ObjectKind::Cube, IVec3::ZERO).unwrap();
    (e, id)
}

fn obj(e: &Editor, id: ObjectId) -> Object {
    e.doc().get(id).unwrap().clone()
}

#[test]
fn adding_selects_and_can_be_undone_and_redone() {
    let mut e = Editor::new();
    assert!(!e.can_undo());
    let id = e.add(ObjectKind::Sphere, IVec3::new(1234, 0, -56)).unwrap();
    assert_eq!(e.selection(), Some(id));
    let o = obj(&e, id);
    assert_eq!(o.position, IVec3::new(1200, 0, -100), "aimanté à 10 cm");
    assert_eq!(o.name, "Sphère");
    assert_eq!(o.size, IVec3::splat(1000));
    assert!(e.undo());
    assert!(e.doc().is_empty());
    assert_eq!(e.selection(), None, "l'objet n'existe plus");
    assert!(e.redo());
    assert_eq!(obj(&e, id), o);
    assert!(!e.redo(), "rien de plus à refaire");
    // Une nouvelle étape efface ce qui pouvait être refait.
    e.undo();
    e.add(ObjectKind::Cube, IVec3::ZERO).unwrap();
    assert!(!e.can_redo());
}

#[test]
fn moving_on_the_floor_snaps_to_the_grid_and_is_one_step() {
    let (mut e, id) = with_cube();
    assert!(e.begin(id, Tool::Move, &down(0.2, 0.1)));
    for i in 1..=30 {
        e.drag(&down(0.2 + i as f32 * 0.05, 0.1 - i as f32 * 0.02));
    }
    assert!(e.end());
    // 1,5 m vers x et -0,6 m vers z, aimanté.
    assert_eq!(obj(&e, id).position, IVec3::new(1500, 0, -600));
    assert!(e.undo(), "tout le glissement est une seule étape");
    assert_eq!(obj(&e, id).position, IVec3::ZERO);
    assert_eq!(e.undo.len(), 1, "reste l'ajout");
}

#[test]
fn without_snapping_positions_are_to_the_millimeter() {
    let (mut e, id) = with_cube();
    e.set_snap(false);
    e.begin(id, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(0.1234, -0.0567));
    e.end();
    assert_eq!(obj(&e, id).position, IVec3::new(123, 0, -57));
}

#[test]
fn lifting_turning_and_resizing() {
    let (mut e, id) = with_cube();
    // Hauteur : on vise le cube de face et on monte de 0,74 m → 0,7 m.
    e.begin(id, Tool::Lift, &front(0.0, 0.5));
    e.drag(&front(0.0, 1.24));
    e.end();
    assert_eq!(obj(&e, id).position.y, 700);
    // On ne passe pas sous le sol.
    e.begin(id, Tool::Lift, &front(0.0, 1.0));
    e.drag(&front(0.0, -5.0));
    e.end();
    assert_eq!(obj(&e, id).position.y, 0);

    // Tourner : on saisit le sol à droite du cube (angle 0), puis on va vers -z (90°).
    e.begin(id, Tool::Turn, &down(1.0, 0.0));
    e.drag(&down(0.1, -1.0));
    e.end();
    // atan2 : vers -z à partir de +x, c'est +84° environ → 90° avec les pas de 15°.
    assert_eq!(obj(&e, id).yaw, 90);
    e.begin(id, Tool::Turn, &down(1.0, 0.0));
    e.drag(&down(0.0, 1.0));
    e.end();
    assert_eq!(obj(&e, id).yaw, 0, "un quart de tour dans l'autre sens");
    e.begin(id, Tool::Turn, &down(1.0, 0.0));
    e.drag(&down(1.0, 0.27)); // −15°
    e.end();
    assert_eq!(obj(&e, id).yaw, 345, "les angles restent de 0 à 359");

    // Agrandir : saisi à 1 m du centre, relâché à 1,52 m → ×1,5.
    e.begin(id, Tool::Resize, &down(1.0, 0.0));
    e.drag(&down(1.52, 0.0));
    e.end();
    assert_eq!(obj(&e, id).size, IVec3::splat(1500));
    // Pincement : ×0,333 → ×0,3 avec les pas de 10 %.
    e.begin(id, Tool::Resize, &down(0.0, 0.0));
    e.resize_by(0.333);
    e.end();
    assert_eq!(
        obj(&e, id).size,
        IVec3::splat(450),
        "compté depuis le début du geste"
    );
    // Les tailles restent dans les limites, en gardant les proportions.
    e.begin(id, Tool::Resize, &down(0.0, 0.0));
    e.resize_by(1e9);
    e.end();
    assert_eq!(obj(&e, id).size, IVec3::splat(MAX_SIZE_MM));
    assert_eq!(e.undo.len(), 9, "l'ajout et huit gestes");
}

#[test]
fn a_gesture_that_does_not_move_is_not_a_step_and_cancel_restores() {
    let (mut e, id) = with_cube();
    e.begin(id, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(0.01, 0.01)); // moins d'un demi-pas de grille
    assert!(!e.end());
    assert_eq!(e.undo.len(), 1, "seulement l'ajout");
    e.begin(id, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(3.0, 0.0));
    assert_eq!(obj(&e, id).position.x, 3000, "visible pendant le geste");
    assert!(e.cancel());
    assert_eq!(obj(&e, id).position, IVec3::ZERO);
    assert_eq!(e.undo.len(), 1);
    // Un geste sur un objet inconnu ne commence pas.
    assert!(!e.begin(ObjectId(99), Tool::Move, &down(0.0, 0.0)));
    assert!(!e.drag(&down(1.0, 1.0)));
}

#[test]
fn another_order_finishes_the_gesture_first() {
    let (mut e, id) = with_cube();
    e.begin(id, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(2.0, 0.0));
    assert!(e.undo(), "le glissement est d'abord noté, puis annulé");
    assert_eq!(obj(&e, id).position, IVec3::ZERO);
    assert!(!e.in_gesture());
}

#[test]
fn duplicate_update_and_remove() {
    let (mut e, id) = with_cube();
    let copy = e.duplicate(id).unwrap();
    assert_ne!(copy, id);
    assert_eq!(obj(&e, copy).position.x, DUPLICATE_OFFSET_MM);
    assert_eq!(e.selection(), Some(copy));
    let mut o = obj(&e, id);
    o.name = "Table".into();
    o.color = [10, 20, 30];
    e.update(o.clone()).unwrap();
    assert_eq!(obj(&e, id), o);
    let mut bad = o.clone();
    bad.size.x = 0;
    assert_eq!(e.update(bad), Err(DocError::InvalidSize));
    assert_eq!(obj(&e, id), o, "un refus ne change rien");
    e.remove(id).unwrap();
    assert!(e.doc().get(id).is_none());
    assert_eq!(e.remove(id), Err(DocError::UnknownObject));
    e.undo();
    assert_eq!(obj(&e, id), o);
    assert_eq!(e.duplicate(ObjectId(77)), Err(DocError::UnknownObject));
}

#[test]
fn the_history_forgets_the_oldest_steps() {
    let mut e = Editor::new();
    for i in 0..MAX_HISTORY + 20 {
        e.add(ObjectKind::Cube, IVec3::new(i as i32 * 100, 0, 0))
            .unwrap();
    }
    let mut undone = 0;
    while e.undo() {
        undone += 1;
    }
    assert_eq!(undone, MAX_HISTORY);
    assert_eq!(e.doc().len(), 20);
}

#[test]
fn the_document_has_a_limit() {
    let objects: Vec<Object> = (0..MAX_OBJECTS as u32)
        .map(|i| Object {
            id: ObjectId(i),
            name: "c".into(),
            kind: ObjectKind::Cube,
            position: IVec3::ZERO,
            yaw: 0,
            size: IVec3::splat(100),
            color: [0; 3],
            group: String::new(),
            body: BodyKind::Fixed,
            bounce: 0,
            matter: None,
            life: None,
            mood: None,
            alive: false,
            set: 0,
        })
        .collect();
    let mut e = Editor::new();
    e.load(SceneDoc::from_objects(objects).unwrap());
    assert_eq!(
        e.add(ObjectKind::Cube, IVec3::ZERO),
        Err(DocError::TooManyObjects)
    );
    assert!(!e.can_undo(), "un document ouvert repart sans historique");
}

/// Petit générateur pseudo-aléatoire, toujours le même (les essais se rejouent à l'identique).
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn coord(&mut self) -> f32 {
        (self.below(8001) as f32 - 4000.0) / 1000.0
    }
}

fn random_order(e: &mut Editor, rng: &mut Rng) {
    let ids: Vec<ObjectId> = e.doc().objects().iter().map(|o| o.id).collect();
    let some = |rng: &mut Rng| {
        ids.get(rng.below(ids.len().max(1) as u64) as usize)
            .copied()
    };
    match rng.below(9) {
        0 | 1 => {
            let kind = [
                ObjectKind::Cube,
                ObjectKind::Sphere,
                ObjectKind::Cylinder,
                ObjectKind::Plane,
            ][rng.below(4) as usize]
                .clone();
            let at = IVec3::new(
                rng.below(4000) as i32 - 2000,
                0,
                rng.below(4000) as i32 - 2000,
            );
            let _ = e.add(kind, at);
        }
        2 => {
            if let Some(id) = some(rng) {
                let _ = e.remove(id);
            }
        }
        3 => {
            if let Some(id) = some(rng) {
                let _ = e.duplicate(id);
            }
        }
        4 | 5 => {
            if let Some(id) = some(rng) {
                let tool =
                    [Tool::Move, Tool::Lift, Tool::Turn, Tool::Resize][rng.below(4) as usize];
                let (x, z) = (rng.coord(), rng.coord());
                let ray = if tool == Tool::Lift {
                    front(x, 0.5)
                } else {
                    down(x, z)
                };
                e.begin(id, tool, &ray);
                for _ in 0..rng.below(5) {
                    let (x, z) = (rng.coord(), rng.coord());
                    let ray = if tool == Tool::Lift {
                        front(x, z.abs())
                    } else {
                        down(x, z)
                    };
                    e.drag(&ray);
                }
                if rng.below(4) == 0 {
                    e.cancel();
                } else {
                    e.end();
                }
            }
        }
        6 => {
            if let Some(id) = some(rng) {
                let mut o = e.doc().get(id).unwrap().clone();
                o.color = [rng.below(256) as u8, 7, 9];
                o.yaw = rng.below(360) as i32;
                let _ = e.update(o);
            }
        }
        7 => e.set_snap(rng.below(2) == 0),
        _ => {
            e.select(some(rng));
        }
    }
}

#[test]
fn any_orders_then_as_many_undos_give_back_the_start() {
    for seed in 1..=60u64 {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut e = Editor::new();
        for _ in 0..rng.below(6) {
            random_order(&mut e, &mut rng);
        }
        let start = e.doc().clone();
        let steps_before = e.undo.len();
        for _ in 0..80 {
            random_order(&mut e, &mut rng);
        }
        let end = e.doc().clone();
        for d in e.doc().objects() {
            assert_eq!(d.validate(), Ok(()), "seed {seed} : {d:?}");
        }
        let added = e.undo.len() - steps_before;
        for _ in 0..added {
            assert!(e.undo());
        }
        assert_eq!(e.doc().objects(), start.objects(), "seed {seed}");
        for _ in 0..added {
            assert!(e.redo());
        }
        assert_eq!(
            e.doc().objects(),
            end.objects(),
            "seed {seed} : refaire tout redonne la fin"
        );
    }
}

fn camera() -> Camera {
    Camera::new(
        Vec3::new(0.0, 6.0, 8.0),
        Vec3::ZERO,
        Projection::perspective(45.0),
    )
}

#[test]
fn the_same_world_gesture_on_two_screens_gives_the_same_document() {
    // Deux écrans (ordinateur en largeur, téléphone en hauteur) : on vise les mêmes points de
    // la scène, chacun avec ses propres coordonnées d'écran.
    let run = |aspect: f32| {
        let cam = camera();
        let ray_to = |p: Vec3| cam.ray(cam.project(p, aspect).unwrap(), aspect).unwrap();
        let mut e = Editor::new();
        let id = e
            .add(
                ObjectKind::Cube,
                e.floor_point(&cam.ray(Vec2::ZERO, aspect).unwrap()),
            )
            .unwrap();
        e.begin(id, Tool::Move, &ray_to(Vec3::new(0.0, 0.0, 0.0)));
        e.drag(&ray_to(Vec3::new(0.8, 0.0, 0.2)));
        e.drag(&ray_to(Vec3::new(1.52, 0.0, -0.98)));
        e.end();
        e.begin(id, Tool::Turn, &ray_to(Vec3::new(2.5, 0.0, -1.0)));
        e.drag(&ray_to(Vec3::new(1.5, 0.0, -2.0)));
        e.end();
        e.add(ObjectKind::Cylinder, IVec3::new(-1000, 0, 0))
            .unwrap();
        e.doc().clone()
    };
    let desktop = run(16.0 / 9.0);
    let phone = run(9.0 / 19.5);
    assert_eq!(desktop, phone);
    let cube = &desktop.objects()[0];
    assert_eq!(cube.position, IVec3::new(1500, 0, -1000));
    assert_eq!(cube.yaw, 90);
}

#[test]
fn picking_through_the_camera_finds_what_is_under_the_finger() {
    let cam = camera();
    let mut e = Editor::new();
    let a = e.add(ObjectKind::Cube, IVec3::new(-1500, 0, 0)).unwrap();
    let b = e.add(ObjectKind::Sphere, IVec3::new(1500, 0, 0)).unwrap();
    for (p, want) in [
        (Vec3::new(-1.5, 0.5, 0.0), Some(a)),
        (Vec3::new(1.5, 0.5, 0.0), Some(b)),
        (Vec3::new(0.0, 0.0, 0.0), None),
    ] {
        let ray = cam.ray(cam.project(p, 1.5).unwrap(), 1.5).unwrap();
        assert_eq!(e.pick(&ray), want, "{p:?}");
    }
    // Le point de pose au centre de l'écran est le point du sol regardé.
    assert_eq!(
        e.floor_point(&cam.ray(Vec2::ZERO, 1.5).unwrap()),
        IVec3::ZERO
    );
    let sky = Ray {
        origin: Vec3::Y,
        direction: Vec3::Y,
    };
    assert_eq!(e.floor_point(&sky), IVec3::ZERO);
}

struct OneModel(Vec<engine_core::frame::ModelPiece>);

impl AssetSource for OneModel {
    fn shape(&self, key: &str) -> Option<AssetShape<'_>> {
        (key == "maison").then(|| AssetShape {
            pieces: &self.0,
            min: Vec3::new(-2.0, 1.0, -1.0),
            max: Vec3::new(2.0, 3.0, 1.0),
            rig: None,
            face: None,
        })
    }
}

#[test]
fn the_view_follows_the_document_and_the_selection() {
    let mut scene = Scene::new();
    let mut view = EditorView::new();
    let (mut e, cube) = with_cube();
    let house = e
        .add(
            ObjectKind::Asset {
                key: "maison".into(),
            },
            IVec3::new(2000, 0, 0),
        )
        .unwrap();
    let piece = |id| engine_core::frame::ModelPiece {
        mesh: engine_core::frame::MeshId(id),
        material: engine_core::frame::MaterialData::default(),
        transform: glam::Mat4::IDENTITY,
        limb: None,
        bend: Default::default(),
        morph: false,
    };
    // D'abord sans le modèle : une boîte grise le remplace.
    view.sync(&e, &mut scene, &NoAssets, false);
    assert_eq!(scene.len(), 2);
    let model = OneModel(vec![piece(1), piece(2)]);
    view.sync(&e, &mut scene, &model, true);
    assert_eq!(scene.len(), 3, "le cube et les deux morceaux de la maison");
    assert_eq!(view.entities(house).len(), 2);

    let mut frame = engine_core::frame::FrameData::default();
    scene.frame(&mut frame);
    assert_eq!(
        frame.outlined.len(),
        2,
        "la maison, choisie en dernier, est entourée"
    );
    // Le morceau va de la boîte du modèle à la place de l'objet : 1 m de haut, posé au sol.
    let m = frame.outlined[0].model;
    let top = m.transform_point3(Vec3::new(0.0, 3.0, 0.0));
    assert!((top - Vec3::new(2.0, 1.0, 0.0)).length() < 1e-4, "{top:?}");

    e.select(Some(cube));
    e.begin(cube, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(-1.0, 0.0));
    view.sync(&e, &mut scene, &model, false);
    scene.frame(&mut frame);
    assert_eq!(frame.outlined.len(), 1);
    assert!(
        (frame.outlined[0].model.w_axis.x + 1.0).abs() < 1e-5,
        "le cube a suivi"
    );
    assert!(
        (frame.outlined[0].model.w_axis.y - 0.5).abs() < 1e-5,
        "posé sur le sol"
    );
    e.end();

    e.remove(house).unwrap();
    view.sync(&e, &mut scene, &model, false);
    assert_eq!(scene.len(), 1);
    view.clear(&mut scene);
    assert!(scene.is_empty());
}

#[test]
fn a_matter_covers_the_whole_object() {
    use engine_core::matter::{Matter, MatterKind};
    let mut scene = Scene::new();
    let mut view = EditorView::new();
    let (mut e, cube) = with_cube();
    let house = e
        .add(
            ObjectKind::Asset {
                key: "maison".into(),
            },
            IVec3::new(2000, 0, 0),
        )
        .unwrap();
    let brown = Vec3::new(0.3, 0.2, 0.1);
    let model = OneModel(vec![engine_core::frame::ModelPiece {
        mesh: engine_core::frame::MeshId(1),
        material: engine_core::frame::MaterialData {
            color: brown,
            texture: Some(engine_core::frame::TextureId(4)),
            ..Default::default()
        },
        transform: glam::Mat4::IDENTITY,
        limb: None,
        bend: Default::default(),
        morph: false,
    }]);
    let mut materials = |e: &Editor| {
        view.sync(e, &mut scene, &model, false);
        let mut frame = engine_core::frame::FrameData::default();
        scene.frame(&mut frame);
        let mut all: Vec<_> = frame.items.iter().map(|i| i.material).collect();
        all.sort_by_key(|m| m.texture.is_some() || m.color == brown);
        all
    };
    assert!(materials(&e).iter().all(|m| m.matter.is_none()));

    let mut put = |id, kind| {
        let matter = Matter::new(kind, [10, 20, 30]);
        let mut o = obj(&e, id);
        o.matter = matter;
        e.update(o).unwrap();
        (matter, materials(&e))
    };
    let (water, seen) = put(cube, MatterKind::Water);
    assert_eq!(seen.iter().filter(|m| m.matter == water).count(), 1);
    // Un métal garde les couleurs et l'image du modèle ; la lave les remplace.
    let (metal, seen) = put(house, MatterKind::Metal);
    let piece = seen.iter().find(|m| m.matter == metal).unwrap();
    assert!(piece.texture.is_some() && piece.color == brown);
    let (lava, seen) = put(house, MatterKind::Lava);
    let piece = seen.iter().find(|m| m.matter == lava).unwrap();
    assert!(piece.texture.is_none() && piece.color == Vec3::ONE);
    // C'est un geste comme un autre : il s'annule.
    e.undo();
    assert_eq!(obj(&e, house).matter, metal);
}

#[test]
fn new_objects_are_placed_beside_the_ones_already_there() {
    let mut e = Editor::new();
    let cube = IVec3::new(1000, 0, 0);
    // Place libre : rien ne bouge.
    assert_eq!(e.free_spot(cube, IVec3::splat(1000)), cube);
    e.add(ObjectKind::Cube, cube).unwrap();
    // Occupée : le nouvel objet va à côté (d'abord vers la droite), sans toucher le premier.
    let next = e.free_spot(cube, IVec3::splat(1000));
    assert_eq!(next, IVec3::new(2200, 0, 0));
    e.add(ObjectKind::Sphere, next).unwrap();
    let third = e.free_spot(cube, IVec3::splat(1000));
    assert_eq!(third, IVec3::new(-200, 0, 0), "puis vers la gauche");
    // Un grand objet cherche sur une grille plus large.
    let big = e.free_spot(cube, IVec3::new(3000, 500, 3000));
    assert!(
        e.doc()
            .objects()
            .iter()
            .all(|o| (o.position.x - big.x).abs() >= 2000 || (o.position.z - big.z).abs() >= 2000),
        "{big}"
    );
    // Une dalle sert de sol : on peut poser des objets dessus.
    let mut floor = Editor::new();
    floor.add(ObjectKind::Plane, IVec3::ZERO).unwrap();
    assert_eq!(
        floor.free_spot(IVec3::ZERO, IVec3::splat(1000)),
        IVec3::ZERO
    );
    // Même au bord du monde, la place reste dans les limites.
    let mut edge = Editor::new();
    let far = IVec3::new(MAX_POSITION_MM, 0, 0);
    edge.add(ObjectKind::Cube, far).unwrap();
    let spot = edge.free_spot(far, IVec3::splat(1000));
    assert!(spot.x.abs() <= MAX_POSITION_MM && spot != far, "{spot}");
}

/// Vu de côté (14p-3) : tout se fait dans le plan debout, à la profondeur de l'objet.
#[test]
fn from_the_side_gestures_stay_in_the_upright_plane() {
    let (mut e, id) = with_cube();
    let mut o = obj(&e, id);
    o.position = IVec3::new(0, 0, 700);
    e.update(o).unwrap();
    e.set_upright(true);
    assert!(e.upright());
    // Déplacer : à droite et en haut, sur la grille ; la profondeur ne bouge pas.
    e.begin(id, Tool::Move, &front(0.0, 0.5));
    assert!(e.drag(&front(1.23, 1.52)));
    e.end();
    assert_eq!(obj(&e, id).position, IVec3::new(1200, 1000, 700));
    // Pas sous le sol.
    e.begin(id, Tool::Move, &front(1.2, 1.5));
    e.drag(&front(1.2, -4.0));
    e.end();
    assert_eq!(obj(&e, id).position, IVec3::new(1200, 0, 700));
    // Sauf ce qui y était déjà.
    let mut water = obj(&e, id);
    water.position.y = -3000;
    e.update(water).unwrap();
    e.begin(id, Tool::Move, &front(1.2, -2.5));
    e.drag(&front(1.7, -2.5));
    e.end();
    assert_eq!(obj(&e, id).position, IVec3::new(1700, -3000, 700));
    // Tourner : un mètre, un quart de tour. Agrandir : en s'éloignant du milieu.
    e.begin(id, Tool::Turn, &front(1.7, -2.5));
    e.drag(&front(2.7, -2.5));
    e.end();
    assert_eq!(obj(&e, id).yaw, 90);
    e.begin(id, Tool::Resize, &front(2.1, -2.5));
    e.drag(&front(2.5, -2.5));
    e.end();
    assert_eq!(obj(&e, id).size, IVec3::splat(2000));
    // De biais, l'objet glisse de nouveau sur son plan horizontal.
    e.set_upright(false);
    e.begin(id, Tool::Move, &down(0.0, 0.0));
    e.drag(&down(1.0, 1.0));
    e.end();
    assert_eq!(obj(&e, id).position, IVec3::new(2700, -3000, 1700));
}

#[test]
fn from_the_side_new_objects_arrive_in_the_plane() {
    let mut e = Editor::new();
    e.set_upright(true);
    let size = Editor::default_size(&ObjectKind::Cube);
    let middle = Vec3::new(4.02, 2.0, 0.3);
    let first = e.upright_spot(middle, size);
    assert_eq!(first, IVec3::new(4000, 1500, 300));
    e.add(ObjectKind::Cube, first).unwrap();
    // Le suivant, juste à côté ; un décor derrière ne gêne pas.
    let mut sky = e.doc().objects()[0].clone();
    sky.position = IVec3::new(4000, 0, -9000);
    sky.size = IVec3::new(40_000, 20_000, 200);
    e.add_object(sky).unwrap();
    assert_eq!(e.upright_spot(middle, size), IVec3::new(5100, 1500, 300));
    // Près du sol : posé dessus, pas dedans.
    assert_eq!(e.upright_spot(Vec3::new(-3.0, 0.1, 0.3), size).y, 0);
}
