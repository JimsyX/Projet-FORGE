//! La finesse qui s'adapte (phase 14m) : quand l'appareil peine, l'image est dessinée avec un peu
//! moins de points, puis agrandie ; quand il a de la marge, elle retrouve sa finesse.
//!
//! Tout se décide d'après la durée des images **dessinées** : une image fixe ne se redessine pas et
//! ne dit rien de l'appareil. Rien ici ne touche au jeu, qui avance au pas fixe : la partie est la
//! même, seule la finesse change.

/// Les finesses possibles : part de la taille normale, en largeur et en hauteur. À 0,5, l'image a
/// quatre fois moins de points.
pub const LEVELS: [f32; 5] = [1.0, 0.85, 0.7, 0.6, 0.5];

/// Au-delà (moins de 45 images par seconde), l'appareil peine.
const SLOW_MS: f64 = 1000.0 / 45.0;
/// En deçà (57 images par seconde), il est à l'aise.
const EASY_MS: f64 = 1000.0 / 57.0;
/// La durée visée quand il faut baisser : 60 images par seconde.
const TARGET_MS: f64 = 1000.0 / 60.0;
/// Images ignorées après un changement : le temps que tout se remette en place.
const SETTLE: u32 = 8;
/// Une mesure compte autant d'images…
const SAMPLES: usize = 45;
/// … ou au moins celles-ci, si elles ont déjà pris [`ENOUGH_MS`] (appareil très lent).
const FEW_SAMPLES: usize = 8;
const ENOUGH_MS: f64 = 1500.0;
/// Baisser doit faire gagner au moins cette part de ce que valent les points retirés. Enlever les
/// trois quarts des points (finesse 0,5) doit donc faire gagner au moins un quart du temps : une
/// image floue pour deux images de plus par seconde serait une mauvaise affaire.
const WORTH_IT: f64 = 1.0 / 3.0;
/// À l'aise pendant ce temps avant d'essayer plus fin ; doublé après chaque essai manqué.
const PATIENCE_MS: f64 = 10_000.0;
const MAX_PATIENCE_MS: f64 = 160_000.0;

/// Pourquoi la dernière finesse a été choisie.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Trial {
    None,
    /// On vient de baisser depuis ce niveau, où une image prenait ce temps.
    Down {
        from: usize,
        ms: f64,
    },
    /// On vient d'essayer un niveau plus fin.
    Up,
}

/// Choisit la finesse d'après la durée des images dessinées.
#[derive(Debug, Clone)]
pub struct Sharpness {
    level: usize,
    settle: u32,
    samples: Vec<f64>,
    trial: Trial,
    easy_ms: f64,
    patience_ms: f64,
    /// Baisser davantage ne sert à rien sur cette scène : on n'essaie plus.
    settled: bool,
}

impl Default for Sharpness {
    fn default() -> Self {
        Self::new()
    }
}

impl Sharpness {
    pub fn new() -> Self {
        Self {
            level: 0,
            settle: SETTLE,
            samples: Vec::with_capacity(SAMPLES),
            trial: Trial::None,
            easy_ms: 0.0,
            patience_ms: PATIENCE_MS,
            settled: false,
        }
    }

    /// La part de la taille normale, de 0,5 à 1.
    pub fn scale(&self) -> f32 {
        LEVELS[self.level]
    }

    /// La scène a changé (autre scène, style, taille d'écran) : ce qui a été appris ne vaut plus.
    /// La finesse du moment est gardée, pour ne pas faire sauter l'image.
    pub fn forget(&mut self) {
        *self = Self {
            level: self.level,
            ..Self::new()
        };
    }

    /// Une image a été dessinée, `ms` millisecondes après la précédente (dessinée elle aussi).
    /// Renvoie vrai si la finesse vient de changer.
    pub fn drawn(&mut self, ms: f64) -> bool {
        if !ms.is_finite() || ms <= 0.0 {
            return false;
        }
        if self.settle > 0 {
            self.settle -= 1;
            return false;
        }
        self.samples.push(ms);
        let enough = self.samples.len() >= SAMPLES
            || (self.samples.len() >= FEW_SAMPLES && self.samples.iter().sum::<f64>() >= ENOUGH_MS);
        if !enough {
            return false;
        }
        let spent: f64 = self.samples.iter().sum();
        // La durée du milieu : un à-coup isolé (chargement, ramasse-miettes) ne compte pas.
        self.samples.sort_by(f64::total_cmp);
        let typical = self.samples[self.samples.len() / 2];
        self.samples.clear();
        self.decide(typical, spent)
    }

    fn decide(&mut self, typical: f64, spent: f64) -> bool {
        match std::mem::replace(&mut self.trial, Trial::None) {
            Trial::Down { from, ms } => {
                let points = f64::from(self.scale() / LEVELS[from]).powi(2);
                if typical > ms * (1.0 - (1.0 - points) * WORTH_IT) {
                    // Moins de points, presque la même durée : la lenteur vient d'ailleurs. On rend
                    // la finesse.
                    self.settled = true;
                    return self.go(from);
                }
            }
            Trial::Up if typical > SLOW_MS => {
                // Trop tôt : retour au niveau d'avant, qui allait bien.
                self.patience_ms = (self.patience_ms * 2.0).min(MAX_PATIENCE_MS);
                return self.go(self.level + 1);
            }
            _ => {}
        }
        if typical > SLOW_MS {
            self.easy_ms = 0.0;
            if self.settled || self.level + 1 == LEVELS.len() {
                return false;
            }
            // Le temps suit à peu près le nombre de points, donc le carré de la finesse.
            let wanted = f64::from(self.scale()) * (TARGET_MS / typical).sqrt();
            let mut next = self.level + 1;
            while next + 1 < LEVELS.len() && f64::from(LEVELS[next]) > wanted {
                next += 1;
            }
            self.trial = Trial::Down {
                from: self.level,
                ms: typical,
            };
            return self.go(next);
        }
        if typical > EASY_MS || self.level == 0 {
            self.easy_ms = 0.0;
            return false;
        }
        self.easy_ms += spent;
        if self.easy_ms < self.patience_ms {
            return false;
        }
        self.trial = Trial::Up;
        self.go(self.level - 1)
    }

    fn go(&mut self, level: usize) -> bool {
        self.level = level;
        self.settle = SETTLE;
        self.easy_ms = 0.0;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un appareil imaginaire : une part fixe, une part qui suit le nombre de points, et un écran
    /// qui n'affiche qu'à intervalles réguliers.
    struct Machine {
        fixed_ms: f64,
        points_ms: f64,
        screen_ms: f64,
    }

    impl Machine {
        fn frame_ms(&self, scale: f32) -> f64 {
            let work = self.fixed_ms + self.points_ms * f64::from(scale * scale);
            (work / self.screen_ms).ceil().max(1.0) * self.screen_ms
        }

        /// Joue `seconds` secondes ; renvoie le nombre de changements de finesse.
        fn run(&self, sharpness: &mut Sharpness, seconds: f64) -> u32 {
            let (mut elapsed, mut changes) = (0.0, 0);
            while elapsed < seconds * 1000.0 {
                let ms = self.frame_ms(sharpness.scale());
                elapsed += ms;
                changes += u32::from(sharpness.drawn(ms));
            }
            changes
        }
    }

    const SCREEN_60: f64 = 1000.0 / 60.0;

    #[test]
    fn a_comfortable_device_keeps_the_full_image() {
        for screen_ms in [SCREEN_60, SCREEN_60 / 2.0] {
            let machine = Machine {
                fixed_ms: 2.0,
                points_ms: 6.0,
                screen_ms,
            };
            let mut s = Sharpness::new();
            assert_eq!(machine.run(&mut s, 120.0), 0);
            assert_eq!(s.scale(), 1.0);
        }
    }

    #[test]
    fn a_struggling_phone_gets_back_to_sixty_images_per_second() {
        // 30 images par seconde en pleine finesse, à cause du nombre de points.
        let machine = Machine {
            fixed_ms: 2.0,
            points_ms: 26.0,
            screen_ms: SCREEN_60,
        };
        let mut s = Sharpness::new();
        machine.run(&mut s, 5.0);
        assert!(s.scale() < 1.0);
        assert!(machine.frame_ms(s.scale()) < 17.0, "{}", s.scale());
    }

    #[test]
    fn it_does_not_flicker_between_two_levels() {
        let machine = Machine {
            fixed_ms: 2.0,
            points_ms: 26.0,
            screen_ms: SCREEN_60,
        };
        let mut s = Sharpness::new();
        // Dix minutes : quelques essais, de plus en plus espacés, et le plus souvent fluide.
        let changes = machine.run(&mut s, 600.0);
        assert!(changes <= 14, "{changes} changements");
    }

    #[test]
    fn when_points_are_not_the_cause_the_image_keeps_its_detail() {
        // Trop d'objets, ou un écran bloqué à 30 images par seconde (économie de batterie).
        for machine in [
            Machine {
                fixed_ms: 40.0,
                points_ms: 0.5,
                screen_ms: SCREEN_60,
            },
            Machine {
                fixed_ms: 1.0,
                points_ms: 1.0,
                screen_ms: SCREEN_60 * 2.0,
            },
        ] {
            let mut s = Sharpness::new();
            assert_eq!(machine.run(&mut s, 60.0), 2, "un essai, puis le retour");
            assert_eq!(s.scale(), 1.0);
        }
    }

    #[test]
    fn a_small_gain_is_not_worth_a_blurry_image() {
        // 25 images par seconde ; à 0,6 de finesse, 30 seulement : l'image reste nette.
        let mostly_fixed = Machine {
            fixed_ms: 30.0,
            points_ms: 10.0,
            screen_ms: 0.1,
        };
        let mut s = Sharpness::new();
        assert_eq!(
            mostly_fixed.run(&mut s, 60.0),
            2,
            "un essai, puis le retour"
        );
        assert_eq!(s.scale(), 1.0);
        // La moitié du temps vient des points : 25 images par seconde deviennent 37.
        let shared = Machine {
            fixed_ms: 20.0,
            points_ms: 20.0,
            ..mostly_fixed
        };
        let mut s = Sharpness::new();
        shared.run(&mut s, 60.0);
        assert!(s.scale() < 0.7);
    }

    #[test]
    fn detail_comes_back_even_after_giving_up_on_a_lighter_image() {
        // Réduite d'abord avec profit, puis la scène change de nature : réduire encore ne sert plus
        // à rien. Quand tout redevient léger, la finesse revient quand même.
        let mut s = Sharpness::new();
        let machine = |fixed_ms, points_ms| Machine {
            fixed_ms,
            points_ms,
            screen_ms: 0.1,
        };
        machine(2.0, 26.0).run(&mut s, 5.0);
        let first = s.scale();
        assert!(first < 1.0 && first > 0.5);
        machine(40.0, 0.5).run(&mut s, 20.0);
        assert_eq!(s.scale(), first);
        machine(2.0, 3.0).run(&mut s, 60.0);
        assert_eq!(s.scale(), 1.0);
    }

    #[test]
    fn a_very_slow_device_goes_straight_to_the_lightest_image() {
        let machine = Machine {
            fixed_ms: 5.0,
            points_ms: 400.0,
            screen_ms: SCREEN_60,
        };
        let mut s = Sharpness::new();
        // Un seul changement, et sans attendre 45 images de 0,4 seconde.
        assert_eq!(machine.run(&mut s, 8.0), 1);
        assert_eq!(s.scale(), 0.5);
        machine.run(&mut s, 60.0);
        assert_eq!(s.scale(), 0.5);
    }

    #[test]
    fn detail_comes_back_when_the_scene_gets_lighter() {
        let heavy = Machine {
            fixed_ms: 2.0,
            points_ms: 60.0,
            screen_ms: SCREEN_60,
        };
        let light = Machine {
            points_ms: 5.0,
            ..heavy
        };
        let mut s = Sharpness::new();
        heavy.run(&mut s, 10.0);
        assert!(s.scale() < 0.7);
        light.run(&mut s, 90.0);
        assert_eq!(s.scale(), 1.0);
    }

    #[test]
    fn a_single_hitch_changes_nothing() {
        let mut s = Sharpness::new();
        for i in 0..600 {
            let ms = if i % 40 == 0 { 300.0 } else { SCREEN_60 };
            assert!(!s.drawn(ms));
        }
        assert_eq!(s.scale(), 1.0);
        for ms in [f64::NAN, f64::INFINITY, -5.0, 0.0] {
            assert!(!s.drawn(ms));
        }
    }

    #[test]
    fn a_new_scene_starts_a_new_judgement_without_a_jump() {
        let stuck = Machine {
            fixed_ms: 40.0,
            points_ms: 0.5,
            screen_ms: SCREEN_60,
        };
        let mut s = Sharpness::new();
        stuck.run(&mut s, 30.0);
        let heavy = Machine {
            fixed_ms: 2.0,
            points_ms: 26.0,
            screen_ms: SCREEN_60,
        };
        // Sans oublier, il resterait en pleine finesse sur une scène qui en souffre.
        let mut same = s.clone();
        heavy.run(&mut same, 10.0);
        assert_eq!(same.scale(), 1.0);
        s.forget();
        heavy.run(&mut s, 5.0);
        let scale = s.scale();
        assert!(scale < 1.0);
        s.forget();
        assert_eq!(s.scale(), scale);
    }
}
