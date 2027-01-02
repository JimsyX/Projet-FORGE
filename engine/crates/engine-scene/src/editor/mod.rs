//! L'éditeur de scène (14e) : ajouter, choisir, déplacer, tourner, agrandir, supprimer, annuler.
//!
//! > En clair : le doigt et la souris ne touchent jamais la scène directement. La page traduit
//! > les gestes en **ordres simples** (« choisis ce qui est sous ce point », « glisse jusque-là »,
//! > « fin du geste »), et l'éditeur les applique au [`SceneDoc`]. Chaque ordre est noté dans un
//! > **historique** : on peut toujours revenir en arrière. Un glissement entier ne compte que
//! > pour une étape. Les mêmes ordres donnent le même document, au doigt comme à la souris.
//!
//! Tous les calculs se font dans la scène (en mètres), jamais en points de l'écran : la taille
//! de l'écran ne change pas le résultat. Avec l'**aimantation**, les positions tombent sur une
//! grille de 10 cm, les angles sur des pas de 15° et les agrandissements sur des pas de 10 %.

mod doc;
mod pick;
mod view;

pub use doc::{
    BodyKind, DocError, Life, MAX_ASSET_KEY, MAX_BOUNCE, MAX_CLIP_CHARS, MAX_GROUP_CHARS,
    MAX_NAME_CHARS, MAX_OBJECTS, MAX_POSITION_MM, MAX_SIZE_MM, MIN_SIZE_MM, Object, ObjectId,
    ObjectKind, STAIR_MM, SceneDoc, srgb_to_linear, stairs,
};
pub use pick::{hit, hit_placed, pick};
pub(crate) use view::unit_fit;
pub use view::{AssetRig, AssetShape, AssetSource, EditorView, NoAssets};
pub(crate) use view::{Look, Paint, Placed, despawn, object_entities, pieces_of, treads};

use engine_core::camera::Ray;
use engine_map::{Map, MapError, MapOp};
use glam::{IVec3, Quat, Vec3};

/// Pas de la grille d'aimantation, en millimètres.
pub const GRID_MM: i32 = 100;
/// Pas des angles avec l'aimantation, en degrés.
pub const ANGLE_STEP: i32 = 15;
/// Nombre d'étapes gardées dans l'historique (les plus anciennes sont oubliées).
pub const MAX_HISTORY: usize = 500;
/// Décalage d'une copie par rapport à l'original, en millimètres.
pub const DUPLICATE_OFFSET_MM: i32 = 500;
/// Jusqu'où (en cases autour du milieu de la vue) chercher une place libre pour un nouvel objet.
const FREE_SPOT_RINGS: i64 = 6;

/// Ce que fait un glissement sur l'objet choisi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Tool {
    /// Le glisser sur le sol (à sa hauteur).
    #[default]
    Move,
    /// Le monter ou le descendre.
    Lift,
    /// Le tourner autour de l'axe vertical.
    Turn,
    /// L'agrandir ou le rapetisser (les proportions sont gardées).
    Resize,
}

impl Tool {
    pub fn id(self) -> &'static str {
        match self {
            Tool::Move => "move",
            Tool::Lift => "lift",
            Tool::Turn => "turn",
            Tool::Resize => "resize",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Some(match id {
            "move" => Tool::Move,
            "lift" => Tool::Lift,
            "turn" => Tool::Turn,
            "resize" => Tool::Resize,
            _ => return None,
        })
    }
}

/// Une étape de l'historique : pour chaque objet touché, son état avant et après ; de même pour la carte.
#[derive(Debug, Clone, PartialEq, Default)]
struct Change {
    objects: Vec<(ObjectId, Option<Object>, Option<Object>)>,
    map: Option<(Option<Map>, Option<Map>)>,
}

impl Change {
    fn objects(objects: Vec<(ObjectId, Option<Object>, Option<Object>)>) -> Self {
        Self { objects, map: None }
    }

    fn is_nothing(&self) -> bool {
        self.objects.iter().all(|(_, a, b)| a == b) && self.map.as_ref().is_none_or(|(a, b)| a == b)
    }
}

/// Un geste en cours sur un objet.
#[derive(Debug, Clone)]
struct Gesture {
    tool: Tool,
    start: Object,
    /// Les autres objets choisis, tels qu'ils étaient : ils suivent celui que l'on tient.
    others: Vec<Object>,
    /// Le point de la scène saisi au début (sur le plan du geste).
    anchor: Option<Vec3>,
    /// Le plan vertical du geste « hauteur » (perpendiculaire au regard).
    lift_normal: Vec3,
    /// Vu de côté (14p-3) : tous les gestes se font dans le plan debout, face à nous.
    upright: bool,
}

/// L'éditeur : le document, la sélection, l'historique et le geste en cours.
#[derive(Debug, Clone, Default)]
pub struct Editor {
    doc: SceneDoc,
    /// L'objet touché en dernier, dont on voit les propriétés.
    selection: Option<ObjectId>,
    /// Tous les objets choisis, lui compris, rangés par numéro.
    chosen: Vec<ObjectId>,
    snap: bool,
    undo: Vec<Change>,
    redo: Vec<Change>,
    gesture: Option<Gesture>,
    /// La carte d'avant le tracé en cours.
    drawing: Option<Option<Map>>,
    revision: u64,
    upright: bool,
}

/// Les couleurs données tour à tour aux nouvelles formes.
const PALETTE: [[u8; 3]; 6] = [
    [224, 122, 95],
    [61, 133, 198],
    [129, 178, 154],
    [242, 204, 143],
    [155, 120, 200],
    [200, 200, 205],
];

fn to_mm(m: f32) -> i32 {
    let mm = (m * 1000.0).round();
    if mm.is_finite() {
        mm.clamp(i32::MIN as f32, i32::MAX as f32) as i32
    } else {
        0
    }
}

fn snap_to(value: i32, step: i32) -> i32 {
    let step = i64::from(step);
    let v = i64::from(value);
    let r = (v + step.signum() * step / 2).div_euclid(step) * step;
    r.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

fn clamp_position(p: IVec3) -> IVec3 {
    p.clamp(
        IVec3::splat(-MAX_POSITION_MM),
        IVec3::splat(MAX_POSITION_MM),
    )
}

/// Angle d'un point du sol autour de `center`, dans le sens des rotations de l'objet (radians).
fn floor_angle(center: Vec3, point: Vec3) -> Option<f32> {
    let v = point - center;
    (v.x * v.x + v.z * v.z > 0.05 * 0.05).then(|| (-v.z).atan2(v.x))
}

/// Vu de côté : glisser d'un mètre vers la droite tourne un objet d'un quart de tour.
const UPRIGHT_TURN_PER_M: f32 = 90.0;

fn floor_distance(center: Vec3, point: Vec3) -> f32 {
    let v = point - center;
    (v.x * v.x + v.z * v.z).sqrt()
}

impl Editor {
    /// Un éditeur vide, aimantation activée.
    pub fn new() -> Self {
        Self {
            snap: true,
            ..Self::default()
        }
    }

    pub fn doc(&self) -> &SceneDoc {
        &self.doc
    }

    /// Change à chaque modification du document (même pendant un geste) : la vue s'en sert
    /// pour ne redessiner que lorsqu'il le faut.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn selection(&self) -> Option<ObjectId> {
        self.selection
    }

    /// Tous les objets choisis, rangés par numéro.
    pub fn chosen(&self) -> &[ObjectId] {
        &self.chosen
    }

    /// Cet objet et, s'il fait partie d'un ensemble, tous les autres.
    fn together(&self, id: ObjectId) -> Vec<ObjectId> {
        let set = self.doc.get(id).map_or(0, |o| o.set);
        (self.doc.objects().iter())
            .filter(|o| o.id == id || (set != 0 && o.set == set))
            .map(|o| o.id)
            .collect()
    }

    /// Choisit un objet et son ensemble (ou plus rien). Un identifiant inconnu ne choisit rien.
    pub fn select(&mut self, id: Option<ObjectId>) -> bool {
        self.finish();
        self.selection = id.filter(|id| self.doc.get(*id).is_some());
        self.chosen = self.selection.map_or(Vec::new(), |id| self.together(id));
        self.selection == id
    }

    /// Ajoute un objet et son ensemble à ceux déjà choisis, ou les en retire.
    pub fn toggle(&mut self, id: ObjectId) -> bool {
        self.finish();
        let family = self.together(id);
        if family.is_empty() {
            return false;
        }
        if self.chosen.contains(&id) {
            self.chosen.retain(|c| !family.contains(c));
            self.selection = self.chosen.last().copied();
        } else {
            self.chosen.extend(family);
            self.chosen.sort_unstable();
            self.chosen.dedup();
            self.selection = Some(id);
        }
        true
    }

    /// Lie les objets choisis en un ensemble, ou les sépare. Une seule étape de l'historique.
    pub fn bind(&mut self, on: bool) -> bool {
        self.finish();
        if on && self.chosen.len() < 2 {
            return false;
        }
        let set = if on { self.new_set() } else { 0 };
        let changes = (self.chosen.iter())
            .filter_map(|id| self.doc.get(*id))
            .map(|o| (o.id, Some(o.clone()), Some(Object { set, ..o.clone() })))
            .collect();
        self.record(Change::objects(changes))
    }

    /// Un numéro d'ensemble qui ne sert pas encore.
    fn new_set(&self) -> u32 {
        let last = self.doc.objects().iter().map(|o| o.set).max();
        last.unwrap_or(0).saturating_add(1)
    }

    /// Retire tous les objets choisis. Une seule étape de l'historique.
    pub fn remove_chosen(&mut self) -> bool {
        self.finish();
        let gone = (self.chosen.iter())
            .map(|id| (*id, self.doc.get(*id).cloned(), None))
            .collect();
        self.record(Change::objects(gone))
    }

    /// Copie tous les objets choisis, un peu à côté ; les copies d'un ensemble en forment un autre. Elles
    /// sont choisies à leur place. Une seule étape de l'historique.
    pub fn duplicate_chosen(&mut self) -> Result<bool, DocError> {
        self.finish();
        if self.doc.len() + self.chosen.len() > MAX_OBJECTS {
            return Err(DocError::TooManyObjects);
        }
        let originals: Vec<Object> = (self.chosen.iter())
            .filter_map(|id| self.doc.get(*id).cloned())
            .collect();
        let right = originals
            .iter()
            .all(|o| o.position.x + DUPLICATE_OFFSET_MM <= MAX_POSITION_MM);
        let by = if right { 1 } else { -1 } * DUPLICATE_OFFSET_MM;
        let free = self.new_set();
        let mut sets: Vec<u32> = Vec::new();
        let mut changes = Vec::new();
        let mut held = None;
        for mut copy in originals {
            let id = self.doc.allocate().ok_or(DocError::TooManyObjects)?;
            if Some(copy.id) == self.selection {
                held = Some(id);
            }
            if copy.set != 0 {
                let n = (sets.iter().position(|s| *s == copy.set)).unwrap_or_else(|| {
                    sets.push(copy.set);
                    sets.len() - 1
                });
                copy.set = free.saturating_add(n as u32);
            }
            copy.id = id;
            copy.position.x += by;
            copy.validate()?;
            changes.push((id, None, Some(copy)));
        }
        let copies = changes.iter().map(|(id, ..)| *id).collect();
        let done = self.record(Change::objects(changes));
        if done {
            (self.selection, self.chosen) = (held, copies);
        }
        Ok(done)
    }

    /// Applique un ordre à la carte. Tant que `more`, c'est un tracé en cours : le prochain ordre part de la
    /// carte d'avant lui, et l'ensemble ne fera qu'une étape de l'historique.
    pub fn draw_map(&mut self, op: MapOp, more: bool) -> Result<bool, MapError> {
        self.end();
        let before = match &self.drawing {
            Some(map) => map.clone(),
            None => self.doc.map().cloned(),
        };
        let next = match before.clone().unwrap_or_default().with(op) {
            Ok(next) => Some(next).filter(|m| !m.is_empty()),
            Err(e) => {
                // Un tracé refusé à la fin du geste ne laisse rien derrière lui.
                if !more {
                    self.cancel_map();
                }
                return Err(e);
            }
        };
        Ok(self.show_map(before, next, more))
    }

    /// Remplace toute la carte (une carte prête, ou aucune). Une étape de l'historique.
    pub fn set_map(&mut self, map: Option<Map>) -> bool {
        self.finish();
        let before = self.doc.map().cloned();
        self.show_map(before, map.filter(|m| !m.is_empty()), false)
    }

    fn show_map(&mut self, before: Option<Map>, next: Option<Map>, more: bool) -> bool {
        let moved = self.doc.map() != next.as_ref();
        if more {
            self.drawing = Some(before);
            if moved {
                self.doc.put_map(next);
                self.revision += 1;
            }
            return moved;
        }
        self.drawing = None;
        // Le même plan qu'avant le tracé : la vue doit y revenir, sans étape en plus.
        if before == next {
            if moved {
                self.doc.put_map(next);
                self.revision += 1;
            }
            return false;
        }
        self.record(Change {
            objects: Vec::new(),
            map: Some((before, next)),
        })
    }

    /// Un tracé de la carte est-il en cours ?
    pub fn drawing_map(&self) -> bool {
        self.drawing.is_some()
    }

    /// Abandonne le tracé en cours.
    pub fn cancel_map(&mut self) -> bool {
        let Some(before) = self.drawing.take() else {
            return false;
        };
        self.doc.put_map(before);
        self.revision += 1;
        true
    }

    pub fn snap(&self) -> bool {
        self.snap
    }

    pub fn set_snap(&mut self, on: bool) {
        self.snap = on;
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }

    /// Remplace tout le document (fichier ouvert, scène retrouvée) : l'historique repart à zéro.
    pub fn load(&mut self, doc: SceneDoc) {
        self.gesture = None;
        self.drawing = None;
        self.doc = doc;
        self.selection = None;
        self.chosen.clear();
        self.undo.clear();
        self.redo.clear();
        self.revision += 1;
    }

    fn apply(&mut self, change: &Change, forward: bool) {
        for (id, before, after) in &change.objects {
            let state = if forward { after } else { before };
            self.doc.put(*id, state.clone());
        }
        if let Some((before, after)) = &change.map {
            let state = if forward { after } else { before };
            self.doc.put_map(state.clone());
        }
        self.revision += 1;
        self.chosen.retain(|id| self.doc.get(*id).is_some());
        if self.selection.is_some_and(|id| self.doc.get(id).is_none()) {
            self.selection = self.chosen.last().copied();
        }
    }

    fn record(&mut self, change: Change) -> bool {
        if change.is_nothing() {
            return false;
        }
        self.apply(&change, true);
        self.note(change);
        true
    }

    /// Note une étape déjà faite.
    fn note(&mut self, change: Change) {
        self.undo.push(change);
        if self.undo.len() > MAX_HISTORY {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    /// Annule la dernière étape. Renvoie `false` s'il n'y en a pas.
    pub fn undo(&mut self) -> bool {
        self.finish();
        let Some(change) = self.undo.pop() else {
            return false;
        };
        self.apply(&change, false);
        self.redo.push(change);
        true
    }

    /// Refait la dernière étape annulée.
    pub fn redo(&mut self) -> bool {
        self.finish();
        let Some(change) = self.redo.pop() else {
            return false;
        };
        self.apply(&change, true);
        self.undo.push(change);
        true
    }

    /// La taille donnée par défaut à une nouvelle forme, en millimètres.
    pub fn default_size(kind: &ObjectKind) -> IVec3 {
        match kind {
            ObjectKind::Plane => IVec3::new(2000, MIN_SIZE_MM, 2000),
            ObjectKind::Cylinder => IVec3::new(800, 1000, 800),
            ObjectKind::Ramp => IVec3::new(1500, 900, 2700),
            // Six marches de 18 cm, profondes de 30 cm.
            ObjectKind::Stairs => IVec3::new(1500, 1080, 1800),
            _ => IVec3::splat(1000),
        }
    }

    /// Ajoute une forme posée en `position` (millimètres), à sa taille et sa couleur par défaut.
    /// Le nouvel objet est choisi.
    pub fn add(&mut self, kind: ObjectKind, position: IVec3) -> Result<ObjectId, DocError> {
        let size = Self::default_size(&kind);
        let color = match kind {
            ObjectKind::Asset { .. } => [255; 3],
            _ => PALETTE[self.doc.len() % PALETTE.len()],
        };
        let name = kind.label().to_string();
        self.add_object(Object {
            id: ObjectId(0),
            name,
            kind,
            position,
            yaw: 0,
            size,
            color,
            group: String::new(),
            body: BodyKind::Fixed,
            bounce: 0,
            matter: None,
            life: None,
            mood: None,
            alive: false,
            set: 0,
        })
    }

    /// Ajoute un objet complet (son identifiant est remplacé par un neuf). Il est choisi.
    pub fn add_object(&mut self, mut object: Object) -> Result<ObjectId, DocError> {
        self.finish();
        if self.doc.len() >= MAX_OBJECTS {
            return Err(DocError::TooManyObjects);
        }
        if self.snap {
            object.position = self.snapped(object.position);
        }
        object.position = clamp_position(object.position);
        object.validate()?;
        object.id = self.doc.allocate().ok_or(DocError::TooManyObjects)?;
        let id = object.id;
        self.record(Change::objects(vec![(id, None, Some(object))]));
        (self.selection, self.chosen) = (Some(id), vec![id]);
        Ok(id)
    }

    /// Remplace un objet par une nouvelle version (panneau des propriétés). Rien n'est noté si
    /// rien ne change.
    pub fn update(&mut self, object: Object) -> Result<(), DocError> {
        self.finish();
        let before = self
            .doc
            .get(object.id)
            .cloned()
            .ok_or(DocError::UnknownObject)?;
        object.validate()?;
        self.record(Change::objects(vec![(
            object.id,
            Some(before),
            Some(object),
        )]));
        Ok(())
    }

    /// Retire un objet.
    pub fn remove(&mut self, id: ObjectId) -> Result<(), DocError> {
        self.finish();
        let before = self.doc.get(id).cloned().ok_or(DocError::UnknownObject)?;
        self.record(Change::objects(vec![(id, Some(before), None)]));
        Ok(())
    }

    /// Copie un objet, un peu à côté. La copie est choisie.
    pub fn duplicate(&mut self, id: ObjectId) -> Result<ObjectId, DocError> {
        let mut copy = self.doc.get(id).cloned().ok_or(DocError::UnknownObject)?;
        let mut x = copy.position.x + DUPLICATE_OFFSET_MM;
        if x > MAX_POSITION_MM {
            x = copy.position.x - DUPLICATE_OFFSET_MM;
        }
        copy.position.x = x;
        copy.set = 0;
        self.add_object(copy)
    }

    fn snapped(&self, p: IVec3) -> IVec3 {
        IVec3::new(
            snap_to(p.x, GRID_MM),
            snap_to(p.y, GRID_MM),
            snap_to(p.z, GRID_MM),
        )
    }

    /// Commence un geste sur l'objet `id` avec l'outil voulu ; `ray` est le rayon sous le doigt.
    /// L'objet devient l'objet choisi. Renvoie `false` si l'objet n'existe pas.
    pub fn begin(&mut self, id: ObjectId, tool: Tool, ray: &Ray) -> bool {
        self.finish();
        let Some(start) = self.doc.get(id).cloned() else {
            return false;
        };
        // Un objet déjà choisi emmène tous les autres ; sinon, il est choisi avec son ensemble.
        if !self.chosen.contains(&id) {
            self.chosen = self.together(id);
        }
        self.selection = Some(id);
        let others = (self.chosen.iter())
            .filter(|c| **c != id)
            .filter_map(|c| self.doc.get(*c).cloned())
            .collect();
        let mut gesture = Gesture {
            others,
            tool,
            anchor: None,
            lift_normal: Vec3::new(-ray.direction.x, 0.0, -ray.direction.z)
                .try_normalize()
                .unwrap_or(Vec3::Z),
            upright: self.upright,
            start,
        };
        gesture.anchor = self.plane_hit(&gesture, ray);
        self.gesture = Some(gesture);
        true
    }

    /// Le point du plan du geste sous le rayon.
    fn plane_hit(&self, gesture: &Gesture, ray: &Ray) -> Option<Vec3> {
        let base = gesture.start.position_m();
        if gesture.upright {
            return ray.hit_plane(base, Vec3::Z);
        }
        match gesture.tool {
            Tool::Lift => {
                let through = gesture.anchor.unwrap_or(base);
                ray.hit_plane(through, gesture.lift_normal)
            }
            _ => ray.hit_horizontal(base.y),
        }
    }

    /// Suit le doigt pendant le geste. Renvoie `true` si l'objet a bougé.
    pub fn drag(&mut self, ray: &Ray) -> bool {
        let Some(mut gesture) = self.gesture.take() else {
            return false;
        };
        let moved = self.drag_with(&mut gesture, ray);
        self.gesture = Some(gesture);
        moved
    }

    fn drag_with(&mut self, gesture: &mut Gesture, ray: &Ray) -> bool {
        let Some(point) = self.plane_hit(gesture, ray) else {
            return false;
        };
        let Some(anchor) = gesture.anchor else {
            gesture.anchor = Some(point);
            return false;
        };
        let start = &gesture.start;
        let center = start.position_m();
        let mut next = start.clone();
        match gesture.tool {
            Tool::Move if gesture.upright => {
                let delta = point - anchor;
                let mut p = start.position + IVec3::new(to_mm(delta.x), to_mm(delta.y), 0);
                if self.snap {
                    p.x = snap_to(p.x, GRID_MM);
                    p.y = snap_to(p.y, GRID_MM);
                }
                // Pas sous le sol, sauf ce qui y était déjà (l'eau au fond d'un trou).
                p.y = p.y.max(start.position.y.min(0));
                next.position = clamp_position(p);
            }
            Tool::Move => {
                let delta = point - anchor;
                let mut p = start.position + IVec3::new(to_mm(delta.x), 0, to_mm(delta.z));
                if self.snap {
                    p.x = snap_to(p.x, GRID_MM);
                    p.z = snap_to(p.z, GRID_MM);
                }
                next.position = clamp_position(p);
            }
            Tool::Lift => {
                let mut y = start.position.y + to_mm(point.y - anchor.y);
                if self.snap {
                    y = snap_to(y, GRID_MM);
                }
                next.position.y = y.clamp(start.position.y.min(0), MAX_POSITION_MM);
            }
            Tool::Turn if gesture.upright => {
                let by = (point.x - anchor.x) * UPRIGHT_TURN_PER_M;
                let mut yaw = start.yaw + (by.round() as i32).clamp(-36_000, 36_000);
                if self.snap {
                    yaw = snap_to(yaw, ANGLE_STEP);
                }
                next.yaw = yaw.rem_euclid(360);
            }
            Tool::Turn => {
                let (Some(a0), Some(a)) = (floor_angle(center, anchor), floor_angle(center, point))
                else {
                    if floor_angle(center, anchor).is_none() {
                        gesture.anchor = Some(point);
                    }
                    return false;
                };
                let mut yaw = start.yaw + (a - a0).to_degrees().round() as i32;
                if self.snap {
                    yaw = snap_to(yaw, ANGLE_STEP);
                }
                next.yaw = yaw.rem_euclid(360);
            }
            Tool::Resize => {
                // Du milieu de l'objet : vu de dessus, ou de face si le plan est debout.
                let middle = center + Vec3::Y * (start.size.y as f32 / 2000.0);
                let reach = |p: Vec3| {
                    if gesture.upright {
                        (p - middle).truncate().length()
                    } else {
                        floor_distance(center, p)
                    }
                };
                let r0 = reach(anchor);
                if r0 < 0.05 {
                    gesture.anchor = Some(point);
                    return false;
                }
                let factor = reach(point) / r0;
                return self.preview_resize(gesture, factor);
            }
        }
        self.preview(gesture, next, 1.0)
    }

    /// Agrandit l'objet du geste en cours d'un facteur (pincement à deux doigts, molette).
    /// Le facteur est compté depuis le début du geste.
    pub fn resize_by(&mut self, factor: f32) -> bool {
        let Some(gesture) = self.gesture.take() else {
            return false;
        };
        let moved = self.preview_resize(&gesture, factor);
        self.gesture = Some(gesture);
        moved
    }

    fn preview_resize(&mut self, gesture: &Gesture, factor: f32) -> bool {
        if !factor.is_finite() || factor <= 0.0 {
            return false;
        }
        let step = if self.snap { 0.1 } else { 0.01 };
        let factor = ((factor / step).round() * step).max(step);
        let start = &gesture.start;
        // Les proportions sont gardées : le facteur est limité pour que chaque côté reste permis.
        let low = MIN_SIZE_MM as f32 / start.size.min_element() as f32;
        let high = MAX_SIZE_MM as f32 / start.size.max_element() as f32;
        let factor = factor.clamp(low, high);
        let mut next = start.clone();
        next.size = (start.size.as_vec3() * factor)
            .round()
            .as_ivec3()
            .clamp(IVec3::splat(MIN_SIZE_MM), IVec3::splat(MAX_SIZE_MM));
        self.preview(gesture, next, factor)
    }

    /// Montre l'objet à sa place provisoire (sans encore le noter dans l'historique). Les autres objets
    /// choisis le suivent comme s'ils étaient collés à lui ; si l'un d'eux ne peut pas, rien ne bouge.
    fn preview(&mut self, gesture: &Gesture, next: Object, factor: f32) -> bool {
        if next.validate().is_err() || self.doc.get(next.id) == Some(&next) {
            return false;
        }
        let from = gesture.start.position;
        let turn = next.yaw - gesture.start.yaw;
        let rotation = Quat::from_rotation_y((turn as f32).to_radians());
        let mut moved = Vec::with_capacity(gesture.others.len());
        for other in &gesture.others {
            let mut o = other.clone();
            let mut away = other.position - from;
            if turn != 0 || factor != 1.0 {
                away = (rotation * (away.as_vec3() * factor)).round().as_ivec3();
            }
            o.position = next.position + away;
            o.yaw = (other.yaw + turn).rem_euclid(360);
            if factor != 1.0 {
                o.size = (other.size.as_vec3() * factor).round().as_ivec3();
            }
            if o.validate().is_err() {
                return false;
            }
            moved.push(o);
        }
        for o in moved.into_iter().chain([next]) {
            self.doc.put(o.id, Some(o));
        }
        self.revision += 1;
        true
    }

    /// Termine le geste en cours : s'il a changé l'objet, c'est une étape de l'historique.
    pub fn end(&mut self) -> bool {
        let Some(gesture) = self.gesture.take() else {
            return false;
        };
        let changes = (gesture.others.into_iter().chain([gesture.start]))
            .map(|start| {
                (
                    start.id,
                    Some(start.clone()),
                    self.doc.get(start.id).cloned(),
                )
            })
            .collect();
        let change = Change::objects(changes);
        if change.is_nothing() {
            return false;
        }
        // Les objets sont déjà à leur nouvelle place : on note l'étape sans la rejouer.
        self.note(change);
        true
    }

    /// Abandonne le geste en cours : l'objet revient où il était.
    pub fn cancel(&mut self) -> bool {
        let Some(gesture) = self.gesture.take() else {
            return false;
        };
        if self.doc.get(gesture.start.id) != Some(&gesture.start) {
            for start in gesture.others.into_iter().chain([gesture.start]) {
                self.doc.put(start.id, Some(start));
            }
            self.revision += 1;
        }
        true
    }

    pub fn in_gesture(&self) -> bool {
        self.gesture.is_some()
    }

    /// Tout autre ordre termine d'abord le geste en cours.
    fn finish(&mut self) {
        self.end();
        self.cancel_map();
    }

    /// Le premier objet sous le rayon.
    pub fn pick(&self, ray: &Ray) -> Option<ObjectId> {
        pick::pick(&self.doc, ray)
    }

    /// La place libre la plus proche de `at` pour un nouvel objet de taille `size` : si un
    /// objet (autre qu'une dalle) occupe déjà cet endroit, vu de dessus, le nouveau est posé à côté, sur une grille
    /// assez large pour lui. Sans place libre à proximité, `at` est gardé.
    pub fn free_spot(&self, at: IVec3, size: IVec3) -> IVec3 {
        let half = |s: IVec3| i64::from(s.x.max(s.z)) / 2;
        let mine = half(size);
        let free = |c: IVec3| {
            // Les dalles servent de sol : on peut poser des objets dessus.
            self.doc
                .objects()
                .iter()
                .filter(|o| o.kind != ObjectKind::Plane)
                .all(|o| {
                    let reach = mine + half(o.size);
                    (i64::from(o.position.x) - i64::from(c.x)).abs() >= reach
                        || (i64::from(o.position.z) - i64::from(c.z)).abs() >= reach
                })
        };
        // Le pas de la grille : la largeur du nouvel objet et 20 cm d'écart, arrondi à 10 cm.
        let grid = i64::from(GRID_MM);
        let step = (2 * mine + 2 * grid + grid - 1) / grid * grid;
        let mut cells: Vec<(i64, i64)> = (-FREE_SPOT_RINGS..=FREE_SPOT_RINGS)
            .flat_map(|j| (-FREE_SPOT_RINGS..=FREE_SPOT_RINGS).map(move |i| (i, j)))
            .collect();
        // Les plus proches d'abord ; à égalité, vers la droite puis vers l'avant de la scène.
        cells.sort_by_key(|&(i, j)| (i * i + j * j, j.abs(), -j, -i));
        cells
            .into_iter()
            .map(|(i, j)| {
                let x = (i64::from(at.x) + i * step)
                    .clamp(-i64::from(MAX_POSITION_MM), i64::from(MAX_POSITION_MM));
                let z = (i64::from(at.z) + j * step)
                    .clamp(-i64::from(MAX_POSITION_MM), i64::from(MAX_POSITION_MM));
                IVec3::new(x as i32, at.y, z as i32)
            })
            .find(|c| free(*c))
            .unwrap_or(at)
    }

    /// Vu de côté (14p-3), les gestes se font dans le plan debout : à droite, à gauche, en haut, en
    /// bas. Un geste en cours se termine.
    pub fn set_upright(&mut self, upright: bool) {
        if self.upright != upright {
            self.finish();
            self.upright = upright;
        }
    }

    pub fn upright(&self) -> bool {
        self.upright
    }

    /// Vu de côté (14p-3), la place libre la plus proche pour un nouvel objet de taille `size` au milieu
    /// de l'image (`middle`, le point visé) : à la même profondeur que ce point, jamais sous le sol. Les
    /// objets d'une autre profondeur (un décor derrière) ne comptent pas.
    pub fn upright_spot(&self, middle: Vec3, size: IVec3) -> IVec3 {
        let at = IVec3::new(
            to_mm(middle.x),
            (to_mm(middle.y) - size.y / 2).max(0),
            to_mm(middle.z),
        );
        let at = clamp_position(if self.snap { self.snapped(at) } else { at });
        let apart =
            |a: i32, b: i32, room: i32| 2 * (i64::from(a) - i64::from(b)).abs() >= i64::from(room);
        let free = |c: IVec3| {
            self.doc.objects().iter().all(|o| {
                let room = o.size + size;
                let (low, mine) = (o.position.y + o.size.y / 2, c.y + size.y / 2);
                apart(o.position.x, c.x, room.x)
                    || apart(o.position.z, c.z, room.z)
                    || apart(low, mine, room.y)
            })
        };
        let step = |mm: i32| (mm + 2 * GRID_MM - 1) / GRID_MM * GRID_MM;
        let mut cells: Vec<(i32, i32)> = (-FREE_SPOT_RINGS..=FREE_SPOT_RINGS)
            .flat_map(|j| (-FREE_SPOT_RINGS..=FREE_SPOT_RINGS).map(move |i| (i as i32, j as i32)))
            .collect();
        // Les plus proches d'abord ; à égalité, vers la droite puis vers le haut.
        cells.sort_by_key(|&(i, j)| (i * i + j * j, j.abs(), -i, -j));
        cells
            .into_iter()
            .map(|(i, j)| clamp_position(at + IVec3::new(i * step(size.x), j * step(size.y), 0)))
            .find(|&c| c.y >= 0 && free(c))
            .unwrap_or(at)
    }

    /// Où poser un nouvel objet : le point du sol sous le rayon (le centre de l'écran), aimanté,
    /// ou l'origine si le rayon ne touche pas le sol (regard vers le ciel).
    pub fn floor_point(&self, ray: &Ray) -> IVec3 {
        let p = ray
            .hit_horizontal(0.0)
            .filter(|p| p.length() < 50.0)
            .unwrap_or(Vec3::ZERO);
        let p = IVec3::new(to_mm(p.x), 0, to_mm(p.z));
        clamp_position(if self.snap { self.snapped(p) } else { p })
    }
}

#[cfg(test)]
mod group_tests;
#[cfg(test)]
mod tests;
