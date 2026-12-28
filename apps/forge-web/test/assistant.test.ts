import { MemoryStorage } from '@eco/core';
import { createForge, READY_TYPES } from '@eco/forge';
import { describe, expect, it } from 'vitest';
import { APP_FACTS, COVERED, IDEAS, projectSheet, QUICK, reminder, sureOf } from '../src/views/assistant/facts.ts';
import { tidy } from '../src/views/assistant/text.ts';
import { NOT_YET } from '../src/views/upcoming/list.ts';

describe('Ce que Forge dit de lui-même à l’IA (ADR-169)', () => {
  it('chaque type prêt est décrit, et rien de ce qui n’est pas prêt n’est promis', () => {
    expect([...COVERED].sort()).toEqual(READY_TYPES.map((t) => t.id).sort());
    for (const phrase of Object.values(NOT_YET)) {
      expect(APP_FACTS.cannot).toContain(phrase);
      expect(APP_FACTS.can.join(' ')).not.toContain(phrase);
    }
    expect(new Set(APP_FACTS.cannot).size).toBe(APP_FACTS.cannot.length);
  });

  it('une question sur ce qui n’existe pas encore est accompagnée d’un rappel honnête', () => {
    expect(reminder('Est-ce que je peux faire une chanson avec Forge ?')).toContain('de la musique');
    expect(reminder('Crée une application pour gérer mon budget')).toContain('des applications');
    expect(reminder('Compose une chanson pour mon jeu')).toContain('de la musique');
    expect(reminder('Je veux monter une vidéo de mes vacances')).toContain('des vidéos');
    for (const q of ['Trouve trois idées de petits jeux', 'Comment mettre mon jeu sur mon téléphone Android ?', 'Publier mon jeu en application Windows', 'Un site pour mon salon de coiffure', 'Bonjour', ...IDEAS]) expect(reminder(q), q).toBeNull();
  });

  it('les questions proposées « sans IA » ont vraiment une réponse sans IA', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start();
    const ai = forge.ai();
    const core = forge.core();
    const project = await core.projects.create('Mon jeu', core.blueprint({ type: 'game', pitch: 'Attraper des étoiles', platforms: ['android'] }));
    for (const q of QUICK.general) expect((await ai.ask(q))?.tier, q).toBe('knowledge');
    for (const q of QUICK.project) expect((await ai.ask(q, { blueprint: project.blueprint }))?.tier, q).toBe('rules');

    // Il ne répond de lui-même que s'il est sûr du sujet ; sinon, l'IA (quand elle est là) répond mieux.
    const sure = async (q: string, blueprint = project.blueprint) => {
      const a = await ai.ask(q, { blueprint });
      return !!a && sureOf(q, a.tier as 'rules' | 'knowledge', a.value.text);
    };
    for (const q of [...QUICK.project, ...QUICK.general, 'C’est quoi WebGPU ?', 'Conception 3D']) expect(await sure(q), q).toBe(true);
    for (const q of ['Une question', 'Bonjour', 'J’ai un problème avec mon saut', 'Trouve un outil rigolo pour mon héros', 'Écris la première phrase', ...IDEAS]) expect(await sure(q), q).toBe(false);

    const sheet = projectSheet(project);
    expect(sheet).toContain('Nom : Mon jeu');
    expect(sheet).toContain('Idée : Attraper des étoiles');
    expect(sheet.length).toBeLessThanOrEqual(1500);
  });
});

describe('Mise en forme des réponses', () => {
  it('les listes écrites de toutes les façons deviennent de vraies listes', () => {
    expect(tidy('Voici :\n\n*   Un\n\n• Deux\n  - Trois')).toBe('Voici :\n\n- Un\n- Deux\n- Trois');
    expect(tidy('1.  Un\n\n2.  Deux\n\nFin')).toBe('1.  Un\n2.  Deux\n\nFin');
    expect(tidy('#### Titre\n**gras** et *italique*')).toBe('### Titre\n**gras** et *italique*');
  });
});
