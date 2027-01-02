use glam::{IVec3, Vec3};

use super::*;
use crate::Scene;
use crate::editor::{BodyKind, NoAssets, ObjectKind};

fn object(id: u32, kind: ObjectKind, x: i32, z: i32, group: &str) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("o{id}"),
        kind,
        position: IVec3::new(x, 0, z),
        yaw: 0,
        size: IVec3::splat(500),
        color: [200, 200, 200],
        group: group.into(),
        body: BodyKind::Fixed,
        bounce: 0,
        matter: None,
        life: None,
        mood: None,
        alive: false,
        set: 0,
    }
}

/// Le jeu de référence : le héros (0) au centre, trois pièces à 1, 2 et 3 m sur sa droite, une
/// lave (4) loin derrière.
fn coins_doc() -> SceneDoc {
    SceneDoc::from_objects(vec![
        object(0, ObjectKind::Cube, 0, 0, ""),
        object(1, ObjectKind::Sphere, 1000, 0, "Pièce"),
        object(2, ObjectKind::Sphere, 2000, 0, "Pièce"),
        object(3, ObjectKind::Cylinder, 3000, 0, "Pièce"),
        object(4, ObjectKind::Cube, 0, 10_000, ""),
    ])
    .unwrap()
}

fn score() -> Counter {
    Counter {
        id: 1,
        name: "Score".into(),
        start: 0,
        shown: true,
    }
}

fn coins_setup() -> PlaySetup {
    PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        physics: None,
        hero: Some(Hero {
            object: ObjectId(0),
            speed: 2000,
            turn: false,
        }),
        counters: vec![score()],
        rules: vec![
            Rule {
                only: vec![],
                when: When::Touch {
                    a: Target::Hero,
                    b: Target::Group("Pièce".into()),
                },
                actions: vec![
                    Action::Hide(Target::It),
                    Action::Count {
                        counter: 1,
                        op: CountOp::Add,
                        value: 1,
                    },
                ],
            },
            Rule {
                only: vec![],
                when: When::Counter {
                    counter: 1,
                    cmp: Compare::AtLeast,
                    value: 3,
                },
                actions: vec![Action::End {
                    win: true,
                    text: "Gagné !".into(),
                }],
            },
        ],
    }
}

fn run_until_end(play: &mut Play, max: u64) -> u64 {
    for _ in 0..max {
        if play.ending().is_some() {
            break;
        }
        play.step();
    }
    play.steps()
}

#[test]
fn the_engine_steps_sixty_times_a_second() {
    assert_eq!(engine_core::step::FIXED_DT, 1.0 / STEPS_PER_SECOND as f32);
}

#[test]
fn collecting_three_coins_wins() {
    let mut play = Play::new(&coins_doc(), &coins_setup(), 0).unwrap();
    play.set_input(1, 0);
    let steps = run_until_end(&mut play, 10_000);
    assert_eq!(play.value(1), Some(3));
    assert_eq!(
        play.ending(),
        Some(&Ending {
            win: true,
            text: "Gagné !".into()
        })
    );
    // 2 m/s, la dernière pièce (bord gauche à 2,75 m) touchée quand le bord droit du héros
    // (0,25 m) la dépasse : 2,5 m à parcourir, soit 75 pas ; la fin arrive au pas suivant.
    assert_eq!(steps, 77, "toujours le même nombre de pas");
    let hidden: Vec<u32> = play
        .bodies()
        .iter()
        .filter(|b| !b.visible)
        .map(|b| b.object.id.0)
        .collect();
    assert_eq!(hidden, [1, 2, 3]);
    // Une partie finie ne bouge plus.
    let print = play.fingerprint();
    play.step();
    assert_eq!(play.fingerprint(), print);
}

#[test]
fn the_same_game_gives_the_same_result() {
    let script = |play: &mut Play| {
        for k in 0..400 {
            let dx = [1, 0, -1, 1][k / 100];
            let dy = [0, 1, 0, -1][(k / 37) % 4];
            play.set_input(dx, dy);
            if k % 50 == 0 {
                play.press();
            }
            play.step();
        }
        play.fingerprint()
    };
    let mut setup = coins_setup();
    setup.rules.push(Rule {
        only: vec![],
        when: When::Every { ms: 700, to: None },
        actions: vec![Action::Spin {
            target: Target::Object(ObjectId(4)),
            speed: 45,
        }],
    });
    setup.rules.push(Rule {
        only: vec![],
        when: When::Button,
        actions: vec![Action::Move {
            target: Target::Object(ObjectId(4)),
            velocity: IVec3::new(-300, 0, 0),
        }],
    });
    let a = script(&mut Play::new(&coins_doc(), &setup, 30).unwrap());
    let b = script(&mut Play::new(&coins_doc(), &setup, 30).unwrap());
    assert_eq!(a, b);
    let c = script(&mut Play::new(&coins_doc(), &setup, 31).unwrap());
    assert_ne!(a, c, "une autre caméra, d'autres directions");
}

#[test]
fn the_hero_moves_where_the_camera_looks() {
    // Caméra à 0° : elle regarde vers -Z ; la droite de l'écran est +X.
    let mut play = Play::new(&coins_doc(), &coins_setup(), 0).unwrap();
    play.set_input(0, 1);
    play.step();
    let hero = play.hero().unwrap();
    assert_eq!(hero.position, I64Vec3::new(0, 0, -2000));
    // Caméra à 90° (à droite de la scène, regardant vers -X) : « vers le haut » est -X.
    let mut play = Play::new(&coins_doc(), &coins_setup(), 90).unwrap();
    play.set_input(0, 1);
    play.step();
    assert_eq!(play.hero().unwrap().position, I64Vec3::new(-2000, 0, 0));
    // En diagonale, pas plus vite.
    let mut play = Play::new(&coins_doc(), &coins_setup(), 0).unwrap();
    play.set_input(1, 1);
    play.step();
    let p = play.hero().unwrap().position;
    assert_eq!(p, I64Vec3::new(1414, 0, -1414));
    // 60 pas à 2 m/s : exactement 2 m (2000 mm × 60).
    let mut play = Play::new(&coins_doc(), &coins_setup(), 0).unwrap();
    play.set_input(-1, 0);
    for _ in 0..60 {
        play.step();
    }
    assert_eq!(
        play.hero().unwrap().position,
        I64Vec3::new(-2000 * FINE, 0, 0)
    );
    assert!((play.hero().unwrap().position_m() - Vec3::new(-2.0, 0.0, 0.0)).length() < 1e-6);
}

#[test]
fn timers_ring_on_time() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        counters: vec![score()],
        rules: vec![
            Rule {
                only: vec![],
                when: When::Every { ms: 1000, to: None },
                actions: vec![Action::Count {
                    counter: 1,
                    op: CountOp::Add,
                    value: 1,
                }],
            },
            Rule {
                only: vec![],
                when: When::After { ms: 2500 },
                actions: vec![Action::Say {
                    text: "Vite !".into(),
                    ms: 500,
                    who: None,
                    voice: None,
                }],
            },
            Rule {
                only: vec![],
                when: When::Start,
                actions: vec![Action::Count {
                    counter: 1,
                    op: CountOp::Set,
                    value: 10,
                }],
            },
        ],
        ..PlaySetup::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    play.step();
    assert_eq!(play.value(1), Some(10), "au départ");
    for _ in 1..60 {
        play.step();
    }
    assert_eq!(play.value(1), Some(10), "pas encore une seconde");
    play.step();
    assert_eq!(play.value(1), Some(11), "au pas 60 : une seconde");
    while play.steps() < 150 {
        play.step();
    }
    assert_eq!(play.message(), None);
    play.step();
    assert_eq!(play.message(), Some("Vite !"), "au pas 150 : 2,5 s");
    while play.steps() < 180 {
        play.step();
    }
    assert_eq!(
        play.message(),
        Some("Vite !"),
        "montré pendant 30 pas (0,5 s)"
    );
    play.step();
    assert_eq!(play.message(), None);
    assert_eq!(play.value(1), Some(13));
    assert!(rings(6, 100, false));
    assert!(!rings(5, 100, false));
    assert_eq!(steps_of(100), 6);
    assert_eq!(steps_of(1), 1);
}

#[test]
fn a_counter_rule_fires_once_each_time_the_condition_becomes_true() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        counters: vec![
            score(),
            Counter {
                id: 2,
                name: "Fois".into(),
                start: 0,
                shown: false,
            },
        ],
        rules: vec![
            Rule {
                only: vec![],
                when: When::Button,
                actions: vec![Action::Count {
                    counter: 1,
                    op: CountOp::Add,
                    value: 1,
                }],
            },
            Rule {
                only: vec![],
                when: When::Every { ms: 1000, to: None },
                actions: vec![Action::Count {
                    counter: 1,
                    op: CountOp::Set,
                    value: 0,
                }],
            },
            Rule {
                only: vec![],
                when: When::Counter {
                    counter: 1,
                    cmp: Compare::Equal,
                    value: 2,
                },
                actions: vec![Action::Count {
                    counter: 2,
                    op: CountOp::Add,
                    value: 1,
                }],
            },
        ],
        ..PlaySetup::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    play.press();
    play.press();
    play.step(); // Score = 2 : la condition devient vraie.
    assert_eq!(play.value(2), Some(0));
    play.step(); // Elle déclenche sa règle au pas suivant.
    assert_eq!(play.value(2), Some(1));
    for _ in 0..10 {
        play.step();
    }
    assert_eq!(
        play.value(2),
        Some(1),
        "une seule fois tant qu'elle reste vraie"
    );
    while play.steps() <= 60 {
        play.step(); // La minuterie remet le score à 0.
    }
    assert_eq!(play.value(1), Some(0));
    play.press();
    play.step();
    play.press();
    play.step();
    play.step();
    assert_eq!(
        play.value(2),
        Some(2),
        "de nouveau vraie : de nouveau déclenchée"
    );
}

#[test]
fn touching_starts_once_and_hidden_objects_touch_nothing() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        physics: None,
        hero: Some(Hero {
            object: ObjectId(0),
            speed: 1000,
            turn: false,
        }),
        counters: vec![score()],
        rules: vec![Rule {
            only: vec![],
            when: When::Touch {
                a: Target::Hero,
                b: Target::Object(ObjectId(1)),
            },
            actions: vec![Action::Count {
                counter: 1,
                op: CountOp::Add,
                value: 1,
            }],
        }],
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    play.set_input(1, 0);
    // Le héros entre dans la pièce puis la traverse : un seul contact.
    for _ in 0..90 {
        play.step();
    }
    assert_eq!(play.value(1), Some(1));
    // Il revient (il la touche de nouveau en la retraversant).
    play.set_input(-1, 0);
    for _ in 0..90 {
        play.step();
    }
    assert_eq!(play.value(1), Some(2));
}

#[test]
fn shapes_touch_like_they_look() {
    let foot = |kind: ObjectKind, x: i32, z: i32, yaw: i32| {
        let mut o = object(0, kind, x, z, "");
        o.yaw = yaw;
        Footprint::of(&Body::new(&o, None))
    };
    let cube = |x, z, yaw| foot(ObjectKind::Cube, x, z, yaw);
    let ball = |x, z| foot(ObjectKind::Sphere, x, z, 0);
    // Deux cubes de 50 cm : côte à côte sans se chevaucher, puis d'un millimètre.
    assert!(!cube(0, 0, 0).overlaps(&cube(500, 0, 0)));
    assert!(cube(0, 0, 0).overlaps(&cube(499, 0, 0)));
    // Tourné de 45°, un cube déborde : sa pointe atteint 35 cm du centre.
    assert!(cube(0, 0, 0).overlaps(&cube(560, 0, 45)));
    assert!(!cube(0, 0, 0).overlaps(&cube(610, 0, 45)));
    // Deux boules de 50 cm : en contact dès que leurs centres sont à moins de 50 cm, en biais
    // aussi (√(354² + 354²) ≈ 500,6 mm : pas de contact).
    assert!(ball(0, 0).overlaps(&ball(499, 0)));
    assert!(ball(0, 0).overlaps(&ball(353, 353)));
    assert!(!ball(0, 0).overlaps(&ball(354, 354)));
    // Une boule contre le coin d'un cube : le coin est plus loin que le côté.
    assert!(cube(0, 0, 0).overlaps(&ball(499, 0)));
    assert!(!cube(0, 0, 0).overlaps(&ball(450, 450)));
    // Pas à la même hauteur : pas de contact.
    let mut high = object(0, ObjectKind::Cube, 0, 0, "");
    high.position.y = 500;
    assert!(!cube(0, 0, 0).overlaps(&Footprint::of(&Body::new(&high, None))));
    high.position.y = 499;
    assert!(cube(0, 0, 0).overlaps(&Footprint::of(&Body::new(&high, None))));
}

#[test]
fn restart_and_return_bring_things_back() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        physics: None,
        hero: Some(Hero {
            object: ObjectId(0),
            speed: 1000,
            turn: false,
        }),
        counters: vec![Counter {
            start: 5,
            ..score()
        }],
        rules: vec![
            Rule {
                only: vec![],
                when: When::Touch {
                    a: Target::Hero,
                    b: Target::Group("Pièce".into()),
                },
                actions: vec![
                    Action::Return(Target::Hero),
                    Action::Color {
                        target: Target::It,
                        color: [255, 0, 0],
                    },
                    Action::Count {
                        counter: 1,
                        op: CountOp::Add,
                        value: -1,
                    },
                ],
            },
            Rule {
                only: vec![],
                when: When::Button,
                actions: vec![Action::Restart],
            },
        ],
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    let start = play.fingerprint();
    play.set_input(1, 0);
    for _ in 0..60 {
        play.step();
    }
    assert_eq!(play.value(1), Some(4));
    assert_eq!(play.body(ObjectId(1)).unwrap().color, [255, 0, 0]);
    assert!(play.hero().unwrap().position.x < 30_000, "revenu au départ");
    play.press();
    play.step();
    assert_eq!(play.steps(), 0);
    assert_eq!(play.fingerprint(), start, "tout est comme au départ");
    assert_eq!(play.value(1), Some(5));
}

#[test]
fn an_object_keeps_its_matter_while_playing() {
    use engine_core::matter::{Matter, MatterKind};
    let lava = Matter::new(MatterKind::Lava, [60, 40, 50]);
    let mut pool = object(4, ObjectKind::Cube, 0, 3000, "");
    pool.matter = lava;
    let doc = SceneDoc::from_objects(vec![pool]).unwrap();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        rules: vec![Rule {
            only: vec![],
            when: When::Start,
            actions: vec![Action::Color {
                target: Target::Object(ObjectId(4)),
                color: [0, 255, 0],
            }],
        }],
        ..Default::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    let mut view = PlayView::new();
    let mut scene = Scene::new();
    let mut frame = engine_core::frame::FrameData::default();
    for color in [None, Some(Vec3::Y)] {
        view.sync(&play, &mut scene, &NoAssets, false);
        scene.fixed_update();
        scene.frame(&mut frame);
        assert_eq!(frame.items[0].material.matter, lava);
        // La couleur changée par une règle teinte la lave.
        if let Some(color) = color {
            assert_eq!(frame.items[0].material.color, color);
        }
        play.step();
    }
    // Le temps de la scène avance avec le jeu : c'est lui qui fait bouger la matière.
    assert!((frame.time - 2.0 / 60.0).abs() < 1e-6, "{}", frame.time);
}

#[test]
fn moving_and_spinning_objects_stay_in_bounds() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        rules: vec![Rule {
            only: vec![],
            when: When::Start,
            actions: vec![
                Action::Move {
                    target: Target::Group("Pièce".into()),
                    velocity: IVec3::new(MAX_VELOCITY, 0, -MAX_VELOCITY),
                },
                Action::Spin {
                    target: Target::Object(ObjectId(4)),
                    speed: -MAX_SPIN,
                },
            ],
        }],
        ..PlaySetup::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    for _ in 0..1000 {
        play.step();
    }
    for b in &play.bodies()[1..4] {
        assert_eq!(b.position.x, LIMIT);
        assert_eq!(b.position.z, -LIMIT);
    }
    let lava = play.body(ObjectId(4)).unwrap();
    assert!((0..FULL_TURN).contains(&lava.yaw));
    // La rotation commence au pas 1 (la règle de départ agit après les mouvements du pas 0) :
    // 999 pas à -60°, soit -59 940° = 180° à un nombre entier de tours près.
    assert_eq!(lava.yaw, 180 * FINE);
}

#[test]
fn every_rule_value_is_checked() {
    let doc = coins_doc();
    let check = |f: fn(&mut PlaySetup)| {
        let mut s = coins_setup();
        f(&mut s);
        s.validate(&doc)
    };
    assert_eq!(check(|_| {}), Ok(()));
    let err = |rule, problem| Err(RuleError { rule, problem });
    assert_eq!(
        check(|s| s.rules[1].actions.clear()),
        err(Some(1), RuleProblem::NoAction)
    );
    assert_eq!(
        check(|s| s.rules[0].actions = vec![Action::Restart; 9]),
        err(Some(0), RuleProblem::TooManyActions)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::Every { ms: 99, to: None }),
        err(Some(0), RuleProblem::BadTimer)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::After { ms: 3_600_001 }),
        err(Some(0), RuleProblem::BadTimer)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::Touch {
            a: Target::Hero,
            b: Target::Group("Clé".into())
        }),
        err(Some(0), RuleProblem::UnknownGroup)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::Tap {
            target: Target::Group(" Pièce".into())
        }),
        err(Some(0), RuleProblem::BadGroup)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::Tap {
            target: Target::Object(ObjectId(99))
        }),
        err(Some(0), RuleProblem::UnknownObject)
    );
    assert_eq!(
        check(|s| s.rules[0].when = When::Tap { target: Target::It }),
        err(Some(0), RuleProblem::ItOutsideTrigger)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::Hide(Target::It)]),
        err(Some(1), RuleProblem::ItOutsideTrigger)
    );
    assert_eq!(check(|s| s.hero = None), err(Some(0), RuleProblem::NoHero));
    assert_eq!(
        check(|s| s.rules[1].when = When::Counter {
            counter: 2,
            cmp: Compare::Equal,
            value: 1
        }),
        err(Some(1), RuleProblem::UnknownCounter)
    );
    assert_eq!(
        check(|s| s.rules[1].when = When::Counter {
            counter: 1,
            cmp: Compare::Equal,
            value: MAX_COUNT + 1
        }),
        err(Some(1), RuleProblem::BadValue)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::Move {
            target: Target::Hero,
            velocity: IVec3::new(0, MAX_VELOCITY + 1, 0)
        }]),
        err(Some(1), RuleProblem::BadVelocity)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::Spin {
            target: Target::Hero,
            speed: i32::MIN
        }]),
        err(Some(1), RuleProblem::BadSpin)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::Say {
            text: "a\nb".into(),
            ms: 0,
            who: None,
            voice: None,
        }]),
        err(Some(1), RuleProblem::BadText)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::End {
            win: false,
            text: "é".repeat(121)
        }]),
        err(Some(1), RuleProblem::BadText)
    );
    assert_eq!(
        check(|s| s.rules[1].actions = vec![Action::Say {
            text: "ok".into(),
            ms: 50,
            who: None,
            voice: None,
        }]),
        err(Some(1), RuleProblem::BadTimer)
    );
    assert_eq!(
        check(|s| s.hero.as_mut().unwrap().speed = 99),
        err(None, RuleProblem::BadHero)
    );
    assert_eq!(
        check(|s| s.hero.as_mut().unwrap().object = ObjectId(42)),
        err(None, RuleProblem::BadHero)
    );
    assert_eq!(
        check(|s| s.counters.push(score())),
        err(None, RuleProblem::DuplicateCounter)
    );
    assert_eq!(
        check(|s| s.counters[0].id = 17),
        err(None, RuleProblem::BadCounter)
    );
    assert_eq!(
        check(|s| s.counters[0].name = "a".repeat(31)),
        err(None, RuleProblem::BadCounter)
    );
    assert_eq!(
        check(|s| s.counters = (1..=17).map(|id| Counter { id, ..score() }).collect()),
        err(None, RuleProblem::TooManyCounters)
    );
    assert_eq!(
        check(|s| s.rules = vec![s.rules[0].clone(); MAX_RULES + 1]),
        err(None, RuleProblem::TooManyRules)
    );
    let e = check(|s| s.rules[1].actions.clear()).unwrap_err();
    assert_eq!(e.code(), "no-action");
    assert_eq!(
        e.to_string(),
        "Règle 2 : Cette règle ne fait rien : ajoutez-lui une action."
    );
    assert!(
        Play::new(&doc, &check_setup_bad(), 0).is_err(),
        "rien ne démarre"
    );
}

fn check_setup_bad() -> PlaySetup {
    let mut s = coins_setup();
    s.rules[0].when = When::Every { ms: 0, to: None };
    s
}

#[test]
fn too_much_at_once_is_cut_and_reported() {
    // 1500 boules au même endroit, qui se touchent toutes : plus d'un million de contacts.
    let objects: Vec<Object> = (0..1500)
        .map(|i| object(i, ObjectKind::Sphere, 0, 0, "Bille"))
        .collect();
    let doc = SceneDoc::from_objects(objects).unwrap();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        counters: vec![score()],
        rules: vec![Rule {
            only: vec![],
            when: When::Touch {
                a: Target::Group("Bille".into()),
                b: Target::Group("Bille".into()),
            },
            actions: vec![Action::Count {
                counter: 1,
                op: CountOp::Add,
                value: 1,
            }],
        }],
        ..PlaySetup::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    play.step();
    assert!(play.overloaded());
    assert_eq!(play.value(1), Some(MAX_FIRINGS_PER_STEP as i64));
}

#[test]
fn taps_pick_the_nearest_visible_object() {
    let doc = coins_doc();
    let setup = PlaySetup {
        seed: None,
        angle: Angle::Slant,
        lively: false,
        gait: None,
        counters: vec![score()],
        rules: vec![Rule {
            only: vec![],
            when: When::Tap {
                target: Target::Group("Pièce".into()),
            },
            actions: vec![
                Action::Hide(Target::It),
                Action::Count {
                    counter: 1,
                    op: CountOp::Add,
                    value: 1,
                },
            ],
        }],
        ..PlaySetup::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    // Un rayon de gauche à droite, à 25 cm du sol : il traverse le héros, puis les pièces.
    let ray = Ray {
        origin: Vec3::new(-5.0, 0.25, 0.0),
        direction: Vec3::X,
    };
    assert_eq!(play.tap(&ray), Some(ObjectId(0)), "le héros, devant");
    play.step();
    assert_eq!(play.value(1), Some(0), "le héros n'est pas une pièce");
    let ray = Ray {
        origin: Vec3::new(0.5, 0.25, 0.0),
        direction: Vec3::X,
    };
    assert_eq!(play.tap(&ray), Some(ObjectId(1)));
    play.step();
    assert_eq!(play.value(1), Some(1));
    assert_eq!(
        play.tap(&ray),
        Some(ObjectId(2)),
        "la pièce cachée ne compte plus"
    );
}

#[test]
fn the_view_follows_the_game() {
    let doc = coins_doc();
    let mut play = Play::new(&doc, &coins_setup(), 0).unwrap();
    let mut scene = Scene::new();
    let mut view = PlayView::new();
    view.sync(&play, &mut scene, &NoAssets, false);
    assert_eq!(scene.len(), 5);
    let hero = view.entities(0).to_vec();
    play.set_input(1, 0);
    for _ in 0..40 {
        play.step();
        view.sync(&play, &mut scene, &NoAssets, false);
    }
    assert_eq!(view.entities(0), hero, "le héros est déplacé, pas recréé");
    let x = scene.transform(hero[0]).unwrap().translation.x;
    assert!(
        (x - play.hero().unwrap().position_m().x).abs() < 1e-6,
        "{x}"
    );
    assert_eq!(play.value(1), Some(1));
    assert_eq!(scene.len(), 4, "la première pièce a disparu");
    assert_eq!(view.entity_count(), 4);
    view.clear(&mut scene);
    assert!(scene.is_empty());
}

/// Le jeu des trois pièces, avec des sons (14j) : un « ding » depuis chaque pièce ramassée, une
/// musique dès le départ, et « fanfare » (sans lieu) à la fin.
fn coins_with_sounds() -> PlaySetup {
    let mut setup = coins_setup();
    setup.rules[0].actions.push(Action::Sound {
        sound: "ding".into(),
        at: Some(Target::It),
    });
    setup.rules[1].actions.insert(
        0,
        Action::Sound {
            sound: "fanfare".into(),
            at: None,
        },
    );
    setup.rules[1].actions.insert(0, Action::Music(None));
    setup.rules.push(Rule {
        only: vec![],
        when: When::Start,
        actions: vec![Action::Music(Some("air-0a1b".into()))],
    });
    setup
}

#[test]
fn sounds_are_played_at_the_right_step_and_place() {
    let mut play = Play::new(&coins_doc(), &coins_with_sounds(), 0).unwrap();
    assert_eq!(play.music(), None);
    play.step();
    assert_eq!(play.music(), Some("air-0a1b"));
    assert!(play.take_sounds().is_empty());
    play.set_input(1, 0);
    let mut heard = Vec::new();
    for _ in 0..200 {
        if play.ending().is_some() {
            break;
        }
        play.step();
        heard.extend(play.take_sounds());
    }
    assert_eq!(play.steps(), 78);
    let dings: Vec<(u64, Vec3)> = heard
        .iter()
        .filter(|c| c.sound == "ding")
        .map(|c| (c.step, c.at.unwrap()))
        .collect();
    // Chaque pièce sonne depuis son milieu (x = 1, 2, 3 m ; 25 cm de haut), au pas où elle est
    // touchée : après le pas de départ, le bord droit du héros (0,25 m) rejoint son bord gauche en
    // 15, 45 et 75 pas (à 2 m/s), et le contact compte au pas suivant, comme sans son.
    assert_eq!(dings.len(), 3);
    for ((step, at), x) in dings.iter().zip([1.0f32, 2.0, 3.0]) {
        assert!(
            (at.x - x).abs() < 1e-6 && (at.y - 0.25).abs() < 1e-6 && at.z == 0.0,
            "{at}"
        );
        assert_eq!(*step, ((x - 0.5) * 30.0).round() as u64 + 1, "pièce {x}");
    }
    let fanfare: Vec<&SoundCue> = heard.iter().filter(|c| c.sound == "fanfare").collect();
    assert_eq!(fanfare.len(), 1);
    assert_eq!(fanfare[0].at, None);
    assert_eq!(fanfare[0].step, 77);
    // La fin arrête la musique ; « recommencer » aussi, jusqu'à ce que la règle de départ la relance.
    assert_eq!(play.music(), None);
    play.restart();
    assert_eq!(play.music(), None);
    play.step();
    assert_eq!(play.music(), Some("air-0a1b"));
    // Les sons ne changent pas l'empreinte de la partie.
    let mut silent = Play::new(&coins_doc(), &coins_setup(), 0).unwrap();
    let mut loud = Play::new(&coins_doc(), &coins_with_sounds(), 0).unwrap();
    for p in [&mut silent, &mut loud] {
        p.set_input(1, 0);
        run_until_end(p, 200);
    }
    assert_eq!(silent.fingerprint(), loud.fingerprint());
}

#[test]
fn sounds_wait_for_the_page_but_not_forever() {
    let mut setup = coins_setup();
    setup.rules = vec![Rule {
        only: vec![],
        when: When::Every { ms: 100, to: None },
        actions: vec![Action::Sound {
            sound: "tic".into(),
            at: Some(Target::Group("Pièce".into())),
        }],
    }];
    let mut play = Play::new(&coins_doc(), &setup, 0).unwrap();
    for _ in 0..600 {
        play.step();
    }
    // Trois pièces, 10 fois par seconde pendant 10 s : la page n'a rien pris, 32 sons attendent.
    let cues = play.take_sounds();
    assert_eq!(cues.len(), MAX_SOUND_CUES);
    assert_eq!(cues[0].step, 6);
    assert!(play.take_sounds().is_empty());
}

#[test]
fn sounds_are_checked() {
    let with = |action: Action| {
        let mut setup = coins_setup();
        setup.rules[0].actions = vec![action];
        Play::new(&coins_doc(), &setup, 0).err().map(|e| e.problem)
    };
    let sound = |key: &str, at: Option<Target>| Action::Sound {
        sound: key.into(),
        at,
    };
    assert_eq!(with(sound("ding", Some(Target::It))), None);
    assert_eq!(with(sound(&"a".repeat(64), None)), None);
    for bad in ["", "Ding", "ding.wav", "dé", &"a".repeat(65)] {
        assert_eq!(
            with(sound(bad, None)),
            Some(RuleProblem::BadSound),
            "{bad:?}"
        );
        assert_eq!(
            with(Action::Music(Some(bad.into()))),
            Some(RuleProblem::BadSound),
            "{bad:?}"
        );
    }
    assert_eq!(with(Action::Music(None)), None);
    assert_eq!(
        with(sound("ding", Some(Target::Object(ObjectId(99))))),
        Some(RuleProblem::UnknownObject)
    );
    // « Celui-ci » seulement dans une règle de toucher.
    let mut setup = coins_setup();
    setup.rules[1].actions = vec![sound("ding", Some(Target::It))];
    assert_eq!(
        Play::new(&coins_doc(), &setup, 0).unwrap_err().problem,
        RuleProblem::ItOutsideTrigger
    );
    assert!(sound_key_ok("0f3a-ding"));
}
