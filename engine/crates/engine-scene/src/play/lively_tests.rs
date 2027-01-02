//! Les personnages bougent (14p-4) : on le voit, la partie n'en sait rien.

use engine_core::frame::{Limb, LimbKind, MaterialData, MeshId, ModelPiece};
use glam::{IVec3, Mat4, Quat, Vec3};

use super::*;
use crate::Scene;
use crate::editor::{AssetShape, AssetSource, ObjectKind};

const HERO: u32 = 1;

pub(super) fn thing(id: u32, position: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("o{id}"),
        kind: ObjectKind::Cube,
        position: IVec3::from(position),
        yaw: 0,
        size: IVec3::from(size),
        color: [200, 200, 200],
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

/// Un héros d'un mètre vingt qui marche à 2 m/s.
fn hero() -> Object {
    thing(HERO, [0, 0, 0], [600, 1200, 500])
}

fn game(rules: Vec<Rule>) -> PlaySetup {
    PlaySetup {
        hero: Some(Hero {
            object: ObjectId(HERO),
            speed: 2000,
            turn: true,
        }),
        rules,
        lively: true,
        gait: None,
        ..Default::default()
    }
}

pub(super) fn rule(when: When, actions: Vec<Action>) -> Rule {
    Rule {
        when,
        only: vec![],
        actions,
    }
}

fn gesture(id: u32, gesture: Gesture) -> Action {
    Action::Gesture {
        target: Target::Object(ObjectId(id)),
        gesture,
    }
}

pub(super) fn end(win: bool) -> Action {
    Action::End {
        win,
        text: "Fin".into(),
    }
}

pub(super) fn play(objects: Vec<Object>, setup: &PlaySetup) -> Play {
    Play::new(&SceneDoc::from_objects(objects).unwrap(), setup, 0).unwrap()
}

pub(super) fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

fn pose(play: &Play, id: u32) -> Pose {
    play.body(ObjectId(id)).unwrap().pose
}

/// Un petit personnage : un corps, deux jambes, deux bras, une roue et une ombre, dans une boîte de
/// 1 × 1 × 1.
fn pieces() -> Vec<ModelPiece> {
    let piece = |at: Vec3, limb: Option<(LimbKind, f32, Vec3, f32)>| ModelPiece {
        mesh: MeshId(1),
        material: MaterialData::default(),
        transform: Mat4::from_scale_rotation_translation(Vec3::splat(0.1), Quat::IDENTITY, at),
        limb: limb.map(|(kind, side, pivot, radius)| Limb {
            kind,
            side,
            row: 0,
            pivot,
            radius,
            fold: None,
        }),
        bend: Default::default(),
        morph: false,
    };
    let leg = |s: f32| {
        let hip = Vec3::new(0.2 * s, 0.25, 0.0);
        piece(
            Vec3::new(0.2 * s, 0.03, 0.0),
            Some((LimbKind::Leg, s, hip, 0.0)),
        )
    };
    let arm = |s: f32| {
        let shoulder = Vec3::new(0.3 * s, 0.7, 0.0);
        piece(
            Vec3::new(0.3 * s, 0.4, 0.0),
            Some((LimbKind::Arm, s, shoulder, 0.0)),
        )
    };
    let hub = Vec3::new(0.0, 0.25, 0.0);
    vec![
        piece(Vec3::new(0.0, 0.9, 0.0), None),
        leg(1.0),
        leg(-1.0),
        arm(1.0),
        arm(-1.0),
        piece(
            Vec3::new(0.0, 0.45, 0.0),
            Some((LimbKind::Wheel, 1.0, hub, 0.25)),
        ),
        piece(Vec3::ZERO, Some((LimbKind::Shadow, 1.0, Vec3::ZERO, 0.0))),
    ]
}

const LOW: Vec3 = Vec3::new(-0.5, 0.0, -0.5);
const HIGH: Vec3 = Vec3::new(0.5, 1.0, 0.5);

/// Où sont les morceaux d'un objet d'un mètre qui a cette pose, posé à zéro et tourné vers +Z.
fn places(pose: &Pose) -> Vec<Vec3> {
    let pieces = pieces();
    let stance = pose.stance(&pieces, Vec3::ZERO, Quat::IDENTITY, Vec3::ONE);
    let at = |p: &ModelPiece| match &stance {
        Some(s) => s.piece(p, LOW, HIGH).w_axis.truncate(),
        None => p.transform.w_axis.truncate(),
    };
    pieces.iter().map(at).collect()
}

fn walked(steps: u32, speed: i64) -> Pose {
    let mut pose = Pose::default();
    for _ in 0..steps {
        pose.advance(
            Some(&Motion {
                went: I64Vec3::Z * speed,
                yaw: 0,
                height: 1000 * FINE,
                aloft: false,
                rising: false,
                real: false,
                looping: false,
                strides: None,
            }),
            false,
        );
    }
    pose
}

#[test]
fn legs_swing_while_he_walks_and_rest_when_he_stops() {
    let mut p = play(vec![hero()], &game(vec![]));
    run(&mut p, 5);
    assert_eq!(pose(&p, HERO), Pose::default());
    let still = p.revision();
    run(&mut p, 5);
    assert_eq!(p.revision(), still, "à l'arrêt, rien à redessiner");

    p.set_input(0, -1);
    // Pendant une seconde, chaque pied passe devant puis derrière, à l'inverse de l'autre.
    let (mut front, mut back) = (0.0f32, 0.0f32);
    for _ in 0..60 {
        p.step();
        let at = places(&pose(&p, HERO));
        assert!(
            (at[1].z + at[2].z).abs() < 0.12,
            "les deux pieds s'opposent : {at:?}"
        );
        assert!(
            at[1].z * at[3].z <= 0.01,
            "le bras et la jambe d'un côté s'opposent"
        );
        front = front.max(at[1].z);
        back = back.min(at[1].z);
        assert_eq!(at[6], Vec3::ZERO, "l'ombre reste au sol");
    }
    assert!(front > 0.13 && back < -0.13, "{front} {back}");

    p.set_input(0, 0);
    run(&mut p, 45);
    let rest = pose(&p, HERO);
    assert!(
        rest.stance(&pieces()[..5], Vec3::ZERO, Quat::IDENTITY, Vec3::ONE)
            .is_none()
    );
    let still = p.revision();
    run(&mut p, 60);
    assert_eq!(p.revision(), still);
}

/// Le même, avec un genou et un coude de chaque côté (14q) : le pied et la main sont au bout.
fn jointed() -> Vec<ModelPiece> {
    let mut all = pieces();
    for piece in &mut all[1..5] {
        let limb = piece.limb.as_mut().unwrap();
        let end = piece.transform.w_axis.truncate();
        limb.fold = Some((limb.pivot + end) * 0.5);
    }
    all
}

#[test]
fn knees_and_elbows_fold_and_models_without_them_move_as_before() {
    let at = |pose: &Pose, all: &[ModelPiece], i: usize| {
        let stance = pose.stance(all, Vec3::ZERO, Quat::IDENTITY, Vec3::ONE);
        let m = match &stance {
            Some(s) => s.piece(&all[i], LOW, HIGH),
            None => all[i].transform,
        };
        m.w_axis.truncate()
    };
    let (stiff, jointed) = (pieces(), jointed());
    // La distance de la hanche au pied : elle change seulement s'il y a un genou.
    let reach = |pose: &Pose, all: &[ModelPiece], i: usize| {
        // Le corps se penche et rebondit : on compare à un morceau posé sur l'articulation.
        let limb = all[i].limb.unwrap();
        let mut hip = all[0];
        hip.transform = Mat4::from_translation(limb.pivot);
        let both = [&[hip], all].concat();
        (at(pose, &both, i + 1) - at(pose, &both, 0)).length()
    };
    let (mut leg, mut arm) = ((9.0f32, 0.0f32), (9.0f32, 0.0f32));
    for steps in 30..75 {
        let pose = walked(steps, 2000);
        assert!((reach(&pose, &stiff, 1) - 0.22).abs() < 1e-4);
        let (l, a) = (reach(&pose, &jointed, 1), reach(&pose, &jointed, 3));
        leg = (leg.0.min(l), leg.1.max(l));
        arm = (arm.0.min(a), arm.1.max(a));
    }
    // La jambe qui revient se plie bien ; celle qui porte est presque droite. Le coude reste plié.
    assert!(leg.0 < 0.19 && leg.1 > 0.2185, "{leg:?}");
    assert!(arm.0 < 0.27 && arm.1 < 0.296, "{arm:?}");

    // À l'arrêt, tout est exactement comme dans le fichier.
    assert!(
        Pose::default()
            .stance(&jointed, Vec3::ZERO, Quat::IDENTITY, Vec3::ONE)
            .is_none()
    );
    // Il salue la main en l'air ; il arme son coup le coude plié, puis frappe le bras tendu.
    let doing = |gesture: Gesture, steps: u32| {
        let mut pose = Pose::default();
        pose.start(gesture);
        for _ in 0..steps {
            pose.advance(None, false);
        }
        pose
    };
    assert!(at(&doing(Gesture::Wave, 40), &jointed, 4).y > 0.75);
    assert!(reach(&doing(Gesture::Strike, 14), &jointed, 4) < 0.25);
    assert!(reach(&doing(Gesture::Strike, 21), &jointed, 4) > 0.2999);
}

#[test]
fn a_wheel_rolls_as_far_as_it_goes_and_back() {
    // Un tour fait 2π × 0,25 m : 1,5708 m, soit 47 pas à 2 m/s (1,5667 m) et une miette.
    let wheel = &pieces()[5..6];
    let hub = |pose: &Pose| {
        let stance = pose.stance(wheel, Vec3::ZERO, Quat::IDENTITY, Vec3::ONE);
        let place = stance.unwrap().piece(&wheel[0], LOW, HIGH);
        place.w_axis.truncate()
    };
    let top = Vec3::new(0.0, 0.45, 0.0);
    assert!((hub(&walked(47, 2000)) - top).length() < 0.005);
    // Un quart de tour : ce qui était en haut est devant.
    let quarter = hub(&walked(12, 1964));
    assert!(
        (quarter - Vec3::new(0.0, 0.25, 0.2)).length() < 0.005,
        "{quarter}"
    );
    // En marche arrière, il passe derrière.
    let back = hub(&walked(12, -1964));
    assert!(
        (back - Vec3::new(0.0, 0.25, -0.2)).length() < 0.005,
        "{back}"
    );
}

#[test]
fn feet_do_not_slide_much() {
    // À chaque allure, une foulée couvre à peu près le chemin que font les pieds.
    for speed in [400, 1000, 2000] {
        let mut pose = walked(60, speed);
        let mut slid = 0.0f32;
        let step = speed as f32 / 60_000.0;
        for _ in 0..60 {
            let from = places(&pose);
            pose.advance(
                Some(&Motion {
                    went: I64Vec3::Z * speed,
                    yaw: 0,
                    height: 1000 * FINE,
                    aloft: false,
                    rising: false,
                    real: false,
                    looping: false,
                    strides: None,
                }),
                false,
            );
            let to = places(&pose);
            // Le pied qui appuie est celui qui recule : au sol, il devrait rester sur place.
            let back = (to[1].z - from[1].z).min(to[2].z - from[2].z);
            slid += back + step;
        }
        let way = step * 60.0;
        assert!(
            slid.abs() < 0.45 * way,
            "à {speed} mm/s : {slid} m sur {way} m"
        );
    }
}

#[test]
fn a_platform_carries_him_without_moving_his_legs() {
    let ground = thing(2, [0, -500, 0], [4000, 500, 2000]);
    let shuttle = Action::Patrol {
        target: Target::Object(ObjectId(2)),
        by: IVec3::new(3000, 0, 0),
        speed: 1000,
        turn: false,
    };
    let mut setup = game(vec![
        rule(When::Start, vec![shuttle]),
        rule(
            When::Button,
            vec![Action::Jump {
                target: Target::Hero,
                height: 1000,
            }],
        ),
    ]);
    setup.angle = Angle::Side;
    setup.physics = Some(Physics {
        gravity: EARTH_GRAVITY,
    });
    let mut p = play(vec![hero(), ground], &setup);
    run(&mut p, 60);
    let x = p.body(ObjectId(HERO)).unwrap().position_m().x;
    assert!(x > 0.9, "il est porté : {x}");
    let before = pose(&p, HERO);
    assert!(
        before
            .stance(&pieces()[..5], Vec3::ZERO, Quat::IDENTITY, Vec3::ONE)
            .is_none()
    );

    // Il saute : une jambe devant ; il s'écrase un peu à l'arrivée, puis plus rien.
    p.press();
    run(&mut p, 12);
    let up = places(&pose(&p, HERO));
    assert!(up[1].z > 0.15 && up[2].z < -0.08 && up[4].y > 0.8, "{up:?}");
    let mut lowest = 1.0f32;
    for _ in 0..80 {
        p.step();
        lowest = lowest.min(places(&pose(&p, HERO))[0].y);
    }
    assert!((0.78..0.88).contains(&lowest), "{lowest}");
    let after = pose(&p, HERO);
    assert!(
        after
            .stance(&pieces()[..5], Vec3::ZERO, Quat::IDENTITY, Vec3::ONE)
            .is_none()
    );
}

#[test]
fn a_gesture_plays_once_even_when_nobody_walks() {
    let mut setup = game(vec![rule(When::Button, vec![gesture(HERO, Gesture::Wave)])]);
    setup.lively = false;
    let mut p = play(vec![hero()], &setup);
    p.set_input(1, 0);
    run(&mut p, 10);
    assert_eq!(
        pose(&p, HERO),
        Pose::default(),
        "sans l'interrupteur, il glisse"
    );
    p.set_input(0, 0);
    p.press();
    run(&mut p, 1);
    assert!(p.acting());
    run(&mut p, 40);
    let at = places(&pose(&p, HERO));
    assert!(
        at[4].y > 0.8 && at[4].x < -0.3,
        "la main droite est levée : {at:?}"
    );
    assert!(
        (at[3] - Vec3::new(0.3, 0.4, 0.0)).length() < 1e-4,
        "pas la gauche"
    );
    run(&mut p, 70);
    assert!(!p.acting());
    assert_eq!(pose(&p, HERO), Pose::default());
}

#[test]
fn the_end_lets_him_finish_his_gesture() {
    let won = |g| {
        let mut p = play(
            vec![hero()],
            &game(vec![rule(When::Button, vec![gesture(HERO, g), end(true)])]),
        );
        p.set_input(0, -1);
        run(&mut p, 30);
        p.press();
        run(&mut p, 1);
        assert!(p.ending().is_some() && p.acting());
        p
    };
    let mut p = won(Gesture::Cheer);
    let (steps, print, hud) = (p.steps(), p.fingerprint(), p.hud_revision());
    let at = p.body(ObjectId(HERO)).unwrap().position;
    let mut waited = 0;
    while p.acting() {
        assert_eq!(p.hud_revision(), hud);
        p.step();
        waited += 1;
        assert!(waited < 130);
    }
    assert_eq!(waited, 96);
    assert_eq!(p.hud_revision(), hud + 1, "la page est prévenue");
    // La partie, elle, n'a pas bougé.
    assert_eq!((p.steps(), p.fingerprint()), (steps, print));
    assert_eq!(p.body(ObjectId(HERO)).unwrap().position, at);
    let still = p.revision();
    run(&mut p, 60);
    assert_eq!(p.revision(), still);

    // Celui qui tombe à la fin reste couché.
    let mut p = won(Gesture::Fall);
    run(&mut p, 300);
    assert!(!p.acting());
    let head = places(&pose(&p, HERO))[0];
    assert!(head.z < -0.7 && head.y < 0.5, "{head}");
    p.restart();
    assert_eq!(pose(&p, HERO), Pose::default());

    // En pleine partie, il se relève.
    let mut p = play(
        vec![hero()],
        &game(vec![rule(When::Button, vec![gesture(HERO, Gesture::Fall)])]),
    );
    p.press();
    run(&mut p, 130);
    assert_eq!(pose(&p, HERO), Pose::default());
}

#[test]
fn copies_arrive_at_rest_and_models_do_not_gesture() {
    let bird = thing(5, [0, 0, 3000], [400, 400, 400]);
    let mut p = play(
        vec![hero(), bird],
        &game(vec![
            rule(
                When::Start,
                vec![Action::Spawn {
                    what: Target::Object(ObjectId(5)),
                    at: Target::Object(ObjectId(5)),
                    spread: false,
                    velocity: IVec3::new(1000, 0, 0),
                    most: 1,
                }],
            ),
            rule(When::Button, vec![gesture(5, Gesture::Cheer)]),
        ]),
    );
    run(&mut p, 1);
    let copy = |p: &Play| p.bodies()[2].clone();
    assert_eq!(copy(&p).pose, Pose::default());
    run(&mut p, 20);
    assert_ne!(copy(&p).pose, Pose::default(), "elle vole");
    p.press();
    run(&mut p, 2);
    assert!(copy(&p).pose.acting());
    assert_eq!(
        p.bodies()[1].pose,
        Pose::default(),
        "le modèle est hors de la partie"
    );
}

/// Un personnage fait de morceaux, sous n'importe quelle clé.
struct Puppet(Vec<ModelPiece>);

impl AssetSource for Puppet {
    fn shape(&self, _key: &str) -> Option<AssetShape<'_>> {
        Some(AssetShape {
            pieces: &self.0,
            min: LOW,
            max: HIGH,
            rig: None,
            face: None,
        })
    }
}

#[test]
fn the_scene_shows_the_pose() {
    let mut walker = hero();
    walker.kind = ObjectKind::Asset {
        key: "heros".into(),
    };
    let crate_ = thing(2, [2000, 0, 0], [500, 500, 500]);
    let puppet = Puppet(pieces());
    let mut p = play(
        vec![walker, crate_],
        &game(vec![rule(When::Button, vec![gesture(2, Gesture::Cheer)])]),
    );
    let (mut scene, mut view) = (Scene::new(), PlayView::new());
    let mut show = |p: &Play, scene: &mut Scene| {
        view.sync(p, scene, &puppet, false);
        assert_eq!(scene.len(), 8, "les mêmes objets, seulement déplacés");
        let of = |i: usize| view.entities(i).to_vec();
        (of(0), of(1))
    };
    show(&p, &mut scene);
    p.set_input(0, -1);
    p.press();
    let mut apart = 0.0f32;
    let mut hop = 0.0f32;
    for _ in 0..60 {
        p.step();
        let (hero, cube) = show(&p, &mut scene);
        let at = |e| scene.transform(e).unwrap().translation;
        apart = apart.max((at(hero[1]).z - at(hero[2]).z).abs());
        hop = hop.max(at(cube[0]).y);
    }
    // À 1,20 m de haut (et 50 cm de profondeur), ses pieds s'écartent de plus de 25 cm.
    assert!(apart > 0.25, "{apart}");
    assert!(hop > 0.33, "la caisse saute de joie : {hop}");
}

#[test]
fn moving_characters_never_change_a_game() {
    let games = [
        (
            super::steer_tests::reference(),
            super::steer_tests::REFERENCE_PRINT,
        ),
        (
            super::appear_tests::reference(),
            super::appear_tests::REFERENCE_PRINT,
        ),
        (
            super::side_tests::reference(),
            super::side_tests::REFERENCE_PRINT,
        ),
    ];
    let mut games: Vec<(SceneDoc, PlaySetup, u64)> = games
        .into_iter()
        .map(|((objects, setup), print)| (SceneDoc::from_objects(objects).unwrap(), setup, print))
        .collect();
    let (doc, setup) = super::physics_tests::reference();
    games.push((doc, setup, super::physics_tests::REFERENCE_PRINT));
    for (i, (doc, mut setup, print)) in games.into_iter().enumerate() {
        setup.lively = true;
        // Et tout le monde salue sans arrêt.
        let first = doc.objects()[0].id.0;
        setup.rules.push(rule(
            When::Every { ms: 900, to: None },
            vec![gesture(first, Gesture::Wave)],
        ));
        let mut p = Play::new(&doc, &setup, 0).unwrap();
        while p.ending().is_none() && p.steps() < 1500 {
            p.step();
        }
        run(&mut p, 200);
        assert_eq!(
            p.fingerprint(),
            print,
            "partie {i} : {:#x}",
            p.fingerprint()
        );
    }
}

pub(super) fn asset(id: u32, key: &str, position: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        kind: ObjectKind::Asset { key: key.into() },
        ..thing(id, position, size)
    }
}

pub(super) fn one(id: u32) -> Target {
    Target::Object(ObjectId(id))
}

pub(super) fn parade(id: u32, by: [i32; 3], speed: i32) -> Action {
    Action::Patrol {
        target: one(id),
        by: IVec3::from(by),
        speed,
        turn: true,
    }
}

pub(super) fn count(counter: u8) -> Action {
    Action::Count {
        counter,
        op: CountOp::Add,
        value: 1,
    }
}

pub(super) fn after(ms: u32, actions: Vec<Action>) -> Rule {
    rule(When::After { ms }, actions)
}

/// La partie de référence des personnages animés (14p-4), la même que dans la page
/// (`packages/engine/test/lively.ts`) : une parade. Un chien, une voiture et un oiseau vont et viennent,
/// des monstres apparaissent et poursuivent le héros, qui saute tout seul ; un ami salue, tombe et se
/// relève. Le même tirage : la partie finit à 10 s avec la même empreinte sur chaque appareil, et le héros
/// saute de joie avant l'écran de fin.
pub(super) fn reference() -> (Vec<Object>, PlaySetup) {
    let mut ground = thing(2, [0, -200, 0], [20_000, 200, 16_000]);
    ground.color = [126, 200, 80];
    let mut bird = asset(5, "oiseau", [-3000, 2500, -1000], [800, 400, 600]);
    bird.body = BodyKind::Ghost;
    let mut monster = asset(6, "monstre", [4500, 0, 2500], [600, 600, 500]);
    monster.group = "Monstre".into();
    let mut ball = thing(8, [-1000, 2000, -2500], [500, 500, 500]);
    ball.kind = ObjectKind::Sphere;
    ball.body = BodyKind::Mobile;
    ball.bounce = 60;
    let objects = vec![
        asset(HERO, "heros", [0, 0, 0], [700, 1200, 450]),
        ground,
        asset(3, "chien", [-3500, 0, 3000], [400, 700, 1000]),
        asset(4, "voiture", [-4000, 0, -2500], [900, 800, 1800]),
        bird,
        monster,
        asset(7, "heros", [-2000, 0, 800], [700, 1200, 450]),
        ball,
    ];
    let act = |target, gesture| Action::Gesture { target, gesture };
    let rules = vec![
        rule(
            When::Start,
            vec![
                parade(3, [7000, 0, 0], 1800),
                parade(4, [8000, 0, 0], 3500),
                parade(5, [6000, 500, 1500], 2600),
                Action::Follow {
                    target: Target::Group("Monstre".into()),
                    goal: Target::Hero,
                    speed: 900,
                    away: false,
                    range: 0,
                    turn: true,
                },
            ],
        ),
        rule(
            When::Every {
                ms: 1300,
                to: Some(2100),
            },
            vec![
                Action::Jump {
                    target: Target::Hero,
                    height: 900,
                },
                count(1),
            ],
        ),
        rule(
            When::Every { ms: 2600, to: None },
            vec![act(one(7), Gesture::Wave), count(2)],
        ),
        rule(
            When::Every {
                ms: 1500,
                to: Some(2500),
            },
            vec![Action::Spawn {
                what: one(6),
                at: one(6),
                spread: false,
                velocity: IVec3::ZERO,
                most: 3,
            }],
        ),
        rule(
            When::Touch {
                a: Target::Hero,
                b: Target::Group("Monstre".into()),
            },
            vec![act(Target::It, Gesture::Strike), count(3)],
        ),
        after(4000, vec![act(one(7), Gesture::Fall)]),
        after(10_000, vec![act(Target::Hero, Gesture::Cheer), end(true)]),
    ];
    let counter = |id, name: &str| Counter {
        id,
        name: name.into(),
        start: 0,
        shown: true,
    };
    let setup = PlaySetup {
        counters: vec![
            counter(1, "Sauts"),
            counter(2, "Saluts"),
            counter(3, "Coups"),
        ],
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        seed: Some(2026),
        ..game(rules)
    };
    (objects, setup)
}

const REFERENCE_COUNTS: [i64; 3] = [5, 3, 3];
const REFERENCE_PRINT: u64 = 0x56b8_6a52_7714_e7dc;

#[test]
fn the_parade_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    // Que les personnages bougent ou qu'ils glissent, c'est la même partie.
    let gliding = PlaySetup {
        lively: false,
        gait: None,
        ..setup.clone()
    };
    for setup in [setup, gliding] {
        let mut p = play(objects.clone(), &setup);
        while p.ending().is_none() {
            p.step();
        }
        assert!(p.acting(), "le héros saute de joie");
        run(&mut p, 96);
        assert!(!p.acting());
        let counts = [1, 2, 3].map(|c| p.value(c).unwrap());
        assert_eq!(
            (counts, format!("{:016x}", p.fingerprint())),
            (REFERENCE_COUNTS, format!("{REFERENCE_PRINT:016x}"))
        );
        p.restart();
    }
}
