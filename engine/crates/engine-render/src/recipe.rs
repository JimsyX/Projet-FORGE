//! Le dessin d'une matière faite soi-même (14k-3b). La recette (engine-core : `recipe`) est une
//! donnée ; ce module l'écrit en WGSL en **enchaînant des morceaux écrits d'avance**
//! (living/nodes.wgsl) : un appel par nœud. Rien de ce qui vient de la recette n'est recopié dans le
//! programme, à part des numéros ; ses valeurs passent par un tampon, donc bouger un curseur ne
//! refait pas le programme.

use std::fmt::Write;

use engine_core::recipe::{Flow, MAX_VALUES, NodeKind, Recipe, RecipeProblem};

/// Une recette prête à être dessinée.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Prepared {
    /// Les appels aux nœuds, dans l'ordre.
    body: String,
    pub values: Vec<[f32; 4]>,
    pub see_through: bool,
    /// Elle change avec le temps : il faut la redessiner sans cesse.
    pub moves: bool,
}

impl Prepared {
    /// Vérifie la recette, puis l'écrit.
    pub fn new(recipe: &Recipe) -> Result<Self, RecipeProblem> {
        let order = recipe.check()?;
        // Où commencent les valeurs de chaque nœud.
        let mut first = Vec::with_capacity(recipe.nodes.len());
        let mut values = Vec::new();
        for node in &recipe.nodes {
            first.push(values.len());
            for (input, &value) in node.kind.inputs().iter().zip(&node.values) {
                values.push(match input.flow {
                    Flow::Number => [value as f32 / 100.0, 0.0, 0.0, 0.0],
                    Flow::Color => color(value),
                });
            }
        }
        values.resize(MAX_VALUES, [0.0; 4]);

        let mut body = String::new();
        for &i in &order {
            let node = &recipe.nodes[i];
            let mut call = format!("node_{}(s", node.kind.id().replace('-', "_"));
            for (k, input) in node.kind.inputs().iter().enumerate() {
                let from = node.links[k].and_then(|id| recipe.nodes.iter().find(|n| n.id == id));
                let argument = match (from.map(|n| (n.id, n.kind.gives())), input.flow) {
                    (Some((id, Some(Flow::Number))), Flow::Color) => format!("vec3<f32>(n{id})"),
                    (Some((id, Some(Flow::Color))), Flow::Number) => format!("grey(n{id})"),
                    (Some((id, _)), _) => format!("n{id}"),
                    (None, Flow::Number) => format!("made.v[{}].x", first[i] + k),
                    (None, Flow::Color) => format!("made.v[{}].rgb", first[i] + k),
                };
                let _ = write!(call, ", {argument}");
            }
            let _ = match node.kind {
                NodeKind::Output => writeln!(body, "    return {call});"),
                _ => writeln!(body, "    let n{} = {call});", node.id),
            };
        }
        Ok(Self {
            body,
            values,
            see_through: recipe.see_through(),
            moves: recipe.moves(&order),
        })
    }

    /// Les deux recettes se dessinent-elles avec le même programme ? (Seules des valeurs changent.)
    pub fn same_program(&self, other: &Self) -> bool {
        self.body == other.body && self.see_through == other.see_through
    }

    /// Le programme complet ; ses valeurs sont dans le groupe 3 avec un style, 2 sans.
    pub fn source(&self, styled: bool) -> String {
        let (light, finish, group) = if styled {
            (
                include_str!("style/light.wgsl"),
                include_str!("living/styled.wgsl"),
                3,
            )
        } else {
            ("", include_str!("living/plain.wgsl"), 2)
        };
        let mut out = String::with_capacity(24 * 1024);
        out.push_str(include_str!("vertex.wgsl"));
        out.push_str(include_str!("style/common.wgsl"));
        out.push_str(include_str!("living/spot.wgsl"));
        out.push_str(include_str!("living/nodes.wgsl"));
        let _ = write!(
            out,
            "\nstruct Made {{\n    v: array<vec4<f32>, {MAX_VALUES}>,\n}};\n\
             @group({group}) @binding(0) var<uniform> made: Made;\n\n\
             fn matter(kind: f32, s: Spot) -> Look {{\n{}}}\n\n",
            self.body
        );
        out.push_str(light);
        out.push_str(finish);
        out.push_str(include_str!("living/surface.wgsl"));
        out
    }
}

/// Une couleur 0xRRVVBB, en lumière.
fn color(value: u32) -> [f32; 4] {
    let [_, r, g, b] = value.to_be_bytes();
    let [r, g, b] = [r, g, b].map(|c| crate::srgb_to_linear(f64::from(c) / 255.0) as f32);
    [r, g, b, 1.0]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{mixed_logic, parse, translate_to_webgl2};
    use engine_core::recipe::{MAX_COLOR, MAX_NODES, Node};

    /// Un tirage au sort toujours pareil.
    struct Dice(u32);

    impl Dice {
        fn roll(&mut self, sides: usize) -> usize {
            self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (self.0 >> 8) as usize % sides
        }
    }

    /// Une recette au hasard : chaque nœud ne se relie qu'à ceux d'avant (pas de boucle).
    fn random(dice: &mut Dice) -> Recipe {
        let count = 1 + dice.roll(MAX_NODES);
        let mut nodes: Vec<Node> = Vec::new();
        for i in 0..count {
            let kind = if i + 1 == count {
                NodeKind::Output
            } else {
                NodeKind::ALL[1 + dice.roll(NodeKind::ALL.len() - 1)]
            };
            let inputs = kind.inputs();
            nodes.push(Node {
                id: (i + 1) as u8,
                kind,
                values: inputs
                    .iter()
                    .map(|input| match input.flow {
                        Flow::Number => dice.roll(101) as u32,
                        Flow::Color => dice.roll(MAX_COLOR as usize + 1) as u32,
                    })
                    .collect(),
                links: inputs
                    .iter()
                    .map(|input| {
                        let linked = input.linkable && i > 0 && dice.roll(3) > 0;
                        linked.then(|| (1 + dice.roll(i)) as u8)
                    })
                    .collect(),
            });
        }
        Recipe { id: 1, nodes }
    }

    #[test]
    fn every_accepted_recipe_gives_a_valid_program() {
        let mut dice = Dice(7);
        let mut used = std::collections::BTreeSet::new();
        let mut accepted = 0;
        while accepted < 60 {
            let recipe = random(&mut dice);
            let prepared = match Prepared::new(&recipe) {
                Ok(prepared) => prepared,
                Err(problem) => {
                    assert_eq!(problem, RecipeProblem::TooHeavy, "{recipe:?}");
                    continue;
                }
            };
            accepted += 1;
            let order = recipe.check().unwrap();
            used.extend(order.iter().map(|&i| recipe.nodes[i].kind.id()));
            assert_eq!(prepared.values.len(), MAX_VALUES);
            for styled in [false, true] {
                let source = prepared.source(styled);
                translate_to_webgl2("recette", &source);
                assert_eq!(mixed_logic(&source), None);
            }
        }
        assert_eq!(used.len(), NodeKind::ALL.len(), "nœuds essayés : {used:?}");
    }

    #[test]
    fn a_value_never_changes_the_program() {
        let mut dice = Dice(3);
        let recipe = random(&mut dice);
        let mut other = recipe.clone();
        for node in &mut other.nodes {
            for (input, value) in node.kind.inputs().iter().zip(&mut node.values) {
                *value = match input.flow {
                    Flow::Number => 12,
                    Flow::Color => 0x12_34_56,
                };
            }
        }
        let (a, b) = (
            Prepared::new(&recipe).unwrap(),
            Prepared::new(&other).unwrap(),
        );
        assert_eq!(a.body, b.body);
        assert_ne!(a.values, b.values);
        // Seuls des numéros viennent de la recette.
        let names: Vec<_> = NodeKind::ALL
            .iter()
            .map(|k| format!("node_{}", k.id().replace('-', "_")))
            .collect();
        for word in a.body.split(|c: char| !c.is_alphanumeric() && c != '_') {
            let own = [
                "", "let", "return", "s", "made", "v", "x", "rgb", "vec3", "f32", "grey",
            ];
            let number = word
                .trim_start_matches('n')
                .chars()
                .all(|c| c.is_ascii_digit());
            assert!(
                own.contains(&word) || number || names.iter().any(|n| n == word),
                "mot inattendu : {word}"
            );
        }
        let (module, _) = parse("recette", &a.source(false));
        assert_eq!(module.entry_points.len(), 3);
    }
}
