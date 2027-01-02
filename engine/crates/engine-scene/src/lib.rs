//! La scène du moteur (phases 14b et 14c) : des entités, leurs composants et les systèmes qui les
//! font vivre, la caméra et l'éclairage d'ensemble.
//!
//! **Façade** : l'ECS est `bevy_ecs`, mais rien de Bevy ne sort de ce crate. Le reste du moteur,
//! l'éditeur et, plus tard, les projets ne voient que [`Scene`], [`EntityId`] et nos composants
//! ([`Transform`], [`Shape`], [`Material`], [`Light`], [`Sprite`], [`Text`], [`Spin`]). On
//! pourra changer d'ECS sans toucher aux projets (ADR-112). La scène produit un
//! [`engine_core::frame::FrameData`] : le rendu ne connaît pas l'ECS.
//!
//! > En clair : une **entité** est un objet du jeu (un cube, un personnage), sans rien dedans.
//! > On lui ajoute des **composants** (une position, une couleur, une vitesse de rotation), et
//! > des **systèmes** font évoluer tous les objets qui ont les mêmes composants, à chaque pas.

mod components;
pub mod demo;
pub mod editor;
mod footing;
mod map_view;
mod model;
pub mod play;
mod pose;
mod scene;
mod sight;
mod speech;
mod visage;
mod walk;

pub use components::{
    Bones, Expression, Light, Material, Shape, Spin, Sprite, SpriteShape, Text, Transform,
};
pub use map_view::{MapView, Walls};
pub use model::{
    ModelPiece, Near, fit_on_floor, follow_body, natural_size, show_size, shown_ray, whole_body,
};
pub use pose::{Gesture, Motion, Pose, Rehearsal};
pub use scene::{EntityDesc, EntityId, MAX_AIM, MAX_ENTITIES, Scene, SceneCamera};
pub use sight::{Angle, MAX_WIDTH_M, MIN_WIDTH_M, show_width, shown_width};
pub use speech::Voice;
