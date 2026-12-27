//! Les apparitions et le hasard (14p-2) : des copies d'un objet qui arrivent en cours de partie, à
//! un endroit tiré au sort.
//!
//! > En clair : un objet qu'une règle « fait apparaître » devient un **modèle**. On ne le voit plus
//! > dans la partie : on voit ses **copies**. Elles attendent, cachées, dans une réserve préparée
//! > avant le départ ; une règle en sort une, « cacher » l'y range. Rien n'est donc fabriqué pendant
//! > la partie, et elle ne peut pas grossir sans fin. Une copie obéit aux règles de son modèle, et
//! > commence avec les ordres qu'il a reçus (poursuivre le héros, tourner, une couleur…).
//! >
//! > Le hasard est une suite de nombres entiers calculée à partir d'un nombre de départ, la
//! > **graine** : la même graine et les mêmes gestes donnent la même partie, sur chaque appareil.
//! > C'est ce qui permet de la vérifier, et de la rejouer.

use glam::{I64Vec3, IVec3};

use super::physics::{World, sin_cos};
use super::steer::Steer;
use super::{Body, FINE, FULL_TURN, LIMIT, Sel, State, Tables, within, yaw_radians};
use crate::Pose;
use crate::editor::ObjectKind;

/// Une copie tombée à tant de millimètres sous l'objet le plus bas de la scène est rangée.
const LOST_BELOW_MM: i64 = 10_000;

/// Le hasard de la partie : SplitMix64, en nombres entiers (le même sur chaque appareil).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Luck(u64);

impl Luck {
    pub(super) fn new(seed: u64) -> Self {
        Self(seed)
    }

    pub(super) fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    /// Un nombre de 0 à `n` - 1 (0 si `n` est nul).
    pub(super) fn below(&mut self, n: u64) -> u64 {
        ((u128::from(self.next()) * u128::from(n)) >> 64) as u64
    }

    /// Un nombre de `low` à `high`, les deux compris.
    pub(super) fn between(&mut self, low: u64, high: u64) -> u64 {
        low + self.below(high.saturating_sub(low) + 1)
    }

    /// Un écart de `-most` à `most`, les deux compris.
    fn offset(&mut self, most: i64) -> i64 {
        self.below(2 * most.unsigned_abs() + 1) as i64 - most
    }

    /// L'un de ceux-là.
    fn pick(&mut self, among: &[usize]) -> Option<usize> {
        match among {
            [] => None,
            [one] => Some(*one),
            _ => Some(among[self.below(among.len() as u64) as usize]),
        }
    }

    /// Ce qu'on ajoute à l'empreinte de la partie.
    pub(super) fn state(self) -> u64 {
        self.0
    }
}

/// Ce qu'une règle fait apparaître.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Spawn {
    /// Le modèle, ou un groupe de modèles (l'un d'eux est tiré au sort).
    pub models: Sel,
    /// La zone, ou un groupe de zones (l'une d'elles est tirée au sort).
    pub at: Sel,
    /// Quelque part sur la zone ; sinon, exactement à sa place.
    pub spread: bool,
    /// En mm/s ; zéro : la copie suit les ordres de son modèle.
    pub velocity: IVec3,
    /// Au plus tant de copies de ces modèles à la fois.
    pub most: usize,
}

/// Où la copie d'un objet de taille `size` arrive.
fn place(luck: &mut Luck, zone: &Body, spread: bool, size: IVec3, side: bool) -> I64Vec3 {
    if !spread {
        return zone.position;
    }
    // Elle tient en entier sur la zone, si elle est assez petite.
    let room = |zone: i32, copy: i32| i64::from((zone - copy).max(0)) * FINE / 2;
    let (w, d) = (
        room(zone.object.size.x, size.x),
        room(zone.object.size.z, size.z),
    );
    let (x, z) = match zone.object.kind {
        ObjectKind::Sphere | ObjectKind::Cylinder => {
            // Autant de chances partout sur le disque : la racine carrée, exacte partout.
            let (s, c) = sin_cos(yaw_radians(luck.below(FULL_TURN as u64) as i64));
            let r = (luck.below(1 << 32) as f64 / (1u64 << 32) as f64).sqrt();
            (c * r * w as f64, s * r * d as f64)
        }
        _ => (luck.offset(w) as f64, luck.offset(d) as f64),
    };
    let (s, c) = sin_cos(yaw_radians(zone.yaw));
    // Vu de côté (14p-3), la copie arrive dans le plan du jeu : celui de la zone.
    let away = if side { 0.0 } else { z * c - x * s };
    let aside = I64Vec3::new(
        (x * c + z * s).round() as i64,
        i64::from(zone.object.size.y) * FINE,
        away.round() as i64,
    );
    within(zone.position + aside)
}

/// Sort une copie de la réserve. Sans effet si elles sont déjà assez nombreuses. Renvoie si l'une
/// d'elles est arrivée.
pub(super) fn appear(
    t: &Tables,
    s: &mut State,
    world: Option<&mut World>,
    spawn: &Spawn,
    it: Option<usize>,
) -> bool {
    let kin = t.targets(spawn.models, it);
    let alive = kin
        .iter()
        .filter(|&&i| t.model[i] != i && !s.bodies[i].idle)
        .count();
    if alive >= spawn.most {
        return false;
    }
    let models: Vec<usize> = kin.iter().copied().filter(|&i| t.mould(i)).collect();
    let Some(model) = s.luck.pick(&models) else {
        return false;
    };
    let family = &t.families[t.family[model].unwrap_or_default()];
    let Some(&copy) = family[1..].iter().find(|&&i| s.bodies[i].idle) else {
        return false;
    };
    // La zone : celle qu'on voit, s'il y en a une ; une zone cachée marche aussi. « Celui-ci » peut
    // venir d'être rangé : sa place compte encore.
    let zones = t.targets(spawn.at, it);
    let zones: Vec<usize> = if spawn.at == Sel::It {
        zones.to_vec()
    } else {
        let seen: Vec<usize> = zones
            .iter()
            .copied()
            .filter(|&i| s.bodies[i].visible)
            .collect();
        if seen.is_empty() {
            zones.iter().copied().filter(|&i| t.model[i] == i).collect()
        } else {
            seen
        }
    };
    let Some(zone) = s.luck.pick(&zones) else {
        return false;
    };
    let size = s.bodies[copy].object.size;
    let position = place(&mut s.luck, &s.bodies[zone], spawn.spread, size, t.side);

    let from = s.bodies[model].clone();
    let thrown = spawn.velocity != IVec3::ZERO;
    let b = &mut s.bodies[copy];
    b.position = position;
    b.home = (position, from.yaw);
    b.yaw = from.yaw;
    b.color = from.color;
    b.visible = true;
    b.idle = false;
    b.spin = from.spin;
    b.tilt = None;
    b.rise = 0;
    b.grounded = false;
    b.pose = Pose::feeling(b.object.mood);
    b.esprit = from.esprit.copy(b.object.mood);
    b.from = position;
    (b.velocity, b.steer) = if thrown {
        (spawn.velocity, None)
    } else {
        let steer = from.steer.map(|steer| match steer {
            // Le même aller-retour, depuis l'endroit où elle est arrivée.
            Steer::Patrol {
                ends: [a, b],
                speed,
                turn,
                ..
            } => Steer::Patrol {
                ends: [position, within(position + b - a)],
                to: 1,
                speed,
                turn,
            },
            other => other,
        });
        (from.velocity, steer)
    };
    if let Some(w) = world {
        w.arrive(copy, b);
        if w.is_mobile(copy) {
            if b.velocity != IVec3::ZERO {
                w.launch(copy, b.velocity.as_dvec3());
            }
            if b.spin != 0 {
                w.twirl(copy, b.spin);
            }
            // La physique décide ensuite.
            b.velocity = IVec3::ZERO;
            b.spin = 0;
        }
    }
    // Ce qu'elle touchait la fois d'avant ne compte plus.
    s.contacts.retain(|&(a, b)| a != copy && b != copy);
    true
}

/// Range une copie dans la réserve.
pub(super) fn put_away(s: &mut State, world: Option<&mut World>, i: usize) {
    let b = &mut s.bodies[i];
    b.visible = false;
    b.idle = true;
    b.steer = None;
    b.velocity = IVec3::ZERO;
    b.spin = 0;
    if let Some(w) = world {
        w.show(i, false);
    }
}

/// Range les copies perdues : tombées bien en dessous de la scène, ou sorties de la zone permise.
/// Sans cela, elles occuperaient la réserve sans qu'on les voie. Renvoie s'il y en avait.
pub(super) fn put_away_lost(t: &Tables, s: &mut State, mut world: Option<&mut World>) -> bool {
    let low = t.floor - LOST_BELOW_MM * FINE;
    let mut some = false;
    for i in t.first_copy..s.bodies.len() {
        let b = &s.bodies[i];
        if !b.idle && (b.position.y < low || b.position.abs().max_element() >= LIMIT) {
            put_away(s, world.as_deref_mut(), i);
            some = true;
        }
    }
    some
}
