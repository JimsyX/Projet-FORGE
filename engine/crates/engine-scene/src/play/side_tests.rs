//! Les jeux vus de côté (14p-3) : le héros garde son chemin, le saut pardonne, une plateforme porte,
//! on retombe sur un ennemi sans le toucher, et on reprend au drapeau.

use glam::IVec3;

use super::*;
use crate::editor::{BodyKind, ObjectKind};

const HERO: u32 = 1;
const FOE: u32 = 2;
const FLAG: u32 = 3;
const LIFT: u32 = 4;
const GROUND: u32 = 9;
/// Compteurs : retombé dessus, touché.
const LANDED: u8 = 1;
const TOUCHED: u8 = 2;

fn block(id: u32, body: BodyKind, position: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("o{id}"),
        kind: ObjectKind::Cube,
        position: IVec3::from(position),
        yaw: 0,
        size: IVec3::from(size),
        color: [200, 200, 200],
        group: String::new(),
        body,
        bounce: 0,
        matter: None,
        life: None,
        mood: None,
        alive: false,
        set: 0,
    }
}

fn hero(x: i32, y: i32) -> Object {
    block(HERO, BodyKind::Fixed, [x, y, 0], [500, 900, 500])
}

/// Un sol de `from` à `to` (en X), dessus à 0.
fn ground(from: i32, to: i32) -> Object {
    let at = [(from + to) / 2, -500, 0];
    block(GROUND, BodyKind::Fixed, at, [to - from, 500, 2000])
}

fn one(id: u32) -> Target {
    Target::Object(ObjectId(id))
}

fn rule(when: When, actions: Vec<Action>) -> Rule {
    Rule {
        when,
        only: vec![],
        actions,
    }
}

fn count(counter: u8) -> Action {
    Action::Count {
        counter,
        op: CountOp::Add,
        value: 1,
    }
}

fn jump(height: i32) -> Action {
    Action::Jump {
        target: Target::Hero,
        height,
    }
}

fn shuttle(id: u32, by: [i32; 3], speed: i32) -> Rule {
    let patrol = Action::Patrol {
        target: one(id),
        by: IVec3::from(by),
        speed,
        turn: false,
    };
    rule(When::Start, vec![patrol])
}

/// Un jeu vu de côté, avec la gravité, où le bouton fait sauter le héros d'un mètre.
fn game(mut rules: Vec<Rule>) -> PlaySetup {
    let counter = |id| Counter {
        id,
        name: format!("c{id}"),
        start: 0,
        shown: true,
    };
    rules.push(rule(When::Button, vec![jump(1000)]));
    PlaySetup {
        hero: Some(Hero {
            object: ObjectId(HERO),
            speed: 3000,
            turn: false,
        }),
        counters: vec![counter(LANDED), counter(TOUCHED)],
        rules,
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        seed: None,
        angle: Angle::Side,
        lively: false,
        gait: None,
    }
}

fn slanted(mut setup: PlaySetup) -> PlaySetup {
    setup.angle = Angle::Slant;
    setup
}

fn play(objects: Vec<Object>, setup: &PlaySetup) -> Play {
    Play::new(&SceneDoc::from_objects(objects).unwrap(), setup, 0).unwrap()
}

fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

fn at(play: &Play, id: u32) -> [f64; 3] {
    let p = play.body(ObjectId(id)).unwrap().position;
    [p.x, p.y, p.z].map(|v| v as f64 / FINE as f64)
}

/// Le plus haut que le héros monte dans les `steps` pas qui viennent.
fn peak(play: &mut Play, steps: u32) -> f64 {
    let mut top = f64::MIN;
    for _ in 0..steps {
        play.step();
        top = top.max(at(play, HERO)[1]);
    }
    top
}

#[test]
fn the_hero_only_goes_left_and_right() {
    let setup = game(vec![]);
    let mut p = play(vec![hero(0, 0), ground(-9000, 9000)], &setup);
    run(&mut p, 5);
    p.set_input(1, 1);
    run(&mut p, 60);
    let [x, y, z] = at(&p, HERO);
    // À pleine vitesse, même si « haut » est aussi enfoncé.
    assert!((x - 3000.0).abs() < 2.0 && y.abs() < 1.0, "{x} {y}");
    assert_eq!(z, 0.0);
    // « Haut » seul ne fait rien.
    p.set_input(0, 1);
    run(&mut p, 60);
    assert!((at(&p, HERO)[0] - x).abs() < 0.1 && at(&p, HERO)[2] == 0.0);
    p.set_input(-1, 0);
    run(&mut p, 60);
    assert!(at(&p, HERO)[0].abs() < 2.0);
}

#[test]
fn a_turned_obstacle_stops_him_instead_of_pushing_him_off_his_path() {
    let mut wall = block(FOE, BodyKind::Fixed, [2000, 0, 0], [600, 3000, 3000]);
    wall.yaw = 40;
    let objects = || vec![hero(0, 0), wall.clone(), ground(-9000, 9000)];
    let setup = game(vec![]);
    let mut p = play(objects(), &setup);
    p.set_input(1, 0);
    run(&mut p, 120);
    let side = at(&p, HERO);
    assert_eq!(side[2], 0.0, "il garde sa profondeur");
    assert!(side[0] > 800.0 && side[0] < 1700.0, "arrêté : {side:?}");
    // Il repart aussitôt dans l'autre sens.
    p.set_input(-1, 0);
    run(&mut p, 30);
    assert!((side[0] - at(&p, HERO)[0] - 1500.0).abs() < 5.0);
    // De biais, il glisse le long du mur, comme avant.
    let mut p = play(objects(), &slanted(setup));
    p.set_input(1, 0);
    run(&mut p, 120);
    assert!(at(&p, HERO)[2].abs() > 300.0);
}

#[test]
fn without_gravity_up_and_down_move_him_up_and_down() {
    let mut setup = game(vec![]);
    setup.rules.clear();
    setup.physics = None;
    for physics in [None, Some(Physics { gravity: 0 })] {
        setup.physics = physics;
        let mut p = play(vec![hero(0, 1000), ground(-9000, 9000)], &setup);
        p.set_input(0, 1);
        run(&mut p, 60);
        let [x, y, z] = at(&p, HERO);
        assert!((y - 4000.0).abs() < 2.0 && x == 0.0 && z == 0.0, "{y}");
        p.set_input(1, -1);
        run(&mut p, 20);
        let [x, y, _] = at(&p, HERO);
        assert!((x - 707.0).abs() < 2.0 && (y - 3293.0).abs() < 3.0);
    }
}

#[test]
fn he_turns_round_facing_us() {
    let mut setup = game(vec![]);
    setup.hero.as_mut().unwrap().turn = true;
    let mut p = play(vec![hero(0, 0), ground(-9000, 9000)], &setup);
    let degrees = |p: &Play| p.body(ObjectId(HERO)).unwrap().yaw / FINE;
    for (dx, from, to) in [(1, 0, 90), (-1, 90, 270), (1, 270, 90)] {
        assert_eq!(degrees(&p), from);
        p.set_input(dx, 0);
        let mut back = 180;
        for _ in 0..30 {
            p.step();
            back = back.min((degrees(&p) - 180).abs());
        }
        assert_eq!(degrees(&p), to);
        assert!(back >= 90, "jamais de dos : à {back}° du dos");
    }
}

#[test]
fn a_jump_just_after_the_edge_still_counts() {
    // Le bord est à 1 000 mm ; le pied arrière le quitte quand le milieu est à 1 250.
    let objects = || vec![hero(0, 0), ground(-9000, 1000)];
    let try_after = |setup: &PlaySetup, late: u32| {
        let mut p = play(objects(), setup);
        run(&mut p, 2);
        p.set_input(1, 0);
        while p.hero().unwrap().grounded {
            p.step();
        }
        run(&mut p, late - 1);
        let y = at(&p, HERO)[1];
        p.press();
        peak(&mut p, 40) - y
    };
    let setup = game(vec![]);
    for late in 1..=5 {
        let up = try_after(&setup, late);
        assert!((up - 1000.0).abs() < 60.0, "{late} pas après : {up}");
    }
    assert!(try_after(&setup, 9) < 0.0, "trop tard");
    // De biais, il fallait être posé : cela ne change pas.
    assert!(try_after(&slanted(setup), 1) <= 0.0);
}

#[test]
fn a_jump_asked_just_before_landing_happens_on_landing() {
    let setup = game(vec![]);
    let landing = {
        let mut p = play(vec![hero(0, 1500), ground(-9000, 9000)], &setup);
        let mut k = 0;
        while !p.hero().unwrap().grounded {
            p.step();
            k += 1;
        }
        k
    };
    let bounced = |setup: &PlaySetup, soon: u32| {
        let mut p = play(vec![hero(0, 1500), ground(-9000, 9000)], setup);
        run(&mut p, landing - soon);
        p.press();
        run(&mut p, soon);
        peak(&mut p, 40)
    };
    for soon in 1..=5 {
        let top = bounced(&setup, soon);
        assert!((top - 1000.0).abs() < 20.0, "{soon} pas avant : {top}");
    }
    assert!(bounced(&setup, 12) < 1.0, "bien trop tôt : oublié");
    assert!(bounced(&slanted(setup), 3) < 1.0);
}

#[test]
fn he_cannot_jump_twice_in_the_air() {
    let setup = game(vec![]);
    let mut p = play(vec![hero(0, 0), ground(-9000, 9000)], &setup);
    run(&mut p, 5);
    p.press();
    run(&mut p, 3);
    p.press();
    run(&mut p, 10);
    p.press();
    let top = peak(&mut p, 30);
    assert!((top - 1000.0).abs() < 20.0, "{top}");
}

/// Retomber sur l'ennemi le fait disparaître et rebondir le héros ; le toucher compte à part.
fn stomp() -> Vec<Rule> {
    vec![
        rule(
            When::Land { target: one(FOE) },
            vec![Action::Hide(Target::It), count(LANDED), jump(500)],
        ),
        rule(
            When::Touch {
                a: Target::Hero,
                b: one(FOE),
            },
            vec![count(TOUCHED)],
        ),
    ]
}

#[test]
fn landing_on_a_foe_is_not_touching_it() {
    let foe = |body| block(FOE, body, [2000, 0, 0], [600, 500, 600]);
    let chase = Action::Follow {
        target: one(FOE),
        goal: Target::Hero,
        speed: 100,
        away: false,
        range: 0,
        turn: true,
    };
    for (body, chases) in [
        (BodyKind::Ghost, false),
        (BodyKind::Fixed, false),
        (BodyKind::Fixed, true),
        (BodyKind::Mobile, false),
    ] {
        let mut rules = stomp();
        if chases {
            rules.push(rule(When::Start, vec![chase.clone()]));
        }
        let setup = game(rules);
        // Lâché juste au-dessus.
        let objects = vec![hero(1900, 2000), foe(body), ground(-9000, 9000)];
        let mut p = play(objects, &setup);
        while p.value(LANDED) == Some(0) {
            p.step();
            assert!(p.steps() < 60, "{body:?} : jamais retombé");
        }
        assert!(!p.body(ObjectId(FOE)).unwrap().visible);
        let from = at(&p, HERO)[1];
        assert!(from > 350.0, "sur lui, pas dedans : {from}");
        let up = peak(&mut p, 60) - from;
        assert!((up - 500.0).abs() < 20.0, "il rebondit : {up}");
        assert_eq!((p.value(LANDED), p.value(TOUCHED)), (Some(1), Some(0)));

        // Arrivé par le côté : touché, pas retombé dessus.
        let mut p = play(vec![hero(0, 0), foe(body), ground(-9000, 9000)], &setup);
        run(&mut p, 5);
        p.set_input(1, 0);
        run(&mut p, 60);
        assert_eq!(
            (p.value(LANDED), p.value(TOUCHED)),
            (Some(0), Some(1)),
            "{body:?} {chases}"
        );
    }
}

#[test]
fn landing_means_falling_from_above() {
    // Le sol lui-même : ni au départ (le héros y est posé), ni en marchant dessus.
    let next = block(FOE, BodyKind::Fixed, [2000, -500, 0], [2000, 500, 2000]);
    let on = |id| rule(When::Land { target: one(id) }, vec![count(LANDED)]);
    let setup = game(vec![on(GROUND), on(FOE)]);
    let mut p = play(vec![hero(0, 0), next, ground(-9000, 1000)], &setup);
    p.set_input(1, 0);
    run(&mut p, 40);
    assert!(at(&p, HERO)[0] > 1500.0);
    assert_eq!(p.value(LANDED), Some(0));
    // Mais après un saut, oui.
    p.set_input(0, 0);
    p.press();
    run(&mut p, 70);
    assert_eq!(p.value(LANDED), Some(1));
    // Et une seule fois tant qu'il y reste.
    run(&mut p, 60);
    assert_eq!(p.value(LANDED), Some(1));
}

#[test]
fn a_moving_platform_carries_him() {
    let lift = block(LIFT, BodyKind::Fixed, [0, 0, 0], [2000, 300, 1500]);
    // De côté : 1,5 m/s vers la droite.
    let setup = game(vec![shuttle(LIFT, [6000, 0, 0], 1500)]);
    let mut p = play(vec![hero(300, 300), lift.clone()], &setup);
    run(&mut p, 120);
    let on = at(&p, HERO)[0] - at(&p, LIFT)[0];
    assert!((on - 300.0).abs() < 1.0, "il avance avec elle : {on}");
    assert!((at(&p, HERO)[1] - 300.0).abs() < 1.0);
    // Il saute sur place : il garde l'élan, et retombe au même endroit.
    p.press();
    run(&mut p, 3);
    assert!(!p.hero().unwrap().grounded);
    run(&mut p, 57);
    assert!(p.hero().unwrap().grounded);
    let on = at(&p, HERO)[0] - at(&p, LIFT)[0];
    assert!((on - 300.0).abs() < 30.0, "{on}");
    // Il peut marcher dessus.
    p.set_input(-1, 0);
    run(&mut p, 20);
    let on = at(&p, HERO)[0] - at(&p, LIFT)[0];
    assert!((on + 700.0).abs() < 1.0, "{on}");

    // Un ascenseur, dans les deux sens : ses pieds restent dessus au millimètre.
    let setup = game(vec![shuttle(LIFT, [0, 3000, 0], 2000)]);
    let mut p = play(vec![hero(0, 300), lift.clone()], &setup);
    for _ in 0..240 {
        p.step();
        let gap = at(&p, HERO)[1] - at(&p, LIFT)[1] - 300.0;
        assert!(gap.abs() < 1.5, "pas {} : {gap}", p.steps());
    }

    // Elle le cueille en l'air : il n'y reste pas enfoncé.
    let setup = game(vec![shuttle(LIFT, [0, 3000, 0], 2000)]);
    let mut p = play(vec![hero(0, 2500), lift], &setup);
    run(&mut p, 60);
    assert!(p.hero().unwrap().grounded);
    let gap = at(&p, HERO)[1] - at(&p, LIFT)[1] - 300.0;
    assert!(gap.abs() < 1.5, "{gap}");
}

#[test]
fn a_ceiling_and_a_wall_stop_him_on_a_platform() {
    let lift = block(LIFT, BodyKind::Fixed, [0, 0, 0], [2000, 300, 1500]);
    let wall = block(FOE, BodyKind::Fixed, [1500, 300, 0], [500, 2000, 1500]);
    let setup = game(vec![shuttle(LIFT, [6000, 0, 0], 1500)]);
    let mut p = play(vec![hero(0, 300), wall, lift], &setup);
    run(&mut p, 60);
    let x = at(&p, HERO)[0];
    // Le mur commence à 1 250, le héros fait 250 de demi-largeur : la plateforme glisse sous lui.
    assert!((x - 1000.0).abs() < 8.0, "{x}");
    assert!((at(&p, HERO)[1] - 300.0).abs() < 1.5);
}

/// Courir contre un mur ne coupe pas le saut : il monte aussi haut que loin de tout mur.
#[test]
fn running_into_a_wall_does_not_cut_his_jump() {
    let mut setup = game(vec![]);
    setup.hero.as_mut().unwrap().speed = 4000;
    setup.physics = Some(Physics { gravity: 18_000 });
    for kind in [ObjectKind::Cube, ObjectKind::Cylinder, ObjectKind::Sphere] {
        for from in 0..20 {
            // Plus ou moins loin du mur : il le touche avant, pendant ou après le départ du saut.
            let mut him = hero(from * 37 - 400, 0);
            him.kind = kind.clone();
            let wall = block(FOE, BodyKind::Fixed, [1000, 0, 0], [500, 3000, 2000]);
            let mut p = play(vec![him, ground(-4000, 8000), wall], &setup);
            run(&mut p, 5);
            p.set_input(1, 0);
            for _ in 0..3 {
                p.press();
                let top = peak(&mut p, 60);
                assert!((top - 1000.0).abs() < 1.0, "{kind:?}, {from} : {top}");
            }
        }
    }
}

#[test]
fn he_starts_again_from_the_flag() {
    let resume = |at| {
        vec![
            rule(
                When::Touch {
                    a: Target::Hero,
                    b: one(FLAG),
                },
                vec![Action::Resume {
                    target: Target::Hero,
                    at,
                }],
            ),
            rule(When::After { ms: 1500 }, vec![Action::Return(Target::Hero)]),
        ]
    };
    let objects = |body| {
        vec![
            hero(0, 0),
            block(FLAG, body, [2000, 0, 300], [200, 150, 200]),
            ground(-9000, 9000),
        ]
    };
    for (body, there) in [
        // Un drapeau que l'on traverse : là où il est. Un objet plein : dessus.
        (BodyKind::Ghost, [2000.0, 0.0, 0.0]),
        (BodyKind::Fixed, [2000.0, 150.0, 0.0]),
    ] {
        for place in [Target::It, one(FLAG)] {
            let setup = game(resume(place));
            let mut p = play(objects(body), &setup);
            p.set_input(1, 0);
            run(&mut p, 89);
            assert!(at(&p, HERO)[0] > 1500.0);
            p.set_input(0, 0);
            run(&mut p, 5);
            // Sa profondeur à lui, pas celle du drapeau.
            assert_eq!(at(&p, HERO), there, "{body:?}");
            // « Recommencer » oublie le drapeau.
            p.restart();
            run(&mut p, 95);
            assert_eq!(at(&p, HERO)[0], 0.0);
        }
    }
    // De biais, il reprend exactement là, profondeur comprise.
    let mut p = play(objects(BodyKind::Ghost), &slanted(game(resume(Target::It))));
    p.set_input(1, 0);
    run(&mut p, 89);
    p.set_input(0, 0);
    run(&mut p, 5);
    assert_eq!(at(&p, HERO), [2000.0, 0.0, 300.0]);
}

#[test]
fn what_falls_stays_in_the_plane() {
    let mut wedge = block(FOE, BodyKind::Fixed, [0, 0, 0], [1500, 800, 1500]);
    wedge.yaw = 30;
    let mut ball = block(LIFT, BodyKind::Mobile, [500, 3000, 100], [400, 400, 400]);
    ball.kind = ObjectKind::Sphere;
    ball.bounce = 60;
    let push = Action::Move {
        target: one(LIFT),
        velocity: IVec3::new(-2000, 0, 900),
    };
    let setup = game(vec![rule(When::After { ms: 300 }, vec![push])]);
    let objects = || {
        vec![
            hero(-3000, 0),
            wedge.clone(),
            ball.clone(),
            ground(-9000, 9000),
        ]
    };
    let mut p = play(objects(), &setup);
    run(&mut p, 240);
    let ball = at(&p, LIFT);
    assert!((ball[2] - 100.0).abs() < 1.0, "{ball:?}");
    assert!(
        ball[0] < 300.0 && ball[1] >= 0.0,
        "elle a bien rebondi : {ball:?}"
    );
    let mut p = play(objects(), &slanted(setup));
    run(&mut p, 240);
    assert!((at(&p, LIFT)[2] - 100.0).abs() > 200.0);
}

#[test]
fn copies_arrive_in_the_plane() {
    let sky = block(FLAG, BodyKind::Ghost, [0, 4000, 300], [6000, 100, 4000]);
    let rain = Action::Spawn {
        what: one(FOE),
        at: one(FLAG),
        spread: true,
        velocity: IVec3::new(0, -2000, 0),
        most: 20,
    };
    let setup = game(vec![rule(When::Every { ms: 100, to: None }, vec![rain])]);
    let apple = block(FOE, BodyKind::Ghost, [0, 0, 0], [300, 300, 300]);
    let mut p = play(vec![hero(0, 0), apple, sky, ground(-9000, 9000)], &setup);
    run(&mut p, 90);
    let copies: Vec<&Body> = p.bodies()[4..].iter().filter(|b| b.visible).collect();
    assert!(copies.len() > 10);
    let far = |b: &&Body| b.position.x.abs() > 500 * FINE;
    assert!(copies.iter().any(far), "un peu partout de gauche à droite");
    assert!(copies.iter().all(|b| b.position.z == 300 * FINE));
}

#[test]
fn the_same_gestures_give_the_same_game() {
    let mut rules = stomp();
    rules.push(shuttle(LIFT, [2500, 1200, 0], 1700));
    let setup = game(rules);
    let objects = || {
        vec![
            hero(0, 0),
            block(FOE, BodyKind::Ghost, [1800, 0, 0], [500, 500, 500]),
            block(LIFT, BodyKind::Fixed, [3000, 400, 0], [1500, 250, 1500]),
            ground(-9000, 4000),
        ]
    };
    let mut both = [play(objects(), &setup), play(objects(), &setup)];
    for k in 0..400u32 {
        for p in &mut both {
            p.set_input(if k % 97 < 70 { 1 } else { -1 }, 0);
            if k % 41 == 0 {
                p.press();
            }
            p.step();
        }
        assert_eq!(both[0].fingerprint(), both[1].fingerprint(), "pas {k}");
    }
    both[0].restart();
    assert_eq!(both[0].steps(), 0);
}

#[test]
fn what_cannot_work_is_explained() {
    let doc = SceneDoc::from_objects(vec![
        hero(0, 0),
        Object {
            group: "Drapeau".into(),
            ..block(FLAG, BodyKind::Ghost, [900, 0, 0], [100, 100, 100])
        },
    ])
    .unwrap();
    let problem = |setup: &PlaySetup| Play::new(&doc, setup, 0).unwrap_err();
    let land = || rule(When::Land { target: one(FLAG) }, vec![count(LANDED)]);
    let resume = |at| {
        let action = Action::Resume {
            target: Target::Hero,
            at,
        };
        rule(When::Start, vec![action])
    };
    let mut setup = game(vec![land()]);
    setup.hero = None;
    setup.rules.truncate(1);
    assert_eq!(problem(&setup).problem, RuleProblem::NoHero);
    for physics in [None, Some(Physics { gravity: 0 })] {
        let mut setup = game(vec![land()]);
        setup.physics = physics;
        assert_eq!(problem(&setup).problem, RuleProblem::NoGravity);
    }
    let setup = game(vec![resume(Target::Group("Drapeau".into()))]);
    assert_eq!(problem(&setup).problem, RuleProblem::BadPlace);
    assert_eq!(problem(&setup).code(), "invalid-place");
    let setup = game(vec![resume(Target::It)]);
    assert_eq!(problem(&setup).problem, RuleProblem::ItOutsideTrigger);
    let setup = game(vec![rule(
        When::Land { target: one(77) },
        vec![count(LANDED)],
    )]);
    assert_eq!(problem(&setup).problem, RuleProblem::UnknownObject);
    // « Celui-ci » se dit dans « tombe sur ».
    let setup = game(vec![rule(
        When::Land {
            target: Target::Group("Drapeau".into()),
        },
        vec![Action::Resume {
            target: Target::Hero,
            at: Target::It,
        }],
    )]);
    assert!(Play::new(&doc, &setup, 0).is_ok());
}

#[test]
fn the_camera_waits_for_him_to_land() {
    const HEIGHT: f32 = 5.0;
    let setup = game(vec![]);
    let step = block(FOE, BodyKind::Fixed, [4000, 0, 0], [3000, 800, 1500]);
    let objects = vec![hero(0, 0), step, ground(-9000, 9000)];
    let mut p = play(objects, &setup);
    let mut view = Follow::default();
    let mut aim = |p: &Play| view.aim(p.hero().unwrap(), p.hero_rests(), p.steps(), HEIGHT);
    let still = aim(&p);
    assert!(
        still.y > 0.45 && still.y < 1.2,
        "un peu au-dessus de lui : {still}"
    );
    // Un saut sur place : l'image ne bouge pas.
    run(&mut p, 5);
    p.press();
    for _ in 0..70 {
        p.step();
        assert!((aim(&p) - still).length() < 0.02, "{}", aim(&p));
    }
    // Il monte sur une marche de 80 cm : elle suit, en douceur, et de gauche à droite sans retard.
    p.set_input(1, 0);
    let mut last = still.y;
    for k in 0..160 {
        if k == 35 {
            p.press();
        }
        if k == 80 {
            p.set_input(0, 0);
        }
        p.step();
        let now = aim(&p);
        assert_eq!(now.x, p.hero().unwrap().position_m().x);
        assert!((now.y - last).abs() < 0.12, "sans à-coup");
        last = now.y;
    }
    assert!((last - still.y - 0.8).abs() < 0.02, "{last}");
    // Il tombe sans fin : il reste dans l'image.
    p.set_input(-1, 0);
    let mut fall = play(vec![hero(0, 0)], &setup);
    let mut view = Follow::default();
    for _ in 0..240 {
        fall.step();
        let hero = fall.hero().unwrap();
        let y = view.aim(hero, fall.hero_rests(), fall.steps(), HEIGHT).y;
        assert!((y - hero.center_m().y).abs() < HEIGHT / 2.0);
    }
    // Recommencer le remet au départ d'un coup.
    fall.restart();
    let y = view.aim(fall.hero().unwrap(), false, 0, HEIGHT).y;
    assert!((y - still.y).abs() < 0.01);
}

/// La scène de référence de la vue de côté (14p-3), la même que dans la page (`packages/engine/test/side.ts`) :
/// une plateforme emmène le héros, un mur l'en fait tomber, le vide le ramène au drapeau, il saute tout
/// seul et rebondit sur des ennemis, des balles roulent. Le même tirage : la partie finit à 20 s avec la
/// même empreinte sur chaque appareil.
pub(super) fn reference() -> (Vec<Object>, PlaySetup) {
    let foe = |id, position| Object {
        group: "Ennemi".into(),
        kind: ObjectKind::Sphere,
        ..block(id, BodyKind::Ghost, position, [600, 500, 600])
    };
    let mut wall = block(6, BodyKind::Fixed, [5400, 0, 0], [600, 4000, 1500]);
    wall.yaw = 25;
    let mut ball = block(7, BodyKind::Mobile, [-3000, 0, 0], [350, 350, 350]);
    ball.kind = ObjectKind::Sphere;
    ball.bounce = 50;
    let objects = vec![
        hero(0, 300),
        block(FLAG, BodyKind::Ghost, [3000, 700, 300], [200, 1200, 200]),
        block(LIFT, BodyKind::Fixed, [0, 0, 0], [1600, 300, 1500]),
        block(5, BodyKind::Ghost, [2000, -4000, 0], [40_000, 1000, 4000]),
        wall,
        ball,
        foe(10, [0, 1000, 0]),
        foe(11, [5000, 1700, 0]),
        block(12, BodyKind::Ghost, [2500, 6000, 0], [6000, 100, 2000]),
        block(GROUND, BodyKind::Fixed, [-4500, -500, 0], [4000, 500, 2000]),
    ];
    let touch = |b, actions| {
        let a = Target::Hero;
        rule(When::Touch { a, b }, actions)
    };
    let every = |ms, to, actions| rule(When::Every { ms, to: Some(to) }, actions);
    let foes = || Target::Group("Ennemi".into());
    let rules = vec![
        shuttle(LIFT, [7000, 1300, 0], 1900),
        shuttle(10, [7000, 1300, 0], 1900),
        shuttle(11, [-3000, 0, 0], 900),
        every(700, 1600, vec![jump(1300)]),
        every(
            900,
            1500,
            vec![Action::Spawn {
                what: one(7),
                at: one(12),
                spread: true,
                velocity: IVec3::new(-600, 0, 500),
                most: 8,
            }],
        ),
        rule(
            When::Land { target: foes() },
            vec![count(1), jump(900), Action::Hide(Target::It)],
        ),
        rule(
            When::Every { ms: 3000, to: None },
            vec![Action::Show(foes())],
        ),
        touch(foes(), vec![count(2)]),
        touch(
            one(FLAG),
            vec![Action::Resume {
                target: Target::Hero,
                at: Target::It,
            }],
        ),
        touch(one(5), vec![count(3), Action::Return(Target::Hero)]),
        rule(
            When::After { ms: 20_000 },
            vec![Action::End {
                win: true,
                text: "Fin".into(),
            }],
        ),
    ];
    let counter = |id, name: &str| Counter {
        id,
        name: name.into(),
        start: 0,
        shown: true,
    };
    let setup = PlaySetup {
        counters: vec![
            counter(1, "Rebonds"),
            counter(2, "Heurts"),
            counter(3, "Chutes"),
        ],
        rules,
        seed: Some(2026),
        ..game(vec![])
    };
    (objects, setup)
}

#[test]
fn the_reference_game_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    let mut p = play(objects, &setup);
    for _ in 0..2 {
        while p.ending().is_none() {
            p.step();
        }
        let counts = [1, 2, 3].map(|c| p.value(c).unwrap());
        assert_eq!(
            (counts, format!("{:016x}", p.fingerprint())),
            (REFERENCE_COUNTS, format!("{REFERENCE_PRINT:016x}"))
        );
        p.restart();
    }
}

const REFERENCE_COUNTS: [i64; 3] = [2, 8, 8];
pub(super) const REFERENCE_PRINT: u64 = 0x2b4a_3af0_1b56_846d;
