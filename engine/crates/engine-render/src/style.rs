//! Les styles graphiques (phase 14k-1) : animé, crayonné, comics et réaliste.
//!
//! Quand un style est choisi, l'image se fait en quatre passes au lieu de deux :
//! 1. **ombres** : la scène vue du soleil (profondeur seulement) ;
//! 2. **formes** : pour chaque point, vers où regarde la surface et à quelle distance elle est ;
//! 3. **surface** : la scène éclairée, avec les ombres et la façon de peindre du style ;
//! 4. **image** : les traits, les hachures, la trame ou les creux, mélangés selon l'intensité.
//!
//! Rien de tout cela n'existe tant qu'aucun style n'est choisi : ni programme, ni image de
//! travail. L'image sans style passe par le chemin d'origine (`scene.wgsl`, `post.wgsl`).
//! Tout fonctionne en WebGL2.

use bytemuck::{Pod, Zeroable};
use engine_core::camera::{Camera, Projection, opened_fov_y};
use engine_core::glam::camera::rh::{proj::directx, view};
use engine_core::glam::{Mat4, Vec3};
use engine_core::rig::BoneRows;

use crate::renderer::{
    CutStep, DEPTH_FORMAT, PipelineDesc, object_layouts, object_source, pipeline, uniform_buffer,
    uniform_entry,
};

/// Les effets d'image : aucun, noir et blanc, et les styles graphiques.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PostEffect {
    #[default]
    None,
    /// Noir et blanc (14c) : la passe d'effets d'origine, sans passe en plus.
    Monochrome,
    /// Aplats de lumière, couleurs franches, trait fin.
    Anime,
    /// Papier, crayon de couleur, hachures dans l'ombre.
    Crayon,
    /// Couleurs vives, trame de points, trait épais.
    Comics,
    /// Ombres douces, reflets physiques, lumière du ciel, creux assombris.
    Realistic,
}

impl PostEffect {
    pub const ALL: [PostEffect; 6] = [
        PostEffect::None,
        PostEffect::Monochrome,
        PostEffect::Anime,
        PostEffect::Crayon,
        PostEffect::Comics,
        PostEffect::Realistic,
    ];

    /// Identifiant stable, partagé avec l'interface (`@eco/engine` : `EffectId`).
    pub fn id(self) -> &'static str {
        match self {
            PostEffect::None => "aucun",
            PostEffect::Monochrome => "noir-et-blanc",
            PostEffect::Anime => "anime",
            PostEffect::Crayon => "crayonne",
            PostEffect::Comics => "comics",
            PostEffect::Realistic => "realiste",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|e| e.id() == id)
    }

    /// Un style graphique (avec ses passes en plus), et non un simple effet de couleur.
    pub fn is_style(self) -> bool {
        !matches!(self, PostEffect::None | PostEffect::Monochrome)
    }

    /// Le numéro lu par les shaders.
    pub(crate) fn code(self) -> f32 {
        match self {
            PostEffect::None => 0.0,
            PostEffect::Monochrome => 1.0,
            PostEffect::Anime => 2.0,
            PostEffect::Crayon => 3.0,
            PostEffect::Comics => 4.0,
            PostEffect::Realistic => 5.0,
        }
    }
}

/// Format de l'image des formes : deux octets pour la normale, deux pour la distance.
const FORMS_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

/// Image des ombres par défaut (en points de côté) ; l'appelant choisit selon la qualité.
pub const DEFAULT_SHADOW_SIZE: u32 = 1024;

/// Les réglages du style tels que les shaders les lisent (`Style` dans common.wgsl).
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub(crate) struct StyleUniforms {
    pub params: [f32; 4],
    pub size: [f32; 4],
    pub look: [f32; 4],
    pub sun: [f32; 4],
    pub back: [f32; 4],
    pub sun_matrix: [[f32; 4]; 4],
}

/// Une boîte aux côtés parallèles aux axes : son centre et ses demi-côtés.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Bounds {
    pub center: Vec3,
    pub half: Vec3,
}

impl Bounds {
    pub fn of(points: impl IntoIterator<Item = Vec3>) -> Option<Self> {
        let mut points = points.into_iter();
        let first = points.next()?;
        let (low, high) = points.fold((first, first), |(l, h), p| (l.min(p), h.max(p)));
        (low.is_finite() && high.is_finite()).then_some(Self {
            center: (low + high) * 0.5,
            half: (high - low) * 0.5,
        })
    }

    /// La boîte qui contient celle-ci une fois placée par `m`.
    pub fn placed(self, m: &Mat4) -> Self {
        let axes = m.x_axis.truncate().abs() * self.half.x
            + m.y_axis.truncate().abs() * self.half.y
            + m.z_axis.truncate().abs() * self.half.z;
        Self {
            center: m.transform_point3(self.center),
            half: axes,
        }
    }

    /// La boîte qui contient celle-ci une fois placée par un os.
    pub fn moved(self, rows: &BoneRows) -> Self {
        let place = |of: fn(&[f32; 4], Vec3) -> f32, v: Vec3| Vec3::from(rows.map(|r| of(&r, v)));
        Self {
            center: place(
                |r, v| r[0] * v.x + r[1] * v.y + r[2] * v.z + r[3],
                self.center,
            ),
            half: place(
                |r, v| r[0].abs() * v.x + r[1].abs() * v.y + r[2].abs() * v.z,
                self.half,
            ),
        }
    }

    pub fn union(self, other: Self) -> Self {
        let low = (self.center - self.half).min(other.center - other.half);
        let high = (self.center + self.half).max(other.center + other.half);
        Self {
            center: (low + high) * 0.5,
            half: (high - low) * 0.5,
        }
    }
}

/// La vue du soleil : sa matrice, et la taille d'un point de l'image des ombres dans la scène.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct SunView {
    pub matrix: Mat4,
    pub texel: f32,
}

/// Cadre l'image des ombres : tout ce qui en fait (`casters`) si c'est petit, sinon les alentours de ce
/// que la caméra regarde. Le cadre avance par points entiers et grandit par paliers : les bords des
/// ombres ne tremblent pas quand la caméra ou un objet bouge.
pub(crate) fn sun_view(
    scene: Bounds,
    casters: Bounds,
    camera: &Camera,
    direction: Vec3,
    size: u32,
) -> Option<SunView> {
    let sun = direction.try_normalize()?;
    let reach = match camera.projection {
        Projection::Perspective { .. } => (camera.target - camera.eye).length() * 2.5,
        Projection::Orthographic { height, .. } => height * 1.5,
    }
    .max(1.0);
    let whole = casters.half.length().max(0.05);
    let (center, radius) = if whole <= reach || !reach.is_finite() {
        (casters.center, whole)
    } else {
        (camera.target, reach)
    };
    let radius = 2f32.powf((radius.log2() * 4.0).ceil() / 4.0);
    let texel = 2.0 * radius / size as f32;
    let up = if sun.y.abs() > 0.99 { Vec3::Z } else { Vec3::Y };
    let turn = view::look_to_mat4(Vec3::ZERO, -sun, up);
    let at = turn.transform_point3(center);
    let (x, y) = (
        (at.x / texel).round() * texel,
        (at.y / texel).round() * texel,
    );
    // En profondeur, toute la scène : un objet hors du cadre peut y faire de l'ombre.
    let depth = scene.placed(&turn);
    let margin = 0.05 + depth.half.z * 0.02;
    let near = -(depth.center.z + depth.half.z) - margin;
    let far = -(depth.center.z - depth.half.z) + margin;
    let matrix =
        directx::orthographic(x - radius, x + radius, y - radius, y + radius, near, far) * turn;
    matrix.is_finite().then_some(SunView { matrix, texel })
}

/// L'échelle des traits : 1 pour une image de 540 points de haut (ou de large, en portrait).
/// Une photo plus grande que l'écran garde ainsi le même dessin.
pub(crate) fn line_scale(width: u32, height: u32) -> f32 {
    (width.min(height) as f32 / 540.0).clamp(0.5, 6.0)
}

/// Direction du regard, distance la plus lointaine, points par unité et 1 en perspective.
pub(crate) fn camera_data(camera: &Camera, width: u32, height: u32) -> (Vec3, f32, f32, f32) {
    let look = (camera.target - camera.eye)
        .try_normalize()
        .unwrap_or(Vec3::NEG_Z);
    let height = height as f32;
    match camera.projection {
        Projection::Perspective {
            fov_y_degrees,
            keep_aspect,
            far,
            ..
        } => {
            let half = opened_fov_y(fov_y_degrees, keep_aspect, width as f32 / height) * 0.5;
            (look, far.max(1.0), height / (2.0 * half.tan()), 1.0)
        }
        Projection::Orthographic {
            height: units, far, ..
        } => (look, far.max(1.0), height / units.max(0.001), 0.0),
    }
}

/// Les images de travail d'un style, à refaire quand la taille change.
struct Images {
    forms: wgpu::TextureView,
    forms_depth: wgpu::TextureView,
    group: wgpu::BindGroup,
}

/// Les programmes d'un style qui dessinent les objets.
pub(crate) struct StylePipelines {
    shadow: wgpu::RenderPipeline,
    forms: wgpu::RenderPipeline,
    pub surface: wgpu::RenderPipeline,
    pub double: wgpu::RenderPipeline,
}

/// Tout ce qu'il faut pour dessiner un style ; créé au premier usage.
pub(crate) struct StyleKit {
    pub plain: StylePipelines,
    uniforms_layout: wgpu::BindGroupLayout,
    samples: u32,
    image_pipeline: wgpu::RenderPipeline,
    uniforms: wgpu::Buffer,
    uniforms_group: wgpu::BindGroup,
    shadow: wgpu::TextureView,
    /// Réglages et image des ombres, pour la passe de surface et les matières vivantes.
    pub surface_layout: wgpu::BindGroupLayout,
    pub surface_group: wgpu::BindGroup,
    image_layout: wgpu::BindGroupLayout,
    images: Option<Images>,
    pub shadow_size: u32,
}

fn loaded_texture(
    binding: u32,
    sample_type: wgpu::TextureSampleType,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type,
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

/// Une ombre se dessine un peu en retrait : une surface ne se fait pas d'ombre à elle-même.
const SHADOW_BIAS: wgpu::DepthBiasState = wgpu::DepthBiasState {
    constant: 2,
    slope_scale: 2.0,
    clamp: 0.0,
};

pub(crate) fn depth_state(bias: wgpu::DepthBiasState) -> wgpu::DepthStencilState {
    wgpu::DepthStencilState {
        format: DEPTH_FORMAT,
        depth_write_enabled: Some(true),
        depth_compare: Some(wgpu::CompareFunction::Less),
        stencil: Default::default(),
        bias,
    }
}

impl StylePipelines {
    /// `own` : les réglages du style, seuls puis avec l'image des ombres. `bent` : pour les peaux qui se
    /// plient ; `globals_layout` contient alors aussi les os.
    fn new(
        device: &wgpu::Device,
        globals_layout: &wgpu::BindGroupLayout,
        texture_layout: &wgpu::BindGroupLayout,
        (uniforms_layout, surface_layout): (&wgpu::BindGroupLayout, &wgpu::BindGroupLayout),
        samples: u32,
        bent: bool,
    ) -> Self {
        let buffers = &object_layouts(bent)[..];
        let source = |plain| object_source(plain, bent);
        let before = [globals_layout, uniforms_layout];
        let shadow = pipeline(
            device,
            PipelineDesc {
                format: None,
                depth: Some(depth_state(SHADOW_BIAS)),
                ..PipelineDesc::new("ombres", &source(crate::SHADOW_SHADER), &before, buffers)
            },
        );
        // Les deux côtés : une surface « double face » a aussi ses traits, et un objet plein cache
        // toujours ses faces de dos.
        let forms = pipeline(
            device,
            PipelineDesc {
                format: Some(FORMS_FORMAT),
                depth: Some(depth_state(Default::default())),
                ..PipelineDesc::new("formes", &source(crate::FORMS_SHADER), &before, buffers)
            },
        );
        let surface = |label, cull| {
            pipeline(
                device,
                PipelineDesc {
                    samples,
                    cull,
                    depth: Some(depth_state(Default::default())),
                    ..PipelineDesc::new(
                        label,
                        &source(crate::SURFACE_SHADER),
                        &[globals_layout, texture_layout, surface_layout],
                        buffers,
                    )
                },
            )
        };
        Self {
            shadow,
            forms,
            surface: surface("surface", Some(wgpu::Face::Back)),
            double: surface("surface double face", None),
        }
    }
}

impl StyleKit {
    /// `screen` : format de l'image finale ; `samples` : anticrénelage de la scène.
    pub fn new(
        device: &wgpu::Device,
        globals_layout: &wgpu::BindGroupLayout,
        texture_layout: &wgpu::BindGroupLayout,
        screen: wgpu::TextureFormat,
        samples: u32,
        shadow_size: u32,
    ) -> Self {
        let layout = |label, entries: &[wgpu::BindGroupLayoutEntry]| {
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some(label),
                entries,
            })
        };
        let uniforms_layout = layout("style", &[uniform_entry(0)]);
        let surface_layout = layout(
            "style et ombres",
            &[
                uniform_entry(0),
                loaded_texture(1, wgpu::TextureSampleType::Depth),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        );
        let plain = wgpu::TextureSampleType::Float { filterable: false };
        let image_layout = layout(
            "image du style",
            &[
                uniform_entry(0),
                loaded_texture(1, plain),
                loaded_texture(2, plain),
            ],
        );

        let uniforms = uniform_buffer(device, "style", std::mem::size_of::<StyleUniforms>());
        let shadow = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("ombres"),
                size: wgpu::Extent3d {
                    width: shadow_size,
                    height: shadow_size,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: DEPTH_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
                texture_binding_view_dimension: None,
            })
            .create_view(&Default::default());
        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("ombres"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });
        let uniforms_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("style"),
            layout: &uniforms_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniforms.as_entire_binding(),
            }],
        });
        let surface_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("style et ombres"),
            layout: &surface_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&shadow),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&shadow_sampler),
                },
            ],
        });

        let image_pipeline = pipeline(
            device,
            PipelineDesc {
                format: Some(screen),
                ..PipelineDesc::new("image du style", crate::IMAGE_SHADER, &[&image_layout], &[])
            },
        );
        Self {
            plain: StylePipelines::new(
                device,
                globals_layout,
                texture_layout,
                (&uniforms_layout, &surface_layout),
                samples,
                false,
            ),
            uniforms_layout,
            samples,
            image_pipeline,
            uniforms,
            uniforms_group,
            shadow,
            surface_layout,
            surface_group,
            image_layout,
            images: None,
            shadow_size,
        }
    }

    /// Les mêmes programmes pour les peaux qui se plient (14q).
    pub fn bent(
        &self,
        device: &wgpu::Device,
        bones_layout: &wgpu::BindGroupLayout,
        texture_layout: &wgpu::BindGroupLayout,
    ) -> StylePipelines {
        let own = (&self.uniforms_layout, &self.surface_layout);
        StylePipelines::new(
            device,
            bones_layout,
            texture_layout,
            own,
            self.samples,
            true,
        )
    }

    /// Le programme d'une image découpée (14q-2) avant la scène : son ombre ou ses formes.
    pub fn cut_before(
        &self,
        device: &wgpu::Device,
        globals_layout: &wgpu::BindGroupLayout,
        texture_layout: &wgpu::BindGroupLayout,
        step: CutStep,
        bent: bool,
    ) -> wgpu::RenderPipeline {
        let shadow = step == CutStep::Shadow;
        let source = if shadow {
            crate::SHADOW_CUT_SHADER
        } else {
            crate::FORMS_CUT_SHADER
        };
        pipeline(
            device,
            PipelineDesc {
                fragment: if shadow { "fs_main" } else { "fs_cut" },
                format: (!shadow).then_some(FORMS_FORMAT),
                depth: Some(depth_state(if shadow {
                    SHADOW_BIAS
                } else {
                    Default::default()
                })),
                ..PipelineDesc::new(
                    "image decoupee",
                    &object_source(source, bent),
                    &[globals_layout, &self.uniforms_layout, texture_layout],
                    &object_layouts(bent),
                )
            },
        )
    }

    /// Oublie les images de la taille de l'écran (elles seront refaites à la bonne taille).
    pub fn forget_images(&mut self) {
        self.images = None;
    }

    /// Prépare une image : ses réglages et ses images de travail.
    pub fn prepare(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &wgpu::TextureView,
        size: (u32, u32),
        uniforms: &StyleUniforms,
    ) {
        queue.write_buffer(&self.uniforms, 0, bytemuck::bytes_of(uniforms));
        if self.images.is_some() {
            return;
        }
        let texture = |label, format, usage| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: size.0,
                        height: size.1,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: usage | wgpu::TextureUsages::RENDER_ATTACHMENT,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                })
                .create_view(&Default::default())
        };
        let forms = texture("formes", FORMS_FORMAT, wgpu::TextureUsages::TEXTURE_BINDING);
        let forms_depth = texture(
            "profondeur des formes",
            DEPTH_FORMAT,
            wgpu::TextureUsages::empty(),
        );
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("image du style"),
            layout: &self.image_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(scene),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&forms),
                },
            ],
        });
        self.images = Some(Images {
            forms,
            forms_depth,
            group,
        });
    }

    /// Les passes « ombres » (s'il y a du soleil) et « formes ». `bent` : les programmes des peaux qui se
    /// plient, s'il y en a. `draw` dessine les objets, ceux qui se plient ou les autres ; `cut`, les images
    /// découpées (14q-2). `with_shadows`, `with_forms` : ces passes sont-elles à dessiner ?
    pub fn before_scene(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        (with_shadows, with_forms): (bool, bool),
        bent: Option<&StylePipelines>,
        draw: impl Fn(&mut wgpu::RenderPass<'_>, CutStep, bool),
        cut: impl Fn(&mut wgpu::RenderPass<'_>, CutStep),
    ) {
        let Some(images) = &self.images else {
            return;
        };
        let depth = |view| wgpu::RenderPassDepthStencilAttachment {
            view,
            depth_ops: Some(wgpu::Operations {
                load: wgpu::LoadOp::Clear(1.0),
                store: wgpu::StoreOp::Store,
            }),
            stencil_ops: None,
        };
        if with_shadows {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("ombres"),
                color_attachments: &[],
                depth_stencil_attachment: Some(depth(&self.shadow)),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(1, &self.uniforms_group, &[]);
            pass.set_pipeline(&self.plain.shadow);
            draw(&mut pass, CutStep::Shadow, false);
            if let Some(bent) = bent {
                pass.set_pipeline(&bent.shadow);
                draw(&mut pass, CutStep::Shadow, true);
            }
            cut(&mut pass, CutStep::Shadow);
        }
        if !with_forms {
            return;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("formes"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &images.forms,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    // Le fond : aussi loin que possible, tourné vers l'œil.
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.5,
                        g: 0.5,
                        b: 1.0,
                        a: 1.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(depth(&images.forms_depth)),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(1, &self.uniforms_group, &[]);
        pass.set_pipeline(&self.plain.forms);
        draw(&mut pass, CutStep::Forms, false);
        if let Some(bent) = bent {
            pass.set_pipeline(&bent.forms);
            draw(&mut pass, CutStep::Forms, true);
        }
        cut(&mut pass, CutStep::Forms);
    }

    /// La dernière passe : dessine le style dans l'image finale.
    pub fn finish(&self, pass: &mut wgpu::RenderPass<'_>) {
        if let Some(images) = &self.images {
            pass.set_pipeline(&self.image_pipeline);
            pass.set_bind_group(0, &images.group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::FRAC_1_SQRT_2;

    fn camera(eye: Vec3, target: Vec3) -> Camera {
        Camera::new(eye, target, Projection::perspective(45.0))
    }

    #[test]
    fn identifiers_are_unique_and_read_back() {
        for effect in PostEffect::ALL {
            assert_eq!(PostEffect::from_id(effect.id()), Some(effect));
        }
        assert_eq!(PostEffect::from_id("inconnu"), None);
        let codes: Vec<_> = PostEffect::ALL.map(PostEffect::code).to_vec();
        assert_eq!(codes, [0.0, 1.0, 2.0, 3.0, 4.0, 5.0]);
        assert!(!PostEffect::Monochrome.is_style() && PostEffect::Crayon.is_style());
    }

    #[test]
    fn the_uniforms_match_the_shader() {
        // Cinq vec4 et un mat4, sans trou.
        assert_eq!(std::mem::size_of::<StyleUniforms>(), 5 * 16 + 64);
    }

    #[test]
    fn placed_boxes_contain_the_turned_shape() {
        let unit = Bounds {
            center: Vec3::ZERO,
            half: Vec3::splat(0.5),
        };
        let turned = unit.placed(&Mat4::from_rotation_y(std::f32::consts::FRAC_PI_4));
        assert!((turned.half - Vec3::new(FRAC_1_SQRT_2, 0.5, FRAC_1_SQRT_2)).length() < 1e-3);
        let both = unit.union(Bounds {
            center: Vec3::new(3.0, 0.0, 0.0),
            half: Vec3::splat(0.5),
        });
        assert_eq!(both.center, Vec3::new(1.5, 0.0, 0.0));
        assert_eq!(both.half, Vec3::new(2.0, 0.5, 0.5));
        assert_eq!(Bounds::of([]), None);
        assert_eq!(Bounds::of([Vec3::NAN]), None);
    }

    #[test]
    fn the_sun_sees_the_whole_scene() {
        let scene = Bounds {
            center: Vec3::new(1.0, 0.5, -2.0),
            half: Vec3::new(3.0, 1.0, 2.0),
        };
        for sun in [
            Vec3::new(0.4, 1.0, 0.6),
            Vec3::Y,
            Vec3::new(-1.0, 0.2, 0.0),
            Vec3::new(0.3, -1.0, 0.1),
        ] {
            let view = sun_view(
                scene,
                scene,
                &camera(Vec3::new(0.0, 2.0, 6.0), Vec3::ZERO),
                sun,
                1024,
            )
            .expect("soleil");
            for i in 0..8 {
                let corner = Vec3::new(
                    if i & 1 == 0 { -1.0 } else { 1.0 },
                    if i & 2 == 0 { -1.0 } else { 1.0 },
                    if i & 4 == 0 { -1.0 } else { 1.0 },
                );
                let p = view
                    .matrix
                    .project_point3(scene.center + scene.half * corner);
                assert!(p.x.abs() <= 1.0 && p.y.abs() <= 1.0, "{sun} : {p}");
                assert!((0.0..=1.0).contains(&p.z), "{sun} : {p}");
            }
        }
        assert!(sun_view(scene, scene, &Camera::flat(4.0), Vec3::ZERO, 1024).is_none());
    }

    #[test]
    fn a_huge_scene_keeps_sharp_shadows_near_the_view() {
        let scene = Bounds {
            center: Vec3::ZERO,
            half: Vec3::new(500.0, 1.0, 500.0),
        };
        let target = Vec3::new(40.0, 0.0, 10.0);
        let eye = target + Vec3::new(0.0, 3.0, 4.0);
        let view = sun_view(
            scene,
            scene,
            &camera(eye, target),
            Vec3::new(0.4, 1.0, 0.6),
            1024,
        )
        .unwrap();
        assert!(view.texel < 0.04, "un point couvre {} m", view.texel);
        let p = view.matrix.project_point3(target);
        assert!(p.x.abs() < 0.01 && p.y.abs() < 0.01);
    }

    #[test]
    fn shadows_do_not_shimmer_when_the_scene_grows_a_little() {
        // Une pièce qui bouge change la boîte de la scène : la grille des ombres ne bouge pas.
        let sun = Vec3::new(0.4, 1.0, 0.6);
        let cam = camera(Vec3::new(0.0, 2.0, 6.0), Vec3::ZERO);
        let grid = |half: f32| {
            let scene = Bounds {
                center: Vec3::new(half * 0.1, 0.0, 0.0),
                half: Vec3::splat(half),
            };
            let view = sun_view(scene, scene, &cam, sun, 1024).unwrap();
            // La place d'un point fixe, en points de l'image des ombres.
            let p = view.matrix.project_point3(Vec3::ZERO);
            (view.texel, p.x * 512.0, p.y * 512.0)
        };
        let (texel, x, y) = grid(2.0);
        for half in [2.01, 2.02, 2.05] {
            let (t, x2, y2) = grid(half);
            assert_eq!(t, texel);
            for d in [x2 - x, y2 - y] {
                assert!((d - d.round()).abs() < 0.02, "décalage de {d} point");
            }
        }
    }

    #[test]
    fn lines_keep_their_look_on_every_size() {
        assert_eq!(line_scale(960, 540), 1.0);
        assert_eq!(line_scale(540, 1200), 1.0);
        assert_eq!(line_scale(1920, 1080), 2.0);
        assert_eq!(line_scale(1, 1), 0.5);
        let (look, far, unit, perspective) = camera_data(&camera(Vec3::Z, Vec3::ZERO), 200, 200);
        assert_eq!((look, far, perspective), (Vec3::NEG_Z, 100.0, 1.0));
        assert!((unit - 100.0 / 22.5f32.to_radians().tan()).abs() < 1e-3);
        assert_eq!(camera_data(&Camera::flat(10.0), 200, 200).2, 20.0);
        // Un écran étroit dont la largeur est gardée (14o) : les mêmes points par mètre qu'un écran
        // de la forme gardée, aussi large.
        let mut kept = camera(Vec3::Z, Vec3::ZERO);
        if let Projection::Perspective { keep_aspect, .. } = &mut kept.projection {
            *keep_aspect = 1.5;
        }
        let (narrow, wide) = (
            camera_data(&kept, 300, 600).2,
            camera_data(&kept, 300, 200).2,
        );
        assert!((narrow - wide).abs() < 1e-3, "{narrow} {wide}");
    }
}
