//! La vue de l'éditeur : elle tient les objets de la [`Scene`] (l'ECS) à jour d'après le
//! document. Seuls les objets qui ont changé sont recréés.

use std::collections::BTreeMap;
use std::sync::Arc;

use engine_core::face::Face;
use engine_core::frame::{Bend, FaceData, ModelPiece};
use engine_core::matter::{Matter, MatterKind};
use engine_core::rig::{BoneRows, Rig, from_rows};
use glam::{Mat4, Quat, Vec3};

use super::Editor;
use super::doc::{Life, Object, ObjectId, ObjectKind};
use crate::components::{Bones, Material, Shape, Transform};
use crate::footing::Footing;
use crate::model::piece_place;
use crate::pose::Pose;
use crate::walk::alive;
use crate::{EntityDesc, EntityId, Scene};

/// Un modèle importé, prêt à être dessiné : ses morceaux et sa boîte (dans ses propres unités).
#[derive(Debug, Clone, Copy)]
pub struct AssetShape<'a> {
    pub pieces: &'a [ModelPiece],
    pub min: Vec3,
    pub max: Vec3,
    /// De quoi le faire bouger (14q), s'il a un squelette.
    pub rig: Option<AssetRig<'a>>,
    /// Ce que sait faire son visage (14q-2), s'il en a un.
    pub face: Option<&'a Face>,
}

/// Le squelette d'un modèle importé : ses mouvements, où sont ses os debout, et sa boîte debout.
#[derive(Debug, Clone, Copy)]
pub struct AssetRig<'a> {
    pub rig: &'a Rig,
    pub standing: &'a Arc<[BoneRows]>,
    pub min: Vec3,
    pub max: Vec3,
}

/// Où la vue trouve les modèles importés, d'après leur clé.
pub trait AssetSource {
    fn shape(&self, key: &str) -> Option<AssetShape<'_>>;
}

/// Aucune ressource : les modèles sont remplacés par une boîte grise.
pub struct NoAssets;

impl AssetSource for NoAssets {
    fn shape(&self, _key: &str) -> Option<AssetShape<'_>> {
        None
    }
}

#[derive(Debug)]
struct Shown {
    object: Object,
    entities: Vec<EntityId>,
    /// Un modèle encore introuvable est montré en boîte grise, puis remplacé dès qu'il arrive.
    placeholder: bool,
}

/// Le lien entre les objets du document et ceux de la scène.
#[derive(Debug, Default)]
pub struct EditorView {
    shown: BTreeMap<ObjectId, Shown>,
    revision: Option<u64>,
    outlined: Option<ObjectId>,
}

/// Couleur des modèles en attente.
const PLACEHOLDER: [u8; 3] = [150, 150, 155];

impl EditorView {
    pub fn new() -> Self {
        Self::default()
    }

    /// Nombre d'objets de la scène créés pour l'objet `id`.
    pub fn entities(&self, id: ObjectId) -> &[EntityId] {
        self.shown.get(&id).map_or(&[], |s| &s.entities)
    }

    /// Met la scène à jour. `assets_changed` : de nouvelles ressources sont arrivées (les
    /// boîtes grises sont réessayées).
    pub fn sync(
        &mut self,
        editor: &Editor,
        scene: &mut Scene,
        assets: &dyn AssetSource,
        assets_changed: bool,
    ) {
        if self.revision != Some(editor.revision()) || assets_changed {
            self.revision = Some(editor.revision());
            let doc = editor.doc();
            let gone: Vec<ObjectId> = self
                .shown
                .keys()
                .filter(|id| doc.get(**id).is_none())
                .copied()
                .collect();
            for id in gone {
                if let Some(shown) = self.shown.remove(&id) {
                    despawn(scene, &shown.entities);
                }
            }
            for object in doc.objects() {
                let fresh = match self.shown.get(&object.id) {
                    Some(s) => s.object != *object || (assets_changed && s.placeholder),
                    None => true,
                };
                if fresh {
                    if let Some(old) = self.shown.remove(&object.id) {
                        despawn(scene, &old.entities);
                    }
                    let shown = spawn(scene, object, assets);
                    self.shown.insert(object.id, shown);
                    if self.outlined == Some(object.id) {
                        self.outlined = None;
                    }
                }
            }
        }
        // Le contour suit l'objet choisi.
        let wanted = editor.selection();
        if wanted != self.outlined {
            for id in self.outlined.iter().chain(wanted.iter()) {
                let on = Some(*id) == wanted;
                for e in self.entities(*id).to_vec() {
                    scene.set_outlined(e, on);
                }
            }
            self.outlined = wanted;
        }
    }

    /// Retire de la scène tout ce que la vue y a mis.
    pub fn clear(&mut self, scene: &mut Scene) {
        for shown in std::mem::take(&mut self.shown).into_values() {
            despawn(scene, &shown.entities);
        }
        self.revision = None;
        self.outlined = None;
    }
}

pub(crate) fn despawn(scene: &mut Scene, entities: &[EntityId]) {
    for e in entities {
        scene.despawn(*e);
    }
}

/// La matrice qui fait tenir une boîte `min`..`max` dans la boîte unité (de -0,5 à 0,5 en largeur
/// et en profondeur, de 0 à 1 en hauteur) : les dimensions de l'objet sont alors exactement
/// celles du document.
pub fn unit_fit(min: Vec3, max: Vec3) -> Mat4 {
    let extent = (max - min).max(Vec3::splat(1e-6));
    let base = Vec3::new((min.x + max.x) * 0.5, min.y, (min.z + max.z) * 0.5);
    Mat4::from_scale(extent.recip()) * Mat4::from_translation(-base)
}

fn spawn(scene: &mut Scene, object: &Object, assets: &dyn AssetSource) -> Shown {
    let (descs, placeholder) = object_entities(
        &object.kind,
        &Look {
            placement: object.placement(),
            rotation: object.rotation(),
            size: object.size_m(),
            paint: Paint {
                color: object.color,
                matter: object.matter,
            },
            life: object.life.as_ref(),
            who: u64::from(object.id.0),
            footing: None,
        },
        assets,
        &Pose::feeling(object.mood),
    );
    Shown {
        object: object.clone(),
        entities: descs.into_iter().filter_map(|d| scene.spawn(d)).collect(),
        placeholder,
    }
}

/// De quoi un objet a l'air : sa couleur et, s'il en a une, sa matière vivante.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Paint {
    pub color: [u8; 3],
    pub matter: Option<Matter>,
}

/// Comment montrer un objet : à cette place (voir [`Object::placement`]), tourné ainsi, de ces dimensions
/// (en mètres), peint ainsi, et animé ainsi.
pub(crate) struct Look<'a> {
    pub placement: Mat4,
    pub rotation: Quat,
    pub size: Vec3,
    pub paint: Paint,
    pub life: Option<&'a Life>,
    /// Son numéro : chacun garde son visage.
    pub who: u64,
    /// Comment ses pieds tiennent au sol (14q-4), pendant une partie.
    pub footing: Option<&'a Footing>,
}

/// Un morceau d'un modèle à cet instant : sa place, ses os si c'est une peau qui se plie, son expression
/// si c'est la peau d'un visage.
pub(crate) struct Placed {
    pub transform: Transform,
    pub bones: Option<Bones>,
    pub face: Option<FaceData>,
}

impl Placed {
    fn new(place: Mat4) -> Option<Self> {
        Some(Self {
            transform: piece_place(place)?,
            bones: None,
            face: None,
        })
    }
}

/// Chaque morceau d'un modèle qui a cette pose. `None` : une place impossible.
pub(crate) fn pieces_of(
    shape: &AssetShape,
    (position, rotation, size): (Vec3, Quat, Vec3),
    life: Option<&Life>,
    pose: &Pose,
    who: u64,
    footing: Option<&Footing>,
) -> Vec<Option<Placed>> {
    let placement = Mat4::from_scale_rotation_translation(size, rotation, position);
    if let (Some(rig), Some(life)) = (&shape.rig, life) {
        let alive = alive(rig, life, pose, size, footing);
        let fit = Mat4::from_rotation_translation(rotation, position)
            * alive.body
            * Mat4::from_scale(size)
            * unit_fit(rig.min, rig.max);
        let turn = (rig.rig.human.as_ref()).map_or(Quat::IDENTITY, |h| h.turn);
        let bones = Bones(alive.bones);
        let eyes = !rig.rig.eyes.is_empty();
        let weights = (shape.face).and_then(|f| pose.visage.weights(f, eyes));
        return (shape.pieces.iter())
            .map(|piece| {
                let mut placed = Placed::new(match piece.bend {
                    Bend::Skin => fit,
                    Bend::Carried(b) => {
                        let bone = from_rows(bones.0.get(usize::from(b))?);
                        fit * Mat4::from(bone) * piece.transform
                    }
                    Bend::Stiff => fit * Mat4::from_quat(turn) * piece.transform,
                })?;
                placed.bones = (piece.bend == Bend::Skin).then(|| bones.clone());
                placed.face = (weights.clone().filter(|_| piece.morph))
                    .map(|weights| FaceData { who, weights });
                Some(placed)
            })
            .collect();
    }
    let fit = placement * unit_fit(shape.min, shape.max);
    let stance = pose.stance(shape.pieces, position, rotation, size);
    (shape.pieces.iter())
        .map(|piece| {
            let rest = Placed::new(fit * piece.transform)?;
            let moved =
                (stance.as_ref()).and_then(|s| Placed::new(s.piece(piece, shape.min, shape.max)));
            Some(moved.unwrap_or(rest))
        })
        .collect()
}

/// Les blocs d'un escalier de `steps` marches, dans une boîte de 1 × 1 × 1 : le milieu de chacun (depuis
/// celui de la boîte) et ses mesures. La première marche est devant (vers +Z).
pub(crate) fn treads(steps: i32) -> impl Iterator<Item = (Vec3, Vec3)> {
    let part = 1.0 / steps as f32;
    (0..steps).map(move |k| {
        let height = (k + 1) as f32 * part;
        let middle = Vec3::new(0.0, (height - 1.0) * 0.5, 0.5 - (k as f32 + 0.5) * part);
        (middle, Vec3::new(1.0, height, part))
    })
}

/// Ce qu'il faut ajouter à la scène pour montrer un objet de cette forme. Le booléen dit si c'est la boîte grise d'un modèle encore absent. Sert à l'éditeur et
/// au mode jeu, où il peut bouger (`pose`, 14p-4).
pub(crate) fn object_entities(
    kind: &ObjectKind,
    &Look {
        placement,
        rotation,
        size: size_m,
        paint,
        life,
        who,
        footing,
    }: &Look,
    assets: &dyn AssetSource,
    pose: &Pose,
) -> (Vec<EntityDesc>, bool) {
    let tint = Vec3::from(paint.color.map(super::srgb_to_linear));
    let mut descs = Vec::new();
    let mut placeholder = false;
    let position = placement.w_axis.truncate();
    let builtin = match kind {
        ObjectKind::Cube => Some(Shape::Cube),
        ObjectKind::Sphere => Some(Shape::Sphere),
        ObjectKind::Cylinder => Some(Shape::Cylinder),
        // Une dalle est une boîte fine (au moins 1 cm) : elle a un dessous, des bords et un contour.
        ObjectKind::Plane => Some(Shape::Cube),
        ObjectKind::Ramp => Some(Shape::Ramp),
        // Un escalier : des blocs de plus en plus hauts, l'un derrière l'autre.
        ObjectKind::Stairs => Some(Shape::Cube),
        ObjectKind::Asset { key } => match assets.shape(key) {
            Some(shape) => {
                let place = (position, rotation, size_m);
                let places = pieces_of(&shape, place, life, pose, who, footing);
                for (piece, place) in shape.pieces.iter().zip(places) {
                    let Some(place) = place else {
                        continue;
                    };
                    let mut material = piece.material;
                    material.matter = paint.matter;
                    // Un métal ou une matière faite soi-même gardent les couleurs du modèle
                    // (« Couleur de l'objet ») ; l'eau, la lave ou un hologramme les remplacent.
                    let keeps =
                        |m: Matter| matches!(m.kind, MatterKind::Metal | MatterKind::Custom(_));
                    if paint.matter.is_none_or(keeps) {
                        material.color *= tint;
                    } else {
                        material.color = tint;
                        material.texture = None;
                    }
                    descs.push(EntityDesc {
                        bones: place.bones,
                        face: place.face,
                        ..EntityDesc::shape(
                            Shape::Loaded(piece.mesh),
                            place.transform,
                            Material(material),
                        )
                    });
                }
                None
            }
            None => {
                placeholder = true;
                Some(Shape::Cube)
            }
        },
    };
    if let Some(shape) = builtin {
        // Les formes de base sont centrées sur leur milieu : on les remonte d'une demi-hauteur.
        let whole = match pose.stance(&[], position, rotation, size_m) {
            None => Transform {
                translation: placement.transform_point3(Vec3::new(0.0, 0.5, 0.0)),
                rotation,
                scale: size_m,
            },
            Some(stance) => {
                let (place, size) = stance.plain();
                Transform {
                    translation: place.transform_point3(Vec3::Y * 0.5 * size.y),
                    rotation: Quat::from_mat4(&place).normalize(),
                    scale: size,
                }
            }
        };
        let color = if placeholder {
            Vec3::from(PLACEHOLDER.map(super::srgb_to_linear))
        } else {
            tint
        };
        let mut material = Material::glossy(color, 0.2, 32.0);
        if !placeholder {
            material.0.matter = paint.matter;
        }
        if let ObjectKind::Stairs = kind {
            let steps = super::doc::stairs((size_m.y * 1000.0).round() as i32);
            descs.extend(treads(steps).map(|(middle, size)| {
                let place = Transform {
                    translation: whole.translation + whole.rotation * (middle * whole.scale),
                    rotation: whole.rotation,
                    scale: size * whole.scale,
                };
                EntityDesc::shape(shape, place, material)
            }));
        } else {
            descs.push(EntityDesc::shape(shape, whole, material));
        }
    }
    (descs, placeholder)
}
