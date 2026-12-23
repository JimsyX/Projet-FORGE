import { describe, expect, it } from 'vitest';
import {
  addNode,
  checkMatter,
  checkRecipe,
  checkRecipes,
  customMatter,
  GAME_VERSION_MATTER,
  GAME_VERSION_RECIPE,
  gameVersion,
  linkNodes,
  loadLocalSceneData,
  matterLabel,
  moveNode,
  newRecipe,
  nodeNames,
  NODES,
  possibleSources,
  readGame,
  readScene,
  RECIPE_LIMITS,
  RECIPE_TEMPLATES,
  recipeCost,
  RecipeError,
  removeNode,
  saveLocalScene,
  sceneFileVersion,
  setNodeValue,
  usedNodes,
  usedSettings,
  usualMatter,
  usualNode,
  writeGame,
  writeSceneFile,
  type EditorObject,
  type Recipe,
} from '../src/index.ts';

const recipe = (over: Partial<Recipe> = {}): Recipe => ({ id: 1, name: 'Essai', nodes: [usualNode(1, 'output', [400, 0]), usualNode(2, 'cloud', [0, 0]), usualNode(3, 'mix', [200, 0])], ...over });
const cube = (id: number, over: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Cube ${id}`, kind: 'cube', position: [0, 500, 0], yaw: 0, size: [1000, 1000, 1000], color: '#808080', ...over });
const mine = (id: number, recipeId = 1) => cube(id, { matter: customMatter(recipeId) });
const refused = (value: unknown) => {
  try {
    checkRecipe(value);
  } catch (e) {
    expect(e).toBeInstanceOf(RecipeError);
    return (e as Error).message;
  }
  throw new Error('acceptée');
};
const broken = (change: (r: Recipe) => void) => {
  const copy = structuredClone(recipe());
  change(copy);
  return refused(copy);
};

describe('Recettes (14k-3b) : vérification', () => {
  it('garde une recette juste, et rien de caché dedans', () => {
    expect(checkRecipe(recipe())).toEqual(recipe());
    expect(refused({ ...recipe(), code: 'fn main() {}' })).toContain('illisible');
    expect(broken((r) => Object.assign(r.nodes[1]!, { wgsl: 'x' }))).toContain('illisible');
    expect(refused(null)).toContain('illisible');
    expect(refused([recipe()])).toContain('illisible');
  });

  it('refuse ce qui sort des bornes', () => {
    expect(refused(recipe({ id: 0 }))).toContain('numéro');
    expect(refused(recipe({ id: 9 }))).toContain('numéro');
    for (const name of ['', ' x', 'a\nb', 'é'.repeat(41)]) expect(refused(recipe({ name })), name).toContain('nom');
    expect(broken((r) => (r.nodes[1]!.id = 100))).toContain('numéro');
    expect(broken((r) => (r.nodes[1]!.id = 3))).toContain('même numéro');
    expect(broken((r) => (r.nodes[1]!.kind = 'loop' as never))).toContain('inconnu');
    expect(broken((r) => (r.nodes[1]!.at = [0.5, 0]))).toContain('place');
    expect(broken((r) => (r.nodes[1]!.values[0] = 101))).toContain('Taille');
    expect(broken((r) => (r.nodes[1]!.values = [1]))).toContain('entrée');
    expect(broken((r) => (r.nodes[1]!.values = new Array(2)))).toContain('hors bornes');
    expect(broken((r) => (r.nodes[1]!.links = new Array(2)))).toContain('lien refusé');
    expect(broken((r) => (r.nodes[2]!.values[0] = 0x1000000))).toContain('hors bornes');
    expect(broken((r) => (r.nodes = r.nodes.slice(1)))).toContain('Matière');
    expect(broken((r) => r.nodes.push(usualNode(9, 'output', [0, 0])))).toContain('Matière');
    expect(refused(recipe({ nodes: Array.from({ length: 25 }, (_, k) => usualNode(k + 1, k ? 'tint' : 'output', [0, 0])) }))).toContain('24');
  });

  it('refuse un lien vers rien, une boucle, une vitesse reliée et trop de motifs', () => {
    expect(broken((r) => (r.nodes[2]!.links[0] = 7))).toContain('ne mène à rien');
    expect(broken((r) => (r.nodes[2]!.links[0] = 1))).toContain('ne mène à rien');
    expect(broken((r) => (r.nodes[2]!.links[0] = 3))).toContain('lui-même');
    expect(broken((r) => (r.nodes[1]!.links[1] = 3))).toContain('Vitesse');
    const chain = { ...recipe(), nodes: [usualNode(1, 'output', [0, 0]), ...Array.from({ length: 7 }, (_, k) => usualNode(k + 2, 'net', [0, 0]))] };
    // Sept motifs posés mais inutiles : rien à dessiner, donc acceptés.
    expect(recipeCost(checkRecipe(chain))).toBe(0);
    chain.nodes.forEach((n, k) => (n.links[k ? 0 : 2] = k < 7 ? k + 2 : null));
    expect(refused(chain)).toContain('6 motifs');
    expect(recipeCost(checkRecipe({ ...chain, nodes: chain.nodes.map((n) => (n.id === 7 ? { ...n, links: [null, null] } : n)) }))).toBe(6);
  });

  it('vérifie toute la liste : huit au plus, chacune son numéro', () => {
    const eight = Array.from({ length: 8 }, (_, k) => recipe({ id: k + 1 }));
    expect(checkRecipes(eight)).toHaveLength(8);
    expect(() => checkRecipes([...eight, recipe()])).toThrow('8 matières');
    expect(() => checkRecipes([recipe(), recipe()])).toThrow('même numéro');
    expect(() => checkRecipes(new Array(1))).toThrow('illisible');
    expect(() => checkRecipes('x')).toThrow('illisibles');
  });
});

describe('Recettes : modifier', () => {
  it('ajoute, relie, règle, déplace et retire une boîte, sans toucher à l’originale', () => {
    const start = recipe();
    const added = addNode(start, 'edge', [10, 20]);
    expect(added.id).toBe(4);
    const linked = linkNodes(added.recipe, 4, 3, 2);
    expect(linked.nodes[2]!.links).toEqual([null, null, 4]);
    expect(setNodeValue(linked, 4, 0, 80).nodes[3]!.values).toEqual([80]);
    expect(() => setNodeValue(linked, 4, 0, 101)).toThrow('Finesse');
    expect(moveNode(linked, 4, [12.6, -1e9]).nodes[3]!.at).toEqual([13, -RECIPE_LIMITS.maxPlace]);
    expect(moveNode(linked, 4, [Number.NaN, 0]).nodes[3]!.at).toEqual([0, 0]);
    // Le retirer coupe aussi son lien ; la boîte « Matière » ne se retire pas.
    expect(removeNode(linked, 4)).toEqual(start);
    expect(removeNode(start, 1)).toEqual(start);
    expect(linkNodes(linked, null, 3, 2).nodes[2]!.links).toEqual([null, null, null]);
    expect(start).toEqual(recipe());
  });

  it('ne propose que des liens possibles', () => {
    const linked = linkNodes(recipe(), 2, 3, 2);
    expect(possibleSources(linked, 3).map((n) => n.id)).toEqual([2]);
    expect(possibleSources(linked, 2)).toEqual([]);
    expect(possibleSources(linked, 1).map((n) => n.id)).toEqual([2, 3]);
    for (const from of possibleSources(linked, 1)) expect(() => linkNodes(linked, from.id, 1, 0)).not.toThrow();
    expect(() => linkNodes(linked, 3, 2, 0)).toThrow('lui-même');
  });

  it('nomme les boîtes et dit quelles barres servent', () => {
    let r = addNode(recipe(), 'cloud', [0, 0]).recipe;
    expect([...nodeNames(r)].sort(([a], [b]) => a - b)).toEqual([[1, 'Matière'], [2, 'Nuage 1'], [3, 'Mélanger'], [4, 'Nuage 2']]);
    expect(usedSettings(r)).toEqual([false, false, false]);
    r = addNode(r, 'setting-b', [0, 0]).recipe;
    expect(usedSettings(r)).toEqual([false, false, false]);
    r = linkNodes(linkNodes(r, 5, 3, 2), 3, 1, 0);
    expect([...usedNodes(r)].sort()).toEqual([1, 3, 5]);
    expect(usedSettings(r)).toEqual([false, true, false]);
    r = setNodeValue(linkNodes(r, 2, 1, 2), 2, 1, 20);
    expect(usedSettings(r)).toEqual([false, true, true]);
  });

  it('chaque modèle de départ est une recette juste, sans boîte inutile, et toutes les boîtes ont une aide', () => {
    let all: Recipe[] = [];
    for (const t of RECIPE_TEMPLATES) {
      const made = newRecipe(all, t.id);
      expect(made.name).toBe(t.label);
      expect(usedNodes(made).size, t.id).toBe(made.nodes.length);
      all = [...all, made];
    }
    expect(newRecipe(all, 'snow')).toMatchObject({ id: 5, name: 'Pierre enneigée 2' });
    while (all.length < 8) all = [...all, newRecipe(all, 'marble')];
    expect(() => newRecipe(all, 'snow')).toThrow('8 matières');
    expect(() => newRecipe([], 'inconnu')).toThrow('modèle');
    // Une recette faite d'après un modèle ne le modifie pas.
    all[0]!.nodes[0]!.values[0] = 1;
    expect(newRecipe([], 'snow').nodes[0]!.values[0]).toBe(0);
    for (const n of NODES) expect(n.hint.length, n.id).toBeGreaterThan(10);
  });
});

describe('Recettes : scène version 6 et jeu version 7', () => {
  const matters = [newRecipe([], 'marble')];

  it('s’écrivent avec la scène, et reviennent pareilles', () => {
    expect(sceneFileVersion([mine(1)], undefined, undefined, matters)).toBe(6);
    const text = writeSceneFile([mine(1), cube(2)], undefined, undefined, matters);
    expect(readScene(text)).toEqual({ objects: [mine(1), cube(2)], matters, version: 6 });
    // Gardée même si aucun objet ne s'en sert encore.
    expect(readScene(writeSceneFile([cube(1)], undefined, undefined, matters)).matters).toEqual(matters);
  });

  it('une scène sans recette garde son ancienne version', () => {
    expect(sceneFileVersion([cube(1)], undefined, undefined, [])).toBe(1);
    expect(sceneFileVersion([cube(1, { matter: usualMatter('lava') })])).toBe(5);
    expect(JSON.parse(writeSceneFile([cube(1)], undefined, undefined, []))).toEqual({ format: 'forge-scene', version: 1, objects: [cube(1)] });
  });

  it('un objet dont la recette n’existe plus redevient simple', () => {
    expect(sceneFileVersion([mine(1)])).toBe(1);
    expect(readScene(writeSceneFile([mine(1)]))).toEqual({ objects: [cube(1)], version: 1 });
    expect(readScene(writeSceneFile([mine(1, 4)], undefined, undefined, matters)).objects).toEqual([cube(1)]);
    // Dans un fichier trafiqué, c'est refusé ; l'éditeur, lui, garde le reste de la scène.
    const file = JSON.parse(writeSceneFile([mine(1)], undefined, undefined, matters));
    const dangling = JSON.stringify({ ...file, matters: [] });
    expect(() => readScene(dangling)).toThrow('matière absente');
    expect(readScene(dangling, { strict: false }).objects).toEqual([cube(1)]);
    const damaged = JSON.stringify({ ...file, matters: [{ ...matters[0], id: 12 }] });
    expect(() => readScene(damaged)).toThrow('numéro');
    expect(readScene(damaged, { strict: false })).toEqual({ objects: [cube(1)], version: 6 });
    for (const version of [1, 4, 5]) expect(() => readScene(JSON.stringify({ ...file, version })), String(version)).toThrow();
    expect(() => readScene(JSON.stringify({ ...file, version: 5, objects: [cube(1)] }))).toThrow('version 5');
  });

  it('la matière d’un objet désigne une recette, ou est refusée', () => {
    expect(checkMatter(customMatter(8))).toEqual({ kind: 'custom', recipe: 8, settings: [50, 50, 50] });
    for (const bad of [{ kind: 'custom', settings: [1, 2, 3] }, { ...customMatter(1), recipe: 9 }, { ...customMatter(1), recipe: 1.5 }, { ...usualMatter('lava'), recipe: 1 }]) expect(checkMatter(bad)).toBeNull();
    expect(matterLabel(customMatter(1), matters)).toBe('Marbre');
    expect(matterLabel(customMatter(2), matters)).toBe('Matière inconnue');
  });

  it('se gardent sur l’appareil, même sans objet', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    expect(saveLocalScene([], storage, 'k', undefined, undefined, matters)).toBe(true);
    expect(loadLocalSceneData(storage, 'k')).toEqual({ objects: [], matters });
    saveLocalScene([], storage, 'k', undefined, undefined, []);
    expect(store.size).toBe(0);
  });

  it('suivent le jeu, dans la plus petite version de jeu qui suffit', () => {
    const scene = { id: 'principale', name: 'Principale', objects: [mine(1)], matters };
    const game = { name: 'Musée', version: '1.0.0', entry: 'principale', scenes: [scene], assets: [] };
    expect(gameVersion([scene])).toBe(GAME_VERSION_RECIPE);
    expect(gameVersion([{ objects: [cube(1, { matter: usualMatter('metal') })] }])).toBe(GAME_VERSION_MATTER);
    expect(readGame(writeGame(game)).scenes[0]).toEqual(scene);
    expect(() => writeGame({ ...game, scenes: [{ ...scene, matters: [{ ...matters[0]!, name: '' }] }] })).toThrow('matières de la scène');
  });
});
