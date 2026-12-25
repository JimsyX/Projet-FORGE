import { describe, expect, it } from 'vitest';
import type { Project } from '@eco/forge';
import { canDoStep, REVIEW_STEP, stepView } from '../src/views/project/next-action.ts';
import { AUTO_DONE, checkId, doneFor, dropDone, progressOf, resetProgressCache, setDone, stepId } from '../src/views/project/progress.ts';
import { DEFAULT_SECTION, isBeyond, LEGACY_SECTIONS, locate, sectionsFor, SPACES, spacesFor } from '../src/views/project/spaces.ts';

describe('espaces du projet (phase 13c)', () => {
  it('chaque section est dans exactement un espace', () => {
    const ids = SPACES.flatMap((s) => s.sections.map((x) => x.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(SPACES.map((s) => s.label)).toEqual(['Créer', 'Tester', 'Publier', 'Avancé']);
  });

  it('aucune des 17 sections d’avant n’est supprimée : chaque ancienne adresse mène à sa section', () => {
    expect(LEGACY_SECTIONS).toHaveLength(17);
    for (const id of LEGACY_SECTIONS) expect(locate(id).section.id).toBe(id);
  });

  it('une adresse sans section ou inconnue mène aux étapes', () => {
    expect(locate(undefined).section.id).toBe(DEFAULT_SECTION);
    expect(locate('nimporte-quoi').section.id).toBe(DEFAULT_SECTION);
    expect(locate(undefined).space.id).toBe('creer');
  });

  it('le mode Débutant montre trois espaces et seulement l’essentiel de chacun', () => {
    const spaces = spacesFor('beginner');
    expect(spaces.map((s) => s.id)).toEqual(['creer', 'tester', 'publier']);
    for (const s of spaces) expect(sectionsFor(s, 'beginner')).toHaveLength(1);
    expect(spaces.map((s) => sectionsFor(s, 'beginner')[0]!.id)).toEqual(['etapes', 'tests', 'diffuser']);
  });

  it('le mode Expert montre tout', () => {
    expect(spacesFor('expert')).toHaveLength(4);
    const shown = spacesFor('expert').flatMap((s) => sectionsFor(s, 'expert').map((x) => x.id));
    for (const id of LEGACY_SECTIONS) expect(shown).toContain(id);
    for (const id of shown) expect(isBeyond(id, 'expert')).toBe(false);
  });

  it('une section Expert ouverte en mode Débutant est signalée, jamais bloquée', () => {
    expect(isBeyond('blueprint', 'beginner')).toBe(true);
    expect(isBeyond('code', 'beginner')).toBe(true);
    expect(isBeyond('etapes', 'beginner')).toBe(false);
    expect(locate('blueprint').section.id).toBe('blueprint');
  });
});

const PLAN = [
  { id: 'prepare', title: 'Préparation', tasks: [{ title: 'Répondre au questionnaire' }, { title: 'Valider le plan et la vision', tool: 'Forge AI' }] },
  { id: 'data', title: 'Données', tasks: [] },
  { id: 'create', title: 'Création', tasks: [{ title: 'Dessiner les écrans', tool: 'Constructeur' }] },
];
const GROUPS = [{ name: 'Fonctionnel', checks: ['Ça démarre', 'Ça s’enregistre'] }];

describe('progression (phase 13c)', () => {
  it('le questionnaire compte d’office : le projet existe', () => {
    expect(AUTO_DONE.has(stepId('prepare', 'Répondre au questionnaire'))).toBe(true);
    const p = progressOf(PLAN, GROUPS, new Set());
    expect(p).toMatchObject({ done: 1, total: 5 });
    expect(p.next).toMatchObject({ title: 'Valider le plan et la vision', group: 'Préparation', tool: 'Forge AI' });
  });

  it('la prochaine étape suit l’ordre du plan ; les vérifications comptent dans l’avancement', () => {
    const done = new Set([stepId('prepare', 'Valider le plan et la vision'), checkId('Fonctionnel', 'Ça démarre')]);
    const p = progressOf(PLAN, GROUPS, done);
    expect(p.done).toBe(3);
    expect(p.ratio).toBeCloseTo(3 / 5);
    expect(p.next?.title).toBe('Dessiner les écrans');
  });

  it('tout fait : plus de prochaine étape, 100 %', () => {
    const done = new Set([stepId('prepare', 'Valider le plan et la vision'), stepId('create', 'Dessiner les écrans'), checkId('Fonctionnel', 'Ça démarre'), checkId('Fonctionnel', 'Ça s’enregistre')]);
    const p = progressOf(PLAN, GROUPS, done);
    expect(p.ratio).toBe(1);
    expect(p.next).toBeUndefined();
  });

  it('un projet vide est considéré comme terminé, sans division par zéro', () => {
    expect(progressOf([], [], new Set())).toMatchObject({ done: 0, total: 0, ratio: 1 });
  });

  it('cocher et décocher, projet par projet', () => {
    resetProgressCache();
    setDone('p1', 'a', true);
    setDone('p1', 'b', true);
    setDone('p2', 'a', true);
    setDone('p1', 'a', false);
    expect([...doneFor('p1')]).toEqual(['b']);
    expect([...doneFor('p2')]).toEqual(['a']);
    expect(doneFor('inconnu').size).toBe(0);
    // Même objet tant que rien ne change (évite de redessiner pour rien).
    expect(doneFor('p1')).toBe(doneFor('p1'));
    // Un projet supprimé emporte ses cases, pas celles des autres.
    dropDone('p1');
    dropDone('inconnu');
    expect(doneFor('p1').size).toBe(0);
    expect([...doneFor('p2')]).toEqual(['a']);
  });
});

// Un projet « Moteur graphique » réduit à ce que la prochaine étape regarde : ses outils.
const LAB = 'Le moteur graphique de Forge (Rust + wgpu) : jusqu’à 10 000 objets…';
const ENGINE = {
  id: 'prj_moteur',
  blueprint: {
    tools: [
      { item: { id: 'tool.engine-lab', name: 'Laboratoire moteur', description: LAB, maturity: 'prototype' } },
      { item: { id: 'tool.site-builder', name: 'Constructeur de site', description: 'Une page sans coder.', maturity: 'prototype' } },
      { item: { id: 'tool.ui-builder', name: 'Constructeur d’interface', description: 'Construire des écrans.', maturity: 'prévu' } },
      { item: { id: 'tool.packager-desktop', name: 'Empaqueteur bureau', description: 'Applications Windows et Linux.', maturity: 'prototype' } },
      { item: { id: 'tool.scene-editor', name: 'Éditeur de scène', description: 'Placer objets, lumières et caméras.', maturity: 'prévu' } },
      { item: { id: 'tool.packager-mobile', name: 'Empaqueteur mobile', description: 'Paquets Android et iOS.', maturity: 'prototype' } },
    ],
  },
} as unknown as Project;
const ENGINE_PLAN = [
  { id: 'prepare', title: 'Préparation', tasks: [{ title: 'Répondre au questionnaire' }, { title: 'Valider le plan et la vision', tool: 'Forge AI' }] },
  { id: 'create', title: 'Création', tasks: [{ title: LAB, tool: 'Laboratoire moteur' }, { title: 'Construire des écrans.', tool: 'Constructeur d’interface' }, { title: 'Placer objets, lumières et caméras.', tool: 'Éditeur de scène' }] },
  { id: 'verify', title: 'Vérification', tasks: [{ title: 'Dérouler le plan de tests', tool: 'Forge AI · Tests' }, { title: 'Écrire le mode d’emploi' }] },
  { id: 'deliver', title: 'Livraison', tasks: [{ title: 'Paquets Android / iOS', tool: 'Empaqueteur mobile' }] },
];
const item = (stage: string, title: string, tool?: string) => ({ id: stepId(stage, title), title, group: stage, tool });

describe('prochaine étape utile : on ne reste plus bloqué', () => {
  it('« Valider le plan et la vision » se fait ici, sans IA externe', () => {
    expect(REVIEW_STEP).toBe(stepId('prepare', 'Valider le plan et la vision'));
    expect(stepView(item('prepare', 'Valider le plan et la vision', 'Forge AI'), ENGINE).action).toEqual({ kind: 'review' });
  });

  it('une étape qui n’est que la description d’un outil prend son nom court, et ouvre l’outil', () => {
    const v = stepView(item('create', LAB, 'Laboratoire moteur'), ENGINE);
    expect(v.title).toBe('Laboratoire moteur');
    expect(v.detail).toBe(LAB);
    expect(v.action).toEqual({ kind: 'open', href: '#/moteur', label: 'Ouvrir le Laboratoire moteur' });
    // L'éditeur de scène existe dans le Laboratoire depuis 14e : il s'ouvre directement.
    expect(stepView(item('create', 'Placer objets, lumières et caméras.', 'Éditeur de scène'), ENGINE).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène du projet' });
    // Les étapes générales mènent à la section du projet où elles se font.
    expect(stepView(item('verify', 'Dérouler le plan de tests', 'Forge AI · Tests'), ENGINE).action).toMatchObject({ kind: 'open', href: '#/projet/prj_moteur/tests' });
    expect(stepView(item('verify', 'Écrire le mode d’emploi'), ENGINE).action).toEqual({ kind: 'check' });
  });

  it('un outil pas encore construit dit quand il arrive', () => {
    expect(stepView(item('create', 'Construire des écrans.', 'Constructeur d’interface'), ENGINE).action).toEqual({ kind: 'later', tool: 'Constructeur d’interface', phase: '15' });
    // 15-3a : le site d'un projet se fait sur sa page.
    expect(stepView(item('create', 'Une page sans coder.', 'Constructeur de site'), ENGINE).action).toEqual({ kind: 'open', href: '#/site/prj_moteur', label: 'Ouvrir ton site' });
    // 14h, 14l : la publication (page web, Windows et Linux, Android) est dans la scène du projet.
    expect(stepView(item('deliver', 'Applications Windows / Linux', 'Empaqueteur bureau'), ENGINE).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (🚀 Publier)' });
    expect(stepView(item('deliver', 'Paquets Android / iOS', 'Empaqueteur mobile'), ENGINE).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (🚀 Publier)' });
    // 14i : les règles du jeu se font sous la scène du projet.
    const game = { ...ENGINE, blueprint: { tools: [{ item: { id: 'tool.game-logic', name: 'Logique visuelle', description: 'Règles du jeu.', maturity: 'prototype' } }] } } as unknown as typeof ENGINE;
    expect(stepView(item('create', 'Règles du jeu.', 'Logique visuelle'), game).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (🎮 Règles du jeu)' });
    // 14j : la physique et les sons du jeu aussi.
    const played = { ...ENGINE, blueprint: { tools: [{ item: { id: 'tool.physics', name: 'Physique', description: 'Gravité.', maturity: 'prototype' } }, { item: { id: 'tool.audio-studio', name: 'Studio audio', description: 'Sons.', maturity: 'prototype' } }] } } as unknown as typeof ENGINE;
    expect(stepView(item('create', 'Gravité.', 'Physique'), played).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (gravité et physique)' });
    expect(stepView(item('create', 'Sons.', 'Studio audio'), played).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (Sons du jeu)' });
    // 14k-3b : le graphe de nœuds aussi, même pour un projet dont le plan date d'avant son arrivée.
    const made = { ...ENGINE, blueprint: { tools: [{ item: { id: 'tool.shader-graph', name: 'Graphe de shaders', description: 'Des nœuds.', maturity: 'prévu' } }] } } as unknown as typeof ENGINE;
    expect(stepView(item('create', 'Des nœuds.', 'Graphe de shaders'), made).action).toMatchObject({ kind: 'open', href: '#/moteur/editeur/prj_moteur', label: 'Ouvrir la scène (🧪 matière d’un objet)' });
  });

  it('la prochaine étape saute celles qui attendent un outil, sans les cocher ni les retirer du compte', () => {
    const canDo = canDoStep(ENGINE);
    const done = new Set([REVIEW_STEP, stepId('create', LAB)]);
    const p = progressOf(ENGINE_PLAN, [], done, canDo);
    expect(p.next?.title).toBe('Placer objets, lumières et caméras.');
    expect(p.waiting.map((w) => w.tool)).toEqual(['Constructeur d’interface']);
    expect(p).toMatchObject({ done: 3, total: 8 });
    // Tout ce qui est faisable est fait : plus de prochaine étape, mais pas 100 %.
    const all = new Set([...done, stepId('create', 'Placer objets, lumières et caméras.'), stepId('verify', 'Dérouler le plan de tests'), stepId('verify', 'Écrire le mode d’emploi'), stepId('deliver', 'Paquets Android / iOS')]);
    const q = progressOf(ENGINE_PLAN, [], all, canDo);
    expect(q.next).toBeUndefined();
    expect(q.waiting).toHaveLength(1);
    expect(q.ratio).toBeCloseTo(7 / 8);
  });

  it('cocher dit si l’appareil a pu le garder', () => {
    resetProgressCache();
    expect(setDone('p3', 'a', true)).toBe(true);
    const storage = globalThis.localStorage;
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } } as unknown as Storage;
    Object.defineProperty(globalThis, 'localStorage', { value: full, configurable: true });
    try {
      expect(setDone('p3', 'b', true)).toBe(false);
      // La case reste cochée pour la session.
      expect(doneFor('p3').has('b')).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
      resetProgressCache();
    }
  });
});
