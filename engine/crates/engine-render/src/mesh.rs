//! Maillages : les sommets envoyés à la carte graphique. Les formes de base (phase 14c) sont
//! calculées au démarrage : rien à télécharger.

use bytemuck::{Pod, Zeroable};
use engine_core::frame::MeshKind;

/// Un sommet : position, direction de la face (normale), couleur linéaire et coordonnées dans
/// l'image posée sur la surface (0 à 1, origine en haut à gauche, comme glTF).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 3],
    pub uv: [f32; 2],
}

/// Le même sommet, rangé serré pour la carte graphique (vertex.wgsl) : 24 octets au lieu de 44.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct Packed {
    position: [f32; 3],
    /// 14 bits et 14 bits : la normale, posée sur un octaèdre déplié (à moins de deux centièmes de degré
    /// près) ; 4 bits : la couleur, 0 pour blanc.
    bits: u32,
    uv: [f32; 2],
}

/// La moitié de ce que 14 bits peuvent compter : 0 tombe juste.
const HALF: f32 = 8191.0;

impl From<Vertex> for Packed {
    fn from(v: Vertex) -> Self {
        let [x, y, z] = v.normal;
        let size = x.abs() + y.abs() + z.abs();
        let (x, y) = if size > 0.0 && size.is_finite() {
            let (x, y) = (x / size, y / size);
            if z >= 0.0 {
                (x, y)
            } else {
                let fold = |a: f32, b: f32| (1.0 - b.abs()) * if a < 0.0 { -1.0 } else { 1.0 };
                (fold(x, y), fold(y, x))
            }
        } else {
            (0.0, 0.0)
        };
        let bits = |c: f32| (c * HALF + HALF).round() as u32;
        let color = COLORS.iter().position(|c| *c == v.color);
        Self {
            position: v.position,
            bits: bits(x) | bits(y) << 14 | color.map_or(0, |k| k as u32 + 1) << 28,
            uv: v.uv,
        }
    }
}

impl Packed {
    const ATTRIBUTES: [wgpu::VertexAttribute; 3] = wgpu::vertex_attr_array![
        0 => Float32x3, 1 => Uint32, 9 => Float32x2
    ];

    pub fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Self>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &Self::ATTRIBUTES,
        }
    }
}

/// Les couleurs des six faces du cube d'essai ; les mêmes que dans vertex.wgsl.
const COLORS: [[f32; 3]; 6] = [
    [0.95, 0.40, 0.10],
    [0.10, 0.45, 0.95],
    [0.20, 0.80, 0.45],
    [0.85, 0.20, 0.55],
    [0.95, 0.80, 0.20],
    [0.45, 0.30, 0.90],
];

/// Une face : normale, axe « droite », axe « haut », couleur.
type Face = ([f32; 3], [f32; 3], [f32; 3], [f32; 3]);

/// Un maillage : sommets et indices (trois par triangle, sens inverse des aiguilles d'une montre
/// vu de l'extérieur).
pub type MeshData = (Vec<Vertex>, Vec<u16>);

pub(crate) const WHITE: [f32; 3] = [1.0, 1.0, 1.0];

/// Le maillage d'une forme de base (voir [`MeshKind`] pour leurs tailles) ; vide pour une forme
/// chargée.
pub fn build(kind: MeshKind) -> MeshData {
    match kind {
        MeshKind::ColorCube => color_cube(),
        MeshKind::Cube => box_with(|_| WHITE),
        MeshKind::Sphere => sphere(32, 16),
        MeshKind::Cylinder => cylinder(32),
        MeshKind::Plane => plane(),
        MeshKind::Ramp => ramp(),
        // Une forme chargée arrive par `Renderer::upload_mesh`, pas d'ici.
        MeshKind::Loaded(_) => (Vec::new(), Vec::new()),
    }
}

/// Le cube d'essai des phases 14a et 14b, une couleur par face (couleurs de l'écosystème).
pub fn color_cube() -> MeshData {
    box_with(|face| COLORS[face])
}

/// Un cube d'une unité de côté, centré, avec la couleur de chaque face.
fn box_with(color: impl Fn(usize) -> [f32; 3]) -> MeshData {
    let faces: [Face; 6] = [
        ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], color(0)),
        (
            [0.0, 0.0, -1.0],
            [-1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            color(1),
        ),
        ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0], color(2)),
        ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0], color(3)),
        ([0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0], color(4)),
        ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0], color(5)),
    ];
    let mut vertices = Vec::with_capacity(24);
    let mut indices = Vec::with_capacity(36);
    for (n, r, up, color) in faces {
        let base = vertices.len() as u16;
        for (sr, su) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
            let p = |i: usize| 0.5 * (n[i] + sr * r[i] + su * up[i]);
            vertices.push(Vertex {
                position: [p(0), p(1), p(2)],
                normal: n,
                color,
                uv: [0.5 + 0.5 * sr, 0.5 - 0.5 * su],
            });
        }
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

/// Une sphère de 1 de diamètre : `segments` tranches autour, `rings` bandes du pôle sud au
/// pôle nord.
pub fn sphere(segments: u16, rings: u16) -> MeshData {
    let mut vertices = Vec::new();
    for ring in 0..=rings {
        let phi = std::f32::consts::PI * f32::from(ring) / f32::from(rings);
        let (y, r) = (-phi.cos(), phi.sin());
        for seg in 0..=segments {
            let theta = std::f32::consts::TAU * f32::from(seg) / f32::from(segments);
            let n = [r * theta.sin(), y, r * theta.cos()];
            vertices.push(Vertex {
                position: n.map(|c| c * 0.5),
                normal: n,
                color: WHITE,
                uv: [
                    f32::from(seg) / f32::from(segments),
                    1.0 - f32::from(ring) / f32::from(rings),
                ],
            });
        }
    }
    let row = segments + 1;
    let mut indices = Vec::new();
    for ring in 0..rings {
        for seg in 0..segments {
            let a = ring * row + seg;
            let (b, c, d) = (a + 1, a + row, a + row + 1);
            // Aux pôles, une seule rangée de triangles (pas de triangles aplatis).
            if ring > 0 {
                indices.extend_from_slice(&[a, b, d]);
            }
            if ring + 1 < rings {
                indices.extend_from_slice(&[a, d, c]);
            }
        }
    }
    (vertices, indices)
}

/// Un cylindre debout de 1 de diamètre et de 1 de haut, centré, fermé en haut et en bas.
pub fn cylinder(segments: u16) -> MeshData {
    let mut vertices = Vec::new();
    let mut indices = Vec::new();
    let around = |seg: u16| {
        let theta = std::f32::consts::TAU * f32::from(seg) / f32::from(segments);
        (theta.sin(), theta.cos())
    };
    // Le côté : deux sommets (bas, haut) par tranche, normale vers l'extérieur.
    for seg in 0..=segments {
        let (x, z) = around(seg);
        for y in [-0.5, 0.5] {
            vertices.push(Vertex {
                position: [x * 0.5, y, z * 0.5],
                normal: [x, 0.0, z],
                color: WHITE,
                uv: [f32::from(seg) / f32::from(segments), 0.5 - y],
            });
        }
    }
    for seg in 0..segments {
        let a = seg * 2;
        indices.extend_from_slice(&[a, a + 2, a + 3, a, a + 3, a + 1]);
    }
    // Les deux disques.
    for (y, ny) in [(0.5, 1.0), (-0.5, -1.0)] {
        let centre = vertices.len() as u16;
        let normal = [0.0, ny, 0.0];
        vertices.push(Vertex {
            position: [0.0, y, 0.0],
            normal,
            color: WHITE,
            uv: [0.5, 0.5],
        });
        for seg in 0..=segments {
            let (x, z) = around(seg);
            vertices.push(Vertex {
                position: [x * 0.5, y, z * 0.5],
                normal,
                color: WHITE,
                uv: [0.5 + 0.5 * x, 0.5 - 0.5 * z],
            });
        }
        for seg in 0..segments {
            let (a, b) = (centre + 1 + seg, centre + 2 + seg);
            if ny > 0.0 {
                indices.extend_from_slice(&[centre, a, b]);
            } else {
                indices.extend_from_slice(&[centre, b, a]);
            }
        }
    }
    (vertices, indices)
}

/// Les sommets d'une forme chargée (couleur blanche : le matériau la donne). Rien si les listes
/// n'ont pas la même longueur (les coordonnées d'image peuvent manquer) ou sont vides.
pub fn loaded(
    positions: &[[f32; 3]],
    normals: &[[f32; 3]],
    uvs: &[[f32; 2]],
) -> Option<Vec<Vertex>> {
    if positions.is_empty()
        || normals.len() != positions.len()
        || (!uvs.is_empty() && uvs.len() != positions.len())
    {
        return None;
    }
    Some(
        positions
            .iter()
            .zip(normals)
            .enumerate()
            .map(|(i, (&position, &normal))| Vertex {
                position,
                normal,
                color: WHITE,
                uv: uvs.get(i).copied().unwrap_or_default(),
            })
            .collect(),
    )
}

/// Un carré de 1 × 1 couché sur le sol (y = 0), face vers le haut.
pub fn plane() -> MeshData {
    let corners = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
    let vertices = corners
        .map(|[x, z]| Vertex {
            position: [x, 0.0, z],
            normal: [0.0, 1.0, 0.0],
            color: WHITE,
            uv: [x + 0.5, z + 0.5],
        })
        .to_vec();
    (vertices, vec![0, 1, 2, 0, 2, 3])
}

/// Une pente de 1 × 1 × 1, centrée : le bas devant (vers +Z), le haut derrière.
pub fn ramp() -> MeshData {
    let mut vertices = Vec::with_capacity(18);
    let mut indices = Vec::with_capacity(24);
    // Chaque coin : à gauche ou à droite, en bas ou en haut, derrière ou devant.
    let mut face = |normal: [f32; 3], corners: &[([f32; 3], [f32; 2])]| {
        let base = vertices.len() as u16;
        vertices.extend(corners.iter().map(|&(position, uv)| Vertex {
            position,
            normal,
            color: WHITE,
            uv,
        }));
        for k in 1..corners.len() as u16 - 1 {
            indices.extend_from_slice(&[base, base + k, base + k + 1]);
        }
    };
    const H: f32 = 0.5;
    let slope = std::f32::consts::FRAC_1_SQRT_2;
    face(
        [0.0, slope, slope],
        &[
            ([-H, -H, H], [0.0, 1.0]),
            ([H, -H, H], [1.0, 1.0]),
            ([H, H, -H], [1.0, 0.0]),
            ([-H, H, -H], [0.0, 0.0]),
        ],
    );
    face(
        [0.0, 0.0, -1.0],
        &[
            ([H, -H, -H], [0.0, 1.0]),
            ([-H, -H, -H], [1.0, 1.0]),
            ([-H, H, -H], [1.0, 0.0]),
            ([H, H, -H], [0.0, 0.0]),
        ],
    );
    face(
        [0.0, -1.0, 0.0],
        &[
            ([-H, -H, -H], [0.0, 1.0]),
            ([H, -H, -H], [1.0, 1.0]),
            ([H, -H, H], [1.0, 0.0]),
            ([-H, -H, H], [0.0, 0.0]),
        ],
    );
    face(
        [1.0, 0.0, 0.0],
        &[
            ([H, -H, H], [0.0, 1.0]),
            ([H, -H, -H], [1.0, 1.0]),
            ([H, H, -H], [1.0, 0.0]),
        ],
    );
    face(
        [-1.0, 0.0, 0.0],
        &[
            ([-H, -H, -H], [0.0, 1.0]),
            ([-H, -H, H], [1.0, 1.0]),
            ([-H, H, -H], [0.0, 0.0]),
        ],
    );
    (vertices, indices)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
        [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    }
    fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    }
    fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
        a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }

    #[test]
    fn a_cube_has_six_faces_of_two_triangles() {
        let (v, i) = color_cube();
        assert_eq!(v.len(), 24);
        assert_eq!(i.len(), 36);
        assert!(i.iter().all(|&k| (k as usize) < v.len()));
        assert!(v.iter().all(|x| x.position.iter().all(|c| c.abs() == 0.5)));
    }

    #[test]
    fn triangles_face_outwards_counter_clockwise() {
        for kind in MeshKind::ALL {
            let (v, i) = build(kind);
            assert_eq!(i.len() % 3, 0);
            assert!(i.iter().all(|&k| (k as usize) < v.len()), "{kind:?}");
            for t in i.chunks(3) {
                let (a, b, c) = (v[t[0] as usize], v[t[1] as usize], v[t[2] as usize]);
                let face = cross(sub(b.position, a.position), sub(c.position, a.position));
                let centre =
                    [0, 1, 2].map(|k| (a.position[k] + b.position[k] + c.position[k]) / 3.0);
                assert!(dot(face, face) > 1e-10, "{kind:?} : triangle aplati {t:?}");
                assert!(
                    dot(face, a.normal) > 0.0,
                    "{kind:?} : triangle à l'envers {t:?}"
                );
                if kind != MeshKind::Plane {
                    // La pente passe par le milieu de sa boîte : on part de l'intérieur du bloc.
                    let inside = if kind == MeshKind::Ramp {
                        [0.0, -0.2, -0.2]
                    } else {
                        [0.0; 3]
                    };
                    let out = sub(centre, inside);
                    assert!(dot(out, face) > 0.0, "{kind:?} : face vers l'intérieur");
                }
            }
        }
    }

    #[test]
    fn shapes_measure_one_unit() {
        for kind in MeshKind::ALL {
            let (v, _) = build(kind);
            for axis in 0..3 {
                let min = v.iter().map(|x| x.position[axis]).fold(f32::MAX, f32::min);
                let max = v.iter().map(|x| x.position[axis]).fold(f32::MIN, f32::max);
                let expected = if kind == MeshKind::Plane && axis == 1 {
                    0.0
                } else {
                    1.0
                };
                assert!(
                    (max - min - expected).abs() < 1e-5,
                    "{kind:?} axe {axis} : {}",
                    max - min
                );
            }
            for x in &v {
                assert!(
                    (dot(x.normal, x.normal) - 1.0).abs() < 1e-5,
                    "{kind:?} : normale"
                );
            }
        }
    }

    #[test]
    fn vertex_layout_matches_the_struct() {
        assert_eq!(Packed::layout().array_stride, 24);
        let shader = include_str!("vertex.wgsl");
        for (k, [r, g, b]) in COLORS.iter().enumerate() {
            let line = format!(
                "case {}u: {{ return vec3<f32>({r:.2}, {g:.2}, {b:.2}); }}",
                k + 1
            );
            assert!(shader.contains(&line), "{line}");
        }
    }

    /// Comme `opened` dans vertex.wgsl.
    fn normal_of(p: Packed) -> [f32; 3] {
        let part = |shift: u32| ((p.bits >> shift) & 16383) as f32 / HALF - 1.0;
        let (x, y) = (part(0), part(14));
        let z = 1.0 - x.abs() - y.abs();
        let fold = (-z).max(0.0);
        let back = |c: f32| if c >= 0.0 { c - fold } else { c + fold };
        let n = [back(x), back(y), z];
        let size = dot(n, n).sqrt();
        n.map(|c| c / size)
    }

    #[test]
    fn a_packed_normal_points_the_same_way() {
        let (round, _) = sphere(64, 40);
        for v in &round {
            let off = sub(normal_of((*v).into()), v.normal);
            // Deux centièmes de degré.
            assert!(dot(off, off).sqrt() < 3.5e-4, "{v:?}");
        }
        for axis in [[0.0, 1.0, 0.0], [0.0, 0.0, -1.0], [-1.0, 0.0, 0.0]] {
            let normal = axis;
            let v = Vertex { normal, ..round[0] };
            assert_eq!(normal_of(v.into()), axis, "une face droite reste droite");
        }
        for normal in [[0.0; 3], [f32::NAN, 0.0, 1.0], [f32::INFINITY; 3]] {
            let v = Vertex { normal, ..round[0] };
            assert_eq!(normal_of(v.into()), [0.0, 0.0, 1.0]);
        }
    }

    #[test]
    fn image_coordinates_stay_inside_the_image() {
        for kind in MeshKind::ALL {
            let (v, _) = build(kind);
            assert!(
                v.iter()
                    .flat_map(|x| x.uv)
                    .all(|c| (0.0..=1.0).contains(&c)),
                "{kind:?}"
            );
        }
    }

    #[test]
    fn loaded_shapes_are_checked() {
        let p = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        let n = [[0.0, 0.0, 1.0]; 3];
        let v = loaded(&p, &n, &[]).unwrap();
        assert_eq!(v[1].position, [1.0, 0.0, 0.0]);
        assert_eq!(v[1].color, WHITE);
        assert_eq!(v[1].uv, [0.0, 0.0]);
        assert!(
            loaded(&p, &n[..2], &[]).is_none(),
            "normales en nombre différent"
        );
        assert!(
            loaded(&p, &n, &[[0.0, 0.0]]).is_none(),
            "coordonnées en nombre différent"
        );
        assert!(loaded(&[], &[], &[]).is_none());
    }
}
