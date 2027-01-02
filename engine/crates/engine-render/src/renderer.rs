use std::borrow::Cow;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::Arc;

use bytemuck::{Pod, Zeroable};
use engine_core::face::Morph;
use engine_core::frame::{
    DrawItem, FaceData, FrameData, MAX_POINT_LIGHTS, MaterialData, MeshId, MeshKind, QuadKind,
    TextureId,
};
use engine_core::glam::{Mat4, Vec3};
use engine_core::matter::MatterKind;
use engine_core::recipe::{MAX_RECIPES, MAX_VALUES, Recipe, RecipeProblem, check_recipes};
use engine_core::rig::{BoneRows, Grip};

use crate::bend::{self, BendKit, Skin};
use crate::detail::{Field, Levels};
use crate::face::{self, Faces, Shape};
use crate::font;
use crate::mesh::{self, Packed};
use crate::recipe::Prepared;
use crate::style::{
    self, Bounds, DEFAULT_SHADOW_SIZE, PostEffect, StyleKit, StyleUniforms, SunView,
};

/// Format de la profondeur : disponible partout, WebGL2 compris.
pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth24Plus;

/// Format de l'image intermédiaire de la scène, avant la passe d'effets : sRGB, pour garder la
/// précision dans les couleurs sombres ; accepté partout, WebGL2 compris.
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;

/// Les valeurs communes à toute l'image (même disposition que `Globals` dans les shaders).
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Globals {
    view_proj: [[f32; 4]; 4],
    overlay: [[f32; 4]; 4],
    eye: [f32; 4],
    ambient: [f32; 4],
    sun_dir: [f32; 4],
    sun_color: [f32; 4],
    counts: [f32; 4],
    point_pos: [[f32; 4]; MAX_POINT_LIGHTS],
    point_color: [[f32; 4]; MAX_POINT_LIGHTS],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct PostUniforms {
    params: [f32; 4],
}

/// Un objet 3D tel que le shader le reçoit (vertex.wgsl) : sa matrice, sans la quatrième ligne qui est
/// toujours la même, sa couleur et les réglages du matériau.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub(crate) struct Instance {
    model: BoneRows,
    color: [f32; 4],
    params: [f32; 4],
    /// Une peau qui se plie : où commencent ses os.
    bones: u32,
}

impl Instance {
    const ATTRIBUTES: [wgpu::VertexAttribute; 6] = wgpu::vertex_attr_array![
        3 => Float32x4, 4 => Float32x4, 5 => Float32x4, 7 => Float32x4, 8 => Float32x4,
        12 => Uint32
    ];

    /// `bent` : avec les os (la dernière place).
    fn layout(bent: bool) -> wgpu::VertexBufferLayout<'static> {
        let count = Self::ATTRIBUTES.len() - usize::from(!bent);
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Self>() as u64,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &Self::ATTRIBUTES[..count],
        }
    }
}

/// Les trois premières lignes d'une matrice.
fn rows(m: &Mat4) -> BoneRows {
    let [x, y, z, _] = m.transpose().to_cols_array_2d();
    [x, y, z]
}

/// Ce que reçoit un programme qui dessine des objets : sommets, objets, et la peau s'ils se plient.
pub(crate) fn object_layouts(bent: bool) -> Vec<wgpu::VertexBufferLayout<'static>> {
    let mut layouts = vec![Packed::layout(), Instance::layout(bent)];
    layouts.extend(bent.then(bend::layout));
    layouts
}

/// Le texte d'un programme qui dessine des objets, tel quel ou pour les peaux qui se plient.
pub(crate) fn object_source(plain: &str, bent: bool) -> Cow<'_, str> {
    if bent {
        bend::bent(plain).into()
    } else {
        plain.into()
    }
}

/// Le texte d'un programme dont les deux étapes posent exactement les mêmes points : la seconde ne
/// dessine que là où la première est passée.
fn same_place(source: &str) -> String {
    let place = "@builtin(position) clip";
    source.replacen(place, &format!("@invariant {place}"), 1)
}

/// Un rectangle de la couche 2D tel que le shader le reçoit.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
struct QuadInstance {
    rect: [f32; 4],
    params: [f32; 4],
    color: [f32; 4],
}

impl QuadInstance {
    const ATTRIBUTES: [wgpu::VertexAttribute; 3] =
        wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x4, 2 => Float32x4];

    fn layout() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Self>() as u64,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &Self::ATTRIBUTES,
        }
    }
}

/// Place minimale réservée pour les instances ; elle double ensuite selon les besoins.
const MIN_INSTANCES: usize = 64;

/// Un tampon d'instances qui grandit par puissances de deux.
struct Growing {
    label: &'static str,
    buffer: wgpu::Buffer,
    capacity: usize,
    stride: usize,
}

impl Growing {
    fn new(device: &wgpu::Device, label: &'static str, stride: usize) -> Self {
        Self {
            label,
            buffer: Self::create(device, label, MIN_INSTANCES * stride),
            capacity: MIN_INSTANCES,
            stride,
        }
    }

    fn create(device: &wgpu::Device, label: &str, size: usize) -> wgpu::Buffer {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size: size as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        })
    }

    fn write(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, data: &[u8]) {
        let count = data.len() / self.stride;
        if count > self.capacity {
            self.capacity = count.next_power_of_two();
            self.buffer = Self::create(device, self.label, self.capacity * self.stride);
        }
        if !data.is_empty() {
            queue.write_buffer(&self.buffer, 0, data);
        }
    }
}

/// Un tampon GPU rempli avec `data` (taille arrondie à 4 octets, comme l'exige WebGPU).
pub(crate) fn filled_buffer(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    data: &[u8],
    usage: wgpu::BufferUsages,
) -> wgpu::Buffer {
    let size =
        (data.len() as u64).div_ceil(wgpu::COPY_BUFFER_ALIGNMENT) * wgpu::COPY_BUFFER_ALIGNMENT;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size,
        usage: usage | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut padded = data.to_vec();
    padded.resize(size as usize, 0);
    queue.write_buffer(&buffer, 0, &padded);
    buffer
}

pub(crate) fn uniform_buffer(device: &wgpu::Device, label: &str, size: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size: size as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

/// L'anticrénelage demandé s'il est permis pour l'image de la scène et pour la profondeur,
/// sinon 1.
pub fn supported_sample_count(adapter: &wgpu::Adapter, wanted: u32) -> u32 {
    if wanted <= 1 {
        return 1;
    }
    let ok = |f: wgpu::TextureFormat| {
        adapter
            .get_texture_format_features(f)
            .flags
            .sample_count_supported(wanted)
    };
    if ok(SCENE_FORMAT) && ok(DEPTH_FORMAT) {
        wanted
    } else {
        1
    }
}

/// Le maillage d'une forme, envoyé une fois pour toutes.
#[derive(Clone)]
struct GpuMesh {
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    /// Ses versions, de la plus détaillée à la plus simple.
    levels: Levels,
    index_format: wgpu::IndexFormat,
    bytes: u64,
    /// Boîte de la forme, pour cadrer les ombres des styles.
    bounds: Option<Bounds>,
    /// Les os qui tiennent ses sommets, si c'est une peau (14q).
    skin: Option<Skin>,
    /// Les expressions qui la font bouger, si c'est un visage (14q-2).
    shape: Option<Shape>,
}

/// Une image de surface envoyée à la carte graphique.
#[derive(Clone)]
struct GpuTexture {
    group: wgpu::BindGroup,
    bytes: u64,
}

/// Pourquoi une forme ou une image n'a pas pu être envoyée au rendu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UploadError {
    /// Pas de sommet, pas de triangle ou listes de longueurs différentes.
    Invalid(&'static str),
    /// Un triangle désigne un sommet qui n'existe pas.
    IndexOutOfRange,
    /// Plus grand que ce que la carte graphique accepte.
    TooLarge,
}

impl std::fmt::Display for UploadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            UploadError::Invalid(why) => write!(f, "forme ou image invalide : {why}"),
            UploadError::IndexOutOfRange => write!(f, "un triangle désigne un sommet inexistant"),
            UploadError::TooLarge => write!(f, "trop grand pour la carte graphique"),
        }
    }
}

impl std::error::Error for UploadError {}

/// Quand un objet est dessiné : les surfaces simples, puis les matières vivantes opaques, puis
/// celles qu'on voit à travers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Turn {
    Plain,
    /// Une image découpée (14q-2) : cils, cheveux, feuilles.
    Cut,
    Living,
    Glass,
}

/// Un paquet d'objets dessinés d'un seul appel : même forme, même image, même côté visible.
#[derive(Debug, Clone, PartialEq)]
struct Draw {
    turn: Turn,
    mesh: MeshKind,
    texture: Option<TextureId>,
    double_sided: bool,
    /// Le numéro de la recette d'une matière faite soi-même, 0 sinon.
    recipe: u8,
    /// Des peaux qui se plient (14q).
    bent: bool,
    /// Le personnage dont c'est le visage (14q-2) : sa peau n'est qu'à lui.
    face: Option<u64>,
    /// Quelle version de la forme (`detail.rs`).
    level: u8,
    range: Range<u32>,
}

/// La clé de tri d'un objet : les objets semblables se suivent. Le nombre ne sert qu'aux objets
/// qu'on voit à travers : le plus lointain d'abord ([`far_first`]). Viennent ensuite la recette, puis
/// les peaux qui se plient ; à la fin, le personnage dont c'est le visage et la version de la forme.
type BatchKey = (
    Turn,
    u32,
    u8,
    bool,
    bool,
    MeshKind,
    Option<TextureId>,
    Option<u64>,
    u8,
);

/// Plus `distance` est grande, plus le nombre est petit. (Les bits d'un nombre à virgule positif
/// se rangent dans le même ordre que lui.)
fn far_first(distance: f32) -> u32 {
    if distance.is_finite() && distance > 0.0 {
        u32::MAX - distance.to_bits()
    } else {
        u32::MAX
    }
}

/// Le numéro d'une matière dans les shaders (living/matter.wgsl). Au-dessus de 0,5, l'objet ne
/// fait pas d'ombre (style/shadow.wgsl), comme une surface sans éclairage (1). Une matière faite
/// soi-même a son propre programme : son numéro dit seulement si on voit au travers.
fn matter_code(kind: MatterKind, see_through: bool) -> f32 {
    match kind {
        MatterKind::Custom(_) if see_through => 4.0,
        MatterKind::Custom(_) => -4.0,
        MatterKind::Water => 2.0,
        MatterKind::Hologram => 3.0,
        MatterKind::Lava => -2.0,
        MatterKind::Metal => -3.0,
    }
}

/// Comment la lumière agit sur une surface : 1, elle n'agit pas ; 0,25, c'est de la peau ; 0, une surface
/// ordinaire ; entre les deux, jusqu'à 0,09, une surface qui a moins de reflets (`DULL` dans les shaders).
fn lighting(material: &MaterialData) -> f32 {
    match (material.unlit, material.skin) {
        (true, _) => 1.0,
        (false, true) => 0.25,
        (false, false) => 0.09 * material.dull.clamp(0.0, 1.0),
    }
}

/// Comment le shader reçoit un objet. Une matière vivante se sert des mêmes places pour ses
/// réglages ; `time` : le temps de jeu, en secondes. `turn` : son tour ; une matière dont la recette
/// est inconnue passe avec les surfaces simples.
fn instance(item: &DrawItem, turn: Turn, time: f64) -> Instance {
    let m = item.material;
    let living = matches!(turn, Turn::Living | Turn::Glass);
    let cut = if turn == Turn::Cut { m.cut } else { 0.0 };
    let (force, params) = match m.matter.as_ref().filter(|_| living) {
        Some(matter) => {
            let [a, b, c] = matter.amounts();
            let code = matter_code(matter.kind, turn == Turn::Glass);
            (a, [b, matter.phase(time), code, c])
        }
        None => (m.specular, [m.shininess, m.emissive, lighting(&m), cut]),
    };
    Instance {
        model: rows(&item.model),
        color: [m.color.x, m.color.y, m.color.z, force],
        params,
        bones: item.bones.unwrap_or(0),
    }
}

/// Un programme de dessin des matières vivantes ; chacun est créé à son premier usage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct LivingKey {
    styled: bool,
    step: LivingStep,
    double_sided: bool,
    recipe: u8,
    bent: bool,
}

/// Une matière faite soi-même, prête à être dessinée.
struct Made {
    prepared: Prepared,
    /// Ses valeurs sur la carte graphique ; créées et remplies juste avant d'être dessinées.
    gpu: Option<(wgpu::Buffer, wgpu::BindGroup)>,
    changed: bool,
}

impl Made {
    fn new(prepared: Prepared) -> Self {
        Self {
            prepared,
            gpu: None,
            changed: true,
        }
    }
}

impl CutKey {
    fn of(draw: &Draw, step: CutStep, styled: bool) -> Self {
        Self {
            styled,
            step,
            double_sided: draw.double_sided,
            bent: draw.bent,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum LivingStep {
    /// Les matières opaques.
    Solid,
    /// Avec un style, l'opacité de l'image dit si un point est éclairé : elle est écrite à part
    /// pour ce qu'on voit à travers.
    Light,
    /// La couleur de ce qu'on voit à travers, mélangée à ce qu'il y a derrière.
    Glass,
}

/// Un programme de dessin des images découpées (14q-2) ; chacun est créé à son premier usage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct CutKey {
    styled: bool,
    step: CutStep,
    double_sided: bool,
    bent: bool,
}

/// Les moments où une image découpée est dessinée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum CutStep {
    Shadow,
    Forms,
    /// La couleur. Avec l'anticrénelage, l'opacité de l'image choisit combien d'échantillons de chaque
    /// point sont couverts : des bords doux, sans rien trier.
    Color,
    /// Avec un style et l'anticrénelage, l'opacité ne peut pas dire à la fois « couvert » et « éclairé »
    /// (style/surface.wgsl) : la lumière est écrite à part, aux mêmes endroits.
    Light,
}

/// Les niveaux réduits d'une image (moitié, quart…), pour qu'une image vue de loin reste nette
/// sans scintiller. Moyenne de 2 × 2 points, faite sur le carré des valeurs (proche de la
/// conversion sRGB, sans calcul coûteux).
fn mip_chain(width: u32, height: u32, rgba: &[u8]) -> Vec<(u32, u32, Vec<u8>)> {
    let mut levels = vec![(width, height, rgba.to_vec())];
    while let Some((w, h, data)) = levels.last()
        && (*w > 1 || *h > 1)
    {
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        let (w, h) = (*w as usize, *h as usize);
        let mut next = vec![0u8; nw as usize * nh as usize * 4];
        for y in 0..nh as usize {
            for x in 0..nw as usize {
                let (x0, y0) = ((x * 2).min(w - 1), (y * 2).min(h - 1));
                let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
                for c in 0..4 {
                    let at = |px: usize, py: usize| data[(py * w + px) * 4 + c] as u32;
                    let s = [at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1)];
                    next[(y * nw as usize + x) * 4 + c] = if c == 3 {
                        (s.iter().sum::<u32>() / 4) as u8
                    } else {
                        ((s.iter().map(|v| v * v).sum::<u32>() / 4) as f32).sqrt() as u8
                    };
                }
            }
        }
        levels.push((nw, nh, next));
    }
    levels
}

/// Envoie une image et ses niveaux réduits.
fn levels_view(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    levels: &[(u32, u32, Vec<u8>)],
    format: wgpu::TextureFormat,
) -> wgpu::TextureView {
    let size = |width: u32, height: u32| wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
    };
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("image de surface"),
        size: size(levels[0].0, levels[0].1),
        mip_level_count: levels.len() as u32,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    for (level, (w, h, data)) in levels.iter().enumerate() {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: level as u32,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(data.len() as u32 / h),
                rows_per_image: Some(*h),
            },
            size(*w, *h),
        );
    }
    texture.create_view(&Default::default())
}

/// Le relief d'une surface : une image dont le rouge et le vert disent de quel côté penche chaque point.
#[derive(Debug, Clone, Copy)]
pub struct Relief<'a> {
    pub width: u32,
    pub height: u32,
    pub rgba: &'a [u8],
    /// 1 : comme dans l'image ; plus : creusé davantage.
    pub strength: f32,
}

impl Relief<'_> {
    /// L'image à sa force et ses niveaux réduits : deux valeurs par point, en moyenne simple.
    fn levels(&self) -> Vec<(u32, u32, Vec<u8>)> {
        let strength = if self.strength.is_finite() {
            self.strength
        } else {
            1.0
        };
        let lean = |v: u8| ((f32::from(v) - 128.0) * strength + 128.0).round() as u8;
        let first = (self.rgba.as_chunks::<4>().0.iter()).flat_map(|p| [lean(p[0]), lean(p[1])]);
        let mut levels = vec![(self.width, self.height, first.collect::<Vec<u8>>())];
        while let Some((w, h, data)) = levels.last()
            && (*w > 1 || *h > 1)
        {
            let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
            let (w, h) = (*w as usize, *h as usize);
            let mut next = Vec::with_capacity(nw as usize * nh as usize * 2);
            for y in 0..nh as usize {
                let (y0, y1) = ((y * 2).min(h - 1), (y * 2 + 1).min(h - 1));
                for x in 0..nw as usize {
                    let (x0, x1) = ((x * 2).min(w - 1), (x * 2 + 1).min(w - 1));
                    for c in 0..2 {
                        let at = |x: usize, y: usize| u32::from(data[(y * w + x) * 2 + c]);
                        let sum = at(x0, y0) + at(x1, y0) + at(x0, y1) + at(x1, y1);
                        next.push(((sum + 2) / 4) as u8);
                    }
                }
            }
            levels.push((nw, nh, next));
        }
        levels
    }
}

/// Les textures de travail, à refaire quand la taille change.
struct Targets {
    depth: wgpu::TextureView,
    msaa: Option<wgpu::TextureView>,
    scene: wgpu::TextureView,
    post_group: wgpu::BindGroup,
}

/// Les programmes de la scène sans style.
pub(crate) struct ScenePipelines {
    pub one_sided: wgpu::RenderPipeline,
    /// La même, sans écarter les faces de dos (matériaux « double face »).
    pub two_sided: wgpu::RenderPipeline,
    /// Le contour de l'objet choisi (éditeur de scène).
    pub outline: wgpu::RenderPipeline,
}

impl ScenePipelines {
    /// `bent` : pour les peaux qui se plient ; `globals_layout` contient alors aussi les os.
    pub fn new(
        device: &wgpu::Device,
        globals_layout: &wgpu::BindGroupLayout,
        texture_layout: &wgpu::BindGroupLayout,
        samples: u32,
        bent: bool,
    ) -> Self {
        let buffers = object_layouts(bent);
        let scene = |label, cull| {
            pipeline(
                device,
                PipelineDesc {
                    samples,
                    cull,
                    depth: Some(style::depth_state(Default::default())),
                    ..PipelineDesc::new(
                        label,
                        &object_source(crate::SCENE_SHADER, bent),
                        &[globals_layout, texture_layout],
                        &buffers,
                    )
                },
            )
        };
        // Le contour : seulement les faces de dos de la forme agrandie, derrière l'objet.
        let mut depth = style::depth_state(Default::default());
        depth.depth_write_enabled = Some(false);
        let outline = pipeline(
            device,
            PipelineDesc {
                samples,
                cull: Some(wgpu::Face::Front),
                depth: Some(depth),
                ..PipelineDesc::new(
                    "contour",
                    &object_source(crate::OUTLINE_SHADER, bent),
                    &[globals_layout],
                    &buffers,
                )
            },
        );
        Self {
            one_sided: scene("scene", Some(wgpu::Face::Back)),
            two_sided: scene("scene double face", None),
            outline,
        }
    }
}

/// Ce que montre l'image des ombres : tant que rien n'y a bougé, elle n'est pas redessinée.
#[derive(Default)]
struct Shaded {
    sun: Mat4,
    batch: Vec<Instance>,
    draws: Vec<Draw>,
    bones: Vec<BoneRows>,
    faces: Vec<FaceData>,
    drawn: u64,
}

impl Shaded {
    /// Faut-il redessiner les ombres de cette image ? `changed` : une forme ou un réglage vient de changer.
    fn follow(
        &mut self,
        changed: bool,
        sun: Mat4,
        batch: &[Instance],
        draws: &[Draw],
        frame: &FrameData,
    ) -> bool {
        if !changed
            && self.drawn > 0
            && self.sun == sun
            && self.draws == draws
            && self.bones == frame.bones
            && self.faces == frame.faces
            && bytemuck::cast_slice::<_, u8>(&self.batch) == bytemuck::cast_slice::<_, u8>(batch)
        {
            return false;
        }
        self.sun = sun;
        self.batch.clear();
        self.batch.extend_from_slice(batch);
        self.draws.clear();
        self.draws.extend_from_slice(draws);
        self.bones.clone_from(&frame.bones);
        self.faces.clone_from(&frame.faces);
        self.drawn += 1;
        true
    }
}

/// Dessine une image ([`FrameData`]) dans une texture (l'écran ou une image hors écran) :
/// 1. la **passe de scène** dessine la 3D puis la couche 2D dans une image intermédiaire ;
/// 2. la **passe d'effets** recopie cette image vers l'écran en appliquant l'effet choisi.
pub struct Renderer {
    scene: ScenePipelines,
    /// De quoi plier les peaux (14q) ; rien tant qu'aucun objet n'a de squelette.
    bend: Option<BendKit>,
    /// Les visages qui expriment quelque chose (14q-2).
    faces: Faces,
    /// Les programmes des images découpées ; aucun tant que la scène n'en contient pas.
    cut: HashMap<CutKey, wgpu::RenderPipeline>,
    /// Les programmes des matières vivantes ; aucun tant que la scène n'en contient pas.
    living: HashMap<LivingKey, wgpu::RenderPipeline>,
    /// Les matières faites soi-même, par numéro de recette.
    made: HashMap<u8, Made>,
    made_layout: wgpu::BindGroupLayout,
    /// Quelque chose a changé ici (taille, effet, matières, ressources) depuis la dernière image.
    redraw: bool,
    /// Le temps de jeu de la dernière image dessinée.
    drawn_at: f64,
    overlay_pipeline: wgpu::RenderPipeline,
    post_pipeline: wgpu::RenderPipeline,
    meshes: Vec<GpuMesh>,
    loaded: HashMap<MeshId, GpuMesh>,
    textures: HashMap<TextureId, GpuTexture>,
    next_id: u32,
    texture_layout: wgpu::BindGroupLayout,
    texture_sampler: wgpu::Sampler,
    white: wgpu::BindGroup,
    instances: Growing,
    quads: Growing,
    globals: wgpu::Buffer,
    globals_layout: wgpu::BindGroupLayout,
    globals_group: wgpu::BindGroup,
    atlas_group: wgpu::BindGroup,
    post_uniforms: wgpu::Buffer,
    post_layout: wgpu::BindGroupLayout,
    scene_sampler: wgpu::Sampler,
    targets: Targets,
    effect: PostEffect,
    intensity: f32,
    /// Les passes des styles graphiques ; rien tant qu'aucun style n'a été choisi.
    style: Option<StyleKit>,
    shadow_size: u32,
    /// L'appareil peut-il adoucir le bord des ombres quand la scène le demande ?
    soft_shadows: bool,
    /// Voir [`Self::set_sketch`].
    sketch: bool,
    /// Ce que montre déjà l'image des ombres.
    shaded: Shaded,
    /// Combien d'os une image peut contenir sur cet appareil.
    max_bones: usize,
    format: wgpu::TextureFormat,
    sample_count: u32,
    width: u32,
    height: u32,
    // Listes réutilisées d'une image à l'autre (pas d'allocation à chaque image).
    batch: Vec<Instance>,
    order: Vec<(BatchKey, u32)>,
    draws: Vec<Draw>,
    /// Les objets qui font de l'ombre, vus du soleil : les premiers du tampon d'instances.
    casts: Vec<Draw>,
    /// La boîte de chaque objet de l'image.
    places: Vec<Option<Bounds>>,
    /// Voir [`Self::set_whole`].
    whole: bool,
    /// Les contours.
    outlines: Vec<Draw>,
    quad_data: Vec<QuadInstance>,
}

/// Couleur du contour de l'objet choisi (linéaire) : l'ambre de Forge.
pub const OUTLINE_COLOR: [f32; 3] = [1.0, 0.45, 0.06];
/// Largeur du contour, en points de l'image.
pub const OUTLINE_WIDTH: f32 = 3.0;

fn texture_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn sampler_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

pub(crate) fn uniform_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// Ce qu'il faut pour créer un programme de dessin ; les valeurs courantes sont dans
/// [`PipelineDesc::new`].
pub(crate) struct PipelineDesc<'a> {
    pub label: &'a str,
    pub source: &'a str,
    pub layouts: &'a [&'a wgpu::BindGroupLayout],
    pub buffers: &'a [wgpu::VertexBufferLayout<'a>],
    pub fragment: &'a str,
    /// `None` : la passe n'écrit que la profondeur (ombres).
    pub format: Option<wgpu::TextureFormat>,
    pub mask: wgpu::ColorWrites,
    pub samples: u32,
    /// L'opacité écrite choisit combien d'échantillons sont couverts (images découpées).
    pub soft: bool,
    pub blend: wgpu::BlendState,
    pub cull: Option<wgpu::Face>,
    pub depth: Option<wgpu::DepthStencilState>,
}

impl<'a> PipelineDesc<'a> {
    /// Un programme qui remplace les couleurs, sans anticrénelage ni profondeur, et dessine les
    /// deux côtés des formes.
    pub fn new(
        label: &'a str,
        source: &'a str,
        layouts: &'a [&'a wgpu::BindGroupLayout],
        buffers: &'a [wgpu::VertexBufferLayout<'a>],
    ) -> Self {
        Self {
            label,
            source,
            layouts,
            buffers,
            fragment: "fs_main",
            format: Some(SCENE_FORMAT),
            mask: wgpu::ColorWrites::ALL,
            samples: 1,
            soft: false,
            blend: wgpu::BlendState::REPLACE,
            cull: None,
            depth: None,
        }
    }
}

pub(crate) fn pipeline(device: &wgpu::Device, d: PipelineDesc) -> wgpu::RenderPipeline {
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(d.label),
        source: wgpu::ShaderSource::Wgsl(d.source.into()),
    });
    let layouts: Vec<_> = d.layouts.iter().map(|l| Some(*l)).collect();
    let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(d.label),
        bind_group_layouts: &layouts,
        immediate_size: 0,
    });
    let buffers: Vec<_> = d.buffers.iter().cloned().map(Some).collect();
    let target = d.format.map(|format| {
        Some(wgpu::ColorTargetState {
            format,
            blend: Some(d.blend),
            write_mask: d.mask,
        })
    });
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(d.label),
        layout: Some(&layout),
        vertex: wgpu::VertexState {
            module: &module,
            entry_point: Some("vs_main"),
            compilation_options: Default::default(),
            buffers: &buffers,
        },
        primitive: wgpu::PrimitiveState {
            cull_mode: d.cull,
            ..Default::default()
        },
        depth_stencil: d.depth,
        multisample: wgpu::MultisampleState {
            count: d.samples,
            alpha_to_coverage_enabled: d.soft,
            ..Default::default()
        },
        fragment: Some(wgpu::FragmentState {
            module: &module,
            entry_point: Some(d.fragment),
            compilation_options: Default::default(),
            targets: target.as_slice(),
        }),
        multiview_mask: None,
        cache: None,
    })
}

impl Renderer {
    pub fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        format: wgpu::TextureFormat,
        width: u32,
        height: u32,
        sample_count: u32,
    ) -> Self {
        Self::create(device, queue, format, width, height, sample_count, None)
    }

    /// Un second moteur de rendu qui partage les formes et images chargées de celui-ci (sans les
    /// recopier), avec le même effet et les mêmes matières faites soi-même : pour une photo hors écran
    /// d'une autre taille, sans anticrénelage.
    pub fn sharing(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        format: wgpu::TextureFormat,
        width: u32,
        height: u32,
    ) -> Self {
        let shared = (self.texture_layout.clone(), self.texture_sampler.clone());
        let mut copy = Self::create(device, queue, format, width, height, 1, Some(shared));
        copy.loaded = self.loaded.clone();
        copy.textures = self.textures.clone();
        copy.next_id = self.next_id;
        copy.set_effect(self.effect, self.intensity);
        copy.shadow_size = self.shadow_size;
        copy.soft_shadows = self.soft_shadows;
        copy.made = self
            .made
            .iter()
            .map(|(&id, made)| (id, Made::new(made.prepared.clone())))
            .collect();
        copy
    }

    fn create(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        format: wgpu::TextureFormat,
        width: u32,
        height: u32,
        sample_count: u32,
        shared: Option<(wgpu::BindGroupLayout, wgpu::Sampler)>,
    ) -> Self {
        // Tampons créés puis remplis par la file (et non « mappés à la création ») : c'est la voie
        // la plus sûre sur tous les navigateurs, y compris quand la page est déjà bien occupée.
        let meshes = MeshKind::ALL
            .iter()
            .map(|&kind| {
                let (vertices, indices) = mesh::build(kind);
                let packed: Vec<Packed> = vertices.iter().map(|&v| v.into()).collect();
                GpuMesh {
                    vertices: filled_buffer(
                        device,
                        queue,
                        "maillage:sommets",
                        bytemuck::cast_slice(&packed),
                        wgpu::BufferUsages::VERTEX,
                    ),
                    indices: filled_buffer(
                        device,
                        queue,
                        "maillage:indices",
                        bytemuck::cast_slice(&indices),
                        wgpu::BufferUsages::INDEX,
                    ),
                    levels: Levels::whole(indices.len() as u32),
                    index_format: wgpu::IndexFormat::Uint16,
                    bytes: 0,
                    bounds: Bounds::of(vertices.iter().map(|v| v.position.into())),
                    skin: None,
                    shape: None,
                }
            })
            .collect();

        let globals = uniform_buffer(device, "globales", std::mem::size_of::<Globals>());
        let globals_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("globales"),
            entries: &[uniform_entry(0)],
        });
        let globals_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("globales"),
            layout: &globals_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: globals.as_entire_binding(),
            }],
        });

        // La police : une petite image d'un octet par point, lue sans lissage (lettres nettes).
        let atlas = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("police"),
            size: wgpu::Extent3d {
                width: font::ATLAS_WIDTH,
                height: font::ATLAS_HEIGHT,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        queue.write_texture(
            atlas.as_image_copy(),
            &font::atlas(),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(font::ATLAS_WIDTH),
                rows_per_image: Some(font::ATLAS_HEIGHT),
            },
            atlas.size(),
        );
        let nearest = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("police"),
            ..Default::default()
        });
        let atlas_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("police"),
            entries: &[texture_entry(0), sampler_entry(1)],
        });
        let atlas_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("police"),
            layout: &atlas_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &atlas.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&nearest),
                },
            ],
        });

        let post_uniforms = uniform_buffer(device, "effets", std::mem::size_of::<PostUniforms>());
        let post_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("effets"),
            entries: &[uniform_entry(0), texture_entry(1), sampler_entry(2)],
        });
        let scene_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("scene"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        // Les images de surface : lissées, répétées au-delà des bords (comme glTF par défaut).
        let (texture_layout, texture_sampler) = shared.unwrap_or_else(|| {
            let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("image de surface"),
                entries: &[texture_entry(0), sampler_entry(1), texture_entry(2)],
            });
            let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some("image de surface"),
                address_mode_u: wgpu::AddressMode::Repeat,
                address_mode_v: wgpu::AddressMode::Repeat,
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                mipmap_filter: wgpu::MipmapFilterMode::Linear,
                ..Default::default()
            });
            (layout, sampler)
        });
        let white = Self::texture_group(
            device,
            queue,
            &texture_layout,
            &texture_sampler,
            (1, 1, &[255; 4]),
            None,
        );

        // La couche 2D se dessine par-dessus tout, dans l'ordre des calques, sans profondeur.
        let overlay_pipeline = pipeline(
            device,
            PipelineDesc {
                samples: sample_count,
                blend: wgpu::BlendState::ALPHA_BLENDING,
                depth: Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(false),
                    depth_compare: Some(wgpu::CompareFunction::Always),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                ..PipelineDesc::new(
                    "couche 2D",
                    crate::OVERLAY_SHADER,
                    &[&globals_layout, &atlas_layout],
                    &[QuadInstance::layout()],
                )
            },
        );
        let post_pipeline = pipeline(
            device,
            PipelineDesc {
                format: Some(format),
                ..PipelineDesc::new("effets", crate::POST_SHADER, &[&post_layout], &[])
            },
        );
        let made_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("matiere faite soi-meme"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let targets = Self::targets(
            device,
            &post_layout,
            &post_uniforms,
            &scene_sampler,
            width,
            height,
            sample_count,
        );
        Self {
            scene: ScenePipelines::new(
                device,
                &globals_layout,
                &texture_layout,
                sample_count,
                false,
            ),
            bend: None,
            faces: Faces::default(),
            cut: HashMap::new(),
            living: HashMap::new(),
            made: HashMap::new(),
            made_layout,
            redraw: true,
            drawn_at: 0.0,
            overlay_pipeline,
            post_pipeline,
            meshes,
            loaded: HashMap::new(),
            textures: HashMap::new(),
            next_id: 1,
            texture_layout,
            texture_sampler,
            white,
            instances: Growing::new(device, "instances", std::mem::size_of::<Instance>()),
            quads: Growing::new(device, "couche 2D", std::mem::size_of::<QuadInstance>()),
            globals,
            globals_layout,
            globals_group,
            atlas_group,
            post_uniforms,
            post_layout,
            scene_sampler,
            targets,
            effect: PostEffect::None,
            intensity: 1.0,
            style: None,
            shadow_size: DEFAULT_SHADOW_SIZE,
            soft_shadows: true,
            sketch: false,
            shaded: Shaded::default(),
            max_bones: bend::capacity(device),
            format,
            sample_count,
            width: width.max(1),
            height: height.max(1),
            batch: Vec::new(),
            order: Vec::new(),
            draws: Vec::new(),
            casts: Vec::new(),
            places: Vec::new(),
            whole: false,
            outlines: Vec::new(),
            quad_data: Vec::new(),
        }
    }

    /// Crée l'image d'une surface, son relief (sans relief : un seul point, que le shader reconnaît) et leur groupe
    /// de liaison.
    fn texture_group(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        layout: &wgpu::BindGroupLayout,
        sampler: &wgpu::Sampler,
        base: (u32, u32, &[u8]),
        relief: Option<Relief>,
    ) -> wgpu::BindGroup {
        let base = levels_view(
            device,
            queue,
            &mip_chain(base.0, base.1, base.2),
            wgpu::TextureFormat::Rgba8UnormSrgb,
        );
        let relief = relief.map_or_else(|| vec![(1, 1, vec![128; 2])], |r| r.levels());
        let relief = levels_view(device, queue, &relief, wgpu::TextureFormat::Rg8Unorm);
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("image de surface"),
            layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&base),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&relief),
                },
            ],
        })
    }

    fn take_id(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1).max(1);
        id
    }

    /// Envoie une forme chargée à la carte graphique. Tout est vérifié : longueurs, indices,
    /// taille permise par l'appareil.
    pub fn upload_mesh(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        positions: &[[f32; 3]],
        normals: &[[f32; 3]],
        uvs: &[[f32; 2]],
        indices: &[u32],
    ) -> Result<MeshId, UploadError> {
        let vertices = mesh::loaded(positions, normals, uvs)
            .ok_or(UploadError::Invalid("listes de sommets incohérentes"))?;
        if indices.is_empty() || !indices.len().is_multiple_of(3) {
            return Err(UploadError::Invalid("triangles incomplets"));
        }
        if indices.iter().any(|&i| i as usize >= vertices.len()) {
            return Err(UploadError::IndexOutOfRange);
        }
        let mut indices = indices.to_vec();
        let levels = Levels::build(positions, &mut indices);
        let vertices: Vec<Packed> = vertices.into_iter().map(Packed::from).collect();
        let vertex_bytes: &[u8] = bytemuck::cast_slice(&vertices);
        // Deux octets suffisent à désigner un sommet tant qu'ils sont moins de 65 535 (le dernier numéro
        // a un autre sens pour la carte graphique).
        let short: Vec<u16> = if vertices.len() < usize::from(u16::MAX) {
            indices.iter().map(|&i| i as u16).collect()
        } else {
            Vec::new()
        };
        let (index_bytes, index_format): (&[u8], _) = if short.is_empty() {
            (bytemuck::cast_slice(&indices), wgpu::IndexFormat::Uint32)
        } else {
            (bytemuck::cast_slice(&short), wgpu::IndexFormat::Uint16)
        };
        let max = device.limits().max_buffer_size;
        if vertex_bytes.len() as u64 > max || index_bytes.len() as u64 > max {
            return Err(UploadError::TooLarge);
        }
        let gpu = GpuMesh {
            vertices: filled_buffer(
                device,
                queue,
                "forme chargée:sommets",
                vertex_bytes,
                wgpu::BufferUsages::VERTEX,
            ),
            indices: filled_buffer(
                device,
                queue,
                "forme chargée:indices",
                index_bytes,
                wgpu::BufferUsages::INDEX,
            ),
            levels,
            index_format,
            bytes: (vertex_bytes.len() + index_bytes.len()) as u64,
            bounds: Bounds::of(positions.iter().map(|&p| p.into())),
            skin: None,
            shape: None,
        };
        let id = MeshId(self.take_id());
        self.loaded.insert(id, gpu);
        self.redraw = true;
        Ok(id)
    }

    /// Dit quels os tiennent chaque sommet d'une forme chargée (14q) : elle pourra se plier
    /// ([`DrawItem::bones`]).
    pub fn upload_skin(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        id: MeshId,
        positions: &[[f32; 3]],
        grips: &[Grip],
    ) -> Result<(), UploadError> {
        let mesh = (self.loaded.get_mut(&id)).ok_or(UploadError::Invalid("forme inconnue"))?;
        let vertices = mesh.vertices.size() as usize / std::mem::size_of::<Packed>();
        if grips.len() != vertices || positions.len() != vertices {
            return Err(UploadError::Invalid("autant d'os que de sommets attendus"));
        }
        let skin = Skin::new(device, queue, positions, grips)?;
        mesh.bytes += skin.bytes;
        mesh.skin = Some(skin);
        self.redraw = true;
        Ok(())
    }

    /// Dit comment les expressions déplacent une forme chargée (14q-2) : elle suivra le visage de chaque
    /// personnage ([`DrawItem::face`]).
    pub fn upload_shape(
        &mut self,
        id: MeshId,
        uvs: &[[f32; 2]],
        morph: Arc<Morph>,
    ) -> Result<(), UploadError> {
        let mesh = (self.loaded.get_mut(&id)).ok_or(UploadError::Invalid("forme inconnue"))?;
        let vertices = mesh.vertices.size() as usize / std::mem::size_of::<Packed>();
        if morph.count() != vertices {
            return Err(UploadError::Invalid("expressions d'une autre forme"));
        }
        let uvs = uvs.into();
        mesh.shape = Some(Shape { morph, uvs });
        self.redraw = true;
        Ok(())
    }

    /// Envoie une image de surface (RGBA, couleurs sRGB) à la carte graphique.
    pub fn upload_texture(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<TextureId, UploadError> {
        self.upload_surface(device, queue, Some((width, height, rgba)), None)
    }

    /// Envoie l'image d'une surface et son relief. Sans image, la surface garde sa couleur unie.
    pub fn upload_surface(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        base: Option<(u32, u32, &[u8])>,
        relief: Option<Relief>,
    ) -> Result<TextureId, UploadError> {
        let base = base.unwrap_or((1, 1, &[255; 4]));
        for (width, height, rgba) in [Some(base), relief.map(|r| (r.width, r.height, r.rgba))]
            .into_iter()
            .flatten()
        {
            if width == 0
                || height == 0
                || rgba.len() as u64 != u64::from(width) * u64::from(height) * 4
            {
                return Err(UploadError::Invalid("taille d'image incohérente"));
            }
            if width.max(height) > device.limits().max_texture_dimension_2d {
                return Err(UploadError::TooLarge);
            }
        }
        let group = Self::texture_group(
            device,
            queue,
            &self.texture_layout,
            &self.texture_sampler,
            base,
            relief,
        );
        let id = TextureId(self.take_id());
        // Les niveaux réduits ajoutent un tiers ; un relief pèse deux octets par point.
        let bytes = (base.2.len() + relief.map_or(0, |r| r.rgba.len() / 2)) as u64 * 4 / 3;
        self.textures.insert(id, GpuTexture { group, bytes });
        self.redraw = true;
        Ok(id)
    }

    /// Libère une forme chargée (les objets qui la montrent ne sont plus dessinés).
    pub fn remove_mesh(&mut self, id: MeshId) -> bool {
        self.redraw = true;
        self.faces.forget(id);
        self.loaded.remove(&id).is_some()
    }

    /// Libère une image de surface (les objets qui l'utilisent passent en couleur unie).
    pub fn remove_texture(&mut self, id: TextureId) -> bool {
        self.redraw = true;
        self.textures.remove(&id).is_some()
    }

    /// Formes et images chargées, et la mémoire de carte graphique qu'elles occupent.
    pub fn loaded_stats(&self) -> (usize, usize, u64) {
        let bytes = self.loaded.values().map(|m| m.bytes).sum::<u64>()
            + self.faces.bytes()
            + self.textures.values().map(|t| t.bytes).sum::<u64>();
        (self.loaded.len(), self.textures.len(), bytes)
    }

    fn gpu_mesh(&self, kind: MeshKind) -> Option<&GpuMesh> {
        match kind {
            MeshKind::Loaded(id) => self.loaded.get(&id),
            builtin => builtin.builtin_index().and_then(|i| self.meshes.get(i)),
        }
    }

    fn targets(
        device: &wgpu::Device,
        post_layout: &wgpu::BindGroupLayout,
        post_uniforms: &wgpu::Buffer,
        sampler: &wgpu::Sampler,
        width: u32,
        height: u32,
        samples: u32,
    ) -> Targets {
        let size = wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        };
        let texture = |label, format, samples, usage| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size,
                    mip_level_count: 1,
                    sample_count: samples,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                })
                .create_view(&Default::default())
        };
        let attachment = wgpu::TextureUsages::RENDER_ATTACHMENT;
        let depth = texture("profondeur", DEPTH_FORMAT, samples, attachment);
        let msaa =
            (samples > 1).then(|| texture("anticrenelage", SCENE_FORMAT, samples, attachment));
        let scene = texture(
            "image de la scene",
            SCENE_FORMAT,
            1,
            attachment | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        let post_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("effets"),
            layout: post_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: post_uniforms.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&scene),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(sampler),
                },
            ],
        });
        Targets {
            depth,
            msaa,
            scene,
            post_group,
        }
    }

    pub fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    pub fn sample_count(&self) -> u32 {
        self.sample_count
    }

    /// À appeler quand la zone de dessin change de taille.
    pub fn resize(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let (width, height) = (width.max(1), height.max(1));
        if (width, height) == (self.width, self.height) {
            return;
        }
        self.targets = Self::targets(
            device,
            &self.post_layout,
            &self.post_uniforms,
            &self.scene_sampler,
            width,
            height,
            self.sample_count,
        );
        self.width = width;
        self.height = height;
        self.redraw = true;
        if let Some(kit) = &mut self.style {
            kit.forget_images();
        }
    }

    /// Choisit l'effet d'image et son intensité (de 0 à 1).
    pub fn set_effect(&mut self, effect: PostEffect, intensity: f32) {
        let intensity = if intensity.is_finite() {
            intensity.clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.redraw |= (self.effect, self.intensity) != (effect, intensity);
        (self.effect, self.intensity) = (effect, intensity);
    }

    pub fn effect(&self) -> (PostEffect, f32) {
        (self.effect, self.intensity)
    }

    /// Finesse des ombres des styles : côté de leur image, en points (de 256 à 4096).
    pub fn set_shadow_size(&mut self, size: u32) {
        self.shadow_size = size.clamp(256, 4096);
        self.redraw = true;
    }

    /// Adoucir le bord des ombres quand la scène le demande ([`Environment::soft`]) : douze lectures par
    /// point au lieu de neuf, plus écartées. Sans carte graphique, mieux vaut s'en passer.
    ///
    /// [`Environment::soft`]: engine_core::frame::Environment::soft
    pub fn set_soft_shadows(&mut self, soft: bool) {
        self.soft_shadows = soft;
        self.redraw = true;
    }

    /// Une image en mouvement, sur un appareil qui peine : le réaliste s'y passe des creux ombrés, qui
    /// demandent de dessiner tous les objets une fois de plus.
    pub fn set_sketch(&mut self, sketch: bool) {
        self.redraw |= self.sketch != sketch;
        self.sketch = sketch;
    }

    fn sketched(&self) -> bool {
        self.sketch && self.effect == PostEffect::Realistic
    }

    /// Combien de fois l'image des ombres a été dessinée.
    pub fn shadows_drawn(&self) -> u64 {
        self.shaded.drawn
    }

    /// Un style est-il à dessiner ? À une intensité nulle, l'image est l'image normale : on
    /// prend le chemin normal.
    fn styled(&self) -> bool {
        self.effect.is_style() && self.intensity > 0.0
    }

    /// Prépare les passes du style pour cette image. Renvoie la vue du soleil, s'il fait des ombres.
    fn prepare_style(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        frame: &FrameData,
        encode: f32,
    ) -> Option<SunView> {
        let env = frame.environment;
        let bounds = (env.sun_color.max_element() > 0.0)
            .then(|| {
                (frame.items.iter().zip(&self.places))
                    .filter(|(i, _)| !i.material.unlit && i.model.is_finite())
                    .filter_map(|(_, place)| *place)
                    .reduce(Bounds::union)
            })
            .flatten();
        let shadow_size = self
            .shadow_size
            .min(device.limits().max_texture_dimension_2d);
        // Des ombres douces demandent une image des ombres serrée sur ce qui en fait : sous lui, le sol ne
        // fait d'ombre à personne.
        let casters = (env.soft > 0.0)
            .then(|| {
                (frame.items.iter().zip(&self.places))
                    .filter(|(i, _)| {
                        !i.material.unlit && i.mesh != MeshKind::Plane && i.model.is_finite()
                    })
                    .filter_map(|(_, place)| *place)
                    .reduce(Bounds::union)
            })
            .flatten();
        let sun = bounds.and_then(|b| {
            let casters = casters.unwrap_or(b);
            style::sun_view(b, casters, &frame.camera, env.sun_direction, shadow_size)
        });
        // Le flou, en part de l'image des ombres ; un appareil sans carte graphique s'en passe.
        let soft = if self.soft_shadows { env.soft } else { 0.0 };
        let blur = sun.map_or(0.0, |s| soft / (s.texel * shadow_size as f32));
        let (look, mut far, unit, perspective) =
            style::camera_data(&frame.camera, self.width, self.height);
        if let Some(all) = bounds.filter(|_| env.soft > 0.0) {
            // Vu de très près : l'image des formes ne range que ce qui est là, et garde ses détails.
            let away = (all.center - frame.camera.eye).dot(look) + all.half.dot(look.abs());
            far = far.min((away * 1.05).max(1.0));
        }
        let [r, g, b] = crate::BACKGROUND_SRGB.map(|c| crate::srgb_to_linear(c) as f32);
        let uniforms = StyleUniforms {
            params: [
                self.effect.code(),
                self.intensity,
                encode,
                style::line_scale(self.width, self.height),
            ],
            size: [self.width as f32, self.height as f32, unit, perspective],
            look: look.extend(far).to_array(),
            sun: [
                1.0 / shadow_size as f32,
                sun.map_or(0.0, |s| s.texel * 2.0 + soft * 0.35),
                if sun.is_some() { self.intensity } else { 0.0 },
                blur,
            ],
            back: [r, g, b, if self.sketched() { 0.0 } else { 1.0 }],
            sun_matrix: sun.map_or(Default::default(), |s| s.matrix.to_cols_array_2d()),
        };
        if self
            .style
            .as_ref()
            .is_none_or(|kit| kit.shadow_size != shadow_size)
        {
            self.style = Some(StyleKit::new(
                device,
                &self.globals_layout,
                &self.texture_layout,
                self.format,
                self.sample_count,
                shadow_size,
            ));
            self.living.retain(|key, _| !key.styled);
            self.cut.retain(|key, _| !key.styled);
            if let Some(bend) = &mut self.bend {
                bend.style = None;
            }
        }
        if let Some(kit) = &mut self.style {
            kit.prepare(
                device,
                queue,
                &self.targets.scene,
                (self.width, self.height),
                &uniforms,
            );
        }
        sun
    }

    /// Dessine les objets qui se plient, ou les autres, avec le programme déjà choisi (passes
    /// « ombres » et « formes »).
    fn draw_shapes(&self, pass: &mut wgpu::RenderPass<'_>, step: CutStep, bent: bool) {
        pass.set_bind_group(0, self.globals_for(bent), &[]);
        pass.set_vertex_buffer(1, self.instances.buffer.slice(..));
        for draw in self.draws_of(step).iter().filter(|d| d.bent == bent) {
            if draw.turn != Turn::Cut {
                self.draw_mesh(pass, draw);
            }
        }
    }

    /// Les paquets d'une étape : ce que voit le soleil pour les ombres, ce que voit l'œil sinon.
    fn draws_of(&self, step: CutStep) -> &[Draw] {
        if step == CutStep::Shadow {
            &self.casts
        } else {
            &self.draws
        }
    }

    /// Les valeurs communes à toute l'image, et les os pour les peaux qui se plient.
    fn globals_for(&self, bent: bool) -> &wgpu::BindGroup {
        match &self.bend {
            Some(kit) if bent => &kit.group,
            _ => &self.globals_group,
        }
    }

    fn draw_mesh(&self, pass: &mut wgpu::RenderPass<'_>, draw: &Draw) {
        let Some(mesh) = self.gpu_mesh(draw.mesh) else {
            return;
        };
        let own = (draw.face).and_then(|who| self.faces.get((who, draw.mesh.loaded()?)));
        pass.set_vertex_buffer(0, own.unwrap_or(&mesh.vertices).slice(..));
        if let Some(skin) = mesh.skin.as_ref().filter(|_| draw.bent) {
            pass.set_vertex_buffer(2, skin.buffer.slice(..));
        }
        pass.set_index_buffer(mesh.indices.slice(..), mesh.index_format);
        pass.draw_indexed(mesh.levels.range(draw.level), 0, draw.range.clone());
    }

    /// Les os d'un objet qui se plie. `None` : il est dessiné tel que le fichier le range (il n'a pas de
    /// squelette, ou ses os manquent).
    fn bones<'f>(&self, item: &DrawItem, frame: &'f FrameData) -> Option<(&Skin, &'f [BoneRows])> {
        let first = item.bones? as usize;
        let skin = self.gpu_mesh(item.mesh)?.skin.as_ref()?;
        let bones = &frame.bones[..frame.bones.len().min(self.max_bones)];
        Some((skin, bones.get(first..first + skin.needs())?))
    }

    /// La boîte d'un objet, là où il est.
    fn placed(&self, item: &DrawItem, frame: &FrameData) -> Option<Bounds> {
        let own = match self.bones(item, frame) {
            Some((skin, bones)) => skin.bounds(bones),
            None => self.gpu_mesh(item.mesh)?.bounds,
        };
        Some(own?.placed(&item.model))
    }

    /// Nombre d'objets 3D que le tampon actuel peut contenir.
    pub fn instance_capacity(&self) -> usize {
        self.instances.capacity
    }

    /// Range les objets semblables ensemble (même forme, même image, même côté visible) : un
    /// appel de dessin par paquet. D'abord ceux que voit le soleil, s'il fait des ombres ; puis ceux que
    /// voit l'œil ; puis les contours.
    fn batch(&mut self, frame: &FrameData, sun: Option<&SunView>) {
        self.batch.clear();
        self.casts.clear();
        self.draws.clear();
        if let Some(sun) = sun {
            self.gather(frame, &Field::of(&sun.matrix), |_| 1.0 / sun.texel, true);
        }
        let aspect = self.width as f32 / self.height as f32;
        let field = Field::of(&frame.camera.view_projection(aspect));
        let (_, _, unit, perspective) = style::camera_data(&frame.camera, self.width, self.height);
        let eye = frame.camera.eye;
        let points = |place: &Bounds| {
            let away = (eye - place.center).length() - place.half.length();
            unit / if perspective > 0.5 {
                away.max(0.01)
            } else {
                1.0
            }
        };
        self.gather(frame, &field, points, false);
        // Les contours viennent après, dans le même tampon d'instances.
        self.outlines.clear();
        // Les cheveux ou les cils découpés n'ont pas de contour : ce serait celui de leur support.
        let solid = frame.outlined.iter().any(|i| i.material.cut <= 0.0);
        for item in &frame.outlined {
            if self.gpu_mesh(item.mesh).is_none()
                || !item.model.is_finite()
                || (solid && item.material.cut > 0.0)
            {
                continue;
            }
            let bent = self.bones(item, frame).is_some();
            let n = self.batch.len() as u32;
            self.outlines.push(Draw {
                turn: Turn::Plain,
                mesh: item.mesh,
                texture: None,
                double_sided: false,
                recipe: 0,
                bent,
                face: self.face(item, frame),
                level: 0,
                range: n..n + 1,
            });
            let [r, g, b] = OUTLINE_COLOR;
            self.batch.push(Instance {
                model: rows(&item.model),
                color: [r, g, b, 0.0],
                params: [OUTLINE_WIDTH, 0.0, 0.0, 0.0],
                bones: item.bones.unwrap_or(0),
            });
        }
    }

    /// Ajoute les objets que voit `field`. `points` : combien de points de l'image fait une unité, là où
    /// est l'objet. `shadow` : seulement ceux qui font de l'ombre. Un objet dont la forme n'est pas (ou
    /// plus) chargée est ignoré ; une image inconnue est remplacée par la couleur unie.
    fn gather(
        &mut self,
        frame: &FrameData,
        field: &Field,
        points: impl Fn(&Bounds) -> f32,
        shadow: bool,
    ) {
        let mut order = std::mem::take(&mut self.order);
        order.clear();
        for (i, (item, place)) in frame.items.iter().zip(&self.places).enumerate() {
            let Some(shape) = self.gpu_mesh(item.mesh) else {
                continue;
            };
            // Un visage qui bouge dépasse un peu de sa boîte.
            let wide = place.map(|p| Bounds {
                half: p.half * if item.face.is_some() { 1.25 } else { 1.0 },
                ..p
            });
            if !self.whole && wide.is_some_and(|p| !field.sees(&p)) {
                continue;
            }
            let level = match (place, shape.bounds) {
                // Les cheveux et les cils découpés sont faits de bandes fines : toujours entiers.
                (Some(place), Some(own)) if !self.whole && item.material.cut <= 0.0 => {
                    let m = &item.model;
                    let scale = [m.x_axis, m.y_axis, m.z_axis].map(|a| a.truncate().length());
                    let size = own.half.max_element() * scale.into_iter().fold(0.0, f32::max);
                    let size = 2.0 * size.max(place.half.max_element());
                    shape.levels.fit(size * points(place))
                }
                _ => 0,
            };
            let mut texture = (item.material.texture).filter(|t| self.textures.contains_key(t));
            // (Numéro de recette, voit-on à travers ?) ; rien pour une surface simple.
            let cut = item.material.cut > 0.0;
            // Une image découpée garde sa façon d'être peinte : une matière la rendrait pleine.
            let living = item.material.matter.filter(|_| !cut);
            let living = living.and_then(|m| match m.kind {
                MatterKind::Custom(id) => self
                    .made
                    .get(&id)
                    .map(|made| (id, made.prepared.see_through)),
                kind => Some((0, kind.see_through())),
            });
            let mut double_sided = item.material.double_sided;
            let (mut turn, rank, mut recipe) = match living {
                None if cut => (Turn::Cut, 0, 0),
                None => (Turn::Plain, 0, 0),
                Some((recipe, true)) => {
                    let away = place.map_or(0.0, |b| {
                        // L'œil et le point le plus proche de la boîte : un objet posé sur une grande
                        // dalle d'eau est ainsi plus proche qu'elle.
                        let away = (frame.camera.eye - b.center).abs() - b.half;
                        away.max(Vec3::ZERO).length()
                    });
                    (Turn::Glass, far_first(away), recipe)
                }
                Some((recipe, false)) => (Turn::Living, 0, recipe),
            };
            if shadow {
                // Une surface sans éclairage (la boule d'une lampe) ne fait pas d'ombre, ni ce qu'on voit
                // à travers. Pour les autres, seule la forme compte.
                if turn == Turn::Glass || (turn != Turn::Living && item.material.unlit) {
                    continue;
                }
                if !cut {
                    (turn, recipe, double_sided, texture) = (Turn::Plain, 0, false, None);
                }
            }
            let key = (
                turn,
                rank,
                recipe,
                self.bones(item, frame).is_some(),
                double_sided,
                item.mesh,
                texture,
                self.face(item, frame),
                level,
            );
            order.push((key, i as u32));
        }
        // L'ordre d'origine départage : le résultat ne dépend que de l'image demandée.
        order.sort_unstable();
        let draws = if shadow {
            &mut self.casts
        } else {
            &mut self.draws
        };
        for &((turn, _, recipe, bent, double_sided, mesh, texture, face, level), i) in &order {
            let item = &frame.items[i as usize];
            let n = self.batch.len() as u32;
            self.batch.push(if shadow {
                Instance {
                    model: rows(&item.model),
                    color: [0.0; 4],
                    params: [0.0, 0.0, 0.0, item.material.cut],
                    bones: item.bones.unwrap_or(0),
                }
            } else {
                instance(item, turn, frame.time)
            });
            let draw = Draw {
                turn,
                mesh,
                texture,
                double_sided,
                recipe,
                bent,
                face,
                level,
                range: n..n + 1,
            };
            match draws.last_mut() {
                Some(d)
                    if *d
                        == (Draw {
                            range: d.range.clone(),
                            ..draw.clone()
                        }) =>
                {
                    d.range.end = n + 1;
                }
                _ => draws.push(draw),
            }
        }
        self.order = order;
    }

    /// Prépare les visages qui expriment quelque chose, s'ils sont assez grands à l'écran ; s'il y en a
    /// trop, les plus grands.
    fn prepare_faces(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, frame: &FrameData) {
        self.faces.next();
        if frame.faces.is_empty() {
            return;
        }
        let (_, _, unit, perspective) = style::camera_data(&frame.camera, self.width, self.height);
        let mut wanted: Vec<(f32, (u64, MeshId), u32)> = Vec::new();
        for (item, place) in frame.items.iter().zip(&self.places) {
            let (Some(at), Some(id)) = (item.face, item.mesh.loaded()) else {
                continue;
            };
            let known = (self.loaded.get(&id)).is_some_and(|m| m.shape.is_some());
            let Some(face) = frame.faces.get(at as usize).filter(|_| known) else {
                continue;
            };
            let Some(place) = place else {
                continue;
            };
            let away = (frame.camera.eye - place.center).length() - place.half.length();
            let away = if perspective > 0.5 {
                away.max(0.01)
            } else {
                1.0
            };
            let size = 2.0 * place.half.max_element() * unit / away;
            if size >= face::SMALLEST {
                wanted.push((size, (face.who, id), at));
            }
        }
        wanted.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        for (_, key, at) in wanted.into_iter().take(face::MOST) {
            let shape = self.loaded.get(&key.1).and_then(|m| m.shape.as_ref());
            if let Some(shape) = shape {
                let weights = &frame.faces[at as usize].weights;
                self.faces.show(device, queue, key, shape, weights);
            }
        }
    }

    /// Le personnage dont cet objet est le visage, s'il exprime quelque chose à cette image.
    fn face(&self, item: &DrawItem, frame: &FrameData) -> Option<u64> {
        let who = frame.faces.get(item.face? as usize)?.who;
        self.faces.get((who, item.mesh.loaded()?)).map(|_| who)
    }

    /// Les étapes de dessin des matières vivantes d'un paquet, dans l'ordre.
    fn living_steps(turn: Turn, styled: bool) -> &'static [LivingStep] {
        match (turn, styled) {
            (Turn::Plain | Turn::Cut, _) => &[],
            (Turn::Living, _) => &[LivingStep::Solid],
            (Turn::Glass, true) => &[LivingStep::Light, LivingStep::Glass],
            (Turn::Glass, false) => &[LivingStep::Glass],
        }
    }

    /// Les matières faites soi-même de la scène. Tout est vérifié d'abord : une recette refusée ne
    /// change rien. Un objet dont la recette n'est pas là est dessiné avec sa couleur unie.
    pub fn set_recipes(&mut self, recipes: &[Recipe]) -> Result<(), RecipeProblem> {
        check_recipes(recipes)?;
        let mut ready = HashMap::with_capacity(MAX_RECIPES);
        for recipe in recipes {
            ready.insert(recipe.id, Prepared::new(recipe)?);
        }
        let Self { made, living, .. } = self;
        // Un programme ne se refait que si la recette a changé de nœuds ou de liens.
        living.retain(|key, _| {
            key.recipe == 0
                || match (made.get(&key.recipe), ready.get(&key.recipe)) {
                    (Some(old), Some(new)) => old.prepared.same_program(new),
                    _ => false,
                }
        });
        made.retain(|id, _| ready.contains_key(id));
        for (id, prepared) in ready {
            let old = made
                .entry(id)
                .or_insert_with(|| Made::new(prepared.clone()));
            old.changed |= old.prepared.values != prepared.values;
            old.prepared = prepared;
        }
        self.redraw = true;
        Ok(())
    }

    /// Demande que la prochaine image soit dessinée, même si rien n'a changé.
    pub fn request_redraw(&mut self) {
        self.redraw = true;
    }

    /// Faut-il dessiner `frame` ? Non si l'écran montre déjà la même image : rien n'a changé dans le
    /// moteur de rendu, et aucune matière ne bouge toute seule. Ce que la scène a changé (objets,
    /// caméra, lumières), c'est elle qui le dit (`Scene::frame`).
    pub fn needs_drawing(&self, frame: &FrameData) -> bool {
        self.redraw
            || frame
                .items
                .iter()
                .filter_map(|item| item.material.matter)
                .any(|m| {
                    let moves = match m.kind {
                        MatterKind::Custom(id) => {
                            self.made.get(&id).is_some_and(|made| made.prepared.moves)
                        }
                        kind => kind.moves(),
                    };
                    moves && m.phase(self.drawn_at) != m.phase(frame.time)
                })
    }

    /// Envoie à la carte graphique les valeurs des recettes que cette image dessine.
    fn prepare_made(&mut self, device: &wgpu::Device, queue: &wgpu::Queue) {
        for draw in &self.draws {
            let Some(made) = self.made.get_mut(&draw.recipe) else {
                continue;
            };
            let (buffer, _) = made.gpu.get_or_insert_with(|| {
                let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("valeurs d'une recette"),
                    size: (MAX_VALUES * std::mem::size_of::<[f32; 4]>()) as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("valeurs d'une recette"),
                    layout: &self.made_layout,
                    entries: &[wgpu::BindGroupEntry {
                        binding: 0,
                        resource: buffer.as_entire_binding(),
                    }],
                });
                (buffer, group)
            });
            if std::mem::take(&mut made.changed) {
                queue.write_buffer(buffer, 0, bytemuck::cast_slice(&made.prepared.values));
            }
        }
    }

    /// Si cette image a des peaux qui se plient : leurs programmes et leurs os.
    fn prepare_bend(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        frame: &FrameData,
        styled: bool,
    ) {
        if !(self.draws.iter().chain(&self.casts)).any(|d| d.bent) {
            return;
        }
        let kit = self.bend.get_or_insert_with(|| {
            BendKit::new(
                device,
                &self.globals,
                &self.texture_layout,
                self.sample_count,
            )
        });
        let count = frame.bones.len().min(self.max_bones);
        kit.write(device, queue, &self.globals, &frame.bones[..count]);
        if let Some(style) = self.style.as_ref().filter(|_| styled)
            && kit.style.is_none()
        {
            kit.style = Some(style.bent(device, &kit.layout, &self.texture_layout));
        }
    }

    /// Crée les programmes des matières vivantes dont cette image a besoin.
    fn prepare_living(&mut self, device: &wgpu::Device, styled: bool) {
        let kit = self.style.as_ref().filter(|_| styled);
        for draw in &self.draws {
            for &step in Self::living_steps(draw.turn, styled) {
                let key = LivingKey {
                    styled,
                    step,
                    double_sided: draw.double_sided,
                    recipe: draw.recipe,
                    bent: draw.bent,
                };
                let bones = self.bend.as_ref().filter(|_| draw.bent);
                self.living.entry(key).or_insert_with(|| {
                    let globals = bones.map_or(&self.globals_layout, |b| &b.layout);
                    let mut layouts = vec![globals, &self.texture_layout];
                    layouts.extend(kit.map(|k| &k.surface_layout));
                    let made = self.made.get(&draw.recipe);
                    let written = made.map(|m| m.prepared.source(styled));
                    let source = match &written {
                        Some(source) => {
                            layouts.push(&self.made_layout);
                            source
                        }
                        None if styled => crate::LIVING_STYLED_SHADER,
                        None => crate::LIVING_SHADER,
                    };
                    let glass = step == LivingStep::Glass;
                    let mut depth = style::depth_state(Default::default());
                    // La lumière d'abord, sans profondeur : la couleur doit encore passer.
                    depth.depth_write_enabled = Some(step != LivingStep::Light);
                    pipeline(
                        device,
                        PipelineDesc {
                            fragment: if glass { "fs_glass" } else { "fs_main" },
                            mask: match step {
                                LivingStep::Solid => wgpu::ColorWrites::ALL,
                                LivingStep::Light => wgpu::ColorWrites::ALPHA,
                                LivingStep::Glass => wgpu::ColorWrites::COLOR,
                            },
                            blend: if glass {
                                wgpu::BlendState::ALPHA_BLENDING
                            } else {
                                wgpu::BlendState::REPLACE
                            },
                            samples: self.sample_count,
                            cull: (!key.double_sided).then_some(wgpu::Face::Back),
                            depth: Some(depth),
                            ..PipelineDesc::new(
                                "matiere vivante",
                                &object_source(source, key.bent),
                                &layouts,
                                &object_layouts(key.bent),
                            )
                        },
                    )
                });
            }
        }
    }

    /// Les étapes de dessin des images découpées.
    fn cut_steps(&self, styled: bool) -> &'static [CutStep] {
        match (styled, self.sample_count > 1) {
            (false, _) => &[CutStep::Color],
            (true, false) => &[CutStep::Shadow, CutStep::Forms, CutStep::Color],
            (true, true) => &[
                CutStep::Shadow,
                CutStep::Forms,
                CutStep::Color,
                CutStep::Light,
            ],
        }
    }

    /// Crée les programmes des images découpées dont cette image a besoin.
    fn prepare_cut(&mut self, device: &wgpu::Device, styled: bool) {
        let kit = self.style.as_ref().filter(|_| styled);
        let soft = self.sample_count > 1;
        let cut = self.draws.iter().chain(&self.casts);
        for draw in cut.filter(|d| d.turn == Turn::Cut) {
            for &step in self.cut_steps(styled) {
                let key = CutKey::of(draw, step, styled);
                if self.cut.contains_key(&key) {
                    continue;
                }
                let bones = self.bend.as_ref().filter(|_| draw.bent);
                let globals = bones.map_or(&self.globals_layout, |b| &b.layout);
                let texture = &self.texture_layout;
                let made = match (kit, step) {
                    (Some(kit), CutStep::Shadow | CutStep::Forms) => {
                        kit.cut_before(device, globals, texture, step, draw.bent)
                    }
                    _ => {
                        let mut layouts = vec![globals, texture];
                        layouts.extend(kit.map(|k| &k.surface_layout));
                        let source = match kit {
                            Some(_) => same_place(crate::SURFACE_CUT_SHADER),
                            None => crate::SCENE_CUT_SHADER.to_owned(),
                        };
                        let light = step == CutStep::Light;
                        let mut depth = style::depth_state(Default::default());
                        if light {
                            // Seulement là où la couleur vient d'être posée.
                            depth.depth_compare = Some(wgpu::CompareFunction::Equal);
                            depth.depth_write_enabled = Some(false);
                        }
                        pipeline(
                            device,
                            PipelineDesc {
                                fragment: if light { "fs_main" } else { "fs_cut" },
                                mask: match (light, soft) {
                                    (true, _) => wgpu::ColorWrites::ALPHA,
                                    (false, true) => wgpu::ColorWrites::COLOR,
                                    (false, false) => wgpu::ColorWrites::ALL,
                                },
                                samples: self.sample_count,
                                soft: soft && !light,
                                cull: (!key.double_sided).then_some(wgpu::Face::Back),
                                depth: Some(depth),
                                ..PipelineDesc::new(
                                    "image decoupee",
                                    &object_source(&source, key.bent),
                                    &layouts,
                                    &object_layouts(key.bent),
                                )
                            },
                        )
                    }
                };
                self.cut.insert(key, made);
            }
        }
    }

    /// Dessine les images découpées à cette étape. Les passes « ombres » et « formes » ont déjà les
    /// réglages du style dans le groupe 1 : l'image va dans le groupe 2.
    fn draw_cut(&self, pass: &mut wgpu::RenderPass<'_>, step: CutStep, styled: bool) {
        if !self.cut_steps(styled).contains(&step) {
            return;
        }
        let slot = match step {
            CutStep::Shadow | CutStep::Forms => 2,
            CutStep::Color | CutStep::Light => 1,
        };
        let mut started = false;
        for draw in (self.draws_of(step).iter()).filter(|d| d.turn == Turn::Cut) {
            let Some(pipeline) = self.cut.get(&CutKey::of(draw, step, styled)) else {
                continue;
            };
            if !std::mem::replace(&mut started, true) {
                pass.set_vertex_buffer(1, self.instances.buffer.slice(..));
            }
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, self.globals_for(draw.bent), &[]);
            pass.set_bind_group(slot, self.image(draw), &[]);
            self.draw_mesh(pass, draw);
        }
    }

    /// L'image de surface d'un paquet.
    fn image(&self, draw: &Draw) -> &wgpu::BindGroup {
        (draw.texture.and_then(|t| self.textures.get(&t))).map_or(&self.white, |t| &t.group)
    }

    /// Le programme d'un paquet de surfaces simples.
    fn surface_pipeline<'a>(
        &'a self,
        draw: &Draw,
        kit: Option<&'a StyleKit>,
    ) -> &'a wgpu::RenderPipeline {
        let bend = self.bend.as_ref().filter(|_| draw.bent);
        let styled = kit.map(|k| bend.and_then(|b| b.style.as_ref()).unwrap_or(&k.plain));
        let (one_sided, two_sided) = match styled {
            Some(style) => (&style.surface, &style.double),
            None => {
                let scene = bend.map_or(&self.scene, |b| &b.scene);
                (&scene.one_sided, &scene.two_sided)
            }
        };
        if draw.double_sided {
            two_sided
        } else {
            one_sided
        }
    }

    /// Dessine un paquet avec le programme déjà choisi.
    fn draw_batch(&self, pass: &mut wgpu::RenderPass<'_>, draw: &Draw) {
        pass.set_bind_group(1, self.image(draw), &[]);
        self.draw_mesh(pass, draw);
    }

    /// Dessine les matières vivantes, après les surfaces simples.
    fn draw_living(&self, pass: &mut wgpu::RenderPass<'_>, styled: bool) {
        for turn in [Turn::Living, Turn::Glass] {
            for &step in Self::living_steps(turn, styled) {
                for draw in self.draws.iter().filter(|d| d.turn == turn) {
                    let key = LivingKey {
                        styled,
                        step,
                        double_sided: draw.double_sided,
                        recipe: draw.recipe,
                        bent: draw.bent,
                    };
                    if let Some(pipeline) = self.living.get(&key) {
                        pass.set_pipeline(pipeline);
                        pass.set_bind_group(0, self.globals_for(draw.bent), &[]);
                        let made = self.made.get(&draw.recipe).and_then(|m| m.gpu.as_ref());
                        if let Some((_, values)) = made {
                            pass.set_bind_group(if styled { 3 } else { 2 }, values, &[]);
                        }
                        self.draw_batch(pass, draw);
                    }
                }
            }
        }
    }

    /// Nombre de contours dessinés à la dernière image.
    pub fn outline_calls(&self) -> usize {
        self.outlines.len()
    }

    /// Nombre de visages qui expriment quelque chose à la dernière image.
    pub fn faces_shown(&self) -> usize {
        self.faces.shown()
    }

    /// Dessine tout en entier, même hors du champ ou très loin : pour comparer.
    pub fn set_whole(&mut self, whole: bool) {
        self.redraw |= self.whole != whole;
        self.whole = whole;
    }

    /// Nombre de triangles de la dernière image, sans les ombres.
    pub fn triangles(&self) -> u64 {
        (self.draws.iter())
            .filter_map(|d| {
                let count = self.gpu_mesh(d.mesh)?.levels.range(d.level).len() / 3;
                Some(count as u64 * u64::from(d.range.end - d.range.start))
            })
            .sum()
    }

    /// Nombre d'appels de dessin de la dernière image (3D).
    pub fn draw_calls(&self) -> usize {
        self.draws.len()
    }

    fn overlay(&mut self, frame: &FrameData) {
        self.quad_data.clear();
        self.quad_data.extend(frame.quads.iter().map(|q| {
            let (kind, (cx, cy)) = match q.kind {
                QuadKind::Rect => (0.0, (0, 0)),
                QuadKind::Ellipse => (1.0, (0, 0)),
                QuadKind::Glyph(c) => (2.0, font::cell(c)),
            };
            QuadInstance {
                rect: [q.center.x, q.center.y, q.size.x, q.size.y],
                params: [q.rotation, kind, cx as f32, cy as f32],
                color: q.color.to_array(),
            }
        }));
    }

    fn globals(&self, frame: &FrameData) -> Globals {
        let aspect = self.width as f32 / self.height as f32;
        let env = frame.environment;
        let sun = env.sun_direction.normalize_or_zero();
        let mut g = Globals {
            view_proj: frame.camera.view_projection(aspect).to_cols_array_2d(),
            overlay: frame
                .overlay_camera(aspect)
                .view_projection(aspect)
                .to_cols_array_2d(),
            eye: frame.camera.eye.extend(1.0).to_array(),
            ambient: env.ambient.extend(0.0).to_array(),
            sun_dir: sun.extend(0.0).to_array(),
            sun_color: env.sun_color.extend(0.0).to_array(),
            counts: [0.0; 4],
            point_pos: [[0.0; 4]; MAX_POINT_LIGHTS],
            point_color: [[0.0; 4]; MAX_POINT_LIGHTS],
        };
        let lights = &frame.lights[..frame.lights.len().min(MAX_POINT_LIGHTS)];
        for (k, light) in lights.iter().enumerate() {
            g.point_pos[k] = light.position.extend(light.range).to_array();
            g.point_color[k] = light.color.extend(0.0).to_array();
        }
        g.counts[0] = lights.len() as f32;
        g.counts[1] = self.width as f32;
        g.counts[2] = self.height as f32;
        g.counts[3] = self.sample_count as f32;
        g
    }

    /// Dessine une image de `frame` dans `target` (même taille que le moteur).
    pub fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target: &wgpu::TextureView,
        frame: &FrameData,
    ) {
        let changed = std::mem::take(&mut self.redraw);
        self.drawn_at = frame.time;
        let mut places = std::mem::take(&mut self.places);
        places.clear();
        places.extend(frame.items.iter().map(|i| self.placed(i, frame)));
        self.places = places;
        self.prepare_faces(device, queue, frame);
        self.overlay(frame);
        self.quads
            .write(device, queue, bytemuck::cast_slice(&self.quad_data));
        queue.write_buffer(&self.globals, 0, bytemuck::bytes_of(&self.globals(frame)));
        let encode = if self.format.has_srgb_suffix() {
            0.0
        } else {
            1.0
        };
        let post = PostUniforms {
            params: [self.effect.code(), self.intensity, encode, 0.0],
        };
        queue.write_buffer(&self.post_uniforms, 0, bytemuck::bytes_of(&post));
        let styled = self.styled();
        // Le soleil et les objets n'ont pas bougé (la caméra tourne) : l'image des ombres sert encore.
        let sun = (styled.then(|| self.prepare_style(device, queue, frame, encode))).flatten();
        self.batch(frame, sun.as_ref());
        self.instances
            .write(device, queue, bytemuck::cast_slice(&self.batch));
        let shadows = sun.is_some_and(|sun| {
            let casts = self.casts.last().map_or(0, |d| d.range.end as usize);
            let batch = &self.batch[..casts];
            (self.shaded).follow(changed, sun.matrix, batch, &self.casts, frame)
        });
        if !styled && let Some(kit) = &mut self.style {
            // Plus de style : ses images de travail rendent leur mémoire.
            kit.forget_images();
        }
        self.prepare_bend(device, queue, frame, styled);
        self.prepare_made(device, queue);
        self.prepare_living(device, styled);
        self.prepare_cut(device, styled);
        let kit = self.style.as_ref().filter(|_| styled);

        let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("image"),
        });
        if let Some(kit) = kit {
            let bends = (self.draws.iter().chain(&self.casts)).any(|d| d.bent);
            let bent = self.bend.as_ref().filter(|_| bends);
            let bent = bent.and_then(|b| b.style.as_ref());
            let shapes = |pass: &mut wgpu::RenderPass<'_>, step, bent| {
                self.draw_shapes(pass, step, bent);
            };
            let cut = |pass: &mut wgpu::RenderPass<'_>, step| self.draw_cut(pass, step, true);
            kit.before_scene(&mut encoder, (shadows, !self.sketched()), bent, shapes, cut);
        }
        {
            let t = &self.targets;
            let (view, resolve_target) = match &t.msaa {
                Some(msaa) => (msaa, Some(&t.scene)),
                None => (&t.scene, None),
            };
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations {
                        // Avec un style, l'opacité 0 marque le fond (style/surface.wgsl).
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            a: if styled { 0.0 } else { 1.0 },
                            ..crate::clear_color(true)
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if !self.batch.is_empty() {
                pass.set_vertex_buffer(1, self.instances.buffer.slice(..));
                if let Some(kit) = kit {
                    pass.set_bind_group(2, &kit.surface_group, &[]);
                }
                let mut ready = None;
                for draw in self.draws.iter().filter(|d| d.turn == Turn::Plain) {
                    if ready != Some((draw.bent, draw.double_sided)) {
                        ready = Some((draw.bent, draw.double_sided));
                        pass.set_pipeline(self.surface_pipeline(draw, kit));
                        pass.set_bind_group(0, self.globals_for(draw.bent), &[]);
                    }
                    self.draw_batch(&mut pass, draw);
                }
                self.draw_cut(&mut pass, CutStep::Color, styled);
                self.draw_cut(&mut pass, CutStep::Light, styled);
                self.draw_living(&mut pass, styled);
                for draw in &self.outlines {
                    let bend = self.bend.as_ref().filter(|_| draw.bent);
                    let scene = bend.map_or(&self.scene, |b| &b.scene);
                    pass.set_pipeline(&scene.outline);
                    pass.set_bind_group(0, self.globals_for(draw.bent), &[]);
                    self.draw_mesh(&mut pass, draw);
                }
            }
            if !self.quad_data.is_empty() {
                pass.set_pipeline(&self.overlay_pipeline);
                pass.set_bind_group(0, &self.globals_group, &[]);
                pass.set_bind_group(1, &self.atlas_group, &[]);
                pass.set_vertex_buffer(0, self.quads.buffer.slice(..));
                pass.draw(0..6, 0..self.quad_data.len() as u32);
            }
        }
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("effets"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if let Some(kit) = kit {
                kit.finish(&mut pass);
            } else {
                pass.set_pipeline(&self.post_pipeline);
                pass.set_bind_group(0, &self.targets.post_group, &[]);
                pass.draw(0..3, 0..1);
            }
        }
        queue.submit([encoder.finish()]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layouts_match_the_shaders() {
        // Le shader lit les globales comme une suite de vec4 et de mat4 : pas de trou possible.
        assert_eq!(
            std::mem::size_of::<Globals>(),
            16 * 4 * 2 + 16 * 5 + 16 * 4 * 2
        );
        assert_eq!(std::mem::size_of::<Instance>(), 84);
        assert_eq!(std::mem::size_of::<QuadInstance>(), 48);
        // WebGL2 permet 16 entrées de sommets au plus.
        let all: usize = object_layouts(true)
            .iter()
            .map(|l| l.attributes.len())
            .sum();
        assert_eq!(all, 11);
        // Sans squelette, les programmes ne reçoivent rien de plus qu'avant.
        let plain = object_layouts(false);
        assert_eq!((plain.len(), plain[1].attributes.len()), (2, 5));
    }

    #[test]
    fn the_light_of_a_cut_image_lands_on_its_color() {
        let source = same_place(crate::SURFACE_CUT_SHADER);
        assert_eq!(source.matches("@invariant").count(), 1);
        for bent in [false, true] {
            let source = object_source(&source, bent);
            let (module, _) = crate::tests::parse("découpe", &source);
            let names: Vec<_> = module.entry_points.iter().map(|e| &e.name[..]).collect();
            assert_eq!(names, ["vs_main", "fs_main", "fs_cut"]);
            crate::tests::translate_to_webgl2("découpe", &source);
        }
    }

    #[test]
    fn what_is_seen_through_is_drawn_from_far_to_near() {
        for pair in [100.0, 7.5, 7.4, 0.01].windows(2) {
            assert!(far_first(pair[0]) < far_first(pair[1]), "{pair:?}");
        }
        // Dans l'objet, ou une place impossible : en dernier, sans erreur.
        for d in [0.0, -1.0, f32::NAN, f32::INFINITY] {
            assert_eq!(far_first(d), u32::MAX);
        }
        assert!(Turn::Plain < Turn::Living && Turn::Living < Turn::Glass);
    }

    #[test]
    fn only_what_is_seen_through_casts_no_shadow() {
        // Même seuil que style/shadow.wgsl.
        for kind in MatterKind::ALL {
            assert_eq!(
                matter_code(kind, false) > 0.5,
                kind.see_through(),
                "{kind:?}"
            );
        }
        for seen in [false, true] {
            assert_eq!(matter_code(MatterKind::Custom(1), seen) > 0.5, seen);
        }
    }

    #[test]
    fn reduced_images_average_four_points() {
        // Rouge opaque en haut, bleu transparent en bas.
        let rgba = [
            [255, 0, 0, 255],
            [255, 0, 0, 255],
            [0, 0, 255, 0],
            [0, 0, 255, 0],
        ]
        .concat();
        let levels = mip_chain(2, 2, &rgba);
        assert_eq!(levels.len(), 2);
        // Moitié de chaque, calculée sur le carré : √(255² / 2) ≈ 180 (et non 127).
        assert_eq!(levels[1].2, [180, 0, 180, 127]);
        let sizes: Vec<_> = mip_chain(3, 2, &[9; 24])
            .iter()
            .map(|(w, h, d)| (*w, *h, d.len()))
            .collect();
        assert_eq!(sizes, [(3, 2, 24), (1, 1, 4)]);
        assert_eq!(mip_chain(1, 1, &[1, 2, 3, 4]).len(), 1);
        assert_eq!(mip_chain(256, 64, &vec![0; 256 * 64 * 4]).len(), 9);
    }

    #[test]
    fn matrices_are_column_major() {
        let m =
            engine_core::glam::Mat4::from_translation(engine_core::glam::Vec3::new(1.0, 2.0, 3.0));
        assert_eq!(m.to_cols_array_2d()[3][..3], [1.0, 2.0, 3.0]);
    }
}
