//! Les apparitions et le hasard (14p-2) : des copies d'un modèle, dans une zone, au plus tant à la
//! fois ; « seulement si… » ; un temps irrégulier ; et la même partie avec la même graine.

use std::collections::HashSet;

use glam::IVec3;

use super::*;
use crate::editor::{BodyKind, ObjectKind};

const HERO: u32 = 1;
const APPLE: u32 = 2;
const BOMB: u32 = 3;
const SKY: u32 = 4;
const GROUND: u32 = 5;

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

fn grouped(mut object: Object, group: &str) -> Object {
    object.group = group.into();
    object
}

/// Un héros au milieu, une pomme et une bombe à copier, posées loin du jeu, un ciel de 6 × 2 m à
/// 4 m de haut, un sol dessus à 0.
fn garden() -> Vec<Object> {
    vec![
        block(HERO, BodyKind::Fixed, [0, 0, 0], [600, 1000, 600]),
        grouped(
            block(APPLE, BodyKind::Ghost, [-9000, 0, 0], [400, 400, 400]),
            "Tombe",
        ),
        grouped(
            block(BOMB, BodyKind::Ghost, [-9000, 0, 2000], [400, 400, 400]),
            "Tombe",
        ),
        block(SKY, BodyKind::Ghost, [0, 4000, 0], [6000, 100, 2000]),
        block(GROUND, BodyKind::Fixed, [0, -200, 0], [20_000, 200, 20_000]),
    ]
}

fn one(id: u32) -> Target {
    Target::Object(ObjectId(id))
}

fn group(name: &str) -> Target {
    Target::Group(name.into())
}

/// Une copie quelque part dans le ciel, qui descend à cette vitesse.
fn fall(what: Target, speed: i32, most: u32) -> Action {
    Action::Spawn {
        what,
        at: one(SKY),
        spread: true,
        velocity: IVec3::new(0, -speed, 0),
        most,
    }
}

fn count(counter: u8) -> Action {
    Action::Count {
        counter,
        op: CountOp::Add,
        value: 1,
    }
}

fn rule(when: When, actions: Vec<Action>) -> Rule {
    Rule {
        when,
        only: vec![],
        actions,
    }
}

fn every(ms: u32, actions: Vec<Action>) -> Rule {
    rule(When::Every { ms, to: None }, actions)
}

fn game(physics: bool, rules: Vec<Rule>) -> PlaySetup {
    let counter = |id: u8| Counter {
        id,
        name: format!("c{id}"),
        start: 0,
        shown: true,
    };
    PlaySetup {
        hero: Some(Hero {
            object: ObjectId(HERO),
            speed: 3000,
            turn: false,
        }),
        counters: vec![counter(1), counter(2)],
        rules,
        physics: physics.then_some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
    }
}

fn play(objects: Vec<Object>, setup: &PlaySetup, luck: u64) -> Play {
    Play::with_luck(&SceneDoc::from_objects(objects).unwrap(), setup, 0, luck).unwrap()
}

fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

/// Les copies qu'on voit de cet objet.
fn copies(play: &Play, id: u32) -> Vec<&Body> {
    play.bodies()[play.tables.first_copy..]
        .iter()
        .filter(|b| b.object.id == ObjectId(id) && b.visible)
        .collect()
}

fn mm(b: &Body) -> [f64; 3] {
    [b.position.x, b.position.y, b.position.z].map(|v| v as f64 / FINE as f64)
}

#[test]
fn luck_is_fair_and_stays_in_its_bounds() {
    // La suite publiée de SplitMix64 pour cette graine : la même partout.
    let mut luck = Luck::new(1_234_567);
    assert_eq!(
        [luck.next(), luck.next(), luck.next()],
        [
            6_457_827_717_110_365_317,
            3_203_168_211_198_807_973,
            9_817_491_932_198_370_423
        ]
    );
    let mut seen = [0u32; 6];
    for _ in 0..60_000 {
        let n = luck.between(10, 15);
        seen[(n - 10) as usize] += 1;
    }
    for n in seen {
        assert!((9_600..=10_400).contains(&n), "{seen:?}");
    }
    assert_eq!(luck.below(0), 0);
    assert_eq!(luck.between(4, 4), 4);
}

#[test]
fn copies_appear_somewhere_in_the_zone_and_the_model_is_never_seen() {
    for physics in [false, true] {
        let setup = game(physics, vec![every(100, vec![fall(one(APPLE), 1000, 50)])]);
        let mut p = play(garden(), &setup, 3);
        run(&mut p, 1);
        assert!(copies(&p, APPLE).is_empty());
        run(&mut p, 180);
        let there = copies(&p, APPLE);
        assert_eq!(there.len(), 30, "une toutes les 100 ms, pendant 3 s");
        let places: HashSet<i64> = there.iter().map(|b| b.position.x).collect();
        assert!(places.len() > 25, "chacune à sa place");
        let (mut left, mut right) = (0.0f64, 0.0f64);
        for b in &there {
            let [x, y, z] = mm(b);
            // Elle tient en entier dans le ciel (6 × 2 m), et elle est descendue de son dessus.
            assert!(x.abs() <= 2800.0 && z.abs() <= 800.0, "{x} {z}");
            assert!((1000.0..=4100.0).contains(&y), "{y}");
            left = left.min(x);
            right = right.max(x);
        }
        assert!(left < -2000.0 && right > 2000.0, "sur toute la largeur");
        // Le modèle, lui, n'est pas dans la partie : ni visible, ni sur le chemin.
        let model = p.body(ObjectId(APPLE)).unwrap();
        assert!(!model.visible);
        assert_eq!(mm(model), [-9000.0, 0.0, 0.0]);
    }
}

#[test]
fn the_same_seed_is_the_same_game_and_another_one_is_not() {
    let setup = game(true, vec![every(200, vec![fall(group("Tombe"), 2000, 20)])]);
    let after = |setup: &PlaySetup, luck| {
        let mut p = play(garden(), setup, luck);
        run(&mut p, 200);
        p.fingerprint()
    };
    assert_eq!(after(&setup, 1), after(&setup, 1));
    let prints: HashSet<u64> = (0..20).map(|luck| after(&setup, luck)).collect();
    assert_eq!(prints.len(), 20);

    // Recommencer change de tirage… mais toujours de la même façon depuis la même graine.
    let mut p = play(garden(), &setup, 1);
    let mut again = Vec::new();
    for _ in 0..3 {
        run(&mut p, 200);
        again.push(p.fingerprint());
        p.restart();
    }
    assert_eq!(again.iter().collect::<HashSet<_>>().len(), 3);
    let mut q = play(garden(), &setup, 1);
    q.restart();
    run(&mut q, 200);
    assert_eq!(q.fingerprint(), again[1]);

    // Un jeu qui garde toujours le même tirage.
    let same = PlaySetup {
        seed: Some(42),
        ..setup
    };
    assert_eq!(after(&same, 1), after(&same, 2));
    let mut p = play(garden(), &same, 9);
    run(&mut p, 200);
    let first = p.fingerprint();
    p.restart();
    run(&mut p, 200);
    assert_eq!(p.fingerprint(), first);
}

#[test]
fn a_group_draws_one_of_its_models_each_time() {
    let setup = game(false, vec![every(100, vec![fall(group("Tombe"), 100, 50)])]);
    let mut p = play(garden(), &setup, 5);
    run(&mut p, 6 * 49 + 1);
    let (apples, bombs) = (copies(&p, APPLE).len(), copies(&p, BOMB).len());
    assert_eq!(apples + bombs, 49);
    assert!(apples > 12 && bombs > 12, "{apples} pommes, {bombs} bombes");
}

#[test]
fn never_more_than_asked_at_a_time_but_never_out_of_stock() {
    for physics in [false, true] {
        let setup = game(
            physics,
            vec![
                every(100, vec![fall(one(APPLE), 4000, 3), count(1)]),
                rule(
                    When::Touch {
                        a: one(GROUND),
                        b: one(APPLE),
                    },
                    vec![Action::Hide(Target::It), count(2)],
                ),
            ],
        );
        let mut p = play(garden(), &setup, 11);
        let mut most = 0;
        for _ in 0..1200 {
            p.step();
            most = most.max(copies(&p, APPLE).len());
        }
        assert_eq!(most, 3);
        // Une seconde de chute : la réserve de trois a servi bien plus de trois fois.
        assert!(p.value(2).unwrap() > 40, "{:?}", p.value(2));
    }
}

#[test]
fn a_copy_that_comes_back_at_once_can_be_caught_again() {
    // Elle réapparaît sur le héros au pas même où elle est cachée : c'est une autre pomme.
    for physics in [false, true] {
        let here = Action::Spawn {
            what: one(APPLE),
            at: Target::Hero,
            spread: false,
            velocity: IVec3::ZERO,
            most: 1,
        };
        let setup = game(
            physics,
            vec![
                rule(When::Start, vec![here.clone()]),
                rule(
                    When::Touch {
                        a: Target::Hero,
                        b: one(APPLE),
                    },
                    vec![count(1), Action::Hide(Target::It), here],
                ),
            ],
        );
        let mut p = play(garden(), &setup, 0);
        run(&mut p, 61);
        assert!(p.value(1).unwrap() >= 29, "{physics} {:?}", p.value(1));
    }
}

#[test]
fn a_copy_starts_with_the_orders_of_its_model() {
    // Des fantômes qui poursuivent le héros, arrivent l'un après l'autre, et l'attrapent.
    let chase = Action::Follow {
        target: one(APPLE),
        goal: Target::Hero,
        speed: 2000,
        away: false,
        range: 0,
        turn: true,
    };
    let arrive = |at, spread| Action::Spawn {
        what: one(APPLE),
        at,
        spread,
        velocity: IVec3::ZERO,
        most: 5,
    };
    for body in [BodyKind::Fixed, BodyKind::Ghost] {
        let mut objects = garden();
        objects[1].body = body;
        objects.push(block(9, BodyKind::Fixed, [5000, 0, 0], [500, 500, 500]));
        let red = Action::Color {
            target: one(APPLE),
            color: [255, 0, 0],
        };
        let setup = game(
            true,
            vec![
                rule(When::Start, vec![chase.clone(), red]),
                every(1000, vec![arrive(one(9), false)]),
                rule(
                    When::Touch {
                        a: Target::Hero,
                        b: one(APPLE),
                    },
                    vec![count(1), Action::Hide(Target::It)],
                ),
            ],
        );
        let mut p = play(objects, &setup, 0);
        run(&mut p, 90);
        let there = copies(&p, APPLE);
        assert_eq!(there.len(), 1);
        assert_eq!(there[0].color, [255, 0, 0]);
        assert!(mm(there[0])[0] < 4200.0, "en route : {:?}", mm(there[0]));
        run(&mut p, 330);
        assert!(p.value(1).unwrap() >= 3, "{body:?} {:?}", p.value(1));
    }

    // Un aller-retour part de l'endroit où la copie arrive, et « revenir » l'y remet.
    let round = Action::Patrol {
        target: one(APPLE),
        by: IVec3::new(0, 0, 2000),
        speed: 1000,
        turn: false,
    };
    let setup = game(
        false,
        vec![
            rule(When::Start, vec![round, arrive(one(SKY), true)]),
            rule(When::Button, vec![Action::Return(one(APPLE))]),
        ],
    );
    let mut p = play(garden(), &setup, 8);
    run(&mut p, 1);
    let from = copies(&p, APPLE)[0].position;
    assert!(from.x != 0);
    run(&mut p, 60);
    let after = copies(&p, APPLE)[0].position;
    assert_eq!(after - from, I64Vec3::new(0, 0, 1000 * FINE));
    p.press();
    run(&mut p, 1);
    assert_eq!(copies(&p, APPLE)[0].position, from);
}

#[test]
fn an_order_reaches_the_copies_already_there_but_not_the_reserve() {
    let setup = game(
        false,
        vec![
            every(100, vec![fall(one(APPLE), 100, 4)]),
            rule(
                When::Button,
                vec![
                    Action::Move {
                        target: one(APPLE),
                        velocity: IVec3::new(600, 0, 0),
                    },
                    // « Montrer » ne sort personne de la réserve.
                    Action::Show(group("Tombe")),
                ],
            ),
        ],
    );
    let mut p = play(garden(), &setup, 2);
    run(&mut p, 19);
    let places = |p: &Play| -> Vec<i64> { copies(p, APPLE).iter().map(|b| b.position.x).collect() };
    let before = places(&p);
    assert_eq!(before.len(), 3);
    p.press();
    run(&mut p, 2);
    let after = places(&p);
    assert_eq!(after.len(), 3);
    assert!(before.iter().zip(&after).all(|(b, a)| a - b == 10 * FINE));
    assert!(copies(&p, BOMB).is_empty());
    assert!(
        p.bodies()[..p.tables.first_copy]
            .iter()
            .all(|b| b.visible != b.idle)
    );
}

#[test]
fn a_zone_can_be_round_turned_hidden_or_one_of_a_group() {
    let there = |zone: Object, spread| {
        let id = zone.id.0;
        let mut objects = garden();
        objects.push(zone);
        let mut rules: Vec<Rule> = vec![rule(When::Start, vec![Action::Hide(one(id))])];
        rules.push(every(
            100,
            vec![Action::Spawn {
                what: one(APPLE),
                at: one(id),
                spread,
                velocity: IVec3::ZERO,
                most: 50,
            }],
        ));
        let mut p = play(objects, &game(false, rules), 4);
        run(&mut p, 301);
        let places: Vec<[f64; 3]> = copies(&p, APPLE).iter().map(|b| mm(b)).collect();
        assert_eq!(places.len(), 50);
        places
    };
    // Un disque de 4 m : jamais dans les coins de sa boîte.
    let mut disc = block(9, BodyKind::Ghost, [1000, 500, 0], [4400, 100, 4400]);
    disc.kind = ObjectKind::Cylinder;
    let places = there(disc, true);
    let far = |p: &[f64; 3]| (p[0] - 1000.0).hypot(p[2]);
    assert!(places.iter().all(|p| far(p) <= 2000.5 && p[1] == 600.0));
    assert!(places.iter().any(|p| far(p) > 1600.0));
    // Une bande de 8 × 0,4 m, tournée d'un quart de tour vers le fond : elle s'étend sur Z.
    let mut strip = block(9, BodyKind::Ghost, [0, 0, 0], [8400, 100, 400]);
    strip.yaw = 90;
    let places = there(strip, true);
    assert!(
        places
            .iter()
            .all(|p| p[0].abs() < 0.1 && p[2].abs() <= 4000.1)
    );
    assert!(places.iter().any(|p| p[2] > 2000.0) && places.iter().any(|p| p[2] < -2000.0));
    // De biais (30°), elle reste dans la bande.
    let mut strip = block(9, BodyKind::Ghost, [0, 0, 0], [8400, 100, 400]);
    strip.yaw = 30;
    let (sin, cos) = 30f64.to_radians().sin_cos();
    assert!(
        there(strip, true)
            .iter()
            .all(|p| (p[0] * sin + p[2] * cos).abs() < 0.1)
    );
    // « À la place de » : exactement là, posée comme lui.
    let spot = block(9, BodyKind::Ghost, [700, 300, -200], [400, 900, 400]);
    assert!(
        there(spot, false)
            .iter()
            .all(|p| *p == [700.0, 300.0, -200.0])
    );

    // Parmi trois nids, seulement ceux qu'on voit encore.
    let mut objects = garden();
    for (i, x) in [-3000, 0, 3000].into_iter().enumerate() {
        let nest = block(20 + i as u32, BodyKind::Ghost, [x, 0, 0], [400, 400, 400]);
        objects.push(grouped(nest, "Nid"));
    }
    let spawn = Action::Spawn {
        what: one(APPLE),
        at: group("Nid"),
        spread: false,
        velocity: IVec3::ZERO,
        most: 50,
    };
    let rules = vec![
        rule(When::Start, vec![Action::Hide(one(21))]),
        every(100, vec![spawn]),
    ];
    let mut p = play(objects, &game(false, rules), 4);
    run(&mut p, 301);
    let used: HashSet<i64> = copies(&p, APPLE).iter().map(|b| b.position.x).collect();
    assert_eq!(used, HashSet::from([-3000 * FINE, 3000 * FINE]));
}

#[test]
fn something_can_appear_where_another_one_was() {
    // Une pomme attrapée laisse une bombe à sa place, même si elle vient d'être cachée.
    let boom = Action::Spawn {
        what: one(BOMB),
        at: Target::It,
        spread: false,
        velocity: IVec3::ZERO,
        most: 10,
    };
    let setup = game(
        false,
        vec![
            every(300, vec![fall(one(APPLE), 3000, 10)]),
            rule(
                When::Touch {
                    a: one(GROUND),
                    b: one(APPLE),
                },
                vec![Action::Hide(Target::It), boom],
            ),
        ],
    );
    let mut p = play(garden(), &setup, 6);
    run(&mut p, 200);
    let bombs = copies(&p, BOMB);
    assert!(bombs.len() >= 5);
    assert!(
        bombs
            .iter()
            .all(|b| mm(b)[1].abs() < 60.0 && mm(b)[0].abs() <= 2800.0)
    );
}

#[test]
fn only_if_a_counter_or_luck_allows_it() {
    let only = |only: Vec<Condition>| Rule {
        when: When::Every { ms: 100, to: None },
        only,
        actions: vec![count(2)],
    };
    let after = |conditions: Vec<Condition>, seconds: u32| {
        let setup = game(false, vec![only(conditions), every(1000, vec![count(1)])]);
        let mut p = play(garden(), &setup, 21);
        run(&mut p, seconds * 60 + 1);
        p.value(2).unwrap()
    };
    let counter = |cmp, value| Condition::Counter {
        counter: 1,
        cmp,
        value,
    };
    // Le premier compteur vaut le nombre de secondes passées : la règle attend la quatrième.
    assert_eq!(after(vec![counter(Compare::AtLeast, 4)], 10), 60);
    // Entre la quatrième et la sixième : il faut que tout soit vrai.
    let between = vec![counter(Compare::AtLeast, 4), counter(Compare::AtMost, 5)];
    assert_eq!(after(between, 10), 20);
    // Une chance sur 5 : 1000 essais, environ 200 fois.
    let lucky = after(vec![Condition::Chance { of: 5 }], 100);
    assert!((160..=240).contains(&lucky), "{lucky}");
}

#[test]
fn an_irregular_beat_stays_between_its_two_times() {
    let setup = game(
        false,
        vec![rule(
            When::Every {
                ms: 1000,
                to: Some(3000),
            },
            vec![count(1)],
        )],
    );
    let mut p = play(garden(), &setup, 77);
    let (mut last, mut gaps, mut known) = (0u64, Vec::new(), 0);
    for step in 0..60 * 200u64 {
        p.step();
        if p.value(1).unwrap() != known {
            known = p.value(1).unwrap();
            gaps.push(step - last);
            last = step;
        }
    }
    assert!(gaps.iter().all(|g| (60..=180).contains(g)), "{gaps:?}");
    assert!(gaps.len() > 80 && gaps.len() < 120, "{}", gaps.len());
    assert!(gaps.iter().any(|g| *g < 80) && gaps.iter().any(|g| *g > 160));
}

#[test]
fn a_lost_copy_goes_back_to_the_reserve() {
    // Rien ne les cache : elles passent sous le sol et tombent. Deux à la fois, sans fin.
    for physics in [false, true] {
        let mut objects = garden();
        objects[1].body = if physics {
            BodyKind::Mobile
        } else {
            BodyKind::Ghost
        };
        // Un ciel à côté du sol.
        objects[3].position.x = 15_000;
        let setup = game(
            physics,
            vec![every(500, vec![fall(one(APPLE), 8000, 2), count(1)])],
        );
        let mut p = play(objects, &setup, 1);
        let mut seen = HashSet::new();
        for _ in 0..1200 {
            p.step();
            for b in copies(&p, APPLE) {
                assert!(mm(b)[1] > -10_600.0, "{:?}", mm(b));
                seen.insert(b.home.0.x);
            }
        }
        assert!(seen.len() > 10, "{physics} : {}", seen.len());
    }
}

#[test]
fn with_physics_copies_fall_bounce_and_the_model_blocks_nobody() {
    let mut objects = garden();
    // Une balle qui rebondit ; son modèle est posé en plein sur le chemin du héros.
    objects[1] = block(APPLE, BodyKind::Mobile, [1500, 0, 0], [400, 400, 400]);
    objects[1].kind = ObjectKind::Sphere;
    objects[1].bounce = 80;
    let setup = game(
        true,
        vec![rule(
            When::After { ms: 100 },
            vec![Action::Spawn {
                what: one(APPLE),
                at: one(SKY),
                spread: false,
                velocity: IVec3::new(0, 0, 1000),
                most: 1,
            }],
        )],
    );
    let mut p = play(objects, &setup, 0);
    p.set_input(1, 0);
    run(&mut p, 120);
    assert!(
        mm(p.hero().unwrap())[0] > 5900.0,
        "le modèle n'arrête pas le héros : {:?}",
        mm(p.hero().unwrap())
    );
    // Lancée du ciel (4 m) vers +Z, elle a touché le sol puis rebondi.
    let ball = copies(&p, APPLE)[0].clone();
    assert!(mm(&ball)[2] > 1000.0, "{:?}", mm(&ball));
    let mut p2 = play(
        {
            let mut o = garden();
            o[1] = ball.object.clone();
            o
        },
        &setup,
        0,
    );
    let (mut low, mut again) = (f64::MAX, 0.0f64);
    for _ in 0..150 {
        p2.step();
        if let Some(b) = copies(&p2, APPLE).first() {
            let y = mm(b)[1];
            if y < low {
                low = y;
                again = 0.0;
            } else {
                again = again.max(y);
            }
        }
    }
    assert!(low < 60.0 && again > 1500.0, "{low} {again}");
}

#[test]
fn wrong_orders_are_refused_with_a_reason() {
    let refused = |change: &dyn Fn(&mut PlaySetup)| {
        let mut setup = game(true, vec![every(500, vec![fall(one(APPLE), 1000, 5)])]);
        change(&mut setup);
        let doc = SceneDoc::from_objects(garden()).unwrap();
        Play::new(&doc, &setup, 0).unwrap_err().code()
    };
    let spawn = |what: Target, at: Target, speed: i32, most: u32| Action::Spawn {
        what,
        at,
        spread: true,
        velocity: IVec3::new(0, speed, 0),
        most,
    };
    let with = |a: Action| refused(&|s: &mut PlaySetup| s.rules[0].actions = vec![a.clone()]);
    assert_eq!(with(spawn(Target::Hero, one(SKY), 0, 5)), "invalid-spawn");
    assert_eq!(with(spawn(one(HERO), one(SKY), 0, 5)), "invalid-spawn");
    assert_eq!(with(spawn(Target::It, one(SKY), 0, 5)), "invalid-spawn");
    assert_eq!(with(spawn(one(99), one(SKY), 0, 5)), "unknown-object");
    assert_eq!(with(spawn(group("Rien"), one(SKY), 0, 5)), "unknown-group");
    assert_eq!(with(spawn(one(APPLE), one(99), 0, 5)), "unknown-object");
    assert_eq!(
        with(spawn(one(APPLE), Target::It, 0, 5)),
        "it-outside-trigger"
    );
    assert_eq!(
        with(spawn(one(APPLE), one(SKY), 50_001, 5)),
        "invalid-velocity"
    );
    assert_eq!(with(spawn(one(APPLE), one(SKY), 0, 0)), "invalid-most");
    assert_eq!(with(spawn(one(APPLE), one(SKY), 0, 51)), "invalid-most");
    // Le héros est du groupe : il ne peut pas servir de modèle.
    let doc = {
        let mut objects = garden();
        objects[0].group = "Tombe".into();
        SceneDoc::from_objects(objects).unwrap()
    };
    let setup = game(false, vec![every(500, vec![fall(group("Tombe"), 1000, 5)])]);
    assert_eq!(setup.validate(&doc).unwrap_err().code(), "invalid-spawn");

    let beat = |ms, to| refused(&|s: &mut PlaySetup| s.rules[0].when = When::Every { ms, to });
    assert_eq!(beat(1000, Some(1000)), "invalid-rhythm");
    assert_eq!(beat(1000, Some(500)), "invalid-rhythm");
    assert_eq!(beat(99, Some(500)), "invalid-timer");
    assert_eq!(beat(1000, Some(3_600_001)), "invalid-timer");

    let only = |c: Vec<Condition>| refused(&|s: &mut PlaySetup| s.rules[0].only = c.clone());
    let chance = |of| Condition::Chance { of };
    assert_eq!(only(vec![chance(1)]), "invalid-chance");
    assert_eq!(only(vec![chance(1001)]), "invalid-chance");
    assert_eq!(only(vec![chance(2); 4]), "too-many-conditions");
    let counter = |counter, value| Condition::Counter {
        counter,
        cmp: Compare::Equal,
        value,
    };
    assert_eq!(only(vec![counter(9, 0)]), "unknown-counter");
    assert_eq!(only(vec![counter(1, MAX_COUNT + 1)]), "invalid-value");
}

#[test]
fn copies_count_in_the_limits_of_the_game() {
    // Sept modèles de 50 copies : trop pour la réserve.
    let mut objects = garden();
    for i in 0..7 {
        let more = block(20 + i, BodyKind::Ghost, [0, 0, 0], [400, 400, 400]);
        objects.push(grouped(more, "Beaucoup"));
    }
    let doc = SceneDoc::from_objects(objects.clone()).unwrap();
    let code = |setup: PlaySetup, doc: &SceneDoc| setup.validate(doc).map_err(RuleError::code);
    let many = |most| {
        game(
            true,
            vec![every(500, vec![fall(group("Beaucoup"), 1000, most)])],
        )
    };
    assert_eq!(code(many(43), &doc), Err("too-many-copies"));
    assert_eq!(code(many(42), &doc), Ok(()));
    // Avec la physique, ceux qui poursuivent sont au plus 60, copies comprises.
    for o in &mut objects {
        o.body = BodyKind::Fixed;
    }
    let doc = SceneDoc::from_objects(objects.clone()).unwrap();
    let hunt = |most| {
        let mut setup = many(most);
        setup.rules[0].actions.push(Action::Follow {
            target: group("Beaucoup"),
            goal: Target::Hero,
            speed: 1000,
            away: false,
            range: 0,
            turn: false,
        });
        setup
    };
    assert_eq!(code(hunt(9), &doc), Err("too-many-walkers"));
    assert_eq!(code(hunt(8), &doc), Ok(()));
    // Et les objets mobiles au plus 300.
    for o in &mut objects {
        o.body = BodyKind::Mobile;
    }
    objects.extend((0..20).map(|i| block(50 + i, BodyKind::Mobile, [0, 0, 0], [400, 400, 400])));
    let doc = SceneDoc::from_objects(objects).unwrap();
    assert_eq!(code(many(42), &doc), Err("too-many-mobile"));
}

/// La partie de référence : elle se joue seule, avec tout ce que 14p-2 apporte, et finit avec la même
/// empreinte dans le moteur natif, dans le navigateur et sur Android. La même scène est écrite dans
/// `packages/engine/test/appear.ts` : changer l'une, c'est changer l'autre.
pub(super) fn reference() -> (Vec<Object>, PlaySetup) {
    let mut sky = block(SKY, BodyKind::Ghost, [0, 5000, 0], [7000, 100, 1200]);
    sky.yaw = 33;
    let mut nest = block(6, BodyKind::Ghost, [0, 0, -6000], [3000, 100, 3000]);
    nest.kind = ObjectKind::Cylinder;
    let mut ball = block(7, BodyKind::Mobile, [9000, 0, 0], [500, 500, 500]);
    ball.kind = ObjectKind::Sphere;
    ball.bounce = 60;
    let mut bomb = block(BOMB, BodyKind::Ghost, [9000, 0, 2000], [450, 450, 450]);
    bomb.kind = ObjectKind::Sphere;
    let objects = vec![
        block(HERO, BodyKind::Fixed, [0, 0, 0], [1500, 1000, 1500]),
        grouped(
            block(APPLE, BodyKind::Ghost, [9000, 0, 4000], [400, 400, 400]),
            "Tombe",
        ),
        grouped(bomb, "Tombe"),
        sky,
        block(GROUND, BodyKind::Fixed, [0, -200, 0], [20_000, 200, 20_000]),
        nest,
        ball,
        block(8, BodyKind::Fixed, [9000, 0, -4000], [500, 900, 500]),
    ];
    let spawn = |what, at, spread, velocity: [i32; 3], most| Action::Spawn {
        what,
        at,
        spread,
        velocity: IVec3::from(velocity),
        most,
    };
    let touch = |a, b, actions| rule(When::Touch { a, b }, actions);
    let beat = |ms, to, only, actions| Rule {
        when: When::Every { ms, to: Some(to) },
        only,
        actions,
    };
    let caught = Condition::Counter {
        counter: 1,
        cmp: Compare::AtLeast,
        value: 3,
    };
    let rules = vec![
        // Des loups naissent dans le nid et poursuivent le héros.
        rule(
            When::Start,
            vec![
                Action::Follow {
                    target: one(8),
                    goal: Target::Hero,
                    speed: 1700,
                    away: false,
                    range: 0,
                    turn: true,
                },
                Action::Hide(one(SKY)),
            ],
        ),
        beat(300, 900, vec![], vec![fall(group("Tombe"), 2500, 12)]),
        beat(500, 700, vec![caught], vec![fall(one(APPLE), 4000, 12)]),
        beat(
            400,
            1000,
            vec![Condition::Chance { of: 2 }],
            vec![spawn(one(8), one(6), true, [0, 0, 0], 4)],
        ),
        beat(
            800,
            1200,
            vec![],
            vec![spawn(one(7), one(SKY), true, [700, 0, -300], 8)],
        ),
        touch(
            Target::Hero,
            group("Tombe"),
            vec![count(1), Action::Hide(Target::It)],
        ),
        touch(
            one(GROUND),
            group("Tombe"),
            vec![
                Action::Hide(Target::It),
                spawn(one(7), Target::It, false, [0, 3000, 0], 8),
            ],
        ),
        touch(
            Target::Hero,
            one(8),
            vec![count(2), Action::Hide(Target::It)],
        ),
        rule(
            When::After { ms: 20_000 },
            vec![Action::End {
                win: true,
                text: "Fin".into(),
            }],
        ),
    ];
    let mut setup = game(true, rules);
    setup.seed = Some(2026);
    setup.counters[0].name = "Attrapés".into();
    setup.counters[1].name = "Loups".into();
    (objects, setup)
}

const REFERENCE_COUNTS: [i64; 2] = [14, 8];
pub(super) const REFERENCE_PRINT: u64 = 0x34e8_e0fc_6a52_12b3;

#[test]
fn appearing_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    let mut p = play(objects, &setup, 0);
    let mut most = [0usize; 4];
    while p.ending().is_none() {
        p.step();
        for (n, id) in most.iter_mut().zip([APPLE, BOMB, 7, 8]) {
            *n = (*n).max(copies(&p, id).len());
        }
        assert!(!p.overloaded());
    }
    let counts = [1, 2].map(|c| p.value(c).unwrap());
    assert!(most.iter().all(|&n| n >= 2), "de tout : {most:?}");
    assert_eq!(
        (counts, format!("{:016x}", p.fingerprint())),
        (REFERENCE_COUNTS, format!("{REFERENCE_PRINT:016x}"))
    );
}

/// Une grosse réserve d'objets mobiles, vidée et remplie sans arrêt : Rapier plantait dès le premier
/// pas quand elle était éteinte après coup (voir `World::new`).
#[test]
fn a_big_reserve_never_breaks_the_physics() {
    for (models, most) in [(1, 50), (3, 30), (6, 50)] {
        let mut objects = garden();
        for i in 0..models {
            let model = block(20 + i, BodyKind::Mobile, [0, 0, 0], [400, 400, 400]);
            objects.push(grouped(model, "Plein"));
        }
        let fill = (0..models).map(|i| fall(one(20 + i), 4000, most)).collect();
        let setup = game(
            true,
            vec![
                every(100, fill),
                rule(
                    When::Touch {
                        a: one(GROUND),
                        b: group("Plein"),
                    },
                    vec![count(1), Action::Hide(Target::It)],
                ),
            ],
        );
        let mut p = play(objects, &setup, 0);
        run(&mut p, 300);
        assert!(p.value(1).unwrap() > i64::from(models) * 20);
        assert!(
            p.bodies()
                .iter()
                .all(|b| b.position.abs().max_element() < LIMIT)
        );
    }
}

/// Ce que coûte une réserve pleine : `cargo test --release -- --ignored --nocapture cost_of_a_full`.
#[test]
#[ignore = "une mesure, pas un essai"]
fn cost_of_a_full_reserve() {
    for (body, name) in [(BodyKind::Ghost, "fantômes"), (BodyKind::Mobile, "mobiles")] {
        let mut objects = garden();
        objects[3].size = IVec3::new(18_000, 100, 18_000);
        for i in 0..6 {
            let id = 20 + i;
            objects.push(grouped(
                block(id, body, [0, 0, 0], [400, 400, 400]),
                "Plein",
            ));
        }
        let fill = (0..6).map(|i| fall(one(20 + i), 300, 50)).collect();
        let touch = When::Touch {
            a: Target::Hero,
            b: group("Plein"),
        };
        let setup = game(true, vec![every(100, fill), rule(touch, vec![count(1)])]);
        let mut p = play(objects, &setup, 0);
        run(&mut p, 320);
        let there = p.bodies()[p.tables.first_copy..].iter();
        let there = there.filter(|b| b.visible).count();
        let from = std::time::Instant::now();
        run(&mut p, 600);
        let ms = from.elapsed().as_secs_f64() * 1000.0 / 600.0;
        println!("{there} {name} : {ms:.3} ms par pas");
    }
}
