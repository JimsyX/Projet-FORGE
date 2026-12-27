//! Le visage d'un personnage (14q-2) : ses expressions, sa bouche qui parle, ses paupières, son regard.
//!
//! > En clair : un modèle range dans son fichier de petits déplacements de la peau, chacun avec un nom
//! > (« coin de la bouche tiré », « sourcil gauche levé »…). Chaque logiciel a les siens. On les
//! > reconnaît ici, puis une **humeur** (la joie, la peur…) ou un **son** (a, o, m…) devient un dosage de
//! > ces déplacements. Ensuite, on calcule où va chaque point de la peau, et comment la lumière la voit.

use std::collections::HashMap;

use glam::Vec3;

use crate::rig::words;

/// Une humeur qu'une règle peut demander (« exprime la joie »).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Mood {
    Joy,
    Laugh,
    Sad,
    Angry,
    Surprise,
    Fear,
    Wink,
}

pub const MOODS: usize = 7;

impl Mood {
    pub const ALL: [Self; MOODS] = [
        Self::Joy,
        Self::Laugh,
        Self::Sad,
        Self::Angry,
        Self::Surprise,
        Self::Fear,
        Self::Wink,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Joy => "joy",
            Self::Laugh => "laugh",
            Self::Sad => "sad",
            Self::Angry => "angry",
            Self::Surprise => "surprise",
            Self::Fear => "fear",
            Self::Wink => "wink",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|m| m.id() == id)
    }
}

/// La forme de la bouche pour un son.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mouth {
    A,
    E,
    I,
    O,
    U,
    /// Lèvres fermées : m, b, p.
    M,
    /// Les dents sur la lèvre : f, v.
    F,
    /// La langue derrière les dents : l, n, t, d, s…
    L,
    R,
}

pub const MOUTHS: usize = 9;

/// Vers où regardent les yeux, quand le fichier le range dans la peau : à sa gauche, à sa droite, en
/// haut, en bas.
const LOOKS: usize = 4;

/// Un dosage : « nom force nom force… ». `*` : les deux côtés ; `a|b` : l'un ou l'autre.
type Dose = &'static str;

/// Les noms que donne un logiciel, et le dosage de chaque humeur, de chaque son…
struct Book {
    moods: [Dose; MOODS],
    mouths: [Dose; MOUTHS],
    lids: Dose,
    looks: [Dose; LOOKS],
}

const NONE: [Dose; LOOKS] = [""; LOOKS];

/// Du plus précis au plus simple ; à égalité, le premier sert.
const BOOKS: [Book; 6] = [
    // MakeHuman, et les personnages de Forge.
    Book {
        moods: [
            "mouth-corner-puller 72 mouth-part-later 12 eye-*-slit 30 eyebrows-*-up 12",
            "mouth-corner-puller 72 mouth-upward-retraction 50 mouth-part-later 35 mouth-open 14 \
             eye-*-slit 50 eyebrows-*-up 42",
            "mouth-depression 55 mouth-compression 10 eyebrows-*-inner-up 90 eye-*-closure 28",
            "mouth-compression 55 mouth-depression 25 eyebrows-*-down 100 nose-*-elevation 45 \
             eye-*-slit 35",
            "mouth-open 42 mouth-pursing 20 eyebrows-*-up 60 eyebrows-*-inner-up 45 \
             eyebrows-*-extern-up 35 eye-*-opened-up 70",
            "mouth-retraction 55 mouth-part-later 30 mouth-open 10 eyebrows-*-inner-up 85 \
             eyebrows-*-extern-up 20 eye-*-opened-up 80",
            "eye-left-closure 100 mouth-corner-puller 60 mouth-upward-retraction 15",
        ],
        mouths: [
            "mouth-open 42 mouth-part-later 15",
            "mouth-open 20 mouth-retraction 35",
            "mouth-open 10 mouth-retraction 60 mouth-part-later 30",
            "mouth-open 30 mouth-pursing 55",
            "mouth-open 10 mouth-pursing 95 mouth-protusion 25",
            "mouth-compression 55",
            "mouth-upward-retraction 30 mouth-compression 30",
            "mouth-open 14 mouth-part-later 20",
            "mouth-open 20",
        ],
        lids: "eye-*-closure 100",
        looks: NONE,
    },
    // Les quinze sons d'Oculus, que beaucoup de personnages ont en plus d'ARKit : plus justes, ils passent
    // devant.
    Book {
        moods: [""; MOODS],
        mouths: [
            "viseme_aa 100",
            "viseme_E 95",
            "viseme_I 95",
            "viseme_O 100",
            "viseme_U 100",
            "viseme_PP 95",
            "viseme_FF 100",
            "viseme_DD|viseme_nn 90",
            "viseme_RR 90",
        ],
        lids: "",
        looks: NONE,
    },
    // Les 52 mouvements d'ARKit : Blender, Ready Player Me, Unreal…
    Book {
        moods: [
            "mouthSmile* 70 cheekSquint* 35 eyeSquint* 30 browOuterUp* 12",
            "mouthSmile* 85 jawOpen 26 mouthUpperUp* 30 cheekSquint* 60 eyeSquint* 50 \
             browOuterUp* 25",
            "mouthFrown* 70 mouthShrugLower 30 browInnerUp 90 eyeBlink* 18 eyeSquint* 10",
            "browDown* 100 noseSneer* 50 mouthPress* 50 mouthFrown* 30 eyeSquint* 35",
            "jawOpen 34 mouthFunnel 20 browInnerUp 70 browOuterUp* 80 eyeWide* 80",
            "mouthStretch* 60 jawOpen 10 browInnerUp 95 browOuterUp* 20 eyeWide* 85",
            "eyeBlinkLeft 100 cheekSquintLeft 40 mouthSmile* 50",
        ],
        mouths: [
            "jawOpen 42",
            "jawOpen 20 mouthStretch* 30 mouthSmile* 12",
            "jawOpen 10 mouthStretch* 35 mouthSmile* 25",
            "jawOpen 28 mouthFunnel 60",
            "jawOpen 10 mouthPucker 85",
            "mouthPress* 45 mouthRollLower 25 mouthRollUpper 25",
            "mouthRollLower 50 mouthUpperUp* 25",
            "jawOpen 14 mouthUpperUp* 12",
            "jawOpen 20 mouthFunnel 15",
        ],
        lids: "eyeBlink* 100",
        looks: [
            "eyeLookOutLeft 100 eyeLookInRight 100",
            "eyeLookInLeft 100 eyeLookOutRight 100",
            "eyeLookUp* 100",
            "eyeLookDown* 100",
        ],
    },
    // VRoid Studio.
    Book {
        moods: [
            "Fcl_ALL_Fun 100",
            "Fcl_ALL_Joy 100",
            "Fcl_ALL_Sorrow 100",
            "Fcl_ALL_Angry 100",
            "Fcl_ALL_Surprised 100",
            "Fcl_ALL_Surprised 40 Fcl_ALL_Sorrow 60",
            "Fcl_EYE_Close_L 100 Fcl_MTH_Fun 60",
        ],
        mouths: [
            "Fcl_MTH_A 90",
            "Fcl_MTH_E 80",
            "Fcl_MTH_I 80",
            "Fcl_MTH_O 85",
            "Fcl_MTH_U 85",
            "Fcl_MTH_Close 60",
            "Fcl_MTH_I 30",
            "Fcl_MTH_E 35",
            "Fcl_MTH_A 35",
        ],
        lids: "Fcl_EYE_Close 100",
        looks: NONE,
    },
    // Les noms de VRM, et des mots simples.
    Book {
        moods: [
            "relaxed|fun|smile|mouthSmile|happy|joy 100",
            "laugh|happy|joy|smile|mouthSmile 100 aa|a|mouthOpen 25",
            "sad|sorrow|sadness|frown 100",
            "angry|anger|mad 100",
            "surprised|surprise 100",
            "fear|scared|afraid 100",
            "blinkLeft|winkLeft|wink 100 smile|mouthSmile|relaxed|fun 40",
        ],
        mouths: [
            "aa|a 90", "ee|e 80", "ih|i 80", "oh|o 85", "ou|u 85", "", "ih|i 30", "ee|e 35",
            "aa|a 35",
        ],
        lids: "blink|eyesClosed|eyesClose|eyeClose 100",
        looks: NONE,
    },
    // Une seule bouche qui s'ouvre, deux paupières.
    Book {
        moods: [""; MOODS],
        mouths: [
            "mouthOpen|jawOpen 80",
            "mouthOpen|jawOpen 40",
            "mouthOpen|jawOpen 30",
            "mouthOpen|jawOpen 60",
            "mouthOpen|jawOpen 30",
            "",
            "mouthOpen|jawOpen 15",
            "mouthOpen|jawOpen 25",
            "mouthOpen|jawOpen 35",
        ],
        lids: "blink*|eyeClose*|eyesClosed* 100",
        looks: NONE,
    },
];

/// Un nom, sans ce qui change d'un logiciel à l'autre : `eyeBlink_L`, `EyeBlinkLeft` et
/// `Visage.eye-blink-left` donnent le même.
fn key(name: &str) -> String {
    let name = name.rsplit('.').next().unwrap_or(name);
    let words = words(name);
    // VRoid : « Face_M_F00_Fcl_ALL_Joy ».
    let from = words.iter().position(|w| w == "fcl").unwrap_or(0);
    (words[from..].iter())
        .map(|w| match w.as_str() {
            "l" => "left",
            "r" => "right",
            w => w,
        })
        .collect()
}

/// Un dosage, avec les numéros des déplacements.
type Recipe = Vec<(u16, f32)>;

/// Lit un dosage : ce qu'on en trouve dans le fichier, et quelle part cela fait (de 0 à 1).
fn dose(text: Dose, known: &HashMap<String, u16>) -> (Recipe, f32) {
    let mut out = Recipe::new();
    let (mut all, mut found) = (0.0, 0.0);
    let mut words = text.split_whitespace();
    while let (Some(names), Some(force)) = (words.next(), words.next()) {
        let force = force.parse::<f32>().unwrap_or(0.0) / 100.0;
        let sides: &[&str] = if names.contains('*') {
            &["left", "right"]
        } else {
            &[""]
        };
        for side in sides {
            all += force;
            let one = |n: &str| {
                let n = n.replace('*', &format!("-{side}"));
                known.get(&key(&n)).copied()
            };
            if let Some(at) = names.split('|').find_map(one) {
                found += force;
                out.push((at, force));
            }
        }
    }
    (out, if all > 0.0 { found / all } else { 0.0 })
}

/// Le meilleur dosage parmi les logiciels connus ; vide si aucun ne convient assez.
fn best(known: &HashMap<String, u16>, pick: impl Fn(&Book) -> Dose) -> Recipe {
    let mut out = (Recipe::new(), 0.4);
    for book in &BOOKS {
        let (recipe, part) = dose(pick(book), known);
        if part > out.1 {
            out = (recipe, part);
        }
    }
    out.0
}

/// Ce que montre un visage à cet instant, en parts de 0 à 1.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Show {
    pub moods: [f32; MOODS],
    pub mouths: [f32; MOUTHS],
    /// Il parle : l'humeur laisse la bouche libre.
    pub talk: f32,
    /// Ses paupières se ferment.
    pub lids: f32,
    /// Son regard, de -1 à 1 : vers sa gauche, vers le haut.
    pub look: [f32; 2],
}

/// Ce que sait faire le visage d'un modèle.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Face {
    /// Les noms des déplacements qui servent, comme dans le fichier.
    pub names: Vec<String>,
    /// Ce qui reste de chacun, dans une humeur, pendant qu'il parle.
    free: Vec<f32>,
    /// Il plisse ou écarquille l'œil : plus rien quand la paupière est fermée.
    eye: Vec<bool>,
    moods: [Recipe; MOODS],
    mouths: [Recipe; MOUTHS],
    lids: Recipe,
    looks: [Recipe; LOOKS],
}

impl Face {
    /// Reconnaît un visage dans les noms des déplacements d'un fichier. Renvoie aussi, pour chaque nom, sa
    /// place dans [`Face::names`] s'il sert. `None` : rien de connu.
    pub fn find(names: &[String]) -> Option<(Self, Vec<Option<u16>>)> {
        let mut known = HashMap::new();
        for (i, name) in (0..=u16::MAX).zip(names) {
            known.entry(key(name)).or_insert(i);
        }
        let mut face = Self {
            moods: std::array::from_fn(|i| best(&known, |b| b.moods[i])),
            mouths: std::array::from_fn(|i| best(&known, |b| b.mouths[i])),
            lids: best(&known, |b| b.lids),
            looks: std::array::from_fn(|i| best(&known, |b| b.looks[i])),
            ..Self::default()
        };
        // Seuls ceux qui servent gardent une place.
        let mut slots = vec![None; names.len()];
        let used: Vec<u16> = face.recipes().flatten().map(|r| r.0).collect();
        for at in used {
            let slot = &mut slots[usize::from(at)];
            if slot.is_none() {
                *slot = Some(face.names.len() as u16);
                let name = &names[usize::from(at)];
                let key = key(name);
                let starts = |w: &str| key.starts_with(w);
                face.free.push(match () {
                    () if starts("mouth") || starts("jaw") => 0.45,
                    // Une humeur entière, bouche comprise.
                    () if !(starts("eye")
                        || starts("brow")
                        || starts("cheek")
                        || starts("nose")) =>
                    {
                        0.6
                    }
                    () => 1.0,
                });
                let wide = ["slit", "opened", "squint", "wide"];
                face.eye.push(
                    starts("eye") && !starts("eyebrow") && wide.iter().any(|w| key.contains(w)),
                );
                face.names.push(name.clone());
            }
        }
        if face.names.is_empty() {
            return None;
        }
        for (at, _) in face.recipes_mut().flatten() {
            *at = slots[usize::from(*at)].unwrap_or(0);
        }
        Some((face, slots))
    }

    fn recipes(&self) -> impl Iterator<Item = &Recipe> + use<'_> {
        (self.moods.iter())
            .chain(&self.mouths)
            .chain([&self.lids])
            .chain(&self.looks)
    }

    fn recipes_mut(&mut self) -> impl Iterator<Item = &mut Recipe> + use<'_> {
        (self.moods.iter_mut())
            .chain(&mut self.mouths)
            .chain([&mut self.lids])
            .chain(&mut self.looks)
    }

    /// Sait-il montrer cette humeur ?
    pub fn shows(&self, mood: Mood) -> bool {
        !self.moods[mood as usize].is_empty()
    }

    /// Sa bouche peut-elle parler ?
    pub fn talks(&self) -> bool {
        !self.mouths[Mouth::A as usize].is_empty()
    }

    pub fn blinks(&self) -> bool {
        !self.lids.is_empty()
    }

    /// La part de chaque déplacement, dans l'ordre de [`Face::names`]. `None` : un visage au repos.
    pub fn weights(&self, show: &Show) -> Option<Vec<f32>> {
        let mut out = vec![0.0; self.names.len()];
        let mut add = |recipe: &Recipe, k: f32, free: Option<&[f32]>| {
            if k > 0.0 {
                for &(at, force) in recipe {
                    let at = usize::from(at);
                    let left = free.map_or(1.0, |f| 1.0 - show.talk * (1.0 - f[at]));
                    out[at] += force * k * left;
                }
            }
        };
        for (recipe, k) in self.moods.iter().zip(show.moods) {
            add(recipe, k, Some(&self.free));
        }
        for (recipe, k) in self.mouths.iter().zip(show.mouths) {
            add(recipe, k, None);
        }
        let [side, up] = show.look;
        for (recipe, k) in self.looks.iter().zip([side, -side, up, -up]) {
            add(recipe, k, None);
        }
        if show.lids > 0.0 {
            for (w, eye) in out.iter_mut().zip(&self.eye) {
                if *eye {
                    *w *= 1.0 - show.lids;
                }
            }
            for &(at, force) in &self.lids {
                let w = &mut out[usize::from(at)];
                *w = w.max(force * show.lids);
            }
        }
        for w in &mut out {
            *w = w.clamp(0.0, 1.0);
        }
        out.iter().any(|w| *w > 0.0).then_some(out)
    }

    pub fn bytes(&self) -> u64 {
        let recipes: usize = self.recipes().map(|r| r.len() * 8).sum();
        (recipes + self.names.iter().map(|n| n.len() + 29).sum::<usize>()) as u64
    }
}

/// Un déplacement de la peau : les points qu'il bouge, et de combien.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Shift {
    /// Sa place dans [`Face::names`].
    pub name: u16,
    pub at: Vec<u32>,
    pub by: Vec<[f32; 3]>,
}

/// Une forme dont la peau se déplace : tout ce qu'il faut pour la recalculer.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Morph {
    shifts: Vec<Shift>,
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    triangles: Vec<[u32; 3]>,
    /// Le point de la surface où est chaque sommet : plusieurs peuvent partager le même, là où l'image
    /// est coupée.
    points: Vec<u32>,
    /// Vers où regarde la surface en chaque point, au repos.
    rest: Vec<Vec3>,
}

impl Morph {
    /// `None` : les listes ne vont pas ensemble, ou rien ne bouge.
    pub fn new(
        positions: &[[f32; 3]],
        normals: &[[f32; 3]],
        indices: &[u32],
        shifts: Vec<Shift>,
    ) -> Option<Self> {
        let count = positions.len();
        let inside = |i: &u32| (*i as usize) < count;
        let fits = (shifts.iter()).all(|s| s.at.len() == s.by.len() && s.at.iter().all(inside));
        if normals.len() != count || shifts.is_empty() || !fits || !indices.iter().all(inside) {
            return None;
        }
        let mut same: HashMap<[u32; 3], u32> = HashMap::new();
        let points = (positions.iter())
            .map(|p| {
                let next = same.len() as u32;
                *same.entry(p.map(f32::to_bits)).or_insert(next)
            })
            .collect();
        let mut out = Self {
            shifts,
            positions: positions.to_vec(),
            normals: normals.to_vec(),
            triangles: indices.as_chunks::<3>().0.to_vec(),
            points,
            rest: Vec::new(),
        };
        out.rest = out.facing(positions, same.len());
        Some(out)
    }

    /// Combien de sommets a cette forme.
    pub fn count(&self) -> usize {
        self.positions.len()
    }

    pub fn shifts(&self) -> &[Shift] {
        &self.shifts
    }

    /// Vers où regarde la surface en chaque point, quand les sommets sont là.
    fn facing(&self, positions: &[[f32; 3]], points: usize) -> Vec<Vec3> {
        let mut sums = vec![Vec3::ZERO; points];
        for tri in &self.triangles {
            let [a, b, c] = tri.map(|i| Vec3::from(positions[i as usize]));
            // Le produit vectoriel pondère chaque face par sa surface.
            let face = (b - a).cross(c - a);
            for &i in tri {
                sums[self.points[i as usize] as usize] += face;
            }
        }
        for n in &mut sums {
            *n = n.normalize_or_zero();
        }
        sums
    }

    /// Où est chaque sommet, et vers où il regarde, quand les déplacements ont ces parts.
    pub fn moved(&self, weights: &[f32], mut put: impl FnMut(usize, [f32; 3], [f32; 3])) {
        let mut positions = self.positions.clone();
        for shift in &self.shifts {
            let k = weights.get(usize::from(shift.name)).copied().unwrap_or(0.0);
            if k > 0.0 {
                for (&at, by) in shift.at.iter().zip(&shift.by) {
                    let p = &mut positions[at as usize];
                    *p = [p[0] + by[0] * k, p[1] + by[1] * k, p[2] + by[2] * k];
                }
            }
        }
        // Les normales du fichier sont plus fines que celles de nos triangles : on ne leur ajoute que ce
        // qui a changé.
        let facing = self.facing(&positions, self.rest.len());
        for (i, position) in positions.into_iter().enumerate() {
            let point = self.points[i] as usize;
            let (own, before) = (Vec3::from(self.normals[i]), self.rest[point]);
            let turned = (facing[point] - before) * own.dot(before).signum();
            put(i, position, (own + turned).normalize_or(own).to_array());
        }
    }

    pub fn bytes(&self) -> u64 {
        let shifts: usize = self.shifts.iter().map(|s| 26 + s.at.len() * 16).sum();
        let own = self.positions.len() * 28 + self.triangles.len() * 12 + self.rest.len() * 12;
        (shifts + own) as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|n| n.to_string()).collect()
    }

    fn shown(face: &Face, show: &Show) -> Vec<(String, f32)> {
        let weights = face.weights(show).unwrap_or_default();
        (face.names.iter().cloned().zip(weights))
            .filter(|(_, w)| *w > 0.0)
            .collect()
    }

    fn mood(m: Mood) -> Show {
        let mut show = Show::default();
        show.moods[m as usize] = 1.0;
        show
    }

    #[test]
    fn moods_have_names_that_read_back() {
        for (i, m) in Mood::ALL.into_iter().enumerate() {
            assert_eq!((m as usize, Mood::parse(m.id())), (i, Some(m)));
        }
        assert_eq!(Mood::parse("calme"), None);
    }

    #[test]
    fn every_dose_can_be_read() {
        // Chaque logiciel connu : tous ses noms sont trouvés, et chaque dosage est entier.
        for (n, book) in BOOKS.iter().enumerate() {
            let doses = || {
                (book.moods.iter())
                    .chain(&book.mouths)
                    .chain([&book.lids])
                    .chain(&book.looks)
            };
            let mut known = HashMap::new();
            for text in doses() {
                let parts: Vec<&str> = text.split_whitespace().collect();
                assert!(parts.len().is_multiple_of(2), "{n} : {text}");
                for pair in parts.chunks(2) {
                    let force: f32 = pair[1].parse().expect(text);
                    assert!((1.0..=100.0).contains(&force), "{n} : {text}");
                    for name in pair[0].split('|') {
                        for side in ["-left", "-right"] {
                            let at = known.len() as u16;
                            known.entry(key(&name.replace('*', side))).or_insert(at);
                        }
                    }
                }
            }
            for text in doses().filter(|t| !t.is_empty()) {
                assert!((dose(text, &known).1 - 1.0).abs() < 1e-6, "{n} : {text}");
            }
        }
    }

    #[test]
    fn faces_of_every_tool_are_recognized() {
        // Ready Player Me : ARKit et les sons d'Oculus. Le suffixe change selon l'exportateur.
        for arkit in [
            [
                "mouthSmileLeft",
                "mouthSmileRight",
                "eyeBlinkLeft",
                "eyeBlinkRight",
                "jawOpen",
            ],
            [
                "mouthSmile_L",
                "mouthSmile_R",
                "eyeBlink_L",
                "eyeBlink_R",
                "jawOpen",
            ],
            [
                "Tete.MouthSmileLeft",
                "Tete.MouthSmileRight",
                "Tete.EyeBlinkLeft",
                "Tete.EyeBlinkRight",
                "Tete.JawOpen",
            ],
        ] {
            let mut all = names(&arkit);
            all.extend(names(&["tongueOut", "viseme_aa", "viseme_PP"]));
            let (face, slots) = Face::find(&all).expect("ARKit");
            assert!(
                face.shows(Mood::Joy) && face.talks() && face.blinks(),
                "{arkit:?}"
            );
            // La colère demande des sourcils : ce visage n'en a pas.
            assert!(!face.shows(Mood::Angry));
            // Ce qui ne sert pas n'est pas gardé.
            assert_eq!(slots[5], None);
            assert_eq!(slots.iter().flatten().count(), face.names.len());
            let mut a = Show::default();
            a.mouths[Mouth::A as usize] = 1.0;
            assert_eq!(shown(&face, &a), [("viseme_aa".to_string(), 1.0)]);
        }
        let vroid = names(&[
            "Face.M_F00_000_Fcl_ALL_Joy",
            "Fcl_ALL_Fun",
            "Fcl_EYE_Close",
            "Fcl_MTH_A",
        ]);
        let (face, _) = Face::find(&vroid).expect("VRoid");
        assert_eq!(shown(&face, &mood(Mood::Joy))[0].0, "Fcl_ALL_Fun");
        assert_eq!(shown(&face, &mood(Mood::Laugh))[0].0, vroid[0]);
        assert!(face.talks() && face.blinks());
        let (face, _) = Face::find(&names(&["Blink_L", "Blink_R", "MouthOpen"])).expect("simple");
        assert!(face.talks() && face.blinks() && !face.shows(Mood::Joy));
        assert_eq!(Face::find(&names(&["Key 1", "gonfle", ""])), None);
        assert_eq!(Face::find(&[]), None);
    }

    fn forge() -> Face {
        let units = "mouth-corner-puller mouth-part-later mouth-open mouth-retraction \
             mouth-compression mouth-depression mouth-upward-retraction mouth-pursing \
             mouth-protusion eye-left-slit eye-right-slit eye-left-closure eye-right-closure \
             eye-left-opened-up eye-right-opened-up eyebrows-left-up eyebrows-right-up \
             eyebrows-left-inner-up eyebrows-right-inner-up eyebrows-left-extern-up \
             eyebrows-right-extern-up eyebrows-left-down eyebrows-right-down nose-left-elevation \
             nose-right-elevation nose-compression";
        let all: Vec<&str> = units.split_whitespace().collect();
        Face::find(&names(&all)).expect("MakeHuman").0
    }

    #[test]
    fn talking_frees_the_mouth_and_blinking_wins_over_the_eyes() {
        let face = forge();
        assert_eq!(face.names.len(), 25, "le nez pincé ne sert à rien");
        assert!(Mood::ALL.into_iter().all(|m| face.shows(m)));
        let of = |show: &Show, name: &str| {
            (shown(&face, show).iter().find(|s| s.0 == name)).map_or(0.0, |s| s.1)
        };
        let mut show = mood(Mood::Joy);
        let smile = of(&show, "mouth-corner-puller");
        let brow = of(&show, "eyebrows-left-up");
        show.talk = 1.0;
        assert!((of(&show, "mouth-corner-puller") - 0.45 * smile).abs() < 1e-6);
        assert_eq!(of(&show, "eyebrows-left-up"), brow);
        assert!(of(&show, "eye-left-slit") > 0.2);
        show.lids = 1.0;
        assert_eq!(of(&show, "eye-left-slit"), 0.0);
        assert_eq!(of(&show, "eye-right-closure"), 1.0);
        // Au repos, rien à calculer.
        assert_eq!(face.weights(&Show::default()), None);
        // Tout à la fois ne dépasse jamais la mesure.
        let all = Show {
            moods: [1.0; MOODS],
            mouths: [1.0; MOUTHS],
            talk: 0.0,
            lids: 0.5,
            look: [1.0, -1.0],
        };
        let weights = face.weights(&all).unwrap();
        assert!(weights.iter().all(|w| (0.0..=1.0).contains(w)));
    }

    /// Un carré de quatre petits carrés, coupé au milieu (deux sommets au même endroit).
    fn sheet() -> (Vec<[f32; 3]>, Vec<[f32; 3]>, Vec<u32>) {
        let mut positions = Vec::new();
        for (x0, x1) in [(0.0, 1.0), (1.0, 2.0)] {
            for y in 0..3 {
                positions.extend([[x0, y as f32, 0.0], [x1, y as f32, 0.0]]);
            }
        }
        let mut indices = Vec::new();
        for half in [0u32, 6] {
            for y in [0, 2] {
                let a = half + y;
                indices.extend([a, a + 1, a + 3, a, a + 3, a + 2]);
            }
        }
        (positions, vec![[0.0, 0.0, 1.0]; 12], indices)
    }

    #[test]
    fn the_skin_moves_and_the_light_follows() {
        let (positions, normals, indices) = sheet();
        // Le milieu (sommets 3 et 8, au même endroit) avance d'une unité.
        let shift = Shift {
            name: 1,
            at: vec![3, 8],
            by: vec![[0.0, 0.0, 1.0]; 2],
        };
        let morph = Morph::new(&positions, &normals, &indices, vec![shift.clone()]).unwrap();
        let at = |weights: &[f32]| {
            let mut out = vec![([0.0; 3], [0.0; 3]); 12];
            morph.moved(weights, |i, p, n| out[i] = (p, n));
            out
        };
        // Au repos (ou sans part connue), exactement la forme du fichier.
        for still in [&[][..], &[1.0, 0.0]] {
            for (i, (p, n)) in at(still).into_iter().enumerate() {
                assert_eq!((p, n), (positions[i], normals[i]));
            }
        }
        let half = at(&[0.0, 0.5]);
        assert_eq!(half[3].0, [1.0, 1.0, 0.5]);
        // Pas de coupure de lumière là où l'image est coupée.
        assert!((Vec3::from(half[3].1) - Vec3::from(half[8].1)).length() < 1e-6);
        // De part et d'autre, la surface penche de chaque côté.
        assert!(half[2].1[0] < -0.1 && half[9].1[0] > 0.1, "{half:?}");
        assert!(
            half.iter()
                .all(|(_, n)| (Vec3::from(*n).length() - 1.0).abs() < 1e-5)
        );

        // Des listes qui ne vont pas ensemble.
        let odd = |s: Shift| Morph::new(&positions, &normals, &indices, vec![s]);
        assert!(
            odd(Shift {
                at: vec![99],
                ..shift.clone()
            })
            .is_none()
        );
        assert!(
            odd(Shift {
                by: vec![],
                ..shift.clone()
            })
            .is_none()
        );
        assert!(Morph::new(&positions, &normals, &indices, vec![]).is_none());
        assert!(Morph::new(&positions, &normals[1..], &indices, vec![shift]).is_none());
    }
}
