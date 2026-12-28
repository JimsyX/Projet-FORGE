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
use std::sync::Arc;

use engine_core::face::Mood;
use engine_core::frame::{Limb, LimbKind, ModelPiece};
use glam::{I64Vec3, Mat4, Quat, Vec3};

use crate::editor::{AssetShape, Life, Placed, pieces_of, unit_fit};
use crate::play::{FINE, forward};
use crate::speech::Line;
use crate::visage::{Around, CALM, Esprit, Visage};

/// « Tout à fait », pour les parts d'une pose.
pub(crate) const ONE: i16 = 1024;
/// En dessous (en mm/s), il est à l'arrêt.
const STILL: f64 = 20.0;
/// Après tant de pas sans toucher le sol, il est en l'air (avant : une petite bosse).
const AIR: u8 = 5;
/// Un pas de battement d'ailes : un peu plus de trois battements par seconde.
const FLAP: u16 = 3500;
/// Au plus tant de foulées par pas : 3,4 par seconde.
const FASTEST: f64 = 3.4 / 60.0;
/// À partir de tant de tailles par seconde (un peu plus de 2 m/s), un vrai corps se met à courir.
const RUNS: f64 = 1.2;

/// Là où commence une foulée quand on marche juste (14q-4) : le pied gauche porte, sous le corps ; le droit
/// part devant.
const SETS_OFF: u16 = 20_316;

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
    /// Il a un squelette (14q) : ses foulées ont la longueur de celles d'un vrai corps.
    pub real: bool,
    /// Il joue en boucle un mouvement de son fichier.
    pub looping: bool,
    /// Il marche juste (14q-4), sur un sol qui monte de tant ([`ONE`] : autant qu'il avance).
    pub strides: Option<i16>,
}

/// Où en est un objet de sa foulée, de son saut, de son geste. La pose de départ : immobile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Pose {
    /// Où il en est de ses pas, en 1/65536 de foulée.
    stride: u16,
    /// Et de ses battements d'ailes.
    flap: u16,
    /// Combien il marche (un peu plus de [`ONE`] pour un vrai corps qui allonge le pas), vole, monte, redescend, s'écrase à l'arrivée : de 0 à [`ONE`].
    walk: i16,
    fly: i16,
    up: i16,
    down: i16,
    land: i16,
    /// S'il court plutôt que de marcher (14q), de 0 à [`ONE`].
    run: i16,
    /// En marchant juste (14q-4) : combien sa foulée avance à ce pas, et combien le sol monte.
    pace: u16,
    grade: i16,
    /// Pas passés en l'air.
    aloft: u8,
    /// Depuis combien de pas il joue son mouvement.
    clock: u32,
    /// Le chemin de ses roues, en 1/60 de mm.
    rolled: i64,
    /// Le geste en cours, et depuis combien de pas.
    gesture: Option<(Gesture, u16)>,
    /// Son visage (14q-2).
    pub(crate) visage: Visage,
}

/// S'approche de `to`, d'une part de l'écart (sur 1024).
pub(crate) fn near(v: &mut i16, to: i16, part: i32) {
    let by = (i32::from(to) - i32::from(*v)) * part / 1024;
    *v = if by == 0 { to } else { *v + by as i16 };
}

impl Pose {
    /// Immobile, avec cette expression (14q-2).
    pub(crate) fn feeling(mood: Option<Mood>) -> Self {
        Self {
            visage: Visage::of(mood),
            ..Self::default()
        }
    }

    /// Commence un geste (celui d'avant s'arrête).
    pub fn start(&mut self, gesture: Gesture) {
        self.gesture = Some((gesture, 0));
    }

    /// Est-il en train de faire un geste ? Tombé pour de bon, il a fini.
    pub fn acting(&self) -> bool {
        matches!(self.gesture, Some((g, t)) if !(g == Gesture::Fall && t >= DOWN))
    }

    /// Est-il étendu par terre ?
    pub(crate) fn down(&self) -> bool {
        matches!(self.gesture, Some((Gesture::Fall, t)) if (30..100).contains(&t))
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

        if let Some(grade) = m.strides {
            near(&mut self.grade, grade, 100);
        }
        let slope = f64::from(self.grade) / f64::from(ONE);
        if self.walk == 0 && m.strides.is_some() {
            self.stride = SETS_OFF;
        }
        let mut walk = 0;
        let mut run = 0.0;
        if moving {
            let way = ground.round() as i64;
            self.rolled += if backward { -way } else { way };
        }
        if moving && !air {
            // Des hauteurs de personnage par seconde. Plus il va vite, plus ses pas sont grands ; une
            // foulée entière couvre les trois quarts de sa taille.
            let pace = ground * 60.0 / m.height.max(1) as f64;
            let (size, stride) = if m.real {
                // Un vrai corps allonge la foulée en accélérant : sa longueur, en tailles de personnage.
                let stride = (0.45 + 0.46 * pace).min(2.2);
                // En montant, il fait de plus petits pas.
                let stride = stride * (1.0 - 0.65 * slope.abs());
                run = ((pace - RUNS) / 0.4).clamp(0.0, 1.0);
                let walks = (stride / 0.82).min(1.25);
                let runs = (stride / 1.35).clamp(0.8, 1.3);
                (walks + (runs - walks) * run, stride)
            } else {
                let size = (pace / 2.2).sqrt().clamp(0.3, 1.0);
                (size, 0.75 * size)
            };
            let turn = (pace / 60.0 / stride).min(FASTEST);
            let turn = (turn * 65536.0).round() as u16;
            if m.strides.is_some() {
                self.pace = turn;
            }
            self.stride = if backward {
                self.stride.wrapping_sub(turn)
            } else {
                self.stride.wrapping_add(turn)
            };
            walk = (size * f64::from(ONE)).round() as i16;
        }
        near(&mut self.walk, walk, 225);
        if m.real {
            // En l'air, il garde l'allure de sa course.
            if !(moving && air) {
                near(&mut self.run, (run * f64::from(ONE)).round() as i16, 110);
            }
            if m.looping {
                self.clock = self.clock.wrapping_add(1);
            }
        }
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

    /// La même, à cet instant de la foulée (de 0 à 1).
    pub(crate) fn at_phase(&self, phase: f32) -> Self {
        Self {
            stride: (phase * 65536.0) as u16,
            ..*self
        }
    }

    /// La part de foulée qu'il fait à chaque pas de la partie (14q-4).
    pub(crate) fn pace(&self) -> f32 {
        f32::from(self.pace) / 65536.0
    }

    /// Combien le sol monte sous lui (14q-4) : 1, autant qu'il avance.
    pub(crate) fn grade(&self) -> f32 {
        share(self.grade)
    }

    /// Rien ne bouge dans son squelette.
    pub(crate) fn is_still(&self) -> bool {
        [self.walk, self.up, self.down, self.land] == [0; 4] && self.gesture.is_none()
    }

    /// Où il en est, en parts et en mètres.
    pub(crate) fn seen(&self) -> Seen {
        Seen {
            stride: f32::from(self.stride) / 65536.0,
            walk: share(self.walk),
            run: share(self.run),
            up: share(self.up),
            down: share(self.down),
            land: share(self.land),
            aloft: self.aloft,
            clock: self.clock,
            rolled: self.rolled as f64 / (FINE as f64 * 1000.0),
        }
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

/// Une pose, pour un squelette ([`crate::walk`]).
#[derive(Debug, Clone, Copy)]
pub(crate) struct Seen {
    /// Où il en est de sa foulée, de 0 à 1.
    pub stride: f32,
    pub walk: f32,
    pub run: f32,
    pub up: f32,
    pub down: f32,
    pub land: f32,
    /// Pas passés en l'air.
    pub aloft: u8,
    pub clock: u32,
    /// Le chemin parcouru, en mètres.
    pub rolled: f64,
}

impl Seen {
    /// S'il est en l'air, de 0 à 1.
    pub fn air(&self) -> f32 {
        (self.up + self.down).min(1.0)
    }
}

/// Le geste en cours, en parts et en secondes.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Act {
    pub gesture: Option<Gesture>,
    /// Son avancée : en secondes, et de 0 (pas encore) à 1 (en plein dedans).
    pub t: f32,
    pub hold: f32,
    pub hit: f32,
    pub fall: f32,
    length: f32,
}

impl Act {
    pub fn of(pose: &Pose) -> Self {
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
        Self {
            gesture,
            t,
            hold,
            hit,
            fall,
            length,
        }
    }

    /// Joué par un mouvement du fichier de tant de secondes : son instant, et sa part (0 : pas encore, ou
    /// déjà fini). Celui qui tombe reste au sol jusqu'à ce qu'il se relève.
    pub fn played(&self, seconds: f32) -> (f32, f32) {
        let (over, rest) = if self.gesture == Some(Gesture::Fall) {
            (f32::from(DOWN) / 60.0, 0.3)
        } else {
            (self.length, 0.2)
        };
        let k = (self.t / 0.12).clamp(0.0, 1.0) * ((self.length - self.t) / rest).clamp(0.0, 1.0);
        ((self.t / over).min(1.0) * seconds, k)
    }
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
    /// Ses bras ont des coudes.
    elbows: bool,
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
        let elbows = any(&|l| l.kind == LimbKind::Arm && l.fold.is_some());
        let veil = any(&|l| l.kind == LimbKind::Veil);
        let alive = any(&|l| !matches!(l.kind, LimbKind::Wheel | LimbKind::Shadow));
        let two = legs && !four;

        let stride = f32::from(pose.stride) / 65536.0 * TAU;
        let [walk, fly, up, down, land] =
            [pose.walk, pose.fly, pose.up, pose.down, pose.land].map(share);
        let Act {
            gesture,
            t,
            hold,
            hit,
            fall,
            ..
        } = Act::of(pose);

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
            elbows,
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
            let around = |p: Vec3, turn: Quat| {
                Mat4::from_translation(p) * Mat4::from_quat(turn) * Mat4::from_translation(-p)
            };
            let whole = around(pivot, self.turn(&limb, min, max));
            // Le genou et le coude se plient dans le membre, avant qu'il tourne.
            match limb.fold {
                Some(fold) => whole * around(unit.transform_point3(fold), self.bend(&limb)),
                None => whole,
            }
        };
        self.place * self.body * moved * unit * piece.transform
    }

    /// De combien il plie le genou (le pied part en arrière) ou le coude (la main vient vers l'avant).
    fn bend(&self, limb: &Limb) -> Quat {
        let left = limb.side > 0.0;
        // La jambe qui revient vers l'avant se plie ; celle qui porte reste presque droite.
        let back = (-self.stride.cos() * beat(limb)).max(0.0);
        match limb.kind {
            LimbKind::Leg => {
                let walk = self.walk * (0.12 + 1.15 * back);
                let jump = if left { 1.35 } else { 0.85 } * self.up + 0.35 * self.down;
                Quat::from_rotation_x((walk + jump).min(1.9) + 0.35 * self.fall)
            }
            LimbKind::Arm => {
                let shake = (self.t * 14.0).sin();
                // Combien le geste prend ce bras (il ne suit plus la marche), et ce qu'il en fait.
                let (busy, extra) = match self.gesture {
                    Some(Gesture::Wave) if !left => (
                        self.hold,
                        Quat::from_rotation_z(limb.side * (0.45 + 0.45 * shake) * self.hold),
                    ),
                    Some(Gesture::Cheer) => (
                        self.hold,
                        Quat::from_rotation_z(limb.side * 0.25 * shake * self.hold),
                    ),
                    // Il arme son coup le coude plié, et le tend.
                    Some(Gesture::Strike) => {
                        let open = if left { 0.15 } else { self.hit.max(0.0) };
                        let bent = -1.5 * (1.0 - open) * self.hold;
                        (self.hold, Quat::from_rotation_x(bent))
                    }
                    Some(Gesture::Fall) => (self.fall, Quat::IDENTITY),
                    _ => (0.0, Quat::IDENTITY),
                };
                let walk = self.walk * (0.75 + 0.35 * self.stride.sin() * beat(limb));
                let jump = 0.5 * self.up + 0.25 * self.down;
                extra * Quat::from_rotation_x(-(walk + jump) * (1.0 - busy))
            }
            _ => Quat::IDENTITY,
        }
    }

    /// De combien un membre tourne autour de son articulation.
    fn turn(&self, limb: &Limb, min: Vec3, max: Vec3) -> Quat {
        let side = limb.side;
        let left = side > 0.0;
        let beat = beat(limb);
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
                    // Avec un coude, le bras se lève et c'est l'avant-bras qui salue.
                    Some(Gesture::Wave) if !left && self.elbows => {
                        Quat::from_rotation_z(side * 1.65 * self.hold)
                    }
                    Some(Gesture::Wave) if !left => Quat::from_rotation_z(
                        side * (2.45 + 0.35 * (self.t * 14.0).sin()) * self.hold,
                    ),
                    Some(Gesture::Cheer) => {
                        let high = if self.elbows { 2.0 } else { 2.3 };
                        Quat::from_rotation_z(side * high * self.hold)
                    }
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

/// D'un côté à l'autre et d'un rang à l'autre, les pattes alternent.
fn beat(limb: &Limb) -> f32 {
    if limb.row.is_multiple_of(2) {
        limb.side
    } else {
        -limb.side
    }
}

/// « Voir bouger », dans la Conception 3D : il marche sur place, saute, salue, saute de joie, puis
/// s'arrête. Ce qui n'a que des roues roule, puis s'arrête. Un corps à squelette (14q) marche, court,
/// saute et fait ses gestes ; s'il ne sait pas marcher, il joue un mouvement de son fichier. Avec un visage
/// (14q-2), il sourit en saluant et rit en sautant de joie.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Rehearsal {
    pose: Pose,
    step: u16,
    /// Ce qui fait bouger son squelette, s'il en a un.
    life: Option<Life>,
    /// Il ne fait qu'une chose, pendant tant de pas : jouer un mouvement de son fichier, ou montrer son
    /// visage.
    only: Option<u16>,
    /// Son visage, s'il en a un.
    esprit: Option<Esprit>,
}

/// Combien de pas il marche, combien dure son saut, et quand il fait ses deux gestes (après avoir marché).
const HOP: u16 = 150;
const HOP_STEPS: u16 = 42;
const WAVES: u16 = 72;
const CHEERS: u16 = 180;
/// Combien de pas un corps à squelette marche, puis court.
const STROLL: u16 = 150;
const SPRINT: u16 = 110;

impl Rehearsal {
    /// Ce qu'il va faire. `clip` : un mouvement de son fichier, plutôt que la démonstration. `None` : rien
    /// ne bouge dans ce modèle.
    pub fn of(shape: &AssetShape, clip: Option<&str>) -> Option<Self> {
        let Some(asset) = shape.rig else {
            return (shape.pieces.iter().any(|p| p.limb.is_some())).then(Self::default);
        };
        let rig = asset.rig;
        let walks = rig.human.is_some() || rig.gait().is_some();
        let clip = match clip {
            Some(name) => Some(rig.clip(name)?),
            None if walks => None,
            None => Some(rig.clips.first()?),
        };
        Some(Self {
            life: Some(clip.map_or(Life::Auto, |c| Life::Clip(c.name.clone()))),
            // Deux fois, s'il est court.
            only: clip.map(|c| {
                let steps = (c.seconds * 60.0).clamp(1.0, 1200.0);
                (if steps < 200.0 { 2.0 * steps } else { steps }) as u16
            }),
            esprit: shape.face.map(|_| Esprit::default()),
            ..Self::default()
        })
    }

    /// « Voir son visage » (14q-2) : il exprime cette humeur, ou dit cette phrase, sans bouger. `None` : il
    /// n'a pas de visage.
    pub fn face(shape: &AssetShape, mood: Option<Mood>, text: &str) -> Option<Self> {
        shape.face?;
        let line = Line::new(text, None);
        // Assez pour voir l'humeur, ou pour tout dire.
        let steps = (line.ms().min(60_000) * 60 / 1000) as u16;
        let shown = steps.max(if mood.is_some() { 150 } else { 0 });
        let mut esprit = Esprit::default();
        esprit.feel(mood, Some(u32::from(shown.max(1))));
        esprit.say(Arc::new(line));
        Some(Self {
            life: Some(Life::Auto),
            only: Some(shown + CALM),
            esprit: Some(esprit),
            ..Self::default()
        })
    }

    /// Un pas de plus. Renvoie `false` quand c'est fini : il est revenu à sa pose de départ.
    pub fn advance(&mut self, pieces: &[ModelPiece]) -> bool {
        let real = self.life.is_some();
        let alive = real
            || pieces.iter().any(|p| {
                p.limb
                    .is_some_and(|l| !matches!(l.kind, LimbKind::Wheel | LimbKind::Shadow))
            });
        let hops = if real { STROLL + SPRINT } else { HOP };
        let hop = self.step.checked_sub(hops).filter(|t| *t < HOP_STEPS);
        let walks = self.only.is_none() && (self.step < hops || alive && hop.is_some());
        // Un personnage d'un mètre qui trottine à 1,7 m/s ; un vrai corps marche, puis court.
        let height = 1000 * FINE;
        let speed = match () {
            () if !real => 1700,
            () if self.step < STROLL => 800,
            () => 2100,
        };
        self.pose.advance(
            Some(&Motion {
                went: if walks {
                    I64Vec3::Z * speed
                } else {
                    I64Vec3::ZERO
                },
                yaw: 0,
                height,
                aloft: alive && hop.is_some(),
                rising: hop.is_some_and(|t| t < HOP_STEPS / 2),
                real,
                looping: matches!(self.life, Some(Life::Clip(_))),
                strides: None,
            }),
            false,
        );
        if alive && self.only.is_none() {
            let gesture = match self.step.checked_sub(hops) {
                Some(WAVES) => Some((Gesture::Wave, Mood::Joy)),
                Some(CHEERS) => Some((Gesture::Cheer, Mood::Laugh)),
                _ => None,
            };
            if let Some((gesture, mood)) = gesture {
                self.pose.start(gesture);
                if let Some(esprit) = &mut self.esprit {
                    esprit.feel(Some(mood), Some(u32::from(gesture.length() - CALM)));
                }
            }
        }
        if let Some(esprit) = &mut self.esprit {
            let around = Around {
                alive: true,
                ..Around::default()
            };
            esprit.advance(&mut self.pose.visage, &around);
            // Il finit comme il a commencé : sans respirer.
            (self.pose.visage.breath, self.pose.visage.clock) = (0, 0);
        }
        self.step += 1;
        let end = match self.only {
            Some(steps) => steps,
            None if alive => hops + CHEERS + Gesture::Cheer.length() + 1,
            None => hops + 60,
        };
        let going = self.step < end;
        if !going {
            // Un mouvement du fichier finit où il veut : c'est ici qu'on revient au repos, comme
            // `Scene::show_model` le montre.
            self.life = self.life.take().map(|_| Life::Auto);
            self.pose = Pose::default();
        }
        going
    }

    /// La place de chaque morceau d'un modèle posé au centre, à cette taille (en mètres), et ses os.
    pub(crate) fn pieces(&self, shape: &AssetShape, size: Vec3) -> Vec<Option<Placed>> {
        let hops = if self.life.is_some() {
            STROLL + SPRINT
        } else {
            HOP
        };
        let up = self.step.checked_sub(hops + 1).map_or(0.0, |t| {
            let k = (f32::from(t) / f32::from(HOP_STEPS)).min(1.0);
            if self.pose.aloft > 0 {
                4.0 * k * (1.0 - k)
            } else {
                0.0
            }
        });
        let at = Vec3::Y * 0.35 * up * size.y;
        let place = (at, Quat::IDENTITY, size);
        pieces_of(shape, place, self.life.as_ref(), &self.pose, 0, None)
    }
}
