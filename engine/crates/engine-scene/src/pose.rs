//! La vie des personnages (14p-4) : les jambes, les bras, les ailes et les roues bougent d'après ce que
//! fait l'objet, et il peut faire un **geste**.
//!
//! > En clair : à chaque pas, on note où en est la foulée, s'il monte ou s'il retombe. Tout se
//! > déduit du chemin vraiment parcouru : les pieds ne glissent pas, une roue tourne juste. À l'arrêt,
//! > plus rien ne bouge, et l'image n'est plus redessinée.
//!
//! La [`Pose`] ne se compte qu'en entiers et ne change jamais la partie : c'est seulement ce qu'on voit.
//! La [`Stance`] la traduit en places pour les morceaux d'un modèle, autour des articulations trouvées
//! au chargement ([`Limb`]).

use std::f32::consts::{PI, TAU};

use engine_core::frame::{Limb, LimbKind, ModelPiece};
use glam::{I64Vec3, Mat4, Quat, Vec3};

use crate::editor::unit_fit;
use crate::play::{FINE, forward};

/// « Tout à fait », pour les parts d'une pose.
const ONE: i16 = 1024;
/// En dessous (en mm/s), il est à l'arrêt.
const STILL: f64 = 20.0;
/// Après tant de pas sans toucher le sol, il est en l'air (avant : une petite bosse).
const AIR: u8 = 5;
/// Un pas de battement d'ailes : un peu plus de trois battements par seconde.
const FLAP: u16 = 3500;
/// Au plus tant de foulées par pas : 3,4 par seconde.
const FASTEST: f64 = 3.4 / 60.0;

/// Un geste qu'une règle peut demander (« faire un geste »).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gesture {
    /// Saluer de la main (ou de la patte).
    Wave,
    /// Sauter de joie.
    Cheer,
    /// Donner un coup.
    Strike,
    /// Tomber à la renverse, puis se relever (sauf si la partie est finie).
    Fall,
}

impl Gesture {
    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "wave" => Self::Wave,
            "cheer" => Self::Cheer,
            "strike" => Self::Strike,
            "fall" => Self::Fall,
            _ => return None,
        })
    }

    /// Sa durée, en pas.
    fn length(self) -> u16 {
        match self {
            Self::Wave => 102,
            Self::Cheer => 96,
            Self::Strike => 39,
            Self::Fall => 117,
        }
    }
}

/// Quand il est tombé pour de bon, en pas.
const DOWN: u16 = 60;

/// Ce qu'un objet vient de faire, pendant un pas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Motion {
    /// Le chemin parcouru de lui-même (en 1/60 de mm) : sans la plateforme qui le porte.
    pub went: I64Vec3,
    /// Vers où il regarde, en 1/60 de degré.
    pub yaw: i64,
    /// Sa hauteur, en 1/60 de mm.
    pub height: i64,
    pub aloft: bool,
    pub rising: bool,
}

/// Où en est un objet de sa foulée, de son saut, de son geste. La pose de départ : immobile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Pose {
    /// Où il en est de ses pas, en 1/65536 de foulée.
    stride: u16,
    /// Et de ses battements d'ailes.
    flap: u16,
    /// Combien il marche, vole, monte, redescend, s'écrase à l'arrivée : de 0 à [`ONE`].
    walk: i16,
    fly: i16,
    up: i16,
    down: i16,
    land: i16,
    /// Pas passés en l'air.
    aloft: u8,
    /// Le chemin de ses roues, en 1/60 de mm.
    rolled: i64,
    /// Le geste en cours, et depuis combien de pas.
    gesture: Option<(Gesture, u16)>,
}

/// S'approche de `to`, d'une part de l'écart (sur 1024).
fn near(v: &mut i16, to: i16, part: i32) {
    let by = (i32::from(to) - i32::from(*v)) * part / 1024;
    *v = if by == 0 { to } else { *v + by as i16 };
}

impl Pose {
    /// Commence un geste (celui d'avant s'arrête).
    pub fn start(&mut self, gesture: Gesture) {
        self.gesture = Some((gesture, 0));
    }

    /// Est-il en train de faire un geste ? Tombé pour de bon, il a fini.
    pub fn acting(&self) -> bool {
        matches!(self.gesture, Some((g, t)) if !(g == Gesture::Fall && t >= DOWN))
    }

    /// Avance d'un pas. `motion` absent : les personnages de ce jeu ne bougent pas, sauf leurs gestes.
    /// `over` : la partie est finie, celui qui est tombé ne se relève plus.
    pub fn advance(&mut self, motion: Option<&Motion>, over: bool) {
        if let Some((gesture, t)) = &mut self.gesture
            && !(over && *gesture == Gesture::Fall && *t >= DOWN)
        {
            *t += 1;
            if *t >= gesture.length() {
                self.gesture = None;
            }
        }
        let Some(m) = motion else { return };
        // Seulement + - × ÷ et la racine carrée : exacts sur chaque appareil.
        let went = m.went.as_dvec3();
        let ground = (went.x * went.x + went.z * went.z).sqrt();
        let moving = ground >= STILL;
        let along = {
            let (x, z) = forward(m.yaw);
            went.x * x + went.z * z
        };
        // En marche arrière, la foulée et les roues repartent en arrière.
        let backward = along < -0.5 * ground;

        if m.aloft {
            self.aloft = self.aloft.saturating_add(1);
        } else {
            if self.aloft >= AIR {
                self.land = ONE;
            }
            self.aloft = 0;
        }
        let air = m.aloft && (m.rising || self.aloft >= AIR);

        let mut walk = 0;
        if moving {
            let way = ground.round() as i64;
            self.rolled += if backward { -way } else { way };
        }
        if moving && !air {
            // Des hauteurs de personnage par seconde. Plus il va vite, plus ses pas sont grands ; une
            // foulée entière couvre les trois quarts de sa taille.
            let pace = ground * 60.0 / m.height.max(1) as f64;
            let size = (pace / 2.2).sqrt().clamp(0.3, 1.0);
            let turn = (pace / 60.0 / (0.75 * size)).min(FASTEST);
            let turn = (turn * 65536.0).round() as u16;
            self.stride = if backward {
                self.stride.wrapping_sub(turn)
            } else {
                self.stride.wrapping_add(turn)
            };
            walk = (size * f64::from(ONE)).round() as i16;
        }
        near(&mut self.walk, walk, 225);
        if self.walk == 0 {
            self.stride = 0;
        }
        let part = |on: bool| if on { ONE } else { 0 };
        let flying = air || went.length_squared() >= STILL * STILL;
        near(&mut self.fly, part(flying), 205);
        self.flap = if self.fly == 0 {
            0
        } else {
            self.flap.wrapping_add(FLAP)
        };
        near(&mut self.up, part(air && m.rising), 358);
        near(&mut self.down, part(air && !m.rising), 184);
        near(&mut self.land, 0, 164);
    }

    /// Ce que cette pose change à un objet fait de ces morceaux (`pieces` vide : une forme de base) ;
    /// `None` : rien, il se dessine comme il est posé.
    pub(crate) fn stance(
        &self,
        pieces: &[ModelPiece],
        position: Vec3,
        rotation: Quat,
        size: Vec3,
    ) -> Option<Stance> {
        let has = |k: LimbKind| pieces.iter().any(|p| p.limb.is_some_and(|l| l.kind == k));
        let rolls = self.rolled != 0 && has(LimbKind::Wheel);
        let gait = [self.walk, self.fly, self.up, self.down, self.land] != [0; 5]
            && pieces.iter().any(|p| p.limb.is_some());
        if self.gesture.is_none() && !rolls && !gait {
            return None;
        }
        Some(Stance::new(self, pieces, position, rotation, size))
    }
}

/// De 0 à 1.
fn share(v: i16) -> f32 {
    f32::from(v) / f32::from(ONE)
}

/// Une pose, prête à placer les morceaux d'un modèle. Tout est en mètres, le milieu du dessous de
/// l'objet à zéro, l'avant vers +Z.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Stance {
    /// Où est l'objet, sans sa taille.
    place: Mat4,
    /// Le corps entier : il se penche, rebondit, tombe.
    body: Mat4,
    /// Sa taille, et sa taille un peu écrasée ou étirée.
    size: Vec3,
    squashed: Vec3,
    stride: f32,
    flap: f32,
    walk: f32,
    fly: f32,
    up: f32,
    down: f32,
    /// Le chemin des roues, en mètres.
    rolled: f64,
    four: bool,
    arms: bool,
    gesture: Option<Gesture>,
    /// L'avancée du geste : en secondes, et de 0 (pas encore) à 1 (en plein dedans).
    t: f32,
    hold: f32,
    hit: f32,
    fall: f32,
}

impl Stance {
    fn new(pose: &Pose, pieces: &[ModelPiece], position: Vec3, rotation: Quat, size: Vec3) -> Self {
        let any = |f: &dyn Fn(&Limb) -> bool| pieces.iter().any(|p| p.limb.as_ref().is_some_and(f));
        let legs = any(&|l| l.kind == LimbKind::Leg);
        let four = any(&|l| l.kind == LimbKind::Leg && l.row > 0);
        let arms = any(&|l| l.kind == LimbKind::Arm);
        let veil = any(&|l| l.kind == LimbKind::Veil);
        let alive = any(&|l| !matches!(l.kind, LimbKind::Wheel | LimbKind::Shadow));
        let two = legs && !four;

        let stride = f32::from(pose.stride) / 65536.0 * TAU;
        let [walk, fly, up, down, land] =
            [pose.walk, pose.fly, pose.up, pose.down, pose.land].map(share);
        let gesture = pose.gesture.map(|(g, _)| g);
        let t = pose.gesture.map_or(0.0, |(_, t)| f32::from(t) / 60.0);
        let length = gesture.map_or(1.0, |g| f32::from(g.length()) / 60.0);
        let hold = (t / 0.15).clamp(0.0, 1.0) * ((length - t) / 0.2).clamp(0.0, 1.0);
        let is = |g: Gesture| gesture == Some(g);
        let fall = if is(Gesture::Fall) {
            let k = ((t - 0.15) / 0.35).clamp(0.0, 1.0);
            k * k * ((length - t) / 0.3).clamp(0.0, 1.0)
        } else {
            0.0
        };
        // Il arme son coup, frappe d'un trait, revient.
        let hit = if !is(Gesture::Strike) {
            0.0
        } else if t < 0.25 {
            -0.6 * t / 0.25
        } else if t < 0.35 {
            -0.6 + 1.6 * (t - 0.25) / 0.1
        } else {
            (1.0 - (t - 0.35) / 0.3).max(0.0)
        };

        let h = size.y;
        let mut rise = 0.0;
        let mut ahead = 0.0;
        let (mut pitch, mut roll, mut yaw) = (0.0, 0.0, 0.0);
        if two {
            // Il rebondit un peu et se balance à chaque pas.
            rise += walk * 0.025 * h * stride.cos().abs();
            roll += walk * 0.05 * stride.sin();
        }
        if two || veil {
            pitch += 0.12 * walk;
        }
        if four {
            pitch += 0.25 * down - 0.3 * up;
        }
        match gesture {
            Some(Gesture::Cheer) => {
                rise += (0.22 * h).min(0.6) * (t * PI * 2.5).sin().abs() * hold;
                if four {
                    pitch -= 0.45 * hold;
                }
            }
            Some(Gesture::Wave) if !arms && !four => roll += 0.16 * (t * 9.0).sin() * hold,
            Some(Gesture::Strike) if arms => {
                yaw -= 0.35 * hit;
                pitch += 0.1 * hit;
            }
            Some(Gesture::Strike) => {
                ahead += (0.2 * h).min(0.6) * hit;
                pitch += 0.25 * hit;
            }
            Some(Gesture::Fall) => {
                pitch -= 1.5 * fall;
                rise += 0.3 * size.z * fall;
            }
            _ => {}
        }
        // Ce qui vit s'étire en sautant et s'écrase un peu en retombant.
        let stretch = if alive {
            1.0 + 0.07 * up - 0.16 * land * (land * PI).sin().max(0.35)
        } else {
            1.0
        };
        let wide = stretch.sqrt().recip();
        Self {
            place: Mat4::from_rotation_translation(rotation, position),
            body: Mat4::from_rotation_translation(
                Quat::from_rotation_y(yaw)
                    * Quat::from_rotation_x(pitch)
                    * Quat::from_rotation_z(roll),
                Vec3::new(0.0, rise, ahead),
            ),
            size,
            squashed: size * Vec3::new(wide, stretch, wide),
            stride,
            flap: f32::from(pose.flap) / 65536.0 * TAU,
            walk,
            fly,
            up,
            down,
            rolled: pose.rolled as f64 / (FINE as f64 * 1000.0),
            four,
            arms,
            gesture,
            t,
            hold,
            hit,
            fall,
        }
    }

    /// Où dessiner une forme de base : sa place (sans sa taille), et sa taille.
    pub fn plain(&self) -> (Mat4, Vec3) {
        (self.place * self.body, self.squashed)
    }

    /// Où dessiner un morceau d'un modèle dont la boîte va de `min` à `max`.
    pub fn piece(&self, piece: &ModelPiece, min: Vec3, max: Vec3) -> Mat4 {
        let fit = |size: Vec3| Mat4::from_scale(size) * unit_fit(min, max);
        let Some(limb) = piece.limb else {
            return self.place * self.body * fit(self.squashed) * piece.transform;
        };
        // Une ombre dessinée reste au sol, à plat.
        if limb.kind == LimbKind::Shadow {
            return self.place * fit(self.size) * piece.transform;
        }
        let unit = fit(self.squashed);
        let pivot = unit.transform_point3(limb.pivot);
        let moved = if limb.kind == LimbKind::Veil {
            // Une vague court d'avant en arrière.
            let h = self.size.y;
            let wave = (self.stride + pivot.z / h.max(1e-3) * 9.0).sin();
            Mat4::from_translation(Vec3::new(0.0, 0.045 * wave, -0.05) * h * self.walk)
        } else {
            Mat4::from_translation(pivot)
                * Mat4::from_quat(self.turn(&limb, min, max))
                * Mat4::from_translation(-pivot)
        };
        self.place * self.body * moved * unit * piece.transform
    }

    /// De combien un membre tourne autour de son articulation.
    fn turn(&self, limb: &Limb, min: Vec3, max: Vec3) -> Quat {
        let side = limb.side;
        let left = side > 0.0;
        // D'un côté à l'autre et d'un rang à l'autre, les pattes alternent.
        let beat = if limb.row.is_multiple_of(2) {
            side
        } else {
            -side
        };
        let swing = self.walk * self.stride.sin() * beat;
        let is = |g: Gesture| self.gesture == Some(g);
        match limb.kind {
            LimbKind::Leg if self.four => {
                let front = limb.row == 0;
                let (up, down) = if front { (-0.9, -0.5) } else { (0.8, -0.2) };
                let paw = if front && !left && !self.arms && is(Gesture::Wave) {
                    -(1.35 + 0.25 * (self.t * 12.0).sin()) * self.hold
                } else if front && is(Gesture::Cheer) {
                    -0.7 * self.hold
                } else {
                    0.0
                };
                Quat::from_rotation_x(0.7 * swing + up * self.up + down * self.down + paw)
            }
            LimbKind::Leg => {
                let (up, down) = if left { (-0.95, -0.35) } else { (0.55, 0.3) };
                Quat::from_rotation_x(0.9 * swing + up * self.up + down * self.down)
            }
            LimbKind::Arm => {
                let raise = side * (1.5 * self.down + 0.25 * self.up);
                let jump = if left { 0.7 } else { -2.5 } * self.up;
                let extra = match self.gesture {
                    Some(Gesture::Wave) if !left => Quat::from_rotation_z(
                        side * (2.45 + 0.35 * (self.t * 14.0).sin()) * self.hold,
                    ),
                    Some(Gesture::Cheer) => Quat::from_rotation_z(side * 2.3 * self.hold),
                    Some(Gesture::Strike) if !left => {
                        Quat::from_rotation_x(-1.75 * self.hit.max(0.0) - 0.9 * self.hit.min(0.0))
                    }
                    Some(Gesture::Fall) => Quat::from_rotation_z(side * 1.2 * self.fall),
                    _ => Quat::IDENTITY,
                };
                extra * Quat::from_rotation_z(raise) * Quat::from_rotation_x(jump - 0.8 * swing)
            }
            LimbKind::Wing => {
                let mut open = self.fly * (0.45 + 0.6 * self.flap.sin());
                if is(Gesture::Cheer) || (is(Gesture::Wave) && !left && !self.arms) {
                    open += (0.9 + 0.5 * (self.t * 14.0).sin()) * self.hold;
                }
                Quat::from_rotation_z(side * (open + 1.1 * self.fall))
            }
            LimbKind::Tail => {
                let mut wag = 0.35 * self.walk * (self.stride * 2.0).sin();
                if is(Gesture::Cheer) || is(Gesture::Wave) {
                    wag += 0.6 * (self.t * 18.0).sin() * self.hold;
                }
                Quat::from_rotation_y(wag)
            }
            LimbKind::Wheel => {
                let scale = self.size.y / (max.y - min.y).max(1e-6);
                let around = f64::from(limb.radius * scale).max(1e-3) * std::f64::consts::TAU;
                let turn = (self.rolled / around).rem_euclid(1.0) as f32;
                Quat::from_rotation_x(turn * TAU)
            }
            LimbKind::Veil | LimbKind::Shadow => Quat::IDENTITY,
        }
    }
}

/// « Voir bouger », dans la Conception 3D : il marche sur place, saute, salue, saute de joie, puis
/// s'arrête. Ce qui n'a que des roues roule, puis s'arrête.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rehearsal {
    pose: Pose,
    step: u16,
}

/// Quand il saute, combien de pas cela dure, et ses deux gestes.
const HOP: u16 = 150;
const HOP_STEPS: u16 = 42;
const WAVES: u16 = 222;
const CHEERS: u16 = 330;

impl Rehearsal {
    /// Un pas de plus. Renvoie `false` quand c'est fini : il est revenu à sa pose de départ.
    pub fn advance(&mut self, pieces: &[ModelPiece]) -> bool {
        let alive = pieces.iter().any(|p| {
            p.limb
                .is_some_and(|l| !matches!(l.kind, LimbKind::Wheel | LimbKind::Shadow))
        });
        let hop = self.step.checked_sub(HOP).filter(|t| *t < HOP_STEPS);
        let walks = self.step < HOP || alive && hop.is_some();
        // Un personnage d'un mètre qui trottine à 1,7 m/s.
        let height = 1000 * FINE;
        self.pose.advance(
            Some(&Motion {
                went: if walks {
                    I64Vec3::Z * 1700
                } else {
                    I64Vec3::ZERO
                },
                yaw: 0,
                height,
                aloft: alive && hop.is_some(),
                rising: hop.is_some_and(|t| t < HOP_STEPS / 2),
            }),
            false,
        );
        match self.step {
            WAVES if alive => self.pose.start(Gesture::Wave),
            CHEERS if alive => self.pose.start(Gesture::Cheer),
            _ => {}
        }
        self.step += 1;
        let end = if alive {
            CHEERS + Gesture::Cheer.length() + 1
        } else {
            HOP + 60
        };
        if self.step >= end {
            *self = Self::default();
            return false;
        }
        true
    }

    /// La place de chaque morceau d'un modèle posé au centre, à cette taille (en mètres).
    pub(crate) fn stance(&self, pieces: &[ModelPiece], size: Vec3) -> Option<Stance> {
        let up = self.step.checked_sub(HOP + 1).map_or(0.0, |t| {
            let k = (f32::from(t) / f32::from(HOP_STEPS)).min(1.0);
            if self.pose.aloft > 0 {
                4.0 * k * (1.0 - k)
            } else {
                0.0
            }
        });
        self.pose
            .stance(pieces, Vec3::Y * 0.35 * up * size.y, Quat::IDENTITY, size)
    }
}
