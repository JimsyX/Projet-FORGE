//! Les pieds se posent vraiment (14q-4) : ni glissade, ni pied dans une marche, ni à-coup.

use engine_assets::mannequin::mannequin_glb;
use engine_assets::{Bundle, Limits, decode_model};
use engine_core::human::{FOOT, HIPS, part};
use glam::{Vec3, Vec3Swizzles};

use crate::editor::{BodyKind, Life, Object, ObjectId, ObjectKind, SceneDoc};
use crate::play::{
    Action, EARTH_GRAVITY, Gait, Hero, Physics, Play, PlaySetup, Rule, Target, When,
};
use crate::walk::tests::{Eye, Ready, hero};

fn thing(id: u32, kind: ObjectKind, at: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("objet {id}"),
        kind,
        position: at.into(),
        yaw: 0,
        size: size.into(),
        color: [200, 120, 40],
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

fn game(asset: &Ready, speed: i32, start: [i32; 3], more: Vec<Object>) -> Play {
    let mut him = hero(asset, Some(Life::Auto));
    him.position = start.into();
    let floor = thing(2, ObjectKind::Cube, [0, -100, 0], [60_000, 100, 60_000]);
    let objects = [him, floor].into_iter().chain(more).collect();
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed,
            turn: true,
        }),
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        gait: Some(Gait::Smooth),
        ..Default::default()
    };
    Play::new(&SceneDoc::from_objects(objects).unwrap(), &setup, 0).unwrap()
}

/// Le pire de ce qu'on a vu.
#[derive(Debug, Default)]
struct Worst {
    /// De combien un pied s'enfonce, et de combien celui qui porte flotte (en mètres).
    into: f32,
    float: f32,
    /// De combien un pied posé glisse, pendant qu'il porte.
    slip: f32,
    /// L'à-coup du bassin en hauteur, en mètres par image et par image.
    jolt: f32,
    /// Où il est arrivé.
    end: Vec3,
}

/// Fait marcher : à chaque pas, `drive` dit vers où.
fn watch(asset: &Ready, mut play: Play, steps: u32, drive: impl Fn(u32) -> (i32, i32)) -> Worst {
    let human = asset.skeleton().rig.human.clone().unwrap();
    let mut eye = Eye::new(asset);
    let mut worst = Worst::default();
    let mut before = None;
    let mut hips = [0.0f32; 2];
    // Où ce pied s'est posé (le talon ou la pointe).
    let mut set: [[Option<Vec3>; 2]; 2] = [[None; 2]; 2];
    for step in 0..steps {
        let (x, y) = drive(step);
        play.set_input(x as _, y as _);
        eye.step(&mut play);
        let frame = eye.see(&play);
        let soles = [0, 1].map(|k| human.soles[k].map(|p| asset.at(&frame, part(FOOT, k == 0), p)));
        let hip = asset.joint(&frame, HIPS);
        let floor = |p: Vec3| play.floor_under(p + Vec3::Y * 0.3, 1.5).unwrap_or(p.y);
        let mut low = f32::MAX;
        for k in 0..2 {
            for n in 0..2 {
                let p = soles[k][n];
                // À un centimètre et demi près : le bout du pied peut toucher la marche suivante.
                let near =
                    [Vec3::X, Vec3::NEG_X, Vec3::Z, Vec3::NEG_Z].map(|d| floor(p + d * 0.015));
                let deep = near.into_iter().fold(floor(p), f32::min) - p.y;
                let high = p.y - near.into_iter().fold(floor(p), f32::max);
                worst.into = worst.into.max(deep);
                low = low.min(high);
                if high < 0.006 {
                    let from = *set[k][n].get_or_insert(p);
                    let slid = (p - from).xz().length();
                    worst.slip = worst.slip.max(slid);
                } else {
                    set[k][n] = None;
                }
            }
        }
        if step > 2 {
            worst.float = worst.float.max(low);
        }
        if let Some(last) = before {
            hips = [hips[1], hip.y - last];
            if step > 3 {
                worst.jolt = worst.jolt.max((hips[1] - hips[0]).abs());
            }
        }
        before = Some(hip.y);
    }
    worst.end = play.bodies()[0].position_m();
    worst
}

/// Un escalier de cubes de six marches, dont le bas est à l'origine.
fn blocks(rise: i32, tread: i32) -> Vec<Object> {
    let mut out: Vec<Object> = (0..6)
        .map(|k| {
            let at = [0, 0, -tread * k - tread / 2];
            thing(
                3 + k as u32,
                ObjectKind::Cube,
                at,
                [2000, rise * (k + 1), tread],
            )
        })
        .collect();
    let top = [0, 0, -6 * tread - 2000];
    out.push(thing(20, ObjectKind::Cube, top, [2000, rise * 6, 4000]));
    out
}

fn person() -> Ready {
    let bytes = mannequin_glb(false);
    Ready::new(decode_model(&bytes, Bundle::new(), Limits::default()).unwrap())
}

/// Une montée de cette forme, dont le bas est à l'origine, et le palier en haut.
fn slope(kind: ObjectKind, size: [i32; 3]) -> Vec<Object> {
    let mut top = thing(4, ObjectKind::Cube, [0; 3], [2000, size[1], 4000]);
    top.position.z = -size[2] - 2000;
    vec![thing(3, kind, [0, 0, -size[2] / 2], size), top]
}

const RAMP: [i32; 3] = [2000, 900, 2700];
const STAIRS: [i32; 3] = [2000, 1080, 1800];
const BEFORE: [i32; 3] = [0, 0, 1500];

/// Tout droit pendant tant de mètres, puis il s'arrête : combien de pas, et la manette.
fn ahead(speed: i32, metres: f32) -> (u32, impl Fn(u32) -> (i32, i32)) {
    let until = (metres * 60_000.0 / speed as f32) as u32;
    (until + 90, move |n| (0, i32::from(n < until)))
}

/// Avant 14q-4, un pied glissait de 13 à 37 cm à l'arrêt.
#[test]
fn feet_do_not_slip_on_flat_ground() {
    let asset = person();
    for (speed, most) in [(700, 0.015), (1400, 0.02), (3800, 0.03)] {
        let play = || game(&asset, speed, BEFORE, vec![]);
        let straight = watch(&asset, play(), 200, |n| (0, i32::from(n < 120)));
        let hesitant = watch(&asset, play(), 240, |n| (0, i32::from(n % 40 < 8)));
        for w in [straight, hesitant] {
            assert!(w.slip < most, "{speed} : {w:?}");
            assert!(w.into < 0.002 && w.jolt < 0.0075, "{speed} : {w:?}");
        }
        // Il tourne d'un quart de tour, puis encore : le pied qui porte pivote sur sa pointe.
        let turning = watch(&asset, play(), 240, |n| match n {
            0..60 => (0, 1),
            60..120 => (1, 0),
            120..180 => (0, -1),
            _ => (0, 0),
        });
        let most = if speed == 3800 { 0.08 } else { 0.02 };
        assert!(
            turning.slip < most && turning.jolt < 0.0075,
            "{speed} : {turning:?}"
        );
        assert!(turning.into < 0.002, "{speed} : {turning:?}");
    }
}

#[test]
fn feet_land_on_the_steps_of_a_staircase() {
    let asset = person();
    for speed in [700, 1400] {
        for stairs in [
            blocks(180, 280),
            blocks(100, 300),
            slope(ObjectKind::Stairs, STAIRS),
        ] {
            let top = stairs.last().unwrap().size.y as f32 / 1000.0;
            // Jusqu'en haut, et arrêté au milieu.
            for (metres, height) in [(5.0, top..=top + 0.01), (2.4, 0.09..=top)] {
                let (steps, drive) = ahead(speed, metres);
                let w = watch(
                    &asset,
                    game(&asset, speed, BEFORE, stairs.clone()),
                    steps,
                    drive,
                );
                assert!(height.contains(&w.end.y), "{speed} : {w:?}");
                assert!(w.into < 0.025 && w.slip < 0.06, "{speed} : {w:?}");
                assert!(w.float < 0.05 && w.jolt < 0.0075, "{speed} : {w:?}");
            }
        }
        let steps = 6 * 60_000 / speed as u32 + 60;
        let play = game(
            &asset,
            speed,
            [0, 1080, -4500],
            slope(ObjectKind::Stairs, STAIRS),
        );
        let w = watch(&asset, play, steps, |n| (0, -i32::from(n > 20)));
        assert!(
            w.end.y == 0.0 && w.into < 0.02 && w.slip < 0.05,
            "{speed} : {w:?}"
        );
        assert!(w.float < 0.1 && w.jolt < 0.0075, "{speed} : {w:?}");
    }
}

#[test]
fn feet_follow_a_slope() {
    let asset = person();
    for speed in [700, 1400, 3800] {
        for metres in [5.0, 2.9] {
            let (steps, drive) = ahead(speed, metres);
            let play = game(&asset, speed, BEFORE, slope(ObjectKind::Ramp, RAMP));
            let w = watch(&asset, play, steps, drive);
            assert!(w.end.y > 0.4, "{speed} : {w:?}");
            assert!(w.into < 0.01 && w.slip < 0.03, "{speed} : {w:?}");
            assert!(w.jolt < 0.0075, "{speed} : {w:?}");
        }
        let steps = 6 * 60_000 / speed as u32 + 60;
        let play = game(
            &asset,
            speed,
            [0, 900, -4500],
            slope(ObjectKind::Ramp, RAMP),
        );
        let w = watch(&asset, play, steps, |n| (0, -i32::from(n > 20)));
        assert!(
            w.end.y == 0.0 && w.into < 0.01 && w.slip < 0.05,
            "{speed} : {w:?}"
        );
        assert!(w.jolt < 0.0075, "{speed} : {w:?}");
    }
}

/// En courant dans un escalier, il arrive en haut et en bas sans à-coup.
#[test]
fn running_on_a_staircase_stays_smooth() {
    let asset = person();
    let (steps, drive) = ahead(3800, 5.0);
    let w = watch(
        &asset,
        game(&asset, 3800, BEFORE, blocks(180, 280)),
        steps,
        drive,
    );
    assert!(w.end.y == 1.08 && w.into < 0.03 && w.jolt < 0.0075, "{w:?}");
    let play = game(
        &asset,
        3800,
        [0, 1080, -4500],
        slope(ObjectKind::Stairs, STAIRS),
    );
    let w = watch(&asset, play, 160, |n| (0, -i32::from(n > 20)));
    assert!(w.end.y == 0.0 && w.jolt < 0.0075, "{w:?}");
}

/// Le moteur ne redessine rien quand plus personne ne bouge (14m) : les pieds finissent par se poser.
#[test]
fn once_stopped_nothing_moves_any_more() {
    let asset = person();
    let mut play = game(&asset, 1400, BEFORE, slope(ObjectKind::Stairs, STAIRS));
    let mut eye = Eye::new(&asset);
    play.set_input(0, 1);
    for _ in 0..95 {
        eye.step(&mut play);
    }
    play.set_input(0, 0);
    for _ in 0..180 {
        eye.step(&mut play);
    }
    let rest = eye.see(&play);
    for _ in 0..60 {
        eye.step(&mut play);
    }
    let later = eye.see(&play);
    assert!((rest.items, rest.bones) == (later.items, later.bones));
}

/// Debout sur une plateforme qui va et vient, ses pieds ne bougent pas d'elle.
#[test]
fn feet_ride_a_platform() {
    let asset = person();
    let platform = thing(3, ObjectKind::Cube, [0, 0, 1500], [3000, 300, 3000]);
    let mut him = hero(&asset, Some(Life::Auto));
    him.position = [0, 300, 1500].into();
    let floor = thing(2, ObjectKind::Cube, [0, -100, 0], [60_000, 100, 60_000]);
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed: 1400,
            turn: true,
        }),
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        rules: vec![Rule {
            when: When::Start,
            only: vec![],
            actions: vec![Action::Patrol {
                target: Target::Object(ObjectId(3)),
                by: [4000, 0, 0].into(),
                speed: 1500,
                turn: false,
            }],
        }],
        gait: Some(Gait::Smooth),
        ..Default::default()
    };
    let doc = SceneDoc::from_objects(vec![him, floor, platform]).unwrap();
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    let human = asset.skeleton().rig.human.clone().unwrap();
    let mut eye = Eye::new(&asset);
    let mut first = None;
    let mut far = 0.0f32;
    for step in 0..400 {
        eye.step(&mut play);
        let frame = eye.see(&play);
        let on = play.bodies()[2].position_m();
        far = far.max(on.x.abs());
        let feet = [0, 1].map(|k| asset.at(&frame, part(FOOT, k == 0), human.soles[k][1]) - on);
        if step > 5 {
            for (a, b) in first.get_or_insert(feet).iter().zip(&feet) {
                assert!((*a - *b).length() < 0.004, "pas {step} : {a} {b}");
            }
        }
    }
    assert!(far > 3.0, "la plateforme n'a pas bougé : {far}");
}

/// Il saute : en l'air, ses pieds quittent le sol ; il retombe sans s'enfoncer.
#[test]
fn he_jumps_and_lands_on_his_feet() {
    let asset = person();
    let mut him = hero(&asset, Some(Life::Auto));
    him.position = BEFORE.into();
    let floor = thing(2, ObjectKind::Cube, [0, -100, 0], [60_000, 100, 60_000]);
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed: 2000,
            turn: true,
        }),
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        rules: vec![Rule {
            when: When::Every { ms: 1000, to: None },
            only: vec![],
            actions: vec![Action::Jump {
                target: Target::Hero,
                height: 700,
            }],
        }],
        gait: Some(Gait::Smooth),
        ..Default::default()
    };
    let doc = SceneDoc::from_objects(vec![him, floor]).unwrap();
    let play = Play::new(&doc, &setup, 0).unwrap();
    let w = watch(&asset, play, 300, |_| (0, 1));
    // Une image avant de toucher le sol, la pointe d'un pied qui court peut l'effleurer.
    assert!(w.float > 0.5 && w.into < 0.03 && w.slip < 0.03, "{w:?}");
}
