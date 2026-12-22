//! Capacités de l'appareil et niveau de qualité.
//!
//! Le moteur dessine avec WebGPU quand l'appareil le permet, et avec WebGL2 sinon (Linux,
//! anciens téléphones). Le niveau de qualité suit les profils de rendu de Forge
//! (`rt-quality` et `rt-low`, voir `packages/forge-domain/src/modules/render.ts`).

/// L'interface graphique réellement utilisée pour dessiner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GraphicsApi {
    WebGpu,
    WebGl2,
    Vulkan,
    Metal,
    Dx12,
    OpenGl,
    Other,
}

impl GraphicsApi {
    /// Identifiant stable, partagé avec l'interface de Forge.
    pub fn id(self) -> &'static str {
        match self {
            GraphicsApi::WebGpu => "webgpu",
            GraphicsApi::WebGl2 => "webgl2",
            GraphicsApi::Vulkan => "vulkan",
            GraphicsApi::Metal => "metal",
            GraphicsApi::Dx12 => "dx12",
            GraphicsApi::OpenGl => "opengl",
            GraphicsApi::Other => "autre",
        }
    }

    /// Les fonctions avancées (calculs sur GPU, path tracing) demandent WebGPU ou une API native.
    pub fn has_compute(self) -> bool {
        !matches!(
            self,
            GraphicsApi::WebGl2 | GraphicsApi::OpenGl | GraphicsApi::Other
        )
    }
}

/// Ce que le moteur sait de l'appareil au démarrage.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Device {
    pub api: GraphicsApi,
    /// Nom de la carte graphique tel que le navigateur le donne (souvent vague, par discrétion).
    pub adapter: String,
    /// Téléphone ou tablette (signalé par l'interface de Forge).
    pub mobile: bool,
    /// Rendu logiciel (SwiftShader, llvmpipe…) : aucune vraie carte graphique.
    pub software: bool,
}

impl Device {
    /// Reconnaît un rendu logiciel d'après le nom de l'adaptateur.
    pub fn looks_software(name: &str) -> bool {
        let n = name.to_ascii_lowercase();
        [
            "swiftshader",
            "llvmpipe",
            "lavapipe",
            "softpipe",
            "warp",
            "microsoft basic render",
        ]
        .iter()
        .any(|s| n.contains(s))
    }
}

/// Niveau de qualité du rendu temps réel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quality {
    /// Ordinateur avec WebGPU ou API native : profil `rt-quality`.
    Standard,
    /// Téléphone, WebGL2 ou rendu logiciel : profil `rt-low`.
    Light,
}

/// Réglages concrets d'un niveau de qualité.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct QualitySettings {
    /// Densité de pixels maximale (un écran de téléphone peut dépasser 3 : trop coûteux).
    pub max_pixel_ratio: f32,
    /// Anticrénelage (1 = aucun).
    pub msaa: u32,
    /// Finesse des ombres des styles graphiques : côté de leur image, en points.
    pub shadow_size: u32,
}

impl Quality {
    /// Identifiant du profil de rendu de Forge correspondant.
    pub fn profile_id(self) -> &'static str {
        match self {
            Quality::Standard => "rt-quality",
            Quality::Light => "rt-low",
        }
    }

    pub fn settings(self) -> QualitySettings {
        match self {
            Quality::Standard => QualitySettings {
                max_pixel_ratio: 2.0,
                msaa: 4,
                shadow_size: 2048,
            },
            Quality::Light => QualitySettings {
                max_pixel_ratio: 1.5,
                msaa: 1,
                shadow_size: 1024,
            },
        }
    }

    /// Choix automatique : la qualité légère dès qu'un signe montre un appareil modeste.
    pub fn choose(device: &Device) -> Quality {
        if device.mobile || device.software || !device.api.has_compute() {
            Quality::Light
        } else {
            Quality::Standard
        }
    }
}

/// La finesse qui s'adapte ne descend pas sous cette taille (petit côté, en points) : une petite
/// vignette resterait illisible, et elle ne coûte presque rien.
pub const MIN_SIDE: f32 = 240.0;

/// Taille de la zone de dessin en pixels réels, bornée par la qualité et par la carte graphique.
/// `sharpness` : la part de cette taille à garder ([`crate::sharpness`]), 1 pour toute la finesse.
pub fn drawing_size(
    css_width: f32,
    css_height: f32,
    pixel_ratio: f32,
    quality: Quality,
    max_texture: u32,
    sharpness: f32,
) -> (u32, u32) {
    let ratio = if pixel_ratio.is_finite() && pixel_ratio > 0.0 {
        pixel_ratio
    } else {
        1.0
    };
    let ratio = ratio.min(quality.settings().max_pixel_ratio);
    let side = css_width.min(css_height) * ratio;
    let ratio = if side > MIN_SIDE {
        ratio * sharpness.max(MIN_SIDE / side).min(1.0)
    } else {
        ratio
    };
    let clamp = |css: f32| -> u32 {
        let px = if css.is_finite() && css > 0.0 {
            (css * ratio).round()
        } else {
            1.0
        };
        (px as u32).clamp(1, max_texture.max(1))
    };
    (clamp(css_width), clamp(css_height))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(api: GraphicsApi, mobile: bool, adapter: &str) -> Device {
        Device {
            api,
            adapter: adapter.into(),
            mobile,
            software: Device::looks_software(adapter),
        }
    }

    #[test]
    fn webgpu_on_a_computer_gets_standard_quality() {
        assert_eq!(
            Quality::choose(&device(GraphicsApi::WebGpu, false, "nvidia")),
            Quality::Standard
        );
        assert_eq!(Quality::Standard.profile_id(), "rt-quality");
    }

    #[test]
    fn phones_webgl2_and_software_get_light_quality() {
        assert_eq!(
            Quality::choose(&device(GraphicsApi::WebGpu, true, "adreno")),
            Quality::Light
        );
        assert_eq!(
            Quality::choose(&device(GraphicsApi::WebGl2, false, "intel")),
            Quality::Light
        );
        assert_eq!(
            Quality::choose(&device(GraphicsApi::WebGpu, false, "Google SwiftShader")),
            Quality::Light
        );
        assert_eq!(Quality::Light.profile_id(), "rt-low");
        assert_eq!(Quality::Light.settings().msaa, 1);
        assert!(Quality::Light.settings().shadow_size < Quality::Standard.settings().shadow_size);
    }

    #[test]
    fn compute_needs_webgpu_or_native() {
        assert!(GraphicsApi::WebGpu.has_compute());
        assert!(GraphicsApi::Vulkan.has_compute());
        assert!(!GraphicsApi::WebGl2.has_compute());
        assert_eq!(GraphicsApi::WebGl2.id(), "webgl2");
    }

    #[test]
    fn software_renderers_are_recognised() {
        assert!(Device::looks_software("llvmpipe (LLVM 19.1.1, 256 bits)"));
        assert!(Device::looks_software("Google SwiftShader"));
        assert!(!Device::looks_software("Adreno (TM) 740"));
    }

    #[test]
    fn a_lighter_image_keeps_its_proportions_and_stays_readable() {
        let size = |w, h, sharpness| drawing_size(w, h, 1.0, Quality::Standard, 8192, sharpness);
        assert_eq!(size(1600.0, 900.0, 0.5), (800, 450));
        // Pas sous 240 points de petit côté, et jamais agrandie.
        assert_eq!(size(640.0, 360.0, 0.5), (427, 240));
        assert_eq!(size(320.0, 180.0, 0.5), (320, 180));
        assert_eq!(size(640.0, 360.0, 3.0), (640, 360));
    }

    #[test]
    fn drawing_size_respects_quality_and_gpu_limits() {
        // Un téléphone à densité 3 est limité à 1,5 en qualité légère.
        assert_eq!(
            drawing_size(400.0, 300.0, 3.0, Quality::Light, 8192, 1.0),
            (600, 450)
        );
        assert_eq!(
            drawing_size(400.0, 300.0, 3.0, Quality::Standard, 8192, 1.0),
            (800, 600)
        );
        // Jamais au-delà de la taille de texture maximale, jamais zéro.
        assert_eq!(
            drawing_size(10_000.0, 0.0, 1.0, Quality::Standard, 2048, 1.0),
            (2048, 1)
        );
        assert_eq!(
            drawing_size(f32::NAN, -5.0, f32::NAN, Quality::Light, 2048, 1.0),
            (1, 1)
        );
    }
}
