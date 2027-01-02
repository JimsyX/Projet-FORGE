//! La vue du mode jeu : elle tient les objets de la [`Scene`] à jour d'après la partie. Un objet
//! qui bouge est seulement déplacé ; un objet qui change de couleur ou réapparaît est recréé.

use glam::{I64Vec3, Mat4, Vec3};

use super::{Body, FINE, Play, yaw_radians};
use crate::editor::{AssetSource, Look, ObjectKind, Paint, despawn, object_entities};
use crate::footing::{Footing, Tread};
use crate::walk::walks_by_forge;
use crate::{EntityDesc, EntityId, Pose, Scene};

#[derive(Debug)]
struct Shown {
    position: I64Vec3,
    yaw: i64,
    tilt: Option<[i32; 4]>,
    color: [u8; 3],
    pose: Pose,
    footing: Option<Footing>,
    entities: Vec<EntityId>,
    placeholder: bool,
}

/// Le lien entre les corps de la partie et les objets de la scène.
#[derive(Debug, Default)]
pub struct PlayView {
    shown: Vec<Option<Shown>>,
    revision: Option<u64>,
    /// En marchant juste (14q-4) : comment chacun tient sur ses pieds, et si l'un d'eux a bougé.
    footings: Vec<Option<Footing>>,
    stepped: bool,
}

fn descs(
    who: usize,
    body: &Body,
    footing: Option<&Footing>,
    assets: &dyn AssetSource,
) -> (Vec<EntityDesc>, bool) {
    let rise = Vec3::Y * footing.map_or(0.0, Footing::rise);
    object_entities(
        &body.object.kind,
        &Look {
            placement: Mat4::from_translation(rise) * body.placement(),
            rotation: body.rotation(),
            size: body.object.size_m(),
            paint: Paint {
                color: body.color,
                matter: body.object.matter,
            },
            life: body.object.life.as_ref(),
            who: who as u64,
            footing,
        },
        assets,
        &body.pose,
    )
}

fn spawn(
    scene: &mut Scene,
    who: usize,
    body: &Body,
    footing: Option<&Footing>,
    assets: &dyn AssetSource,
) -> Shown {
    let (descs, placeholder) = descs(who, body, footing, assets);
    Shown {
        position: body.position,
        yaw: body.yaw,
        tilt: body.tilt,
        color: body.color,
        pose: body.pose,
        footing: footing.copied(),
        entities: descs.into_iter().filter_map(|d| scene.spawn(d)).collect(),
        placeholder,
    }
}

impl PlayView {
    pub fn new() -> Self {
        Self::default()
    }

    /// Les objets de la scène qui montrent le corps n° `index` de la partie.
    pub fn entities(&self, index: usize) -> &[EntityId] {
        self.shown
            .get(index)
            .and_then(Option::as_ref)
            .map_or(&[], |s| &s.entities)
    }

    /// Nombre d'objets de la scène montrés pour la partie.
    pub fn entity_count(&self) -> usize {
        self.shown.iter().flatten().map(|s| s.entities.len()).sum()
    }

    /// Fait marcher juste ceux qui marchent (14q-4). À appeler après chaque pas de la partie : une image peut
    /// en montrer plusieurs, et les pieds doivent les avoir tous vus.
    pub fn tread(&mut self, play: &Play, assets: &dyn AssetSource) {
        if play.gait().is_none() {
            return;
        }
        let bodies = play.bodies();
        self.footings.resize(bodies.len(), None);
        for (i, (footing, body)) in self.footings.iter_mut().zip(bodies).enumerate() {
            if !play.strides(i) {
                *footing = None;
                continue;
            }
            let shape = match &body.object.kind {
                ObjectKind::Asset { key } => assets.shape(key),
                _ => None,
            };
            let rig = (shape.as_ref().and_then(|s| s.rig.as_ref()))
                .zip(body.object.life.as_ref())
                .filter(|(asset, life)| walks_by_forge(asset.rig, life));
            let metres = |v: I64Vec3| (v.as_dvec3() / (FINE as f64 * 1000.0)).as_vec3();
            // Sans physique, il marche sur le vide : le sol est à ses pieds.
            let level = body.position_m().y;
            let floor = |from: Vec3, reach: f32| match play.falls() {
                true => play.floor_under(from, reach),
                false => Some(level),
            };
            let tread = Tread {
                body: rig.map(|(asset, _)| (asset, body.object.size_m())),
                pose: &body.pose,
                at: body.position_m(),
                yaw: yaw_radians(body.yaw) as f32,
                went: metres(body.went()),
                carried: footing
                    .map_or(Vec3::ZERO, |f| metres(body.position - body.went()) - f.at()),
                aloft: play.aloft(i),
                floor: &floor,
            };
            match footing {
                Some(f) => self.stepped |= f.tread(&tread),
                None => {
                    *footing = Some(Footing::new(&tread));
                    self.stepped = true;
                }
            }
        }
    }

    /// De combien on voit ce corps plus haut que sa place (14q-4), en mètres : la caméra monte un escalier avec
    /// lui, sans à-coup.
    pub fn rise(&self, index: usize) -> f32 {
        (self.footings.get(index).and_then(Option::as_ref)).map_or(0.0, Footing::rides)
    }

    /// Met la scène à jour. `assets_changed` : de nouveaux modèles sont arrivés (les boîtes
    /// grises sont réessayées).
    pub fn sync(
        &mut self,
        play: &Play,
        scene: &mut Scene,
        assets: &dyn AssetSource,
        assets_changed: bool,
    ) {
        let stepped = std::mem::take(&mut self.stepped);
        if self.revision == Some(play.revision()) && !assets_changed && !stepped {
            return;
        }
        self.revision = Some(play.revision());
        let bodies = play.bodies();
        if self.shown.len() != bodies.len() {
            for shown in std::mem::take(&mut self.shown).into_iter().flatten() {
                despawn(scene, &shown.entities);
            }
            self.shown.resize_with(bodies.len(), || None);
        }
        for (i, (slot, body)) in self.shown.iter_mut().zip(bodies).enumerate() {
            if !body.visible || play.is_wall(i) {
                if let Some(old) = slot.take() {
                    despawn(scene, &old.entities);
                }
                continue;
            }
            let footing = self.footings.get(i).and_then(Option::as_ref);
            let respawn = match slot {
                None => true,
                Some(s) => s.color != body.color || (assets_changed && s.placeholder),
            };
            if !respawn
                && let Some(s) = slot.as_mut()
                && (s.position != body.position
                    || s.yaw != body.yaw
                    || s.tilt != body.tilt
                    || s.pose != body.pose
                    || s.footing.as_ref() != footing)
            {
                let (descs, _) = descs(i, body, footing, assets);
                if descs.len() == s.entities.len() {
                    for (e, d) in s.entities.iter().zip(descs) {
                        scene.set_transform(*e, d.transform);
                        if let Some(bones) = d.bones {
                            scene.set_bones(*e, bones);
                        }
                        scene.set_face(*e, d.face);
                    }
                    s.position = body.position;
                    s.yaw = body.yaw;
                    s.tilt = body.tilt;
                    s.pose = body.pose;
                    s.footing = footing.copied();
                    continue;
                }
            } else if !respawn {
                continue;
            }
            if let Some(old) = slot.take() {
                despawn(scene, &old.entities);
            }
            *slot = Some(spawn(scene, i, body, footing, assets));
        }
    }

    /// Retire de la scène tout ce que la vue y a mis.
    pub fn clear(&mut self, scene: &mut Scene) {
        for shown in std::mem::take(&mut self.shown).into_iter().flatten() {
            despawn(scene, &shown.entities);
        }
        self.revision = None;
        self.footings.clear();
    }
}
