//! Ce qu'une image n'a pas besoin de dessiner : les objets hors du champ, et les triangles plus petits
//! qu'un point de l'écran.

use std::collections::HashMap;
use std::ops::Range;

use engine_core::glam::{Mat4, Vec3, Vec4};

use crate::style::Bounds;

/// Une forme plus simple que cela est toujours dessinée entière.
const SMALLEST: usize = 1500 * 3;
/// En combien de cases de côté chaque version allégée range la forme. Elle ne sert que si une case tient
/// dans un point de l'écran : on ne voit pas la différence.
const CELLS: [u16; 3] = [96, 48, 24];
/// Une version allégée doit retirer au moins ce tiers des triangles…
const WORTH: f32 = 2.0 / 3.0;
/// … et garder la surface : des barreaux plus fins qu'une case ne doivent pas disparaître.
const AREA: f32 = 0.95;

/// Les versions d'une forme, de la plus détaillée à la plus simple : mêmes sommets, moins de triangles.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Levels {
    /// La place de ses triangles, et la taille à l'écran (en points) jusqu'où elle suffit.
    of: Vec<(Range<u32>, f32)>,
}

impl Levels {
    pub fn whole(count: u32) -> Self {
        Self {
            of: vec![(0..count, f32::INFINITY)],
        }
    }

    /// Ajoute à `indices` les versions allégées qui en valent la peine.
    pub fn build(positions: &[[f32; 3]], indices: &mut Vec<u32>) -> Self {
        let mut levels = Self::whole(indices.len() as u32);
        if indices.len() < SMALLEST {
            return levels;
        }
        let Some(bounds) = Bounds::of(positions.iter().map(|&p| p.into())) else {
            return levels;
        };
        let size = bounds.half.max_element() * 2.0;
        if size <= 0.0 {
            return levels;
        }
        let low = bounds.center - bounds.half;
        let whole = indices.clone();
        let area = surface(positions, &whole);
        // Un endroit partagé par plusieurs sommets (le bord d'une image, une arête) attire ceux de sa
        // case : les deux côtés vont au même point, et rien ne s'ouvre entre eux.
        let mut shared: HashMap<[u32; 3], u32> = HashMap::with_capacity(positions.len());
        for p in positions {
            *shared.entry(p.map(f32::to_bits)).or_default() += 1;
        }
        let seam: Vec<bool> = (positions.iter())
            .map(|p| shared[&p.map(f32::to_bits)] > 1)
            .collect();
        let parts = parts(positions.len(), &whole);
        let mut last = whole.len();
        for cells in CELLS {
            let step = size / f32::from(cells);
            let mut chosen: HashMap<(u32, [u16; 3]), (u32, Rank)> = HashMap::new();
            let places: Vec<_> = (positions.iter().zip(&parts).enumerate())
                .map(|(n, (&p, &part))| {
                    let at = (Vec3::from(p) - low) / step;
                    let cell = at.floor().to_array().map(|c| (c as u16).min(cells - 1));
                    let away = (at - at.floor() - 0.5).length_squared();
                    let rank = if seam[n] {
                        Rank::Seam(p.map(f32::to_bits))
                    } else {
                        Rank::Inside(away.to_bits())
                    };
                    let key = (part, cell);
                    let best = chosen.entry(key).or_insert((n as u32, rank));
                    if rank < best.1 {
                        *best = (n as u32, rank);
                    }
                    key
                })
                .collect();
            let start = indices.len();
            for t in whole.chunks_exact(3) {
                let t = [t[0], t[1], t[2]].map(|v| chosen[&places[v as usize]].0);
                let at = t.map(|v| positions[v as usize]);
                if at[0] != at[1] && at[1] != at[2] && at[2] != at[0] {
                    indices.extend(t);
                }
            }
            let count = indices.len() - start;
            if count as f32 > last as f32 * WORTH
                || surface(positions, &indices[start..]) < area * AREA
            {
                indices.truncate(start);
                continue;
            }
            last = count;
            let range = start as u32..indices.len() as u32;
            levels.of.push((range, f32::from(cells)));
        }
        levels
    }

    /// La version qui suffit à un objet de cette taille à l'écran, en points.
    pub fn fit(&self, size: f32) -> u8 {
        (self.of.iter().rposition(|(_, most)| size <= *most)).map_or(0, |k| k as u8)
    }

    pub fn range(&self, level: u8) -> Range<u32> {
        self.of[usize::from(level).min(self.of.len() - 1)].0.clone()
    }
}

/// Le meilleur sommet pour représenter sa case : d'abord un bord, toujours le même vu de chaque côté.
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd)]
enum Rank {
    Seam([u32; 3]),
    Inside(u32),
}

/// Le morceau de chaque sommet : deux sommets que des triangles relient sont du même.
fn parts(count: usize, indices: &[u32]) -> Vec<u32> {
    fn root(of: &mut [u32], mut v: u32) -> u32 {
        while of[v as usize] != v {
            of[v as usize] = of[of[v as usize] as usize];
            v = of[v as usize];
        }
        v
    }
    let mut of: Vec<u32> = (0..count as u32).collect();
    for t in indices.chunks_exact(3) {
        let a = root(&mut of, t[0]);
        for &v in &t[1..] {
            let b = root(&mut of, v);
            of[b as usize] = a;
        }
    }
    (0..count as u32).map(|v| root(&mut of, v)).collect()
}

fn surface(positions: &[[f32; 3]], indices: &[u32]) -> f32 {
    (indices.chunks_exact(3))
        .map(|t| {
            let [a, b, c] = [t[0], t[1], t[2]].map(|v| Vec3::from(positions[v as usize]));
            (b - a).cross(c - a).length()
        })
        .sum()
}

/// Le champ d'une caméra (ou du soleil) : six côtés.
pub(crate) struct Field([Vec4; 6]);

impl Field {
    pub fn of(matrix: &Mat4) -> Self {
        let [x, y, z, w] = matrix.transpose().to_cols_array_2d().map(Vec4::from);
        Self([w + x, w - x, w + y, w - y, z, w - z])
    }

    /// Faux seulement si la boîte est tout entière hors du champ.
    pub fn sees(&self, bounds: &Bounds) -> bool {
        // Un peu de marge pour les arrondis.
        let half = bounds.half * 1.001 + 0.001;
        !(self.0.iter())
            .any(|side| side.dot(bounds.center.extend(1.0)) + side.truncate().abs().dot(half) < 0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh;

    fn ball(segments: u16, rings: u16) -> (Vec<[f32; 3]>, Vec<u32>) {
        let (v, i) = mesh::sphere(segments, rings);
        (
            v.iter().map(|v| v.position).collect(),
            i.into_iter().map(u32::from).collect(),
        )
    }

    #[test]
    fn a_detailed_shape_gets_lighter_versions_with_the_same_points() {
        let (positions, mut indices) = ball(360, 180);
        let full = indices.len() as u32;
        let levels = Levels::build(&positions, &mut indices);
        assert!(levels.of.len() >= 3, "{:?}", levels.of);
        assert_eq!(levels.range(0), 0..full);
        assert!(indices.iter().all(|&i| (i as usize) < positions.len()));
        for pair in levels.of.windows(2) {
            assert!(pair[1].0.len() * 3 <= pair[0].0.len() * 2);
            assert_eq!(pair[0].0.end, pair[1].0.start);
        }
        // Chaque triangle allégé regarde toujours vers l'extérieur.
        for k in 1..levels.of.len() as u8 {
            let r = levels.range(k);
            let mut wrong = 0;
            for t in indices[r.start as usize..r.end as usize].chunks_exact(3) {
                let [a, b, c] = [t[0], t[1], t[2]].map(|v| Vec3::from(positions[v as usize]));
                wrong += usize::from((b - a).cross(c - a).dot(a + b + c) < 0.0);
            }
            assert!(
                wrong * 200 <= r.len() / 3,
                "{wrong} à l'envers, version {k}"
            );
        }
        assert_eq!(levels.fit(f32::INFINITY), 0);
        assert_eq!(levels.fit(f32::NAN), 0);
        assert_eq!(levels.fit(97.0), 0);
        assert_eq!(levels.fit(90.0), 1);
        assert_eq!(usize::from(levels.fit(3.0)), levels.of.len() - 1);
        assert_eq!(levels.range(9), levels.range(levels.of.len() as u8 - 1));
    }

    #[test]
    fn simple_or_thin_shapes_stay_whole() {
        let (positions, mut indices) = ball(16, 8);
        let count = indices.len() as u32;
        assert_eq!(
            Levels::build(&positions, &mut indices),
            Levels::whole(count)
        );
        // Une grille de barreaux très fins : allégée, elle aurait disparu.
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        for n in 0..1200u32 {
            let x = n as f32;
            positions.extend([[x, 0.0, 0.0], [x + 0.1, 0.0, 0.0], [x + 0.1, 1200.0, 0.0]]);
            positions.push([x, 1200.0, 0.0]);
            let at = n * 4;
            indices.extend([at, at + 1, at + 2, at, at + 2, at + 3]);
        }
        let count = indices.len() as u32;
        assert_eq!(
            Levels::build(&positions, &mut indices),
            Levels::whole(count)
        );
        // Tous les points au même endroit, ou impossibles : pas d'erreur.
        for p in [[1.0; 3], [f32::NAN; 3]] {
            let mut indices = vec![0; SMALLEST];
            let levels = Levels::build(&[p], &mut indices);
            assert_eq!(levels, Levels::whole(SMALLEST as u32));
        }
    }

    #[test]
    fn only_what_is_entirely_outside_is_left_out() {
        use engine_core::camera::{Camera, Projection};
        let box_at = |x: f32, y: f32, z: f32| Bounds {
            center: Vec3::new(x, y, z),
            half: Vec3::splat(0.5),
        };
        let straight = |projection| {
            let camera = Camera::new(Vec3::ZERO, Vec3::NEG_Z, projection);
            Field::of(&camera.view_projection(1.0))
        };
        let near = straight(engine_core::demo::camera().projection);
        assert!(near.sees(&box_at(0.0, 0.0, -10.0)));
        assert!(!near.sees(&box_at(0.0, 0.0, 10.0)), "derrière");
        assert!(!near.sees(&box_at(40.0, 0.0, -10.0)), "à droite");
        assert!(!near.sees(&box_at(0.0, -40.0, -10.0)), "en bas");
        // L'œil est dans la boîte : elle se voit.
        let around = Bounds {
            center: Vec3::ZERO,
            half: Vec3::splat(300.0),
        };
        assert!(near.sees(&around));
        // Une place impossible à calculer : dans le doute, on dessine.
        assert!(near.sees(&box_at(f32::NAN, 0.0, 0.0)));
        let flat = straight(Projection::Orthographic {
            height: 10.0,
            near: 0.1,
            far: 100.0,
        });
        assert!(flat.sees(&box_at(5.4, 0.0, -10.0)));
        assert!(!flat.sees(&box_at(5.6, 0.0, -10.0)));
    }
}
