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

mod physics;
#[cfg(test)]
mod physics_tests;
mod rules;
mod shape;
mod steer;
#[cfg(test)]
mod steer_tests;
#[cfg(test)]
mod tests;
mod view;

pub use rules::{
    Action, Compare, CountOp, Counter, EARTH_GRAVITY, Hero, MAX_ACTIONS, MAX_COUNT,
    MAX_COUNTER_NAME_CHARS, MAX_COUNTERS, MAX_GRAVITY, MAX_HERO_SPEED, MAX_JUMP_MM, MAX_MOBILE,
    MAX_PACE, MAX_RANGE_MM, MAX_RULES, MAX_SPIN, MAX_TEXT_CHARS, MAX_TIMER_MS, MAX_VELOCITY,
    MAX_WALKERS, MIN_HERO_SPEED, MIN_JUMP_MM, MIN_PACE, MIN_RANGE_MM, MIN_TIMER_MS, Physics,
    PlaySetup, Rule, RuleError, RuleProblem, Target, When, sound_key_ok,
};
pub use view::PlayView;

use std::collections::{BTreeMap, BTreeSet};

use engine_core::camera::Ray;
use glam::{DVec2, DVec3, I64Vec3, IVec3, Mat4, Quat, Vec3};

use crate::editor::{MAX_POSITION_MM, Object, ObjectId, SceneDoc, hit_placed};
use physics::World;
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
const FULL_TURN: i64 = 360 * FINE;
const LIMIT: i64 = MAX_POSITION_MM as i64 * FINE;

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
}

impl Body {
    fn new(object: &Object, group: Option<u16>) -> Self {
        Self {
            object: object.clone(),
            position: object.position.as_i64vec3() * FINE,
            yaw: i64::from(object.yaw) * FINE,
            color: object.color,
            visible: true,
            velocity: IVec3::ZERO,
            spin: 0,
            tilt: None,
            group,
            steer: None,
            rise: 0,
            grounded: false,
        }
    }

    /// Se tourne vers où il va, d'un cran. Renvoie `true` si son angle a changé.
    fn face(&mut self, way: I64Vec3) -> bool {
        let yaw = turned(self.yaw, way);
        std::mem::replace(&mut self.yaw, yaw) != yaw
    }

    /// Tourne sur lui-même, d'un pas. Renvoie `true` si son angle a changé.
    fn whirl(&mut self) -> bool {
        self.yaw = (self.yaw + i64::from(self.spin)).rem_euclid(FULL_TURN);
        self.spin != 0
    }

    /// Position (le milieu du dessous) en mètres.
    pub fn position_m(&self) -> Vec3 {
        (self.position.as_dvec3() / (FINE as f64 * 1000.0)).as_vec3()
    }

    /// Le milieu de l'objet, en mètres (ce que la caméra suit).
    pub fn center_m(&self) -> Vec3 {
        self.position_m() + Vec3::new(0.0, self.object.size_m().y * 0.5, 0.0)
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
    It,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Trigger {
    Start,
    Every(u32),
    After(u32),
    Button,
    Tap(Sel),
    Touch(Sel, Sel),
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
    Color(Sel, [u8; 3]),
    Count(usize, CountOp, i64),
    Say(String, u32),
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
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Compiled {
    trigger: Trigger,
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
    /// Le déplacement du héros par pas, pour chaque position de la manette.
    moves: [I64Vec3; 9],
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
    /// Les clés des sons que les règles jouent (14j), rangées.
    sounds: Vec<String>,
}

impl Tables {
    fn member(&self, bodies: &[Body], sel: Sel, i: usize, it: Option<usize>) -> bool {
        match sel {
            Sel::Body(b) => b == i,
            Sel::Group(g) => bodies[i].group == Some(g),
            Sel::It => it == Some(i),
        }
    }

    fn targets(&self, sel: Sel, it: Option<usize>) -> &[usize] {
        match sel {
            Sel::Body(b) => &self.indices[b..=b],
            Sel::Group(g) => &self.groups[usize::from(g)],
            Sel::It => it.map_or(&[], |i| &self.indices[i..=i]),
        }
    }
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
    message: Option<(String, Option<u64>)>,
    ended: Option<Ending>,
    overloaded: bool,
    /// La musique de fond (n° dans `Tables::sounds`).
    music: Option<u16>,
}

impl State {
    fn initial(t: &Tables) -> Self {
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
    revision: u64,
    hud_revision: u64,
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
fn hero_moves(speed: i32, camera_yaw_deg: i32) -> [I64Vec3; 9] {
    let (sin, cos) = f64::from(camera_yaw_deg.rem_euclid(360))
        .to_radians()
        .sin_cos();
    // Vus de dessus (x, z) : la droite de l'écran et le fond de l'écran.
    let right = DVec2::new(cos, -sin);
    let forward = DVec2::new(-sin, -cos);
    let mut moves = [I64Vec3::ZERO; 9];
    for dx in -1i8..=1 {
        for dy in -1i8..=1 {
            let mut d = right * f64::from(dx) + forward * f64::from(dy);
            if dx != 0 && dy != 0 {
                d *= std::f64::consts::FRAC_1_SQRT_2;
            }
            let m = (d * f64::from(speed)).round();
            moves[move_index(dx, dy)] = I64Vec3::new(m.x as i64, 0, m.y as i64);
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
        setup.validate(doc)?;
        let objects = doc.objects();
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
        let start: Vec<Body> = objects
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
        // Les objets du document sont rangés par identifiant.
        let index_of = |id: ObjectId| objects.binary_search_by_key(&id, |o| o.id).ok();
        let hero = setup.hero.and_then(|h| index_of(h.object));
        let sel = |t: &Target| -> Sel {
            match t {
                Target::Object(id) => Sel::Body(index_of(*id).unwrap_or_default()),
                Target::Group(g) => Sel::Group(names.get(g.as_str()).copied().unwrap_or_default()),
                Target::Hero => Sel::Body(hero.unwrap_or_default()),
                Target::It => Sel::It,
            }
        };
        // Les sons que les règles jouent, chacun une fois, rangés.
        let sounds: Vec<String> = setup
            .rules
            .iter()
            .flat_map(|r| &r.actions)
            .filter_map(|a| match a {
                Action::Sound { sound, .. } | Action::Music(Some(sound)) => Some(sound.clone()),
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
                    When::Every { ms } => Trigger::Every(*ms),
                    When::After { ms } => Trigger::After(*ms),
                    When::Button => Trigger::Button,
                    When::Tap { target } => Trigger::Tap(sel(target)),
                    When::Touch { a, b } => Trigger::Touch(sel(a), sel(b)),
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
                effects: r
                    .actions
                    .iter()
                    .map(|a| match a {
                        Action::Hide(t) => Effect::Hide(sel(t)),
                        Action::Show(t) => Effect::Show(sel(t)),
                        Action::Move { target, velocity } => Effect::Move(sel(target), *velocity),
                        Action::Spin { target, speed } => Effect::Spin(sel(target), *speed),
                        Action::Return(t) => Effect::Return(sel(t)),
                        Action::Color { target, color } => Effect::Color(sel(target), *color),
                        Action::Count {
                            counter: c,
                            op,
                            value,
                        } => Effect::Count(counter(*c), *op, *value),
                        Action::Say { text, ms } => Effect::Say(text.clone(), *ms),
                        Action::End { win, text } => Effect::End(*win, text.clone()),
                        Action::Restart => Effect::Restart,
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
                    })
                    .collect(),
            })
            .collect();
        let mut tables = Tables {
            counters: setup.counters.clone(),
            indices: (0..start.len()).collect(),
            watched: vec![false; start.len()],
            start,
            groups,
            hero,
            hero_turns: setup.hero.is_some_and(|h| h.turn),
            moves: hero_moves(setup.hero.map_or(0, |h| h.speed), camera_yaw_deg),
            rules,
            gravity: setup.physics.map(|p| p.gravity),
            movable: Vec::new(),
            walkers: objects
                .iter()
                .enumerate()
                .map(|(i, o)| setup.physics.is_some() && (hero == Some(i) || setup.walks(o)))
                .collect(),
            foes: Vec::new(),
            round: Vec::new(),
            sounds,
        };
        tables.foes = (0..objects.len())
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
        }
        tables.watched = watched;
        // Ce qu'une règle peut faire bouger : « celui-ci » est un objet de la cible du déclencheur
        // (`b` pour « quand a touche b », l'objet touché du doigt sinon).
        let mut movable = vec![false; tables.start.len()];
        let mut round = vec![false; tables.start.len()];
        for rule in &tables.rules {
            let it = match rule.trigger {
                Trigger::Touch(_, b) => Some(b),
                Trigger::Tap(t) => Some(t),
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
        let state = State::initial(&tables);
        let world = Self::world(&tables);
        Ok(Self {
            tables,
            state,
            world,
            input: (0, 0),
            presses: 0,
            taps: Vec::new(),
            cues: Vec::new(),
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
            .filter(|(_, b)| b.visible)
            .filter_map(|(i, b)| hit_placed(&b.object.kind, b.placement(), ray).map(|t| (i, t)))
            .min_by(|a, b| a.1.total_cmp(&b.1))?;
        if self.taps.len() < MAX_QUEUED {
            self.taps.push(i);
        }
        Some(self.state.bodies[i].object.id)
    }

    /// Le monde de Rapier au départ, si la physique est allumée.
    fn world(t: &Tables) -> Option<World> {
        t.gravity
            .map(|g| World::new(&t.start, &t.movable, &t.watched, &t.walkers, &t.round, g))
    }

    /// La physique est-elle allumée ?
    pub fn has_physics(&self) -> bool {
        self.world.is_some()
    }

    /// La partie repart du début (bouton « Rejouer », ou l'action « recommencer »).
    pub fn restart(&mut self) {
        self.state = State::initial(&self.tables);
        self.world = Self::world(&self.tables);
        self.presses = 0;
        self.taps.clear();
        self.revision += 1;
        self.hud_revision += 1;
    }

    /// Un pas fixe de la partie. Une partie finie ne bouge plus.
    pub fn step(&mut self) {
        if self.state.ended.is_some() {
            self.presses = 0;
            self.taps.clear();
            return;
        }
        let t = &self.tables;
        let s = &mut self.state;
        let k = s.step;
        let mut visual = false;
        let mut hud = false;

        // 1. Le héros et les objets lancés.
        let hero_move = t.moves[move_index(self.input.0, self.input.1)];
        let fresh = if let Some(world) = &mut self.world {
            // 1 et 2, avec la physique (14j).
            let (moved, hits) = physics_step(t, s, world, hero_move);
            visual |= moved;
            let mut now = world.touching(|i| t.watched[i] && s.bodies[i].visible);
            now.extend(hits);
            let fresh = now.difference(&s.contacts).copied().collect();
            s.contacts = now;
            fresh
        } else {
            for i in 0..s.bodies.len() {
                visual |= glide(t, s, i, hero_move, Way::Slide);
            }

            // 2. Les contacts qui commencent.
            touches(t, s)
        };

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
                        if t.member(&s.bodies, a, i, None) && t.member(&s.bodies, b, j, None) {
                            full |= !push(&mut firings, r, Some(j));
                        }
                        if t.member(&s.bodies, a, j, None) && t.member(&s.bodies, b, i, None) {
                            full |= !push(&mut firings, r, Some(i));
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
                let targets = match effect {
                    Effect::Hide(sel)
                    | Effect::Show(sel)
                    | Effect::Move(sel, _)
                    | Effect::Spin(sel, _)
                    | Effect::Return(sel)
                    | Effect::Color(sel, _)
                    | Effect::Jump(sel, _)
                    | Effect::Follow { sel, .. }
                    | Effect::Patrol { sel, .. } => t.targets(*sel, it),
                    _ => &[],
                };
                effects += targets.len().max(1);
                if effects > MAX_EFFECTS_PER_STEP {
                    s.overloaded = true;
                    break 'firings;
                }
                // Celui qu'on poursuit ou qu'on fuit (14p).
                let goal = match effect {
                    Effect::Follow { goal, .. } => t.targets(*goal, it).first().copied(),
                    _ => None,
                };
                for &i in targets {
                    let world = self.world.as_mut();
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
                            let from = t.start[i].position;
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
                            b.position = t.start[i].position;
                            b.yaw = t.start[i].yaw;
                            b.tilt = None;
                            b.rise = 0;
                            // Un aller-retour repart de sa place.
                            if let Some(Steer::Patrol { to, .. }) = &mut b.steer {
                                *to = 1;
                            }
                            if let Some(w) = w {
                                w.place(i, b);
                            }
                        }
                        (Effect::Color(_, c), _) => b.color = *c,
                        (Effect::Jump(_, height), Some(w)) => {
                            if t.walkers[i] {
                                if b.grounded {
                                    // La vitesse qui monte à cette hauteur : v² = 2 g h, plus
                                    // g·dt/2 pour le calcul pas à pas (sans quoi chaque saut
                                    // serait trop court de v·dt/2, 4 cm pour 1 m).
                                    let g = f64::from(t.gravity.unwrap_or(0));
                                    let up = (2.0 * g * f64::from(*height)).sqrt()
                                        + g / (2.0 * STEPS_PER_SECOND as f64);
                                    b.rise = (up * 1000.0).round() as i64;
                                    b.grounded = false;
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
                    Effect::Say(text, ms) => {
                        let until = (*ms != 0).then(|| k + steps_of(*ms));
                        s.message = Some((text.clone(), until));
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
        if let Some((_, Some(until))) = s.message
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
        self.state.message.as_ref().map(|(m, _)| m.as_str())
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

/// Un corps avance d'un pas sans que rien ne l'arrête : sans physique, tous les corps ; avec elle,
/// les plateformes et les fantômes. Renvoie si quelque chose a changé.
fn glide(t: &Tables, s: &mut State, i: usize, hero_move: I64Vec3, way: Way) -> bool {
    let hero = t.hero == Some(i);
    let pace = steer::pace(&s.bodies, i, way);
    let b = &mut s.bodies[i];
    let own = if hero { hero_move } else { pace.step };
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
        changed |= b.face(own);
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
    for i in 0..s.bodies.len() {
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
            visual |= walk(t, s, world, i, hero_move, &mut hits);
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
    hits: &mut Vec<(usize, usize)>,
) -> bool {
    let hero = t.hero == Some(i);
    if !hero && !s.bodies[i].visible {
        return false;
    }
    let pace = steer::pace(&s.bodies, i, Way::Ground);
    let own = if hero { hero_move } else { pace.step };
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
    let wanted = DVec3::new(
        (own.x + aside.x) as f64 + v.x,
        b.rise as f64 / 1000.0 + v.y,
        (own.z + aside.z) as f64 + v.z,
    );
    let step = world.walk(i, b, wanted);
    let mut changed = false;
    if step.moved != I64Vec3::ZERO {
        b.position = within(b.position + step.moved);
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
    if if hero { t.hero_turns } else { pace.turn } {
        // Coincé entre deux murs, un aller-retour ne tournoie pas sur place.
        if !(blocked && matches!(b.steer, Some(Steer::Patrol { .. }))) {
            changed |= b.face(own);
        }
    } else {
        changed |= b.whirl();
    }
    b.grounded = step.grounded;
    if (b.grounded && b.rise < 0) || (b.rise > 0 && (step.moved.y as f64) < wanted.y - 1.0) {
        // Posé, ou la tête a heurté un plafond.
        b.rise = 0;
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
