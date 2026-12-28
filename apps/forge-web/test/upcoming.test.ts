import { PROJECT_TYPES, READY_TYPES } from '@eco/forge';
import { AGENTS } from '@eco/ai-agents';
import { describe, expect, it } from 'vitest';
import { ALL, destinationCommands, searchCommands } from '../src/nav.ts';
import { href, parse } from '../src/router.ts';
import { LATER, NOT_YET, UPCOMING } from '../src/views/upcoming/list.ts';

describe('Prochaines sorties (ADR-168)', () => {
  it('trois sorties, dans l’ordre prévu, sans aucune date', () => {
    expect(UPCOMING.map((u) => u.name)).toEqual(['BoréalFX', 'Forge AI', 'Première application']);
    const text = JSON.stringify(UPCOMING) + LATER;
    expect(text).not.toMatch(/20\d\d|janvier|février|mars|avril|juin|juillet|août|septembre|octobre|novembre|décembre|semaine|bientôt/i);
    for (const u of UPCOMING) expect(u.items.length, u.id).toBeGreaterThan(1);
  });

  it('la page a une adresse, et se trouve dans la palette avec des mots simples', () => {
    expect(parse('#/prochaines-sorties')).toEqual({ name: 'prochaines-sorties' });
    expect(parse(href({ name: 'prochaines-sorties' }))).toEqual({ name: 'prochaines-sorties' });
    expect(ALL.filter((d) => d.route.name === 'prochaines-sorties')).toHaveLength(1);
    for (const q of ['podcast', 'application', 'nouveautés']) expect(searchCommands(destinationCommands(), q).map((c) => c.label), q).toContain('Prochaines sorties');
  });

  it('chaque type reconnu mais pas encore prêt a une phrase honnête', () => {
    const ready = new Set(READY_TYPES.map((t) => t.id));
    // « Moteur graphique » a la sienne : elle mène à BoréalFX.
    for (const t of PROJECT_TYPES) if (!ready.has(t.id) && t.id !== 'engine') expect(NOT_YET[t.id], t.id).toBeTruthy();
    for (const t of READY_TYPES) expect(NOT_YET[t.id], t.id).toBeUndefined();
  });

  it('trois assistants actifs ; les autres restent déclarés dans le cœur, sans être montrés', () => {
    expect(Object.values(AGENTS).filter((a) => a.status === 'active').map((a) => a.label)).toEqual(['Architecte', 'Analyste', 'Développeur']);
  });
});
