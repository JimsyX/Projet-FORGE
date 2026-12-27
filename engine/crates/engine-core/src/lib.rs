//! Fondations du moteur graphique de l'écosystème (phases 14a à 14k).
//!
//! Ce crate ne dépend d'aucune carte graphique : il décrit le temps de jeu ([`clock`]),
//! la boucle de jeu à pas fixe ([`step`]), les caméras ([`camera`]), les capacités de l'appareil
//! et le niveau de qualité choisi ([`caps`]), ce qu'il faut dessiner pour une image ([`frame`]),
//! les squelettes ([`rig`]), le corps humain ([`human`]) et le visage ([`face`]), les matières vivantes
//! ([`matter`]) et celles qu'on fait soi-même ([`recipe`]), et les calculs de la scène de démonstration
//! ([`demo`]).
//! Tout y est testable sans GPU.

pub mod camera;
pub mod caps;
pub mod clock;
pub mod demo;
pub mod face;
pub mod frame;
pub mod human;
pub mod matter;
pub mod recipe;
pub mod rig;
pub mod sharpness;
pub mod step;

/// Les calculs 3D (vecteurs, matrices, quaternions) : glam, la bibliothèque qu'utilise aussi Bevy.
pub use glam;

/// Version du moteur, affichée dans le Laboratoire moteur.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
