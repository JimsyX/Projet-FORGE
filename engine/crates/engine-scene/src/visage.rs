//! Le visage vit (14q-2) : les humeurs, les paupières, le regard, la respiration, la bouche qui parle.
//!
//! > En clair : une règle demande « exprime la joie pendant 2 secondes » ; le visage y va doucement, y
//! > reste, puis revient à son expression de départ. Un personnage **vivant** cligne aussi des yeux, respire
//! > et regarde le héros qui passe tout près, sans qu'on le lui demande.
//!
//! L'[`Esprit`] garde les minuteries ; le [`Visage`] est seulement ce qu'on voit, en petits nombres
//! entiers : tant qu'il ne change pas, l'image n'est pas redessinée. Rien de tout cela ne change la partie,
//! et ses tirages au sort ne touchent pas à ceux du jeu.

#[cfg(test)]
#[path = "visage_tests.rs"]
mod tests;

use std::sync::Arc;

use engine_core::face::{Face, MOODS, MOUTHS, Mood, Show};

use crate::pose::{ONE, near};
use crate::speech::Line;

/// Les parts d'un visage vont de 0 à 64.
const FULL: u8 = 64;
/// Un regard se compte en 1/64 de degré, et se montre par demi-degré.
pub(crate) const DEGREE: i32 = 64;
/// Le regard ne va pas plus loin de côté ; au-delà, le personnage renonce (en degrés).
const ASIDE: i32 = 75;
/// Ni plus haut ou plus bas.
const HIGH: i32 = 30;
/// Combien de pas dure un clignement, et combien les paupières se ferment à chacun (sur 64).
const BLINK: [u8; 10] = [20, 38, 52, 61, 64, 61, 52, 38, 20, 0];
/// Un clin d'œil dure tant de pas ; il finit en sourire.
const WINK: u16 = 24;
/// Un souffle dure tant de paires de pas : quatre secondes. La poitrine se lève de -[`DEEP`] à [`DEEP`].
const BREATH: u32 = 120;
pub(crate) const DEEP: i8 = 12;
/// En parlant, la tête va et vient en tant de pas.
const NOD: u32 = 69;

/// Ce qu'on voit d'un visage. Celui de départ : au repos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct Visage {
    moods: [u8; MOODS],
    mouths: [u8; MOUTHS],
    talk: u8,
    lids: u8,
    /// Vers où il regarde, en demi-degrés : à sa gauche, vers le bas.
    look: [i8; 2],
    pub breath: i8,
    /// En dixièmes de degré.
    nod: i8,
    /// Depuis combien de paires de pas il vit : un personnage qui respire dans son fichier suit ce temps,
    /// trente fois par seconde.
    pub clock: u32,
}

/// Ce que la tête, les yeux et la poitrine en font, en degrés.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct Air {
    /// Penchée vers l'avant, tournée vers sa gauche, penchée vers sa droite.
    pub head: [f32; 3],
    /// Vers le bas, vers sa gauche ; comptés à partir de la tête.
    pub eyes: [f32; 2],
    /// De -1 à 1.
    pub breath: f32,
}

/// De combien la tête accompagne chaque humeur : penchée vers l'avant, tournée, penchée de côté.
const LEANS: [[f32; 3]; MOODS] = [
    [-1.0, 0.0, 3.0],
    [-5.0, 0.0, 2.0],
    [7.0, 0.0, -3.0],
    [4.0, 0.0, 0.0],
    [-4.0, 0.0, 0.0],
    [-3.0, 5.0, 0.0],
    [0.0, 0.0, 5.0],
];

fn part(v: u8) -> f32 {
    f32::from(v) / f32::from(FULL)
}

impl Visage {
    /// Le visage posé d'un personnage qui a cette humeur.
    pub fn of(mood: Option<Mood>) -> Self {
        let mut out = Self::default();
        match mood {
            // Un clin d'œil ne dure pas : il en reste le sourire.
            Some(Mood::Wink) => out.moods[Mood::Joy as usize] = FULL / 8 * 5,
            Some(mood) => out.moods[mood as usize] = FULL,
            None => {}
        }
        out
    }

    /// Sa tête, ses yeux et sa poitrine sont-ils au repos ?
    pub fn rests(&self) -> bool {
        self.moods == [0; MOODS] && self.look == [0; 2] && self.breath == 0 && self.nod == 0
    }

    pub fn air(&self) -> Air {
        let [aside, down] = self.look.map(|v| f32::from(v) * 0.5);
        // La tête fait une partie du chemin, les yeux le reste.
        let turn = (aside * 0.55).clamp(-38.0, 38.0);
        let mut head = [down * 0.4 + f32::from(self.nod) * 0.1, turn, 0.0];
        for (lean, k) in LEANS.iter().zip(self.moods) {
            for (a, b) in head.iter_mut().zip(lean) {
                *a += b * part(k);
            }
        }
        Air {
            head,
            eyes: [down * 0.6, (aside - turn).clamp(-24.0, 24.0)],
            breath: f32::from(self.breath) / f32::from(DEEP),
        }
    }

    /// La part de chaque déplacement de la peau. `eyes` : ses yeux tournent avec des os, la peau n'a pas à
    /// les faire regarder. `None` : un visage au repos.
    pub fn weights(&self, face: &Face, eyes: bool) -> Option<Arc<[f32]>> {
        let air = self.air();
        let look = if eyes {
            [0.0; 2]
        } else {
            // Les déplacements d'un fichier vont jusqu'à 30 degrés à peu près.
            [air.eyes[1] / 30.0, -air.eyes[0] / 30.0]
        };
        face.weights(&Show {
            moods: self.moods.map(part),
            mouths: self.mouths.map(part),
            talk: part(self.talk),
            lids: part(self.lids),
            look,
        })
        .map(Into::into)
    }
}

/// Ce qu'il se passe autour d'un personnage pendant un pas.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Around {
    /// Son humeur de départ.
    pub mood: Option<Mood>,
    /// Il cligne des yeux, respire, regarde.
    pub alive: bool,
    /// Où est celui qu'il pourrait regarder, vu de ses yeux : à sa gauche, vers le bas (en 1/64 de
    /// degré), et à combien (en centièmes de sa taille).
    pub other: Option<([i32; 2], i32)>,
    /// La partie est finie : il garde son expression, sans plus rien commencer.
    pub over: bool,
    /// Il est étendu par terre : ses yeux se ferment.
    pub down: bool,
    /// De quoi donner à chacun ses propres clignements.
    pub seed: u32,
}

/// Combien de pas met un visage à revenir au repos.
pub(crate) const CALM: u16 = 45;

/// Une phrase en train d'être dite, et depuis combien de pas.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Speech {
    line: Arc<Line>,
    at: u32,
}

/// Où en est un personnage de ses humeurs, de sa phrase, de ses clignements.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct Esprit {
    dice: u32,
    /// Les pas qu'il a vécus.
    time: u32,
    /// L'humeur demandée par une règle (`None` : calme), et les pas qui restent (`None` : jusqu'à nouvel
    /// ordre).
    asked: Option<(Option<Mood>, Option<u32>)>,
    /// L'humeur du moment, et depuis combien de pas.
    mood: Option<Mood>,
    age: u16,
    speech: Option<Speech>,
    /// Vers où en sont les parts, de 0 à [`ONE`].
    moods: [i16; MOODS],
    mouths: [i16; MOUTHS],
    talk: i16,
    /// Les pas avant le prochain clignement, ou depuis qu'il a commencé.
    wait: u16,
    blink: Option<u8>,
    /// Il regarde quelqu'un.
    watching: bool,
    look: [i16; 2],
    /// Le petit écart de ses yeux, et les pas avant qu'il change.
    dart: [i16; 2],
    still: u16,
}

/// Une vague de -`most` à `most`, au bout de `at` pas sur `length`. Des entiers : la même partout.
fn wave(at: u32, length: u32, most: i32) -> i8 {
    let half = (length / 2).max(1) as i32;
    let t = (at % (2 * half as u32)) as i32;
    let (t, sign) = if t < half { (t, 1) } else { (t - half, -1) };
    // Une parabole, très proche d'un sinus.
    (sign * (4 * most * t * (half - t) + half * half / 2) / (half * half)) as i8
}

impl Esprit {
    /// Au départ, déjà dans cette humeur.
    pub fn new(mood: Option<Mood>) -> Self {
        let mut out = Self {
            mood,
            age: WINK,
            ..Self::default()
        };
        for (v, seen) in out.moods.iter_mut().zip(Visage::of(mood).moods) {
            *v = i16::from(seen) * (ONE / i16::from(FULL));
        }
        out
    }

    /// Celui d'une copie qui arrive (14p-2) : elle garde ce qu'on a demandé à son modèle jusqu'à nouvel
    /// ordre.
    pub fn copy(&self, mood: Option<Mood>) -> Self {
        Self {
            asked: self.asked.filter(|a| a.1.is_none()),
            ..Self::new(mood)
        }
    }

    /// Exprime cette humeur (`None` : le calme) pendant tant de pas (`None` : jusqu'à nouvel ordre).
    pub fn feel(&mut self, mood: Option<Mood>, steps: Option<u32>) {
        self.asked = Some((mood, steps));
        // La même humeur demandée deux fois : un clin d'œil recommence.
        if mood == Some(Mood::Wink) {
            self.age = 0;
        }
    }

    /// Dit cette phrase (celle d'avant s'arrête).
    pub fn say(&mut self, line: Arc<Line>) {
        self.speech = Some(Speech { line, at: 0 });
    }

    /// Un tirage de 0 à `n` - 1, propre à ce personnage.
    fn draw(&mut self, n: u32) -> u32 {
        self.dice = (self.dice.wrapping_add(0x9e37_79b9)).wrapping_mul(0x85eb_ca6b);
        self.dice ^= self.dice >> 15;
        ((u64::from(self.dice) * u64::from(n)) >> 32) as u32
    }

    /// Un pas de plus.
    pub fn advance(&mut self, visage: &mut Visage, a: &Around) {
        if self.dice == 0 {
            self.dice = (a.seed + 1).wrapping_mul(0x9e37_79b1) | 1;
            self.wait = 40 + self.draw(200) as u16;
        }
        self.moods(a);
        self.speak();
        visage.moods = self.moods.map(shown);
        visage.mouths = self.mouths.map(shown);
        visage.talk = shown(self.talk);
        visage.lids = self.lids(a);
        self.gaze(a);
        visage.look =
            (self.look).map(|v| ((i32::from(v) * 2 + DEGREE / 2).div_euclid(DEGREE)) as i8);
        if a.alive && !a.over {
            self.time = self.time.wrapping_add(1);
            visage.clock = self.time / 2;
            // Chacun respire à son moment.
            let at = visage.clock.wrapping_add(a.seed.wrapping_mul(37));
            visage.breath = wave(at, BREATH, i32::from(DEEP));
        }
        visage.nod = match &self.speech {
            Some(s) if a.alive => wave(s.at, NOD, 14),
            // Il finit son mouvement de tête.
            _ => visage.nod - visage.nod.signum(),
        };
    }

    fn moods(&mut self, a: &Around) {
        let mood = match &mut self.asked {
            Some((mood, left)) => {
                let mood = *mood;
                if let Some(left) = left
                    && !a.over
                {
                    *left = left.saturating_sub(1);
                    if *left == 0 {
                        self.asked = None;
                    }
                }
                mood
            }
            None => a.mood,
        };
        if mood != self.mood {
            self.mood = mood;
            self.age = 0;
        }
        self.age = self.age.saturating_add(1);
        let wink = mood == Some(Mood::Wink) && self.age > WINK;
        for (v, m) in self.moods.iter_mut().zip(Mood::ALL) {
            let to = match () {
                () if wink && m == Mood::Joy => ONE * 5 / 8,
                () if wink => 0,
                () if mood == Some(m) => ONE,
                () => 0,
            };
            // Un œil se ferme plus vite qu'un visage ne change.
            let quick = m == Mood::Wink;
            near(v, to, if quick { 330 } else { 137 });
        }
    }

    fn speak(&mut self) {
        let now = self.speech.as_mut().and_then(|s| {
            // Un pas dure 50/3 ms.
            let now = s.line.at(s.at * 50 / 3);
            s.at += 1;
            now
        });
        let (mouth, open) = now.unwrap_or((None, 0));
        if now.is_none() {
            self.speech = None;
        }
        for (i, v) in self.mouths.iter_mut().enumerate() {
            let wanted = mouth.is_some_and(|m| m as usize == i);
            let to = if wanted {
                i32::from(ONE) * i32::from(open) / 255
            } else {
                0
            };
            near(v, to as i16, 341);
        }
        near(&mut self.talk, if now.is_some() { ONE } else { 0 }, 341);
    }

    /// De combien ses paupières se ferment.
    fn lids(&mut self, a: &Around) -> u8 {
        if !a.alive {
            return 0;
        }
        if a.down {
            // Il ferme les yeux, et les rouvre d'un clignement.
            self.blink = Some(self.blink.map_or(0, |b| (b + 1).min(4)));
        } else if let Some(at) = self.blink {
            self.blink = (usize::from(at) + 1 < BLINK.len()).then_some(at + 1);
            if self.blink.is_none() {
                // Une fois sur six, il cligne deux fois de suite.
                self.wait = if self.draw(6) == 0 {
                    8
                } else {
                    108 + self.draw(204) as u16
                };
            }
        } else if self.wait > 0 {
            self.wait -= 1;
        } else if !a.over {
            self.blink = Some(0);
        }
        self.blink.map_or(0, |b| BLINK[usize::from(b)])
    }

    fn gaze(&mut self, a: &Around) {
        if a.over || !a.alive && self.look == [0; 2] {
            return;
        }
        // Une fois qu'il regarde quelqu'un, il ne le lâche pas pour un pas de travers.
        let (far, aside) = if self.watching {
            (210, ASIDE + 8)
        } else {
            (175, ASIDE)
        };
        let to = (a.other)
            .filter(|(at, away)| a.alive && *away <= far && at[0].abs() <= aside * DEGREE)
            .filter(|_| !a.down);
        self.watching = to.is_some();
        if self.still == 0 {
            // Ailleurs, il jette parfois un regard de côté.
            let glance = !self.watching && self.draw(4) == 0;
            let [x, y] = if glance { [16, 5] } else { [5, 3] }.map(|d| d * DEGREE);
            self.dart = [x, y].map(|d| (self.draw(d as u32) as i32 - d / 2) as i16);
            self.still = 42 + self.draw(120) as u16;
        }
        self.still -= 1;
        let dart = if a.alive && !a.down {
            self.dart
        } else {
            [0; 2]
        };
        let at = to.map_or([0; 2], |t| t.0);
        let limits = [ASIDE, HIGH].map(|d| d * DEGREE);
        for i in 0..2 {
            let wanted = at[i].clamp(-limits[i], limits[i]) + i32::from(dart[i]);
            let wanted = wanted.clamp(-limits[i], limits[i]) as i16;
            near(
                &mut self.look[i],
                wanted,
                if self.watching { 119 } else { 160 },
            );
        }
    }
}

/// Une part, telle qu'on la voit.
fn shown(v: i16) -> u8 {
    ((i32::from(v) * i32::from(FULL) + i32::from(ONE) / 2) / i32::from(ONE))
        .clamp(0, i32::from(FULL)) as u8
}
