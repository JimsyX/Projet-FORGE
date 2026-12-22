/**
 * Les matières faites soi-même (14k-3b, mode Expert) : une **recette** est un graphe de nœuds.
 *
 * En clair : on relie des boîtes (« Nuage », « Mélanger », « Bord »…) jusqu'à la boîte « Matière ».
 * Une recette est une **donnée** : des nœuds pris dans une liste fermée, des liens et des nombres
 * entiers dans des bornes. Elle ne contient jamais de code : le moteur assemble lui-même le dessin
 * avec des morceaux écrits et testés d'avance. Elle est vérifiée ici, puis revérifiée par le moteur
 * (engine-core : recipe) avant d'être dessinée.
 */

export type NodeKindId =
  | 'output'
  | 'tint'
  | 'color'
  | 'setting-a'
  | 'setting-b'
  | 'edge'
  | 'top'
  | 'cloud'
  | 'bands'
  | 'net'
  | 'squares'
  | 'pulse'
  | 'mix'
  | 'add'
  | 'multiply'
  | 'invert'
  | 'threshold';

/** Ce qui passe dans un lien : un nombre (0 à 100 %) ou une couleur. */
export type Flow = 'number' | 'color';

export interface NodeInput {
  label: string;
  flow: Flow;
  /** Peut-on y relier un nœud ? Sinon, il se règle seulement. */
  linkable: boolean;
  /** Sa valeur de départ : de 0 à 100, ou 0xRRVVBB. */
  usual: number;
}

export interface NodeInfo {
  id: NodeKindId;
  label: string;
  icon: string;
  hint: string;
  /** Où on le trouve dans la liste ; la sortie est toujours là, on ne l'ajoute pas. */
  family: 'couleur' | 'motif' | 'forme' | 'réglage' | 'calcul' | null;
  inputs: readonly NodeInput[];
  gives: Flow | null;
  /** Travail pour la carte graphique (voir {@link RECIPE_LIMITS.maxCost}). */
  cost: 0 | 1;
}

const n = (label: string, usual: number): NodeInput => ({ label, flow: 'number', linkable: true, usual });
const c = (label: string, usual: number): NodeInput => ({ label, flow: 'color', linkable: true, usual });
const fixed = (input: NodeInput): NodeInput => ({ ...input, linkable: false });

/** L'entrée que la barre « Mouvement » de l'objet accélère ou fige. */
const SPEED = 'Vitesse';

export const NODES: readonly NodeInfo[] = [
  {
    id: 'output',
    label: 'Matière',
    icon: '🔮',
    hint: 'Le résultat : tout ce qui arrive ici se voit sur l’objet.',
    family: null,
    inputs: [c('Couleur', 0xb4b4c0), c('Lumière propre', 0x000000), n('Reflet', 0), n('Flou du reflet', 60), n('Relief', 0), fixed(n('Force du relief', 50)), n('Opacité', 100)],
    gives: null,
    cost: 0,
  },
  { id: 'tint', label: 'Couleur de l’objet', icon: '🎨', hint: 'La couleur choisie dans les propriétés de l’objet.', family: 'couleur', inputs: [], gives: 'color', cost: 0 },
  { id: 'color', label: 'Couleur', icon: '🖍️', hint: 'Une couleur toujours pareille.', family: 'couleur', inputs: [fixed(c('Couleur', 0xff8a3c))], gives: 'color', cost: 0 },
  { id: 'mix', label: 'Mélanger', icon: '🥣', hint: 'Passe de la première couleur à la seconde.', family: 'couleur', inputs: [c('Première', 0x1f3a5f), c('Seconde', 0xf4f1de), n('Part de la seconde', 50)], gives: 'color', cost: 0 },
  { id: 'add', label: 'Ajouter', icon: '➕', hint: 'Additionne deux couleurs : c’est plus clair.', family: 'couleur', inputs: [c('Première', 0x000000), c('Seconde', 0x000000)], gives: 'color', cost: 0 },
  { id: 'multiply', label: 'Teinter', icon: '✖️', hint: 'Multiplie deux couleurs : c’est plus sombre.', family: 'couleur', inputs: [c('Première', 0xffffff), c('Seconde', 0xffffff)], gives: 'color', cost: 0 },
  { id: 'cloud', label: 'Nuage', icon: '☁️', hint: 'Des taches douces.', family: 'motif', inputs: [n('Taille', 50), fixed(n(SPEED, 0))], gives: 'number', cost: 1 },
  { id: 'bands', label: 'Bandes', icon: '🦓', hint: 'Des rayures, droites ou déformées.', family: 'motif', inputs: [n('Taille', 50), fixed(n(SPEED, 0)), n('Déformation', 0)], gives: 'number', cost: 1 },
  { id: 'net', label: 'Filet de lumière', icon: '🕸️', hint: 'Des lignes qui dansent, comme au fond d’une piscine.', family: 'motif', inputs: [n('Taille', 50), fixed(n(SPEED, 30))], gives: 'number', cost: 1 },
  { id: 'squares', label: 'Damier', icon: '🏁', hint: 'Des cases, une sur deux.', family: 'motif', inputs: [n('Taille', 50)], gives: 'number', cost: 0 },
  { id: 'pulse', label: 'Battement', icon: '💓', hint: 'Baisse et remonte doucement avec le temps.', family: 'motif', inputs: [fixed(n(SPEED, 40)), n('Force', 60)], gives: 'number', cost: 0 },
  { id: 'edge', label: 'Bord', icon: '⭕', hint: 'Fort au bord de l’objet, nul face à nous.', family: 'forme', inputs: [n('Finesse', 40)], gives: 'number', cost: 0 },
  { id: 'top', label: 'Dessus', icon: '🏔️', hint: 'Fort sur le dessus, nul sur les côtés : pour la neige ou la mousse.', family: 'forme', inputs: [n('Étendue', 30)], gives: 'number', cost: 0 },
  { id: 'setting-a', label: 'Réglage A', icon: '🅰️', hint: 'La première barre de l’objet : chaque objet a la sienne.', family: 'réglage', inputs: [], gives: 'number', cost: 0 },
  { id: 'setting-b', label: 'Réglage B', icon: '🅱️', hint: 'La deuxième barre de l’objet.', family: 'réglage', inputs: [], gives: 'number', cost: 0 },
  { id: 'invert', label: 'Inverser', icon: '🔄', hint: 'Le fort devient faible, et le faible devient fort.', family: 'calcul', inputs: [n('Valeur', 0)], gives: 'number', cost: 0 },
  { id: 'threshold', label: 'Seuil', icon: '✂️', hint: 'Coupe un motif : tout ou rien, ou en douceur.', family: 'calcul', inputs: [n('Valeur', 50), n('Niveau', 50), n('Douceur', 10)], gives: 'number', cost: 0 },
];

export const nodeInfo = (id: NodeKindId): NodeInfo => NODES.find((k) => k.id === id)!;
const isNodeKind = (id: unknown): id is NodeKindId => NODES.some((k) => k.id === id);

/** Un nœud posé dans une recette. */
export interface RecipeNode {
  id: number;
  kind: NodeKindId;
  /** Sa place à l'écran. */
  at: [number, number];
  /** Une valeur par entrée ; elle sert tant que rien n'y est relié. */
  values: number[];
  /** Une case par entrée : le numéro du nœud relié, ou `null`. */
  links: (number | null)[];
}

export interface Recipe {
  /** De 1 à 8 : c'est lui que les objets désignent. */
  id: number;
  name: string;
  nodes: RecipeNode[];
}

/** Les mêmes bornes que le moteur (engine-core : recipe). */
export const RECIPE_LIMITS = { maxRecipes: 8, maxNodes: 24, maxNodeId: 99, maxCost: 6, maxNameChars: 40, maxPlace: 10_000 } as const;

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Une recette refusée : la raison, en clair. */
export class RecipeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecipeError';
  }
}

const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Le nœud `from` dépend-il (de près ou de loin) du nœud `of` ? */
function dependsOn(nodes: readonly RecipeNode[], from: number, of: number, seen = new Set<number>()): boolean {
  if (from === of) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  const node = nodes.find((x) => x.id === from);
  return !!node && node.links.some((l) => l !== null && dependsOn(nodes, l, of, seen));
}

/** Les nœuds qui servent à la sortie. */
export function usedNodes(recipe: Pick<Recipe, 'nodes'>): Set<number> {
  const used = new Set<number>();
  const visit = (id: number) => {
    if (used.has(id)) return;
    used.add(id);
    recipe.nodes.find((x) => x.id === id)?.links.forEach((l) => l !== null && visit(l));
  };
  recipe.nodes.filter((x) => x.kind === 'output').forEach((x) => visit(x.id));
  return used;
}

/** Travail demandé à la carte graphique (les nœuds inutiles ne coûtent rien). */
export function recipeCost(recipe: Pick<Recipe, 'nodes'>): number {
  const used = usedNodes(recipe);
  return recipe.nodes.reduce((sum, x) => sum + (used.has(x.id) ? nodeInfo(x.kind).cost : 0), 0);
}

/** Les nœuds qu'on peut relier à une entrée du nœud `id` : ni la sortie, ni lui-même, ni ce qu'il nourrit déjà. */
export const possibleSources = (recipe: Pick<Recipe, 'nodes'>, id: number): RecipeNode[] => recipe.nodes.filter((x) => x.kind !== 'output' && !dependsOn(recipe.nodes, x.id, id));

/** Le nom de chaque nœud à l'écran : « Nuage », ou « Nuage 1 » et « Nuage 2 » s'il y en a plusieurs. */
export function nodeNames(recipe: Pick<Recipe, 'nodes'>): Map<number, string> {
  const names = new Map<number, string>();
  for (const { id: kind, label } of NODES) {
    const same = recipe.nodes.filter((x) => x.kind === kind);
    same.forEach((x, k) => names.set(x.id, same.length > 1 ? `${label} ${k + 1}` : label));
  }
  return names;
}

/** Les barres de l'objet qui changent vraiment cette matière : réglage A, réglage B, mouvement. */
export function usedSettings(recipe: Pick<Recipe, 'nodes'>): [boolean, boolean, boolean] {
  const used = usedNodes(recipe);
  const nodes = recipe.nodes.filter((x) => used.has(x.id));
  const moves = (x: RecipeNode) => nodeInfo(x.kind).inputs.some((input, k) => input.label === SPEED && x.values[k]! > 0);
  return [nodes.some((x) => x.kind === 'setting-a'), nodes.some((x) => x.kind === 'setting-b'), nodes.some(moves)];
}

function checkNode(value: unknown): RecipeNode {
  if (!isObject(value) || !onlyKeys(value, ['id', 'kind', 'at', 'values', 'links'])) throw new RecipeError('un nœud est illisible');
  const { id, kind, at } = value;
  if (!isInt(id, 1, RECIPE_LIMITS.maxNodeId)) throw new RecipeError('le numéro d’un nœud est refusé');
  if (!isNodeKind(kind)) throw new RecipeError('un nœud est inconnu');
  const info = nodeInfo(kind);
  const M = RECIPE_LIMITS.maxPlace;
  if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => isInt(v, -M, M))) throw new RecipeError(`« ${info.label} » : place refusée`);
  // `Array.from` remplit les trous d'un tableau, que `every` sauterait.
  const values = Array.isArray(value.values) ? Array.from(value.values as unknown[]) : [];
  const links = Array.isArray(value.links) ? Array.from(value.links as unknown[]) : [];
  if (values.length !== info.inputs.length || links.length !== info.inputs.length) throw new RecipeError(`« ${info.label} » : il manque une entrée`);
  info.inputs.forEach((input, k) => {
    if (!isInt(values[k], 0, input.flow === 'color' ? 0xffffff : 100)) throw new RecipeError(`« ${info.label} » : ${input.label} est hors bornes`);
    const link = links[k];
    if (link !== null && (!input.linkable || !isInt(link, 1, RECIPE_LIMITS.maxNodeId))) throw new RecipeError(`« ${info.label} » : lien refusé sur ${input.label}`);
  });
  return { id, kind, at: [at[0] as number, at[1] as number], values: values as number[], links: links as (number | null)[] };
}

/** Vérifie une recette (lue dans un fichier, ou qu'on vient de modifier), ou lève une {@link RecipeError}. */
export function checkRecipe(value: unknown): Recipe {
  if (!isObject(value) || !onlyKeys(value, ['id', 'name', 'nodes'])) throw new RecipeError('la recette est illisible');
  const { id, name } = value;
  if (!isInt(id, 1, RECIPE_LIMITS.maxRecipes)) throw new RecipeError('le numéro de la recette est refusé');
  if (typeof name !== 'string' || !isRecipeName(name)) throw new RecipeError(`le nom de la recette doit faire de 1 à ${RECIPE_LIMITS.maxNameChars} caractères`);
  if (!Array.isArray(value.nodes)) throw new RecipeError('la recette est illisible');
  if (value.nodes.length > RECIPE_LIMITS.maxNodes) throw new RecipeError(`${RECIPE_LIMITS.maxNodes} nœuds au plus`);
  const nodes = Array.from(value.nodes as unknown[], checkNode);
  if (new Set(nodes.map((x) => x.id)).size !== nodes.length) throw new RecipeError('deux nœuds ont le même numéro');
  if (nodes.filter((x) => x.kind === 'output').length !== 1) throw new RecipeError('il faut une boîte « Matière », et une seule');
  for (const node of nodes) {
    for (const link of node.links) {
      if (link === null) continue;
      const from = nodes.find((x) => x.id === link);
      if (!from || from.kind === 'output') throw new RecipeError(`« ${nodeInfo(node.kind).label} » : un lien ne mène à rien`);
      if (dependsOn(nodes, link, node.id)) throw new RecipeError('un nœud se nourrit de lui-même');
    }
  }
  if (recipeCost({ nodes }) > RECIPE_LIMITS.maxCost) throw new RecipeError(`${RECIPE_LIMITS.maxCost} motifs (Nuage, Bandes, Filet) au plus : au-delà, un téléphone ne suivrait pas`);
  return { id, name, nodes };
}

/** Un nom de recette : 1 à 40 caractères visibles, sans espace au bord. */
export function isRecipeName(name: string): boolean {
  const chars = [...name].length;
  // eslint-disable-next-line no-control-regex
  return chars >= 1 && chars <= RECIPE_LIMITS.maxNameChars && name.trim() === name && !/[\u0000-\u001f\u007f-\u009f]/.test(name);
}

/** Vérifie toutes les recettes d'une scène, ou lève une {@link RecipeError}. */
export function checkRecipes(value: unknown): Recipe[] {
  if (!Array.isArray(value)) throw new RecipeError('les recettes sont illisibles');
  if (value.length > RECIPE_LIMITS.maxRecipes) throw new RecipeError(`${RECIPE_LIMITS.maxRecipes} matières faites soi-même au plus`);
  const recipes = Array.from(value as unknown[], checkRecipe);
  if (new Set(recipes.map((r) => r.id)).size !== recipes.length) throw new RecipeError('deux recettes ont le même numéro');
  return recipes;
}

/* ------------------------------------------------------------------------------------------ */
/* Modifier une recette                                                                       */
/* ------------------------------------------------------------------------------------------ */

const freeId = (used: readonly number[], max: number): number | null => {
  for (let id = 1; id <= max; id++) if (!used.includes(id)) return id;
  return null;
};

/** Un nœud à ses valeurs de départ. */
export const usualNode = (id: number, kind: NodeKindId, at: [number, number]): RecipeNode => ({
  id,
  kind,
  at,
  values: nodeInfo(kind).inputs.map((i) => i.usual),
  links: nodeInfo(kind).inputs.map(() => null),
});

/** Ajoute un nœud (lève une {@link RecipeError} s'il n'y a plus de place). */
export function addNode(recipe: Recipe, kind: Exclude<NodeKindId, 'output'>, at: [number, number]): { recipe: Recipe; id: number } {
  const id = freeId(
    recipe.nodes.map((x) => x.id),
    RECIPE_LIMITS.maxNodeId,
  );
  if (id === null) throw new RecipeError('plus de place');
  return { recipe: checkRecipe({ ...recipe, nodes: [...recipe.nodes, usualNode(id, kind, at)] }), id };
}

/** Retire un nœud et les liens qui en partent. La boîte « Matière » reste toujours. */
export function removeNode(recipe: Recipe, id: number): Recipe {
  if (recipe.nodes.find((x) => x.id === id)?.kind === 'output') return recipe;
  return { ...recipe, nodes: recipe.nodes.filter((x) => x.id !== id).map((x) => ({ ...x, links: x.links.map((l) => (l === id ? null : l)) })) };
}

const changeNode = (recipe: Recipe, id: number, change: (node: RecipeNode) => RecipeNode): Recipe => ({ ...recipe, nodes: recipe.nodes.map((x) => (x.id === id ? change(x) : x)) });

/** Relie le nœud `from` à une entrée (ou retire son lien, avec `null`). Lève une {@link RecipeError} si c'est impossible. */
export function linkNodes(recipe: Recipe, from: number | null, to: number, input: number): Recipe {
  return checkRecipe(changeNode(recipe, to, (x) => ({ ...x, links: x.links.map((l, k) => (k === input ? from : l)) })));
}

export const setNodeValue = (recipe: Recipe, id: number, input: number, value: number): Recipe =>
  checkRecipe(changeNode(recipe, id, (x) => ({ ...x, values: x.values.map((v, k) => (k === input ? value : v)) })));

export const moveNode = (recipe: Recipe, id: number, at: [number, number]): Recipe => {
  const M = RECIPE_LIMITS.maxPlace;
  const bound = (v: number) => Math.min(M, Math.max(-M, Math.round(v) || 0));
  return changeNode(recipe, id, (x) => ({ ...x, at: [bound(at[0]), bound(at[1])] }));
};

/* ------------------------------------------------------------------------------------------ */
/* Modèles de départ                                                                          */
/* ------------------------------------------------------------------------------------------ */

export interface RecipeTemplate {
  id: string;
  label: string;
  icon: string;
  hint: string;
  /** La couleur donnée à l'objet. */
  color: string;
  nodes: RecipeNode[];
}

const at = (id: number, kind: NodeKindId, x: number, y: number, values: number[], links: (number | null)[]): RecipeNode => ({ id, kind, at: [x, y], values, links });
const _ = null;

/** De quoi ne jamais partir d'une page blanche : chacun montre une famille de nœuds. */
export const RECIPE_TEMPLATES: readonly RecipeTemplate[] = [
  {
    id: 'snow',
    label: 'Pierre enneigée',
    icon: '🏔️',
    hint: 'De la pierre bosselée, blanche sur le dessus.',
    color: '#ffffff',
    nodes: [
      at(1, 'output', 760, 40, [0, 0, 0, 90, 0, 80, 100], [2, _, _, _, 4, _, _]),
      at(2, 'mix', 500, 20, [0, 0xf2f7ff, 0], [3, _, 5]),
      at(3, 'mix', 240, 20, [0x33363e, 0x8f939c, 0], [_, _, 4]),
      at(4, 'cloud', 0, 60, [38, 0], [_, _]),
      at(5, 'top', 240, 260, [22], [_]),
    ],
  },
  {
    id: 'crystal',
    label: 'Cristal',
    icon: '💎',
    hint: 'On voit au travers ; ses bords brillent.',
    color: '#786eff',
    nodes: [
      at(1, 'output', 760, 40, [0, 0, 70, 8, 0, 0, 0], [2, 3, _, _, _, _, 5]),
      at(2, 'tint', 240, 0, [], []),
      at(3, 'multiply', 500, 80, [0, 0], [2, 4]),
      at(4, 'edge', 0, 160, [35], [_]),
      at(5, 'add', 500, 280, [0xa8a8a8, 0], [_, 4]),
    ],
  },
  {
    id: 'energy',
    label: 'Veines d’énergie',
    icon: '⚡',
    hint: 'Des bandes de lumière qui montent.',
    color: '#28e6be',
    nodes: [
      at(1, 'output', 1000, 40, [0x14161c, 0, 25, 40, 0, 0, 100], [_, 2, _, _, _, _, _]),
      at(2, 'mix', 740, 60, [0, 0, 0], [_, 3, 5]),
      at(3, 'tint', 500, 0, [], []),
      at(4, 'bands', 240, 120, [45, 30, 70], [_, _, _]),
      at(5, 'threshold', 500, 140, [0, 80, 25], [4, _, _]),
    ],
  },
  {
    id: 'marble',
    label: 'Marbre',
    icon: '🏛️',
    hint: 'De la pierre polie, traversée de veines.',
    color: '#ffffff',
    nodes: [
      at(1, 'output', 760, 40, [0, 0, 22, 15, 0, 0, 100], [2, _, _, _, _, _, _]),
      at(2, 'mix', 500, 40, [0xeeeae4, 0x3a4250, 0], [_, _, 3]),
      at(3, 'threshold', 240, 60, [0, 88, 60], [4, _, _]),
      at(4, 'bands', 0, 60, [62, 0, 100], [_, _, _]),
    ],
  },
];

/** Une nouvelle recette d'après un modèle (lève une {@link RecipeError} s'il y en a déjà huit). */
export function newRecipe(recipes: readonly Recipe[], templateId: string): Recipe {
  const template = RECIPE_TEMPLATES.find((t) => t.id === templateId);
  if (!template) throw new RecipeError('modèle inconnu');
  const id = freeId(
    recipes.map((r) => r.id),
    RECIPE_LIMITS.maxRecipes,
  );
  if (id === null) throw new RecipeError(`${RECIPE_LIMITS.maxRecipes} matières faites soi-même au plus`);
  let name = template.label;
  for (let k = 2; recipes.some((r) => r.name === name); k++) name = `${template.label} ${k}`;
  return checkRecipe({ id, name, nodes: structuredClone(template.nodes) });
}
