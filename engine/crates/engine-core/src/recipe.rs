//! Les matières faites soi-même (14k-3b, mode Expert) : une **recette** est un graphe de nœuds.
//!
//! Une recette est une **donnée** : des nœuds pris dans une liste fermée, des liens entre eux et des
//! nombres entiers dans des bornes. Elle ne contient jamais de code : le moteur assemble lui-même le
//! dessin avec des morceaux écrits et testés d'avance (engine-render : living/recipe.rs). Elle est
//! entièrement vérifiée ici ([`Recipe::check`]) avant d'être dessinée.

use std::fmt;

/// Nombre de recettes d'une scène ; leurs numéros vont de 1 à ce nombre.
pub const MAX_RECIPES: usize = 8;
/// Nombre de nœuds d'une recette, sortie comprise.
pub const MAX_NODES: usize = 24;
/// Le plus grand numéro d'un nœud.
pub const MAX_NODE_ID: u8 = 99;
/// Travail demandé à la carte graphique pour un point (un nuage compte pour 1) : au-delà, un
/// téléphone ne suivrait plus.
pub const MAX_COST: u32 = 6;
/// Nombre de valeurs de tous les nœuds réunis.
pub const MAX_VALUES: usize = 128;
/// La plus grande valeur d'un nombre réglable (100 %).
pub const MAX_NUMBER: u32 = 100;
/// La plus grande couleur (0xRRVVBB).
pub const MAX_COLOR: u32 = 0xff_ff_ff;

/// Ce qui passe dans un lien.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flow {
    /// Un nombre, de 0 à 1 (réglé de 0 à 100).
    Number,
    /// Une couleur.
    Color,
}

/// Une entrée d'un nœud : sans lien, sa propre valeur sert.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Input {
    pub flow: Flow,
    /// Peut-on y relier un nœud ? Une vitesse ne se relie pas : le motif partirait à la dérive.
    pub linkable: bool,
}

const N: Input = Input {
    flow: Flow::Number,
    linkable: true,
};
const C: Input = Input {
    flow: Flow::Color,
    linkable: true,
};
/// Un nombre qui se règle mais ne se relie pas.
const FIXED: Input = Input {
    flow: Flow::Number,
    linkable: false,
};

/// Les nœuds, la liste fermée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NodeKind {
    /// La matière finie. Entrées : couleur, lumière propre, reflet, flou du reflet, relief, force du
    /// relief, opacité.
    Output,
    /// La couleur de l'objet.
    Tint,
    /// Une couleur choisie.
    Color,
    /// Les deux premiers réglages de l'objet.
    SettingA,
    SettingB,
    /// Fort au bord de l'objet, nul face à nous. Entrée : finesse.
    Edge,
    /// Fort sur le dessus, nul sur les côtés. Entrée : étendue.
    Top,
    /// Des taches douces. Entrées : taille, mouvement.
    Cloud,
    /// Des bandes. Entrées : taille, mouvement, déformation.
    Bands,
    /// Un filet de lumière, comme au fond d'une piscine. Entrées : taille, mouvement.
    Net,
    /// Un damier. Entrée : taille.
    Squares,
    /// Un battement dans le temps. Entrées : vitesse, force.
    Pulse,
    /// Passer d'une couleur à l'autre. Entrées : première, seconde, part de la seconde.
    Mix,
    Add,
    Multiply,
    /// Le contraire d'un nombre.
    Invert,
    /// Couper net ou en douceur. Entrées : valeur, niveau, douceur.
    Threshold,
}

impl NodeKind {
    pub const ALL: [NodeKind; 17] = [
        NodeKind::Output,
        NodeKind::Tint,
        NodeKind::Color,
        NodeKind::SettingA,
        NodeKind::SettingB,
        NodeKind::Edge,
        NodeKind::Top,
        NodeKind::Cloud,
        NodeKind::Bands,
        NodeKind::Net,
        NodeKind::Squares,
        NodeKind::Pulse,
        NodeKind::Mix,
        NodeKind::Add,
        NodeKind::Multiply,
        NodeKind::Invert,
        NodeKind::Threshold,
    ];

    /// Le nom court utilisé dans les fichiers, par la page et par les morceaux de dessin.
    pub fn id(self) -> &'static str {
        match self {
            NodeKind::Output => "output",
            NodeKind::Tint => "tint",
            NodeKind::Color => "color",
            NodeKind::SettingA => "setting-a",
            NodeKind::SettingB => "setting-b",
            NodeKind::Edge => "edge",
            NodeKind::Top => "top",
            NodeKind::Cloud => "cloud",
            NodeKind::Bands => "bands",
            NodeKind::Net => "net",
            NodeKind::Squares => "squares",
            NodeKind::Pulse => "pulse",
            NodeKind::Mix => "mix",
            NodeKind::Add => "add",
            NodeKind::Multiply => "multiply",
            NodeKind::Invert => "invert",
            NodeKind::Threshold => "threshold",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.id() == id)
    }

    pub fn inputs(self) -> &'static [Input] {
        match self {
            NodeKind::Output => &[C, C, N, N, N, FIXED, N],
            NodeKind::Tint | NodeKind::SettingA | NodeKind::SettingB => &[],
            NodeKind::Color => &[Input {
                flow: Flow::Color,
                linkable: false,
            }],
            NodeKind::Edge | NodeKind::Top | NodeKind::Squares | NodeKind::Invert => &[N],
            NodeKind::Cloud | NodeKind::Net => &[N, FIXED],
            NodeKind::Bands => &[N, FIXED, N],
            NodeKind::Pulse => &[FIXED, N],
            NodeKind::Mix => &[C, C, N],
            NodeKind::Add | NodeKind::Multiply => &[C, C],
            NodeKind::Threshold => &[N, N, N],
        }
    }

    /// Ce que donne le nœud ; la sortie ne donne rien.
    pub fn gives(self) -> Option<Flow> {
        match self {
            NodeKind::Output => None,
            NodeKind::Tint
            | NodeKind::Color
            | NodeKind::Mix
            | NodeKind::Add
            | NodeKind::Multiply => Some(Flow::Color),
            _ => Some(Flow::Number),
        }
    }

    /// Travail pour la carte graphique (voir [`MAX_COST`]).
    pub fn cost(self) -> u32 {
        match self {
            NodeKind::Cloud | NodeKind::Bands | NodeKind::Net => 1,
            _ => 0,
        }
    }
}

/// La place de l'opacité et de la force du relief dans les entrées de la sortie.
const OPACITY: usize = 6;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    /// De 1 à [`MAX_NODE_ID`].
    pub id: u8,
    pub kind: NodeKind,
    /// Une valeur par entrée : de 0 à 100 pour un nombre, 0xRRVVBB pour une couleur.
    pub values: Vec<u32>,
    /// Une case par entrée : le numéro du nœud relié, s'il y en a un.
    pub links: Vec<Option<u8>>,
}

/// Pourquoi une recette est refusée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecipeProblem {
    /// Un numéro hors bornes.
    BadId,
    /// Deux nœuds (ou deux recettes) ont le même numéro.
    DuplicateId,
    TooManyNodes,
    TooManyRecipes,
    /// Il faut une sortie, et une seule.
    Output,
    /// Pas une valeur par entrée, ou une valeur hors bornes.
    BadValue,
    /// Un lien vers un nœud absent, vers la sortie, ou sur une entrée qui ne se relie pas.
    BadLink,
    /// Un nœud se nourrit de lui-même.
    Loop,
    /// Trop de motifs pour un téléphone.
    TooHeavy,
}

impl RecipeProblem {
    pub fn code(self) -> &'static str {
        match self {
            RecipeProblem::BadId => "recipe-bad-id",
            RecipeProblem::DuplicateId => "recipe-duplicate-id",
            RecipeProblem::TooManyNodes => "recipe-too-many-nodes",
            RecipeProblem::TooManyRecipes => "recipe-too-many",
            RecipeProblem::Output => "recipe-output",
            RecipeProblem::BadValue => "recipe-bad-value",
            RecipeProblem::BadLink => "recipe-bad-link",
            RecipeProblem::Loop => "recipe-loop",
            RecipeProblem::TooHeavy => "recipe-too-heavy",
        }
    }
}

impl fmt::Display for RecipeProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            RecipeProblem::BadId => "un numéro est hors bornes",
            RecipeProblem::DuplicateId => "deux nœuds ou deux recettes ont le même numéro",
            RecipeProblem::TooManyNodes => "la recette a trop de nœuds",
            RecipeProblem::TooManyRecipes => "la scène a trop de recettes",
            RecipeProblem::Output => "il faut une sortie, et une seule",
            RecipeProblem::BadValue => "une valeur manque ou est hors bornes",
            RecipeProblem::BadLink => "un lien ne mène à rien",
            RecipeProblem::Loop => "un nœud se nourrit de lui-même",
            RecipeProblem::TooHeavy => "trop de motifs pour un téléphone",
        })
    }
}

impl std::error::Error for RecipeProblem {}

/// Une matière faite soi-même.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recipe {
    /// De 1 à [`MAX_RECIPES`].
    pub id: u8,
    pub nodes: Vec<Node>,
}

impl Recipe {
    /// Vérifie toute la recette et donne l'ordre de calcul (voir [`Recipe::order`]).
    pub fn check(&self) -> Result<Vec<usize>, RecipeProblem> {
        if self.id == 0 || usize::from(self.id) > MAX_RECIPES {
            return Err(RecipeProblem::BadId);
        }
        if self.nodes.len() > MAX_NODES {
            return Err(RecipeProblem::TooManyNodes);
        }
        if self
            .nodes
            .iter()
            .filter(|n| n.kind == NodeKind::Output)
            .count()
            != 1
        {
            return Err(RecipeProblem::Output);
        }
        for (i, node) in self.nodes.iter().enumerate() {
            if node.id == 0 || node.id > MAX_NODE_ID {
                return Err(RecipeProblem::BadId);
            }
            if self.nodes[..i].iter().any(|n| n.id == node.id) {
                return Err(RecipeProblem::DuplicateId);
            }
            let inputs = node.kind.inputs();
            if node.values.len() != inputs.len() {
                return Err(RecipeProblem::BadValue);
            }
            for (input, &value) in inputs.iter().zip(&node.values) {
                let max = match input.flow {
                    Flow::Number => MAX_NUMBER,
                    Flow::Color => MAX_COLOR,
                };
                if value > max {
                    return Err(RecipeProblem::BadValue);
                }
            }
            if node.links.len() != inputs.len() {
                return Err(RecipeProblem::BadLink);
            }
            for (input, link) in inputs.iter().zip(&node.links) {
                let Some(id) = link else { continue };
                let gives = self.index(*id).and_then(|n| self.nodes[n].kind.gives());
                if !input.linkable || gives.is_none() {
                    return Err(RecipeProblem::BadLink);
                }
            }
        }
        if self.nodes.iter().map(|n| n.values.len()).sum::<usize>() > MAX_VALUES {
            return Err(RecipeProblem::TooManyNodes);
        }
        // Une boucle est refusée même loin de la sortie : la page la montrerait sans le dire.
        let mut seen = vec![Visit::No; self.nodes.len()];
        let mut all = Vec::with_capacity(self.nodes.len());
        for i in 0..self.nodes.len() {
            self.visit(i, &mut seen, &mut all)?;
        }
        let order = self.order()?;
        // Seuls les nœuds qui servent coûtent.
        if order
            .iter()
            .map(|&i| self.nodes[i].kind.cost())
            .sum::<u32>()
            > MAX_COST
        {
            return Err(RecipeProblem::TooHeavy);
        }
        Ok(order)
    }

    /// Les nœuds qui servent à la sortie, chacun après ceux dont il dépend ; la sortie en dernier.
    fn order(&self) -> Result<Vec<usize>, RecipeProblem> {
        let output = self
            .nodes
            .iter()
            .position(|n| n.kind == NodeKind::Output)
            .ok_or(RecipeProblem::Output)?;
        let mut seen = vec![Visit::No; self.nodes.len()];
        let mut order = Vec::new();
        self.visit(output, &mut seen, &mut order)?;
        Ok(order)
    }

    fn visit(
        &self,
        i: usize,
        seen: &mut [Visit],
        order: &mut Vec<usize>,
    ) -> Result<(), RecipeProblem> {
        match seen[i] {
            Visit::Done => return Ok(()),
            Visit::Open => return Err(RecipeProblem::Loop),
            Visit::No => seen[i] = Visit::Open,
        }
        for link in self.nodes[i].links.iter().flatten() {
            let from = self.index(*link).ok_or(RecipeProblem::BadLink)?;
            self.visit(from, seen, order)?;
        }
        seen[i] = Visit::Done;
        order.push(i);
        Ok(())
    }

    fn index(&self, id: u8) -> Option<usize> {
        self.nodes.iter().position(|n| n.id == id)
    }

    /// Bouge-t-elle toute seule ? Oui dès qu'un des nœuds de `used` (l'ordre rendu par
    /// [`Recipe::check`]) suit le temps, avec une vitesse réglée ou reliée.
    pub fn moves(&self, used: &[usize]) -> bool {
        used.iter().filter_map(|&i| self.nodes.get(i)).any(|n| {
            let inputs: &[usize] = match n.kind {
                NodeKind::Cloud | NodeKind::Bands | NodeKind::Net => &[1],
                // Un battement sans force ne se voit pas.
                NodeKind::Pulse => &[0, 1],
                _ => return false,
            };
            inputs.iter().all(|&k| {
                n.links.get(k).is_some_and(Option::is_some)
                    || n.values.get(k).is_some_and(|&v| v > 0)
            })
        })
    }

    /// Voit-on à travers ? Oui dès que l'opacité n'est pas à fond.
    pub fn see_through(&self) -> bool {
        self.nodes
            .iter()
            .find(|n| n.kind == NodeKind::Output)
            .is_some_and(|n| {
                n.links.get(OPACITY).is_some_and(Option::is_some)
                    || n.values.get(OPACITY).is_some_and(|&v| v < MAX_NUMBER)
            })
    }
}

/// Où en est la visite d'un nœud : pas vu, en cours (le retrouver est une boucle), fini.
#[derive(Clone, Copy)]
enum Visit {
    No,
    Open,
    Done,
}

/// Vérifie toutes les recettes d'une scène.
pub fn check_recipes(recipes: &[Recipe]) -> Result<(), RecipeProblem> {
    if recipes.len() > MAX_RECIPES {
        return Err(RecipeProblem::TooManyRecipes);
    }
    for (i, recipe) in recipes.iter().enumerate() {
        recipe.check()?;
        if recipes[..i].iter().any(|r| r.id == recipe.id) {
            return Err(RecipeProblem::DuplicateId);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: u8, kind: NodeKind) -> Node {
        let inputs = kind.inputs();
        Node {
            id,
            kind,
            values: vec![50; inputs.len()],
            links: vec![None; inputs.len()],
        }
    }

    fn recipe(nodes: Vec<Node>) -> Recipe {
        Recipe { id: 1, nodes }
    }

    #[test]
    fn nodes_come_from_the_closed_list() {
        for (i, kind) in NodeKind::ALL.into_iter().enumerate() {
            assert_eq!(NodeKind::parse(kind.id()), Some(kind));
            assert!(NodeKind::ALL[..i].iter().all(|k| k.id() != kind.id()));
        }
        assert_eq!(NodeKind::parse("fn main() {}"), None);
        assert_eq!(NodeKind::parse(""), None);
    }

    #[test]
    fn nodes_are_sorted_and_the_useless_ones_are_left_out() {
        let mut out = node(1, NodeKind::Output);
        out.links[0] = Some(2);
        let mut mix = node(2, NodeKind::Mix);
        mix.links = vec![Some(3), Some(3), Some(4)];
        let r = recipe(vec![
            out,
            mix,
            node(3, NodeKind::Tint),
            node(4, NodeKind::Cloud),
            node(5, NodeKind::Net),
        ]);
        assert_eq!(r.check(), Ok(vec![2, 3, 1, 0]));
    }

    #[test]
    fn every_wrong_recipe_is_refused() {
        let problem = |nodes| recipe(nodes).check().unwrap_err();
        let out = || node(1, NodeKind::Output);
        assert_eq!(problem(vec![]), RecipeProblem::Output);
        assert_eq!(
            problem(vec![out(), node(2, NodeKind::Output)]),
            RecipeProblem::Output
        );
        assert_eq!(
            problem(vec![out(), node(1, NodeKind::Tint)]),
            RecipeProblem::DuplicateId
        );
        assert_eq!(
            problem(vec![out(), node(0, NodeKind::Tint)]),
            RecipeProblem::BadId
        );
        assert_eq!(
            problem(vec![out(), node(100, NodeKind::Tint)]),
            RecipeProblem::BadId
        );

        let mut o = out();
        o.values[2] = 101;
        assert_eq!(problem(vec![o]), RecipeProblem::BadValue);
        let mut o = out();
        o.values[0] = MAX_COLOR + 1;
        assert_eq!(problem(vec![o]), RecipeProblem::BadValue);
        let mut o = out();
        o.values.pop();
        assert_eq!(problem(vec![o]), RecipeProblem::BadValue);
        let mut o = out();
        o.links.push(None);
        assert_eq!(problem(vec![o]), RecipeProblem::BadLink);

        // Un lien vers rien, vers la sortie, ou sur une entrée qui ne se relie pas.
        for (input, to) in [(0, 9), (0, 1), (5, 2)] {
            let mut o = out();
            o.links[input] = Some(to);
            assert_eq!(
                problem(vec![o, node(2, NodeKind::Cloud)]),
                RecipeProblem::BadLink
            );
        }

        // Une boucle, même loin de la sortie.
        let mut a = node(2, NodeKind::Invert);
        let mut b = node(3, NodeKind::Invert);
        a.links[0] = Some(3);
        b.links[0] = Some(2);
        assert_eq!(problem(vec![out(), a, b]), RecipeProblem::Loop);
        let mut a = node(2, NodeKind::Invert);
        a.links[0] = Some(2);
        assert_eq!(problem(vec![out(), a]), RecipeProblem::Loop);

        let many = (2..=25).map(|i| node(i, NodeKind::Tint));
        assert_eq!(
            problem(std::iter::once(out()).chain(many).collect()),
            RecipeProblem::TooManyNodes
        );
        let mut bad = recipe(vec![out()]);
        for id in [0, 9] {
            bad.id = id;
            assert_eq!(bad.check(), Err(RecipeProblem::BadId));
        }
    }

    #[test]
    fn too_many_patterns_are_refused_only_when_they_are_used() {
        // Une chaîne de nuages, chacun réglant la taille du suivant.
        let chain = |n: u8| {
            let mut nodes = vec![node(1, NodeKind::Output)];
            nodes[0].links[2] = Some(2);
            for id in 2..2 + n {
                let mut cloud = node(id, NodeKind::Cloud);
                cloud.links[0] = (id < 1 + n).then_some(id + 1);
                nodes.push(cloud);
            }
            recipe(nodes)
        };
        assert!(chain(MAX_COST as u8).check().is_ok());
        let mut heavy = chain(MAX_COST as u8 + 1);
        assert_eq!(heavy.check(), Err(RecipeProblem::TooHeavy));
        heavy.nodes[0].links[2] = None;
        assert!(heavy.check().is_ok());
    }

    #[test]
    fn a_recipe_is_see_through_as_soon_as_its_opacity_can_drop() {
        let mut out = node(1, NodeKind::Output);
        out.values[OPACITY] = 100;
        assert!(!recipe(vec![out.clone()]).see_through());
        out.values[OPACITY] = 99;
        assert!(recipe(vec![out.clone()]).see_through());
        out.values[OPACITY] = 100;
        out.links[OPACITY] = Some(2);
        assert!(recipe(vec![out, node(2, NodeKind::Edge)]).see_through());
    }

    #[test]
    fn the_recipes_of_a_scene_have_their_own_number() {
        let r = |id| Recipe {
            id,
            nodes: vec![node(1, NodeKind::Output)],
        };
        let all: Vec<_> = (1..=MAX_RECIPES as u8).map(r).collect();
        assert!(check_recipes(&all).is_ok());
        assert_eq!(
            check_recipes(&[r(1), r(1)]),
            Err(RecipeProblem::DuplicateId)
        );
        let mut nine = all;
        nine.push(r(1));
        assert_eq!(check_recipes(&nine), Err(RecipeProblem::TooManyRecipes));
    }

    #[test]
    fn the_largest_recipe_fits_in_its_values() {
        let most = NodeKind::ALL
            .iter()
            .filter(|k| **k != NodeKind::Output)
            .map(|k| k.inputs().len())
            .max()
            .unwrap();
        assert!(NodeKind::Output.inputs().len() + (MAX_NODES - 1) * most <= MAX_VALUES);
    }
}
