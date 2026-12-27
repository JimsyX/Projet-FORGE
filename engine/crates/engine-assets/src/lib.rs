//! Les **ressources** du moteur : images (PNG, JPEG), modèles 3D (glTF 2.0, GLB) et sons
//! (WAV, Ogg Vorbis), décodés en Rust, sans carte graphique.
//!
//! - Tout est vérifié : taille du fichier, dimensions, nombre de sommets, durée, chemins.
//! - Le chargement se fait **par petites étapes** ([`Assets::pump`]) : l'image animée ne se
//!   fige jamais, même pendant la lecture d'un gros modèle.
//! - Les ressources sont gardées en mémoire dans un **cache** avec un budget : un fichier déjà
//!   chargé n'est pas relu, et les ressources inutilisées depuis longtemps sont libérées.

mod bundle;
mod error;
mod face;
mod format;
mod hash;
pub mod image;
mod limbs;
mod limits;
pub mod mannequin;
pub mod model;
pub mod sample;
mod skeleton;
pub mod sound;
mod store;

pub use bundle::Bundle;
pub use error::AssetError;
pub use format::{AssetKind, Format};
pub use image::ImageData;
pub use limits::Limits;
pub use model::{
    AlphaMode, Bounds, Instance, MaterialInfo, MeshPart, ModelData, Skeleton, decode_model,
};
pub use sound::SoundData;
pub use store::{Asset, AssetId, AssetInfo, Assets, PumpReport, Status};
