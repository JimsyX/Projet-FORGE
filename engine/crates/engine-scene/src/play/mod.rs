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

mod rules;
mod shape;
#[cfg(test)]
mod tests;
mod view;

pub use rules::{
    Action, Compare, CountOp, Counter, Hero, MAX_ACTIONS, MAX_COUNT, MAX_COUNTER_NAME_CHARS,
    MAX_COUNTERS, MAX_HERO_SPEED, MAX_RULES, MAX_SPIN, MAX_TEXT_CHARS, MAX_TIMER_MS, MAX_VELOCITY,
    MIN_HERO_SPEED, MIN_TIMER_MS, PlaySetup, Rule, RuleError, RuleProblem, Target, When,
};
pub use view::PlayView;

use std::collections::{BTreeMap, BTreeSet};

use engine_core::camera::Ray;
use glam::{DVec2, I64Vec3, IVec3, Mat4, Quat, Vec3};

use crate::editor::{MAX_POSITION_MM, Object, ObjectId, SceneDoc, hit_placed};
use shape::Footprint;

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
    group: Option<u16>,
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
            group,
        }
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
        Quat::from_rotation_y(yaw_radians(self.yaw) as f32)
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
    /// Le déplacement du héros par pas, pour chaque position de la manette.
    moves: [I64Vec3; 9],
    /// Les corps qu'une règle « touche » peut concerner.
    watched: Vec<bool>,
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
        }
    }
}

/// Une partie en cours.
#[derive(Debug)]
pub struct Play {
    tables: Tables,
    state: State,
    input: (i8, i8),
    presses: u8,
    taps: Vec<usize>,
    revision: u64,
    hud_revision: u64,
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
            moves: hero_moves(setup.hero.map_or(0, |h| h.speed), camera_yaw_deg),
            rules,
        };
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
        let state = State::initial(&tables);
        Ok(Self {
            tables,
            state,
            input: (0, 0),
            presses: 0,
            taps: Vec::new(),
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

    /// La partie repart du début (bouton « Rejouer », ou l'action « recommencer »).
    pub fn restart(&mut self) {
        self.state = State::initial(&self.tables);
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
        for (i, b) in s.bodies.iter_mut().enumerate() {
            let mut d = b.velocity.as_i64vec3();
            if t.hero == Some(i) {
                d += hero_move;
            }
            if d != I64Vec3::ZERO {
                b.position = (b.position + d).clamp(I64Vec3::splat(-LIMIT), I64Vec3::splat(LIMIT));
                visual = true;
            }
            if b.spin != 0 {
                b.yaw = (b.yaw + i64::from(b.spin)).rem_euclid(FULL_TURN);
                visual = true;
            }
        }

        // 2. Les contacts qui commencent.
        let fresh = touches(t, s);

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
                let targets = match effect {
                    Effect::Hide(sel)
                    | Effect::Show(sel)
                    | Effect::Move(sel, _)
                    | Effect::Spin(sel, _)
                    | Effect::Return(sel)
                    | Effect::Color(sel, _) => t.targets(*sel, it),
                    _ => &[],
                };
                effects += targets.len().max(1);
                if effects > MAX_EFFECTS_PER_STEP {
                    s.overloaded = true;
                    break 'firings;
                }
                for &i in targets {
                    let b = &mut s.bodies[i];
                    match effect {
                        Effect::Hide(_) => b.visible = false,
                        Effect::Show(_) => b.visible = true,
                        Effect::Move(_, v) => b.velocity = *v,
                        Effect::Spin(_, v) => b.spin = *v,
                        Effect::Return(_) => {
                            b.position = t.start[i].position;
                            b.yaw = t.start[i].yaw;
                        }
                        Effect::Color(_, c) => b.color = *c,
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
