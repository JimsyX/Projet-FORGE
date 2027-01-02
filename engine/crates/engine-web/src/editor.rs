//! L'éditeur de scène (14e) vu de la page : des ordres simples, en coordonnées d'écran
//! normalisées (de -1 à 1, Y vers le haut). La page traduit le doigt et la souris en ces ordres ;
//! tous les calculs sont faits ici, dans la scène.

use std::collections::BTreeMap;
use std::sync::Arc;

use engine_assets::{Asset, AssetId, ModelData, Skeleton, Status};
use engine_core::camera::{Orbit, Ray, opened_fov_y};
use engine_core::face::{Face, Mood};
use engine_core::glam::{IVec3, Vec2, Vec3};
use engine_core::matter::{Matter, MatterKind};
use engine_core::recipe::{MAX_NODES, MAX_RECIPES, Node, NodeKind, Recipe, RecipeProblem};
use engine_map::Map;
use engine_render::UploadedModel;
use engine_scene::editor::{
    AssetRig, AssetShape, AssetSource, BodyKind, DocError, Editor, Life, MAX_SIZE_MM, MIN_SIZE_MM,
    Object, ObjectId, ObjectKind, SceneDoc, Tool,
};
use engine_scene::{Angle, MAX_AIM, SceneCamera, demo, show_width};
use js_sys::{Array, Float32Array, Object as JsObject, Reflect};
use wasm_bindgen::prelude::*;

use crate::map::map_bytes;
use crate::{Engine, fail, set};

/// Taille (plus grande mesure) d'un modèle importé ajouté à la scène, en millimètres.
pub const ASSET_SIZE_MM: f32 = 1600.0;
/// Hauteur d'un personnage dont le fichier n'est pas en mètres, en millimètres.
const HUMAN_MM: f32 = 1750.0;

/// Millimètres par unité du modèle : un fichier glTF compte en mètres. Sans `real_size`, la
/// plus grande mesure est ramenée à [`ASSET_SIZE_MM`] (un modèle venu d'ailleurs a souvent une
/// échelle fantaisiste). Un personnage garde sa taille si elle est plausible, sinon il mesure
/// [`HUMAN_MM`].
fn asset_scale(extent: Vec3, real_size: bool, human: bool) -> f32 {
    if real_size || human && (0.5..=3.0).contains(&extent.y) {
        1000.0
    } else if human {
        HUMAN_MM / extent.y.max(1e-6)
    } else {
        ASSET_SIZE_MM / extent.max_element().max(1e-6)
    }
}

/// Un modèle importé envoyé à la carte graphique pour l'éditeur.
pub struct EditorModel {
    pub uploaded: UploadedModel,
    pub min: Vec3,
    pub max: Vec3,
    /// Son squelette (14q), s'il en a un que Forge sait faire bouger.
    pub skeleton: Option<Arc<Skeleton>>,
    /// Son visage (14q-2), si Forge en reconnaît les expressions.
    pub face: Option<Arc<Face>>,
}

impl EditorModel {
    pub fn new(uploaded: UploadedModel, model: &ModelData) -> Self {
        Self {
            uploaded,
            min: model.bounds.min,
            max: model.bounds.max,
            skeleton: model.skeleton.clone(),
            face: model.face.clone(),
        }
    }

    pub fn shape(&self) -> AssetShape<'_> {
        AssetShape {
            pieces: &self.uploaded.pieces,
            min: self.min,
            max: self.max,
            rig: self.skeleton.as_ref().map(|s| AssetRig {
                rig: &s.rig,
                standing: &s.standing,
                min: s.bounds.min,
                max: s.bounds.max,
            }),
            face: self.face.as_deref(),
        }
    }
}

/// Les modèles de l'éditeur, par clé de contenu.
#[derive(Default)]
pub struct EditorModels(pub BTreeMap<String, EditorModel>);

impl AssetSource for EditorModels {
    fn shape(&self, key: &str) -> Option<AssetShape<'_>> {
        self.0.get(key).map(EditorModel::shape)
    }
}

fn doc_error(e: DocError) -> JsError {
    fail(e.code(), e)
}

pub(crate) fn hex(color: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", color[0], color[1], color[2])
}

pub(crate) fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let s = s.strip_prefix('#')?;
    if s.len() != 6 || !s.is_ascii() {
        return None;
    }
    let c = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).ok();
    Some([c(0)?, c(2)?, c(4)?])
}

fn triple(v: IVec3) -> Array {
    [v.x, v.y, v.z].iter().map(|&n| JsValue::from(n)).collect()
}

/// Un objet du document pour la page.
pub fn object_to_js(o: &Object) -> JsValue {
    let js = JsObject::new();
    set(&js, "id", o.id.0);
    set(&js, "name", o.name.as_str());
    set(&js, "kind", o.kind.id());
    if let ObjectKind::Asset { key } = &o.kind {
        set(&js, "asset", key.as_str());
    }
    set(&js, "position", triple(o.position));
    set(&js, "yaw", o.yaw);
    set(&js, "size", triple(o.size));
    set(&js, "color", hex(o.color));
    // Le groupe (14i) n'est écrit que s'il y en a un : un objet sans groupe reste tel qu'avant.
    if !o.group.is_empty() {
        set(&js, "group", o.group.as_str());
    }
    // De même pour la physique (14j) : un objet fixe sans rebond reste tel qu'avant.
    if o.body != BodyKind::Fixed {
        set(&js, "body", o.body.id());
    }
    if o.bounce != 0 {
        set(&js, "bounce", o.bounce);
    }
    // Et pour la matière vivante (14k-3).
    if let Some(m) = &o.matter {
        let matter = JsObject::new();
        set(&matter, "kind", m.kind.id());
        if let MatterKind::Custom(recipe) = m.kind {
            set(&matter, "recipe", recipe);
        }
        let settings: Array = m.settings.iter().map(|&s| JsValue::from(s)).collect();
        set(&matter, "settings", settings);
        set(&js, "matter", matter);
    }
    // Et pour ce qui fait bouger un personnage à squelette (14q).
    if let Some(life) = &o.life {
        set(&js, "motion", life.text());
    }
    // Et pour son visage (14q-2).
    if let Some(mood) = o.mood {
        set(&js, "mood", mood.id());
    }
    if o.alive {
        set(&js, "alive", true);
    }
    if o.set != 0 {
        set(&js, "set", o.set);
    }
    js.into()
}

fn bad(what: &str) -> JsError {
    fail(
        "invalid-object",
        format!("objet de scène illisible : {what}"),
    )
}

fn field(js: &JsValue, key: &str) -> Result<JsValue, JsError> {
    Reflect::get(js, &JsValue::from_str(key)).map_err(|_| bad(key))
}

/// Un nombre entier (sans partie décimale) qui tient dans un `i32`.
fn int(v: &JsValue, what: &str) -> Result<i32, JsError> {
    let n = v.as_f64().ok_or_else(|| bad(what))?;
    if n.fract() != 0.0 || n < f64::from(i32::MIN) || n > f64::from(i32::MAX) {
        return Err(bad(what));
    }
    Ok(n as i32)
}

fn read_triple(js: &JsValue, key: &str) -> Result<IVec3, JsError> {
    let v = field(js, key)?;
    let a: &Array = v.dyn_ref().ok_or_else(|| bad(key))?;
    if a.length() != 3 {
        return Err(bad(key));
    }
    Ok(IVec3::new(
        int(&a.get(0), key)?,
        int(&a.get(1), key)?,
        int(&a.get(2), key)?,
    ))
}

/// Une matière venue de la page : un nom de la liste (ou « custom » et le numéro de sa recette) et
/// trois réglages de 0 à 100.
pub(crate) fn matter_from_js(js: &JsValue) -> Result<Matter, JsError> {
    let wrong = || doc_error(DocError::InvalidMatter);
    let kind = match field(js, "kind")?.as_string().as_deref() {
        Some("custom") => {
            let recipe = int(&field(js, "recipe")?, "recipe")?;
            MatterKind::Custom(u8::try_from(recipe).map_err(|_| wrong())?)
        }
        name => name.and_then(MatterKind::parse).ok_or_else(wrong)?,
    };
    let settings = field(js, "settings")?;
    let list: &Array = settings.dyn_ref().ok_or_else(wrong)?;
    if list.length() != 3 {
        return Err(wrong());
    }
    let mut values = [0u8; 3];
    for (n, value) in values.iter_mut().enumerate() {
        *value = u8::try_from(int(&list.get(n as u32), "matter")?).map_err(|_| wrong())?;
    }
    Matter::new(kind, values).ok_or_else(wrong)
}

pub(crate) fn recipe_error(e: RecipeProblem) -> JsError {
    fail(e.code(), e)
}

/// Une liste de la page, refusée au-delà de `max` éléments (avant même de la lire).
fn short_list(js: &JsValue, max: usize, problem: RecipeProblem) -> Result<Array, JsError> {
    let list: &Array = js.dyn_ref().ok_or_else(|| recipe_error(problem))?;
    if list.length() as usize > max {
        return Err(recipe_error(problem));
    }
    Ok(list.clone())
}

/// Les recettes venues de la page. Seuls les nœuds, leurs valeurs et leurs liens comptent ici (le
/// nom et la place à l'écran restent dans la page) ; le moteur les vérifie toutes avant de s'en
/// servir (`Recipe::check`).
pub(crate) fn recipes_from_js(js: &JsValue) -> Result<Vec<Recipe>, JsError> {
    let id = |js: &JsValue| {
        let id = int(&field(js, "id")?, "id")?;
        u8::try_from(id).map_err(|_| recipe_error(RecipeProblem::BadId))
    };
    let node = |js: JsValue| {
        let kind = field(&js, "kind")?
            .as_string()
            .and_then(|s| NodeKind::parse(&s))
            .ok_or_else(|| bad("nœud inconnu"))?;
        let count = kind.inputs().len();
        let values = short_list(&field(&js, "values")?, count, RecipeProblem::BadValue)?;
        let links = short_list(&field(&js, "links")?, count, RecipeProblem::BadLink)?;
        Ok(Node {
            id: id(&js)?,
            kind,
            values: values
                .iter()
                .map(|v| {
                    u32::try_from(int(&v, "values")?)
                        .map_err(|_| recipe_error(RecipeProblem::BadValue))
                })
                .collect::<Result<_, _>>()?,
            links: links
                .iter()
                .map(|v| {
                    if v.is_null() {
                        return Ok(None);
                    }
                    u8::try_from(int(&v, "links")?)
                        .map(Some)
                        .map_err(|_| recipe_error(RecipeProblem::BadLink))
                })
                .collect::<Result<_, _>>()?,
        })
    };
    short_list(js, MAX_RECIPES, RecipeProblem::TooManyRecipes)?
        .iter()
        .map(|js| {
            let nodes = short_list(
                &field(&js, "nodes")?,
                MAX_NODES,
                RecipeProblem::TooManyNodes,
            )?;
            Ok(Recipe {
                id: id(&js)?,
                nodes: nodes.iter().map(node).collect::<Result<_, JsError>>()?,
            })
        })
        .collect()
}

/// Lit un objet venu de la page (panneau des propriétés, fichier ouvert). Chaque valeur est
/// revérifiée ici, même si la page l'a déjà fait.
pub fn object_from_js(js: &JsValue) -> Result<Object, JsError> {
    if !js.is_object() {
        return Err(bad("pas un objet"));
    }
    let id = int(&field(js, "id")?, "id")?;
    let id = u32::try_from(id).map_err(|_| bad("id"))?;
    let name = field(js, "name")?.as_string().ok_or_else(|| bad("name"))?;
    let kind_id = field(js, "kind")?.as_string().ok_or_else(|| bad("kind"))?;
    let kind = match kind_id.as_str() {
        "asset" => ObjectKind::Asset {
            key: field(js, "asset")?
                .as_string()
                .ok_or_else(|| bad("asset"))?,
        },
        other => ObjectKind::builtin(other).ok_or_else(|| bad("kind"))?,
    };
    let color = field(js, "color")?
        .as_string()
        .and_then(|s| parse_hex(&s))
        .ok_or_else(|| bad("color"))?;
    let group = match field(js, "group")? {
        v if v.is_undefined() => String::new(),
        v => v.as_string().ok_or_else(|| bad("group"))?,
    };
    let body = match field(js, "body")? {
        v if v.is_undefined() => BodyKind::Fixed,
        v => v
            .as_string()
            .and_then(|s| BodyKind::parse(&s))
            .ok_or_else(|| bad("body"))?,
    };
    let bounce = match field(js, "bounce")? {
        v if v.is_undefined() => 0,
        v => u8::try_from(int(&v, "bounce")?).map_err(|_| doc_error(DocError::InvalidBounce))?,
    };
    let matter = match field(js, "matter")? {
        v if v.is_undefined() => None,
        v if v.is_object() => Some(matter_from_js(&v)?),
        _ => return Err(bad("matter")),
    };
    let life = match field(js, "motion")? {
        v if v.is_undefined() => None,
        v => Some(
            v.as_string()
                .and_then(|s| Life::parse(&s))
                .ok_or_else(|| doc_error(DocError::InvalidLife))?,
        ),
    };
    let mood = match field(js, "mood")? {
        v if v.is_undefined() => None,
        v => Some(
            v.as_string()
                .and_then(|s| Mood::parse(&s))
                .ok_or_else(|| bad("mood"))?,
        ),
    };
    let alive = match field(js, "alive")? {
        v if v.is_undefined() => false,
        v => v.as_bool().ok_or_else(|| bad("alive"))?,
    };
    let set = match field(js, "set")? {
        v if v.is_undefined() => 0,
        v => u32::try_from(int(&v, "set")?).map_err(|_| bad("set"))?,
    };
    let object = Object {
        id: ObjectId(id),
        name,
        kind,
        position: read_triple(js, "position")?,
        yaw: int(&field(js, "yaw")?, "yaw")?,
        size: read_triple(js, "size")?,
        color,
        group,
        body,
        bounce,
        matter,
        life,
        mood,
        alive,
        set,
    };
    object.validate().map_err(doc_error)?;
    Ok(object)
}

impl Engine {
    pub(crate) fn aspect(&self) -> f32 {
        self.config.width as f32 / self.config.height.max(1) as f32
    }

    /// Change la caméra en orbite. Renvoie `false` si la scène n'en a pas.
    pub(crate) fn turn_camera(&mut self, change: impl FnOnce(&mut Orbit)) -> bool {
        let SceneCamera::Orbit(mut orbit) = self.scene.camera() else {
            return false;
        };
        change(&mut orbit);
        self.scene.set_camera(SceneCamera::Orbit(orbit));
        true
    }

    /// Où poser un nouvel objet de cette taille : au milieu de la vue. Une dalle se pose là où l'on
    /// regarde, un autre objet à côté de ceux qui y sont déjà.
    fn new_spot(&self, size: IVec3, slab: bool) -> IVec3 {
        if self.editor.upright()
            && let SceneCamera::Orbit(orbit) = self.scene.camera()
        {
            return self.editor.upright_spot(orbit.target, size);
        }
        let at = self
            .ray(0.0, 0.0)
            .map_or(IVec3::ZERO, |ray| self.editor.floor_point(&ray));
        if slab {
            at
        } else {
            self.editor.free_spot(at, size)
        }
    }

    /// Le rayon sous un point de l'écran.
    pub(crate) fn ray(&self, x: f32, y: f32) -> Option<Ray> {
        self.scene
            .camera()
            .camera()
            .ray(Vec2::new(x, y), self.aspect())
    }

    pub(crate) fn editing(&self) -> bool {
        self.demo == demo::Demo::Editor
    }

    /// Envoie à la carte graphique les modèles que le document désigne et qui sont prêts.
    /// Renvoie `true` si un nouveau modèle est arrivé.
    pub(crate) fn editor_models(&mut self) -> bool {
        let keys: Vec<String> = self
            .editor
            .doc()
            .objects()
            .iter()
            .filter_map(|o| match &o.kind {
                ObjectKind::Asset { key } if !self.models.0.contains_key(key) => Some(key.clone()),
                _ => None,
            })
            .collect();
        let mut arrived = false;
        for key in keys {
            if self.models.0.contains_key(&key) {
                continue;
            }
            if let Some(id) = self.assets.find_key(&key)
                && self.upload_editor_model(id).is_ok()
            {
                arrived = true;
            }
        }
        arrived
    }

    /// Envoie un modèle prêt à la carte graphique (une seule fois par clé) et renvoie sa clé.
    fn upload_editor_model(&mut self, id: AssetId) -> Result<String, JsError> {
        let info = self
            .assets
            .info(id)
            .ok_or_else(|| fail("unknown-asset", "ressource inconnue"))?;
        if self.models.0.contains_key(&info.key) {
            return Ok(info.key);
        }
        match &info.status {
            Status::Ready => {}
            Status::Failed(e) => return Err(fail(e.code(), e)),
            _ => return Err(fail("not-ready", "la ressource n'est pas encore prête")),
        }
        let Some(Asset::Model(model)) = self.assets.get(id) else {
            return Err(fail(
                "not-a-model",
                "seul un modèle 3D peut être placé dans la scène",
            ));
        };
        let uploaded = self
            .renderer
            .upload_model(&self.device, &self.queue, &model)
            .map_err(|e| fail("upload-failed", e))?;
        self.assets.retain(id);
        self.models
            .0
            .insert(info.key.clone(), EditorModel::new(uploaded, &model));
        Ok(info.key)
    }

    /// Rend la mémoire de la carte graphique prise par les modèles que le document ne désigne plus.
    /// Seulement quand il vient d'être remplacé (autre fichier, autre niveau d'un jeu, 14n-1) : il
    /// n'y a alors plus d'historique, donc « Annuler » ne peut pas les faire revenir. Le fichier
    /// lui-même appartient toujours à celui qui l'a importé.
    fn forget_unused_models(&mut self) {
        if self.playing.is_some() {
            return;
        }
        let doc = self.editor.doc();
        let unused: Vec<String> = self
            .models
            .0
            .keys()
            .filter(|&key| {
                !doc.objects()
                    .iter()
                    .any(|o| matches!(&o.kind, ObjectKind::Asset { key: used } if used == key))
            })
            .cloned()
            .collect();
        for key in unused {
            if let Some(model) = self.models.0.remove(&key) {
                self.renderer.remove_model(&model.uploaded);
            }
            if let Some(id) = self.assets.find_key(&key) {
                self.assets.release(id);
            }
        }
    }

    /// Met la scène à jour d'après le document (seulement dans la scène « éditeur »), ou d'après
    /// la partie en cours.
    pub(crate) fn refresh_editor(&mut self, assets_changed: bool) {
        if !self.editing() {
            return;
        }
        let arrived = self.editor_models();
        if self.playing.is_some() {
            // Pendant une partie, c'est elle qui est montrée (le document reste tel quel).
            self.sync_play(assets_changed || arrived);
        } else {
            self.editor_view.sync(
                &self.editor,
                &mut self.scene,
                &self.models,
                assets_changed || arrived,
            );
        }
        self.collect();
    }
}

impl Engine {
    /// Le sol en damier : là, sauf si l'on regarde de côté, l'éditeur ou la partie (14p-3).
    pub(crate) fn lay_floor(&mut self) {
        if !self.editing() {
            return;
        }
        let angle = self.playing.as_ref().map_or(self.angle, |p| p.angle);
        self.floor.show(&mut self.scene, angle != Angle::Side);
    }
}

#[wasm_bindgen]
impl Engine {
    /// D'où l'on regarde (14p-3) : « slant » (de biais), « side » (de côté) ou « top » (de dessus). La
    /// caméra vise le même point et montre la même largeur. De côté, les gestes de l'éditeur se font
    /// dans le plan debout. Oublié au changement de scène ; sans effet pendant une partie.
    #[wasm_bindgen(js_name = lookFrom)]
    pub fn look_from(&mut self, angle: &str) -> Result<bool, JsError> {
        let angle = Angle::parse(angle)
            .ok_or_else(|| fail("bad-angle", format!("vue inconnue : {angle}")))?;
        if self.playing.is_some() || !self.turn_camera(|orbit| angle.apply(orbit)) {
            return Ok(false);
        }
        self.angle = angle;
        self.editor.set_upright(angle == Angle::Side);
        self.lay_floor();
        self.refresh_editor(false);
        self.collect();
        Ok(true)
    }

    /// Met la caméra en orbite à la distance d'où l'on voit `metres` de large autour du point visé, sur
    /// un écran 16:9 (14p-3). Renvoie `false` si ce n'est pas possible.
    #[wasm_bindgen(js_name = showWidth)]
    pub fn show_width(&mut self, metres: f32) -> bool {
        let mut shown = false;
        self.turn_camera(|orbit| shown = show_width(orbit, metres));
        if shown {
            self.collect();
        }
        shown
    }

    /// Fait glisser la vue sans la tourner (14p-3) : ce qui est sous le doigt le suit. `dx`, `dy` : le
    /// chemin du doigt en part de l'écran (de -1 à 1, Y vers le haut).
    pub fn slide(&mut self, dx: f32, dy: f32) -> bool {
        if self.playing.is_some() || !dx.is_finite() || !dy.is_finite() {
            return false;
        }
        let (aspect, angle) = (self.aspect(), self.angle);
        let slid = self.turn_camera(|orbit| {
            let fov = opened_fov_y(orbit.fov_y_degrees, orbit.keep_aspect, aspect);
            let half = orbit.distance * (fov * 0.5).tan();
            let from = orbit.target;
            angle.slide(orbit, -dx * half * aspect, -dy * half);
            if orbit.target.abs().max_element() > MAX_AIM {
                orbit.target = from;
            }
        });
        if slid {
            self.collect();
        }
        slid
    }

    /// L'objet sous ce point de l'écran (`-1` : aucun).
    #[wasm_bindgen(js_name = editorPick)]
    pub fn editor_pick(&self, x: f32, y: f32) -> i32 {
        self.ray(x, y)
            .and_then(|ray| self.editor.pick(&ray))
            .map_or(-1, |id| id.0 as i32)
    }

    /// Choisit un objet (`-1` : plus rien).
    #[wasm_bindgen(js_name = editorSelect)]
    pub fn editor_select(&mut self, id: i32) -> bool {
        let ok = self.editor.select(u32::try_from(id).ok().map(ObjectId));
        self.refresh_editor(false);
        ok
    }

    /// Commence un geste sur un objet : « move », « lift », « turn » ou « resize ».
    #[wasm_bindgen(js_name = editorBegin)]
    pub fn editor_begin(&mut self, id: u32, tool: &str, x: f32, y: f32) -> Result<bool, JsError> {
        let tool = Tool::from_id(tool)
            .ok_or_else(|| fail("bad-tool", format!("outil inconnu : {tool}")))?;
        let Some(ray) = self.ray(x, y) else {
            return Ok(false);
        };
        let ok = self.editor.begin(ObjectId(id), tool, &ray);
        self.refresh_editor(false);
        Ok(ok)
    }

    /// Suit le doigt ou la souris pendant le geste.
    #[wasm_bindgen(js_name = editorDrag)]
    pub fn editor_drag(&mut self, x: f32, y: f32) -> bool {
        let Some(ray) = self.ray(x, y) else {
            return false;
        };
        let moved = self.editor.drag(&ray);
        if moved {
            self.refresh_editor(false);
        }
        moved
    }

    /// Agrandit l'objet du geste en cours (pincement, molette), depuis le début du geste.
    #[wasm_bindgen(js_name = editorResizeBy)]
    pub fn editor_resize_by(&mut self, factor: f32) -> bool {
        let moved = self.editor.resize_by(factor);
        if moved {
            self.refresh_editor(false);
        }
        moved
    }

    /// Termine le geste : une étape de l'historique s'il a changé quelque chose.
    #[wasm_bindgen(js_name = editorEnd)]
    pub fn editor_end(&mut self) -> bool {
        let changed = self.editor.end();
        self.refresh_editor(false);
        changed
    }

    /// Abandonne le geste en cours.
    #[wasm_bindgen(js_name = editorCancel)]
    pub fn editor_cancel(&mut self) -> bool {
        let cancelled = self.editor.cancel();
        self.refresh_editor(false);
        cancelled
    }

    /// Ajoute une forme de base (« cube », « sphere », « cylinder », « plane ») au milieu de la
    /// vue, sur le sol. Renvoie son identifiant.
    #[wasm_bindgen(js_name = editorAdd)]
    pub fn editor_add(&mut self, kind: &str) -> Result<u32, JsError> {
        let kind = ObjectKind::builtin(kind)
            .ok_or_else(|| fail("bad-kind", format!("forme inconnue : {kind}")))?;
        let at = self.new_spot(Editor::default_size(&kind), kind == ObjectKind::Plane);
        let id = self.editor.add(kind, at).map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(id.0)
    }

    /// Ajoute un modèle importé (prêt) au milieu de la vue. Il est mis à 1,6 m pour sa plus
    /// grande mesure, sauf avec `real_size` : il garde alors ses vraies dimensions (les mètres
    /// du fichier), comme un objet de la Conception 3D (14f).
    #[wasm_bindgen(js_name = editorAddAsset)]
    pub fn editor_add_asset(&mut self, asset: u32, real_size: bool) -> Result<u32, JsError> {
        let key = self.upload_editor_model(AssetId(asset))?;
        let model = &self.models.0[&key];
        // Un personnage à squelette (14q) se tient debout, les bras baissés, et bouge tout de suite.
        let shape = model.shape();
        let (min, max) = shape.rig.map_or((shape.min, shape.max), |r| (r.min, r.max));
        let extent = (max - min).max(Vec3::splat(1e-6));
        let human = shape.rig.is_some_and(|r| r.rig.human.is_some());
        let life = shape.rig.map(|_| Life::Auto);
        // Un nouveau personnage qui a un visage cligne des yeux, respire et regarde (14q-2).
        let alive = life.is_some() && shape.face.is_some();
        let size = (extent * asset_scale(extent, real_size, human))
            .round()
            .as_ivec3()
            .clamp(IVec3::splat(MIN_SIZE_MM), IVec3::splat(MAX_SIZE_MM));
        let name = self
            .assets
            .info(AssetId(asset))
            .map(|i| i.name)
            .unwrap_or_default();
        let name = name
            .rsplit_once('.')
            .map_or(name.as_str(), |(stem, _)| stem)
            .chars()
            .filter(|c| !c.is_control())
            .take(engine_scene::editor::MAX_NAME_CHARS)
            .collect::<String>();
        let at = self.new_spot(size, false);
        let id = self
            .editor
            .add_object(Object {
                id: ObjectId(0),
                name: if name.trim().is_empty() {
                    "Modèle".into()
                } else {
                    name
                },
                kind: ObjectKind::Asset { key },
                position: at,
                yaw: 0,
                size,
                color: [255; 3],
                group: String::new(),
                body: BodyKind::Fixed,
                bounce: 0,
                matter: None,
                life,
                mood: None,
                alive,
                set: 0,
            })
            .map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(id.0)
    }

    /// Remplace un objet par la version donnée (panneau des propriétés).
    #[wasm_bindgen(js_name = editorUpdate)]
    pub fn editor_update(&mut self, object: JsValue) -> Result<(), JsError> {
        let object = object_from_js(&object)?;
        self.editor.update(object).map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(())
    }

    #[wasm_bindgen(js_name = editorRemove)]
    pub fn editor_remove(&mut self, id: u32) -> Result<(), JsError> {
        self.editor.remove(ObjectId(id)).map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(())
    }

    #[wasm_bindgen(js_name = editorDuplicate)]
    pub fn editor_duplicate(&mut self, id: u32) -> Result<u32, JsError> {
        let copy = self.editor.duplicate(ObjectId(id)).map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(copy.0)
    }

    #[wasm_bindgen(js_name = editorUndo)]
    pub fn editor_undo(&mut self) -> bool {
        let done = self.editor.undo();
        self.refresh_editor(false);
        done
    }

    #[wasm_bindgen(js_name = editorRedo)]
    pub fn editor_redo(&mut self) -> bool {
        let done = self.editor.redo();
        self.refresh_editor(false);
        done
    }

    /// Active ou coupe l'aimantation (grille de 10 cm, pas de 15°, pas de 10 %).
    #[wasm_bindgen(js_name = editorSetSnap)]
    pub fn editor_set_snap(&mut self, on: bool) {
        self.editor.set_snap(on);
    }

    /// Le document et l'état de l'éditeur : `{ objects, selection, canUndo, canRedo, snap,
    /// revision, missing }` (`missing` : clés des modèles introuvables, montrés en gris).
    #[wasm_bindgen(js_name = editorState)]
    pub fn editor_state(&self) -> JsValue {
        let o = JsObject::new();
        let objects: Array = self
            .editor
            .doc()
            .objects()
            .iter()
            .map(object_to_js)
            .collect();
        set(&o, "objects", objects);
        match self.editor.selection() {
            Some(id) => set(&o, "selection", id.0),
            None => set(&o, "selection", JsValue::NULL),
        }
        let chosen: Array = (self.editor.chosen().iter())
            .map(|id| JsValue::from(id.0))
            .collect();
        set(&o, "chosen", chosen);
        set(&o, "map", map_bytes(self.editor.doc().map()));
        set(&o, "canUndo", self.editor.can_undo());
        set(&o, "canRedo", self.editor.can_redo());
        set(&o, "snap", self.editor.snap());
        set(&o, "revision", self.editor.revision() as f64);
        set(
            &o,
            "gesture",
            self.editor.in_gesture() || self.editor.drawing_map(),
        );
        let missing: Array = self
            .editor
            .doc()
            .objects()
            .iter()
            .filter_map(|o| match &o.kind {
                ObjectKind::Asset { key } if !self.models.0.contains_key(key) => {
                    Some(JsValue::from_str(key))
                }
                _ => None,
            })
            .collect();
        set(&o, "missing", missing);
        o.into()
    }

    /// Ajoute un objet (et son ensemble) à ceux déjà choisis, ou l'en retire.
    #[wasm_bindgen(js_name = editorToggle)]
    pub fn editor_toggle(&mut self, id: u32) -> bool {
        let ok = self.editor.toggle(ObjectId(id));
        self.refresh_editor(false);
        ok
    }

    /// Lie les objets choisis en un ensemble (`true`), ou les sépare.
    #[wasm_bindgen(js_name = editorBind)]
    pub fn editor_bind(&mut self, on: bool) -> bool {
        let done = self.editor.bind(on);
        self.refresh_editor(false);
        done
    }

    /// Retire tous les objets choisis.
    #[wasm_bindgen(js_name = editorRemoveChosen)]
    pub fn editor_remove_chosen(&mut self) -> bool {
        let done = self.editor.remove_chosen();
        self.refresh_editor(false);
        done
    }

    /// Copie tous les objets choisis, un peu à côté.
    #[wasm_bindgen(js_name = editorDuplicateChosen)]
    pub fn editor_duplicate_chosen(&mut self) -> Result<bool, JsError> {
        let done = self.editor.duplicate_chosen().map_err(doc_error)?;
        self.refresh_editor(false);
        Ok(done)
    }

    /// Remplace tout le document (fichier ouvert, scène retrouvée sur l'appareil), avec sa carte s'il en a
    /// une. Tout est
    /// vérifié : un seul objet invalide, et rien n'est changé.
    #[wasm_bindgen(js_name = editorLoad)]
    pub fn editor_load(&mut self, objects: Array, map: Option<Vec<u8>>) -> Result<u32, JsError> {
        if objects.length() as usize > engine_scene::editor::MAX_OBJECTS {
            return Err(doc_error(DocError::TooManyObjects));
        }
        let objects = objects
            .iter()
            .map(|o| object_from_js(&o))
            .collect::<Result<Vec<_>, _>>()?;
        let map = map
            .map(|bytes| Map::from_bytes(&bytes).map_err(|e| fail(e.code(), e)))
            .transpose()?;
        let doc = SceneDoc::from_objects(objects)
            .map_err(doc_error)?
            .with_map(map);
        let count = doc.len() as u32;
        self.editor.load(doc);
        self.refresh_editor(false);
        self.forget_unused_models();
        Ok(count)
    }

    /// Où un point de la scène (en mètres) apparaît à l'écran, en coordonnées normalisées
    /// (`null` s'il est derrière la caméra). Sert aux essais et aux bulles d'aide.
    #[wasm_bindgen(js_name = editorProject)]
    pub fn editor_project(&self, x: f32, y: f32, z: f32) -> Option<Float32Array> {
        let p = self
            .scene
            .camera()
            .camera()
            .project(Vec3::new(x, y, z), self.aspect())?;
        Some(Float32Array::from([p.x, p.y].as_slice()))
    }
}
