import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Palette « Aurore » (identité visuelle) : chaque couleur de texte reste lisible sur les fonds où elle
 * sert, selon le calcul de contraste des règles d'accessibilité du web (WCAG 2.1) : au moins 4,5 : 1
 * pour un texte, au moins 3 : 1 pour un repère graphique (coche, bordure, anneau de progression).
 */
const CSS = readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8');

type Rgba = { r: number; g: number; b: number; a: number };

/** Les variables de `:root`, avec leurs valeurs telles qu'écrites. */
function rootTokens(css: string): Map<string, string> {
  const root = /:root\s*\{([^}]*)\}/.exec(css);
  if (!root) throw new Error(':root introuvable');
  const tokens = new Map<string, string>();
  for (const m of root[1]!.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) tokens.set(m[1]!, m[2]!.trim());
  return tokens;
}

const TOKENS = rootTokens(CSS);

function parseColor(value: string): Rgba {
  const v = value.trim();
  const alias = /^var\(--([a-z0-9-]+)\)$/.exec(v);
  if (alias) return color(alias[1]!);
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = Number.parseInt(hex[1]!, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(v);
  if (rgba) return { r: +rgba[1]!, g: +rgba[2]!, b: +rgba[3]!, a: rgba[4] === undefined ? 1 : +rgba[4] };
  throw new Error(`Couleur illisible : ${value}`);
}

function color(token: string): Rgba {
  const value = TOKENS.get(token);
  if (value === undefined) throw new Error(`Variable --${token} absente de :root`);
  return parseColor(value);
}

/** Une couleur translucide posée sur un fond opaque. */
function over(top: Rgba, under: Rgba): Rgba {
  const mix = (a: number, b: number) => a * top.a + b * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const bg = color('bg');
/** Les fonds sur lesquels on lit : la page, les cartes (translucides, posées sur la page), les panneaux. */
const BACKGROUNDS: Record<string, Rgba> = {
  page: bg,
  'carte (--surface)': over(color('surface'), bg),
  'panneau (--surface-solid)': color('surface-solid'),
  'bouton ou champ (--surface-2)': over(color('surface-2'), over(color('surface'), bg)),
  'élément actif (--accent-soft)': over(color('accent-soft'), bg),
};

describe('palette Aurore : lisibilité', () => {
  it('les textes se lisent sur tous les fonds (au moins 4,5 : 1)', () => {
    for (const text of ['text', 'muted', 'accent-2']) {
      for (const [name, back] of Object.entries(BACKGROUNDS)) {
        const ratio = contrast(color(text), back);
        expect(ratio, `--${text} sur ${name} : ${ratio.toFixed(2)} : 1`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('le texte du bouton principal se lit sur tout le dégradé, et sur l’accent (pastille du compteur)', () => {
    for (const stop of ['grad-1', 'grad-2', 'grad-3', 'accent']) {
      const ratio = contrast(color('on-accent'), color(stop));
      expect(ratio, `--on-accent sur --${stop} : ${ratio.toFixed(2)} : 1`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('les couleurs des produits et des états se lisent sur la page et les panneaux', () => {
    for (const token of ['forge', 'hope', 'boreal', 'ok', 'warn', 'danger', 'info']) {
      for (const name of ['page', 'panneau (--surface-solid)'] as const) {
        const ratio = contrast(color(token), BACKGROUNDS[name]!);
        expect(ratio, `--${token} sur ${name} : ${ratio.toFixed(2)} : 1`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('l’accent se voit comme repère (coche, bordure, anneau) : au moins 3 : 1', () => {
    for (const [name, back] of Object.entries(BACKGROUNDS)) {
      const ratio = contrast(color('accent'), back);
      expect(ratio, `--accent sur ${name} : ${ratio.toFixed(2)} : 1`).toBeGreaterThanOrEqual(3);
    }
  });

  it('les « pourquoi » (texte écrit en dur) se lisent sur une carte', () => {
    const why = /\.why \{ color: (#[0-9a-f]{6})/.exec(CSS);
    expect(why).not.toBeNull();
    expect(contrast(parseColor(why![1]!), BACKGROUNDS['carte (--surface)']!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('palette Aurore : rien de l’ancienne palette', () => {
  it('ni l’ancien orange, ni l’ambre, ni leur texte foncé ne restent dans la feuille de style', () => {
    for (const old of ['#ff7a1a', '#ffb347', '#ffd08a', '#1b0d00', '#ff6a00', '#0b0d12', 'rgba(255, 122, 26', 'rgba(255, 179, 71']) {
      expect(CSS.toLowerCase(), old).not.toContain(old);
    }
  });

  it('les couleurs de la marque sont celles choisies le 19/12/2026', () => {
    expect(TOKENS.get('bg')).toBe('#0c0b14');
    expect(TOKENS.get('surface-solid')).toBe('#1a1824');
    expect(TOKENS.get('accent')).toBe('#ff7a45');
    expect(TOKENS.get('text')).toBe('#efedf6');
    expect([TOKENS.get('grad-1'), TOKENS.get('grad-2'), TOKENS.get('grad-3')]).toEqual(['#ff9a3d', '#f0508a', '#7c6cff']);
  });
});
