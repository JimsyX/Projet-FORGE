//! Les cartes fermées : des pièces, des arènes et des couloirs dessinés sur un plan.
//!
//! > En clair : une carte est une feuille quadrillée de 64 m sur 64 m, une case par mètre. Chaque case
//! > appartient à une pièce, à un bloc plein, ou à rien. Les **murs ne sont jamais dessinés ni gardés** :
//! > ils se calculent, partout où deux cases voisines n'appartiennent pas à la même pièce. On ne garde
//! > que ce que la personne a choisi : les pièces, les portes, les fenêtres, les couleurs.
//!
//! Tout est en nombres entiers (cases, millimètres) : le même plan donne les mêmes murs et le même
//! fichier sur tous les appareils. Ce crate ne dépend de rien : l'affichage et la physique reçoivent
//! seulement des boîtes ([`Map::solids`]).

mod file;
mod plan;
mod solids;
mod starters;

pub use file::{FILE_VERSION, MAX_FILE_BYTES, MapFileError};
pub use plan::{
    BLOCK, Cell, EMPTY, Edge, MAX_HEIGHT_MM, MAX_ROOMS, MIN_HEIGHT_MM, Map, MapError, MapOp,
    Opening, Rect, Room, SIDE,
};
pub use solids::{DOOR_MM, LOW_MM, MAX_SOLIDS, SILL_MM, Solid, SolidKind, WALL_MM};
pub use starters::Starter;
