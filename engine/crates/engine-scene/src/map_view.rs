//! La carte (ses sols et ses murs) à l'écran, dans l'éditeur comme pendant une partie.
//!
//! > En clair : un mur entre l'œil et le héros le cacherait. Il est alors **coupé** : on n'en voit que le
//! > pied, le temps qu'il gêne. Il arrête toujours le héros ; seule l'image change.

use engine_map::{Map, Solid, SolidKind};
use glam::{Quat, Vec3};

use crate::components::{Material, Shape, Transform};
use crate::editor::srgb_to_linear;
use crate::{EntityDesc, EntityId, Scene};

/// On coupe un mur un peu avant qu'il ne cache ce qu'on regarde : il faut voir autour aussi.
const MARGIN: f32 = 1.0;
/// Le bloc qui frôle la ligne du regard gêne déjà.
const AROUND: f32 = 0.4;

/// Comment montrer les murs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Walls {
    /// Entiers, sauf ceux qui cachent ce point.
    Around(Vec3),
    /// Tous coupés : on voit toutes les pièces d'un coup.
    Low,
}

#[derive(Debug, Default)]
pub struct MapView {
    map: Option<Map>,
    /// Chaque boîte, si elle est coupée, et ce qui la montre.
    shown: Vec<(Solid, bool, Option<EntityId>)>,
}

fn metres(v: [i32; 3]) -> Vec3 {
    Vec3::from_array(v.map(|mm| mm as f32 / 1000.0))
}

/// Cette boîte cache-t-elle `focus` à l'œil ?
fn hides(s: &Solid, eye: Vec3, focus: Vec3) -> bool {
    let (min, max) = (metres(s.min), metres(s.max));
    let sight = focus - eye;
    // La hauteur du regard là où il passe la boîte (`t` : 0 à l'œil, 1 au point visé).
    let over = |t: f32| eye.y + sight.y * t < max.y + MARGIN;
    match s.kind {
        SolidKind::Floor => false,
        // Toute la façade se coupe d'un trait, même loin sur les côtés : c'est plus calme à l'écran.
        SolidKind::WallX | SolidKind::WallZ => {
            let axis = if s.kind == SolidKind::WallX { 2 } else { 0 };
            let middle = (min[axis] + max[axis]) / 2.0;
            let (e, f) = (eye[axis] - middle, focus[axis] - middle);
            e * f < 0.0 && over(e / (e - f))
        }
        SolidKind::Block => {
            let (mut near, mut far) = (0.0f32, 1.0f32);
            for axis in [0, 2] {
                let (low, high) = (min[axis] - AROUND, max[axis] + AROUND);
                if sight[axis].abs() < 1e-6 {
                    if eye[axis] < low || eye[axis] > high {
                        return false;
                    }
                    continue;
                }
                let (a, b) = (
                    (low - eye[axis]) / sight[axis],
                    (high - eye[axis]) / sight[axis],
                );
                near = near.max(a.min(b));
                far = far.min(a.max(b));
            }
            near < far && over(far)
        }
    }
}

fn spawn(scene: &mut Scene, solid: &Solid, low: bool) -> Option<EntityId> {
    let solid = if low { solid.cut()? } else { *solid };
    let (min, max) = (metres(solid.min), metres(solid.max));
    scene.spawn(EntityDesc::shape(
        Shape::Cube,
        Transform {
            translation: (min + max) / 2.0,
            rotation: Quat::IDENTITY,
            scale: max - min,
        },
        Material::color(Vec3::from(solid.color.map(srgb_to_linear))),
    ))
}

impl MapView {
    pub fn new() -> Self {
        Self::default()
    }

    /// Met les sols et les murs à jour, pour la caméra du moment. Ne fait rien si rien n'a changé.
    pub fn sync(&mut self, scene: &mut Scene, map: Option<&Map>, walls: Walls) {
        if self.map.as_ref() != map {
            self.change(scene, map);
        }
        if self.shown.is_empty() {
            return;
        }
        let eye = scene.camera().camera().eye;
        for (solid, low, entity) in &mut self.shown {
            let wanted = match walls {
                Walls::Low => solid.kind != SolidKind::Floor,
                Walls::Around(focus) => hides(solid, eye, focus),
            };
            if wanted != *low {
                if let Some(e) = entity.take() {
                    scene.despawn(e);
                }
                (*low, *entity) = (wanted, spawn(scene, solid, wanted));
            }
        }
    }

    /// Une autre carte : les boîtes qui n'ont pas changé restent en place.
    fn change(&mut self, scene: &mut Scene, map: Option<&Map>) {
        let mut before = std::mem::take(&mut self.shown);
        for solid in map.map(Map::solids).unwrap_or_default() {
            let same = before.iter().position(|(s, ..)| *s == solid);
            self.shown.push(match same {
                Some(i) => before.swap_remove(i),
                None => (solid, false, spawn(scene, &solid, false)),
            });
        }
        for entity in before.into_iter().filter_map(|(_, _, e)| e) {
            scene.despawn(entity);
        }
        self.map = map.cloned();
    }

    /// Combien de murs sont coupés en ce moment.
    pub fn cut_count(&self) -> usize {
        self.shown.iter().filter(|(_, low, _)| *low).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SceneCamera, demo};
    use engine_map::Starter;

    fn heights(view: &MapView, scene: &Scene) -> Vec<(SolidKind, [f32; 2], f32)> {
        (view.shown.iter())
            .filter_map(|(s, _, e)| {
                let t = scene.transform((*e)?)?;
                let top = t.translation.y + t.scale.y / 2.0;
                Some((s.kind, [t.translation.x, t.translation.z], top))
            })
            .collect()
    }

    #[test]
    fn the_wall_in_front_of_the_hero_is_cut_and_comes_back() {
        let mut scene = Scene::new();
        demo::editor(&mut scene);
        let empty = scene.len();
        let map = Map::starter(Starter::Room);
        let mut view = MapView::new();
        // La pièce va de z = -3 à z = 3, l'œil est à z = 7 : le mur de devant est coupé.
        view.sync(
            &mut scene,
            Some(&map),
            Walls::Around(Vec3::new(0.0, 0.9, 0.0)),
        );
        for (kind, at, top) in heights(&view, &scene) {
            if kind == SolidKind::WallX {
                assert_eq!(top < 0.3, at[1] > 2.0, "{at:?} {top}");
            }
        }
        assert!(view.cut_count() > 0);
        // Le héros sort devant la maison : plus rien ne le cache de ce côté.
        view.sync(
            &mut scene,
            Some(&map),
            Walls::Around(Vec3::new(4.2, 0.9, 5.0)),
        );
        assert_eq!(view.cut_count(), 0);
        view.sync(&mut scene, Some(&map), Walls::Low);
        assert!(heights(&view, &scene).iter().all(|h| h.2 < 0.3));
        // Une autre caméra, un autre mur coupé.
        let SceneCamera::Orbit(mut orbit) = scene.camera() else {
            panic!("pas d'orbite")
        };
        orbit.yaw += std::f32::consts::PI;
        scene.set_camera(SceneCamera::Orbit(orbit));
        view.sync(
            &mut scene,
            Some(&map),
            Walls::Around(Vec3::new(0.0, 0.9, 0.0)),
        );
        for (kind, at, top) in heights(&view, &scene) {
            if kind == SolidKind::WallX {
                // L'appui d'une fenêtre est trop bas pour cacher quoi que ce soit : il reste.
                assert_eq!(top < 1.0, at[1] < -2.0, "{at:?} {top}");
            }
        }
        view.sync(&mut scene, None, Walls::Low);
        assert_eq!(scene.len(), empty);
    }

    #[test]
    fn a_block_is_cut_only_on_the_line_of_sight() {
        let block = Solid {
            kind: SolidKind::Block,
            min: [-500, 0, 1500],
            max: [500, 2500, 2500],
            color: [0; 3],
        };
        let eye = Vec3::new(0.0, 4.0, 6.0);
        assert!(hides(&block, eye, Vec3::new(0.0, 0.9, 0.0)));
        assert!(!hides(&block, eye, Vec3::new(4.0, 0.9, 2.0)));
        assert!(!hides(&block, eye, Vec3::new(0.0, 0.9, 4.0)));
        // Vu de très haut, il ne cache rien.
        assert!(!hides(
            &block,
            Vec3::new(0.0, 40.0, 3.0),
            Vec3::new(0.0, 0.9, 0.0)
        ));
    }
}
