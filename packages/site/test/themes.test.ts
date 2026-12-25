import { describe, expect, it } from 'vitest';
import { THEMES } from '../src/index.ts';

/** Le contraste entre deux couleurs, selon les règles d'accessibilité du web (WCAG 2.1). */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('Les thèmes d’un site', () => {
  it.each(THEMES.map((t) => [t.name, t] as const))('%s : chaque texte se lit sur son fond (4,5 : 1 au moins)', (_name, t) => {
    const pairs: [string, string, string][] = [
      ['texte', t.ink, t.bg],
      ['texte, un bloc sur deux', t.ink, t.bg2],
      ['texte discret', t.soft, t.bg],
      ['texte discret, un bloc sur deux', t.soft, t.bg2],
      ['prix', t.accent, t.bg],
      ['prix, un bloc sur deux', t.accent, t.bg2],
      ['bouton', t.on, t.accent],
      ['bannière, début du dégradé', t.heroInk, t.hero[0]],
      ['bannière, fin du dégradé', t.heroInk, t.hero[1]],
    ];
    const [button, onButton] = t.heroButton ?? [t.accent, t.on];
    pairs.push(['texte du bouton de la bannière', onButton, button]);
    // Un bouton est un repère : il se détache de la bannière (3 : 1 au moins).
    for (const hero of t.hero) expect(contrast(button, hero), 'bouton sur la bannière').toBeGreaterThanOrEqual(3);
    for (const [what, ink, under] of pairs) expect(contrast(ink, under), what).toBeGreaterThanOrEqual(4.5);
  });

  it('sur la photo la plus claire, le texte blanc de la bannière se lit encore', () => {
    // Un voile noir à 55 % sur du blanc : 255 × 0,45 = 115.
    expect(contrast('#ffffff', '#737373')).toBeGreaterThanOrEqual(4.5);
  });

  it('chaque thème a son nom et son numéro', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(new Set(THEMES.map((t) => t.name)).size).toBe(THEMES.length);
  });
});
