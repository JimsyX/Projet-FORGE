//! Envoyer un modèle chargé (phase 14d, `engine-assets`) à la carte graphique : ses formes, ses
//! images, et des matériaux traduits pour notre éclairage.

use engine_assets::{MaterialInfo, ModelData};
use engine_core::frame::{MaterialData, MeshId, ModelPiece, TextureId};
use engine_core::glam::Vec3;

use crate::{Renderer, UploadError};

/// Un modèle envoyé à la carte graphique.
#[derive(Debug, Clone, PartialEq)]
pub struct UploadedModel {
    /// Un morceau par forme placée.
    pub pieces: Vec<ModelPiece>,
    /// Ce qu'il faudra libérer avec [`Renderer::remove_model`].
    pub meshes: Vec<MeshId>,
    pub textures: Vec<TextureId>,
}

/// Le matériau « métal-rugosité » de glTF traduit pour notre éclairage (Blinn-Phong) : une
/// surface lisse a des reflets nets et forts, une surface rugueuse des reflets larges et faibles.
pub fn material(info: &MaterialInfo, texture: Option<TextureId>) -> MaterialData {
    // Les valeurs du fichier ne sont pas sûres : hors de 0 à 1 ou invalides, on les ramène.
    let unit = |v: f32, otherwise: f32| {
        if v.is_finite() {
            v.clamp(0.0, 1.0)
        } else {
            otherwise
        }
    };
    let smooth = 1.0 - unit(info.roughness, 1.0);
    let metal = unit(info.metallic, 0.0);
    let emissive = info.emissive.map(|c| unit(c, 0.0));
    let [r, g, b, _] = info.base_color.map(|c| unit(c, 1.0));
    MaterialData {
        color: Vec3::new(r, g, b),
        specular: 0.08 + 0.6 * smooth * smooth + 0.3 * metal * smooth,
        shininess: 8.0 + 120.0 * smooth * smooth,
        emissive: emissive.into_iter().fold(0.0, f32::max),
        unlit: false,
        texture,
        double_sided: info.double_sided,
        matter: None,
    }
}

impl Renderer {
    /// Envoie toutes les formes et images d'un modèle. En cas d'échec, rien ne reste chargé.
    pub fn upload_model(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        model: &ModelData,
    ) -> Result<UploadedModel, UploadError> {
        let mut uploaded = UploadedModel {
            pieces: Vec::new(),
            meshes: Vec::new(),
            textures: Vec::new(),
        };
        let result = self.fill(device, queue, model, &mut uploaded);
        match result {
            Ok(()) => Ok(uploaded),
            Err(error) => {
                self.remove_model(&uploaded);
                Err(error)
            }
        }
    }

    fn fill(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        model: &ModelData,
        out: &mut UploadedModel,
    ) -> Result<(), UploadError> {
        for image in &model.images {
            let id =
                self.upload_texture(device, queue, image.width, image.height, &image.pixels)?;
            out.textures.push(id);
        }
        for part in &model.parts {
            let id = self.upload_mesh(
                device,
                queue,
                &part.positions,
                &part.normals,
                &part.uvs,
                &part.indices,
            )?;
            out.meshes.push(id);
            if !part.grips.is_empty() {
                self.upload_skin(device, queue, id, &part.positions, &part.grips)?;
            }
        }
        for instance in &model.instances {
            let (Some(&mesh), Some(part)) = (
                out.meshes.get(instance.part),
                model.parts.get(instance.part),
            ) else {
                continue;
            };
            let info = part
                .material
                .and_then(|m| model.materials.get(m))
                .copied()
                .unwrap_or_default();
            // Sans coordonnées d'image, une image ne peut pas être posée.
            let texture = info
                .base_color_image
                .filter(|_| !part.uvs.is_empty())
                .and_then(|i| out.textures.get(i).copied());
            out.pieces.push(ModelPiece {
                mesh,
                material: material(&info, texture),
                transform: instance.transform,
                limb: instance.limb,
                bend: instance.bend,
            });
        }
        Ok(())
    }

    /// Libère les formes et images d'un modèle.
    pub fn remove_model(&mut self, model: &UploadedModel) {
        for &id in &model.meshes {
            self.remove_mesh(id);
        }
        for &id in &model.textures {
            self.remove_texture(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smooth_surfaces_shine_more_than_rough_ones() {
        let rough = material(
            &MaterialInfo {
                roughness: 1.0,
                metallic: 0.0,
                ..Default::default()
            },
            None,
        );
        let smooth = material(
            &MaterialInfo {
                roughness: 0.1,
                metallic: 0.0,
                ..Default::default()
            },
            None,
        );
        assert!(smooth.specular > rough.specular + 0.3);
        assert!(smooth.shininess > rough.shininess * 4.0);
        let odd = material(
            &MaterialInfo {
                base_color: [2.0, -1.0, f32::NAN, 1.0],
                emissive: [f32::INFINITY, 0.0, 0.0],
                roughness: f32::NAN,
                ..Default::default()
            },
            Some(TextureId(3)),
        );
        assert_eq!(odd.color, Vec3::new(1.0, 0.0, 1.0));
        assert_eq!(odd.emissive, 0.0);
        assert!(odd.specular.is_finite() && odd.shininess.is_finite());
        assert_eq!(odd.texture, Some(TextureId(3)));
    }
}
