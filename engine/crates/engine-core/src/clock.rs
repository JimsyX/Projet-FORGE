//! Le temps de jeu : durée entre deux images et images par seconde.

use std::collections::VecDeque;

/// Au-delà, une image est considérée comme une pause (onglet caché, appareil en veille) :
/// le jeu n'avance pas d'un coup de plusieurs secondes.
pub const MAX_DELTA_SECONDS: f32 = 0.1;
const WINDOW: usize = 120;

/// Horloge des images, alimentée par l'horodatage de chaque image (en millisecondes).
#[derive(Debug, Default)]
pub struct FrameClock {
    last_ms: Option<f64>,
    durations_ms: VecDeque<f64>,
    frames: u64,
    elapsed_s: f64,
    last_delta_ms: f64,
}

impl FrameClock {
    pub fn new() -> Self {
        Self::default()
    }

    /// Enregistre une image et renvoie la durée écoulée depuis la précédente, en secondes,
    /// bornée à [`MAX_DELTA_SECONDS`]. Une horloge qui recule compte pour zéro.
    pub fn tick(&mut self, now_ms: f64) -> f32 {
        let since = self.last_ms;
        let delta_ms = match since {
            Some(last) if now_ms.is_finite() && now_ms >= last => now_ms - last,
            _ => 0.0,
        };
        if now_ms.is_finite() {
            self.last_ms = Some(now_ms);
        }
        self.frames += 1;
        self.last_delta_ms = delta_ms;
        if since.is_some() {
            if self.durations_ms.len() == WINDOW {
                self.durations_ms.pop_front();
            }
            self.durations_ms.push_back(delta_ms);
        }
        let delta = ((delta_ms / 1000.0) as f32).min(MAX_DELTA_SECONDS);
        self.elapsed_s += f64::from(delta);
        delta
    }

    /// La boucle s'est arrêtée un moment (page cachée, moteur au repos) : la prochaine image repart
    /// de zéro, et ce temps ne compte pas comme une image lente.
    pub fn pause(&mut self) {
        self.last_ms = None;
    }

    /// Durée entre les deux dernières images, en millisecondes ; 0 après une pause.
    pub fn last_delta_ms(&self) -> f64 {
        self.last_delta_ms
    }

    /// Temps de jeu écoulé (les pauses n'y comptent pas), en secondes.
    pub fn elapsed(&self) -> f64 {
        self.elapsed_s
    }

    pub fn frames(&self) -> u64 {
        self.frames
    }

    /// Durée moyenne d'une image sur les dernières images, en millisecondes.
    pub fn average_frame_ms(&self) -> f64 {
        if self.durations_ms.is_empty() {
            return 0.0;
        }
        self.durations_ms.iter().sum::<f64>() / self.durations_ms.len() as f64
    }

    /// Images par seconde, d'après la durée moyenne.
    pub fn fps(&self) -> f64 {
        let ms = self.average_frame_ms();
        if ms > 0.0 { 1000.0 / ms } else { 0.0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_sixty_frames_per_second() {
        let mut clock = FrameClock::new();
        assert_eq!(clock.tick(1000.0), 0.0);
        for i in 1..=60 {
            clock.tick(1000.0 + f64::from(i) * 1000.0 / 60.0);
        }
        assert!((clock.fps() - 60.0).abs() < 0.01, "{}", clock.fps());
        assert!((clock.elapsed() - 1.0).abs() < 1e-3);
        assert_eq!(clock.frames(), 61);
    }

    #[test]
    fn a_long_pause_does_not_jump_the_game_forward() {
        let mut clock = FrameClock::new();
        clock.tick(0.0);
        assert_eq!(clock.tick(5000.0), MAX_DELTA_SECONDS);
        assert!((clock.elapsed() - f64::from(MAX_DELTA_SECONDS)).abs() < 1e-6);
    }

    #[test]
    fn a_pause_is_not_a_slow_image() {
        let mut clock = FrameClock::new();
        for i in 0..30 {
            clock.tick(f64::from(i) * 20.0);
        }
        assert_eq!(clock.last_delta_ms(), 20.0);
        clock.pause();
        assert_eq!(clock.tick(9000.0), 0.0);
        assert_eq!(clock.last_delta_ms(), 0.0);
        assert!((clock.tick(9020.0) - 0.02).abs() < 1e-6);
        assert!((clock.fps() - 50.0).abs() < 0.01, "{}", clock.fps());
    }

    #[test]
    fn a_clock_going_backwards_counts_as_zero() {
        let mut clock = FrameClock::new();
        clock.tick(100.0);
        assert_eq!(clock.tick(50.0), 0.0);
        assert_eq!(clock.tick(f64::NAN), 0.0);
        assert!(clock.tick(66.0) > 0.0);
    }

    #[test]
    fn keeps_a_bounded_window() {
        let mut clock = FrameClock::new();
        for i in 0..1000 {
            clock.tick(f64::from(i) * 10.0);
        }
        assert!((clock.fps() - 100.0).abs() < 0.01);
        assert!(clock.durations_ms.len() <= WINDOW);
    }
}
