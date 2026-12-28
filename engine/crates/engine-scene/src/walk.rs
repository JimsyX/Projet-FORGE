//! La vie d'un personnage à squelette (14q) : il marche et court en pliant les genoux, les coudes et le
//! dos, saute, retombe, fait des gestes, ou joue les mouvements rangés dans son fichier.
//!
//! > En clair : la [`Pose`] dit où il en est (de sa foulée, de son saut, de son geste) ; ici, on en tire
//! > l'angle de chaque articulation. Pour la marche de Forge, ce sont des courbes mesurées sur de vrais
//! > marcheurs ; le bassin se place tout seul pour qu'un pied touche toujours le sol.
//!
//! Rien de cela ne change la partie : c'est seulement ce qu'on voit.

#[cfg(test)]
#[path = "walk_tests.rs"]
pub(crate) mod tests;

use std::f32::consts::{PI, TAU};
use std::sync::Arc;

use engine_core::human::{
    ARM, CHEST, CLAVICLE, FOOT, FOREARM, HEAD, HIPS, Human, NECK, PARTS, SHIN, SPINE, THIGH, TWIST,
    part,
};
use engine_core::rig::{BoneRows, Clip, Place, Rig, Role, about, rows};
use glam::{Affine3A, Mat4, Quat, Vec3};

use crate::editor::{AssetRig, Life};
use crate::footing::Footing;
use crate::pose::{Act, Gesture, Pose};
use crate::visage::Air;

/// Un personnage à cet instant : ce qui place son corps entier (en mètres, le milieu de ses pieds à
/// zéro), et ses os.
pub(crate) struct Alive {
    pub body: Mat4,
    pub bones: Arc<[BoneRows]>,
}

/// Une courbe qui revient à chaque foulée : sa valeur moyenne, puis des ondes de plus en plus serrées.
fn curve(f: f32, waves: &[f32]) -> f32 {
    let Some((mean, waves)) = waves.split_first() else {
        return 0.0;
    };
    let pairs = waves.as_chunks::<2>().0;
    pairs.iter().enumerate().fold(*mean, |sum, (n, wave)| {
        let (s, c) = ((n + 1) as f32 * TAU * f).sin_cos();
        sum + wave[0] * c + wave[1] * s
    })
}

/// Une jambe pendant une foulée : la cuisse, le genou et la cheville. Calculées pour que le talon, puis
/// toute la semelle, puis la pointe du pied touchent le sol sans glisser.
struct Stride {
    thigh: [f32; 7],
    knee: &'static [f32],
    toes: &'static [f32],
}

impl Stride {
    /// Pour une foulée de 0,48 fois sa taille ; le pied touche le sol de 0 à 0,64.
    const SLOW: Self = Self {
        thigh: [5.6, 15.4, -6.9, -3.4, -3.1, -1.0, 0.6],
        knee: &[18.4, 0.3, -20.6, -12.4, 3.4, 0.7, 5.0, 1.8, -0.1, 0.4, -0.4],
        toes: &[4.5, -6.6, 0.5, 0.2, -1.5, -2.1, 0.0, 0.1, 2.2, 1.6, 0.4],
    };
    /// Pour une foulée de 0,82 fois sa taille ; le pied touche le sol de 0 à 0,62.
    const WALK: Self = Self {
        thigh: [5.8, 23.4, -6.4, -4.3, -2.2, -1.5, 1.8],
        knee: &[
            20.0, -2.2, -19.3, -13.3, 8.7, 0.7, 6.6, 1.6, -0.7, 0.2, -0.5,
        ],
        toes: &[3.2, -3.4, 5.7, 1.9, -7.0, -3.1, 1.8, 2.9, 1.4, 1.9, -1.7],
    };
    /// Pour une foulée de 1,35 fois sa taille ; le pied touche le sol de 0 à 0,36.
    const RUN: Self = Self {
        thigh: [14.6, 24.6, -18.7, -3.0, 3.0, -0.8, 1.2],
        knee: &[46.5, -12.8, -25.7, -10.9, 19.3, 0.7, 4.9, 1.8, -0.6],
        toes: &[1.5, 8.7, 5.3, -8.0, 8.2, -3.1, -6.0, 1.3, -0.1],
    };

    /// La marche, pour une foulée `k` fois plus longue que [`Stride::WALK`].
    fn walk(f: f32, k: f32) -> Leg {
        let (slow, usual) = (Self::SLOW.leg(f), Self::WALK.leg(f));
        let short = 0.48 / 0.82;
        let t = ((k - short) / (1.0 - short)).max(0.0);
        let small = (k / short).min(1.0);
        std::array::from_fn(|i| small * (slow[i] + (usual[i] - slow[i]) * t))
    }

    fn leg(&self, f: f32) -> Leg {
        [
            curve(f, &self.thigh),
            0.0,
            curve(f, self.knee),
            curve(f, self.toes),
        ]
    }
}

/// Une jambe, en degrés : cuisse vers l'avant, cuisse vers le côté, genou plié, pointe du pied levée.
type Leg = [f32; 4];
/// Un bras, en degrés : vers l'avant, sur le côté, coude plié, main tournée, épaule levée, avant-bras vers
/// le côté.
type Arm = [f32; 6];

/// Une posture : ce qu'on ajoute à un personnage debout, en degrés. Le côté gauche d'abord.
#[derive(Debug, Clone, Copy, Default)]
struct Posture {
    legs: [Leg; 2],
    arms: [Arm; 2],
    /// Bassin, dos, poitrine, cou, tête : penchés vers l'avant, tournés vers sa gauche, penchés vers sa
    /// droite.
    trunk: [[f32; 3]; 5],
    /// Le bassin vers sa gauche, et sa hauteur au moins (en tailles de personnage).
    aside: f32,
    lift: f32,
}

impl Posture {
    fn add(&mut self, other: &Self, k: f32) {
        let pairs = (self.legs.as_flattened_mut().iter_mut())
            .chain(self.arms.as_flattened_mut())
            .chain(self.trunk.as_flattened_mut())
            .chain([&mut self.aside, &mut self.lift])
            .zip(
                (other.legs.as_flattened().iter())
                    .chain(other.arms.as_flattened())
                    .chain(other.trunk.as_flattened())
                    .chain([&other.aside, &other.lift]),
            );
        for (a, b) in pairs {
            *a += b * k;
        }
    }

    /// La marche, à cet instant de la foulée : à 0, le talon gauche touche le sol. `k` : la longueur de la
    /// foulée (1 : une allure ordinaire ; 0 : debout).
    fn walk(f: f32, k: f32) -> Self {
        let sides = [f, (f + 0.5).fract()];
        let (s, c) = (TAU * f).sin_cos();
        let rest = Self {
            legs: [[0.0; 4]; 2],
            // Le bras part à l'inverse de la jambe du même côté ; devant, le coude se plie.
            arms: sides.map(|f| {
                let c = (TAU * f).cos();
                [-20.0 * c, 0.0, 11.0 - 9.0 * c, 0.0, 0.0, 0.0]
            }),
            trunk: [
                [0.0, -4.0 * c, 2.2 * s],
                [2.0, 4.0 * c, -1.6 * s],
                [0.5, 4.5 * c, -1.4 * s],
                [-1.5, -3.0 * c, 0.6 * s],
                [0.0, -1.5 * c, 0.2 * s],
            ],
            aside: 0.01 * s,
            lift: 0.0,
        };
        let mut out = Self {
            legs: sides.map(|f| Stride::walk(f, k)),
            ..Default::default()
        };
        out.add(&rest, k);
        out
    }

    /// La course : le pied gauche se pose à 0 ; entre deux appuis, il est en l'air.
    fn run(f: f32) -> Self {
        let sides = [f, (f + 0.5).fract()];
        let (s, c) = (TAU * (f - 0.05)).sin_cos();
        Self {
            legs: sides.map(|f| Stride::RUN.leg(f)),
            arms: sides.map(|f| {
                let c = (TAU * (f - 0.05)).cos();
                [4.0 - 32.0 * c, 4.0, 84.0 - 10.0 * c, 0.0, 0.0, 0.0]
            }),
            trunk: [
                [4.0, -7.0 * c, 2.0 * s],
                [3.0, 7.0 * c, -1.5 * s],
                [3.0, 8.0 * c, -s],
                [-4.0, -5.0 * c, 0.3 * s],
                [-3.0, -3.0 * c, 0.2 * s],
            ],
            aside: 0.005 * s,
            // La hauteur du bassin entre deux appuis, par rapport à debout.
            lift: curve(
                (2.0 * f).fract(),
                &[-0.0204, -0.0092, -0.017, -0.0085, 0.0036],
            ),
        }
    }

    /// Il s'élance : un genou monte, l'autre jambe pousse.
    const UP: Self = Self {
        legs: [[58.0, 0.0, 78.0, -15.0], [-8.0, 0.0, 28.0, -30.0]],
        arms: [
            [-30.0, 14.0, 40.0, 0.0, 0.0, 0.0],
            [62.0, 14.0, 60.0, 0.0, 4.0, 0.0],
        ],
        trunk: [
            [6.0, 0.0, 0.0],
            [3.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [-4.0, 0.0, 0.0],
            [-6.0, 0.0, 0.0],
        ],
        aside: 0.0,
        lift: 0.0,
    };

    /// Il retombe : les bras s'écartent, les jambes se préparent.
    const DOWN: Self = Self {
        legs: [[34.0, 3.0, 42.0, 4.0], [10.0, 3.0, 30.0, -10.0]],
        arms: [[10.0, 48.0, 30.0, 0.0, 6.0, 0.0]; 2],
        trunk: [
            [8.0, 0.0, 0.0],
            [4.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [4.0, 0.0, 0.0],
            [4.0, 0.0, 0.0],
        ],
        aside: 0.0,
        lift: 0.0,
    };

    /// La poitrine pleine (14q-2) : les épaules montent un peu, la tête reste droite.
    const BREATH: Self = Self {
        legs: [[0.0; 4]; 2],
        arms: [[0.0, 0.5, 0.0, 0.0, 0.6, 0.0]; 2],
        trunk: [
            [0.0, 0.0, 0.0],
            [-0.5, 0.0, 0.0],
            [-0.5, 0.0, 0.0],
            [0.6, 0.0, 0.0],
            [0.4, 0.0, 0.0],
        ],
        aside: 0.0,
        lift: 0.0,
    };

    /// Accroupi, en touchant le sol.
    const CROUCH: Self = Self {
        legs: [[52.0, 4.0, 88.0, 32.0], [46.0, 4.0, 88.0, 36.0]],
        arms: [[-12.0, 20.0, 45.0, 0.0, 0.0, 0.0]; 2],
        trunk: [
            [16.0, 0.0, 0.0],
            [10.0, 0.0, 0.0],
            [6.0, 0.0, 0.0],
            [-10.0, 0.0, 0.0],
            [-10.0, 0.0, 0.0],
        ],
        aside: 0.0,
        lift: 0.0,
    };

    /// Ajoute un geste.
    fn gesture(&mut self, act: &Act) {
        let k = act.hold;
        match act.gesture {
            Some(Gesture::Wave) => {
                let mut to = Self::default();
                let swing = 20.0 * (act.t * 11.0).sin();
                to.arms[1] = [8.0, 72.0, 0.0, 90.0, 10.0, 72.0 + swing];
                to.trunk[SPINE][2] = -2.0;
                to.trunk[HEAD] = [0.0, -6.0, 5.0];
                self.add(&to, k);
            }
            Some(Gesture::Cheer) => {
                let to = Self {
                    arms: [[14.0, 128.0, 8.0, 40.0, 16.0, 22.0]; 2],
                    trunk: [-2.0, -3.0, -4.0, -6.0, -8.0].map(|x| [x, 0.0, 0.0]),
                    ..Default::default()
                };
                self.add(&to, k);
                self.add(&Self::CROUCH, 0.45 * k * (1.0 - hop(act.t)).powi(2));
            }
            Some(Gesture::Strike) => {
                // Il se met en garde et arme son coup, puis le bras se tend d'un trait.
                let back = (-act.hit / 0.6).max(0.0);
                let hit = act.hit.max(0.0);
                let mut guard = Self::default();
                guard.arms[0] = [42.0, 8.0, 95.0, 0.0, 0.0, 0.0];
                guard.legs = [[20.0, 2.0, 18.0, 0.0], [-14.0, 4.0, 12.0, 0.0]];
                self.add(&guard, (back + hit).min(1.0));
                let mut armed = Self::default();
                armed.arms[1] = [-30.0, 14.0, 118.0, 0.0, 0.0, 0.0];
                armed.trunk[SPINE][1] = -14.0;
                armed.trunk[CHEST][1] = -12.0;
                self.add(&armed, back);
                let mut blow = Self::default();
                blow.arms[1] = [84.0, 4.0, -8.0, 60.0, 4.0, 0.0];
                blow.trunk = [
                    [4.0, 8.0, 0.0],
                    [4.0, 12.0, 0.0],
                    [2.0, 12.0, 0.0],
                    [0.0, -14.0, 0.0],
                    [-4.0, -12.0, 0.0],
                ];
                self.add(&blow, hit);
            }
            Some(Gesture::Fall) => {
                // Les genoux lâchent, puis il est étendu, les bras ouverts.
                self.add(&Self::CROUCH, 2.0 * act.fall * (1.0 - act.fall));
                let to = Self {
                    legs: [[26.0, 6.0, 48.0, -14.0], [0.0, 8.0, 4.0, -22.0]],
                    arms: [
                        [-6.0, 62.0, 26.0, 60.0, 4.0, 0.0],
                        [-6.0, 44.0, 40.0, 60.0, 4.0, 0.0],
                    ],
                    trunk: [
                        [0.0; 3],
                        [2.0, 0.0, 2.0],
                        [2.0, 0.0, 0.0],
                        [6.0, 6.0, 0.0],
                        [4.0, 14.0, 0.0],
                    ],
                    ..Default::default()
                };
                self.add(&to, act.fall);
            }
            None => {}
        }
    }

    /// De combien tourne chaque partie du corps.
    fn turns(&self, human: &Human) -> [Quat; PARTS] {
        let x = |deg: f32| Quat::from_rotation_x(deg.to_radians());
        let y = |deg: f32| Quat::from_rotation_y(deg.to_radians());
        let z = |deg: f32| Quat::from_rotation_z(deg.to_radians());
        let mut out = [Quat::IDENTITY; PARTS];
        for (p, [lean, turn, tilt]) in [HIPS, SPINE, CHEST, NECK, HEAD].into_iter().zip(self.trunk)
        {
            out[p] = y(turn) * x(lean) * z(tilt);
        }
        // Les angles d'une jambe se comptent debout : le bassin ne l'emporte pas.
        let level = out[HIPS].inverse();
        for (i, left) in [true, false].into_iter().enumerate() {
            let side = if left { 1.0 } else { -1.0 };
            let [thigh, splay, knee, toes] = self.legs[i];
            out[part(THIGH, left)] = level * z(side * splay) * x(-thigh);
            out[part(SHIN, left)] = x(knee);
            out[part(FOOT, left)] = x(-toes);
            let [swing, raise, elbow, twist, shrug, open] = self.arms[i];
            out[part(CLAVICLE, left)] = z(side * shrug);
            out[part(ARM, left)] = z(side * raise) * x(-swing);
            let fold = z(side * open) * x(-elbow);
            let hand = y(side * twist);
            if human.found[part(TWIST, left)] {
                out[part(FOREARM, left)] = fold;
                out[part(TWIST, left)] = hand;
            } else {
                out[part(FOREARM, left)] = fold * hand;
            }
        }
        out
    }

    /// Où va chaque partie du corps d'un personnage de cette taille. `ground` : ses pieds touchent le
    /// sol (1), ou il est en l'air (0).
    fn moved(&self, human: &Human, tall: f32, ground: f32) -> [Affine3A; PARTS] {
        let mut moved = human.moved(&self.turns(human), Vec3::ZERO);
        let mut low = f32::INFINITY;
        let mut floor = f32::INFINITY;
        for (soles, left) in human.soles.iter().zip([true, false]) {
            for sole in soles {
                floor = floor.min(sole.y);
                low = low.min(moved[part(FOOT, left)].transform_point3(*sole).y);
            }
        }
        // Le pied le plus bas touche le sol ; en courant, le bassin reste plus haut entre deux appuis.
        let touch = floor - low;
        let rise = if self.lift == 0.0 {
            touch
        } else {
            touch.max(self.lift * tall)
        };
        let shift = Vec3::new(self.aside * tall, rise * ground, 0.0);
        for m in &mut moved {
            m.translation += glam::Vec3A::from(shift);
        }
        moved
    }
}

/// Sa hauteur pendant qu'il saute de joie, de 0 à 1.
fn hop(t: f32) -> f32 {
    (t * PI * 2.2).sin().abs()
}

/// De combien il se penche (14q-4), en degrés : vers l'avant, et vers sa droite.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct Leaning {
    pub ahead: f32,
    pub aside: f32,
}

/// La démarche de Forge : où est chaque articulation. `footing` : comment ses pieds tiennent au sol (14q-4).
fn forge(
    human: &Human,
    pose: &Pose,
    act: &Act,
    tall: f32,
    footing: Option<&Footing>,
) -> Vec<Affine3A> {
    let lean = footing.map_or(Leaning::default(), Footing::lean);
    let mut moved = stand(human, pose, act, tall, lean);
    if let Some(footing) = footing {
        footing.bend(human, &mut moved);
    }
    (human.standing.iter().zip(&human.follows))
        .map(|(at, &p)| moved[usize::from(p)] * *at)
        .collect()
}

/// Où va chaque partie de son corps, sur un sol plat.
pub(crate) fn stand(
    human: &Human,
    pose: &Pose,
    act: &Act,
    tall: f32,
    lean: Leaning,
) -> [Affine3A; PARTS] {
    let seen = pose.seen();
    let mut p = Posture::default();
    let f = seen.stride;
    if seen.walk > 0.0 {
        // En l'air, il ne marche plus.
        // Une foulée plus longue : des angles plus grands.
        let k = seen.walk * (1.0 - seen.air());
        p.add(&Posture::walk(f, k), 1.0 - seen.run);
        p.add(&Posture::run(f), k * seen.run);
    }
    p.add(
        &Posture::BREATH,
        pose.visage.air().breath * (1.0 - act.fall),
    );
    p.add(&Posture::UP, seen.up);
    p.add(&Posture::DOWN, seen.down);
    p.add(
        &Posture::CROUCH,
        0.75 * seen.land * (seen.land * PI).sin().max(0.0),
    );
    p.gesture(act);
    // Tout le corps se penche, un peu à chaque étage ; la tête reste droite.
    for (part, k) in [(HIPS, 0.4), (SPINE, 0.35), (CHEST, 0.25), (HEAD, -0.6)] {
        p.trunk[part][0] += k * lean.ahead;
        p.trunk[part][2] += k * lean.aside;
    }
    let ground = (1.0 - seen.air()) * (1.0 - act.fall);
    p.moved(human, tall, ground)
}

/// Est-ce la démarche de Forge qui bouge ses jambes ?
pub(crate) fn walks_by_forge(rig: &Rig, life: &Life) -> bool {
    rig.human.is_some()
        && match life {
            Life::Forge => true,
            Life::Auto => rig.gait().is_none(),
            Life::Clip(name) => rig.clip(name).is_none(),
        }
}

/// Un mouvement du fichier, à cet instant : la place de chaque articulation.
fn still_of(rig: &Rig, clip: &Clip, seconds: f32) -> Vec<Place> {
    let mut places = rig.rest();
    clip.pose(seconds, &mut places);
    places
}

/// Va de `places` vers `to`, d'une part `k`.
fn mix(places: &mut [Place], to: &[Place], k: f32) {
    if k > 0.0 {
        for (a, b) in places.iter_mut().zip(to) {
            *a = a.mix(b, k.min(1.0));
        }
    }
}

/// Ce que les mouvements du fichier montrent : à l'arrêt, en marche, en course, en l'air.
/// `tall` : la hauteur du modèle ; `unit` : combien de mètres fait son unité.
fn by_file(rig: &Rig, pose: &Pose, tall: f32, unit: f32) -> Vec<Place> {
    let seen = pose.seen();
    let mut places = match rig.clip_for(Role::Idle) {
        // À l'arrêt, il ne bouge pas (l'image n'est pas redessinée pour rien), sauf s'il vit (14q-2).
        Some(idle) => {
            let seconds = f64::from(idle.seconds.max(1e-3));
            let t = f64::from(pose.visage.clock) / 30.0;
            still_of(rig, idle, t.rem_euclid(seconds) as f32)
        }
        None => rig.locals(&unturned(rig, rig.standing())),
    };
    // Le mouvement avance avec le chemin parcouru, à l'allure où ses pieds ne glissent pas.
    let gait = |clip: &Clip| {
        let seconds = f64::from(clip.seconds.max(1e-3));
        let pace = if clip.pace > 0.0 {
            f64::from(clip.pace)
        } else {
            f64::from(tall) * 0.8
        };
        let t = seen.rolled / f64::from(unit) / pace;
        still_of(rig, clip, t.rem_euclid(seconds) as f32)
    };
    let (walk, run) = (rig.clip_for(Role::Walk), rig.clip_for(Role::Run));
    if seen.walk > 0.0
        && let Some(first) = walk.or(run)
    {
        let mut to = gait(first);
        if let (Some(_), Some(run)) = (walk, run)
            && seen.run > 0.0
        {
            mix(&mut to, &gait(run), seen.run);
        }
        mix(&mut places, &to, (1.6 * seen.walk).min(1.0));
    }
    if let Some(air) = rig.clip_for(Role::Air)
        && seen.air() > 0.0
    {
        let words = engine_core::rig::words(&air.name);
        let t = f32::from(seen.aloft) / 60.0;
        let t = if words
            .iter()
            .any(|w| matches!(w.as_str(), "loop" | "idle" | "air"))
        {
            t.rem_euclid(air.seconds.max(1e-3))
        } else {
            t.min(0.6 * air.seconds)
        };
        mix(&mut places, &still_of(rig, air, t), seen.air());
    }
    places
}

/// Les articulations, tournées comme dans le fichier : Forge le tourne ensuite face à nous.
fn unturned(rig: &Rig, mut worlds: Vec<Affine3A>) -> Vec<Affine3A> {
    if let Some(human) = &rig.human
        && human.turn != Quat::IDENTITY
    {
        let back = Affine3A::from_quat(human.turn.inverse());
        worlds.iter_mut().for_each(|w| *w = back * *w);
    }
    worlds
}

/// Tourne la tête, puis les yeux (14q-2), une fois tout le reste en place. `head` : la tête suit ; sinon, les
/// yeux seulement.
fn look(rig: &Rig, human: &Human, air: &Air, head: bool, worlds: &mut [Affine3A]) {
    let turned = |[lean, turn, tilt]: [f32; 3], k: f32| {
        Quat::from_rotation_y((turn * k).to_radians())
            * Quat::from_rotation_x((lean * k).to_radians())
            * Quat::from_rotation_z((tilt * k).to_radians())
    };
    let mut whole = Quat::IDENTITY;
    if head {
        let neck = if human.found[NECK] { 0.35 } else { 0.0 };
        for (p, k) in [(NECK, neck), (HEAD, 1.0 - neck)] {
            let first = (human.follows.iter()).position(|f| usize::from(*f) == p);
            let Some(at) = first.filter(|_| k > 0.0) else {
                continue;
            };
            let turn = turned(air.head, k);
            let around = about(worlds[at].translation.into(), turn);
            for (world, part) in worlds.iter_mut().zip(&human.follows) {
                if (p..=HEAD).contains(&usize::from(*part)) {
                    *world = around * *world;
                }
            }
            whole = turn * whole;
        }
    }
    let [down, aside] = air.eyes;
    let turn = whole * turned([down, aside, 0.0], 1.0) * whole.inverse();
    for eye in &rig.eyes {
        if let Some(world) = worlds.get_mut(usize::from(*eye)) {
            *world = about(world.translation.into(), turn) * *world;
        }
    }
}

/// Le personnage à cet instant. `size` : ses dimensions dans la scène, en mètres.
pub(crate) fn alive(
    asset: &AssetRig,
    life: &Life,
    pose: &Pose,
    size: Vec3,
    footing: Option<&Footing>,
) -> Alive {
    let rig = asset.rig;
    let act = Act::of(pose);
    let tall = (asset.max.y - asset.min.y).max(1e-6);
    // Des mètres de la scène à l'unité du modèle.
    let unit = size.y.max(1e-6) / tall;
    let human = rig.human.as_ref();
    let named = match life {
        Life::Clip(name) => rig.clip(name),
        _ => None,
    };
    let walks = rig.gait();
    let file = *life == Life::Auto && (walks.is_some() || human.is_none());
    let role = act.gesture.map(|g| match g {
        Gesture::Wave => Role::Wave,
        Gesture::Cheer => Role::Cheer,
        Gesture::Strike => Role::Strike,
        Gesture::Fall => Role::Fall,
    });
    let clip = (role.filter(|_| *life != Life::Forge)).and_then(|r| rig.clip_for(r));

    // Le corps entier : son geste, quand ni Forge ni le fichier ne savent bouger ses membres.
    let mut body = Mat4::IDENTITY;
    if clip.is_none() {
        body = whole(&act, human.is_some(), size);
    }

    let air = pose.visage.air();
    let still = pose.is_still() && pose.visage.rests() && footing.is_none();
    if still && !file && named.is_none() {
        return Alive {
            body,
            bones: asset.standing.clone(),
        };
    }
    let by_forge = |act: &Act| match human {
        Some(human) => forge(human, pose, act, tall, footing),
        None => rig.standing(),
    };
    let none = Act::default();
    let mine = if clip.is_some() { &none } else { &act };
    let mut worlds = if !file && named.is_none() && clip.is_none() {
        by_forge(mine)
    } else {
        let mut places = if let Some(clip) = named {
            let t = f64::from(pose.seen().clock) / 60.0;
            still_of(
                rig,
                clip,
                t.rem_euclid(f64::from(clip.seconds.max(1e-3))) as f32,
            )
        } else if file {
            by_file(rig, pose, tall, unit)
        } else {
            rig.locals(&unturned(rig, by_forge(mine)))
        };
        if let Some(clip) = clip {
            let (t, k) = act.played(clip.seconds);
            mix(&mut places, &still_of(rig, clip, t), k);
        } else if human.is_some() && act.gesture.is_some() {
            let to = rig.locals(&unturned(rig, by_forge(&act)));
            mix(&mut places, &to, act.hold.max(act.fall));
        }
        let mut worlds = rig.worlds(&places);
        if let Some(human) = human
            && human.turn != Quat::IDENTITY
        {
            let turn = Affine3A::from_quat(human.turn);
            worlds.iter_mut().for_each(|w| *w = turn * *w);
        }
        worlds
    };
    if let Some(human) = human
        && !pose.visage.rests()
    {
        // Un mouvement choisi dans le fichier garde sa tête.
        look(rig, human, &air, named.is_none(), &mut worlds);
    }
    let bones = (rig.bones.iter())
        .map(|b| rows(&(worlds[usize::from(b.joint)] * b.bind)))
        .collect();
    Alive { body, bones }
}

/// Ce qu'un geste fait au corps entier, en mètres. `limbs` : ses membres font déjà leur part.
fn whole(act: &Act, limbs: bool, size: Vec3) -> Mat4 {
    let h = size.y;
    let (mut pitch, mut roll, mut rise, mut ahead) = (0.0, 0.0, 0.0, 0.0);
    match act.gesture {
        Some(Gesture::Cheer) => rise = (0.09 * h).min(0.4) * hop(act.t) * act.hold,
        Some(Gesture::Wave) if !limbs => roll = 0.16 * (act.t * 9.0).sin() * act.hold,
        Some(Gesture::Strike) if !limbs => {
            ahead = (0.2 * h).min(0.6) * act.hit;
            pitch = 0.25 * act.hit;
        }
        Some(Gesture::Fall) => {
            pitch = -1.5 * act.fall;
            rise = (0.3 * size.z).min(0.1 * h) * act.fall;
        }
        _ => {}
    }
    Mat4::from_rotation_translation(
        Quat::from_rotation_x(pitch) * Quat::from_rotation_z(roll),
        Vec3::new(0.0, rise, ahead),
    )
}
