//! Plier la peau d'un personnage (14q) sur la carte graphique.
//!
//! Rien n'existe tant qu'aucun objet n'a de squelette : ni programme, ni image des os. Un objet sans
//! squelette passe par les mêmes programmes qu'avant, au pixel près.

use bytemuck::{Pod, Zeroable};
use engine_core::rig::{BoneRows, Grip};

use crate::UploadError;
use crate::renderer::{ScenePipelines, filled_buffer, uniform_entry};
use crate::style::{Bounds, StylePipelines};

/// Points par ligne de l'image des os : 256 os de trois points.
const WIDTH: usize = 768;
/// Os par ligne de cette image.
const PER_ROW: usize = WIDTH / 3;

/// Un sommet de la peau : ses os et leur force.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Held(Grip);

impl Held {
    const ATTRIBUTES: [wgpu::VertexAttribute; 2] =
        wgpu::vertex_attr_array![10 => Uint8x4, 11 => Unorm8x4];
}

pub(crate) fn layout() -> wgpu::VertexBufferLayout<'static> {
    wgpu::VertexBufferLayout {
        array_stride: std::mem::size_of::<Held>() as u64,
        step_mode: wgpu::VertexStepMode::Vertex,
        attributes: &Held::ATTRIBUTES,
    }
}

/// Le même programme de dessin, qui reçoit des sommets pliés.
pub(crate) fn bent(source: &str) -> String {
    const START: &str = "fn vs_main(v: VertexIn, i: InstanceIn)";
    let (before, after) = source.split_once(START).unwrap_or((source, ""));
    let (result, body) = after.split_once('{').unwrap_or((after, ""));
    format!(
        "{before}fn vs_main(still: VertexIn, i: InstanceIn, skin: SkinIn){result}{{\n    \
         let v = bend(still, skin);{body}{}",
        include_str!("bend.wgsl")
    )
}

/// La peau d'une forme, envoyée une fois pour toutes.
#[derive(Clone)]
pub(crate) struct Skin {
    pub buffer: wgpu::Buffer,
    pub bytes: u64,
    /// La boîte de ce que tient chaque os utilisé.
    boxes: Vec<(u8, Bounds)>,
}

impl Skin {
    pub fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        positions: &[[f32; 3]],
        grips: &[Grip],
    ) -> Result<Self, UploadError> {
        let bytes: &[u8] = grips.as_flattened().as_flattened();
        if bytes.len() as u64 > device.limits().max_buffer_size {
            return Err(UploadError::TooLarge);
        }
        let mut held: Vec<Vec<[f32; 3]>> = vec![Vec::new(); PER_ROW];
        for (&at, [bones, weights]) in positions.iter().zip(grips) {
            for (&bone, &weight) in bones.iter().zip(weights) {
                if weight > 0 {
                    held[usize::from(bone)].push(at);
                }
            }
        }
        let boxes = (0..=u8::MAX)
            .zip(held)
            .filter_map(|(bone, at)| Some((bone, Bounds::of(at.into_iter().map(Into::into))?)))
            .collect();
        let buffer = filled_buffer(
            device,
            queue,
            "forme chargée:peau",
            bytes,
            wgpu::BufferUsages::VERTEX,
        );
        Ok(Self {
            buffer,
            bytes: bytes.len() as u64,
            boxes,
        })
    }

    /// Combien d'os il faut à cette peau (le plus grand numéro, plus un).
    pub fn needs(&self) -> usize {
        self.boxes.last().map_or(0, |b| usize::from(b.0) + 1)
    }

    /// Une boîte qui contient la peau pliée : celle de chaque os, placée par lui. (Un point tenu par
    /// plusieurs os est toujours entre les places que chacun lui donnerait.)
    pub fn bounds(&self, bones: &[BoneRows]) -> Option<Bounds> {
        (self.boxes.iter())
            .filter_map(|&(bone, held)| Some(held.moved(bones.get(usize::from(bone))?)))
            .reduce(Bounds::union)
    }
}

/// L'image des os de tous les personnages, et les programmes qui s'en servent.
pub(crate) struct BendKit {
    pub layout: wgpu::BindGroupLayout,
    pub group: wgpu::BindGroup,
    image: wgpu::Texture,
    pub scene: ScenePipelines,
    /// Créés au premier style choisi.
    pub style: Option<StylePipelines>,
    padded: Vec<BoneRows>,
}

impl BendKit {
    pub fn new(
        device: &wgpu::Device,
        globals: &wgpu::Buffer,
        texture_layout: &wgpu::BindGroupLayout,
        samples: u32,
    ) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("globales et os"),
            entries: &[
                uniform_entry(0),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let (image, group) = Self::image(device, &layout, globals, 1);
        Self {
            scene: ScenePipelines::new(device, &layout, texture_layout, samples, true),
            layout,
            group,
            image,
            style: None,
            padded: Vec::new(),
        }
    }

    fn image(
        device: &wgpu::Device,
        layout: &wgpu::BindGroupLayout,
        globals: &wgpu::Buffer,
        rows: u32,
    ) -> (wgpu::Texture, wgpu::BindGroup) {
        let image = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("os"),
            size: wgpu::Extent3d {
                width: WIDTH as u32,
                height: rows,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba32Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("globales et os"),
            layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: globals.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(
                        &image.create_view(&Default::default()),
                    ),
                },
            ],
        });
        (image, group)
    }

    /// Envoie les os de cette image ; la place double selon les besoins.
    pub fn write(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        globals: &wgpu::Buffer,
        bones: &[BoneRows],
    ) {
        let rows = bones.len().div_ceil(PER_ROW).max(1);
        if rows > self.image.height() as usize {
            let rows = (rows.next_power_of_two() as u32).min(max_rows(device));
            (self.image, self.group) = Self::image(device, &self.layout, globals, rows);
        }
        self.padded.clear();
        self.padded.extend_from_slice(bones);
        self.padded.resize(rows * PER_ROW, BoneRows::default());
        queue.write_texture(
            self.image.as_image_copy(),
            bytemuck::cast_slice(&self.padded),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some((WIDTH * 16) as u32),
                rows_per_image: Some(rows as u32),
            },
            wgpu::Extent3d {
                width: WIDTH as u32,
                height: rows as u32,
                depth_or_array_layers: 1,
            },
        );
    }
}

fn max_rows(device: &wgpu::Device) -> u32 {
    device.limits().max_texture_dimension_2d
}

/// Combien d'os l'image peut contenir sur cet appareil.
pub(crate) fn capacity(device: &wgpu::Device) -> usize {
    max_rows(device) as usize * PER_ROW
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{mixed_logic, parse, translate_to_webgl2};

    #[test]
    fn every_program_that_draws_objects_can_bend_them() {
        let drawn = (crate::SHADERS.iter()).filter(|(_, s)| s.contains("struct InstanceIn"));
        let mut count = 0;
        for (name, source) in drawn.filter(|(_, s)| s.contains("fn vs_main(v: VertexIn")) {
            count += 1;
            let bent = bent(source);
            let (module, _) = parse(name, &bent);
            let vertex = &module.entry_points[0];
            assert_eq!(
                (vertex.name.as_str(), vertex.function.arguments.len()),
                ("vs_main", 3),
                "{name}"
            );
            translate_to_webgl2(name, &bent);
            assert_eq!(mixed_logic(&bent), None, "{name}");
        }
        assert_eq!(count, 11);
    }

    #[test]
    fn the_skin_matches_the_shader() {
        assert_eq!(layout().array_stride, 8);
        assert_eq!(PER_ROW, engine_core::rig::MAX_BONES);
        assert!(include_str!("bend.wgsl").contains(&format!("{WIDTH}u")));
    }
}
