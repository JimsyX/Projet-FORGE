//! Les règles d'un jeu (14i) : des phrases « Quand … → … » choisies dans des listes.
//!
//! > En clair : une règle dit **quand** (au départ, toutes les 2 secondes, quand le héros touche
//! > une pièce…) et **quoi faire** (la pièce disparaît, le score monte de 1…). Ce sont des
//! > **données**, jamais du code : chaque valeur est vérifiée et bornée ici, puis le moteur les
//! > applique lui-même, en nombres entiers, au même rythme partout. Une règle abîmée est refusée
//! > avec une phrase qui dit laquelle et pourquoi ; rien n'est appliqué à moitié.

use std::collections::BTreeSet;

use engine_core::face::Mood;
use glam::IVec3;

use crate::editor::{
    BodyKind, MAX_ASSET_KEY, MAX_GROUP_CHARS, MAX_POSITION_MM, Object, ObjectId, SceneDoc,
};
use crate::{Angle, Gesture};

/// Au plus tant de règles dans un jeu.
pub const MAX_RULES: usize = 200;
/// Au plus tant d'actions par règle.
pub const MAX_ACTIONS: usize = 8;
/// Au plus tant de compteurs (score, vies, temps…), numérotés de 1 à 16.
pub const MAX_COUNTERS: usize = 16;
/// Longueur maximale du nom d'un compteur, en caractères.
pub const MAX_COUNTER_NAME_CHARS: usize = 30;
/// Longueur maximale d'un texte affiché, en caractères.
pub const MAX_TEXT_CHARS: usize = 120;
/// Une minuterie va de 0,1 s…
pub const MIN_TIMER_MS: u32 = 100;
/// … à une heure.
pub const MAX_TIMER_MS: u32 = 3_600_000;
/// Vitesse du héros : de 10 cm/s…
pub const MIN_HERO_SPEED: i32 = 100;
/// … à 20 m/s.
pub const MAX_HERO_SPEED: i32 = 20_000;
/// Vitesse d'un objet qui avance : au plus 50 m/s sur chaque axe.
pub const MAX_VELOCITY: i32 = 50_000;
/// Vitesse de rotation : au plus 10 tours par seconde.
pub const MAX_SPIN: i32 = 3_600;
/// Un compteur reste entre moins et plus un milliard.
pub const MAX_COUNT: i64 = 1_000_000_000;
/// La gravité va jusqu'à 50 m/s² (cinq fois celle de la Terre), en mm/s².
pub const MAX_GRAVITY: i32 = 50_000;
/// La gravité de la Terre, en mm/s².
pub const EARTH_GRAVITY: i32 = 9_810;
/// Au plus tant d'objets mobiles quand la physique est allumée : un téléphone reste fluide.
pub const MAX_MOBILE: usize = 300;
/// Un saut va de 1 cm…
pub const MIN_JUMP_MM: i32 = 10;
/// … à 10 m de haut.
pub const MAX_JUMP_MM: i32 = 10_000;
/// Une poursuite, une fuite ou un aller-retour (14p) va de 10 cm/s…
pub const MIN_PACE: i32 = 100;
/// … à 20 m/s, comme le héros.
pub const MAX_PACE: i32 = 20_000;
/// On ne poursuit (ou ne fuit) qu'à moins de cette distance : de 10 cm…
pub const MIN_RANGE_MM: i32 = 100;
/// … à 1 km. Zéro : à toute distance.
pub const MAX_RANGE_MM: i32 = 1_000_000;
/// Avec la physique, au plus tant d'objets qui marchent d'eux-mêmes : un téléphone reste fluide.
pub const MAX_WALKERS: usize = 60;
/// Au plus tant de « seulement si… » par règle (14p-2).
pub const MAX_CONDITIONS: usize = 3;
/// « Une chance sur … » va jusqu'à une sur mille.
pub const MAX_ODDS: u32 = 1_000;
/// Au plus tant de copies d'un modèle à la fois.
pub const MAX_ALIVE: u32 = 50;
/// Au plus tant de copies en réserve dans un jeu, tous modèles compris.
pub const MAX_COPIES: usize = 300;

/// Tout ce qu'il faut pour jouer une scène : le héros (facultatif), les compteurs, les règles et
/// la physique (facultative, 14j).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PlaySetup {
    pub hero: Option<Hero>,
    pub counters: Vec<Counter>,
    pub rules: Vec<Rule>,
    pub physics: Option<Physics>,
    /// Le hasard (14p-2) : `None`, différent à chaque partie ; sinon, toujours le même tirage.
    pub seed: Option<u32>,
    /// D'où l'on regarde le jeu (14p-3). De côté, le héros reste sur son chemin : il ne va ni vers
    /// le fond, ni vers l'avant.
    pub angle: Angle,
    /// Les personnages bougent (14p-4) : leurs jambes, leurs bras, leurs roues suivent ce qu'ils font.
    pub lively: bool,
    /// Comment on marche (14q-4). `None` : comme dans les jeux d'avant.
    pub gait: Option<Gait>,
}

/// Marcher juste (14q-4) : les escaliers et les pentes se montent et se descendent, les pieds se posent
/// sans glisser, une plateforme porte toujours. Reste à choisir comment le héros part et s'arrête.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gait {
    /// Il prend son élan et s'arrête en douceur, comme quelqu'un de vrai.
    Smooth,
    /// Il part et s'arrête d'un coup, au doigt près : pour les jeux de plateforme.
    Quick,
}

impl Gait {
    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "smooth" => Self::Smooth,
            "quick" => Self::Quick,
            _ => return None,
        })
    }
}

/// La physique du jeu (14j) : allumée, chaque objet suit son corps (fixe, mobile, fantôme).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Physics {
    /// Vers le bas, en mm/s² (0 : rien ne tombe).
    pub gravity: i32,
}

/// L'objet que le joueur dirige (flèches, ZQSD ou croix à l'écran).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hero {
    pub object: ObjectId,
    /// En millimètres par seconde.
    pub speed: i32,
    /// Il se tourne vers où il va (14p) ; sinon, il garde son angle.
    pub turn: bool,
}

/// Un compteur : le score, des vies, des clés…
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Counter {
    /// De 1 à 16, unique.
    pub id: u8,
    pub name: String,
    /// Valeur au départ.
    pub start: i64,
    /// Affiché pendant la partie.
    pub shown: bool,
}

/// Une règle : un déclencheur, ce qu'il faut en plus, et ses actions, faites dans l'ordre.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub when: When,
    /// « Seulement si… » (14p-2) : tout doit être vrai quand la règle se déclenche.
    pub only: Vec<Condition>,
    pub actions: Vec<Action>,
}

/// Les objets visés par une règle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// Un objet précis.
    Object(ObjectId),
    /// Tous les objets d'un groupe (« les pièces »).
    Group(String),
    /// Le héros.
    Hero,
    /// « Celui-ci » : l'objet touché ou tapé qui a déclenché la règle.
    It,
}

/// Comparaison d'un compteur avec une valeur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compare {
    AtLeast,
    Equal,
    AtMost,
}

impl Compare {
    pub fn test(self, value: i64, with: i64) -> bool {
        match self {
            Compare::AtLeast => value >= with,
            Compare::Equal => value == with,
            Compare::AtMost => value <= with,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Compare::AtLeast => "atLeast",
            Compare::Equal => "equal",
            Compare::AtMost => "atMost",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "atLeast" => Compare::AtLeast,
            "equal" => Compare::Equal,
            "atMost" => Compare::AtMost,
            _ => return None,
        })
    }
}

/// Ce qu'il faut en plus pour qu'une règle s'applique (14p-2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Condition {
    /// Ce compteur remplit la condition à ce moment-là.
    Counter {
        counter: u8,
        cmp: Compare,
        value: i64,
    },
    /// Une chance sur `of`, tirée à chaque fois.
    Chance { of: u32 },
}

/// Quand une règle se déclenche.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum When {
    /// Au départ de la partie (et à chaque « recommencer »).
    Start,
    /// Toutes les `ms` millisecondes ; avec `to` (14p-2), un temps tiré au sort entre les deux, à
    /// chaque fois.
    Every { ms: u32, to: Option<u32> },
    /// Une seule fois, `ms` millisecondes après le départ.
    After { ms: u32 },
    /// Quand le joueur appuie sur le bouton d'action (espace, ou le bouton à l'écran).
    Button,
    /// Quand le joueur touche du doigt (ou clique) un de ces objets : « celui-ci » est cet objet.
    Tap { target: Target },
    /// Quand un objet de `a` se met à toucher un objet de `b` : « celui-ci » est l'objet de `b`.
    Touch { a: Target, b: Target },
    /// Quand le héros retombe sur l'un de ces objets (14p-3), par le dessus : « celui-ci » est cet
    /// objet. Pour eux, « quand … touche … » ne se déclenche alors pas : sauter sur un ennemi n'est
    /// pas le toucher.
    Land { target: Target },
    /// Quand le compteur se met à remplir la condition (une fois, jusqu'à ce qu'elle cesse).
    Counter {
        counter: u8,
        cmp: Compare,
        value: i64,
    },
}

impl When {
    /// Parmi quels objets est « celui-ci » ; `None` : cette règle ne peut pas le dire.
    fn it(&self) -> Option<&Target> {
        match self {
            When::Tap { target: t } | When::Touch { b: t, .. } | When::Land { target: t } => {
                Some(t)
            }
            _ => None,
        }
    }
}

/// Que fait-on d'un compteur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CountOp {
    /// Ajoute la valeur (négative : retire).
    Add,
    /// Met le compteur à cette valeur.
    Set,
}

/// Une action d'une règle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Hide(Target),
    Show(Target),
    /// Avance à cette vitesse (mm/s, sur chaque axe) jusqu'à nouvel ordre ; zéro : s'arrête.
    Move {
        target: Target,
        velocity: IVec3,
    },
    /// Tourne sur lui-même à cette vitesse (degrés par seconde) ; zéro : s'arrête.
    Spin {
        target: Target,
        speed: i32,
    },
    /// Revient à sa place et à son angle de départ, ou là où il doit reprendre.
    Return(Target),
    /// Il reprendra d'ici (14p-3) : « remettre à sa place » le ramènera là où est `at` (sur lui, s'il
    /// est plein), jusqu'à ce que la partie recommence.
    Resume {
        target: Target,
        /// Le héros, un objet précis ou « celui-ci » : jamais un groupe.
        at: Target,
    },
    Color {
        target: Target,
        color: [u8; 3],
    },
    Count {
        counter: u8,
        op: CountOp,
        value: i64,
    },
    /// Affiche un texte pendant `ms` millisecondes (0 : jusqu'au prochain).
    Say {
        text: String,
        ms: u32,
        /// Qui le dit (14q-2) : le texte vient au-dessus de lui, et sa bouche bouge s'il a un visage.
        who: Option<Target>,
        /// Sa voix enregistrée (la clé d'un son du jeu) : on l'entend, et la bouche la suit.
        voice: Option<String>,
    },
    /// Fin de partie, gagnée ou perdue, avec un texte.
    End {
        win: bool,
        text: String,
    },
    /// La partie repart du début.
    Restart,
    /// Saute de cette hauteur, en millimètres (14j) : le héros seulement s'il est posé (ou s'il vient
    /// de retomber sur ce qui a déclenché la règle, 14p-3), un objet mobile à tout moment ; les
    /// autres objets ne sautent pas.
    Jump {
        target: Target,
        height: i32,
    },
    /// Joue ce son (14j, la clé de son fichier dans le jeu), depuis chacun de ces objets (on
    /// l'entend du côté où il est) ; sans objet, il s'entend partout pareil.
    Sound {
        sound: String,
        at: Option<Target>,
    },
    /// Lance cette musique de fond, en boucle (une seule à la fois) ; `None` : l'arrête.
    Music(Option<String>),
    /// Va vers `goal` (14p), ou s'en éloigne (`away`), à cette vitesse (mm/s), jusqu'à nouvel
    /// ordre. Tout droit : il longe les murs, mais ne cherche pas son chemin.
    Follow {
        target: Target,
        /// Le héros, un objet précis ou « celui-ci » : jamais un groupe.
        goal: Target,
        speed: i32,
        away: bool,
        /// Seulement à moins de cette distance (en mm) ; 0 : toujours.
        range: i32,
        /// Il se tourne vers où il va.
        turn: bool,
    },
    /// Va de sa place de départ jusqu'à `by` plus loin (en mm), revient, et recommence (14p).
    Patrol {
        target: Target,
        by: IVec3,
        speed: i32,
        turn: bool,
    },
    /// Fait apparaître une copie (14p-2). L'objet copié est un **modèle** : on ne voit que ses
    /// copies, qui suivent ses règles.
    Spawn {
        /// Un objet, ou un groupe (l'un de ses objets est tiré au sort) : jamais le héros.
        what: Target,
        /// Où : un objet, ou l'un des objets d'un groupe.
        at: Target,
        /// Quelque part sur lui, au hasard ; sinon, exactement à sa place.
        spread: bool,
        /// La vitesse de départ (mm/s) ; zéro : la copie suit les ordres donnés à son modèle.
        velocity: IVec3,
        /// Au plus tant de copies à la fois : au-delà, rien n'apparaît.
        most: u32,
    },
    /// Fait un geste (14p-4) : on le voit, la partie n'en est pas changée.
    Gesture {
        target: Target,
        gesture: Gesture,
    },
    /// Exprime une humeur (14q-2) ; `None` : le calme. On le voit, la partie n'en est pas changée.
    Feel {
        target: Target,
        mood: Option<Mood>,
        /// Pendant tant de millisecondes, puis il reprend son expression de départ ; 0 : jusqu'à nouvel
        /// ordre.
        ms: u32,
    },
}

/// Ce qui ne va pas dans les règles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuleProblem {
    TooManyRules,
    TooManyActions,
    NoAction,
    TooManyCounters,
    BadCounter,
    DuplicateCounter,
    UnknownCounter,
    UnknownObject,
    BadGroup,
    UnknownGroup,
    BadHero,
    NoHero,
    ItOutsideTrigger,
    BadTimer,
    BadVelocity,
    BadSpin,
    BadValue,
    BadText,
    BadGravity,
    TooManyMobile,
    BadJump,
    NoGravity,
    BadSound,
    BadPace,
    BadRange,
    BadGoal,
    BadPath,
    HeroSteered,
    TooManyWalkers,
    TooManyConditions,
    BadChance,
    BadRhythm,
    BadSpawn,
    BadMost,
    TooManyCopies,
    BadPlace,
}

/// Une erreur dans les règles : laquelle (numérotée à partir de 1 pour la page) et pourquoi.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RuleError {
    /// L'indice de la règle en cause (`None` : le héros ou les compteurs).
    pub rule: Option<usize>,
    pub problem: RuleProblem,
}

impl RuleError {
    fn new(rule: Option<usize>, problem: RuleProblem) -> Self {
        Self { rule, problem }
    }

    /// Code stable, traduit par la page.
    pub fn code(self) -> &'static str {
        match self.problem {
            RuleProblem::TooManyRules => "too-many-rules",
            RuleProblem::TooManyActions => "too-many-actions",
            RuleProblem::NoAction => "no-action",
            RuleProblem::TooManyCounters => "too-many-counters",
            RuleProblem::BadCounter => "invalid-counter",
            RuleProblem::DuplicateCounter => "duplicate-counter",
            RuleProblem::UnknownCounter => "unknown-counter",
            RuleProblem::UnknownObject => "unknown-object",
            RuleProblem::BadGroup => "invalid-group",
            RuleProblem::UnknownGroup => "unknown-group",
            RuleProblem::BadHero => "invalid-hero",
            RuleProblem::NoHero => "no-hero",
            RuleProblem::ItOutsideTrigger => "it-outside-trigger",
            RuleProblem::BadTimer => "invalid-timer",
            RuleProblem::BadVelocity => "invalid-velocity",
            RuleProblem::BadSpin => "invalid-spin",
            RuleProblem::BadValue => "invalid-value",
            RuleProblem::BadText => "invalid-text",
            RuleProblem::BadGravity => "invalid-gravity",
            RuleProblem::TooManyMobile => "too-many-mobile",
            RuleProblem::BadJump => "invalid-jump",
            RuleProblem::NoGravity => "no-gravity",
            RuleProblem::BadSound => "invalid-sound",
            RuleProblem::BadPace => "invalid-pace",
            RuleProblem::BadRange => "invalid-range",
            RuleProblem::BadGoal => "invalid-goal",
            RuleProblem::BadPath => "invalid-path",
            RuleProblem::HeroSteered => "hero-steered",
            RuleProblem::TooManyWalkers => "too-many-walkers",
            RuleProblem::TooManyConditions => "too-many-conditions",
            RuleProblem::BadChance => "invalid-chance",
            RuleProblem::BadRhythm => "invalid-rhythm",
            RuleProblem::BadSpawn => "invalid-spawn",
            RuleProblem::BadMost => "invalid-most",
            RuleProblem::TooManyCopies => "too-many-copies",
            RuleProblem::BadPlace => "invalid-place",
        }
    }
}

impl std::fmt::Display for RuleError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if let Some(rule) = self.rule {
            write!(f, "Règle {} : ", rule + 1)?;
        }
        f.write_str(match self.problem {
            RuleProblem::TooManyRules => "Un jeu a au plus 200 règles.",
            RuleProblem::TooManyActions => "Une règle a au plus 8 actions.",
            RuleProblem::NoAction => "Cette règle ne fait rien : ajoutez-lui une action.",
            RuleProblem::TooManyCounters => "Un jeu a au plus 16 compteurs.",
            RuleProblem::BadCounter => {
                "Un compteur doit avoir un numéro de 1 à 16, un nom (30 caractères au plus) et \
                 une valeur de départ entre moins et plus un milliard."
            }
            RuleProblem::DuplicateCounter => "Deux compteurs ont le même numéro.",
            RuleProblem::UnknownCounter => "Ce compteur n'existe pas.",
            RuleProblem::UnknownObject => "Cet objet n'est plus dans la scène.",
            RuleProblem::BadGroup => "Le nom du groupe n'est pas valable.",
            RuleProblem::UnknownGroup => "Aucun objet de la scène n'est dans ce groupe.",
            RuleProblem::BadHero => {
                "Le héros doit être un objet de la scène, avec une vitesse de 0,1 à 20 m/s."
            }
            RuleProblem::NoHero => "Cette règle parle du héros, mais le jeu n'en a pas.",
            RuleProblem::ItOutsideTrigger => {
                "« Celui-ci » ne se dit que dans une règle « quand … touche … », « quand on \
                 touche … » ou « quand le héros tombe sur … »."
            }
            RuleProblem::BadTimer => "Une durée va de 0,1 seconde à une heure.",
            RuleProblem::BadVelocity => "Une vitesse va jusqu'à 50 m/s sur chaque axe.",
            RuleProblem::BadSpin => "Une rotation va jusqu'à 10 tours par seconde.",
            RuleProblem::BadValue => "Une valeur va de moins à plus un milliard.",
            RuleProblem::BadText => {
                "Un texte a au plus 120 caractères, sans retour à la ligne ni caractère de \
                 contrôle."
            }
            RuleProblem::BadGravity => "La gravité va de 0 à 50 m/s².",
            RuleProblem::TooManyMobile => "Un jeu a au plus 300 objets mobiles, copies comprises.",
            RuleProblem::BadJump => "Un saut va de 1 cm à 10 m de haut.",
            RuleProblem::NoGravity => {
                "« Sauter » et « tomber sur » demandent la gravité : allume la physique du jeu, avec \
                 une gravité."
            }
            RuleProblem::BadSound => "Le son choisi n'est pas valable.",
            RuleProblem::BadPace => {
                "Une poursuite, une fuite ou un aller-retour va de 0,1 à 20 m/s."
            }
            RuleProblem::BadRange => "Une distance va de 10 cm à 1 km (ou 0 : toujours).",
            RuleProblem::BadGoal => {
                "On poursuit ou on fuit le héros ou un seul objet, pas un groupe."
            }
            RuleProblem::BadPath => {
                "Un aller-retour doit aller quelque part, à 500 m au plus sur chaque axe."
            }
            RuleProblem::HeroSteered => {
                "Le héros suit le joueur : il ne peut ni poursuivre, ni fuir, ni faire des \
                 allers-retours tout seul."
            }
            RuleProblem::TooManyWalkers => {
                "Avec la physique, au plus 60 objets peuvent poursuivre ou fuir, copies comprises."
            }
            RuleProblem::TooManyConditions => "Une règle a au plus 3 « seulement si »."
            ,
            RuleProblem::BadChance => "Une chance va d'une sur 2 à une sur 1 000.",
            RuleProblem::BadRhythm => {
                "Pour un temps au hasard, le second doit être plus long que le premier."
            }
            RuleProblem::BadSpawn => {
                "On fait apparaître un objet ou un groupe d'objets, jamais le héros ni « celui-ci »."
            }
            RuleProblem::BadMost => "On garde de 1 à 50 copies à la fois.",
            RuleProblem::TooManyCopies => {
                "Un jeu a au plus 300 copies en réserve : baisse un « au plus … à la fois »."
            }
            RuleProblem::BadPlace => {
                "On reprend à la place du héros ou d'un seul objet, pas d'un groupe."
            }
        })
    }
}

/// Un nom bien formé : pas vide, pas trop long, sans caractère de contrôle ni espace autour.
pub(crate) fn clean_name(name: &str, max: usize) -> bool {
    let chars = name.chars().count();
    chars > 0 && chars <= max && !name.chars().any(char::is_control) && name.trim() == name
}

fn clean_text(text: &str) -> bool {
    text.chars().count() <= MAX_TEXT_CHARS && !text.chars().any(char::is_control)
}

/// Une clé de son : comme celle d'un modèle, de 1 à 64 caractères (chiffres, minuscules, tirets).
pub fn sound_key_ok(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_ASSET_KEY
        && key
            .bytes()
            .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase() || b == b'-')
}

fn timer_ok(ms: u32) -> bool {
    (MIN_TIMER_MS..=MAX_TIMER_MS).contains(&ms)
}

fn value_ok(v: i64) -> bool {
    (-MAX_COUNT..=MAX_COUNT).contains(&v)
}

/// Ce que la vérification connaît de la scène.
struct Check<'a> {
    doc: &'a SceneDoc,
    groups: BTreeSet<&'a str>,
    counters: BTreeSet<u8>,
    hero: Option<ObjectId>,
    gravity: bool,
}

impl Check<'_> {
    fn target(&self, target: &Target, it_allowed: bool) -> Result<(), RuleProblem> {
        match target {
            Target::Object(id) => {
                if self.doc.get(*id).is_none() {
                    return Err(RuleProblem::UnknownObject);
                }
            }
            Target::Group(name) => {
                if !clean_name(name, MAX_GROUP_CHARS) {
                    return Err(RuleProblem::BadGroup);
                }
                if !self.groups.contains(name.as_str()) {
                    return Err(RuleProblem::UnknownGroup);
                }
            }
            Target::Hero => {
                if self.hero.is_none() {
                    return Err(RuleProblem::NoHero);
                }
            }
            Target::It => {
                if !it_allowed {
                    return Err(RuleProblem::ItOutsideTrigger);
                }
            }
        }
        Ok(())
    }

    fn counter(&self, id: u8) -> Result<(), RuleProblem> {
        if self.counters.contains(&id) {
            Ok(())
        } else {
            Err(RuleProblem::UnknownCounter)
        }
    }

    /// Un objet qui se conduit tout seul (14p) : jamais le héros, que le joueur dirige.
    fn steered(&self, target: &Target, it_allowed: bool, speed: i32) -> Result<(), RuleProblem> {
        self.target(target, it_allowed)?;
        let hero = match target {
            Target::Hero => true,
            Target::Object(id) => self.hero == Some(*id),
            Target::Group(_) | Target::It => false,
        };
        if hero {
            Err(RuleProblem::HeroSteered)
        } else if (MIN_PACE..=MAX_PACE).contains(&speed) {
            Ok(())
        } else {
            Err(RuleProblem::BadPace)
        }
    }

    fn when(&self, when: &When) -> Result<(), RuleProblem> {
        match when {
            When::Start | When::Button => Ok(()),
            When::Every { ms, to } => match to {
                _ if !timer_ok(*ms) => Err(RuleProblem::BadTimer),
                Some(to) if !timer_ok(*to) => Err(RuleProblem::BadTimer),
                Some(to) if to <= ms => Err(RuleProblem::BadRhythm),
                _ => Ok(()),
            },
            When::After { ms } => {
                if timer_ok(*ms) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadTimer)
                }
            }
            When::Tap { target } => self.target(target, false),
            When::Touch { a, b } => {
                self.target(a, false)?;
                self.target(b, false)
            }
            When::Land { target } => {
                if self.hero.is_none() {
                    return Err(RuleProblem::NoHero);
                }
                self.target(target, false)?;
                if self.gravity {
                    Ok(())
                } else {
                    Err(RuleProblem::NoGravity)
                }
            }
            When::Counter { counter, value, .. } => {
                self.counter(*counter)?;
                if value_ok(*value) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadValue)
                }
            }
        }
    }

    fn condition(&self, condition: &Condition) -> Result<(), RuleProblem> {
        match condition {
            Condition::Counter { counter, value, .. } => {
                self.counter(*counter)?;
                if value_ok(*value) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadValue)
                }
            }
            Condition::Chance { of } => {
                if (2..=MAX_ODDS).contains(of) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadChance)
                }
            }
        }
    }

    fn velocity(velocity: &IVec3) -> Result<(), RuleProblem> {
        let fast = |v: &i32| v.unsigned_abs() > MAX_VELOCITY.unsigned_abs();
        if velocity.to_array().iter().any(fast) {
            Err(RuleProblem::BadVelocity)
        } else {
            Ok(())
        }
    }

    fn action(&self, action: &Action, it_allowed: bool) -> Result<(), RuleProblem> {
        match action {
            Action::Hide(t) | Action::Show(t) | Action::Return(t) => self.target(t, it_allowed),
            Action::Resume { target, at } => {
                self.target(target, it_allowed)?;
                if matches!(at, Target::Group(_)) {
                    return Err(RuleProblem::BadPlace);
                }
                self.target(at, it_allowed)
            }
            Action::Move { target, velocity } => {
                self.target(target, it_allowed)?;
                Self::velocity(velocity)
            }
            Action::Spin { target, speed } => {
                self.target(target, it_allowed)?;
                if speed.unsigned_abs() <= MAX_SPIN.unsigned_abs() {
                    Ok(())
                } else {
                    Err(RuleProblem::BadSpin)
                }
            }
            Action::Color { target, .. } => self.target(target, it_allowed),
            Action::Count { counter, value, .. } => {
                self.counter(*counter)?;
                if value_ok(*value) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadValue)
                }
            }
            Action::Say {
                text,
                ms,
                who,
                voice,
            } => {
                if let Some(who) = who {
                    self.target(who, it_allowed)?;
                }
                if !clean_text(text) {
                    Err(RuleProblem::BadText)
                } else if *ms != 0 && !timer_ok(*ms) {
                    Err(RuleProblem::BadTimer)
                } else if voice.as_deref().is_some_and(|v| !sound_key_ok(v)) {
                    Err(RuleProblem::BadSound)
                } else {
                    Ok(())
                }
            }
            Action::Feel { target, ms, .. } => {
                self.target(target, it_allowed)?;
                if *ms == 0 || timer_ok(*ms) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadTimer)
                }
            }
            Action::End { text, .. } => {
                if clean_text(text) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadText)
                }
            }
            Action::Restart => Ok(()),
            Action::Sound { sound, at } => {
                if let Some(at) = at {
                    self.target(at, it_allowed)?;
                }
                if sound_key_ok(sound) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadSound)
                }
            }
            Action::Music(sound) => match sound {
                Some(key) if !sound_key_ok(key) => Err(RuleProblem::BadSound),
                _ => Ok(()),
            },
            Action::Jump { target, height } => {
                self.target(target, it_allowed)?;
                if !(MIN_JUMP_MM..=MAX_JUMP_MM).contains(height) {
                    Err(RuleProblem::BadJump)
                } else if !self.gravity {
                    Err(RuleProblem::NoGravity)
                } else {
                    Ok(())
                }
            }
            Action::Follow {
                target,
                goal,
                speed,
                range,
                ..
            } => {
                self.steered(target, it_allowed, *speed)?;
                if matches!(goal, Target::Group(_)) {
                    return Err(RuleProblem::BadGoal);
                }
                self.target(goal, it_allowed)?;
                if *range == 0 || (MIN_RANGE_MM..=MAX_RANGE_MM).contains(range) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadRange)
                }
            }
            Action::Patrol {
                target, by, speed, ..
            } => {
                self.steered(target, it_allowed, *speed)?;
                let far = by
                    .to_array()
                    .iter()
                    .any(|v| v.unsigned_abs() > MAX_POSITION_MM.unsigned_abs());
                if *by == IVec3::ZERO || far {
                    Err(RuleProblem::BadPath)
                } else {
                    Ok(())
                }
            }
            Action::Gesture { target, .. } => self.target(target, it_allowed),
            Action::Spawn {
                what,
                at,
                velocity,
                most,
                ..
            } => {
                let hero = |o: &Object| self.hero == Some(o.id);
                match what {
                    Target::Hero | Target::It => return Err(RuleProblem::BadSpawn),
                    Target::Object(id) if self.hero == Some(*id) => {
                        return Err(RuleProblem::BadSpawn);
                    }
                    Target::Group(name)
                        if self
                            .doc
                            .objects()
                            .iter()
                            .any(|o| hero(o) && o.group == *name) =>
                    {
                        return Err(RuleProblem::BadSpawn);
                    }
                    _ => self.target(what, false)?,
                }
                self.target(at, it_allowed)?;
                Self::velocity(velocity)?;
                if (1..=MAX_ALIVE).contains(most) {
                    Ok(())
                } else {
                    Err(RuleProblem::BadMost)
                }
            }
        }
    }
}

impl PlaySetup {
    /// Vérifie chaque valeur, et que chaque objet, groupe et compteur désigné existe dans la scène.
    pub fn validate(&self, doc: &SceneDoc) -> Result<(), RuleError> {
        let none = |p| RuleError::new(None, p);
        if self.counters.len() > MAX_COUNTERS {
            return Err(none(RuleProblem::TooManyCounters));
        }
        let mut counters = BTreeSet::new();
        for c in &self.counters {
            if !(1..=MAX_COUNTERS as u8).contains(&c.id)
                || !clean_name(&c.name, MAX_COUNTER_NAME_CHARS)
                || !value_ok(c.start)
            {
                return Err(none(RuleProblem::BadCounter));
            }
            if !counters.insert(c.id) {
                return Err(none(RuleProblem::DuplicateCounter));
            }
        }
        if let Some(hero) = &self.hero
            && (doc.get(hero.object).is_none()
                || !(MIN_HERO_SPEED..=MAX_HERO_SPEED).contains(&hero.speed))
        {
            return Err(none(RuleProblem::BadHero));
        }
        if let Some(physics) = &self.physics {
            if !(0..=MAX_GRAVITY).contains(&physics.gravity) {
                return Err(none(RuleProblem::BadGravity));
            }
            if self.in_play(doc, |o| o.body == BodyKind::Mobile) > MAX_MOBILE {
                return Err(none(RuleProblem::TooManyMobile));
            }
        }
        if self.rules.len() > MAX_RULES {
            return Err(none(RuleProblem::TooManyRules));
        }
        let check = Check {
            doc,
            groups: doc
                .objects()
                .iter()
                .filter(|o| !o.group.is_empty())
                .map(|o| o.group.as_str())
                .collect(),
            counters,
            hero: self.hero.map(|h| h.object),
            gravity: self.physics.is_some_and(|p| p.gravity > 0),
        };
        for (i, rule) in self.rules.iter().enumerate() {
            let at = |p| RuleError::new(Some(i), p);
            if rule.actions.is_empty() {
                return Err(at(RuleProblem::NoAction));
            }
            if rule.actions.len() > MAX_ACTIONS {
                return Err(at(RuleProblem::TooManyActions));
            }
            check.when(&rule.when).map_err(at)?;
            if rule.only.len() > MAX_CONDITIONS {
                return Err(at(RuleProblem::TooManyConditions));
            }
            for condition in &rule.only {
                check.condition(condition).map_err(at)?;
            }
            let it_allowed = rule.when.it().is_some();
            for action in &rule.actions {
                check.action(action, it_allowed).map_err(at)?;
            }
        }
        let copies: usize = doc.objects().iter().map(|o| self.copies(o)).sum();
        if copies > MAX_COPIES {
            return Err(none(RuleProblem::TooManyCopies));
        }
        if self.physics.is_some() && self.in_play(doc, |o| self.walks(o)) > MAX_WALKERS {
            return Err(none(RuleProblem::TooManyWalkers));
        }
        Ok(())
    }

    /// Combien de copies de cet objet la partie garde en réserve (14p-2) ; 0 : aucune règle ne le
    /// fait apparaître, il est dans la partie lui-même.
    pub fn copies(&self, object: &Object) -> usize {
        let actions = self.rules.iter().flat_map(|r| &r.actions);
        actions
            .filter_map(|a| match a {
                Action::Spawn { what, most, .. } => match what {
                    Target::Object(id) => (*id == object.id).then_some(*most),
                    Target::Group(name) => (*name == object.group).then_some(*most),
                    Target::Hero | Target::It => None,
                },
                _ => None,
            })
            .max()
            .unwrap_or(0) as usize
    }

    /// Combien d'objets de cette sorte peuvent être dans la partie à la fois : un modèle compte pour
    /// ses copies.
    fn in_play(&self, doc: &SceneDoc, kind: impl Fn(&Object) -> bool) -> usize {
        let objects = doc.objects().iter().filter(|o| kind(o));
        objects.map(|o| self.copies(o).max(1)).sum()
    }

    /// Avec la physique, cet objet marche-t-il comme le héros (14p) ? C'est le cas d'un objet fixe
    /// qu'une règle peut faire poursuivre ou fuir : les murs l'arrêtent, il tombe, il monte les
    /// petites marches. Un objet mobile roule de lui-même, un fantôme vole à travers tout.
    pub fn walks(&self, object: &Object) -> bool {
        self.physics.is_some()
            && object.body == BodyKind::Fixed
            && self.hero.is_none_or(|h| h.object != object.id)
            && self.rules.iter().any(|r| {
                r.actions.iter().any(|a| match a {
                    Action::Follow { target, .. } => r.may_aim(target, object),
                    _ => false,
                })
            })
    }
}

impl Rule {
    /// Cette cible peut-elle désigner cet objet ? « Celui-ci » est un objet du déclencheur.
    fn may_aim(&self, target: &Target, object: &Object) -> bool {
        match target {
            Target::Object(id) => *id == object.id,
            Target::Group(name) => !name.is_empty() && *name == object.group,
            Target::Hero => false,
            Target::It => {
                (self.when.it()).is_some_and(|b| *b != Target::It && self.may_aim(b, object))
            }
        }
    }
}
