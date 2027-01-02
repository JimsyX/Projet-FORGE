import { describe, expect, it } from 'vitest';
import { motionMode } from '../src/motion.ts';
import { ALL, destinationCommands, groupedDestinations, isCurrent, normalize, searchCommands } from '../src/nav.ts';
import { href, parse } from '../src/router.ts';

describe('adresses (phase 13a)', () => {
  it('l’accueil est une conversation neuve ; les anciennes adresses mènent toujours au bon endroit', () => {
    for (const hash of ['', '#/', '#/inconnu']) expect(parse(hash)).toEqual({ name: 'accueil' });
    expect(href({ name: 'accueil' })).toBe('#/');
    expect(parse('#/assistant')).toEqual({ name: 'assistant' });
    expect(parse(href({ name: 'assistant', id: 'a b' }))).toEqual({ name: 'assistant', id: 'a b' });
    expect(parse('#/nouveau')).toEqual({ name: 'questions' });
    expect(parse('#/questions')).toEqual({ name: 'questions' });
    expect(href({ name: 'questions' })).toBe('#/questions');
    expect(parse('#/atelier')).toEqual({ name: 'coulisses' });
    expect(parse('#/coulisses')).toEqual({ name: 'coulisses' });
    expect(href({ name: 'creer' })).toBe('#/creer');
    expect(href({ name: 'coulisses' })).toBe('#/coulisses');
  });
  it('chaque destination a une adresse qui revient sur elle-même', () => {
    for (const d of ALL) expect(parse(href(d.route))).toEqual(d.route);
  });
});

describe('navigation', () => {
  const at = (name: string) => ALL.find((d) => d.route.name === name)!;
  it('le menu mène à toutes les pages, chacune une seule fois ; l’accueil s’ouvre par « Nouvelle conversation »', () => {
    const routes = groupedDestinations().flatMap((g) => g.items.map((d) => d.route.name));
    expect(['accueil', ...routes].sort()).toEqual(ALL.map((d) => d.route.name).sort());
    expect(new Set(routes).size).toBe(routes.length);
    expect(groupedDestinations().map((g) => g.label)).toEqual(['Faire moi-même', 'IA et sécurité', 'Tout le reste de Forge']);
  });
  it('une conversation ouverte compte comme « Forge AI »', () => {
    expect(isCurrent(at('accueil'), { name: 'assistant', id: 'c1' })).toBe(true);
    expect(isCurrent(at('ia'), { name: 'assistant' })).toBe(false);
  });
  it('un projet ouvert compte comme « Projets »', () => {
    const projets = at('projets');
    expect(isCurrent(projets, { name: 'projet', id: 'p1' })).toBe(true);
    expect(isCurrent(at('creer'), { name: 'projet', id: 'p1' })).toBe(false);
  });
  it('le questionnaire complet compte comme « Créer »', () => {
    expect(isCurrent(at('creer'), { name: 'questions' })).toBe(true);
    expect(isCurrent(at('projets'), { name: 'questions' })).toBe(false);
  });
  it('une création ouverte garde son adresse (#/conception/…)', () => {
    expect(parse('#/conception')).toEqual({ name: 'conception' });
    expect(parse('#/conception/abc-1')).toEqual({ name: 'conception', id: 'abc-1' });
    expect(href({ name: 'conception', id: 'abc 1' })).toBe('#/conception/abc%201');
    expect(isCurrent(at('conception'), { name: 'conception', id: 'abc-1' })).toBe(true);
    // La bibliothèque de formes (14f-3) reste dans l'onglet « Concevoir ».
    expect(parse('#/conception/formes')).toEqual({ name: 'formes' });
    expect(parse('#/conception/formes/chaise-de-bar')).toEqual({ name: 'formes', family: 'chaise-de-bar' });
    expect(href({ name: 'formes', family: 'ma chaise' })).toBe('#/conception/formes/ma%20chaise');
    expect(href({ name: 'formes' })).toBe('#/conception/formes');
    expect(isCurrent(at('conception'), { name: 'formes' })).toBe(true);
    // Une scène de BoréalFX s'ouvre directement (la prochaine étape d'un projet y mène).
    expect(parse('#/moteur')).toEqual({ name: 'moteur' });
    expect(parse('#/moteur/editeur')).toEqual({ name: 'moteur', scene: 'editeur' });
    expect(href({ name: 'moteur', scene: 'editeur' })).toBe('#/moteur/editeur');
    expect(href({ name: 'moteur' })).toBe('#/moteur');
    // La scène d'un projet (14g).
    expect(parse('#/moteur/editeur/prj_42')).toEqual({ name: 'moteur', scene: 'editeur', project: 'prj_42' });
    expect(href({ name: 'moteur', scene: 'editeur', project: 'prj 42' })).toBe('#/moteur/editeur/prj%2042');
    expect(parse(href({ name: 'moteur', scene: 'editeur', project: 'prj 42' }))).toEqual({ name: 'moteur', scene: 'editeur', project: 'prj 42' });
    // ▶ Jouer (14g) : la scène du Laboratoire, ou celle d'un projet.
    expect(parse('#/jouer')).toEqual({ name: 'jouer' });
    expect(parse('#/jouer/prj_42')).toEqual({ name: 'jouer', project: 'prj_42' });
    expect(href({ name: 'jouer', project: 'prj 42' })).toBe('#/jouer/prj%2042');
    // Un niveau du projet (14n-1) : le jouer, ou l'ouvrir dans l'éditeur.
    for (const route of [{ name: 'jouer', project: 'prj 42', level: 'niveau-2' }, { name: 'moteur', scene: 'editeur', project: 'prj 42', level: 'niveau-2' }] as const) expect(parse(href(route))).toEqual(route);
    expect(href({ name: 'jouer' })).toBe('#/jouer');
  });
});

describe('palette d’actions', () => {
  const commands = destinationCommands();
  const labels = (q: string) => searchCommands(commands, q).map((c) => c.label);

  it('sans accents ni majuscules', () => {
    expect(normalize('  Éditeur  DE Code ')).toBe('editeur de code');
    expect(labels('controle')[0]).toBe('Contrôle');
    expect(labels('MISES')[0]).toBe('Mises à jour');
  });
  it('par mot-clé, par début de mot, ou par lettres dans l’ordre', () => {
    expect(labels('sécurité')).toContain('Contrôle');
    expect(labels('atelier')[0]).toBe('Coulisses');
    expect(labels('jour')[0]).toBe('Mises à jour');
    expect(labels('mjr')).toEqual(['Mises à jour']);
  });
  it('sans recherche, toutes les destinations dans l’ordre ; une recherche sans résultat ne propose rien', () => {
    expect(labels('')).toEqual(ALL.map((d) => d.label));
    expect(labels('zzzz')).toEqual([]);
  });
  it('le nom qui commence par la recherche passe devant', () => {
    const list = [...commands, { id: 'projet:1', label: 'Contes de fées', hint: 'Ouvrir le projet', icon: 'projects' as const, route: { name: 'projet' as const, id: '1' } }];
    expect(searchCommands(list, 'cont').map((c) => c.label).slice(0, 2)).toEqual(['Contrôle', 'Contes de fées']);
    expect(searchCommands(list, 'con').map((c) => c.label).slice(0, 3)).toEqual(['Conception 3D', 'Contrôle', 'Contes de fées']);
  });
});

describe('animations d’ambiance', () => {
  const base = { reducedMotion: false, hidden: false };
  it('animées par défaut', () => expect(motionMode(base)).toBe('live'));
  it('arrêtées si l’appareil demande moins d’animations, si la fenêtre est cachée ou en économie de données', () => {
    expect(motionMode({ ...base, reducedMotion: true })).toBe('still');
    expect(motionMode({ ...base, hidden: true })).toBe('still');
    expect(motionMode({ ...base, saveData: true })).toBe('still');
  });
  it('arrêtées pendant que l’IA de l’appareil répond', () => {
    expect(motionMode({ ...base, computing: true })).toBe('still');
    expect(motionMode({ ...base, computing: false })).toBe('live');
  });
  it('arrêtées si la batterie est faible et ne charge pas', () => {
    expect(motionMode({ ...base, battery: { level: 0.15, charging: false } })).toBe('still');
    expect(motionMode({ ...base, battery: { level: 0.15, charging: true } })).toBe('live');
    expect(motionMode({ ...base, battery: { level: 0.8, charging: false } })).toBe('live');
  });
});
