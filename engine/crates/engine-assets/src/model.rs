//! Modèles 3D glTF 2.0 (`.gltf` avec ses fichiers, ou `.glb` en un seul fichier).
//!
//! Le texte du fichier est vérifié par la bibliothèque `gltf` ; **la lecture des données** (les
//! « accesseurs ») est faite ici, avec nos propres contrôles : chaque position, chaque longueur et
//! chaque indice est vérifié avant d'être lu. Un fichier piégé produit une erreur claire, jamais
//! un plantage ni une lecture hors des données.

use std::collections::HashMap;
use std::sync::Arc;

use engine_core::face::{Face, Morph};
use engine_core::frame::{Bend, Limb};
use engine_core::glam::{Mat4, Vec3};
use engine_core::rig::{BoneRows, Grip, Rig};
use gltf::Gltf;
use gltf::accessor::{DataType, Dimensions};
use gltf::mesh::{Mode, Semantic};

use crate::face;
use crate::image::ImageData;
use crate::limbs::{self, Label};
use crate::skeleton;
use crate::{AssetError, Bundle, Limits};

/// Profondeur maximale de l'arbre des objets d'un modèle.
pub const MAX_NODE_DEPTH: usize = 64;
/// Objets placés au plus (une même forme peut être placée plusieurs fois).
pub const MAX_INSTANCES: usize = 10_000;
/// Nœuds visités au plus (protège contre un arbre qui se répète à l'infini).
const MAX_NODE_VISITS: usize = 100_000;

/// Un modèle chargé : des formes, leurs matériaux, leurs images et leur placement.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct ModelData {
    pub parts: Vec<MeshPart>,
    pub materials: Vec<MaterialInfo>,
    pub images: Vec<ImageData>,
    pub instances: Vec<Instance>,
    pub bounds: Bounds,
    /// De quoi le faire bouger (14q), si le fichier a un squelette ou des mouvements.
    pub skeleton: Option<Arc<Skeleton>>,
    /// Il a un squelette, mais il restera immobile : pourquoi.
    pub stiff: Option<String>,
    /// Son visage (14q-2), si le fichier a des expressions connues.
    pub face: Option<Arc<Face>>,
}

/// Le squelette d'un modèle, et le modèle debout.
#[derive(Debug, Clone, PartialEq)]
pub struct Skeleton {
    pub rig: Rig,
    /// Sa boîte quand il se tient debout, les bras le long du corps. ([`ModelData::bounds`] est celle du
    /// modèle immobile, tel que le fichier le range.)
    pub bounds: Bounds,
    /// Où sont ses os debout.
    pub standing: Arc<[BoneRows]>,
}

/// Une forme : des sommets et les triangles qui les relient.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct MeshPart {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    /// Coordonnées dans l'image (vides si la forme n'en a pas).
    pub uvs: Vec<[f32; 2]>,
    /// Trois indices par triangle.
    pub indices: Vec<u32>,
    /// Indice dans [`ModelData::materials`].
    pub material: Option<usize>,
    /// Les os qui tiennent chaque sommet (vide : la forme est rigide).
    pub grips: Vec<Grip>,
    /// Ses expressions la font bouger (14q-2) : de quoi la recalculer.
    pub morph: Option<Arc<Morph>>,
}

impl MeshPart {
    pub fn triangles(&self) -> usize {
        self.indices.len() / 3
    }
}

/// Comment la transparence est utilisée.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AlphaMode {
    Opaque,
    /// Découpe : invisible sous ce seuil.
    Mask(f32),
    Blend,
}

/// Un matériau (modèle « métal-rugosité » de glTF).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MaterialInfo {
    /// Couleur de base, linéaire, avec opacité.
    pub base_color: [f32; 4],
    /// Indice dans [`ModelData::images`].
    pub base_color_image: Option<usize>,
    /// Son relief : pores, rides, coutures (`normalTexture`). Indice dans [`ModelData::images`].
    pub relief_image: Option<usize>,
    /// La force du relief ; 1 : comme dans l'image.
    pub relief: f32,
    pub metallic: f32,
    pub roughness: f32,
    /// La force de ses reflets (`KHR_materials_specular`), de 0 à 1 : des cheveux brillent moins qu'une table.
    pub shine: f32,
    pub emissive: [f32; 3],
    pub double_sided: bool,
    /// Sa couleur ne dépend pas de la lumière (`KHR_materials_unlit`) : le fond d'une bouche, un écran.
    pub unlit: bool,
    pub alpha: AlphaMode,
    /// De la peau (« skin » ou « peau » dans son nom) : la lumière y passe un peu au travers.
    pub skin: bool,
}

impl Default for MaterialInfo {
    fn default() -> Self {
        Self {
            base_color: [1.0; 4],
            base_color_image: None,
            relief_image: None,
            relief: 1.0,
            metallic: 1.0,
            roughness: 1.0,
            shine: 1.0,
            emissive: [0.0; 3],
            double_sided: false,
            unlit: false,
            alpha: AlphaMode::Opaque,
            skin: false,
        }
    }
}

/// Une forme placée dans le modèle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Instance {
    pub part: usize,
    pub transform: Mat4,
    /// Ce morceau bouge (14p-4) : voir [`Limb`].
    pub limb: Option<Limb>,
    /// Comment il suit le squelette (14q).
    pub bend: Bend,
}

/// La boîte qui contient tout le modèle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub min: Vec3,
    pub max: Vec3,
}

impl Default for Bounds {
    fn default() -> Self {
        Self {
            min: Vec3::ZERO,
            max: Vec3::ZERO,
        }
    }
}

impl Bounds {
    pub fn center(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }

    pub fn size(&self) -> Vec3 {
        self.max - self.min
    }

    /// Rayon de la sphère qui contient la boîte.
    pub fn radius(&self) -> f32 {
        self.size().length() * 0.5
    }
}

impl ModelData {
    /// Mémoire occupée (approximative).
    pub fn bytes(&self) -> u64 {
        let parts: usize = self
            .parts
            .iter()
            .map(|p| {
                p.positions.len() * 24 + p.uvs.len() * 8 + p.indices.len() * 4 + p.grips.len() * 8
            })
            .sum();
        let faces: u64 = (self.parts.iter().filter_map(|p| p.morph.as_ref()))
            .map(|m| m.bytes())
            .chain(self.face.iter().map(|f| f.bytes()))
            .sum();
        let images: u64 = self.images.iter().map(ImageData::bytes).sum();
        let rig = self.skeleton.as_ref().map_or(0, |s| s.rig.bytes());
        parts as u64 + faces + images + rig + (self.instances.len() * 72) as u64
    }

    pub fn vertices(&self) -> usize {
        self.parts.iter().map(|p| p.positions.len()).sum()
    }

    pub fn triangles(&self) -> usize {
        self.parts.iter().map(MeshPart::triangles).sum()
    }

    /// Quelque chose bouge-t-il dans ce modèle (14p-4, 14q) ?
    pub fn lively(&self) -> bool {
        self.skeleton.is_some() || self.instances.iter().any(|i| i.limb.is_some())
    }
}

/// Le travail qui reste à faire.
#[derive(Debug, Clone, Copy)]
enum Work {
    Primitive { mesh: usize, primitive: usize },
    Image(usize),
    Finish,
}

/// Le chargement d'un modèle en cours : une forme ou une image par pas.
pub(crate) struct ModelJob {
    gltf: Gltf,
    buffers: Vec<Vec<u8>>,
    bundle: Bundle,
    limits: Limits,
    work: Vec<Work>,
    done: usize,
    model: ModelData,
    /// Pour chaque maillage glTF, ses formes dans `model.parts`.
    mesh_parts: Vec<Vec<usize>>,
    /// Image glTF → image chargée.
    image_slots: HashMap<usize, usize>,
    /// Les premières images, sans lesquelles le modèle ne serait pas le bon. Les autres sont des reliefs.
    needed: usize,
    vertices: u64,
    triangles: u64,
    /// Ce qui tient les sommets de chaque forme, tant que le squelette est lisible.
    holds: Result<Vec<Option<Vec<skeleton::Hold>>>, AssetError>,
    /// Le visage, tant qu'il est lisible, et ce qu'il peut encore occuper (en sommets déplacés).
    face: Option<face::Known>,
    room: u64,
}

impl ModelJob {
    pub(crate) fn start(
        bytes: &[u8],
        mut bundle: Bundle,
        limits: Limits,
    ) -> Result<Self, AssetError> {
        let mut gltf = parse(bytes)?;
        let mut blob = gltf.blob.take();
        let mut buffers = Vec::new();
        for buffer in gltf.buffers() {
            let mut data = match buffer.source() {
                gltf::buffer::Source::Bin => blob
                    .take()
                    .ok_or_else(|| AssetError::corrupt("données binaires absentes du GLB"))?,
                gltf::buffer::Source::Uri(uri) => bundle.resolve(uri)?,
            };
            if data.len() < buffer.length() {
                return Err(AssetError::corrupt("données plus courtes qu'annoncé"));
            }
            data.truncate(buffer.length());
            buffers.push(data);
        }

        // Les matériaux, et les seules images utiles : celles des couleurs de base et des reliefs.
        let mut materials = Vec::new();
        let mut used_images = Vec::new();
        let mut reliefs = Vec::new();
        for material in gltf.materials() {
            let pbr = material.pbr_metallic_roughness();
            let image = pbr
                .base_color_texture()
                .filter(|info| info.tex_coord() == 0)
                .map(|info| info.texture().source().index());
            if let Some(index) = image
                && !used_images.contains(&index)
            {
                used_images.push(index);
            }
            let bumps = material.normal_texture().filter(|b| b.tex_coord() == 0);
            let relief = bumps.as_ref().map(|b| b.texture().source().index());
            if let Some(index) = relief
                && !reliefs.contains(&index)
            {
                reliefs.push(index);
            }
            let name = material.name().unwrap_or_default().to_lowercase();
            materials.push(MaterialInfo {
                base_color: pbr.base_color_factor(),
                base_color_image: image, // glTF ; renuméroté plus bas
                relief_image: relief,
                relief: bumps.map_or(1.0, |b| b.scale()),
                metallic: pbr.metallic_factor(),
                roughness: pbr.roughness_factor(),
                shine: material.specular().map_or(1.0, |s| s.specular_factor()),
                emissive: material.emissive_factor(),
                double_sided: material.double_sided(),
                unlit: material.unlit(),
                alpha: match material.alpha_mode() {
                    gltf::material::AlphaMode::Opaque => AlphaMode::Opaque,
                    gltf::material::AlphaMode::Mask => {
                        AlphaMode::Mask(material.alpha_cutoff().unwrap_or(0.5))
                    }
                    gltf::material::AlphaMode::Blend => AlphaMode::Blend,
                },
                skin: name.contains("skin") || name.contains("peau"),
            });
        }
        if used_images.len() > limits.max_model_images {
            return Err(AssetError::ModelTooLarge {
                what: "images",
                count: used_images.len() as u64,
                limit: limits.max_model_images as u64,
            });
        }
        // Un relief embellit, il n'est jamais indispensable : au-delà de la limite, on s'en passe.
        let needed = used_images.len();
        reliefs.retain(|index| !used_images.contains(index));
        reliefs.truncate(limits.max_model_images - needed);
        used_images.extend(reliefs);
        let image_slots: HashMap<usize, usize> = used_images
            .iter()
            .enumerate()
            .map(|(slot, &index)| (index, slot))
            .collect();
        for material in &mut materials {
            for image in [&mut material.base_color_image, &mut material.relief_image] {
                *image = image.and_then(|index| image_slots.get(&index).copied());
            }
        }

        let mut work = Vec::new();
        for mesh in gltf.meshes() {
            for primitive in mesh.primitives() {
                work.push(Work::Primitive {
                    mesh: mesh.index(),
                    primitive: primitive.index(),
                });
            }
        }
        work.extend(used_images.iter().map(|&index| Work::Image(index)));
        work.push(Work::Finish);
        // Les fichiers ont été copiés là où ils servent : on ne garde que ceux des images.
        if used_images.is_empty() {
            bundle = Bundle::new();
        }
        let meshes = gltf.meshes().len();
        Ok(Self {
            face: face::find(&gltf),
            room: limits.max_vertices,
            gltf,
            buffers,
            bundle,
            limits,
            work,
            done: 0,
            model: ModelData {
                materials,
                images: Vec::with_capacity(used_images.len()),
                ..ModelData::default()
            },
            mesh_parts: vec![Vec::new(); meshes],
            image_slots,
            needed,
            vertices: 0,
            triangles: 0,
            holds: Ok(Vec::new()),
        })
    }

    pub(crate) fn progress(&self) -> f32 {
        self.done as f32 / self.work.len().max(1) as f32
    }

    /// Une étape du chargement ; rend le modèle quand il est complet.
    pub(crate) fn step(&mut self) -> Result<Option<ModelData>, AssetError> {
        let Some(&work) = self.work.get(self.done) else {
            return Err(AssetError::corrupt("chargement déjà terminé"));
        };
        self.done += 1;
        match work {
            Work::Primitive { mesh, primitive } => {
                self.read_primitive(mesh, primitive)?;
                Ok(None)
            }
            Work::Image(index) => {
                let slot = self.model.images.len();
                match self.read_image(index) {
                    Ok(image) => self.model.images.push(image),
                    Err(error) if slot < self.needed => return Err(error),
                    // Un relief illisible : le modèle se montre sans lui.
                    Err(_) => {
                        self.model.images.push(ImageData::flat());
                        for material in &mut self.model.materials {
                            material.relief_image = material.relief_image.filter(|&i| i != slot);
                        }
                    }
                }
                Ok(None)
            }
            Work::Finish => self.finish().map(Some),
        }
    }

    fn read_primitive(&mut self, mesh: usize, primitive: usize) -> Result<(), AssetError> {
        let gltf_mesh = self
            .gltf
            .meshes()
            .nth(mesh)
            .ok_or_else(|| AssetError::corrupt("maillage introuvable"))?;
        let prim = gltf_mesh
            .primitives()
            .nth(primitive)
            .ok_or_else(|| AssetError::corrupt("forme introuvable"))?;
        if prim.mode() != Mode::Triangles {
            return Err(AssetError::Unsupported(
                "formes faites de points, de lignes ou de bandes de triangles".into(),
            ));
        }
        let buffers = &self.buffers;
        let position = prim
            .get(&Semantic::Positions)
            .ok_or_else(|| AssetError::corrupt("forme sans positions"))?;
        let positions = read_vec3(&position, buffers)?;
        if positions.iter().flatten().any(|v| !v.is_finite()) {
            return Err(AssetError::corrupt("position invalide"));
        }
        let count = positions.len();
        self.vertices += count as u64;
        if self.vertices > self.limits.max_vertices {
            return Err(AssetError::ModelTooLarge {
                what: "sommets",
                count: self.vertices,
                limit: self.limits.max_vertices,
            });
        }

        let indices = match prim.indices() {
            Some(accessor) => read_indices(&accessor, buffers)?,
            None => (0..count as u32).collect(),
        };
        if !indices.len().is_multiple_of(3) {
            return Err(AssetError::corrupt("triangles incomplets"));
        }
        if indices.iter().any(|&i| i as usize >= count) {
            return Err(AssetError::corrupt("indice de sommet hors limites"));
        }
        self.triangles += (indices.len() / 3) as u64;
        if self.triangles > self.limits.max_triangles {
            return Err(AssetError::ModelTooLarge {
                what: "triangles",
                count: self.triangles,
                limit: self.limits.max_triangles,
            });
        }

        let normals = match prim.get(&Semantic::Normals) {
            Some(accessor) => {
                let normals = read_vec3(&accessor, buffers)?;
                if normals.len() != count {
                    return Err(AssetError::corrupt(
                        "autant de normales que de sommets attendues",
                    ));
                }
                normals
                    .into_iter()
                    .map(|n| {
                        let v = Vec3::from(n);
                        if v.is_finite() {
                            v.normalize_or(Vec3::Y).to_array()
                        } else {
                            [0.0, 1.0, 0.0]
                        }
                    })
                    .collect()
            }
            None => compute_normals(&positions, &indices),
        };
        let uvs = match prim.get(&Semantic::TexCoords(0)) {
            Some(accessor) => {
                let uvs = read_vec2(&accessor, buffers)?;
                if uvs.len() != count {
                    return Err(AssetError::corrupt(
                        "autant de coordonnées d'image que de sommets attendues",
                    ));
                }
                uvs.into_iter()
                    .map(|uv| {
                        if uv.iter().all(|c| c.is_finite()) {
                            uv
                        } else {
                            [0.0; 2]
                        }
                    })
                    .collect()
            }
            None => Vec::new(),
        };
        let material = prim
            .material()
            .index()
            .filter(|&index| index < self.model.materials.len());
        let hold = match skeleton::holds(&prim, buffers, count) {
            Ok(hold) => hold,
            Err(e) => {
                if self.holds.is_ok() {
                    self.holds = Err(e);
                }
                None
            }
        };
        let shifts = match &self.face {
            Some((_, uses)) => {
                face::shifts(&prim, &uses[mesh], buffers, &positions, &mut self.room)
            }
            None => Ok(Vec::new()),
        };
        // Une expression illisible : le personnage garde un visage immobile.
        let shifts = shifts.unwrap_or_else(|_| {
            self.face = None;
            Vec::new()
        });
        let part = MeshPart {
            positions,
            normals,
            uvs,
            indices,
            material,
            ..MeshPart::default()
        };
        for (part, hold) in face::split(part, hold, shifts) {
            self.mesh_parts[mesh].push(self.model.parts.len());
            self.model.parts.push(part);
            if let Ok(all) = &mut self.holds {
                all.push(hold);
            }
        }
        Ok(())
    }

    fn read_image(&self, index: usize) -> Result<ImageData, AssetError> {
        let image = self
            .gltf
            .images()
            .nth(index)
            .ok_or_else(|| AssetError::corrupt("image introuvable"))?;
        let bytes = match image.source() {
            gltf::image::Source::View { view, .. } => view_bytes(&view, &self.buffers)?.to_vec(),
            gltf::image::Source::Uri { uri, .. } => self.bundle.resolve(uri)?,
        };
        debug_assert_eq!(self.image_slots.get(&index), Some(&self.model.images.len()));
        crate::image::decode(bytes, &self.limits)
    }

    fn finish(&mut self) -> Result<ModelData, AssetError> {
        if self.model.parts.is_empty() {
            return Err(AssetError::corrupt("le modèle ne contient aucune forme"));
        }
        let mut instances = Vec::new();
        let mut labels = Vec::new();
        let mut places = Vec::new();
        let roots: Vec<usize> = match self
            .gltf
            .default_scene()
            .or_else(|| self.gltf.scenes().next())
        {
            Some(scene) => scene.nodes().map(|n| n.index()).collect(),
            None => {
                // Sans scène : les nœuds qui ne sont l'enfant d'aucun autre.
                let mut child = vec![false; self.gltf.nodes().len()];
                for node in self.gltf.nodes() {
                    for c in node.children() {
                        child[c.index()] = true;
                    }
                }
                (0..child.len()).filter(|&i| !child[i]).collect()
            }
        };
        let nodes: Vec<gltf::Node> = self.gltf.nodes().collect();
        let mut stack: Vec<(usize, Mat4, usize)> = roots
            .into_iter()
            .rev()
            .map(|i| (i, Mat4::IDENTITY, 0))
            .collect();
        let mut visits = 0usize;
        while let Some((index, parent, depth)) = stack.pop() {
            visits += 1;
            if depth > MAX_NODE_DEPTH || visits > MAX_NODE_VISITS {
                return Err(AssetError::corrupt(
                    "arbre d'objets trop profond ou sans fin",
                ));
            }
            let node = &nodes[index];
            let local = Mat4::from_cols_array_2d(&node.transform().matrix());
            if !local.is_finite() {
                return Err(AssetError::corrupt("placement invalide"));
            }
            let world = parent * local;
            if let Some(mesh) = node.mesh() {
                for &part in &self.mesh_parts[mesh.index()] {
                    instances.push(Instance {
                        part,
                        transform: world,
                        limb: None,
                        bend: Bend::Stiff,
                    });
                    places.push(index);
                    labels.push(Label::of(
                        node.name(),
                        node.extras().as_ref().map(|raw| raw.get()),
                    ));
                }
                if instances.len() > MAX_INSTANCES {
                    return Err(AssetError::ModelTooLarge {
                        what: "objets placés",
                        count: instances.len() as u64,
                        limit: MAX_INSTANCES as u64,
                    });
                }
            }
            for child in node.children().collect::<Vec<_>>().into_iter().rev() {
                stack.push((child.index(), world, depth + 1));
            }
        }
        if instances.is_empty() {
            // Des formes sans placement : on les montre telles quelles.
            instances = (0..self.model.parts.len())
                .map(|part| Instance {
                    part,
                    transform: Mat4::IDENTITY,
                    limb: None,
                    bend: Bend::Stiff,
                })
                .collect();
        }
        let mut model = std::mem::take(&mut self.model);
        model.bounds = bounds(&model.parts, &instances);
        limbs::find(&labels, &model.parts, model.bounds, &mut instances);
        let holds = std::mem::replace(&mut self.holds, Ok(Vec::new()));
        let built = holds.and_then(|holds| {
            let found = skeleton::Found {
                gltf: &self.gltf,
                buffers: &self.buffers,
                limits: &self.limits,
                holds,
                nodes: places,
            };
            skeleton::build(found, &mut model.parts, &mut instances)
        });
        match built {
            Ok(None) => {}
            Ok(Some((rig, bounds))) => {
                model.skeleton = Some(Arc::new(Skeleton {
                    standing: skeleton::standing_bones(&rig).into(),
                    rig,
                    bounds,
                }));
            }
            Err(e) => {
                model.stiff = Some(e.to_string());
                model.parts.iter_mut().for_each(|p| p.grips = Vec::new());
                instances.iter_mut().for_each(|i| i.bend = Bend::Stiff);
            }
        }
        model.instances = instances;
        if model.parts.iter().any(|p| p.morph.is_some()) {
            model.face = self.face.take().map(|(face, _)| Arc::new(face));
        }
        if model.face.is_none() {
            model.parts.iter_mut().for_each(|p| p.morph = None);
        }
        Ok(model)
    }
}

/// Les octets d'une vue, vérifiés.
pub(crate) fn view_bytes<'b>(
    view: &gltf::buffer::View,
    buffers: &'b [Vec<u8>],
) -> Result<&'b [u8], AssetError> {
    let buffer = buffers
        .get(view.buffer().index())
        .ok_or_else(|| AssetError::corrupt("données introuvables"))?;
    let end = view
        .offset()
        .checked_add(view.length())
        .ok_or_else(|| AssetError::corrupt("vue démesurée"))?;
    buffer
        .get(view.offset()..end)
        .ok_or_else(|| AssetError::corrupt("vue hors des données"))
}

/// Les éléments d'un accesseur : une tranche, le pas entre deux éléments et leur nombre.
pub(crate) struct Elements<'b> {
    data: &'b [u8],
    stride: usize,
    pub count: usize,
    pub component: DataType,
    normalized: bool,
}

impl<'b> Elements<'b> {
    pub fn item(&self, i: usize) -> &'b [u8] {
        // Les bornes ont été vérifiées dans `elements` : `i < count`.
        &self.data[i * self.stride..]
    }
}

pub(crate) fn elements<'b>(
    accessor: &gltf::Accessor,
    buffers: &'b [Vec<u8>],
    dimensions: Dimensions,
    allowed: &[DataType],
) -> Result<Elements<'b>, AssetError> {
    if accessor.sparse().is_some() {
        return Err(AssetError::Unsupported("accesseurs « clairsemés »".into()));
    }
    if accessor.dimensions() != dimensions || !allowed.contains(&accessor.data_type()) {
        return Err(AssetError::corrupt("type de données inattendu"));
    }
    let view = accessor
        .view()
        .ok_or_else(|| AssetError::Unsupported("accesseur sans données".into()))?;
    let count = accessor.count();
    if count == 0 {
        return Err(AssetError::corrupt("accesseur vide"));
    }
    let size = accessor.data_type().size() * dimensions.multiplicity();
    let stride = view.stride().unwrap_or(size);
    if stride < size {
        return Err(AssetError::corrupt("pas entre éléments trop petit"));
    }
    let view = view_bytes(&view, buffers)?;
    let end = stride
        .checked_mul(count - 1)
        .and_then(|n| n.checked_add(size))
        .and_then(|n| n.checked_add(accessor.offset()))
        .ok_or_else(|| AssetError::corrupt("accesseur démesuré"))?;
    let data = view
        .get(accessor.offset()..end)
        .ok_or_else(|| AssetError::corrupt("accesseur hors des données"))?;
    Ok(Elements {
        data,
        stride,
        count,
        component: accessor.data_type(),
        normalized: accessor.normalized(),
    })
}

pub(crate) fn f32_at(bytes: &[u8], i: usize) -> f32 {
    f32::from_le_bytes([
        bytes[i * 4],
        bytes[i * 4 + 1],
        bytes[i * 4 + 2],
        bytes[i * 4 + 3],
    ])
}

pub(crate) fn u16_at(bytes: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]])
}

fn read_vec3(accessor: &gltf::Accessor, buffers: &[Vec<u8>]) -> Result<Vec<[f32; 3]>, AssetError> {
    let e = elements(accessor, buffers, Dimensions::Vec3, &[DataType::F32])?;
    Ok((0..e.count)
        .map(|i| {
            let item = e.item(i);
            [f32_at(item, 0), f32_at(item, 1), f32_at(item, 2)]
        })
        .collect())
}

fn read_vec2(accessor: &gltf::Accessor, buffers: &[Vec<u8>]) -> Result<Vec<[f32; 2]>, AssetError> {
    let e = elements(
        accessor,
        buffers,
        Dimensions::Vec2,
        &[DataType::F32, DataType::U8, DataType::U16],
    )?;
    if e.component != DataType::F32 && !e.normalized {
        return Err(AssetError::corrupt("coordonnées d'image non normalisées"));
    }
    Ok((0..e.count)
        .map(|i| {
            let item = e.item(i);
            match e.component {
                DataType::U8 => [item[0] as f32 / 255.0, item[1] as f32 / 255.0],
                DataType::U16 => [
                    u16_at(item, 0) as f32 / 65535.0,
                    u16_at(item, 1) as f32 / 65535.0,
                ],
                _ => [f32_at(item, 0), f32_at(item, 1)],
            }
        })
        .collect())
}

/// Des nombres à virgule, ou des entiers qui en représentent (de 0 à 1, ou de -1 à 1) : jusqu'à quatre
/// par élément, les autres à zéro.
pub(crate) fn read_floats(
    accessor: &gltf::Accessor,
    buffers: &[Vec<u8>],
    dimensions: Dimensions,
) -> Result<Vec<[f32; 4]>, AssetError> {
    use DataType::{F32, I8, I16, U8, U16};
    let e = elements(accessor, buffers, dimensions, &[F32, I8, I16, U8, U16])?;
    if e.component != F32 && !e.normalized {
        return Err(AssetError::corrupt("nombres non normalisés"));
    }
    let n = dimensions.multiplicity().min(4);
    Ok((0..e.count)
        .map(|i| {
            let item = e.item(i);
            let mut out = [0.0; 4];
            for (k, v) in out.iter_mut().enumerate().take(n) {
                *v = match e.component {
                    U8 => f32::from(item[k]) / 255.0,
                    I8 => (f32::from(item[k] as i8) / 127.0).max(-1.0),
                    U16 => f32::from(u16_at(item, k)) / 65535.0,
                    I16 => (f32::from(u16_at(item, k) as i16) / 32767.0).max(-1.0),
                    _ => f32_at(item, k),
                };
            }
            out
        })
        .collect())
}

fn read_indices(accessor: &gltf::Accessor, buffers: &[Vec<u8>]) -> Result<Vec<u32>, AssetError> {
    let e = elements(
        accessor,
        buffers,
        Dimensions::Scalar,
        &[DataType::U8, DataType::U16, DataType::U32],
    )?;
    Ok((0..e.count)
        .map(|i| {
            let item = e.item(i);
            match e.component {
                DataType::U8 => item[0] as u32,
                DataType::U16 => u16_at(item, 0) as u32,
                _ => u32::from_le_bytes([item[0], item[1], item[2], item[3]]),
            }
        })
        .collect())
}

/// Des normales lisses, quand le fichier n'en donne pas.
fn compute_normals(positions: &[[f32; 3]], indices: &[u32]) -> Vec<[f32; 3]> {
    let mut sums = vec![Vec3::ZERO; positions.len()];
    for tri in indices.as_chunks::<3>().0 {
        let [a, b, c] = [tri[0], tri[1], tri[2]].map(|i| i as usize);
        let [pa, pb, pc] = [a, b, c].map(|i| Vec3::from(positions[i]));
        // Le produit vectoriel pondère chaque face par sa surface.
        let face = (pb - pa).cross(pc - pa);
        for i in [a, b, c] {
            sums[i] += face;
        }
    }
    sums.into_iter()
        .map(|n| n.normalize_or(Vec3::Y).to_array())
        .collect()
}

/// La boîte d'une forme, dans ses propres mesures.
pub(crate) fn mesh_box(part: &MeshPart) -> (Vec3, Vec3) {
    part.positions
        .iter()
        .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), &v| {
            (lo.min(v.into()), hi.max(v.into()))
        })
}

/// Agrandit `all` pour contenir la boîte `(lo, hi)` placée par `m`.
pub(crate) fn grow(all: &mut (Vec3, Vec3), (lo, hi): (Vec3, Vec3), m: Mat4) {
    for corner in 0..8 {
        let p = Vec3::new(
            if corner & 1 == 0 { lo.x } else { hi.x },
            if corner & 2 == 0 { lo.y } else { hi.y },
            if corner & 4 == 0 { lo.z } else { hi.z },
        );
        let world = m.transform_point3(p);
        *all = (all.0.min(world), all.1.max(world));
    }
}

fn bounds(parts: &[MeshPart], instances: &[Instance]) -> Bounds {
    let local: Vec<(Vec3, Vec3)> = parts.iter().map(mesh_box).collect();
    let mut all = (Vec3::INFINITY, Vec3::NEG_INFINITY);
    for instance in instances {
        grow(&mut all, local[instance.part], instance.transform);
    }
    let (min, max) = all;
    if min.is_finite() && max.is_finite() {
        Bounds { min, max }
    } else {
        Bounds::default()
    }
}

/// Lit le texte du modèle et le vérifie.
///
/// La vérification de la bibliothèque `gltf-json` lit l'accesseur `POSITION` de chaque forme
/// **sans contrôler son numéro** : un fichier piégé la ferait planter. On contrôle donc ces
/// numéros avant de la lancer.
fn parse(bytes: &[u8]) -> Result<Gltf, AssetError> {
    use gltf::json::validation::Validate;

    let gltf = Gltf::from_slice_without_validation(bytes).map_err(gltf_error)?;
    let root = gltf.document.as_json();
    // Un modèle allégé pour un jeu (ADR-181) : ses formes ou ses images demandent un décodeur que le moteur n'a pas.
    if let Some(name) = root.extensions_required.iter().find(|name| {
        [
            "EXT_meshopt_compression",
            "KHR_texture_basisu",
            "KHR_draco_mesh_compression",
        ]
        .contains(&name.as_str())
    }) {
        return Err(AssetError::Unsupported(format!(
            "un modèle allégé pour un jeu ({name}) : importe le fichier d'origine, ou exporte-le sans compression"
        )));
    }
    let accessors = root.accessors.len();
    let bad_reference = root.meshes.iter().flat_map(|m| &m.primitives).any(|p| {
        p.attributes.values().any(|a| a.value() >= accessors)
            || p.indices.is_some_and(|a| a.value() >= accessors)
    });
    if bad_reference {
        return Err(AssetError::corrupt(
            "une forme désigne des données inexistantes",
        ));
    }
    let mut errors = Vec::new();
    root.validate(root, gltf::json::Path::new, &mut |path, error| {
        // Un accesseur sans données ne contient que des zéros : Blender en écrit pour les expressions
        // qui ne bougent pas une forme. [`elements`] le refuse partout ailleurs.
        let path = path();
        let empty =
            path.as_str().starts_with("accessors[") && path.as_str().ends_with("].bufferView");
        if !(empty && matches!(error, gltf::json::validation::Error::Missing)) {
            errors.push((path, error));
        }
    });
    if !errors.is_empty() {
        return Err(gltf_error(gltf::Error::Validation(errors)));
    }
    Ok(gltf)
}

fn gltf_error(error: gltf::Error) -> AssetError {
    let text = match &error {
        gltf::Error::Validation(list) => format!(
            "glTF invalide ({} erreur(s), dont : {})",
            list.len(),
            list.first()
                .map(|(path, e)| format!("{path} {e}"))
                .unwrap_or_default()
        ),
        other => format!("glTF : {other}"),
    };
    AssetError::Corrupt(text.chars().take(200).collect())
}

/// Charge un modèle d'un coup (tests, outils).
pub fn decode_model(bytes: &[u8], bundle: Bundle, limits: Limits) -> Result<ModelData, AssetError> {
    let mut job = ModelJob::start(bytes, bundle, limits)?;
    loop {
        if let Some(model) = job.step()? {
            return Ok(model);
        }
    }
}
