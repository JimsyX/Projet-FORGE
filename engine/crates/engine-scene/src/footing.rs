//! Marcher juste (14q-4) : les pieds se posent et ne glissent plus, sur le plat, dans un escalier ou sur
//! une pente, au départ comme à l'arrêt et en tournant.
//!
//! > En clair : la démarche ([`crate::walk`]) dit où iraient les pieds sur un sol plat, à vitesse
//! > constante. Ici, on se souvient de l'endroit où chaque pied s'est posé : tant qu'il porte, il y reste,
//! > et c'est la jambe qui se plie. Pendant qu'il avance, on regarde sur quoi il va se poser (une marche,
//! > une pente) et il passe au-dessus. Le corps suit ses pieds sans à-coup, et se penche un peu pour
//! > partir, s'arrêter, tourner et monter.
//!
//! Rien de cela ne change la partie : c'est seulement ce qu'on voit, calculé à chaque pas de la partie.

use std::f32::consts::{PI, TAU};

use engine_core::human::{FOOT, HIPS, Human, PARTS, SHIN, THIGH, part};
use engine_core::rig::about;
use glam::{Affine3A, EulerRot, Quat, Vec2, Vec3, Vec3Swizzles};

use crate::editor::AssetRig;
use crate::pose::{Act, Gesture, Pose};
use crate::walk::{Leaning, stand};

/// La part de sa foulée pendant laquelle un pied porte, en marchant et en courant.
const WALK_HOLDS: f32 = 0.63;
const RUN_HOLDS: f32 = 0.36;
/// À l'arrêt, un pied revient sous le corps s'il en est à plus de tant (en tailles de personnage), ou
/// s'il est tourné de plus de tant (en radians).
const ASTRAY: f32 = 0.024;
const ASKEW: f32 = 0.35;
/// Combien de pas il lui faut pour revenir, et de combien il se lève (en tailles de personnage).
const STEP_IN: u8 = 17;
/// Et en marchant, quand il se retrouve de travers parce que le corps a tourné d'un coup.
const STEP_AROUND: u8 = 9;
const STEP_LIFT: f32 = 0.028;
/// Un pied qui porte tourne au plus de tant avant de pivoter (en radians).
const TWIST: f32 = 0.9;
/// Un pied se pose au plus à tant au-dessus ou au-dessous de l'autre (en tailles de personnage).
const REACH_UP: f32 = 0.24;
const REACH_DOWN: f32 = 0.3;
/// Un déplacement plus grand en un pas (en mètres) n'est pas une marche : il a été remis ailleurs.
const CUT: f32 = 0.8;

/// Où est le sol sous ce point (en mètres), en cherchant vers le bas sur cette distance.
pub(crate) type Floor<'a> = dyn Fn(Vec3, f32) -> Option<f32> + 'a;

/// Ce qu'un corps vient de faire, pendant un pas de la partie.
pub(crate) struct Tread<'a> {
    /// Son squelette et ses dimensions (en mètres), si c'est la démarche de Forge qui bouge ses jambes.
    pub body: Option<(&'a AssetRig<'a>, Vec3)>,
    pub pose: &'a Pose,
    /// Où il est (en mètres), et vers où il regarde (en radians).
    pub at: Vec3,
    pub yaw: f32,
    /// Le chemin qu'il a fait de lui-même, et celui qu'a fait ce qui le porte (en mètres).
    pub went: Vec3,
    pub carried: Vec3,
    pub aloft: bool,
    pub floor: &'a Floor<'a>,
}

/// Ce que fait un pied.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Doing {
    /// Il porte.
    Holds,
    /// Il avance avec la foulée. D'où il est parti, et où en était la foulée.
    Swings(Left, f32),
    /// Il revient sous le corps d'un petit pas. D'où, depuis combien de pas, et en combien.
    Returns(Left, u8, u8),
}

/// La place d'un pied par rapport à celle que donne la démarche.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
struct Left {
    /// L'écart vu de dessus, en mètres.
    off: Vec2,
    /// De combien il est tourné en plus, en radians.
    turn: f32,
    /// La hauteur du sol sous lui, et sa pente (la pointe plus haute que le talon, en radians).
    ground: f32,
    pitch: f32,
    /// De combien le talon se lève pour pivoter sur la pointe, en radians.
    tip: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Foot {
    now: Left,
    doing: Doing,
    /// Combien il porte, de 0 à 1 ; et combien il compte dans la hauteur du corps.
    load: f32,
    bears: f32,
    /// Où il va se poser, de combien c'est plus loin que ne le voudrait la foulée, et son écart du moment.
    goal: Option<Goal>,
    aim: f32,
    nudge: Vec2,
    /// La hauteur où il va se poser, et la part faite de son chemin.
    next: Option<(f32, f32)>,
    /// De combien il attend devant une marche, le temps de se lever.
    hold: f32,
    /// Où étaient son talon et sa pointe.
    last: [Vec3; 2],
    /// Sa place dans le modèle, et la jambe qui le suit.
    place: Affine3A,
}

/// Là où un pied a choisi de se poser : son milieu, vu de dessus, et le sol à cet endroit.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Goal {
    at: Vec2,
    ground: f32,
    pitch: f32,
}

/// Comment un corps tient sur ses pieds.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Footing {
    at: Vec3,
    yaw: f32,
    /// La hauteur du sol sous le corps tel qu'on le voit, sa vitesse, et de combien les jambes le baissent.
    height: f32,
    speed: f32,
    sink: f32,
    sinking: f32,
    /// Ce qui retient le bassin de monter ou descendre d'un coup : de combien il est encore plus haut que
    /// voulu ; où il était, et sa vitesse.
    late: f32,
    hips: Option<(f32, f32)>,
    /// La vitesse vers l'avant, en mètres par pas.
    ahead: f32,
    lean: Leaning,
    /// S'il tient au sol : 0 en l'air.
    grip: f32,
    aloft: bool,
    feet: Option<[Foot; 2]>,
}

fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Un angle ramené entre un demi-tour d'un côté et de l'autre.
fn signed(angle: f32) -> f32 {
    (angle + PI).rem_euclid(TAU) - PI
}

/// La hauteur d'un modèle, dans son unité.
fn tall_in(asset: &AssetRig) -> f32 {
    (asset.max.y - asset.min.y).max(1e-6)
}

/// Un modèle posé dans la scène : debout au milieu de sa boîte, à cette taille, tourné de cet angle.
struct Frame {
    turn: Quat,
    base: Vec3,
    scale: Vec3,
}

impl Frame {
    fn new(asset: &AssetRig, size: Vec3, yaw: f32) -> Self {
        let extent = (asset.max - asset.min).max(Vec3::splat(1e-6));
        let middle = (asset.min + asset.max) * 0.5;
        Self {
            turn: Quat::from_rotation_y(yaw),
            base: middle.with_y(asset.min.y),
            scale: size / extent,
        }
    }

    /// Un point du modèle, en mètres depuis le milieu de ses pieds.
    fn out(&self, p: Vec3) -> Vec3 {
        self.turn * ((p - self.base) * self.scale)
    }

    fn matrix(&self) -> Affine3A {
        Affine3A::from_quat(self.turn)
            * Affine3A::from_scale(self.scale)
            * Affine3A::from_translation(-self.base)
    }
}

/// Le sol sous un pied : sous son talon, son milieu et sa pointe.
#[derive(Clone, Copy)]
struct Ground([Option<f32>; 3]);

impl Ground {
    /// Le plus haut.
    fn top(&self) -> Option<f32> {
        self.0.into_iter().flatten().reduce(f32::max)
    }

    /// Sa hauteur au milieu, et sa pente du talon à la pointe, si c'est une pente continue, et non le bord
    /// d'une marche.
    fn slope(&self, long: f32) -> Option<(f32, f32)> {
        let [Some(a), Some(b), Some(c)] = self.0 else {
            return None;
        };
        let even = ((a + c) * 0.5 - b).abs() < 0.008 && (a - c).abs() < 1.2 * long;
        even.then(|| (b, ((c - a) / long).atan()))
    }

    /// Celui qui le porte, quand il est déjà posé à cette hauteur.
    fn nearest(&self, high: f32) -> Option<f32> {
        (self.0.into_iter().flatten()).min_by(|a, b| (a - high).abs().total_cmp(&(b - high).abs()))
    }
}

/// La longueur d'un pied vu de dessus.
fn length([heel, toe]: &Sole) -> f32 {
    (toe - heel).xz().length().max(1e-3)
}

fn under(floor: &Floor, [heel, toe]: &Sole, from: f32, reach: f32) -> Ground {
    Ground([*heel, (heel + toe) * 0.5, *toe].map(|p| floor(p.with_y(from), reach)))
}

impl Footing {
    pub fn new(t: &Tread) -> Self {
        let mut new = Self {
            at: t.at,
            yaw: t.yaw,
            height: t.at.y,
            speed: 0.0,
            sink: 0.0,
            sinking: 0.0,
            late: 0.0,
            hips: None,
            ahead: 0.0,
            lean: Leaning::default(),
            grip: if t.aloft { 0.0 } else { 1.0 },
            aloft: t.aloft,
            feet: None,
        };
        let Some((asset, size)) = t.body else {
            return new;
        };
        let Some(human) = asset.rig.human.as_ref() else {
            return new;
        };
        let frame = Frame::new(asset, size, t.yaw);
        new.feet = Some([0, 1].map(|k: usize| {
            let last = human.soles[k].map(|p| t.at + frame.out(p));
            let found = under(t.floor, &last, t.at.y + 0.3, 0.9);
            let flat = || (found.nearest(t.at.y).unwrap_or(t.at.y), 0.0);
            let (ground, pitch) = found.slope(length(&last)).unwrap_or_else(flat);
            Foot {
                now: Left {
                    ground,
                    pitch,
                    ..Left::default()
                },
                doing: Doing::Holds,
                load: 1.0,
                bears: 1.0,
                goal: None,
                aim: 0.0,
                nudge: Vec2::ZERO,
                next: None,
                hold: 0.0,
                last,
                place: Affine3A::IDENTITY,
            }
        }));
        new
    }

    /// De combien il faut dessiner le corps plus haut que sa place (en mètres).
    pub fn rise(&self) -> f32 {
        self.height - self.sink + self.late - self.at.y
    }

    /// De combien le sol qu'il sent est plus haut que sa place (en mètres), sans le balancement de ses pas.
    pub fn rides(&self) -> f32 {
        self.height - self.at.y
    }

    /// Où il était au dernier pas.
    pub fn at(&self) -> Vec3 {
        self.at
    }

    pub fn lean(&self) -> Leaning {
        self.lean
    }

    /// Un pas de plus. Renvoie si on doit le redessiner.
    pub fn tread(&mut self, t: &Tread) -> bool {
        let moved = t.at - self.at;
        // Remis ailleurs, ou son modèle vient d'arriver : il repart debout, là où il est.
        if moved.length() > CUT || t.body.is_some() != self.feet.is_some() {
            *self = Self::new(t);
            return true;
        }
        let before = *self;
        let turned = signed(t.yaw - self.yaw);
        if t.aloft {
            // En l'air, il revient vite à sa vraie place, sans traîner derrière elle.
            self.height = t.at.y + (self.height - self.at.y) * 0.82;
            self.speed = 0.0;
        } else {
            self.height += t.carried.y;
        }
        (self.at, self.yaw) = (t.at, t.yaw);
        let tall = t.body.map_or(1.75, |(_, size)| size.y);

        // Il se penche vers l'avant pour partir et monter, en arrière pour s'arrêter, vers l'intérieur d'un
        // virage.
        let front = Vec2::new(t.yaw.sin(), t.yaw.cos());
        let ahead = t.went.xz().dot(front);
        let push = (ahead - self.ahead) * 3600.0;
        self.ahead = ahead;
        let grade = t.pose.grade();
        let to = Leaning {
            ahead: (push * 0.9).clamp(-6.0, 9.0) + (grade * 14.0).clamp(-4.0, 11.0),
            aside: (-turned * 60.0 * ahead * 60.0 * 0.4).clamp(-8.0, 8.0),
        };
        let to = if t.aloft { Leaning::default() } else { to };
        self.lean.ahead += (to.ahead - self.lean.ahead) * 0.12;
        self.lean.aside += (to.aside - self.lean.aside) * 0.12;
        for v in [&mut self.lean.ahead, &mut self.lean.aside] {
            if v.abs() < 0.05 {
                *v = 0.0;
            }
        }

        let act = Act::of(t.pose);
        let loose = t.aloft || matches!(act.gesture, Some(Gesture::Cheer | Gesture::Fall));
        let landing = self.aloft && !t.aloft;
        self.aloft = t.aloft;
        self.grip = if loose {
            (self.grip - 0.25).max(0.0)
        } else if landing {
            // En l'air, ses pieds suivaient déjà la démarche : ils se posent là où ils sont.
            1.0
        } else {
            (self.grip + 0.2).min(1.0)
        };
        let rig = t
            .body
            .and_then(|(asset, size)| Some((asset, size, asset.rig.human.as_ref()?)));
        let mut legs = None;
        let floor = match (rig, &mut self.feet) {
            (Some((asset, size, human)), Some(feet)) => {
                let steps = Steps {
                    t,
                    act: &act,
                    human,
                    frame: Frame::new(asset, size, t.yaw),
                    tall,
                    unit: tall_in(asset),
                    lean: self.lean,
                    loose,
                    turned,
                    moved: stand(human, t.pose, &act, tall_in(asset), self.lean),
                };
                let floor = steps.walk(feet, self.height);
                legs = Some(steps);
                floor
            }
            // Sans jambes à poser : le sol sous son milieu, s'il n'est pas loin.
            _ => (t.floor)(t.at + Vec3::Y * 0.3, 1.0).filter(|y| *y <= t.at.y + 0.05),
        };
        self.settle(t, floor);
        self.carry(legs);
        // Rien ne bouge plus : on ne redessine pas pour un cheveu.
        let still = |a: f32, b: f32, speed: f32| (a - b).abs() < 2e-5 && speed.abs() < 2e-5;
        if still(self.height, before.height, self.speed) {
            (self.height, self.speed) = (before.height, 0.0);
        }
        if still(self.sink, before.sink, self.sinking) {
            (self.sink, self.sinking) = (before.sink, 0.0);
        }
        if let (Some(now), Some(was)) = (&mut self.hips, before.hips)
            && still(now.0, was.0, now.1)
        {
            *now = (was.0, 0.0);
        }
        *self != before
    }

    /// Le corps suit le sol que ses pieds ont trouvé, comme sur un ressort.
    fn settle(&mut self, t: &Tread, floor: Option<f32>) {
        if t.aloft {
            return;
        }
        let to = floor.unwrap_or(t.at.y).clamp(t.at.y - 0.9, t.at.y + 0.3);
        const STIFF: f32 = 0.2;
        self.speed += (to - self.height) * STIFF * STIFF - 2.0 * STIFF * self.speed;
        self.height += self.speed;
    }

    /// Les jambes n'atteignent pas toujours leurs pieds : le corps descend alors un peu. Puis chaque pied
    /// prend sa place dans le modèle.
    fn carry(&mut self, legs: Option<Steps>) {
        let (Some(legs), Some(feet)) = (legs, &mut self.feet) else {
            (self.sink, self.sinking, self.late, self.hips) = (0.0, 0.0, 0.0, None);
            return;
        };
        let (at, human, frame) = (self.at, legs.human, &legs.frame);
        let mut sink = 0.0f32;
        for (foot, left) in feet.iter().zip([true, false]) {
            let [hip, knee, ankle] = joints(human, &legs.moved, left).map(|p| frame.out(p));
            let long = ((knee - hip).length() + (ankle - knee).length()) * 0.998;
            let hip = hip + at.with_y(self.height);
            let to = foot.place.transform_point3(human.pivots[part(FOOT, left)]);
            let far = (hip - to).xz().length();
            let most = to.y + (long * long - far * far).max(0.0).sqrt();
            sink = sink.max((hip.y - most) * foot.load * self.grip);
        }
        const STIFF: f32 = 0.3;
        let sink = sink.clamp(0.0, 0.06 * legs.tall);
        self.sinking += (sink - self.sink) * STIFF * STIFF - 2.0 * STIFF * self.sinking;
        self.sink = (self.sink + self.sinking).max(0.0);
        if sink == 0.0 && self.sink < 5e-5 && self.sinking.abs() < 5e-5 {
            (self.sink, self.sinking) = (0.0, 0.0);
        }
        // Son bassin ne change jamais de vitesse d'un coup, sauf en l'air.
        let hips = frame
            .out(legs.moved[HIPS].transform_point3(human.pivots[HIPS]))
            .y;
        let wanted = hips + self.height - self.sink;
        self.late = match self.hips {
            Some((was, speed)) if !legs.t.aloft && self.grip == 1.0 => {
                let was = was + legs.t.carried.y;
                let most = 0.004 * legs.tall;
                let go = wanted + 0.8 * self.late - was;
                was + speed + (go - speed).clamp(-most, most) - wanted
            }
            _ => 0.0,
        };
        if self.late.abs() < 5e-5 {
            self.late = 0.0;
        }
        let now = wanted + self.late;
        let speed = self
            .hips
            .map_or(0.0, |(was, _)| now - was - legs.t.carried.y);
        self.hips = Some((now, speed));
        let drawn = Affine3A::from_translation(at.with_y(self.height - self.sink + self.late))
            * frame.matrix();
        let back = drawn.inverse();
        for foot in feet {
            foot.place = back * foot.place;
        }
    }

    /// Plie les jambes de ce corps (dans le modèle) pour que ses pieds soient à leur place.
    pub fn bend(&self, human: &Human, moved: &mut [Affine3A]) {
        let Some(feet) = self.feet.filter(|_| self.grip > 0.0) else {
            return;
        };
        for (foot, left) in feet.iter().zip([true, false]) {
            leg(human, moved, left, foot, smooth(self.grip));
        }
    }
}

/// La hanche, le genou et la cheville.
fn joints(human: &Human, moved: &[Affine3A], left: bool) -> [Vec3; 3] {
    [THIGH, SHIN, FOOT].map(|p| {
        let p = part(p, left);
        moved[p].transform_point3(human.pivots[p])
    })
}

/// Plie une jambe pour mener son pied à sa place, d'une part `grip`.
fn leg(human: &Human, moved: &mut [Affine3A], left: bool, foot: &Foot, grip: f32) {
    let parts = [THIGH, SHIN, FOOT].map(|p| part(p, left));
    let own = moved[parts[2]];
    // Le genou suit à moitié la pointe du pied.
    let hip = joints(human, moved, left)[0];
    let twist = about(hip, Quat::from_rotation_y(0.5 * foot.now.turn * grip));
    for p in parts {
        moved[p] = twist * moved[p];
    }
    let [hip, knee, ankle] = joints(human, moved, left);
    let (_, turn, _) = foot.place.to_scale_rotation_translation();
    let (_, was, _) = own.to_scale_rotation_translation();
    let pivot = human.pivots[parts[2]];
    let to = ankle.lerp(foot.place.transform_point3(pivot), grip);
    let (upper, lower) = ((knee - hip).length(), (ankle - knee).length());
    if upper < 1e-6 || lower < 1e-6 || (to - hip).length() < 1e-6 {
        return;
    }
    let far = ((to - hip).length()).clamp(
        (upper - lower).abs() * 1.05 + 1e-6,
        (upper + lower) * 0.9995,
    );
    let way = (to - hip).normalize();
    // Le genou se plie vers l'avant, dans le plan où il était déjà plié.
    let side = moved[parts[0]]
        .transform_vector3(Vec3::X)
        .normalize_or(Vec3::X);
    let bent = (knee - hip).cross(ankle - knee) + side * (0.05 * upper * lower);
    let axis = (bent - way * bent.dot(way)).normalize_or(side);
    let cos = ((upper * upper + far * far - lower * lower) / (2.0 * upper * far)).clamp(-1.0, 1.0);
    let sin = (1.0 - cos * cos).sqrt();
    let bend = hip + (way * cos + way.cross(axis) * sin) * upper;
    let end = hip + way * far;
    let first = about(
        hip,
        Quat::from_rotation_arc((knee - hip) / upper, (bend - hip) / upper),
    );
    let shin = (first.transform_point3(ankle) - bend).normalize_or(way);
    let second = about(
        bend,
        Quat::from_rotation_arc(shin, (end - bend).normalize_or(way)),
    );
    moved[parts[0]] = first * moved[parts[0]];
    moved[parts[1]] = second * first * moved[parts[1]];
    let turn = was.slerp(turn, grip);
    moved[parts[2]] = Affine3A::from_rotation_translation(turn, end - turn * pivot);
}

/// Un pas de ses deux pieds.
struct Steps<'a> {
    t: &'a Tread<'a>,
    act: &'a Act,
    human: &'a Human,
    frame: Frame,
    /// Sa hauteur : en mètres, et dans le modèle.
    tall: f32,
    unit: f32,
    lean: Leaning,
    loose: bool,
    turned: f32,
    /// Où la démarche met chaque partie de son corps.
    moved: [Affine3A; PARTS],
}

/// Un pied tel que la démarche le pose, sur un sol plat à hauteur zéro : son talon et sa pointe.
type Sole = [Vec3; 2];

impl Steps<'_> {
    /// Fait avancer les deux pieds. Renvoie la hauteur du sol qui porte le corps.
    fn walk(&self, feet: &mut [Foot; 2], height: f32) -> Option<f32> {
        let (t, human) = (self.t, self.human);
        let moved = &self.moved;
        let floor =
            (human.soles.as_flattened().iter()).fold(f32::MAX, |m, p| m.min(self.frame.out(*p).y));
        let soles = [0, 1].map(|k| self.sole(moved, k, floor));
        let seen = t.pose.seen();
        let holds = mix(WALK_HOLDS, RUN_HOLDS, seen.run);
        let walking = !t.aloft && t.went.xz().length() * 60.0 >= 0.02;
        // En marche arrière, la foulée se déroule à l'envers.
        let back = t.went.xz().dot(self.front()) < -0.5 * t.went.xz().length();
        // Arrêté en pleine course, les deux pieds en l'air : le plus avancé se pose le premier.
        let flying = !walking && feet.iter().all(|f| matches!(f.doing, Doing::Swings(..)));
        let first = usize::from((seen.stride + 0.5).fract() > seen.stride);

        // À l'arrêt, un seul pied bouge à la fois : le plus mal placé d'abord.
        let astray = |f: &Foot| {
            let far = f.now.off.length() / (ASTRAY * self.tall);
            far.max(f.now.turn.abs() / ASKEW)
        };
        let resting = feet.iter().all(|f| f.doing == Doing::Holds && f.load > 0.5);
        let worst = usize::from(astray(&feet[1]) > astray(&feet[0]));
        let others = [feet[1].now.ground, feet[0].now.ground];
        let loads = [feet[0].load, feet[1].load];

        for (k, foot) in feet.iter_mut().enumerate() {
            let phase = (seen.stride + 0.5 * k as f32).fract();
            foot.now.ground += t.carried.y;
            if let Some(goal) = &mut foot.goal {
                goal.at += t.carried.xz();
                goal.ground += t.carried.y;
            }
            if self.loose {
                // En l'air, il suit de nouveau la démarche.
                foot.now.off *= 0.8;
                foot.now.turn *= 0.8;
                foot.now.pitch *= 0.8;
                foot.now.ground = height;
                foot.load *= 0.7;
                foot.bears = foot.load;
                (foot.goal, foot.aim, foot.nudge, foot.hold) = (None, 0.0, Vec2::ZERO, 0.0);
                foot.doing = Doing::Holds;
                self.put(foot, moved, &soles[k], k, floor, 0.0);
                continue;
            }
            let mut lift = 0.0;
            foot.next = None;
            if walking && phase < holds {
                foot.doing = match foot.doing {
                    Doing::Returns(from, n, all) if n + 1 < all => Doing::Returns(from, n + 1, all),
                    // Le corps a tourné : il se replace, si l'autre porte.
                    Doing::Holds
                        if loads[1 - k] > 0.6
                            && (foot.now.turn.abs() > 0.6 * TWIST
                                || foot.now.off.length() > 0.13 * self.tall) =>
                    {
                        Doing::Returns(foot.now, 0, STEP_AROUND)
                    }
                    _ => Doing::Holds,
                };
            } else if walking {
                let part = (phase - holds) / (1.0 - holds);
                let part = if back { 1.0 - part } else { part };
                if !matches!(foot.doing, Doing::Swings(..)) {
                    foot.doing = Doing::Swings(foot.now, part.min(0.8));
                }
            } else {
                match foot.doing {
                    Doing::Swings(..) if flying && k == first => foot.doing = Doing::Holds,
                    Doing::Swings(..) => foot.doing = Doing::Returns(foot.now, 0, STEP_IN),
                    Doing::Holds if resting && k == worst && astray(foot) > 1.0 => {
                        foot.doing = Doing::Returns(foot.now, 0, STEP_IN);
                    }
                    Doing::Returns(from, n, all) if n + 1 < all => {
                        foot.doing = Doing::Returns(from, n + 1, all);
                    }
                    Doing::Returns(..) => foot.doing = Doing::Holds,
                    Doing::Holds => {}
                }
            }
            match foot.doing {
                Doing::Holds => {
                    (foot.goal, foot.aim, foot.nudge, foot.hold) = (None, 0.0, Vec2::ZERO, 0.0);
                    self.hold(foot, &soles[k]);
                }
                Doing::Swings(from, since) => {
                    let part = (phase - holds) / (1.0 - holds);
                    let part = if back { 1.0 - part } else { part };
                    let part = ((part - since) / (1.0 - since)).clamp(0.0, 1.0);
                    let (land, left) = self.landing(k, holds, back, part * (1.0 - since) + since);
                    self.swing(foot, &from, part, land, left, &soles[k], others[k], true);
                }
                Doing::Returns(from, n, all) => {
                    let part = f32::from(n + 1) / f32::from(all);
                    lift = STEP_LIFT * self.tall * (part * PI).sin();
                    self.swing(
                        foot,
                        &from,
                        part,
                        soles[k],
                        f32::from(all - n - 1),
                        &soles[k],
                        others[k],
                        false,
                    );
                }
            }
            let to = if foot.doing == Doing::Holds { 1.0 } else { 0.0 };
            foot.load += (to - foot.load) * if to > 0.0 { 0.22 } else { 0.35 };
            if (to - foot.load).abs() < 0.004 {
                foot.load = to;
            }
            self.put(foot, moved, &soles[k], k, floor, lift);
        }
        if self.loose || loads == [0.0; 2] {
            return None;
        }
        // Le corps est porté par le pied le plus bas : en montant, il attend que l'autre jambe le pousse ; en
        // descendant, le genou se plie avant que le pied ne se pose.
        let grounds = [0, 1].map(|k: usize| feet[k].next.map_or(feet[k].now.ground, |n| n.0));
        let [mut low, mut high] = [0, 1].map(|k: usize| {
            let foot = &mut feet[k];
            let lower = grounds[k] < others[k];
            match foot.next {
                Some((_, part)) if lower => foot.bears = smooth(part * 1.2),
                Some(_) => foot.bears *= 0.72,
                None => foot.bears += (1.0 - foot.bears) * 0.25,
            }
            (if lower { grounds[k] } else { foot.now.ground }, foot.bears)
        });
        if low.0 > high.0 {
            (low, high) = (high, low);
        }
        Some(mix(high.0, low.0, low.1 * 0.85))
    }

    /// Vers où il regarde, vu de dessus.
    fn front(&self) -> Vec2 {
        Vec2::new(self.t.yaw.sin(), self.t.yaw.cos())
    }

    /// Le talon et la pointe du pied n° `k`, là où la démarche les met.
    fn sole(&self, moved: &[Affine3A], k: usize, floor: f32) -> Sole {
        let foot = moved[part(FOOT, k == 0)];
        self.human.soles[k].map(|p| {
            let at = self.t.at + self.frame.out(foot.transform_point3(p));
            at.with_y(at.y - self.t.at.y - floor)
        })
    }

    /// Un pied qui porte reste où il est : son écart avec la démarche grandit d'autant.
    fn hold(&self, foot: &mut Foot, sole: &Sole) {
        let t = self.t;
        let turn = foot.now.turn - self.turned;
        foot.now.turn = turn.clamp(-TWIST, TWIST);
        // Le corps tourne plus que la jambe ne peut : il pivote sur la pointe, le talon levé.
        let tip = if turn == foot.now.turn { 0.0 } else { 0.16 };
        foot.now.tip += (tip - foot.now.tip) * 0.4;
        if tip == 0.0 && foot.now.tip < 1e-3 {
            foot.now.tip = 0.0;
        }
        // Ce qui touche le sol : le talon, la pointe, ou les deux.
        let gap = (sole[0].y - sole[1].y) / (0.006 * self.tall);
        let toe = (0.5 + 0.5 * gap + 10.0 * foot.now.tip).clamp(0.0, 1.0);
        let bare = Left {
            off: Vec2::ZERO,
            ..foot.now
        };
        let free = self.placed(&bare, sole);
        let point = |s: &Sole| s[0].xz() * (1.0 - toe) + s[1].xz() * toe;
        let most = 0.3 * self.tall;
        let off = point(&foot.last) + t.carried.xz() - point(&free);
        foot.now.off = off.clamp_length_max(most);
        let at = self.placed(&foot.now, sole);
        let found = self.ground(&at);
        let flat = || Some((found.nearest(foot.now.ground)?, 0.0));
        if let Some((ground, pitch)) = found.slope(length(&at)).or_else(flat) {
            foot.now.ground = mix(foot.now.ground, ground, 0.5);
            foot.now.pitch = mix(foot.now.pitch, pitch, 0.5);
            if (foot.now.ground - ground).abs() < 1e-4 {
                foot.now.ground = ground;
            }
            if (foot.now.pitch - pitch).abs() < 1e-3 {
                foot.now.pitch = pitch;
            }
        }
    }

    fn ground(&self, at: &Sole) -> Ground {
        let up = (0.3 * self.tall).max(0.25);
        under(self.t.floor, at, self.t.at.y + up, up + 0.45 * self.tall)
    }

    /// Où ce pied va se poser, d'après la foulée et le chemin que le corps fera d'ici là, et dans combien de pas.
    fn landing(&self, k: usize, holds: f32, back: bool, part: f32) -> (Sole, f32) {
        let at = if back { holds } else { 0.0 };
        let pose = self.t.pose.at_phase((at + 0.5 * k as f32).fract());
        let moved = stand(self.human, &pose, self.act, self.unit, self.lean);
        let left = (1.0 - part) * (1.0 - holds) / self.t.pose.pace().max(1e-3);
        let ahead = self.t.went.with_y(0.0) * left;
        (self.sole(&moved, k, 0.0).map(|p| p + ahead), left)
    }

    /// Un pied qui avance : il rejoint la démarche, et passe au-dessus de ce qu'il rencontre. `land` : là où
    /// la foulée le poserait ; `left` : dans combien de pas ; `part` : la part déjà faite de son chemin.
    #[expect(clippy::too_many_arguments)]
    fn swing(
        &self,
        foot: &mut Foot,
        from: &Left,
        part: f32,
        land: Sole,
        left: f32,
        sole: &Sole,
        other: f32,
        walking: bool,
    ) {
        let (t, tall) = (self.t, self.tall);
        let front = t.went.xz().normalize_or(self.front());
        let along = |at: Sole, by: f32| at.map(|p| p + Vec3::new(front.x, 0.0, front.y) * by);
        // Où il se posera. À mi-chemin, son choix est fait : il s'y tient, même si le corps ralentit.
        let middle = |at: Sole| ((at[0] + at[1]) * 0.5).xz();
        let kept = (foot.goal).filter(|g| {
            part > 0.45 && (g.at - middle(land)).length() < 0.2 * tall && foot.now.turn.abs() < 0.3
        });
        let goal = kept.unwrap_or_else(|| self.choose(foot.aim, land, front, other, walking));
        foot.aim = (goal.at - middle(land)).dot(front);
        foot.goal = Some(goal);
        let (ground, pitch) = (goal.ground, goal.pitch);
        foot.next = Some((ground, part));
        // Il change d'avis sans à-coup.
        let shift = goal.at - middle(land) - foot.nudge;
        foot.nudge += shift.clamp_length_max((0.012 * tall).max(shift.length() / left.max(1.0)));
        let k = smooth(part);
        let was = foot.now.ground;
        foot.now.off = from.off * (1.0 - k) + foot.nudge * k;
        foot.now.turn = from.turn * (1.0 - k);
        foot.now.tip *= 0.7;
        foot.now.pitch = mix(from.pitch, pitch, k);
        // Il monte tôt, et redescend tard.
        let k = if ground > from.ground {
            smooth(part * 1.6)
        } else {
            smooth((part - 0.4) / 0.6)
        };
        let mut high = mix(from.ground, ground, k);
        // Ce qu'il doit passer d'ici là où il se pose : il se lève à temps.
        let quick = 0.024 * tall;
        let margin = 0.011 * tall * (1.0 - foot.load) * smooth((1.0 - part) * 3.0);
        foot.now.ground = high;
        let at = self.placed(&foot.now, sole);
        let [heel, _, toe] = self.ground(&at).0;
        for (floor, p) in [(heel, at[0]), (toe, at[1])] {
            high = high.max(floor.map_or(high, |y| high + y + margin - p.y));
        }
        let end = land.map(|p| p + Vec3::new(foot.nudge.x, 0.0, foot.nudge.y));
        let low = sole[0].y.min(sole[1].y);
        for n in 1..4 {
            let k = n as f32 / 4.0;
            let spot = [at[0].lerp(end[0], k), at[1].lerp(end[1], k)];
            if let Some(here) = self.ground(&spot).top() {
                high = high.max(here + margin - low - 0.5 * quick * k * left);
            }
        }
        foot.now.ground = was;
        // Pas plus vite qu'une jambe, sauf pour arriver à temps.
        let most = quick.max((high - foot.now.ground).abs() / left.max(1.0));
        foot.now.ground += (high - foot.now.ground).clamp(-most, most);
        // Trop bas pour passer : il attend devant la marche que sa jambe soit assez haute.
        let at = self.placed(&foot.now, sole);
        let clear = |hold: &f32| {
            let at = along(at, -hold);
            let toe = at[1] + Vec3::new(front.x, 0.0, front.y) * 0.01;
            let [heel, _, toes] = self.ground(&[at[0], toe]).0;
            let passes = |floor: Option<f32>, p: Vec3| floor.is_none_or(|y| y < p.y + 0.012 * tall);
            passes(heel, at[0]) && passes(toes, toe)
        };
        let hold = (0..16).map(|n| n as f32 * 0.02 * tall).find(clear);
        foot.hold = hold.unwrap_or(0.0).max(foot.hold - 0.025 * tall);
        foot.now.off -= front * foot.hold;
    }

    /// Où poser ce pied : tout entier sur la même marche, ni trop haut ni trop bas, au plus près de la foulée.
    /// `aim` : de combien il pensait s'en écarter.
    fn choose(&self, aim: f32, land: Sole, front: Vec2, other: f32, walking: bool) -> Goal {
        let tall = self.tall;
        let at = ((land[0] + land[1]) * 0.5).xz();
        let mut best = Goal {
            at,
            ground: self.t.at.y,
            pitch: 0.0,
        };
        let mut least = f32::MAX;
        for n in 0..=if walking { 24 } else { 0 } {
            let by = 0.015 * tall * ((n + 1) / 2) as f32 * if n % 2 == 1 { -1.0 } else { 1.0 };
            // D'abord là où il pensait déjà aller.
            let by = if n == 0 { aim } else { by };
            let way = Vec3::new(front.x, 0.0, front.y);
            let spot = [land[0] + way * (by - 0.01), land[1] + way * (by + 0.01)];
            let found = self.ground(&spot);
            let [heel, Some(middle), toe] = found.0 else {
                continue;
            };
            let (ground, pitch, bad) = match found.slope(length(&spot)) {
                Some((ground, pitch)) => (ground, pitch, 0.0),
                // Le talon ou la pointe peut dépasser du bord, mais pas entrer dans la marche suivante.
                None => {
                    let ends = [heel, toe].map(|e| match e {
                        Some(e) if e > middle + 0.01 => 1.0,
                        Some(e) if e > middle - 0.01 => 0.0,
                        _ => 0.05,
                    });
                    (middle, 0.0, ends[0] + ends[1])
                }
            };
            let high = (ground - other - REACH_UP * tall).max(0.0)
                + (other - ground - REACH_DOWN * tall).max(0.0);
            let cost = high * 20.0 + bad + 0.5 * (by - aim).abs() + 0.5 * by.abs();
            if cost < least {
                least = cost;
                best = Goal {
                    at: at + front * by,
                    ground,
                    pitch,
                };
            }
            if n == 0 && bad == 0.0 && high == 0.0 {
                break;
            }
        }
        best
    }

    /// Le talon et la pointe d'un pied, une fois à sa place dans la scène.
    fn placed(&self, now: &Left, sole: &Sole) -> Sole {
        let place = self.moves(now, sole, 0.0);
        sole.map(|p| place.transform_point3(p))
    }

    /// Ce qui mène un pied de là où la démarche le met à sa place dans la scène.
    fn moves(&self, now: &Left, sole: &Sole, lift: f32) -> Affine3A {
        let middle = ((sole[0] + sole[1]) * 0.5).with_y(0.0);
        let to = Vec3::new(
            middle.x + now.off.x,
            now.ground + lift,
            middle.z + now.off.y,
        );
        // La pente se prend dans le sens du pied.
        let yaw = self.t.yaw + now.turn;
        let turn = Quat::from_euler(EulerRot::YXZ, yaw, -now.pitch, 0.0)
            * Quat::from_rotation_y(now.turn - yaw);
        Affine3A::from_translation(to)
            * Affine3A::from_quat(turn)
            * about(
                sole[1].with_y(0.0) - middle,
                Quat::from_axis_angle(Quat::from_rotation_y(self.t.yaw) * Vec3::X, now.tip),
            )
            * Affine3A::from_translation(-middle)
    }

    /// Garde la place d'un pied dans la scène ([`Footing::carry`] la ramènera dans le modèle).
    fn put(
        &self,
        foot: &mut Foot,
        moved: &[Affine3A],
        sole: &Sole,
        k: usize,
        floor: f32,
        lift: f32,
    ) {
        let moves = self.moves(&foot.now, sole, lift);
        foot.last = sole.map(|p| moves.transform_point3(p));
        let flat = Affine3A::from_translation(self.t.at.with_y(-floor)) * self.frame.matrix();
        foot.place = moves * flat * moved[part(FOOT, k == 0)];
    }
}

#[cfg(test)]
#[path = "footing_tests.rs"]
mod tests;
