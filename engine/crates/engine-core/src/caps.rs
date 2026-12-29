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

    /// Reconnaît une carte graphique intégrée au processeur, sans mémoire à elle : celle de la plupart des
    /// portables. Un nom vague ne dit rien : la carte est alors supposée à part, et la finesse s'adapte.
    pub fn looks_integrated(name: &str) -> bool {
        let n = name.to_ascii_lowercase();
        // Les cartes Arc d'Intel sont des cartes à part (« hpg » : leur famille, vue par WebGPU).
        let intel = n.contains("intel") && !["arc", "hpg"].iter().any(|s| n.contains(s));
        intel
            || [
                "radeon(tm) graphics",
                "radeon graphics",
                "m graphics",
                "radeon(tm) vega",
            ]
            .iter()
            .any(|s| n.contains(s))
    }

    /// Les réglages de dessin de cet appareil : sa qualité, ajustée à ce qui dessine vraiment.
    pub fn settings(&self) -> QualitySettings {
        let own = Quality::choose(self).settings();
        if self.software {
            // Le processeur dessine tout : moins de points pendant un mouvement. L'image fixe, dessinée une
            // seule fois, est deux fois plus fine : ses bords sont lisses.
            QualitySettings {
                max_pixel_ratio: 1.0,
                still: 2.0,
                msaa: 1,
                shadow_size: 512,
                sketch: true,
                soft_shadows: false,
            }
        } else if Device::looks_integrated(&self.adapter) {
            QualitySettings {
                max_pixel_ratio: own.max_pixel_ratio.min(1.5),
                shadow_size: own.shadow_size.min(1024),
                ..own
            }
        } else {
            own
        }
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
    /// Combien de fois plus fine est l'image quand plus rien ne bouge (1 : pareille).
    pub still: f32,
    /// Anticrénelage (1 = aucun).
    pub msaa: u32,
    /// Finesse des ombres des styles graphiques : côté de leur image, en points.
    pub shadow_size: u32,
    /// Les creux ombrés du style réaliste attendent-ils que l'image soit fixe ?
    pub sketch: bool,
    /// Le bord des ombres peut-il être adouci quand la scène le demande ?
    pub soft_shadows: bool,
}

/// Une image fixe plus fine que l'écran ne dépasse pas ce nombre de points : au-delà, le processeur mettrait
/// trop longtemps à la dessiner, et le geste suivant attendrait.
pub const STILL_POINTS: f32 = 1_600_000.0;

impl QualitySettings {
    /// La finesse d'une image fixe dans une zone de cette taille : au moins celle de l'écran.
    pub fn still_in(&self, css_width: f32, css_height: f32) -> f32 {
        let own = css_width * css_height * self.max_pixel_ratio * self.max_pixel_ratio;
        self.still
            .min((STILL_POINTS / own.max(1.0)).sqrt())
            .max(1.0)
    }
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
                still: 1.0,
                msaa: 4,
                shadow_size: 2048,
                sketch: false,
                soft_shadows: true,
            },
            Quality::Light => QualitySettings {
                max_pixel_ratio: 1.5,
                still: 1.0,
                msaa: 4,
                shadow_size: 1024,
                sketch: false,
                soft_shadows: true,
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
/// `sharpness` : la part de cette taille à garder ([`crate::sharpness`]), 1 pour toute la finesse ; plus
/// d'1 pour une image fixe dessinée plus finement que l'écran ([`QualitySettings::still`]).
pub fn drawing_size(
    css_width: f32,
    css_height: f32,
    pixel_ratio: f32,
    max_pixel_ratio: f32,
    max_texture: u32,
    sharpness: f32,
) -> (u32, u32) {
    let ratio = if pixel_ratio.is_finite() && pixel_ratio > 0.0 {
        pixel_ratio
    } else {
        1.0
    };
    let ratio = ratio.min(max_pixel_ratio);
    let side = css_width.min(css_height) * ratio;
    let least = if side > MIN_SIDE {
        MIN_SIDE / side
    } else {
        1.0
    };
    let ratio = ratio * sharpness.max(least);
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
        assert!(Quality::Light.settings().shadow_size < Quality::Standard.settings().shadow_size);
    }

    #[test]
    fn each_device_gets_what_it_can_draw() {
        // Une carte à part : tout. Un téléphone : bords lissés aussi, avec moins de points.
        let strong = device(GraphicsApi::WebGpu, false, "nvidia lovelace").settings();
        assert_eq!(strong, Quality::Standard.settings());
        let phone = device(GraphicsApi::WebGl2, true, "Adreno (TM) 830").settings();
        assert_eq!(
            (phone.msaa, phone.shadow_size, phone.soft_shadows),
            (4, 1024, true)
        );
        // Une carte intégrée garde les bords lissés et les ombres douces, avec moins de points.
        let shared = device(GraphicsApi::WebGpu, false, "intel gen-12lp").settings();
        assert_eq!(
            (shared.msaa, shared.shadow_size, shared.max_pixel_ratio),
            (4, 1024, 1.5)
        );
        // Aucune carte : le plus léger pendant un mouvement, le plus fin une fois l'image fixe.
        let none = device(GraphicsApi::WebGl2, false, "llvmpipe (LLVM 19.1.1)").settings();
        assert_eq!(
            (none.msaa, none.shadow_size, none.soft_shadows),
            (1, 512, false)
        );
        assert_eq!((none.max_pixel_ratio, none.still), (1.0, 2.0));
    }

    #[test]
    fn a_still_image_is_finer_but_never_too_heavy() {
        let none = device(GraphicsApi::WebGl2, false, "llvmpipe").settings();
        assert_eq!(none.still_in(598.0, 628.0), 2.0);
        // Un jeu en grand : un peu plus fin, sans dépasser la limite ; un très grand écran : le sien.
        let wide = none.still_in(1360.0, 900.0);
        assert!((1.1..1.2).contains(&wide), "{wide}");
        assert_eq!(none.still_in(2560.0, 1440.0), 1.0);
        // Une carte graphique lisse déjà les bords : la même taille tout le temps.
        let card = device(GraphicsApi::WebGpu, false, "nvidia").settings();
        assert_eq!(card.still_in(300.0, 200.0), 1.0);
    }

    #[test]
    fn cards_inside_the_processor_are_recognised() {
        for name in [
            "ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)",
            "Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2)",
            "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)",
            "AMD Radeon 780M Graphics",
        ] {
            assert!(Device::looks_integrated(name), "{name}");
        }
        for name in [
            "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
            "ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11)",
            "intel xe-2hpg",
            "AMD Radeon RX 6600",
            "Adreno (TM) 740",
            "",
        ] {
            assert!(!Device::looks_integrated(name), "{name}");
        }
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
        let size = |w, h, sharpness| drawing_size(w, h, 1.0, 2.0, 8192, sharpness);
        assert_eq!(size(1600.0, 900.0, 0.5), (800, 450));
        // Pas sous 240 points de petit côté.
        assert_eq!(size(640.0, 360.0, 0.5), (427, 240));
        assert_eq!(size(320.0, 180.0, 0.5), (320, 180));
        // Une image fixe peut être plus fine que l'écran.
        assert_eq!(size(640.0, 360.0, 2.0), (1280, 720));
        assert_eq!(size(100.0, 80.0, 2.0), (200, 160));
    }

    #[test]
    fn drawing_size_respects_quality_and_gpu_limits() {
        // Un téléphone à densité 3 est limité à 1,5 en qualité légère.
        assert_eq!(drawing_size(400.0, 300.0, 3.0, 1.5, 8192, 1.0), (600, 450));
        assert_eq!(drawing_size(400.0, 300.0, 3.0, 2.0, 8192, 1.0), (800, 600));
        // Jamais au-delà de la taille de texture maximale, jamais zéro.
        assert_eq!(drawing_size(10_000.0, 0.0, 1.0, 2.0, 2048, 1.0), (2048, 1));
        assert_eq!(
            drawing_size(f32::NAN, -5.0, f32::NAN, 1.5, 2048, 1.0),
            (1, 1)
        );
    }
}
