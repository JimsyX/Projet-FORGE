//! Le document de scène (14e) : la liste des objets que l'on a placés, en nombres entiers.
//!
//! > En clair : c'est la « recette » de la scène. Chaque objet y a un nom, une forme, une
//! > position en **millimètres**, un angle en **degrés entiers**, des dimensions réelles en
//! > millimètres et une couleur. Des entiers plutôt que des nombres à virgule : la même scène
//! > faite au doigt ou à la souris donne exactement le même document, et il se relit sans
//! > arrondi. Tout est vérifié et borné : un document abîmé est refusé, jamais à moitié chargé.
//!
//! Première version : elle deviendra le format v2 des projets en 14g.

use engine_core::face::Mood;
use engine_core::matter::Matter;
use engine_map::Map;
use glam::{IVec3, Mat4, Quat, Vec3};

/// Au plus tant d'objets dans un document (un téléphone reste fluide).
pub const MAX_OBJECTS: usize = 2_000;
/// Longueur maximale d'un nom, en caractères.
pub const MAX_NAME_CHARS: usize = 60;
/// Longueur maximale du nom d'un groupe (« Pièce », « Ennemi »…), en caractères.
pub const MAX_GROUP_CHARS: usize = 40;
/// Longueur maximale de la clé d'une ressource importée.
pub const MAX_ASSET_KEY: usize = 64;
/// Une position reste à moins de 500 m de l'origine, sur chaque axe.
pub const MAX_POSITION_MM: i32 = 500_000;
/// Un objet mesure au moins 1 cm sur chaque axe…
pub const MIN_SIZE_MM: i32 = 10;
/// … et au plus 100 m.
pub const MAX_SIZE_MM: i32 = 100_000;

/// Un rebond va de 0 (l'objet s'arrête net) à 100 % (il remonte aussi haut qu'il est tombé).
pub const MAX_BOUNCE: u8 = 100;

/// Comment un objet se comporte quand la physique du jeu est allumée (14j). Sans physique, ce
/// réglage ne change rien.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum BodyKind {
    /// Il ne tombe pas et ne se fait pas pousser (un sol, un mur) ; les règles peuvent encore le
    /// faire avancer ou tourner (une plateforme qui bouge).
    #[default]
    Fixed,
    /// Il tombe, rebondit, roule et se fait pousser.
    Mobile,
    /// On le traverse : il ne bloque rien, mais il sent qu'on le touche (une pièce à ramasser).
    Ghost,
}

impl BodyKind {
    /// Le nom court utilisé dans les fichiers et par la page.
    pub fn id(self) -> &'static str {
        match self {
            BodyKind::Fixed => "fixed",
            BodyKind::Mobile => "mobile",
            BodyKind::Ghost => "ghost",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "fixed" => BodyKind::Fixed,
            "mobile" => BodyKind::Mobile,
            "ghost" => BodyKind::Ghost,
            _ => return None,
        })
    }
}

/// Identifiant d'un objet du document, jamais réutilisé dans le même document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ObjectId(pub u32);

/// La forme d'un objet du document.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ObjectKind {
    Cube,
    Sphere,
    Cylinder,
    /// Un carré couché (un tapis, une dalle) : sa hauteur ne compte pas.
    Plane,
    /// Une pente (14q-4) : le bas devant, le haut derrière.
    Ramp,
    /// Un escalier (14q-4), tourné comme la pente. Ses marches font toutes la même hauteur : voir
    /// [`stairs`].
    Stairs,
    /// Un modèle importé (14d), désigné par l'empreinte de son contenu.
    Asset {
        key: String,
    },
}

impl ObjectKind {
    /// Le nom court utilisé dans les fichiers et par la page.
    pub fn id(&self) -> &str {
        match self {
            ObjectKind::Cube => "cube",
            ObjectKind::Sphere => "sphere",
            ObjectKind::Cylinder => "cylinder",
            ObjectKind::Plane => "plane",
            ObjectKind::Ramp => "ramp",
            ObjectKind::Stairs => "stairs",
            ObjectKind::Asset { .. } => "asset",
        }
    }

    /// Une forme de base d'après son nom court (`asset` n'en est pas une).
    pub fn builtin(id: &str) -> Option<Self> {
        Some(match id {
            "cube" => ObjectKind::Cube,
            "sphere" => ObjectKind::Sphere,
            "cylinder" => ObjectKind::Cylinder,
            "plane" => ObjectKind::Plane,
            "ramp" => ObjectKind::Ramp,
            "stairs" => ObjectKind::Stairs,
            _ => return None,
        })
    }

    /// Le nom donné par défaut à un nouvel objet.
    pub fn label(&self) -> &'static str {
        match self {
            ObjectKind::Cube => "Cube",
            ObjectKind::Sphere => "Sphère",
            ObjectKind::Cylinder => "Cylindre",
            ObjectKind::Plane => "Dalle",
            ObjectKind::Ramp => "Pente",
            ObjectKind::Stairs => "Escalier",
            ObjectKind::Asset { .. } => "Modèle",
        }
    }
}

/// Au plus haut, une marche d'escalier (en millimètres) : on la monte sans sauter.
pub const STAIR_MM: i32 = 180;

/// Combien de marches a un escalier de cette hauteur (en millimètres).
pub fn stairs(height: i32) -> i32 {
    ((height + STAIR_MM - 1) / STAIR_MM).max(1)
}

/// La longueur maximale du nom d'un mouvement, en caractères.
pub const MAX_CLIP_CHARS: usize = 100;

/// Ce qui fait bouger un personnage à squelette (14q).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Life {
    /// Les mouvements de son fichier s'il sait marcher, sinon ceux de Forge.
    Auto,
    /// La démarche et les gestes de Forge, pour un corps humain.
    Forge,
    /// Un mouvement de son fichier, en boucle.
    Clip(String),
}

impl Life {
    /// Le texte utilisé dans les fichiers et par la page : `auto`, `forge` ou `clip:Danse`.
    pub fn text(&self) -> String {
        match self {
            Life::Auto => "auto".into(),
            Life::Forge => "forge".into(),
            Life::Clip(name) => format!("clip:{name}"),
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "auto" => Life::Auto,
            "forge" => Life::Forge,
            _ => Life::Clip(text.strip_prefix("clip:")?.into()),
        })
    }

    fn valid(&self) -> bool {
        match self {
            Life::Clip(name) => {
                let chars = name.chars().count();
                (1..=MAX_CLIP_CHARS).contains(&chars) && !name.chars().any(char::is_control)
            }
            _ => true,
        }
    }
}

/// Un objet placé. Sa position est le **centre du dessous** de l'objet : un objet à la hauteur 0
/// est posé sur le sol.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Object {
    pub id: ObjectId,
    pub name: String,
    pub kind: ObjectKind,
    /// En millimètres.
    pub position: IVec3,
    /// Rotation autour de l'axe vertical, en degrés, de 0 à 359.
    pub yaw: i32,
    /// Dimensions réelles (largeur, hauteur, profondeur), en millimètres.
    pub size: IVec3,
    /// Couleur sRGB (comme dans un sélecteur de couleur).
    pub color: [u8; 3],
    /// Le groupe de l'objet (14i), vide s'il n'en a pas : une règle peut viser « toutes les
    /// pièces » d'un coup.
    pub group: String,
    /// Son corps quand la physique est allumée (14j).
    pub body: BodyKind,
    /// Son rebond, en pour cent (14j).
    pub bounce: u8,
    /// Sa matière vivante (14k-3) : eau, lave… Aucune : une surface simple de sa couleur.
    pub matter: Option<Matter>,
    /// Ce qui fait bouger son squelette (14q). Aucun : le modèle est dessiné tel que son fichier le range.
    pub life: Option<Life>,
    /// L'expression de son visage au départ (14q-2). Aucune : calme.
    pub mood: Option<Mood>,
    /// Il cligne des yeux, respire et regarde le héros qui passe tout près (14q-2).
    pub alive: bool,
    /// L'ensemble dont il fait partie : toucher un de ses objets les choisit tous. 0 : aucun.
    pub set: u32,
}

/// Ce qui ne va pas dans un objet ou un document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocError {
    TooManyObjects,
    InvalidName,
    InvalidPosition,
    InvalidSize,
    InvalidAngle,
    InvalidAsset,
    InvalidGroup,
    InvalidBounce,
    InvalidMatter,
    InvalidLife,
    DuplicateId,
    UnknownObject,
}

impl DocError {
    /// Code stable, traduit par la page.
    pub fn code(self) -> &'static str {
        match self {
            DocError::TooManyObjects => "too-many-objects",
            DocError::InvalidName => "invalid-name",
            DocError::InvalidPosition => "invalid-position",
            DocError::InvalidSize => "invalid-size",
            DocError::InvalidAngle => "invalid-angle",
            DocError::InvalidAsset => "invalid-asset",
            DocError::InvalidGroup => "invalid-group",
            DocError::InvalidBounce => "invalid-bounce",
            DocError::InvalidMatter => "invalid-matter",
            DocError::InvalidLife => "invalid-motion",
            DocError::DuplicateId => "duplicate-id",
            DocError::UnknownObject => "unknown-object",
        }
    }
}

impl std::fmt::Display for DocError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            DocError::TooManyObjects => "La scène a déjà le nombre maximal d'objets.",
            DocError::InvalidName => {
                "Le nom est vide, trop long ou contient des caractères de contrôle."
            }
            DocError::InvalidPosition => {
                "La position est hors de la zone permise (500 m autour du centre)."
            }
            DocError::InvalidSize => "Les dimensions doivent aller de 1 cm à 100 m.",
            DocError::InvalidAngle => "L'angle doit aller de 0 à 359 degrés.",
            DocError::InvalidAsset => "La ressource désignée n'est pas valable.",
            DocError::InvalidGroup => {
                "Le nom du groupe est trop long (40 caractères au plus), commence ou finit par une \
                 espace, ou contient des caractères de contrôle."
            }
            DocError::InvalidBounce => "Le rebond va de 0 à 100 %.",
            DocError::InvalidMatter => {
                "La matière est inconnue ou un de ses réglages sort de 0 à 100 %."
            }
            DocError::InvalidLife => "Le mouvement choisi n'est pas valable.",
            DocError::DuplicateId => "Deux objets ont le même identifiant.",
            DocError::UnknownObject => "Cet objet n'existe pas.",
        })
    }
}

impl Object {
    /// Vérifie chaque valeur.
    pub fn validate(&self) -> Result<(), DocError> {
        let chars = self.name.chars().count();
        if chars == 0 || chars > MAX_NAME_CHARS || self.name.chars().any(char::is_control) {
            return Err(DocError::InvalidName);
        }
        if self
            .position
            .to_array()
            .iter()
            .any(|v| v.unsigned_abs() > MAX_POSITION_MM.unsigned_abs())
        {
            return Err(DocError::InvalidPosition);
        }
        if self.size.min_element() < MIN_SIZE_MM || self.size.max_element() > MAX_SIZE_MM {
            return Err(DocError::InvalidSize);
        }
        if !(0..360).contains(&self.yaw) {
            return Err(DocError::InvalidAngle);
        }
        if self.group.chars().count() > MAX_GROUP_CHARS
            || self.group.chars().any(char::is_control)
            || self.group.trim() != self.group
        {
            return Err(DocError::InvalidGroup);
        }
        if self.bounce > MAX_BOUNCE {
            return Err(DocError::InvalidBounce);
        }
        if self.matter.is_some_and(|m| !m.is_valid()) {
            return Err(DocError::InvalidMatter);
        }
        if (self.life.as_ref())
            .is_some_and(|l| !l.valid() || !matches!(self.kind, ObjectKind::Asset { .. }))
        {
            return Err(DocError::InvalidLife);
        }
        if self.life.is_none() && (self.mood.is_some() || self.alive) {
            return Err(DocError::InvalidLife);
        }
        if let ObjectKind::Asset { key } = &self.kind {
            let ok = !key.is_empty()
                && key.len() <= MAX_ASSET_KEY
                && key
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase() || b == b'-');
            if !ok {
                return Err(DocError::InvalidAsset);
            }
        }
        Ok(())
    }

    /// Position en mètres.
    pub fn position_m(&self) -> Vec3 {
        self.position.as_vec3() / 1000.0
    }

    /// Dimensions en mètres.
    pub fn size_m(&self) -> Vec3 {
        self.size.as_vec3() / 1000.0
    }

    pub fn rotation(&self) -> Quat {
        Quat::from_rotation_y((self.yaw as f32).to_radians())
    }

    /// La matrice qui transforme la **boîte unité** de l'objet (de -0,5 à 0,5 en largeur et en
    /// profondeur, de 0 à 1 en hauteur) en sa place dans la scène.
    pub fn placement(&self) -> Mat4 {
        Mat4::from_scale_rotation_translation(self.size_m(), self.rotation(), self.position_m())
    }

    /// Couleur linéaire, pour l'éclairage.
    pub fn linear_color(&self) -> Vec3 {
        Vec3::from(self.color.map(srgb_to_linear))
    }
}

/// Une composante de couleur sRGB (0 à 255) en valeur linéaire (0 à 1).
pub fn srgb_to_linear(c: u8) -> f32 {
    let c = f32::from(c) / 255.0;
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Les objets d'une scène, rangés par identifiant.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SceneDoc {
    objects: Vec<Object>,
    next_id: u32,
    map: Option<Map>,
}

impl SceneDoc {
    pub fn new() -> Self {
        Self::default()
    }

    /// Un document à partir d'objets lus dans un fichier : tout est vérifié, ou rien n'est pris.
    pub fn from_objects(mut objects: Vec<Object>) -> Result<Self, DocError> {
        if objects.len() > MAX_OBJECTS {
            return Err(DocError::TooManyObjects);
        }
        for object in &objects {
            object.validate()?;
        }
        objects.sort_by_key(|o| o.id);
        if objects.windows(2).any(|w| w[0].id == w[1].id) {
            return Err(DocError::DuplicateId);
        }
        let next_id = objects.last().map_or(0, |o| o.id.0.saturating_add(1));
        Ok(Self {
            objects,
            next_id,
            map: None,
        })
    }

    /// Le même document, avec cette carte (une carte vide ne compte pas).
    pub fn with_map(mut self, map: Option<Map>) -> Self {
        self.put_map(map);
        self
    }

    /// Ses pièces et ses murs, s'il en a.
    pub fn map(&self) -> Option<&Map> {
        self.map.as_ref()
    }

    pub(crate) fn put_map(&mut self, map: Option<Map>) {
        self.map = map.filter(|m| !m.is_empty());
    }

    /// Les objets, puis les sols et les murs de la carte comme autant d'objets fixes : ce que le mode jeu
    /// fait vivre. Leurs numéros viennent après tous les autres.
    pub(crate) fn whole(&self) -> Vec<Object> {
        let walls = self.map.iter().flat_map(Map::solids).zip(0..);
        let mut all = self.objects.clone();
        all.extend(walls.map(|(s, n)| {
            let (min, max) = (IVec3::from_array(s.min), IVec3::from_array(s.max));
            Object {
                id: ObjectId(self.next_id.saturating_add(n)),
                name: "Mur".into(),
                kind: ObjectKind::Cube,
                position: IVec3::new((min.x + max.x) / 2, min.y, (min.z + max.z) / 2),
                yaw: 0,
                size: max - min,
                color: s.color,
                group: String::new(),
                body: BodyKind::Fixed,
                bounce: 0,
                matter: None,
                life: None,
                mood: None,
                alive: false,
                set: 0,
            }
        }));
        all
    }

    pub fn objects(&self) -> &[Object] {
        &self.objects
    }

    pub fn len(&self) -> usize {
        self.objects.len()
    }

    pub fn is_empty(&self) -> bool {
        self.objects.is_empty()
    }

    fn index(&self, id: ObjectId) -> Result<usize, usize> {
        self.objects.binary_search_by_key(&id, |o| o.id)
    }

    pub fn get(&self, id: ObjectId) -> Option<&Object> {
        self.index(id).ok().map(|i| &self.objects[i])
    }

    /// Un identifiant neuf (il ne sera jamais redonné dans ce document).
    pub fn allocate(&mut self) -> Option<ObjectId> {
        let id = self.next_id;
        self.next_id = id.checked_add(1)?;
        Some(ObjectId(id))
    }

    /// Met l'objet `id` dans l'état voulu : `Some` le crée ou le remplace, `None` le retire.
    /// C'est la seule façon de modifier le document : l'historique s'en sert dans les deux sens.
    pub(crate) fn put(&mut self, id: ObjectId, object: Option<Object>) {
        match (self.index(id), object) {
            (Ok(i), Some(o)) => self.objects[i] = o,
            (Ok(i), None) => {
                self.objects.remove(i);
            }
            (Err(i), Some(o)) => {
                self.objects.insert(i, o);
                self.next_id = self.next_id.max(id.0.saturating_add(1));
            }
            (Err(_), None) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn cube(id: u32) -> Object {
        Object {
            id: ObjectId(id),
            name: "Cube".into(),
            kind: ObjectKind::Cube,
            position: IVec3::ZERO,
            yaw: 0,
            size: IVec3::splat(1000),
            color: [200, 200, 200],
            group: String::new(),
            body: BodyKind::Fixed,
            bounce: 0,
            matter: None,
            life: None,
            mood: None,
            alive: false,
            set: 0,
        }
    }

    #[test]
    fn every_value_is_checked() {
        assert_eq!(cube(0).validate(), Ok(()));
        let bad = |f: fn(&mut Object)| {
            let mut o = cube(0);
            f(&mut o);
            o.validate().unwrap_err()
        };
        assert_eq!(bad(|o| o.name.clear()), DocError::InvalidName);
        assert_eq!(bad(|o| o.name = "é".repeat(61)), DocError::InvalidName);
        assert_eq!(bad(|o| o.name = "a\nb".into()), DocError::InvalidName);
        assert_eq!(bad(|o| o.position.x = 500_001), DocError::InvalidPosition);
        assert_eq!(bad(|o| o.position.y = i32::MIN), DocError::InvalidPosition);
        assert_eq!(bad(|o| o.size.z = 9), DocError::InvalidSize);
        assert_eq!(bad(|o| o.size.x = 100_001), DocError::InvalidSize);
        assert_eq!(bad(|o| o.yaw = 360), DocError::InvalidAngle);
        assert_eq!(bad(|o| o.yaw = -1), DocError::InvalidAngle);
        assert_eq!(bad(|o| o.group = "a".repeat(41)), DocError::InvalidGroup);
        assert_eq!(bad(|o| o.group = " Pièce".into()), DocError::InvalidGroup);
        assert_eq!(bad(|o| o.group = "Pièce\t".into()), DocError::InvalidGroup);
        assert_eq!(bad(|o| o.group = "a\u{7}b".into()), DocError::InvalidGroup);
        let matter = |settings| {
            Some(Matter {
                kind: engine_core::matter::MatterKind::Water,
                settings,
            })
        };
        let mut wet = cube(0);
        wet.matter = matter([0, 100, 50]);
        assert_eq!(wet.validate(), Ok(()));
        wet.matter = matter([0, 101, 50]);
        assert_eq!(wet.validate(), Err(DocError::InvalidMatter));
        let mut grouped = cube(0);
        grouped.group = "Pièce d'or".into();
        assert_eq!(grouped.validate(), Ok(()));
        for key in ["", "A1", "../x", &"a".repeat(65)] {
            let mut o = cube(0);
            o.kind = ObjectKind::Asset { key: key.into() };
            assert_eq!(o.validate(), Err(DocError::InvalidAsset), "{key}");
        }
        let mut o = cube(0);
        o.name = "é".repeat(60);
        o.kind = ObjectKind::Asset {
            key: "0123abcd-4".into(),
        };
        assert_eq!(o.validate(), Ok(()));
    }

    #[test]
    fn a_document_is_taken_whole_or_not_at_all() {
        let doc = SceneDoc::from_objects(vec![cube(5), cube(2)]).unwrap();
        let ids: Vec<u32> = doc.objects().iter().map(|o| o.id.0).collect();
        assert_eq!(ids, [2, 5], "rangés par identifiant");
        let mut doc2 = doc.clone();
        assert_eq!(
            doc2.allocate(),
            Some(ObjectId(6)),
            "jamais un identifiant déjà pris"
        );
        assert_eq!(
            SceneDoc::from_objects(vec![cube(1), cube(1)]),
            Err(DocError::DuplicateId)
        );
        let mut bad = cube(3);
        bad.yaw = 400;
        assert_eq!(
            SceneDoc::from_objects(vec![cube(1), bad]),
            Err(DocError::InvalidAngle)
        );
        let many: Vec<Object> = (0..=MAX_OBJECTS as u32).map(cube).collect();
        assert_eq!(SceneDoc::from_objects(many), Err(DocError::TooManyObjects));
        // Le dernier identifiant possible ne fait pas déborder le compteur.
        let mut last = SceneDoc::from_objects(vec![cube(u32::MAX)]).unwrap();
        assert_eq!(last.allocate(), None);
    }

    #[test]
    fn the_unit_box_is_placed_on_its_bottom_center() {
        let mut o = cube(0);
        o.position = IVec3::new(1000, 0, -500);
        o.size = IVec3::new(2000, 500, 1000);
        o.yaw = 90;
        let m = o.placement();
        let bottom = m.transform_point3(Vec3::ZERO);
        assert!((bottom - Vec3::new(1.0, 0.0, -0.5)).length() < 1e-5);
        let top = m.transform_point3(Vec3::Y);
        assert!((top - Vec3::new(1.0, 0.5, -0.5)).length() < 1e-5);
        // Tourné d'un quart de tour : la largeur (2 m) est maintenant le long de Z.
        let side = m.transform_point3(Vec3::new(0.5, 0.0, 0.0));
        assert!(
            (side - Vec3::new(1.0, 0.0, -1.5)).length() < 1e-5,
            "{side:?}"
        );
        assert_eq!(srgb_to_linear(255), 1.0);
        assert_eq!(srgb_to_linear(0), 0.0);
    }
}
