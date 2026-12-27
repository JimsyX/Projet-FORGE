//! La parole (14q-2) : d'une phrase écrite aux formes de la bouche.
//!
//! > En clair : on lit la phrase lettre par lettre, comme elle se prononce à peu près (« eau » fait « o »,
//! > le « s » de la fin ne s'entend pas), et chaque son donne une forme aux lèvres. Si le jeu a la voix
//! > enregistrée, la bouche s'ouvre avec le volume du son. Aucune IA, aucune connexion.

use std::sync::Arc;

use engine_core::face::Mouth;

/// Combien de temps durent une voyelle, une autre lettre, une pause, l'espace entre deux mots (en ms).
const VOWEL: u32 = 115;
const LETTER: u32 = 70;
const PAUSE: u32 = 300;
const GAP: u32 = 50;
/// Une voix se mesure trente fois par seconde.
const LEVEL_MS: u32 = 33;
/// Au plus tant de mesures : dix minutes.
const MAX_LEVELS: usize = 18_200;

/// Le volume d'une voix enregistrée, au fil du temps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Voice {
    ms: u32,
    levels: Vec<u8>,
}

impl Voice {
    /// Écoute un son. `samples` : ses canaux entrelacés, de -1 à 1. `None` : vide.
    pub fn listen(samples: &[f32], channels: usize, rate: u32) -> Option<Self> {
        let channels = channels.max(1);
        let frames = samples.len() / channels;
        if frames == 0 || rate == 0 {
            return None;
        }
        let window = (rate as usize * LEVEL_MS as usize / 1000).max(1) * channels;
        let loud: Vec<f32> = (samples.chunks(window).take(MAX_LEVELS))
            .map(|w| {
                let sum: f32 = w
                    .iter()
                    .map(|v| if v.is_finite() { v * v } else { 0.0 })
                    .sum();
                (sum / w.len() as f32).sqrt()
            })
            .collect();
        // Une voix enregistrée tout bas ouvre la bouche autant qu'une autre.
        let mut sorted = loud.clone();
        sorted.sort_by(f32::total_cmp);
        let top = sorted[(sorted.len() - 1) * 95 / 100].max(1e-4);
        let levels = (loud.iter())
            .map(|v| {
                // Le souffle entre deux mots ne compte pas.
                let v = ((v / top - 0.08) / 0.92).clamp(0.0, 1.0);
                (v.sqrt() * 255.0) as u8
            })
            .collect();
        let ms = (frames as u64 * 1000 / u64::from(rate)).min(u64::from(u32::MAX));
        Some(Self {
            ms: ms as u32,
            levels,
        })
    }

    /// Combien de temps elle dure, en millisecondes.
    pub fn ms(&self) -> u32 {
        self.ms
    }

    fn level(&self, ms: u32) -> u8 {
        self.levels
            .get((ms / LEVEL_MS) as usize)
            .copied()
            .unwrap_or(0)
    }
}

/// Une phrase, prête à être dite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Line {
    /// Chaque forme de la bouche (`None` : au repos) et quand elle finit, en ms.
    beats: Vec<(Option<Mouth>, u32)>,
    voice: Option<Arc<Voice>>,
}

impl Line {
    /// `most` : le temps que la phrase reste affichée, en ms ; elle est dite avant qu'elle parte.
    pub fn new(text: &str, most: Option<u32>) -> Self {
        let mut line = Self {
            beats: read(text),
            voice: None,
        };
        if let Some(most) = most
            && line.ms() > most
        {
            line.last(most);
        }
        line
    }

    /// La même phrase, dite avec cette voix. Sans texte, la bouche suit quand même le son.
    pub fn voiced(text: &str, voice: Arc<Voice>) -> Self {
        let mut beats = read(text);
        if beats.iter().all(|b| b.0.is_none()) {
            let (mut end, sounds) = (0, [Mouth::A, Mouth::L, Mouth::E, Mouth::O, Mouth::M]);
            beats = (sounds.iter().cycle())
                .map_while(|m| {
                    end += LETTER + 40;
                    (end < voice.ms + LETTER + 40).then_some((Some(*m), end))
                })
                .collect();
        }
        let mut line = Self { beats, voice: None };
        line.last(voice.ms);
        line.voice = Some(voice);
        line
    }

    pub fn ms(&self) -> u32 {
        self.beats.last().map_or(0, |b| b.1)
    }

    /// La fait durer tant de millisecondes.
    fn last(&mut self, ms: u32) {
        let now = u64::from(self.ms().max(1));
        for (_, end) in &mut self.beats {
            *end = (u64::from(*end) * u64::from(ms) / now) as u32;
        }
    }

    /// La bouche à cet instant, et de combien elle s'ouvre (sur 255). `None` : la phrase est finie.
    pub fn at(&self, ms: u32) -> Option<(Option<Mouth>, u8)> {
        let i = self.beats.partition_point(|b| b.1 <= ms);
        let (mouth, _) = self.beats.get(i)?;
        Some((*mouth, self.voice.as_ref().map_or(255, |v| v.level(ms))))
    }
}

/// Des lettres qui font ensemble d'autres sons. Les plus longues d'abord.
const GROUPS: [(&str, &str); 25] = [
    ("eau", "o"),
    ("oeu", "o"),
    ("ain", "e"),
    ("ein", "e"),
    ("ou", "u"),
    ("oi", "ua"),
    ("on", "o"),
    ("an", "a"),
    ("en", "a"),
    ("in", "e"),
    ("un", "e"),
    ("ai", "e"),
    ("ei", "e"),
    ("au", "o"),
    ("eu", "o"),
    ("ch", "u"),
    ("qu", "r"),
    ("gn", "l"),
    ("ph", "f"),
    ("ll", "l"),
    ("mm", "m"),
    ("tt", "l"),
    ("ss", "l"),
    ("rr", "r"),
    ("nn", "l"),
];

const DIGITS: [&str; 10] = [
    "zero", "un", "deux", "troi", "catr", "cinq", "six", "set", "uit", "neuf",
];

fn vowel(c: char) -> bool {
    matches!(c, 'a' | 'e' | 'i' | 'o' | 'u' | 'y')
}

/// La forme de la bouche pour une lettre ; `None` : elle ne s'entend pas.
fn mouth(c: char) -> Option<Mouth> {
    Some(match c {
        'a' => Mouth::A,
        'e' => Mouth::E,
        'i' | 'y' => Mouth::I,
        'o' => Mouth::O,
        'u' | 'w' | 'j' => Mouth::U,
        'm' | 'b' | 'p' => Mouth::M,
        'f' | 'v' => Mouth::F,
        'l' | 'n' | 't' | 'd' | 's' | 'z' | 'c' | 'x' => Mouth::L,
        'r' | 'k' | 'q' | 'g' => Mouth::R,
        'h' => return None,
        // Un autre alphabet : des sons variés, toujours les mêmes pour le même mot.
        _ => [Mouth::A, Mouth::L, Mouth::E, Mouth::M, Mouth::O, Mouth::I][c as usize % 6],
    })
}

/// Sans accent, en minuscules.
fn plain(c: char, out: &mut String) {
    for c in c.to_lowercase() {
        out.push_str(match c {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => "a",
            // Un « e » accentué s'entend toujours, même à la fin.
            'è' | 'é' | 'ê' | 'ë' => "é",
            'ì' | 'í' | 'î' | 'ï' => "i",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' => "o",
            'ù' | 'ú' | 'û' | 'ü' => "u",
            'ç' => "s",
            'ñ' => "n",
            'ß' => "ss",
            'œ' => "oe",
            'æ' => "é",
            '0'..='9' => DIGITS[c as usize - '0' as usize],
            _ => {
                out.push(c);
                continue;
            }
        });
    }
}

/// Lit une phrase : chaque forme de la bouche, et quand elle finit (en ms).
fn read(text: &str) -> Vec<(Option<Mouth>, u32)> {
    let mut beats: Vec<(Option<Mouth>, u32)> = Vec::new();
    let mut now = 0;
    let mut say = |mouth: Option<Mouth>, ms: u32| {
        now += ms;
        beats.push((mouth, now));
    };
    let mut word = String::new();
    for c in text.chars().chain([' ']) {
        if c.is_alphanumeric() {
            plain(c, &mut word);
            continue;
        }
        if matches!(c, '\'' | '’') {
            continue;
        }
        spell(&word, &mut say);
        word.clear();
        let stop = matches!(c, '.' | '!' | '?' | '…' | ':' | ';' | ',');
        say(None, if stop { PAUSE } else { GAP });
    }
    // Rien à dire : la bouche reste fermée.
    if beats.iter().all(|b| b.0.is_none()) {
        beats.clear();
    }
    // Le silence de la fin ne compte pas.
    while beats.last().is_some_and(|b| b.0.is_none()) {
        beats.pop();
    }
    beats
}

fn spell(word: &str, say: &mut impl FnMut(Option<Mouth>, u32)) {
    // Les petits mots les plus courants.
    let word = match word {
        "est" | "es" | "et" => "é",
        "un" => "e",
        other => other,
    };
    let letters: Vec<char> = word.chars().collect();
    let silent =
        |end: usize| end > 2 && matches!(letters[end - 1], 'e' | 's' | 't' | 'd' | 'x' | 'z');
    // En français, la dernière consonne et le « e » final ne s'entendent souvent pas.
    let mut end = letters.len();
    let tail = |two: [char; 2]| letters.ends_with(&two);
    if silent(end) {
        end -= 1;
        let more = tail(['e', 's']) || tail(['t', 's']) || (tail(['n', 't']) && silent(end));
        if more && end > 2 {
            end -= 1;
        }
    }
    let letters: Vec<char> = (letters[..end].iter())
        .map(|c| if *c == 'é' { 'E' } else { *c })
        .collect();
    let mut i = 0;
    while i < letters.len() {
        let group = GROUPS.iter().find(|(from, _)| {
            let n = from.chars().count();
            let after = letters.get(i + n).copied();
            // « bon » se dit « on », mais pas « bonus ».
            let nasal = from.ends_with('n') && !from.starts_with('n') && *from != "gn";
            letters[i..].iter().take(n).copied().eq(from.chars())
                && !(nasal && after.is_some_and(|c| vowel(c) || matches!(c, 'E' | 'n')))
        });
        let one = letters[i].to_ascii_lowercase().to_string();
        let (n, sounds) = group.map_or((1, one.as_str()), |(from, to)| (from.chars().count(), to));
        for c in sounds.chars() {
            if let Some(shape) = mouth(c) {
                say(Some(shape), if vowel(c) { VOWEL } else { LETTER });
            }
        }
        i += n;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heard(text: &str) -> String {
        let name = |m: &Option<Mouth>| m.map_or(".".into(), |m| format!("{m:?}"));
        read(text).iter().map(|b| name(&b.0)).collect()
    }

    #[test]
    fn a_sentence_is_read_as_it_is_said() {
        for (text, wanted) in [
            ("Bonjour !", "MOUUR"),
            ("L'eau est là.", "LO.E.LA"),
            ("Bravo, Léa !", "MRAFO.LEA"),
            ("Au bonus", "O.MOLU"),
            ("Les amis", "LE.AMI"),
            ("roi", "RUA"),
            ("été", "ELE"),
            ("3 vies", "LRUA.FI"),
            ("Attrape-moi…", "ALRAM.MUA"),
            ("¡ … !", ""),
            ("", ""),
        ] {
            let all = heard(text);
            // Deux pauses de suite n'en font qu'une.
            let mut said = all.clone();
            while said.contains("..") {
                said = said.replace("..", ".");
            }
            assert_eq!(said, wanted, "{text} : {all}");
        }
        // Un autre alphabet : la bouche bouge aussi, toujours pareil.
        assert!(heard("Привет").len() > 4 && heard("こんにちは").len() > 3);
        assert_eq!(heard("Привет"), heard("Привет"));
    }

    #[test]
    fn a_line_ends_before_its_text_leaves() {
        let long = "Attention, un monstre arrive derrière toi !";
        let line = Line::new(long, None);
        assert!((2000..4000).contains(&line.ms()), "{}", line.ms());
        let quick = Line::new(long, Some(1200));
        assert_eq!(quick.ms(), 1200);
        assert_eq!(quick.beats.len(), line.beats.len());
        assert_eq!(quick.at(1200), None);
        assert_eq!(quick.at(0), Some((Some(Mouth::A), 255)));
        // Un texte affiché longtemps ne ralentit pas la voix.
        assert_eq!(Line::new(long, Some(60_000)), line);
        assert_eq!(Line::new("…", None).at(0), None);
    }

    #[test]
    fn the_mouth_follows_a_recorded_voice() {
        // Un mot, un silence, un mot plus fort, puis le silence.
        let samples: Vec<f32> = (0..48_000)
            .map(|i| {
                let loud = match i / 12_000 {
                    0 => 0.02,
                    2 => 0.04,
                    _ => 0.0005,
                };
                loud * (i as f32 * 0.07).sin()
            })
            .flat_map(|v| [v, v])
            .collect();
        let voice = Arc::new(Voice::listen(&samples, 2, 48_000).unwrap());
        assert_eq!((voice.ms, voice.levels.len()), (1000, 31));
        for (text, first) in [("Oh oui", Some(Mouth::O)), ("", Some(Mouth::A))] {
            let line = Line::voiced(text, voice.clone());
            assert_eq!(line.at(0).unwrap().0, first);
            let open = |ms| line.at(ms).unwrap().1;
            assert!(open(100) > 120 && open(600) > open(100), "{text}");
            assert_eq!((open(400), open(900)), (0, 0), "{text}");
            assert_eq!(line.at(1000), None);
        }
        assert_eq!(Voice::listen(&[], 1, 48_000), None);
        assert_eq!(Voice::listen(&[0.5], 1, 0), None);
        // Un son abîmé ne fait pas d'erreur.
        let odd = Voice::listen(&[f32::NAN, f32::INFINITY, 0.1], 0, 8000).unwrap();
        assert_eq!(odd.levels.len(), 1);
    }
}
