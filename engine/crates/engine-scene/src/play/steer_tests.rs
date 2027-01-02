//! Se conduire tout seul (14p) : poursuivre, fuir, faire des allers-retours, se tourner vers où
//! l'on va, avec et sans physique.

use std::collections::HashSet;

use glam::IVec3;

use super::steer::{heading, turned};
use super::*;
use crate::editor::{BodyKind, ObjectKind};

const HERO: u32 = 1;
const FOE: u32 = 2;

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

fn cube(id: u32, body: BodyKind, position: [i32; 3]) -> Object {
    block(id, body, position, [500, 500, 500])
}

/// Un sol de 20 × 20 m, dessus à 0.
fn ground() -> Object {
    block(100, BodyKind::Fixed, [0, -200, 0], [20_000, 200, 20_000])
}

fn foe() -> Target {
    Target::Object(ObjectId(FOE))
}

fn chase(speed: i32) -> Action {
    Action::Follow {
        target: foe(),
        goal: Target::Hero,
        speed,
        away: false,
        range: 0,
        turn: false,
    }
}

fn patrol(by: [i32; 3], speed: i32) -> Action {
    Action::Patrol {
        target: foe(),
        by: IVec3::from(by),
        speed,
        turn: false,
    }
}

/// Un jeu où ces actions se font au départ.
fn game(physics: bool, actions: Vec<Action>) -> PlaySetup {
    PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        hero: Some(Hero {
            object: ObjectId(HERO),
            speed: 2000,
            turn: false,
        }),
        counters: vec![Counter {
            id: 1,
            name: "Touché".into(),
            start: 0,
            shown: true,
        }],
        rules: vec![
            Rule {
                only: vec![],
                when: When::Start,
                actions,
            },
            Rule {
                only: vec![],
                when: When::Touch {
                    a: Target::Hero,
                    b: foe(),
                },
                actions: vec![Action::Count {
                    counter: 1,
                    op: CountOp::Add,
                    value: 1,
                }],
            },
        ],
        physics: physics.then_some(Physics {
            gravity: EARTH_GRAVITY,
        }),
    }
}

fn play(objects: Vec<Object>, setup: &PlaySetup) -> Play {
    Play::new(&SceneDoc::from_objects(objects).unwrap(), setup, 0).unwrap()
}

fn mm(play: &Play, id: u32) -> [f64; 3] {
    let p = play.body(ObjectId(id)).unwrap().position;
    [p.x, p.y, p.z].map(|v| v as f64 / FINE as f64)
}

fn degrees(play: &Play, id: u32) -> f64 {
    play.body(ObjectId(id)).unwrap().yaw as f64 / FINE as f64
}

fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

#[test]
fn a_direction_becomes_an_angle_everywhere_the_same() {
    // Le devant d'un objet regarde vers +Z ; +X est à 90°, -Z à 180°, -X à 270°.
    for (way, want) in [
        ([0, 0, 1], 0),
        ([1, 0, 1], 45),
        ([1, 0, 0], 90),
        ([1, 0, -1], 135),
        ([0, 0, -1], 180),
        ([-1, 0, -1], 225),
        ([-1, 0, 0], 270),
        ([-1, 0, 1], 315),
    ] {
        let way = I64Vec3::from(way) * 100_000;
        assert_eq!(heading(way), want * FINE, "{way}");
    }
    // Partout, l'angle est celui de la machine, arrondi au 1/60 de degré.
    for k in 0..3600 {
        let a = f64::from(k) * std::f64::consts::TAU / 3600.0;
        let way = I64Vec3::new((a.sin() * 1e9) as i64, 0, (a.cos() * 1e9) as i64);
        assert_eq!(heading(way), i64::from(k) * 6, "{k}");
    }
}

#[test]
fn turning_takes_the_short_way_round() {
    let left = I64Vec3::new(-1, 0, 0);
    // De 10° à 270° : par 0°, 12° par pas.
    assert_eq!(turned(10 * FINE, left, false, false), 358 * FINE);
    assert_eq!(turned(275 * FINE, left, false, false), 270 * FINE);
    // Sans direction (ou droit vers le haut), l'angle reste.
    assert_eq!(
        turned(10 * FINE, I64Vec3::new(0, 5, 0), false, false),
        10 * FINE
    );
}

#[test]
fn a_foe_reaches_a_hero_who_stands_still() {
    // Sans physique : 5 m en diagonale (3, 4) à 1 m/s. Il s'arrête à moitié sur le héros.
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [3000, 0, 4000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
        ],
        &game(false, vec![chase(1000)]),
    );
    run(&mut p, 61);
    let [x, _, z] = mm(&p, FOE);
    assert!(
        (x - 600.0).abs() < 0.1 && (z - 800.0).abs() < 0.1,
        "{x} {z}"
    );
    assert_eq!(p.value(1), Some(0));
    run(&mut p, 240);
    let [x, y, z] = mm(&p, FOE);
    assert!((x - 2850.0).abs() < 0.1 && y == 0.0 && (z - 3800.0).abs() < 0.1);
    assert_eq!(p.value(1), Some(1));
    // Arrivé, il ne bouge plus : l'image n'a pas à être redessinée.
    let still = p.revision();
    run(&mut p, 60);
    assert_eq!(p.revision(), still);
}

#[test]
fn a_faster_hero_escapes_and_a_slower_one_does_not() {
    let scene = || {
        vec![
            cube(HERO, BodyKind::Fixed, [2000, 0, 0]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
        ]
    };
    for (speed, caught) in [(1500, 0), (3000, 1)] {
        let mut p = play(scene(), &game(false, vec![chase(speed)]));
        p.set_input(1, 0);
        run(&mut p, 300);
        assert_eq!(p.value(1), Some(caught), "à {speed} mm/s");
    }
}

#[test]
fn fleeing_stops_out_of_reach() {
    // Il fuit à moins de 3 m : parti de 1 m, il s'arrête à 3 m.
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [0, 0, 0]),
            cube(FOE, BodyKind::Fixed, [1000, 0, 0]),
        ],
        &game(
            false,
            vec![Action::Follow {
                target: foe(),
                goal: Target::Hero,
                speed: 2000,
                away: true,
                range: 3000,
                turn: true,
            }],
        ),
    );
    run(&mut p, 300);
    let [x, _, z] = mm(&p, FOE);
    assert!((3000.0..3034.0).contains(&x) && z == 0.0, "{x} {z}");
    // Il s'éloigne vers +X : il s'est tourné de ce côté.
    assert_eq!(degrees(&p, FOE), 90.0);
}

#[test]
fn a_guard_sleeps_until_the_hero_comes_close_and_ignores_a_hidden_one() {
    let mut setup = game(
        false,
        vec![Action::Follow {
            target: foe(),
            goal: Target::Hero,
            speed: 1000,
            away: false,
            range: 2000,
            turn: false,
        }],
    );
    // Au bout de 5 s, le héros se cache.
    setup.rules.push(Rule {
        only: vec![],
        when: When::After { ms: 5000 },
        actions: vec![Action::Hide(Target::Hero)],
    });
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [6000, 0, 0]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
        ],
        &setup,
    );
    run(&mut p, 60);
    assert_eq!(mm(&p, FOE), [0.0; 3]);
    // Le héros revient vers lui à 2 m/s, s'arrête à 1 m : il se réveille.
    p.set_input(-1, 0);
    run(&mut p, 150);
    p.set_input(0, 0);
    run(&mut p, 89);
    let seen = mm(&p, FOE)[0];
    assert!(seen > 500.0, "{seen}");
    run(&mut p, 2);
    let hidden = mm(&p, FOE);
    run(&mut p, 120);
    assert_eq!(mm(&p, FOE), hidden);
}

#[test]
fn a_patrol_goes_there_and_back_and_up() {
    // Un ascenseur, sans physique : 1 m plus haut et 1 m plus loin, à 1 m/s.
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [9000, 0, 9000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
        ],
        &game(false, vec![patrol([0, 1000, 0], 1000)]),
    );
    run(&mut p, 61);
    assert_eq!(mm(&p, FOE), [0.0, 1000.0, 0.0]);
    run(&mut p, 60);
    assert_eq!(mm(&p, FOE), [0.0; 3]);
    run(&mut p, 30);
    assert_eq!(mm(&p, FOE), [0.0, 500.0, 0.0]);
}

#[test]
fn a_new_order_replaces_the_old_one() {
    let mut setup = game(false, vec![patrol([1000, 0, 0], 1000)]);
    setup.rules.push(Rule {
        only: vec![],
        when: When::Button,
        actions: vec![Action::Move {
            target: foe(),
            velocity: IVec3::ZERO,
        }],
    });
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [9000, 0, 0]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
        ],
        &setup,
    );
    run(&mut p, 31);
    p.press();
    run(&mut p, 1);
    let [x, ..] = mm(&p, FOE);
    run(&mut p, 60);
    assert_eq!(mm(&p, FOE)[0], x);
}

#[test]
fn the_hero_turns_where_it_walks_only_when_asked() {
    for turn in [false, true] {
        let mut setup = game(false, vec![chase(100)]);
        setup.hero.as_mut().unwrap().turn = turn;
        let mut p = play(
            vec![
                cube(HERO, BodyKind::Fixed, [5000, 0, 0]),
                cube(FOE, BodyKind::Fixed, [0, 0, 0]),
            ],
            &setup,
        );
        p.set_input(1, 0);
        run(&mut p, 30);
        assert_eq!(degrees(&p, HERO), if turn { 90.0 } else { 0.0 });
        // Il garde le dernier angle à l'arrêt.
        p.set_input(0, 0);
        run(&mut p, 30);
        assert_eq!(degrees(&p, HERO), if turn { 90.0 } else { 0.0 });
    }
}

#[test]
fn with_physics_a_wall_stops_the_foe() {
    // Le héros est à l'abri derrière un mur de 6 m de large : l'ennemi se colle au mur.
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [0, 0, -2000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 3000]),
            block(3, BodyKind::Fixed, [0, 0, 0], [6000, 1000, 200]),
            ground(),
        ],
        &game(true, vec![chase(2000)]),
    );
    run(&mut p, 600);
    let [x, y, z] = mm(&p, FOE);
    // Le mur a sa face à 100 mm, l'ennemi un demi-côté de 250 mm, et 5 mm d'écart.
    assert!(
        (z - 355.0).abs() < 1.0 && x.abs() < 1.0 && y.abs() < 1.0,
        "{x} {y} {z}"
    );
    assert_eq!(p.value(1), Some(0));
}

#[test]
fn with_physics_the_foe_touches_the_hero_without_pushing_it() {
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [0, 0, 0]),
            cube(FOE, BodyKind::Fixed, [3000, 0, 0]),
            ground(),
        ],
        &game(true, vec![chase(1500)]),
    );
    run(&mut p, 300);
    assert_eq!(p.value(1), Some(1), "touché une seule fois");
    let hero = mm(&p, HERO);
    assert!(hero.iter().all(|v| v.abs() < 1.0), "{hero:?}");
    let [x, ..] = mm(&p, FOE);
    assert!((x - 250.0).abs() < 1.0, "{x}");
    // Le héros n'est jamais coincé : il s'en va à travers lui, et l'ennemi, plus lent, le suit.
    p.set_input(1, 0);
    run(&mut p, 120);
    assert!((mm(&p, HERO)[0] - 4000.0).abs() < 1.0);
    // Rattrapé, il est touché une fois de plus, une seule.
    p.set_input(0, 0);
    run(&mut p, 120);
    assert_eq!(p.value(1), Some(2));
}

#[test]
fn a_faster_foe_that_catches_a_running_hero_counts_once() {
    for physics in [false, true] {
        let mut p = play(
            vec![
                cube(HERO, BodyKind::Fixed, [-6000, 0, 0]),
                cube(FOE, BodyKind::Fixed, [-9000, 0, 0]),
                ground(),
            ],
            &game(physics, vec![chase(4000)]),
        );
        p.set_input(1, 0);
        run(&mut p, 300);
        assert_eq!(p.value(1), Some(1), "physique : {physics}");
    }
}

#[test]
fn foes_fall_climb_small_steps_and_can_jump() {
    let mut setup = game(true, vec![chase(1000)]);
    setup.rules.push(Rule {
        only: vec![],
        when: When::Button,
        actions: vec![Action::Jump {
            target: foe(),
            height: 1000,
        }],
    });
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [-4000, 0, 0]),
            // Posé 50 cm au-dessus du sol : il tombe.
            cube(FOE, BodyKind::Fixed, [4000, 500, 0]),
            // Une marche de 15 cm entre les deux.
            block(3, BodyKind::Fixed, [0, 0, 0], [2000, 150, 2000]),
            ground(),
        ],
        &setup,
    );
    run(&mut p, 60);
    assert!(mm(&p, FOE)[1].abs() < 1.0);
    p.press();
    let mut top = 0.0f64;
    for _ in 0..60 {
        p.step();
        top = top.max(mm(&p, FOE)[1]);
    }
    assert!((top - 1000.0).abs() < 10.0, "{top}");
    run(&mut p, 120);
    let [x, y, _] = mm(&p, FOE);
    assert!(
        x.abs() < 1000.0 && (y - 150.0).abs() < 6.0,
        "sur la marche : {x} {y}"
    );
    run(&mut p, 240);
    assert_eq!(p.value(1), Some(1));
}

#[test]
fn a_ghost_flies_through_the_wall_and_up() {
    let mut p = play(
        vec![
            // Le héros est sur une caisse de 1 m, derrière un mur.
            cube(HERO, BodyKind::Fixed, [0, 1000, -2000]),
            cube(FOE, BodyKind::Ghost, [0, 0, 3000]),
            block(3, BodyKind::Fixed, [0, 0, 0], [6000, 3000, 200]),
            block(4, BodyKind::Fixed, [0, 0, -2000], [1000, 1000, 1000]),
            ground(),
        ],
        &game(true, vec![chase(2000)]),
    );
    run(&mut p, 240);
    assert_eq!(p.value(1), Some(1));
    let [_, y, z] = mm(&p, FOE);
    assert!(
        y > 900.0 && (-2000.0..-1700.0).contains(&z),
        "au-dessus de la caisse : {y} {z}"
    );
}

#[test]
fn a_platform_goes_up_and_down_but_a_walker_turns_back_at_a_wall() {
    // Une plateforme (elle ne poursuit jamais) monte sur ses rails.
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [5000, 0, 5000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
            ground(),
        ],
        &game(true, vec![patrol([0, 2000, 0], 1000)]),
    );
    run(&mut p, 121);
    assert_eq!(mm(&p, FOE), [0.0, 2000.0, 0.0]);

    // Un garde, qui poursuivra si on appuie, fait sa ronde à pied : le mur l'arrête à 2 m, il
    // repart dans l'autre sens au lieu de pousser contre.
    let mut setup = game(true, vec![patrol([4000, 0, 0], 1000)]);
    setup.rules.push(Rule {
        only: vec![],
        when: When::Button,
        actions: vec![chase(1000)],
    });
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [0, 0, 5000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
            block(3, BodyKind::Fixed, [2350, 0, 0], [200, 1000, 4000]),
            ground(),
        ],
        &setup,
    );
    let mut far = 0.0f64;
    let mut back = f64::MAX;
    for k in 0..360 {
        p.step();
        let x = mm(&p, FOE)[0];
        far = far.max(x);
        if k > 180 {
            back = back.min(x);
        }
    }
    assert!((1990.0..2000.0).contains(&far), "{far}");
    assert!(back.abs() < 20.0, "{back}");
}

#[test]
fn a_rolling_ball_can_chase_too() {
    let mut ball = cube(FOE, BodyKind::Mobile, [4000, 0, 0]);
    ball.kind = ObjectKind::Sphere;
    let mut p = play(
        vec![cube(HERO, BodyKind::Fixed, [0, 0, 0]), ball, ground()],
        &game(true, vec![chase(1500)]),
    );
    run(&mut p, 240);
    assert_eq!(p.value(1), Some(1));
}

#[test]
fn turning_next_to_a_wall_never_gets_stuck_in_it() {
    // Un héros long de 1,2 m et large de 30 cm marche le long d'un mur, se retourne, repart.
    let mut hero = block(HERO, BodyKind::Fixed, [0, 0, 1000], [300, 500, 1200]);
    hero.name = "Long".into();
    let mut setup = game(true, vec![]);
    setup.hero.as_mut().unwrap().turn = true;
    setup.rules.remove(0);
    let mut p = play(
        vec![
            hero,
            cube(FOE, BodyKind::Fixed, [9000, 0, 9000]),
            block(3, BodyKind::Fixed, [0, 0, 0], [12_000, 1000, 200]),
            ground(),
        ],
        &setup,
    );
    // Contre le mur (vers le fond), puis à droite en le frôlant, puis à gauche, puis il s'éloigne.
    let mut x = 0.0;
    for (dx, dy, want) in [(0, 1, 0.0), (1, 1, 1.0), (-1, 1, -1.0), (0, -1, 0.0)] {
        p.set_input(dx, dy);
        run(&mut p, 90);
        let [now, _, z] = mm(&p, HERO);
        assert!((now - x) * want >= 0.0, "vers {want} : de {x} à {now}");
        if want != 0.0 {
            assert!((now - x).abs() > 1500.0, "bloqué : de {x} à {now}");
        }
        assert!(z > 400.0, "dans le mur : {z}");
        x = now;
    }
    assert!(mm(&p, HERO)[2] > 3000.0);
    assert_eq!(degrees(&p, HERO), 0.0);
}

#[test]
fn returning_puts_a_guard_back_on_its_round() {
    let mut setup = game(true, vec![patrol([3000, 0, 0], 1000)]);
    setup.rules.push(Rule {
        only: vec![],
        when: When::Button,
        actions: vec![Action::Return(foe())],
    });
    let mut p = play(
        vec![
            cube(HERO, BodyKind::Fixed, [0, 0, 5000]),
            cube(FOE, BodyKind::Fixed, [0, 0, 0]),
            ground(),
        ],
        &setup,
    );
    // Sur le chemin du retour, il est remis à sa place : il repart vers le bout.
    run(&mut p, 240);
    p.press();
    run(&mut p, 1);
    assert_eq!(mm(&p, FOE), [0.0; 3]);
    run(&mut p, 60);
    assert_eq!(mm(&p, FOE), [1000.0, 0.0, 0.0]);
}

#[test]
fn wrong_orders_are_refused_with_a_reason() {
    let objects = || {
        let mut foe = cube(FOE, BodyKind::Fixed, [0, 0, 0]);
        foe.group = "Loups".into();
        vec![cube(HERO, BodyKind::Fixed, [5000, 0, 0]), foe, ground()]
    };
    let doc = SceneDoc::from_objects(objects()).unwrap();
    let follow = |target: Target, goal: Target, speed, range| Action::Follow {
        target,
        goal,
        speed,
        away: false,
        range,
        turn: false,
    };
    let wolves = || Target::Group("Loups".into());
    for (action, want) in [
        (chase(99), RuleProblem::BadPace),
        (chase(20_001), RuleProblem::BadPace),
        (follow(foe(), Target::Hero, 1000, 99), RuleProblem::BadRange),
        (
            follow(foe(), Target::Hero, 1000, 1_000_001),
            RuleProblem::BadRange,
        ),
        (follow(foe(), wolves(), 1000, 0), RuleProblem::BadGoal),
        (
            follow(Target::Hero, foe(), 1000, 0),
            RuleProblem::HeroSteered,
        ),
        (
            follow(Target::Object(ObjectId(HERO)), foe(), 1000, 0),
            RuleProblem::HeroSteered,
        ),
        (
            follow(foe(), Target::Object(ObjectId(77)), 1000, 0),
            RuleProblem::UnknownObject,
        ),
        (
            follow(foe(), Target::It, 1000, 0),
            RuleProblem::ItOutsideTrigger,
        ),
        (patrol([0, 0, 0], 1000), RuleProblem::BadPath),
        (patrol([0, 500_001, 0], 1000), RuleProblem::BadPath),
        (patrol([1000, 0, 0], 0), RuleProblem::BadPace),
    ] {
        let e = Play::new(&doc, &game(false, vec![action]), 0).unwrap_err();
        assert_eq!((e.rule, e.problem), (Some(0), want));
    }
    // Le héros, s'il est du groupe visé, continue de suivre le joueur.
    let mut objects = objects();
    objects[0].group = "Loups".into();
    let mut p = play(
        objects,
        &game(false, vec![follow(wolves(), Target::Hero, 1000, 0)]),
    );
    run(&mut p, 60);
    assert_eq!(mm(&p, HERO), [5000.0, 0.0, 0.0]);
    assert!(mm(&p, FOE)[0] > 900.0);
}

/// Un héros au milieu, `n` poursuivants tout autour, sur un sol entouré de murs.
fn crowd(n: u32) -> (Vec<Object>, PlaySetup) {
    let mut objects = vec![cube(HERO, BodyKind::Fixed, [0, 0, 0]), ground()];
    for k in 0..n {
        let (x, z) = ((k % 10) as i32, (k / 10) as i32);
        let mut foe = cube(
            200 + k,
            BodyKind::Fixed,
            [x * 900 - 4050, 0, 3000 + z * 900],
        );
        foe.group = "Loups".into();
        objects.push(foe);
    }
    let mut setup = game(
        true,
        vec![Action::Follow {
            target: Target::Group("Loups".into()),
            goal: Target::Hero,
            speed: 1500,
            away: false,
            range: 0,
            turn: true,
        }],
    );
    setup.rules[1].when = When::Touch {
        a: Target::Hero,
        b: Target::Group("Loups".into()),
    };
    (objects, setup)
}

#[test]
fn a_crowd_of_foes_is_the_same_game_every_time() {
    let run_it = || {
        let (objects, setup) = crowd(MAX_WALKERS as u32);
        let mut p = play(objects, &setup);
        for k in 0..300 {
            p.set_input([1, 0, -1][k / 100], -1);
            p.step();
        }
        assert!(p.value(1).unwrap() > 0);
        // Ils se gênent, mais ne se rentrent pas dedans : aucun n'est à la place d'un autre.
        let places: HashSet<_> = p
            .bodies()
            .iter()
            .map(|b| b.position / (100 * FINE))
            .collect();
        assert_eq!(places.len(), p.bodies().len());
        p.fingerprint()
    };
    assert_eq!(run_it(), run_it());
    let (objects, setup) = crowd(MAX_WALKERS as u32 + 1);
    let doc = SceneDoc::from_objects(objects).unwrap();
    let e = Play::new(&doc, &setup, 0).unwrap_err();
    assert_eq!((e.rule, e.problem), (None, RuleProblem::TooManyWalkers));
}

/// Combien coûte un pas avec le plus d'ennemis permis (`cargo test --release -- --ignored`).
#[test]
#[ignore = "mesure, à lancer à la main"]
fn cost_of_a_crowd() {
    for (n, turn, moving) in [
        (0, false, false),
        (0, false, true),
        (1, false, true),
        (1, true, true),
        (30, false, true),
        (30, true, true),
        (60, true, true),
    ] {
        let (objects, mut setup) = crowd(n.max(1));
        if n == 0 {
            setup.rules.clear();
        } else if let Action::Follow { turn: t, .. } = &mut setup.rules[0].actions[0] {
            *t = turn;
        }
        let mut p = play(objects, &setup);
        p.set_input(0, i32::from(moving));
        let start = std::time::Instant::now();
        run(&mut p, 300);
        println!(
            "{n} ennemis, tournent {turn}, héros en marche {moving} : {:?} par pas",
            start.elapsed() / 300
        );
    }
    // La même foule, arrêtée par un mur.
    for n in [1, 10, 60] {
        let (mut objects, setup) = crowd(n);
        objects.push(block(3, BodyKind::Fixed, [0, 0, 1500], [19_000, 1000, 200]));
        let mut p = play(objects, &setup);
        run(&mut p, 120);
        let start = std::time::Instant::now();
        run(&mut p, 300);
        println!(
            "{n} ennemis contre un mur : {:?} par pas",
            start.elapsed() / 300
        );
    }
}

/// La scène de référence (packages/engine/test/steer.ts a la même) : un loup poursuit le héros, un
/// lapin le fuit, un garde fait sa ronde, un ascenseur monte et descend avec un tonneau, une
/// chauve-souris traverse le mur. Rien au clavier : la partie finit seule à 10 s.
pub(super) fn reference() -> (Vec<Object>, PlaySetup) {
    let mut bat = cube(7, BodyKind::Ghost, [4000, 1500, -3000]);
    bat.yaw = 90;
    let mut barrel = block(6, BodyKind::Mobile, [-3000, 200, -3000], [400, 600, 400]);
    barrel.kind = ObjectKind::Cylinder;
    let objects = vec![
        cube(1, BodyKind::Fixed, [0, 0, 0]),
        cube(2, BodyKind::Fixed, [3000, 0, 3000]),
        cube(3, BodyKind::Fixed, [1500, 0, -1000]),
        cube(4, BodyKind::Fixed, [-3000, 0, 1500]),
        block(5, BodyKind::Fixed, [-3000, 0, -3000], [1000, 200, 1000]),
        barrel,
        bat,
        block(8, BodyKind::Fixed, [1500, 0, 1800], [1500, 800, 200]),
        ground(),
    ];
    let one = |id| Target::Object(ObjectId(id));
    let follow = |id, speed, away, range| Action::Follow {
        target: one(id),
        goal: Target::Hero,
        speed,
        away,
        range,
        turn: true,
    };
    let round = |id, by, speed, turn| Action::Patrol {
        target: one(id),
        by: IVec3::from(by),
        speed,
        turn,
    };
    let walk = |ms, x, z| Rule {
        only: vec![],
        when: When::After { ms },
        actions: vec![Action::Move {
            target: Target::Hero,
            velocity: IVec3::new(x, 0, z),
        }],
    };
    let mut setup = game(
        true,
        vec![
            follow(2, 1500, false, 0),
            follow(3, 1200, true, 3000),
            round(4, [2000, 0, 0], 1000, true),
            round(5, [0, 1500, 0], 700, false),
            follow(7, 900, false, 0),
        ],
    );
    setup.hero.as_mut().unwrap().turn = true;
    setup.rules[1].actions.push(Action::Return(foe()));
    setup.rules.extend([
        walk(500, 1500, 0),
        walk(4000, 0, -1200),
        walk(7000, 0, 0),
        Rule {
            only: vec![],
            when: When::After { ms: 10_000 },
            actions: vec![Action::End {
                win: true,
                text: "Fin".into(),
            }],
        },
    ]);
    (objects, setup)
}

#[test]
fn steering_ends_the_same_everywhere() {
    let run_it = || {
        let (objects, setup) = reference();
        let mut p = play(objects, &setup);
        while p.ending().is_none() && p.steps() < 700 {
            p.step();
        }
        assert!(p.ending().is_some());
        p
    };
    let end = run_it();
    assert_eq!(end.fingerprint(), run_it().fingerprint());
    // Chacun a fait ce qu'on lui demande : le loup a attrapé, le lapin est loin, le garde est sur sa ronde.
    assert!(end.value(1).unwrap() > 0);
    let [hero, rabbit, guard] = [1, 3, 4].map(|id| mm(&end, id));
    assert!((hero[0] - rabbit[0]).hypot(hero[2] - rabbit[2]) > 2500.0);
    assert!((-3000.0..=-1000.0).contains(&guard[0]) && guard[2] == 1500.0);
    // Le même nombre partout : le navigateur et l'émulateur Android le retrouvent.
    assert_eq!(
        (end.value(1), end.fingerprint()),
        (Some(REFERENCE_CAUGHT), REFERENCE_PRINT),
        "{:#x}",
        end.fingerprint()
    );
}

/// Combien de fois le loup attrape le héros, et l'empreinte à la fin (10 s).
const REFERENCE_CAUGHT: i64 = 1;
pub(super) const REFERENCE_PRINT: u64 = 0xfd1b_e826_385a_20ae;
