//! La caméra qui suit le héros vu de côté (14p-3).
//!
//! > En clair : elle suit le héros de gauche à droite, exactement. En hauteur, elle attend qu'il soit
//! > **posé** : pendant un saut, l'image ne monte ni ne descend, on voit donc bien où l'on va retomber.
//! > S'il monte ou tombe vraiment loin, elle le rattrape. Elle ne change rien à la partie : c'est
//! > seulement l'endroit d'où on la regarde.

use glam::Vec3;

use super::Body;

/// La part du chemin que la caméra rattrape à chaque pas (un dixième de seconde pour les deux tiers).
const CATCH_UP: f32 = 0.12;
/// En l'air, le héros peut monter de tant avant que la caméra ne suive (part de la hauteur visible).
const ROOM_ABOVE: f32 = 0.3;
/// Il ne sort jamais de l'image : elle est à tant de lui au plus (part de la hauteur visible).
const ROOM_AROUND: f32 = 0.36;
/// On regarde un peu au-dessus de lui (part de la hauteur visible) : on voit mieux où aller.
const LIFT: f32 = 0.1;
/// Plus loin que cela en un pas (en mètres), il a été déplacé : l'image y va d'un coup.
const JUMP_CUT: f32 = 1.0;

/// La hauteur que la caméra vise, d'un pas à l'autre.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Follow {
    /// La hauteur visée, celle qu'elle veut atteindre, la dernière place du héros et le pas.
    last: Option<(f32, f32, Vec3, u64)>,
}

impl Follow {
    /// Le point à viser au pas `step` de la partie. `height` : ce qu'on voit de haut, en mètres.
    /// `rests` : il est posé, ou le jeu n'a pas de pesanteur.
    pub fn aim(&mut self, hero: &Body, rests: bool, step: u64, height: f32) -> Vec3 {
        let feet = hero.position_m();
        let steps = |from: u64| step.checked_sub(from).unwrap_or(u64::MAX);
        let (mut y, mut goal) = match self.last {
            Some((y, goal, at, from))
                if steps(from) <= 60 && {
                    let far = JUMP_CUT * (steps(from).max(1) as f32);
                    (feet - at).length() <= far
                } =>
            {
                (y, goal)
            }
            // La partie commence, recommence, ou le héros vient d'être remis ailleurs.
            _ => (feet.y, feet.y),
        };
        if rests || feet.y < goal {
            goal = feet.y;
        } else {
            goal = goal.max(feet.y - ROOM_ABOVE * height);
        }
        for _ in 0..self.last.map_or(0, |(.., from)| steps(from).min(60)) {
            y += (goal - y) * CATCH_UP;
        }
        let room = ROOM_AROUND * height;
        y = y.clamp(feet.y - room, feet.y + room);
        self.last = Some((y, goal, feet, step));
        let middle = hero.center_m().y - feet.y;
        Vec3::new(feet.x, y + middle + LIFT * height, feet.z)
    }
}
