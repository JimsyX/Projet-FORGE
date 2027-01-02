//! Les visages (14q-2) : chaque personnage qui exprime quelque chose a sa copie de la petite partie de peau
//! qui bouge. Elle n'est recalculée que si son expression change, et seulement s'il est assez près pour
//! qu'on la voie.

use std::collections::HashMap;
use std::sync::Arc;

use engine_core::face::Morph;
use engine_core::frame::MeshId;

use crate::mesh::{Packed, Vertex, WHITE};

/// Un visage plus petit que cela à l'écran (en points) reste au repos : on n'y verrait rien.
pub(crate) const SMALLEST: f32 = 14.0;
/// Au plus autant de visages à la fois : les plus grands à l'écran.
pub(crate) const MOST: usize = 32;
/// Une copie qui ne sert plus est rendue après autant d'images.
const KEPT: u64 = 60;

/// De quoi recalculer une forme dont la peau se déplace.
#[derive(Clone)]
pub(crate) struct Shape {
    pub morph: Arc<Morph>,
    /// Ses coordonnées d'image ; vide s'il n'y en a pas.
    pub uvs: Arc<[[f32; 2]]>,
}

/// La peau d'un personnage, déplacée par son expression.
struct Copy {
    vertices: wgpu::Buffer,
    weights: Arc<[f32]>,
    used: u64,
}

/// Les copies en cours : par personnage et par forme.
#[derive(Default)]
pub(crate) struct Faces {
    copies: HashMap<(u64, MeshId), Copy>,
    images: u64,
    scratch: Vec<Packed>,
}

impl Faces {
    /// Une nouvelle image commence : ce qui ne sert plus rend sa mémoire.
    pub fn next(&mut self) {
        self.images += 1;
        let now = self.images;
        self.copies.retain(|_, copy| now - copy.used <= KEPT);
    }

    /// Prépare la copie de ce personnage.
    pub fn show(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        key: (u64, MeshId),
        shape: &Shape,
        weights: &Arc<[f32]>,
    ) {
        let used = self.images;
        let size = shape.morph.count() * std::mem::size_of::<Packed>();
        let kept = (self.copies.get_mut(&key)).filter(|c| c.vertices.size() == size as u64);
        if let Some(copy) = kept {
            copy.used = used;
            if copy.weights == *weights {
                return;
            }
            copy.weights = weights.clone();
        } else {
            let vertices = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("visage"),
                size: size as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let weights = weights.clone();
            self.copies.insert(
                key,
                Copy {
                    vertices,
                    weights,
                    used,
                },
            );
        }
        self.scratch.clear();
        shape.morph.moved(weights, |i, position, normal| {
            let uv = shape.uvs.get(i).copied().unwrap_or_default();
            let color = WHITE;
            self.scratch.push(
                Vertex {
                    position,
                    normal,
                    color,
                    uv,
                }
                .into(),
            );
        });
        if let Some(copy) = self.copies.get(&key) {
            queue.write_buffer(&copy.vertices, 0, bytemuck::cast_slice(&self.scratch));
        }
    }

    /// La peau à dessiner à cette image. `None` : son visage est au repos.
    pub fn get(&self, key: (u64, MeshId)) -> Option<&wgpu::Buffer> {
        (self.copies.get(&key))
            .filter(|c| c.used == self.images)
            .map(|c| &c.vertices)
    }

    /// Cette forme n'existe plus.
    pub fn forget(&mut self, mesh: MeshId) {
        self.copies.retain(|(_, m), _| *m != mesh);
    }

    pub fn bytes(&self) -> u64 {
        self.copies.values().map(|c| c.vertices.size()).sum()
    }

    /// Combien de visages sont dessinés à cette image.
    pub fn shown(&self) -> usize {
        let now = |c: &&Copy| c.used == self.images;
        self.copies.values().filter(now).count()
    }
}
