//! Le mode jeu (14i) : la scène de l'éditeur prend vie d'après ses règles.
//!
//! > En clair : au départ, chaque objet de la scène devient un **corps** qui peut bouger,
//! > tourner, changer de couleur, disparaître. À chaque pas fixe (60 par seconde, partout), le
//! > moteur lit la manette, fait avancer ce qui avance, regarde ce qui se touche, déclenche les
//! > règles concernées dans leur ordre et fait leurs actions. Tout se compte en **entiers** :
//! > 1/60 de millimètre et 1/60 de degré, si bien qu'un objet à 1 m/s avance d'exactement
//! > 1000/60 mm par pas. Mêmes règles, mêmes gestes : même partie, sur chaque appareil.
//!
//! Ordre d'un pas :
//! 1. le héros suit la manette, les objets lancés avancent et tournent ;
//! 2. on regarde quels objets **se mettent** à se toucher ;
//! 3. on relève les règles déclenchées : départ (au pas 0), minuteries, bouton, objets touchés du
//!    doigt, contacts, compteurs ; toutes sont relevées avant la moindre action ;
//! 4. leurs actions sont faites dans l'ordre des règles (au plus [`MAX_EFFECTS_PER_STEP`]) ;
//! 5. les conditions des compteurs sont relues : une condition qui devient vraie déclenche sa
//!    règle au pas suivant.
//!
//! Avec la physique (14j, [`physics`]), les étapes 1 et 2 changent : le héros marche, tombe et
//! saute contre les obstacles, les plateformes avancent, puis Rapier fait un pas (les objets
//! mobiles tombent, rebondissent, se poussent) ; les contacts sont ceux que Rapier a trouvés.
//! Les étapes 3 à 5 restent les mêmes.
//!
//! Un objet peut aussi se conduire tout seul (14p, [`steer`]) : poursuivre, fuir, faire des
//! allers-retours. Avec la physique, celui qui poursuit ou fuit marche comme le héros.
//!
//! Des copies d'un objet peuvent apparaître en cours de partie, au hasard ([`appear`], 14p-2). Une
//! règle peut attendre un temps au hasard, et ne s'appliquer que « seulement si… » : les conditions
//! sont lues à l'étape 3, avec les compteurs d'avant les actions de ce pas.
//!
//! Un jeu peut se regarder **de côté** (14p-3) : le héros garde alors sa profondeur, une plateforme
//! qui avance le porte, et le saut pardonne une petite erreur ([`JUMP_GRACE`]). Rien de tout cela ne
//! change une partie vue de biais.
//!
//! Les personnages peuvent bouger (14p-4, [`crate::Pose`]) : à la fin de l'étape 2, chacun avance dans sa
//! foulée d'après le chemin qu'il a parcouru lui-même. La partie n'en dépend pas, son empreinte non plus.

mod appear;
#[cfg(test)]
mod appear_tests;
#[cfg(test)]
mod face_tests;
mod follow;
#[cfg(test)]
mod gait_tests;
#[cfg(test)]
mod human_tests;
#[cfg(test)]
mod lively_tests;
#[cfg(test)]
mod map_tests;
mod physics;
#[cfg(test)]
mod physics_tests;
mod rules;
mod shape;
#[cfg(test)]
mod side_tests;
mod steer;
#[cfg(test)]
mod steer_tests;
#[cfg(test)]
mod tests;
mod view;

pub use follow::Follow;
pub use rules::{
    Action, Compare, Condition, CountOp, Counter, EARTH_GRAVITY, Gait, Hero, MAX_ACTIONS,
    MAX_ALIVE, MAX_CONDITIONS, MAX_COPIES, MAX_COUNT, MAX_COUNTER_NAME_CHARS, MAX_COUNTERS,
    MAX_GRAVITY, MAX_HERO_SPEED, MAX_JUMP_MM, MAX_MOBILE, MAX_ODDS, MAX_PACE, MAX_RANGE_MM,
    MAX_RULES, MAX_SPIN, MAX_TEXT_CHARS, MAX_TIMER_MS, MAX_VELOCITY, MAX_WALKERS, MIN_HERO_SPEED,
    MIN_JUMP_MM, MIN_PACE, MIN_RANGE_MM, MIN_TIMER_MS, Physics, PlaySetup, Rule, RuleError,
    RuleProblem, Target, When, sound_key_ok,
};
pub use view::PlayView;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use engine_core::camera::Ray;
use engine_core::face::Mood;
use glam::{DVec2, DVec3, I64Vec3, IVec3, Mat4, Quat, Vec3};

use crate::editor::{BodyKind, Life, MAX_POSITION_MM, Object, ObjectId, SceneDoc, hit_placed};
use crate::speech::{Line, Voice};
use crate::visage::{Around, DEGREE, Esprit};
use crate::{Angle, Gesture, Motion, Pose};
use appear::{Luck, Spawn};
use physics::{Cast, World};
use shape::Footprint;
use steer::{Steer, Way, turned};

/// Subdivisions d'un millimètre et d'un degré : à `v` mm/s, un objet avance de `v` unités par pas.
pub const FINE: i64 = 60;
/// Pas par seconde : celui du moteur (`engine_core::step::FIXED_DT`).
const STEPS_PER_SECOND: u64 = 60;
/// Au plus tant d'effets par pas (un objet changé, un compteur, un texte…) : au-delà, le reste
/// du pas est laissé, et la partie le signale.
pub const MAX_EFFECTS_PER_STEP: usize = 20_000;
/// Au plus tant de déclenchements par pas.
pub const MAX_FIRINGS_PER_STEP: usize = 4_096;
/// Appuis et touchers gardés en attente du pas suivant.
const MAX_QUEUED: usize = 8;
/// Sons gardés en attente que la page les prenne (au-delà, les suivants sont oubliés : la page
/// les prend à chaque image, il n'y en a jamais autant).
pub const MAX_SOUND_CUES: usize = 32;
/// Vu de côté (14p-3), on peut encore sauter tant de pas après avoir quitté le bord, et un appui tant
/// de pas trop tôt compte à l'arrivée au sol : un dixième de seconde, ce que l'œil ne voit pas.
pub const JUMP_GRACE: u8 = 6;
const FULL_TURN: i64 = 360 * FINE;
const LIMIT: i64 = MAX_POSITION_MM as i64 * FINE;

/// Vers où regarde un corps tourné de cet angle, vu de dessus : (x, z).
pub(crate) fn forward(yaw: i64) -> (f64, f64) {
    physics::sin_cos(yaw_radians(yaw))
}

/// Un angle en 1/60 de degré, en radians.
pub(crate) fn yaw_radians(yaw: i64) -> f64 {
    (yaw as f64 / FINE as f64).to_radians()
}

/// Un objet de la scène pendant la partie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Body {
    /// L'objet tel qu'il est dans le document (sa forme, ses dimensions, son nom, son groupe).
    pub object: Object,
    /// En 1/60 de millimètre.
    pub position: I64Vec3,
    /// En 1/60 de degré, de 0 à 359°59'.
    pub yaw: i64,
    pub color: [u8; 3],
    pub visible: bool,
    /// En mm/s.
    pub velocity: IVec3,
    /// En degrés par seconde.
    pub spin: i32,
    /// Une orientation quelconque (14j : un objet mobile qui roule ou bascule), chaque composante
    /// du quaternion × 2³⁰ ; `None` : seulement l'angle `yaw`.
    pub tilt: Option<[i32; 4]>,
    group: Option<u16>,
    /// Se conduit tout seul (14p).
    steer: Option<Steer>,
    /// Avec la physique, pour ce qui marche : la vitesse vers le haut (µm/s), et s'il est posé.
    rise: i64,
    grounded: bool,
    /// Sa place et son angle de départ, où « revenir » le remet. Pour une copie (14p-2), là où elle
    /// est apparue ; après « reprendre d'ici » (14p-3), la place choisie.
    home: (I64Vec3, i64),
    /// Hors de la partie (14p-2) : un modèle, ou une copie dans la réserve.
    idle: bool,
    /// Où il en est de sa foulée et de ses gestes (14p-4) : seulement ce qu'on voit.
    pub pose: Pose,
    /// Où en est son visage (14q-2) : ses humeurs, sa phrase, ses clignements.
    esprit: Esprit,
    /// D'où il est parti à ce pas, déplacé par la plateforme qui le porte.
    from: I64Vec3,
    /// En marchant juste (14q-4) : son élan, par pas, et la pente du sol sous lui.
    pace: I64Vec3,
    climb: Climb,
}

/// La pente du sol sous un corps qui marche (14q-4), sur ses derniers pas : combien il est monté, et combien
/// il a avancé (en 1/60 de mm, 24 fois).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct Climb {
    up: i64,
    along: i64,
}

impl Climb {
    /// Retient un pas de plus.
    fn step(&mut self, moved: I64Vec3, grounded: bool) {
        let (x, z) = (moved.x as f64, moved.z as f64);
        let along = (x * x + z * z).sqrt().round() as i64;
        let up = if grounded { moved.y } else { 0 };
        self.up += up - self.up / 24;
        self.along += along - self.along / 24;
    }

    /// La pente : [`crate::pose::ONE`], il monte d'autant qu'il avance.
    fn grade(&self) -> i16 {
        let one = i64::from(crate::pose::ONE);
        // Moins d'un centimètre parcouru : on n'en sait rien.
        if self.along < 600 {
            return 0;
        }
        (self.up * one / self.along).clamp(-one, one) as i16
    }

    /// En douceur, on va moins vite dans une montée, et un peu moins dans une descente.
    fn slows(&self, way: I64Vec3) -> I64Vec3 {
        let g = i64::from(self.grade());
        let part = 1024 + if g > 0 { g * 7 / 10 } else { -g * 4 / 10 };
        way * 1024 / part
    }
}

impl Body {
    fn new(object: &Object, group: Option<u16>) -> Self {
        let position = object.position.as_i64vec3() * FINE;
        let yaw = i64::from(object.yaw) * FINE;
        Self {
            object: object.clone(),
            position,
            yaw,
            color: object.color,
            visible: true,
            velocity: IVec3::ZERO,
            spin: 0,
            tilt: None,
            group,
            steer: None,
            rise: 0,
            grounded: false,
            home: (position, yaw),
            idle: false,
            pose: Pose::feeling(object.mood),
            esprit: Esprit::new(object.mood),
            from: position,
            pace: I64Vec3::ZERO,
            climb: Climb::default(),
        }
    }

    /// Se tourne vers où il va, d'un cran (vu de côté : en passant de face). Renvoie `true` si son
    /// angle a changé.
    fn face(&mut self, way: I64Vec3, t: &Tables) -> bool {
        let yaw = turned(self.yaw, way, t.side, t.smooth());
        std::mem::replace(&mut self.yaw, yaw) != yaw
    }

    /// Tourne sur lui-même, d'un pas. Renvoie `true` si son angle a changé.
    fn whirl(&mut self) -> bool {
        self.yaw = (self.yaw + i64::from(self.spin)).rem_euclid(FULL_TURN);
        self.spin != 0
    }

    /// Prend son élan pour sauter de `height` mm, sous cette gravité (mm/s²).
    fn take_off(&mut self, gravity: i32, height: i32) {
        // La vitesse qui monte à cette hauteur : v² = 2 g h, plus g·dt/2 pour le calcul pas à pas
        // (sans quoi chaque saut serait trop court de v·dt/2, 4 cm pour 1 m).
        let g = f64::from(gravity);
        let up = (2.0 * g * f64::from(height)).sqrt() + g / (2.0 * STEPS_PER_SECOND as f64);
        self.rise = (up * 1000.0).round() as i64;
        self.grounded = false;
    }

    /// Le chemin qu'il a fait de lui-même à ce pas, sans la plateforme qui le porte.
    pub(crate) fn went(&self) -> I64Vec3 {
        self.position - self.from
    }

    /// Position (le milieu du dessous) en mètres.
    pub fn position_m(&self) -> Vec3 {
        (self.position.as_dvec3() / (FINE as f64 * 1000.0)).as_vec3()
    }

    /// Le milieu de l'objet, en mètres (ce que la caméra suit).
    pub fn center_m(&self) -> Vec3 {
        self.position_m() + Vec3::new(0.0, self.object.size_m().y * 0.5, 0.0)
    }

    /// Le dessus de sa tête, en mètres : là où vient ce qu'il dit (14q-2).
    pub fn top_m(&self) -> Vec3 {
        self.position_m() + Vec3::new(0.0, self.object.size_m().y, 0.0)
    }

    pub fn rotation(&self) -> Quat {
        match self.tilt {
            Some(t) => physics::tilt_quat(t),
            None => Quat::from_rotation_y(yaw_radians(self.yaw) as f32),
        }
    }

    /// Comme [`Object::placement`], à la place actuelle.
    pub fn placement(&self) -> Mat4 {
        Mat4::from_scale_rotation_translation(
            self.object.size_m(),
            self.rotation(),
            self.position_m(),
        )
    }
}

/// La fin de la partie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ending {
    pub win: bool,
    pub text: String,
}

/// Les objets visés, une fois les noms remplacés par des numéros.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sel {
    Body(usize),
    Group(u16),
    /// Un modèle et ses copies (14p-2) : le n° dans `Tables::families`.
    Family(usize),
    It,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Trigger {
    Start,
    Every(u32),
    /// Un temps tiré au sort, en pas : au moins, au plus (14p-2).
    Irregular(u64, u64),
    After(u32),
    Button,
    Tap(Sel),
    Touch(Sel, Sel),
    /// Le héros retombe dessus (14p-3).
    Land(Sel),
    Counter {
        counter: usize,
        cmp: Compare,
        value: i64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Effect {
    Hide(Sel),
    Show(Sel),
    Move(Sel, IVec3),
    Spin(Sel, i32),
    Return(Sel),
    /// Ceux-là reprendront à la place de celui-ci (14p-3).
    Resume(Sel, Sel),
    Color(Sel, [u8; 3]),
    Count(usize, CountOp, i64),
    /// Le texte, combien de temps, qui le dit, et sa voix (n° dans `Tables::sounds`).
    Say(Arc<str>, u32, Option<Sel>, Option<u16>),
    End(bool, String),
    Restart,
    /// Saute de tant de millimètres.
    Jump(Sel, i32),
    /// Joue le son n° (dans `Tables::sounds`), depuis ces objets ou sans lieu.
    Sound(u16, Option<Sel>),
    /// Lance la musique n°, ou l'arrête.
    Music(Option<u16>),
    /// Poursuit ou fuit (14p).
    Follow {
        sel: Sel,
        goal: Sel,
        speed: i64,
        away: bool,
        range: i64,
        turn: bool,
    },
    /// Fait des allers-retours (14p) : le bout du chemin, en 1/60 de mm depuis la place de départ.
    Patrol {
        sel: Sel,
        by: I64Vec3,
        speed: i64,
        turn: bool,
    },
    /// Sort une copie de la réserve (14p-2).
    Appear(Spawn),
    /// Fait un geste (14p-4).
    Gesture(Sel, Gesture),
    /// Exprime une humeur (14q-2), pendant tant de pas (`None` : jusqu'à nouvel ordre).
    Feel(Sel, Option<Mood>, Option<u32>),
}

/// Ce qu'il faut en plus du déclencheur (14p-2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Only {
    Counter(usize, Compare, i64),
    /// Une chance sur tant.
    Chance(u64),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Compiled {
    trigger: Trigger,
    only: Vec<Only>,
    effects: Vec<Effect>,
}

/// Ce qui ne change pas pendant la partie.
#[derive(Debug)]
struct Tables {
    rules: Vec<Compiled>,
    counters: Vec<Counter>,
    start: Vec<Body>,
    /// 0, 1, 2… : de quoi désigner un seul corps comme une liste.
    indices: Vec<usize>,
    /// Les corps de chaque groupe, dans l'ordre des identifiants.
    groups: Vec<Vec<usize>>,
    hero: Option<usize>,
    /// Le héros se tourne-t-il vers où il va (14p) ?
    hero_turns: bool,
    /// Le déplacement du héros par pas, pour chaque position de la manette, et sa vitesse.
    moves: [I64Vec3; 9],
    hero_speed: i64,
    /// Les corps qu'une règle « touche » peut concerner.
    watched: Vec<bool>,
    /// La gravité (mm/s²), si la physique est allumée (14j).
    gravity: Option<i32>,
    /// Les corps qu'une règle peut faire avancer, tourner ou revenir.
    movable: Vec<bool>,
    /// Avec la physique : les corps qui marchent (14p) : le héros, et ce qui poursuit ou fuit.
    walkers: Vec<bool>,
    /// Les numéros de ceux qui marchent d'eux-mêmes (sans le héros).
    foes: Vec<usize>,
    /// Ceux d'entre eux qui se tournent vers où ils vont : leur forme devient ronde, sinon un coin
    /// entrerait dans les murs.
    round: Vec<bool>,
    /// Ceux qu'une règle fait tourner sur eux-mêmes.
    spun: Vec<bool>,
    /// Les clés des sons que les règles jouent (14j), rangées.
    sounds: Vec<String>,
    /// Pour chaque corps, le modèle dont il est la copie (14p-2) ; un objet de la scène : lui-même.
    model: Vec<usize>,
    /// La famille de chaque modèle et de chaque copie.
    family: Vec<Option<usize>>,
    /// Chaque modèle, suivi de ses copies.
    families: Vec<Vec<usize>>,
    /// Les copies viennent après tous les objets de la scène.
    first_copy: usize,
    /// Le premier mur de la carte ; ils vont jusqu'à la première copie.
    walls: usize,
    /// La hauteur de l'objet le plus bas, au départ.
    floor: i64,
    /// Les règles tirent-elles au sort ?
    lucky: bool,
    /// Toujours le même tirage.
    seed: Option<u32>,
    /// Vu de côté (14p-3).
    side: bool,
    /// Une plateforme qui avance porte ce qui est posé dessus : dans les jeux vus de côté ou de dessus
    /// (14p-3). Vus de biais, ils gardent leur façon d'avant.
    carries: bool,
    /// Les personnages bougent (14p-4).
    lively: bool,
    /// Comment on marche (14q-4).
    gait: Option<Gait>,
}

impl Tables {
    fn member(&self, bodies: &[Body], sel: Sel, i: usize, it: Option<usize>) -> bool {
        match sel {
            Sel::Body(b) => b == i,
            Sel::Group(g) => bodies[i].group == Some(g),
            Sel::Family(f) => self.family[i] == Some(f),
            Sel::It => it == Some(i),
        }
    }

    fn targets(&self, sel: Sel, it: Option<usize>) -> &[usize] {
        match sel {
            Sel::Body(b) => &self.indices[b..=b],
            Sel::Group(g) => &self.groups[usize::from(g)],
            Sel::Family(f) => &self.families[f],
            Sel::It => it.map_or(&[], |i| &self.indices[i..=i]),
        }
    }

    /// Part-on et s'arrête-t-on en douceur (14q-4) ?
    fn smooth(&self) -> bool {
        self.gait == Some(Gait::Smooth)
    }

    /// Cet objet est-il un modèle (14p-2) ?
    fn mould(&self, i: usize) -> bool {
        i < self.first_copy && self.family[i].is_some()
    }
}

/// Le texte affiché en ce moment.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Message {
    text: Arc<str>,
    /// Le pas où il part.
    until: Option<u64>,
    /// Qui le dit (14q-2).
    who: Option<usize>,
}

/// L'état de la partie, remis à zéro par « recommencer ».
#[derive(Debug, Clone, PartialEq, Eq)]
struct State {
    bodies: Vec<Body>,
    values: Vec<i64>,
    /// Pour les règles de compteur : la condition était-elle vraie au pas précédent ?
    was: Vec<bool>,
    pending: Vec<usize>,
    contacts: BTreeSet<(usize, usize)>,
    step: u64,
    message: Option<Message>,
    ended: Option<Ending>,
    overloaded: bool,
    /// La musique de fond (n° dans `Tables::sounds`).
    music: Option<u16>,
    luck: Luck,
    /// Pour chaque règle à temps irrégulier : le pas où elle sonnera (14p-2).
    rings: Vec<u64>,
    /// Vu de côté (14p-3) : les pas du héros en l'air depuis qu'il a quitté le sol sans sauter (au-delà
    /// de [`JUMP_GRACE`], il ne peut plus), et le saut demandé un peu trop tôt (sa hauteur, et les pas
    /// qu'il lui reste).
    air: u8,
    early: Option<(i32, u8)>,
    /// L'élan que le héros garde de la plateforme qu'il vient de quitter, par pas.
    drift: I64Vec3,
}

impl State {
    fn initial(t: &Tables, seed: u64) -> Self {
        let mut luck = Luck::new(seed);
        let mut first = |rule: &Compiled| match rule.trigger {
            Trigger::Irregular(least, most) => luck.between(least, most),
            _ => 0,
        };
        let rings = t.rules.iter().map(&mut first).collect();
        Self {
            bodies: t.start.clone(),
            values: t.counters.iter().map(|c| c.start).collect(),
            was: vec![false; t.rules.len()],
            pending: Vec::new(),
            contacts: BTreeSet::new(),
            step: 0,
            message: None,
            ended: None,
            overloaded: false,
            music: None,
            luck,
            rings,
            air: JUMP_GRACE + 1,
            early: None,
            drift: I64Vec3::ZERO,
        }
    }
}

/// Une partie en cours.
#[derive(Debug)]
pub struct Play {
    tables: Tables,
    state: State,
    /// Le monde de Rapier, si la physique est allumée.
    world: Option<World>,
    input: (i8, i8),
    presses: u8,
    taps: Vec<usize>,
    /// Les sons joués depuis la dernière fois que la page les a pris (14j).
    cues: Vec<SoundCue>,
    /// Les voix que la page a fait écouter (14q-2), dans l'ordre de `Tables::sounds`.
    voices: Vec<Option<Arc<Voice>>>,
    revision: u64,
    hud_revision: u64,
    /// La graine du hasard de cette partie (14p-2).
    luck: u64,
}

/// Un son à faire entendre (14j). Le moteur ne joue rien lui-même : la page prend ces sons à
/// chaque image et les joue (Web Audio), du côté où ils sont.
#[derive(Debug, Clone, PartialEq)]
pub struct SoundCue {
    /// La clé du son dans le jeu.
    pub sound: String,
    /// D'où il vient, en mètres (le milieu de l'objet) ; `None` : il s'entend partout pareil.
    pub at: Option<Vec3>,
    /// Le pas de la partie où il a été joué.
    pub step: u64,
}

/// Le déplacement du héros par pas pour chaque position de la manette (`dx`, `dy` de -1 à 1 ;
/// `dy` = 1 : vers le haut de l'écran), d'après l'angle de la caméra (en degrés entiers).
///
/// Vu de côté (14p-3), il va seulement à gauche et à droite ; sans pesanteur (`floats`), il monte et
/// descend aussi.
fn hero_moves(speed: i32, camera_yaw_deg: i32, side: bool, floats: bool) -> [I64Vec3; 9] {
    let (sin, cos) = f64::from(camera_yaw_deg.rem_euclid(360))
        .to_radians()
        .sin_cos();
    // Vus de dessus (x, z) : la droite de l'écran et le fond de l'écran.
    let right = DVec2::new(cos, -sin);
    let forward = DVec2::new(-sin, -cos);
    let mut moves = [I64Vec3::ZERO; 9];
    for dx in -1i8..=1 {
        for dy in -1i8..=1 {
            if side && !floats {
                moves[move_index(dx, dy)] = I64Vec3::X * i64::from(speed) * i64::from(dx);
                continue;
            }
            let mut d = right * f64::from(dx) + forward * f64::from(dy);
            if dx != 0 && dy != 0 {
                d *= std::f64::consts::FRAC_1_SQRT_2;
            }
            let m = (d * f64::from(speed)).round();
            moves[move_index(dx, dy)] = if side {
                I64Vec3::new(m.x as i64, -m.y as i64, 0)
            } else {
                I64Vec3::new(m.x as i64, 0, m.y as i64)
            };
        }
    }
    moves
}

fn move_index(dx: i8, dy: i8) -> usize {
    ((dx + 1) * 3 + (dy + 1)) as usize
}

/// La minuterie de `ms` millisecondes sonne-t-elle à ce pas ? Le temps d'un pas est 50/3 ms :
/// on compte en tiers de milliseconde, sans arrondi.
fn rings(step: u64, ms: u32, every: bool) -> bool {
    let period = 3 * u64::from(ms);
    let now = step * (3000 / STEPS_PER_SECOND);
    if step == 0 {
        return false;
    }
    let before = (step - 1) * (3000 / STEPS_PER_SECOND);
    if every {
        now / period != before / period
    } else {
        now >= period && before < period
    }
}

/// Le nombre de pas d'une durée (arrondi au-dessus).
fn steps_of(ms: u32) -> u64 {
    (u64::from(ms) * 3).div_ceil(3000 / STEPS_PER_SECOND)
}

impl Play {
    /// Prépare une partie de cette scène avec ces règles (vérifiées ici). `camera_yaw_deg` :
    /// l'angle de la caméra au départ, qui fixe ce que « vers la droite » veut dire pour le héros.
    pub fn new(doc: &SceneDoc, setup: &PlaySetup, camera_yaw_deg: i32) -> Result<Self, RuleError> {
        Self::with_luck(doc, setup, camera_yaw_deg, 0)
    }

    /// Comme [`Play::new`], avec la graine du hasard (14p-2) : la même graine et les mêmes gestes
    /// donnent la même partie. Sans effet si le jeu a choisi son tirage ([`PlaySetup::seed`]).
    pub fn with_luck(
        doc: &SceneDoc,
        setup: &PlaySetup,
        camera_yaw_deg: i32,
        luck: u64,
    ) -> Result<Self, RuleError> {
        setup.validate(doc)?;
        // Les sols et les murs de la carte arrêtent et portent comme des objets fixes.
        let walls = doc.len();
        let objects = &doc.whole()[..];
        let names: BTreeMap<&str, u16> = objects
            .iter()
            .filter(|o| !o.group.is_empty())
            .map(|o| o.group.as_str())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .enumerate()
            .map(|(i, g)| (g, i as u16))
            .collect();
        let mut groups = vec![Vec::new(); names.len()];
        let mut start: Vec<Body> = objects
            .iter()
            .enumerate()
            .map(|(i, o)| {
                let group = names.get(o.group.as_str()).copied();
                if let Some(g) = group {
                    groups[usize::from(g)].push(i);
                }
                Body::new(o, group)
            })
            .collect();
        // Les copies en réserve (14p-2), après tous les objets : elles sont du groupe de leur modèle.
        let first_copy = start.len();
        let mut model: Vec<usize> = (0..first_copy).collect();
        let mut family = vec![None; first_copy];
        let mut families = Vec::new();
        for (i, o) in objects.iter().enumerate() {
            let copies = setup.copies(o);
            if copies == 0 {
                continue;
            }
            let f = families.len();
            family[i] = Some(f);
            start[i].visible = false;
            start[i].idle = true;
            let mut members = vec![i];
            for _ in 0..copies {
                let copy = start.len();
                if let Some(g) = start[i].group {
                    groups[usize::from(g)].push(copy);
                }
                start.push(start[i].clone());
                model.push(i);
                family.push(Some(f));
                members.push(copy);
            }
            families.push(members);
        }
        // Les objets du document sont rangés par identifiant.
        let index_of = |id: ObjectId| objects.binary_search_by_key(&id, |o| o.id).ok();
        let hero = setup.hero.and_then(|h| index_of(h.object));
        // Un objet précis ; pour une règle, un modèle veut dire ses copies.
        let body = |id: ObjectId| index_of(id).unwrap_or_default();
        let sel = |t: &Target| -> Sel {
            match t {
                Target::Object(id) => {
                    let i = body(*id);
                    family
                        .get(i)
                        .copied()
                        .flatten()
                        .map_or(Sel::Body(i), Sel::Family)
                }
                Target::Group(g) => Sel::Group(names.get(g.as_str()).copied().unwrap_or_default()),
                Target::Hero => Sel::Body(hero.unwrap_or_default()),
                Target::It => Sel::It,
            }
        };
        // Un endroit : un modèle y veut dire lui-même, là où il est posé dans la scène.
        let place = |t: &Target| match t {
            Target::Object(id) => Sel::Body(body(*id)),
            other => sel(other),
        };
        // Les sons que les règles jouent, chacun une fois, rangés.
        let sounds: Vec<String> = setup
            .rules
            .iter()
            .flat_map(|r| &r.actions)
            .filter_map(|a| match a {
                Action::Sound { sound, .. }
                | Action::Music(Some(sound))
                | Action::Say {
                    voice: Some(sound), ..
                } => Some(sound.clone()),
                _ => None,
            })
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        let sound = |key: &str| {
            sounds
                .binary_search_by(|k| k.as_str().cmp(key))
                .unwrap_or_default() as u16
        };
        let counter = |id: u8| {
            setup
                .counters
                .iter()
                .position(|c| c.id == id)
                .unwrap_or_default()
        };
        let rules: Vec<Compiled> = setup
            .rules
            .iter()
            .map(|r| Compiled {
                trigger: match &r.when {
                    When::Start => Trigger::Start,
                    When::Every { ms, to: None } => Trigger::Every(*ms),
                    When::Every { ms, to: Some(to) } => {
                        Trigger::Irregular(steps_of(*ms), steps_of(*to))
                    }
                    When::After { ms } => Trigger::After(*ms),
                    When::Button => Trigger::Button,
                    When::Tap { target } => Trigger::Tap(sel(target)),
                    When::Touch { a, b } => Trigger::Touch(sel(a), sel(b)),
                    When::Land { target } => Trigger::Land(sel(target)),
                    When::Counter {
                        counter: c,
                        cmp,
                        value,
                    } => Trigger::Counter {
                        counter: counter(*c),
                        cmp: *cmp,
                        value: *value,
                    },
                },
                only: r
                    .only
                    .iter()
                    .map(|c| match c {
                        Condition::Counter {
                            counter: c,
                            cmp,
                            value,
                        } => Only::Counter(counter(*c), *cmp, *value),
                        Condition::Chance { of } => Only::Chance(u64::from(*of)),
                    })
                    .collect(),
                effects: r
                    .actions
                    .iter()
                    .map(|a| match a {
                        Action::Hide(t) => Effect::Hide(sel(t)),
                        Action::Show(t) => Effect::Show(sel(t)),
                        Action::Move { target, velocity } => Effect::Move(sel(target), *velocity),
                        Action::Spin { target, speed } => Effect::Spin(sel(target), *speed),
                        Action::Return(t) => Effect::Return(sel(t)),
                        // « À la place d'un modèle » : là où il est posé dans la scène.
                        Action::Resume { target, at } => Effect::Resume(sel(target), place(at)),
                        Action::Color { target, color } => Effect::Color(sel(target), *color),
                        Action::Count {
                            counter: c,
                            op,
                            value,
                        } => Effect::Count(counter(*c), *op, *value),
                        Action::Say {
                            text,
                            ms,
                            who,
                            voice,
                        } => Effect::Say(
                            text.as_str().into(),
                            *ms,
                            who.as_ref().map(sel),
                            voice.as_deref().map(sound),
                        ),
                        Action::End { win, text } => Effect::End(*win, text.clone()),
                        Action::Restart => Effect::Restart,
                        Action::Gesture { target, gesture } => {
                            Effect::Gesture(sel(target), *gesture)
                        }
                        Action::Feel { target, mood, ms } => {
                            let steps = (*ms != 0).then(|| steps_of(*ms) as u32);
                            Effect::Feel(sel(target), *mood, steps)
                        }
                        Action::Jump { target, height } => Effect::Jump(sel(target), *height),
                        Action::Sound { sound: key, at } => {
                            Effect::Sound(sound(key), at.as_ref().map(sel))
                        }
                        Action::Music(key) => Effect::Music(key.as_deref().map(sound)),
                        Action::Follow {
                            target,
                            goal,
                            speed,
                            away,
                            range,
                            turn,
                        } => Effect::Follow {
                            sel: sel(target),
                            goal: sel(goal),
                            speed: i64::from(*speed),
                            away: *away,
                            range: i64::from(*range) * FINE,
                            turn: *turn,
                        },
                        Action::Patrol {
                            target,
                            by,
                            speed,
                            turn,
                        } => Effect::Patrol {
                            sel: sel(target),
                            by: by.as_i64vec3() * FINE,
                            speed: i64::from(*speed),
                            turn: *turn,
                        },
                        Action::Spawn {
                            what,
                            at,
                            spread,
                            velocity,
                            most,
                        } => Effect::Appear(Spawn {
                            models: sel(what),
                            at: place(at),
                            spread: *spread,
                            velocity: *velocity,
                            most: *most as usize,
                        }),
                    })
                    .collect(),
            })
            .collect();
        let lucky = setup.rules.iter().any(|r| {
            matches!(r.when, When::Every { to: Some(_), .. })
                || r.only.iter().any(|c| matches!(c, Condition::Chance { .. }))
                || r.actions.iter().any(|a| matches!(a, Action::Spawn { .. }))
        });
        let side = setup.angle == Angle::Side;
        // Vu de côté ou de dessus, la caméra est toujours face à l'axe Z.
        let camera_yaw_deg = match setup.angle {
            Angle::Slant => camera_yaw_deg,
            Angle::Side | Angle::Top => 0,
        };
        let floats = setup.physics.is_none_or(|p| p.gravity == 0);
        let speed = setup.hero.map_or(0, |h| h.speed);
        let mut tables = Tables {
            counters: setup.counters.clone(),
            indices: (0..start.len()).collect(),
            watched: vec![false; start.len()],
            start,
            groups,
            hero,
            hero_turns: setup.hero.is_some_and(|h| h.turn),
            moves: hero_moves(speed, camera_yaw_deg, side, floats),
            hero_speed: i64::from(speed),
            rules,
            gravity: setup.physics.map(|p| p.gravity),
            movable: Vec::new(),
            walkers: Vec::new(),
            foes: Vec::new(),
            round: Vec::new(),
            spun: Vec::new(),
            side,
            carries: setup.angle != Angle::Slant || setup.gait.is_some(),
            lively: setup.lively,
            gait: setup.gait,
            sounds,
            first_copy,
            walls,
            floor: 0,
            lucky,
            seed: setup.seed,
            model,
            family,
            families,
        };
        tables.floor = (tables.start.iter().map(|b| b.position.y).min()).unwrap_or_default();
        tables.walkers = (tables.model.iter().enumerate())
            .map(|(i, &m)| setup.physics.is_some() && (hero == Some(i) || setup.walks(&objects[m])))
            .collect();
        tables.foes = (0..tables.start.len())
            .filter(|&i| tables.walkers[i] && hero != Some(i))
            .collect();
        let mut watched = vec![false; tables.start.len()];
        for rule in &tables.rules {
            if let Trigger::Touch(a, b) = rule.trigger {
                for (i, w) in watched.iter_mut().enumerate() {
                    *w |= tables.member(&tables.start, a, i, None)
                        || tables.member(&tables.start, b, i, None);
                }
            }
            if let Trigger::Land(target) = rule.trigger {
                for (i, w) in watched.iter_mut().enumerate() {
                    *w |= hero == Some(i) || tables.member(&tables.start, target, i, None);
                }
            }
        }
        tables.watched = watched;
        // Ce qu'une règle peut faire bouger : « celui-ci » est un objet de la cible du déclencheur
        // (`b` pour « quand a touche b », l'objet touché du doigt sinon).
        // Une copie arrive toujours quelque part : elle bouge.
        let mut movable: Vec<bool> = (0..tables.start.len()).map(|i| i >= first_copy).collect();
        let mut round = vec![false; tables.start.len()];
        let mut spun = vec![false; tables.start.len()];
        for rule in &tables.rules {
            let it = match rule.trigger {
                Trigger::Touch(_, b) => Some(b),
                Trigger::Tap(t) | Trigger::Land(t) => Some(t),
                _ => None,
            };
            for effect in &rule.effects {
                let turns = match effect {
                    Effect::Follow { turn, .. } | Effect::Patrol { turn, .. } => *turn,
                    _ => false,
                };
                if let Effect::Move(sel, _)
                | Effect::Spin(sel, _)
                | Effect::Return(sel)
                | Effect::Follow { sel, .. }
                | Effect::Patrol { sel, .. } = effect
                {
                    let sel = match (sel, it) {
                        (Sel::It, Some(source)) => source,
                        (Sel::It, None) => continue,
                        (other, _) => *other,
                    };
                    for i in 0..tables.start.len() {
                        if tables.member(&tables.start, sel, i, None) {
                            movable[i] = true;
                            round[i] |= turns && hero != Some(i);
                            spun[i] |= matches!(effect, Effect::Spin(..));
                        }
                    }
                }
            }
        }
        tables.movable = movable;
        if let Some(h) = hero {
            round[h] = tables.hero_turns;
        }
        tables.round = round;
        tables.spun = spun;
        let state = State::initial(&tables, tables.seed.map_or(luck, u64::from));
        let world = Self::world(&tables);
        let voices = vec![None; tables.sounds.len()];
        Ok(Self {
            luck,
            tables,
            state,
            world,
            input: (0, 0),
            presses: 0,
            taps: Vec::new(),
            cues: Vec::new(),
            voices,
            revision: 0,
            hud_revision: 0,
        })
    }

    /// La manette : `dx` (-1 gauche, 1 droite) et `dy` (1 vers le haut de l'écran), gardés
    /// jusqu'au prochain changement.
    pub fn set_input(&mut self, dx: i32, dy: i32) {
        self.input = (dx.clamp(-1, 1) as i8, dy.clamp(-1, 1) as i8);
    }

    /// Le bouton d'action a été enfoncé (pris en compte au pas suivant).
    pub fn press(&mut self) {
        if self.state.ended.is_none() {
            self.presses = (self.presses + 1).min(MAX_QUEUED as u8);
        }
    }

    /// Le joueur touche l'écran (ou clique) le long de ce rayon : l'objet visible le plus proche
    /// est retenu pour le pas suivant. Renvoie son identifiant.
    pub fn tap(&mut self, ray: &Ray) -> Option<ObjectId> {
        if self.state.ended.is_some() {
            return None;
        }
        let (i, _) = self
            .state
            .bodies
            .iter()
            .enumerate()
            .filter(|(i, b)| b.visible && !self.is_wall(*i))
            .filter_map(|(i, b)| hit_placed(&b.object.kind, b.placement(), ray).map(|t| (i, t)))
            .min_by(|a, b| a.1.total_cmp(&b.1))?;
        if self.taps.len() < MAX_QUEUED {
            self.taps.push(i);
        }
        Some(self.state.bodies[i].object.id)
    }

    /// Le monde de Rapier au départ, si la physique est allumée.
    fn world(t: &Tables) -> Option<World> {
        t.gravity.map(|gravity| {
            World::new(&Cast {
                bodies: &t.start,
                movable: &t.movable,
                watched: &t.watched,
                walkers: &t.walkers,
                round: &t.round,
                spun: &t.spun,
                gravity,
                side: t.side,
                strides: t.gait.is_some(),
            })
        })
    }

    /// La physique est-elle allumée ?
    pub fn has_physics(&self) -> bool {
        self.world.is_some()
    }

    /// La partie repart du début (bouton « Rejouer », ou l'action « recommencer »), avec un autre
    /// tirage (sauf si le jeu garde toujours le même).
    pub fn restart(&mut self) {
        self.luck = Luck::new(self.luck).next();
        let seed = self.tables.seed.map_or(self.luck, u64::from);
        self.state = State::initial(&self.tables, seed);
        self.world = Self::world(&self.tables);
        self.presses = 0;
        self.taps.clear();
        self.revision += 1;
        self.hud_revision += 1;
    }

    /// Un pas fixe de la partie. Une partie finie ne bouge plus, sauf un geste ou un pas à terminer.
    pub fn step(&mut self) {
        if self.state.ended.is_some() {
            self.presses = 0;
            self.taps.clear();
            self.settle();
            return;
        }
        let t = &self.tables;
        let s = &mut self.state;
        let k = s.step;
        let mut visual = false;
        let mut hud = false;

        // Le héros tombe-t-il déjà (14p-3) ? D'où : la hauteur de ses pieds avant ce pas.
        let falling = t.hero.and_then(|h| {
            let b = &s.bodies[h];
            (t.walkers[h] && b.visible && !b.grounded && b.rise < 0).then_some((h, b.position.y))
        });

        for b in &mut s.bodies {
            b.from = b.position;
        }

        // 1. Le héros et les objets lancés.
        let hero_move = t.moves[move_index(self.input.0, self.input.1)];
        let fresh = if let Some(world) = &mut self.world {
            // 1 et 2, avec la physique (14j).
            let (moved, hits) = physics_step(t, s, world, hero_move);
            visual |= moved;
            visual |= appear::put_away_lost(t, s, Some(world));
            let mut now = world.touching(|i| t.watched[i] && s.bodies[i].visible);
            now.extend(hits);
            let fresh = now.difference(&s.contacts).copied().collect();
            s.contacts = now;
            fresh
        } else {
            for i in 0..s.bodies.len() {
                visual |= glide(t, s, i, hero_move, Way::Slide);
            }
            visual |= appear::put_away_lost(t, s, None);

            // 2. Les contacts qui commencent.
            touches(t, s)
        };

        // Chacun avance dans sa foulée, ses gestes (14p-4) et ses expressions (14q-2).
        visual |= live_all(t, s, false);

        // Ce sur quoi il retombe : ses pieds étaient plus haut que le milieu de l'objet.
        let landed: Vec<(usize, usize)> = falling.map_or_else(Vec::new, |(h, feet)| {
            let under = |j: usize| {
                let b = &s.bodies[j];
                let half = i64::from(b.object.size.y) * FINE / 2;
                let wanted = (t.rules.iter())
                    .any(|r| matches!(r.trigger, Trigger::Land(sel) if t.member(&s.bodies, sel, j, None)));
                j != h && wanted && feet >= b.position.y + half
            };
            fresh
                .iter()
                .filter(|&&(i, j)| i == h && under(j) || j == h && under(i))
                .copied()
                .collect()
        });

        // 3. Les règles déclenchées, toutes relevées avant d'agir.
        let presses = std::mem::take(&mut self.presses);
        let taps = std::mem::take(&mut self.taps);
        let pending = std::mem::take(&mut s.pending);
        let mut firings: Vec<(usize, Option<usize>)> = Vec::new();
        let push = |firings: &mut Vec<(usize, Option<usize>)>, r: usize, it: Option<usize>| {
            if firings.len() < MAX_FIRINGS_PER_STEP {
                firings.push((r, it));
                true
            } else {
                false
            }
        };
        let mut full = false;
        for (r, rule) in t.rules.iter().enumerate() {
            match rule.trigger {
                Trigger::Start => {
                    if k == 0 {
                        full |= !push(&mut firings, r, None);
                    }
                }
                Trigger::Every(ms) => {
                    if rings(k, ms, true) {
                        full |= !push(&mut firings, r, None);
                    }
                }
                Trigger::Irregular(least, most) => {
                    if k == s.rings[r] {
                        s.rings[r] = k + s.luck.between(least, most);
                        full |= !push(&mut firings, r, None);
                    }
                }
                Trigger::After(ms) => {
                    if rings(k, ms, false) {
                        full |= !push(&mut firings, r, None);
                    }
                }
                Trigger::Button => {
                    for _ in 0..presses {
                        full |= !push(&mut firings, r, None);
                    }
                }
                Trigger::Tap(target) => {
                    for &i in &taps {
                        if t.member(&s.bodies, target, i, None) {
                            full |= !push(&mut firings, r, Some(i));
                        }
                    }
                }
                Trigger::Touch(a, b) => {
                    for &(i, j) in &fresh {
                        // Retomber dessus n'est pas le toucher.
                        if landed.contains(&(i, j)) {
                            continue;
                        }
                        if t.member(&s.bodies, a, i, None) && t.member(&s.bodies, b, j, None) {
                            full |= !push(&mut firings, r, Some(j));
                        }
                        if t.member(&s.bodies, a, j, None) && t.member(&s.bodies, b, i, None) {
                            full |= !push(&mut firings, r, Some(i));
                        }
                    }
                }
                Trigger::Land(target) => {
                    for &(i, j) in &landed {
                        let j = if t.hero == Some(i) { j } else { i };
                        if t.member(&s.bodies, target, j, None) {
                            full |= !push(&mut firings, r, Some(j));
                        }
                    }
                }
                Trigger::Counter { .. } => {
                    if pending.contains(&r) {
                        full |= !push(&mut firings, r, None);
                    }
                }
            }
        }
        s.overloaded |= full;
        // « Seulement si… » (14p-2) : une condition fausse arrête là, sans tirer la suivante.
        firings.retain(|&(r, _)| {
            t.rules[r].only.iter().all(|only| match *only {
                Only::Counter(counter, cmp, value) => cmp.test(s.values[counter], value),
                Only::Chance(of) => s.luck.below(of) == 0,
            })
        });

        // 4. Les actions, dans l'ordre des règles.
        let mut effects = 0usize;
        let mut restart = false;
        'firings: for (r, it) in firings {
            for effect in &t.rules[r].effects {
                if let Effect::Sound(sound, at) = effect {
                    // Un son par objet visé (même caché : « cacher celui-ci, puis jouer un son
                    // depuis celui-ci »), un seul sans lieu.
                    let targets = at.map_or(&[][..], |sel| t.targets(sel, it));
                    effects += targets.len().max(1);
                    if effects > MAX_EFFECTS_PER_STEP {
                        s.overloaded = true;
                        break 'firings;
                    }
                    let key = &t.sounds[usize::from(*sound)];
                    let places: Vec<Option<Vec3>> = match at {
                        None => vec![None],
                        Some(_) => targets
                            .iter()
                            .map(|&i| Some(s.bodies[i].center_m()))
                            .collect(),
                    };
                    for at in places {
                        if self.cues.len() < MAX_SOUND_CUES {
                            self.cues.push(SoundCue {
                                sound: key.clone(),
                                at,
                                step: k,
                            });
                        }
                    }
                    continue;
                }
                if let Effect::Music(music) = effect {
                    s.music = *music;
                    continue;
                }
                if let Effect::Appear(spawn) = effect {
                    effects += 1;
                    if effects > MAX_EFFECTS_PER_STEP {
                        s.overloaded = true;
                        break 'firings;
                    }
                    visual |= appear::appear(t, s, self.world.as_mut(), spawn, it);
                    continue;
                }
                let targets = match effect {
                    Effect::Hide(sel)
                    | Effect::Show(sel)
                    | Effect::Move(sel, _)
                    | Effect::Spin(sel, _)
                    | Effect::Return(sel)
                    | Effect::Resume(sel, _)
                    | Effect::Color(sel, _)
                    | Effect::Jump(sel, _)
                    | Effect::Gesture(sel, _)
                    | Effect::Feel(sel, ..)
                    | Effect::Follow { sel, .. }
                    | Effect::Patrol { sel, .. } => t.targets(*sel, it),
                    _ => &[],
                };
                effects += targets.len().max(1);
                if effects > MAX_EFFECTS_PER_STEP {
                    s.overloaded = true;
                    break 'firings;
                }
                // Celui qu'on poursuit ou qu'on fuit (14p), ou à la place de qui on reprendra (14p-3).
                let goal = match effect {
                    Effect::Follow { goal, .. } => t.targets(*goal, it).first().copied(),
                    Effect::Resume(_, at) => t.targets(*at, it).first().copied(),
                    _ => None,
                };
                // Sur un objet plein, on reprend dessus, pas dedans.
                let spot = goal.map(|g| {
                    let b = &s.bodies[g];
                    let solid =
                        self.world.is_some() && !t.walkers[g] && b.object.body != BodyKind::Ghost;
                    let top = i64::from(b.object.size.y) * FINE;
                    b.position
                        + if solid {
                            I64Vec3::Y * top
                        } else {
                            I64Vec3::ZERO
                        }
                });
                for &i in targets {
                    let mut world = self.world.as_mut();
                    // Hors de la partie (14p-2) : un modèle retient les ordres pour ses copies à
                    // venir, sans se montrer ; une copie rangée n'écoute rien.
                    if s.bodies[i].idle {
                        if !t.mould(i)
                            || matches!(
                                effect,
                                Effect::Show(_)
                                    | Effect::Return(_)
                                    | Effect::Resume(..)
                                    | Effect::Jump(..)
                                    | Effect::Gesture(..)
                            )
                        {
                            continue;
                        }
                        world = None;
                    } else if i >= t.first_copy && matches!(effect, Effect::Hide(_)) {
                        appear::put_away(s, world, i);
                        visual = true;
                        continue;
                    }
                    let mobile = world.as_ref().is_some_and(|w| w.is_mobile(i));
                    let b = &mut s.bodies[i];
                    match (effect, world) {
                        (Effect::Hide(_), w) => {
                            b.visible = false;
                            if let Some(w) = w {
                                w.show(i, false);
                            }
                        }
                        (Effect::Show(_), w) => {
                            b.visible = true;
                            if let Some(w) = w {
                                w.show(i, true);
                            }
                        }
                        // Un objet mobile est lancé ; ensuite, la physique décide.
                        (Effect::Move(_, v), Some(w)) if mobile => {
                            b.steer = None;
                            w.launch(i, v.as_dvec3());
                        }
                        (Effect::Move(_, v), _) => {
                            b.steer = None;
                            b.velocity = *v;
                        }
                        // Le héros suit le joueur, même s'il est du groupe visé.
                        (Effect::Follow { .. } | Effect::Patrol { .. }, _) if t.hero == Some(i) => {
                        }
                        (
                            Effect::Follow {
                                speed,
                                away,
                                range,
                                turn,
                                ..
                            },
                            _,
                        ) => {
                            b.velocity = IVec3::ZERO;
                            b.steer = goal.map(|goal| Steer::Follow {
                                goal,
                                speed: *speed,
                                away: *away,
                                range: *range,
                                turn: *turn,
                            });
                        }
                        (
                            Effect::Patrol {
                                by, speed, turn, ..
                            },
                            _,
                        ) => {
                            let from = b.home.0;
                            b.velocity = IVec3::ZERO;
                            b.steer = Some(Steer::Patrol {
                                ends: [from, within(from + *by)],
                                to: 1,
                                speed: *speed,
                                turn: *turn,
                            });
                        }
                        (Effect::Spin(_, v), Some(w)) if mobile => w.twirl(i, *v),
                        (Effect::Spin(_, v), _) => b.spin = *v,
                        (Effect::Return(_), w) => {
                            (b.position, b.yaw) = b.home;
                            b.tilt = None;
                            b.rise = 0;
                            // Un aller-retour repart de sa place.
                            if let Some(Steer::Patrol { to, .. }) = &mut b.steer {
                                *to = 1;
                            }
                            if let Some(w) = w {
                                w.place(i, b);
                            }
                            if t.hero == Some(i) {
                                s.air = JUMP_GRACE + 1;
                                s.early = None;
                                s.drift = I64Vec3::ZERO;
                            }
                        }
                        (Effect::Resume(..), _) => {
                            let Some(spot) = spot else { continue };
                            // Vu de côté, chacun garde sa profondeur.
                            let z = if t.side { b.home.0.z } else { spot.z };
                            b.home.0 = within(I64Vec3::new(spot.x, spot.y, z));
                        }
                        (Effect::Color(_, c), _) => b.color = *c,
                        (Effect::Gesture(_, gesture), _) => b.pose.start(*gesture),
                        (Effect::Feel(_, mood, steps), _) => b.esprit.feel(*mood, *steps),
                        (Effect::Jump(_, height), Some(w)) => {
                            if t.walkers[i] {
                                let hero = t.hero == Some(i);
                                // Il vient de retomber sur quelque chose, ou de quitter le bord.
                                let sprung = hero
                                    && (matches!(t.rules[r].trigger, Trigger::Land(_))
                                        || t.side && s.air <= JUMP_GRACE);
                                if b.grounded || sprung {
                                    b.take_off(t.gravity.unwrap_or(0), *height);
                                    if hero {
                                        s.air = JUMP_GRACE + 1;
                                        s.early = None;
                                    }
                                } else if hero && t.side {
                                    s.early = Some((*height, JUMP_GRACE));
                                }
                            } else if mobile {
                                w.hop(i, *height);
                            }
                        }
                        _ => {}
                    }
                    visual = true;
                }
                match effect {
                    Effect::Count(c, op, v) => {
                        let value = match op {
                            CountOp::Add => s.values[*c].saturating_add(*v),
                            CountOp::Set => *v,
                        };
                        s.values[*c] = value.clamp(-MAX_COUNT, MAX_COUNT);
                        hud = true;
                    }
                    Effect::Say(text, ms, who, voice) => {
                        let heard = voice.map(usize::from);
                        let voice = heard.and_then(|v| self.voices[v].clone());
                        // Le texte reste au moins le temps que sa voix le dise.
                        let ms = match &voice {
                            Some(v) if *ms != 0 => (*ms).max(v.ms()),
                            _ => *ms,
                        };
                        // Ils peuvent le dire à plusieurs ; le texte vient au-dessus du premier.
                        let speakers: Vec<usize> = (who.map_or(&[][..], |sel| t.targets(sel, it)))
                            .iter()
                            .copied()
                            .filter(|&i| s.bodies[i].visible && !s.bodies[i].idle)
                            .collect();
                        if let Some(sound) = heard
                            && self.cues.len() < MAX_SOUND_CUES
                        {
                            self.cues.push(SoundCue {
                                sound: t.sounds[sound].clone(),
                                at: speakers.first().map(|&i| s.bodies[i].center_m()),
                                step: k,
                            });
                        }
                        if !speakers.is_empty() {
                            let line = Arc::new(match voice {
                                Some(voice) => Line::voiced(text, voice),
                                None => Line::new(text, (ms != 0).then_some(ms)),
                            });
                            for &i in &speakers {
                                s.bodies[i].esprit.say(line.clone());
                            }
                        }
                        s.message = Some(Message {
                            text: text.clone(),
                            until: (ms != 0).then(|| k + steps_of(ms)),
                            who: speakers.first().copied(),
                        });
                        hud = true;
                    }
                    Effect::End(win, text) => {
                        s.ended = Some(Ending {
                            win: *win,
                            text: text.clone(),
                        });
                        hud = true;
                        break 'firings;
                    }
                    Effect::Restart => {
                        restart = true;
                        break 'firings;
                    }
                    _ => {}
                }
            }
        }
        if restart {
            self.restart();
            return;
        }

        // 5. Les conditions des compteurs, pour le pas suivant.
        if s.ended.is_none() {
            for (r, rule) in t.rules.iter().enumerate() {
                if let Trigger::Counter {
                    counter,
                    cmp,
                    value,
                } = rule.trigger
                {
                    let now = cmp.test(s.values[counter], value);
                    if now && !s.was[r] {
                        s.pending.push(r);
                    }
                    s.was[r] = now;
                }
            }
        }
        if let Some(Message {
            until: Some(until), ..
        }) = s.message
            && until <= k
        {
            s.message = None;
            hud = true;
        }
        s.step += 1;
        if visual {
            self.revision += 1;
        }
        if hud {
            self.hud_revision += 1;
        }
    }

    /// La partie est finie : chacun termine son geste et s'arrête de marcher. Rien d'autre ne change.
    fn settle(&mut self) {
        let acting = self.acting();
        let visual = live_all(&self.tables, &mut self.state, true);
        self.revision += u64::from(visual);
        self.hud_revision += u64::from(acting && !self.acting());
    }

    /// Quelqu'un fait-il un geste en ce moment ? À la fin de la partie, on attend qu'il ait fini avant
    /// de montrer l'écran de fin.
    pub fn acting(&self) -> bool {
        (self.state.bodies.iter()).any(|b| b.visible && !b.idle && b.pose.acting())
    }

    /// Pas joués depuis le départ (ou depuis « recommencer »).
    pub fn steps(&self) -> u64 {
        self.state.step
    }

    pub fn bodies(&self) -> &[Body] {
        &self.state.bodies
    }

    pub fn body(&self, id: ObjectId) -> Option<&Body> {
        self.state.bodies.iter().find(|b| b.object.id == id)
    }

    pub fn hero(&self) -> Option<&Body> {
        self.tables.hero.map(|i| &self.state.bodies[i])
    }

    /// Le héros est-il posé ? Sans pesanteur, il l'est toujours.
    pub fn hero_rests(&self) -> bool {
        self.tables.gravity.is_none_or(|g| g == 0) || self.hero().is_some_and(|h| h.grounded)
    }

    /// Comment on marche dans ce jeu (14q-4). `None` : comme avant.
    pub fn gait(&self) -> Option<Gait> {
        self.tables.gait
    }

    /// Le corps n° `i` marche-t-il juste (14q-4) : le héros, ce qui se conduit tout seul, ce qui a des jambes ?
    pub(crate) fn strides(&self, i: usize) -> bool {
        let (t, b) = (&self.tables, &self.state.bodies[i]);
        let goes = t.hero == Some(i) || t.walkers[i] || b.object.life.is_some();
        // Avec la physique mais sans gravité, il vole : il ne pose pas ses pieds.
        goes && b.visible && !b.idle && b.tilt.is_none() && t.gravity != Some(0)
    }

    /// Le corps n° `i` est-il un sol ou un mur de la carte ? Le doigt passe au travers, et la carte se
    /// dessine à part ([`crate::MapView`]).
    pub(crate) fn is_wall(&self, i: usize) -> bool {
        (self.tables.walls..self.tables.first_copy).contains(&i)
    }

    /// Y a-t-il une physique, donc un sol à chercher ?
    pub(crate) fn falls(&self) -> bool {
        self.world.is_some()
    }

    pub(crate) fn aloft(&self, i: usize) -> bool {
        aloft(&self.tables, i, &self.state.bodies[i])
    }

    /// La hauteur du sol sous ce point (en mètres), en cherchant vers le bas sur cette distance. Sans
    /// physique, il n'y a pas de sol à connaître.
    pub(crate) fn floor_under(&self, from: Vec3, reach: f32) -> Option<f32> {
        self.world.as_ref()?.floor_under(from, reach)
    }

    /// Le numéro du héros parmi les corps.
    pub fn hero_index(&self) -> Option<usize> {
        self.tables.hero
    }

    /// Les compteurs et leur valeur actuelle.
    pub fn counters(&self) -> impl Iterator<Item = (&Counter, i64)> {
        self.tables
            .counters
            .iter()
            .zip(self.state.values.iter().copied())
    }

    /// La valeur d'un compteur, d'après son numéro.
    pub fn value(&self, id: u8) -> Option<i64> {
        self.counters().find(|(c, _)| c.id == id).map(|(_, v)| v)
    }

    /// Le texte affiché en ce moment.
    pub fn message(&self) -> Option<&str> {
        self.state.message.as_ref().map(|m| &*m.text)
    }

    /// Qui dit le texte affiché (14q-2), s'il est toujours là.
    pub fn speaker(&self) -> Option<&Body> {
        let who = self.state.message.as_ref()?.who?;
        (self.state.bodies.get(who)).filter(|b| b.visible && !b.idle)
    }

    /// Les voix que les règles font entendre (14q-2), à faire écouter avec [`Play::hear`].
    pub fn voices(&self) -> impl Iterator<Item = &str> {
        let t = &self.tables;
        let said = |n: usize| {
            (t.rules.iter().flat_map(|r| &r.effects))
                .any(|e| matches!(e, Effect::Say(.., Some(v)) if usize::from(*v) == n))
        };
        (t.sounds.iter().enumerate())
            .filter(move |(n, _)| said(*n))
            .map(|(_, key)| key.as_str())
    }

    /// Fait écouter cette voix : la bouche la suivra. Sans cela, elle suit le texte.
    pub fn hear(&mut self, key: &str, voice: Voice) {
        if let Some(n) = self.tables.sounds.iter().position(|k| k == key) {
            self.voices[n] = Some(Arc::new(voice));
        }
    }

    pub fn ending(&self) -> Option<&Ending> {
        self.state.ended.as_ref()
    }

    /// Les sons joués depuis le dernier appel (14j), dans l'ordre.
    pub fn take_sounds(&mut self) -> Vec<SoundCue> {
        std::mem::take(&mut self.cues)
    }

    /// La musique de fond en ce moment (sa clé), s'il y en a une.
    pub fn music(&self) -> Option<&str> {
        self.state
            .music
            .map(|m| self.tables.sounds[usize::from(m)].as_str())
    }

    /// Un pas a dû laisser des actions de côté (trop d'objets visés à la fois).
    pub fn overloaded(&self) -> bool {
        self.state.overloaded
    }

    /// Change chaque fois qu'un objet bouge, change de couleur, apparaît ou disparaît.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Change chaque fois qu'un compteur, le texte ou la fin de partie change.
    pub fn hud_revision(&self) -> u64 {
        self.hud_revision
    }

    /// Une empreinte de l'état de la partie (objets, compteurs, pas, fin) : deux parties
    /// identiques ont la même, sur n'importe quel appareil.
    pub fn fingerprint(&self) -> u64 {
        // FNV-1a, sur 64 bits.
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        let mut eat = |v: i64| {
            for byte in v.to_le_bytes() {
                h ^= u64::from(byte);
                h = h.wrapping_mul(0x0100_0000_01b3);
            }
        };
        let s = &self.state;
        eat(s.step as i64);
        for b in &s.bodies {
            eat(b.position.x);
            eat(b.position.y);
            eat(b.position.z);
            eat(b.yaw);
            eat(i64::from(u32::from_le_bytes([
                b.color[0], b.color[1], b.color[2], 0,
            ])));
            eat(i64::from(b.visible));
            if let Some(tilt) = b.tilt {
                for v in tilt {
                    eat(i64::from(v));
                }
            }
        }
        for v in &s.values {
            eat(*v);
        }
        if self.tables.lucky {
            eat(s.luck.state() as i64);
        }
        eat(match &s.ended {
            None => 0,
            Some(e) if e.win => 1,
            Some(_) => 2,
        });
        h
    }
}

/// Une place dans la zone permise (500 m sur chaque axe).
fn within(p: I64Vec3) -> I64Vec3 {
    p.clamp(I64Vec3::splat(-LIMIT), I64Vec3::splat(LIMIT))
}

/// Un corps que les autres peuvent regarder (14q-2) : son numéro, et où sont ses yeux.
type Eyes = (usize, DVec3);

/// Où sont les yeux d'un corps, en 1/60 de mm.
fn eyes(b: &Body) -> DVec3 {
    b.position.as_dvec3() + DVec3::Y * (0.92 * (i64::from(b.object.size.y) * FINE) as f64)
}

/// Fait vivre tout le monde, d'un pas. Renvoie si quelque chose de visible a changé.
fn live_all(t: &Tables, s: &mut State, over: bool) -> bool {
    let at = |i: usize| {
        let b = &s.bodies[i];
        (b.visible && !b.idle).then(|| (i, eyes(b)))
    };
    let hero = t.hero.and_then(at);
    let speaker = (s.message.as_ref()).and_then(|m| m.who).and_then(at);
    let mut visual = false;
    for (i, b) in s.bodies.iter_mut().enumerate() {
        // On regarde le héros ; lui regarde celui qui parle.
        let other = hero.filter(|h| h.0 != i).or(speaker.filter(|s| s.0 != i));
        visual |= live(t, i, b, other, over) && b.visible;
    }
    visual
}

/// Où est l'autre, vu des yeux de ce corps : voir [`Around::other`].
fn toward(b: &Body, (_, other): Eyes) -> Option<([i32; 2], i32)> {
    let tall = (i64::from(b.object.size.y) * FINE) as f64;
    let d = other - eyes(b);
    let flat = (d.x * d.x + d.z * d.z).sqrt();
    let away = (d.length() / tall * 100.0).min(1e6) as i32;
    // Trop loin, ou pile au-dessus : inutile de chercher plus.
    if away > 400 || flat < 0.05 * tall || b.tilt.is_some() {
        return None;
    }
    let degrees = |angle: f64| (angle.to_degrees() * f64::from(DEGREE)).round() as i32;
    let turn = 360 * DEGREE;
    let aside = degrees(d.x.atan2(d.z) - yaw_radians(b.yaw)).rem_euclid(turn);
    let aside = if aside > turn / 2 {
        aside - turn
    } else {
        aside
    };
    Some(([aside, degrees((-d.y).atan2(flat))], away))
}

/// Est-il en l'air ? Seulement s'il marche, et si quelque chose le fait retomber.
fn aloft(t: &Tables, i: usize, b: &Body) -> bool {
    t.walkers[i] && !b.grounded && t.gravity.is_some_and(|g| g > 0)
}

/// Fait avancer la pose d'un corps (14p-4) et son visage (14q-2). `other` : celui qu'il peut regarder. `over` : la partie est finie, plus personne n'avance. Renvoie si
/// elle a changé.
fn live(t: &Tables, i: usize, b: &mut Body, other: Option<Eyes>, over: bool) -> bool {
    if b.idle {
        return false;
    }
    // Un personnage à squelette a son propre réglage (14q) : il bouge même dans une partie d'avant.
    let life = b.object.life.as_ref();
    let motion = (t.lively || life.is_some()).then(|| Motion {
        went: if over { I64Vec3::ZERO } else { b.went() },
        yaw: b.yaw,
        height: i64::from(b.object.size.y) * FINE,
        aloft: aloft(t, i, b),
        rising: b.rise > 0,
        real: life.is_some(),
        looping: matches!(life, Some(Life::Clip(_))) && !over,
        strides: t.gait.is_some().then(|| b.climb.grade()),
    });
    let before = b.pose;
    b.pose.advance(motion.as_ref(), over);
    if b.object.life.is_some() {
        let around = Around {
            mood: b.object.mood,
            alive: b.object.alive,
            other: other.filter(|_| b.object.alive).and_then(|o| toward(b, o)),
            over,
            down: b.pose.down(),
            seed: i as u32,
        };
        b.esprit.advance(&mut b.pose.visage, &around);
    }
    b.pose != before
}

/// Un corps avance d'un pas sans que rien ne l'arrête : sans physique, tous les corps ; avec elle,
/// les plateformes et les fantômes. Renvoie si quelque chose a changé.
fn glide(t: &Tables, s: &mut State, i: usize, hero_move: I64Vec3, way: Way) -> bool {
    if s.bodies[i].idle {
        return false;
    }
    let hero = t.hero == Some(i);
    let pace = steer::pace(&s.bodies, i, way);
    let b = &mut s.bodies[i];
    let aim = if hero { hero_move } else { pace.step };
    let own = if t.smooth() && (hero || pace.speed > 0) {
        let top = if hero { t.hero_speed } else { pace.speed };
        steer::ease(&mut b.pace, pace.brake(aim), top)
    } else {
        aim
    };
    let d = b.velocity.as_i64vec3() + own;
    let mut changed = false;
    if d != I64Vec3::ZERO {
        b.position = within(b.position + d);
        changed = true;
    }
    if pace.arrived {
        steer::turn_back(b);
    }
    if if hero { t.hero_turns } else { pace.turn } {
        changed |= b.face(aim, t);
    } else {
        changed |= b.whirl();
    }
    changed
}

/// Les étapes 1 et 2 avec la physique : ce qui marche (contre les obstacles), les plateformes,
/// puis un pas de Rapier. Renvoie si quelque chose a bougé, et les corps que les marcheurs ont
/// heurtés.
fn physics_step(
    t: &Tables,
    s: &mut State,
    world: &mut World,
    hero_move: I64Vec3,
) -> (bool, Vec<(usize, usize)>) {
    let mut visual = false;
    let mut hits = Vec::new();
    // Ce qui porte (14p-3) avance d'abord : ce qui marche dessus sait de combien.
    let before: Vec<I64Vec3> = if t.carries {
        s.bodies.iter().map(|b| b.position).collect()
    } else {
        Vec::new()
    };
    let mut rides: Option<Vec<I64Vec3>> = None;
    let n = s.bodies.len();
    let turns = if t.carries { 2 * n } else { n };
    for i in 0..turns {
        if i == n {
            let went = s.bodies.iter().zip(&before);
            rides = Some(went.map(|(b, from)| b.position - *from).collect());
        }
        if t.carries && t.walkers[i % n] != (i >= n) {
            continue;
        }
        let i = i % n;
        if world.is_mobile(i) {
            // Un objet mobile qui poursuit ou fuit roule dans cette direction ; il tombe toujours.
            if s.bodies[i].steer.is_some() && s.bodies[i].visible {
                let pace = steer::pace(&s.bodies, i, Way::Ground);
                if pace.step != I64Vec3::ZERO {
                    world.launch(i, pace.step.as_dvec3());
                }
                if pace.arrived {
                    steer::turn_back(&mut s.bodies[i]);
                }
            }
        } else if t.walkers[i] {
            visual |= walk(t, s, world, i, hero_move, rides.as_deref(), &mut hits);
        } else if glide(t, s, i, hero_move, Way::Fly) {
            visual = true;
            world.drive(i, &s.bodies[i]);
        }
    }
    world.step();
    visual |= world.read(&mut s.bodies);
    (visual, hits)
}

/// Un corps qui marche (le héros, un poursuivant) fait un pas contre les obstacles. Ajoute à `hits`
/// ce qu'il a heurté ; renvoie s'il a bougé.
fn walk(
    t: &Tables,
    s: &mut State,
    world: &mut World,
    i: usize,
    hero_move: I64Vec3,
    rides: Option<&[I64Vec3]>,
    hits: &mut Vec<(usize, usize)>,
) -> bool {
    let hero = t.hero == Some(i);
    if !hero && !s.bodies[i].visible {
        return false;
    }
    let pace = steer::pace(&s.bodies, i, Way::Ground);
    let aim = if hero { hero_move } else { pace.step };
    let own = if t.smooth() {
        let top = if hero { t.hero_speed } else { pace.speed };
        let way = s.bodies[i].climb.slows(pace.brake(aim));
        steer::ease(&mut s.bodies[i].pace, way, top)
    } else {
        aim
    };
    // Un poursuivant qui avance s'écarte des autres, d'au plus un pas.
    let aside = if hero || own == I64Vec3::ZERO {
        I64Vec3::ZERO
    } else {
        steer::apart(&s.bodies, &t.foes, i, pace.speed)
    };
    let b = &mut s.bodies[i];
    // La gravité, en µm/s par pas.
    b.rise -= i64::from(t.gravity.unwrap_or(0)) * 1000 / STEPS_PER_SECOND as i64;
    let v = b.velocity.as_dvec3();
    // En l'air, le héros garde l'élan de la plateforme qu'il a quittée (14p-3).
    let drift = if hero && !b.grounded {
        s.drift
    } else {
        I64Vec3::ZERO
    };
    let wanted = DVec3::new(
        (own.x + aside.x + drift.x) as f64 + v.x,
        own.y as f64 + b.rise as f64 / 1000.0 + v.y,
        (own.z + aside.z + drift.z) as f64 + v.z,
    );
    let mut step = world.walk(i, b, wanted, rides);
    if drift != I64Vec3::ZERO && step.carried.with_y(0) == drift {
        // Il retombe sur la plateforme d'où il vient : son élan l'a déjà fait avancer avec elle.
        step.carried = step.carried.with_x(0).with_z(0);
    }
    let mut changed = false;
    if step.moved + step.carried != I64Vec3::ZERO {
        b.position = within(b.position + step.moved + step.carried);
        b.from += step.carried;
        changed = true;
    }
    // Arrivé au bout, ou arrêté par un obstacle (moins de la moitié du pas) : demi-tour.
    let blocked = own != I64Vec3::ZERO && {
        let went = (step.moved.x * own.x + step.moved.z * own.z) as f64;
        went * 2.0 < (own.x * own.x + own.z * own.z) as f64
    };
    if pace.arrived || blocked {
        steer::turn_back(b);
    }
    if blocked {
        // Un mur coupe son élan.
        b.pace = step.moved.with_y(0);
    }
    if if hero { t.hero_turns } else { pace.turn } {
        // Coincé entre deux murs, un aller-retour ne tournoie pas sur place.
        if !(blocked && matches!(b.steer, Some(Steer::Patrol { .. }))) {
            changed |= b.face(aim, t);
        }
    } else {
        changed |= b.whirl();
    }
    if t.gait.is_some() {
        b.climb.step(step.moved, b.grounded && step.grounded);
    }
    b.grounded = step.grounded;
    let stopped = if t.carries {
        step.ceiling
    } else {
        // Les jeux vus de biais gardent la mesure d'origine : un mur contre lequel il court peut la
        // tromper (il l'abaisse de quelques centièmes de millimètre) et couper son saut.
        (step.moved.y as f64) < wanted.y - 1.0
    };
    if (b.grounded && b.rise < 0) || (b.rise > 0 && stopped) {
        // Posé, ou la tête a heurté un plafond.
        b.rise = 0;
    }
    if hero {
        if let Some(ground) = step.ground {
            let went = rides.map_or(I64Vec3::ZERO, |r| r[ground]);
            s.drift = I64Vec3::new(went.x, 0, if t.side { 0 } else { went.z });
        }
        if b.grounded {
            s.air = 0;
            if let Some((height, _)) = s.early.take() {
                b.take_off(t.gravity.unwrap_or(0), height);
                s.air = JUMP_GRACE + 1;
            }
        } else {
            s.air = s.air.saturating_add(1);
            s.early = (s.early).and_then(|(h, left)| (left > 1).then_some((h, left - 1)));
        }
    }
    world.drive(i, b);
    if t.watched[i] && b.visible {
        for j in step.hit {
            if j != i && t.watched[j] && s.bodies[j].visible {
                hits.push((i.min(j), i.max(j)));
            }
        }
    }
    changed
}

/// Met à jour les contacts et renvoie ceux qui commencent (paires de corps, la plus petite
/// d'abord, rangées). Un objet caché ne touche rien.
fn touches(t: &Tables, s: &mut State) -> Vec<(usize, usize)> {
    let mut feet: Vec<(usize, Footprint)> = s
        .bodies
        .iter()
        .enumerate()
        .filter(|(i, b)| t.watched[*i] && b.visible)
        .map(|(i, b)| (i, Footprint::of(b)))
        .collect();
    if feet.len() < 2 {
        s.contacts.clear();
        return Vec::new();
    }
    // Balayage le long de X : on ne compare que des objets dont les étendues se croisent.
    feet.sort_by(|a, b| {
        a.1.x_range()
            .0
            .total_cmp(&b.1.x_range().0)
            .then(a.0.cmp(&b.0))
    });
    let mut now = BTreeSet::new();
    for (n, (i, a)) in feet.iter().enumerate() {
        let right = a.x_range().1;
        for (j, b) in &feet[n + 1..] {
            if b.x_range().0 >= right {
                break;
            }
            if a.overlaps(b) {
                now.insert((*i.min(j), *i.max(j)));
            }
        }
    }
    let fresh = now.difference(&s.contacts).copied().collect();
    s.contacts = now;
    fresh
}
