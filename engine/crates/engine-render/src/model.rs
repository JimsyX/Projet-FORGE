//! Envoyer un modèle chargé (phase 14d, `engine-assets`) à la carte graphique : ses formes, ses
//! images, et des matériaux traduits pour notre éclairage.

use engine_assets::{AlphaMode, ImageData, MaterialInfo, ModelData};
use engine_core::frame::{MaterialData, MeshId, ModelPiece, TextureId};
use engine_core::glam::Vec3;

use crate::{Relief, Renderer, UploadError};

/// Un modèle envoyé à la carte graphique.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct UploadedModel {
    /// Un morceau par forme placée.
    pub pieces: Vec<ModelPiece>,
    /// Ce qu'il faudra libérer avec [`Renderer::remove_model`].
    pub meshes: Vec<MeshId>,
    pub textures: Vec<TextureId>,
    /// Le matériau de chaque morceau dans son fichier, et combien il y en a : pour le reconnaître quand il change de
    /// forme ([`Renderer::reshape_model`]).
    pub sources: Vec<Option<usize>>,
    pub materials: usize,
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
        unlit: info.unlit,
        skin: info.skin,
        dull: 1.0 - unit(info.shine, 1.0),
        texture,
        double_sided: info.double_sided,
        matter: None,
        cut: 0.0,
    }
}

/// L'opacité sous laquelle l'image d'une surface n'est pas dessinée ; 0 : une surface pleine. Seulement si
/// l'image a vraiment des points transparents.
fn cut(info: &MaterialInfo, image: &ImageData) -> f32 {
    /// Une image « mélangée » n'a pas de seuil : celui-ci garde les mèches fines.
    const BLENDED: f32 = 0.25;
    let least = match info.alpha {
        AlphaMode::Opaque => return 0.0,
        AlphaMode::Mask(least) if least.is_finite() => least,
        AlphaMode::Mask(_) => 0.5,
        AlphaMode::Blend => BLENDED,
    };
    let own = info.base_color[3];
    let least = if own > 0.0 { least / own } else { least };
    let least = least.clamp(1.0 / 255.0, 1.0);
    let clear = (image.pixels.as_chunks::<4>().0.iter()).any(|p| f32::from(p[3]) < least * 255.0);
    if clear { least } else { 0.0 }
}

/// Ce qui distingue l'aspect de deux surfaces : l'image, le relief et sa force.
type SurfaceKey = (Option<usize>, Option<usize>, Option<u32>);

impl Renderer {
    /// Envoie toutes les formes et images d'un modèle. En cas d'échec, rien ne reste chargé.
    pub fn upload_model(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        model: &ModelData,
    ) -> Result<UploadedModel, UploadError> {
        let mut uploaded = UploadedModel {
            materials: model.materials.len(),
            ..UploadedModel::default()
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
            if let Some(morph) = &part.morph {
                self.upload_shape(id, &part.uvs, morph.clone())?;
            }
        }
        // Deux matériaux qui montrent la même image et le même relief les partagent.
        let mut surfaces: Vec<(SurfaceKey, TextureId)> = Vec::new();
        let cuts: Vec<f32> = (model.materials.iter())
            .map(|m| {
                let image = m.base_color_image.and_then(|i| model.images.get(i));
                image.map_or(0.0, |image| cut(m, image))
            })
            .collect();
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
            let placed = |image: Option<usize>| {
                image.filter(|&i| !part.uvs.is_empty() && i < model.images.len())
            };
            let image = placed(info.base_color_image);
            let relief = placed(info.relief_image);
            let key = (image, relief, relief.map(|_| info.relief.to_bits()));
            let known = surfaces.iter().find(|(k, _)| *k == key).map(|(_, id)| *id);
            let texture = if known.is_some() || (image.is_none() && relief.is_none()) {
                known
            } else {
                let base = image.map(|i| &model.images[i]);
                let relief = relief.map(|i| &model.images[i]).map(|r| Relief {
                    width: r.width,
                    height: r.height,
                    rgba: &r.pixels,
                    strength: info.relief,
                });
                let id = self.upload_surface(
                    device,
                    queue,
                    base.map(|b| (b.width, b.height, b.pixels.as_slice())),
                    relief,
                )?;
                out.textures.push(id);
                surfaces.push((key, id));
                Some(id)
            };
            let cut = (image.and(part.material)).and_then(|m| cuts.get(m).copied());
            out.sources.push(part.material);
            out.pieces.push(ModelPiece {
                mesh,
                material: MaterialData {
                    cut: cut.unwrap_or(0.0),
                    ..material(&info, texture)
                },
                transform: instance.transform,
                limb: instance.limb,
                bend: instance.bend,
                morph: part.morph.is_some(),
            });
        }
        Ok(())
    }

    /// Donne une nouvelle forme à un modèle déjà envoyé (14q-3b, « Mes personnages ») : les mêmes matériaux, avec
    /// d'autres points et d'autres couleurs. Un morceau qui n'apporte pas d'image garde celle de son matériau, qui
    /// n'a pas à être relue : on le voit changer pendant qu'on glisse un curseur. Le nombre de morceaux peut changer
    /// (une peau qui a des expressions en fait deux). En cas d'échec, l'ancien reste intact.
    pub fn reshape_model(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        shown: &mut UploadedModel,
        model: &ModelData,
    ) -> Result<(), UploadError> {
        let mut new = self.upload_model(device, queue, model)?;
        if new.materials != shown.materials {
            self.remove_model(&new);
            return Err(UploadError::Invalid("ce n'est pas le même modèle"));
        }
        for (piece, source) in new.pieces.iter_mut().zip(&new.sources) {
            let before = shown.sources.iter().position(|s| s == source);
            if piece.material.texture.is_none()
                && let Some(before) = before.and_then(|at| shown.pieces.get(at))
            {
                piece.material.texture = before.material.texture;
                piece.material.cut = before.material.cut;
            }
        }
        // Les images encore utiles passent au nouveau ; l'ancien part avec les autres.
        let used = |id: &TextureId| new.pieces.iter().any(|p| p.material.texture == Some(*id));
        let (kept, gone) = shown.textures.drain(..).partition(used);
        shown.textures = gone;
        new.textures.extend::<Vec<_>>(kept);
        self.remove_model(&std::mem::replace(shown, new));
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
        let rough_info = MaterialInfo {
            roughness: 1.0,
            metallic: 0.0,
            ..Default::default()
        };
        let rough = material(&rough_info, None);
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
        let hair = material(
            &MaterialInfo {
                shine: 0.25,
                ..rough_info
            },
            None,
        );
        assert_eq!((rough.dull, hair.dull), (0.0, 0.75));
        let odd = material(
            &MaterialInfo {
                base_color: [2.0, -1.0, f32::NAN, 1.0],
                emissive: [f32::INFINITY, 0.0, 0.0],
                roughness: f32::NAN,
                shine: f32::NAN,
                ..Default::default()
            },
            Some(TextureId(3)),
        );
        assert_eq!(odd.color, Vec3::new(1.0, 0.0, 1.0));
        assert_eq!((odd.emissive, odd.dull), (0.0, 0.0));
        assert!(odd.specular.is_finite() && odd.shininess.is_finite());
        assert_eq!(odd.texture, Some(TextureId(3)));
    }
}
