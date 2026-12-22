//! Les matières vivantes (14k-3) : de quoi un objet a l'air d'être fait (eau, lave, hologramme,
//! métal). Une matière est une **donnée** : un nom pris dans une liste fermée et trois réglages
//! entiers de 0 à 100. Elle ne contient jamais de code. Une matière faite soi-même désigne une
//! recette de la scène ([`crate::recipe`]) par son numéro.

use crate::recipe::MAX_RECIPES;

/// Un réglage va de 0 à 100.
pub const MAX_SETTING: u8 = 100;

/// De quoi l'objet est fait.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum MatterKind {
    /// Réglages : vagues, transparence, mouvement.
    Water,
    /// Réglages : chaleur, taille des plaques, mouvement.
    Lava,
    /// Réglages : lignes, transparence, mouvement.
    Hologram,
    /// Réglages : poli, brossage, rouille.
    Metal,
    /// Une matière faite soi-même : le numéro de sa recette. Réglages : A, B, mouvement.
    Custom(u8),
}

impl MatterKind {
    /// Les matières prêtes à l'emploi.
    pub const ALL: [MatterKind; 4] = [
        MatterKind::Water,
        MatterKind::Lava,
        MatterKind::Hologram,
        MatterKind::Metal,
    ];

    /// Le nom court utilisé dans les fichiers et par la page.
    pub fn id(self) -> &'static str {
        match self {
            MatterKind::Water => "water",
            MatterKind::Lava => "lava",
            MatterKind::Hologram => "hologram",
            MatterKind::Metal => "metal",
            MatterKind::Custom(_) => "custom",
        }
    }

    /// Une matière prête à l'emploi, d'après son nom. (Une matière faite soi-même a aussi besoin
    /// du numéro de sa recette.)
    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.id() == id)
    }

    /// Voit-on à travers ? Ces objets sont dessinés après les autres, du plus loin au plus près,
    /// et ne font pas d'ombre. Pour une matière faite soi-même, c'est sa recette qui le dit
    /// ([`crate::recipe::Recipe::see_through`]).
    pub fn see_through(self) -> bool {
        matches!(self, MatterKind::Water | MatterKind::Hologram)
    }

    /// La matière bouge-t-elle toute seule ? Son troisième réglage est alors sa vitesse.
    pub fn moves(self) -> bool {
        self != MatterKind::Metal
    }
}

/// Une matière et ses trois réglages, de 0 à [`MAX_SETTING`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Matter {
    pub kind: MatterKind,
    pub settings: [u8; 3],
}

impl Matter {
    /// Une matière dont les réglages sont dans les bornes, sinon rien.
    pub fn new(kind: MatterKind, settings: [u8; 3]) -> Option<Self> {
        let matter = Self { kind, settings };
        matter.is_valid().then_some(matter)
    }

    pub fn is_valid(&self) -> bool {
        let known = match self.kind {
            MatterKind::Custom(recipe) => (1..=MAX_RECIPES).contains(&usize::from(recipe)),
            _ => true,
        };
        known && self.settings.iter().all(|&s| s <= MAX_SETTING)
    }

    /// Les réglages, de 0 à 1.
    pub fn amounts(&self) -> [f32; 3] {
        self.settings
            .map(|s| f32::from(s.min(MAX_SETTING)) / f32::from(MAX_SETTING))
    }

    /// Où en est le mouvement de la matière à l'instant `time` (en secondes) : à 50 %, le temps
    /// réel ; à 0, la matière est figée. Repart de zéro toutes les heures : au-delà, la carte
    /// graphique perdrait en finesse.
    pub fn phase(&self, time: f64) -> f32 {
        if !self.kind.moves() || !time.is_finite() {
            return 0.0;
        }
        let speed = f64::from(self.settings[2].min(MAX_SETTING)) / 50.0;
        (time * speed).rem_euclid(3600.0) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_matter_comes_from_the_closed_list_and_stays_in_bounds() {
        for kind in MatterKind::ALL {
            assert_eq!(MatterKind::parse(kind.id()), Some(kind));
            assert!(Matter::new(kind, [0, 50, 100]).is_some());
            assert!(Matter::new(kind, [0, 101, 0]).is_none());
        }
        for (recipe, ok) in [(0, false), (1, true), (8, true), (9, false)] {
            let made = Matter::new(MatterKind::Custom(recipe), [0, 0, 0]);
            assert_eq!(made.is_some(), ok, "{recipe}");
        }
        assert_eq!(MatterKind::parse("custom"), None);
        assert_eq!(MatterKind::parse("Water"), None);
        assert_eq!(MatterKind::parse("fn main() {}"), None);
    }

    #[test]
    fn the_motion_follows_its_speed_and_stops_at_zero() {
        let water = |speed| Matter::new(MatterKind::Water, [50, 50, speed]).unwrap();
        assert_eq!(water(50).phase(2.0), 2.0);
        assert_eq!(water(100).phase(2.0), 4.0);
        assert_eq!(water(0).phase(1234.5), 0.0);
        // Des heures de jeu ne font pas perdre la finesse, un temps impossible ne casse rien.
        assert!(water(100).phase(1e7) < 3600.0);
        assert_eq!(water(50).phase(f64::NAN), 0.0);
        // Le métal ne bouge pas : son troisième réglage est la rouille.
        let metal = Matter::new(MatterKind::Metal, [80, 0, 60]).unwrap();
        assert_eq!(metal.phase(10.0), 0.0);
        assert_eq!(metal.amounts(), [0.8, 0.0, 0.6]);
    }
}
