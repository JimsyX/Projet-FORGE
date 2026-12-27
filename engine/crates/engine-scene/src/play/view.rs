//! La vue du mode jeu : elle tient les objets de la [`Scene`] à jour d'après la partie. Un objet
//! qui bouge est seulement déplacé ; un objet qui change de couleur ou réapparaît est recréé.

use glam::I64Vec3;

use super::{Body, Play};
use crate::editor::{AssetSource, Look, Paint, despawn, object_entities};
use crate::{EntityDesc, EntityId, Pose, Scene};

#[derive(Debug)]
struct Shown {
    position: I64Vec3,
    yaw: i64,
    tilt: Option<[i32; 4]>,
    color: [u8; 3],
    pose: Pose,
    entities: Vec<EntityId>,
    placeholder: bool,
}

/// Le lien entre les corps de la partie et les objets de la scène.
#[derive(Debug, Default)]
pub struct PlayView {
    shown: Vec<Option<Shown>>,
    revision: Option<u64>,
}

fn descs(who: usize, body: &Body, assets: &dyn AssetSource) -> (Vec<EntityDesc>, bool) {
    object_entities(
        &body.object.kind,
        &Look {
            placement: body.placement(),
            rotation: body.rotation(),
            size: body.object.size_m(),
            paint: Paint {
                color: body.color,
                matter: body.object.matter,
            },
            life: body.object.life.as_ref(),
            who: who as u64,
        },
        assets,
        &body.pose,
    )
}

fn spawn(scene: &mut Scene, who: usize, body: &Body, assets: &dyn AssetSource) -> Shown {
    let (descs, placeholder) = descs(who, body, assets);
    Shown {
        position: body.position,
        yaw: body.yaw,
        tilt: body.tilt,
        color: body.color,
        pose: body.pose,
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

    /// Met la scène à jour. `assets_changed` : de nouveaux modèles sont arrivés (les boîtes
    /// grises sont réessayées).
    pub fn sync(
        &mut self,
        play: &Play,
        scene: &mut Scene,
        assets: &dyn AssetSource,
        assets_changed: bool,
    ) {
        if self.revision == Some(play.revision()) && !assets_changed {
            return;
        }
        self.revision = Some(play.revision());
        let bodies = play.bodies();
        if self.shown.len() != bodies.len() {
            self.clear(scene);
            self.shown.resize_with(bodies.len(), || None);
        }
        for (i, (slot, body)) in self.shown.iter_mut().zip(bodies).enumerate() {
            if !body.visible {
                if let Some(old) = slot.take() {
                    despawn(scene, &old.entities);
                }
                continue;
            }
            let respawn = match slot {
                None => true,
                Some(s) => s.color != body.color || (assets_changed && s.placeholder),
            };
            if !respawn
                && let Some(s) = slot.as_mut()
                && (s.position != body.position
                    || s.yaw != body.yaw
                    || s.tilt != body.tilt
                    || s.pose != body.pose)
            {
                let (descs, _) = descs(i, body, assets);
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
                    continue;
                }
            } else if !respawn {
                continue;
            }
            if let Some(old) = slot.take() {
                despawn(scene, &old.entities);
            }
            *slot = Some(spawn(scene, i, body, assets));
        }
    }

    /// Retire de la scène tout ce que la vue y a mis.
    pub fn clear(&mut self, scene: &mut Scene) {
        for shown in std::mem::take(&mut self.shown).into_iter().flatten() {
            despawn(scene, &shown.entities);
        }
        self.revision = None;
    }
}
