import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../../tests/e2e/png.ts';
import { ANVIL_GRADIENT, ANVIL_PATH, ANVIL_SCALE, ANVIL_STOPS, TILE_COLOR } from '../src/components/brand.ts';
import { ForgeMark } from '../src/components/Icon.tsx';

/**
 * La marque de Forge (identité visuelle) : l'enclume « Vif » est la même dans l'application, dans
 * l'onglet du navigateur et dans les icônes de l'ordinateur et d'Android.
 */
const repo = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const text = (path: string) => readFileSync(repo(path), 'utf8');
const ICONS = 'apps/forge-desktop/src-tauri/icons';
const RES = 'apps/forge-desktop/src-tauri/gen/android/app/src/main/res';

/** Le dessin et son dégradé, tels que les écrit un fichier SVG. */
function expectAnvil(svg: string) {
  expect(svg).toContain(`d="${ANVIL_PATH}"`);
  expect(svg).toContain(`y1="${ANVIL_GRADIENT.y1}"`);
  expect(svg).toContain(`y2="${ANVIL_GRADIENT.y2}"`);
  for (const [offset, color] of ANVIL_STOPS) expect(svg).toContain(`offset="${offset}" stop-color="${color}"`);
}

type Rgb = [number, number, number];
const isOrange = ([r, g, b]: Rgb) => r > 220 && g > 100 && g < 190 && b < 80;
const isTurquoise = ([r, g, b]: Rgb) => g > 170 && b > 110 && r < 150;
const isTile = ([r, g, b]: Rgb) => r < 16 && g < 16 && b < 16;

/** Un point du dessin (carré de 64) dans une icône dont le dessin occupe `scale` et commence à `start`. */
function at(size: number, viewBox: number, start: number, scale: number, x: number, y: number): [number, number] {
  return [Math.round(((start + scale * x) / viewBox) * size), Math.round(((start + scale * y) / viewBox) * size)];
}

describe('marque de Forge : une seule enclume', () => {
  it('dans l’application : ForgeMark dessine l’enclume sur la tuile', () => {
    const html = renderToStaticMarkup(createElement(ForgeMark, { size: 40 }));
    expect(html).toContain('class="forge-mark"');
    expect(html).toContain(`d="${ANVIL_PATH}"`);
    for (const [, color] of ANVIL_STOPS) expect(html).toContain(`stop-color="${color}"`);
    // Le dégradé est bien celui que le dessin utilise.
    const id = /linearGradient id="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`fill="url(#${id})"`);
  });

  it('dans l’onglet du navigateur et les sources des icônes : le même dessin, sur la tuile noire', () => {
    for (const file of ['apps/forge-web/public/favicon.svg', `${ICONS}/source/forge.svg`]) {
      const svg = text(file);
      expectAnvil(svg);
      expect(svg, file).toContain(`fill="${TILE_COLOR}"`);
      expect(svg, file).toContain(`scale(${ANVIL_SCALE})`);
    }
    // Le premier plan Android : l'enclume seule (le fond est une couleur, la tuile noire).
    const fg = text(`${ICONS}/source/forge-android-fg.svg`);
    expectAnvil(fg);
    expect(fg).not.toContain('<rect');
    expect(JSON.parse(text(`${ICONS}/source/icons.json`))).toMatchObject({ bg_color: TILE_COLOR, android_fg: 'forge-android-fg.svg' });
    expect(text('apps/forge-web/index.html')).toContain('<meta name="theme-color" content="#0c0b14" />');
  });
});

describe('icônes produites (script « icons » de apps/forge-desktop)', () => {
  const start = (64 - 64 * ANVIL_SCALE) / 2;

  it('ordinateur : la tuile noire, l’étincelle et la table orange, le socle turquoise', () => {
    for (const [file, size] of [['icon.png', 512], ['128x128@2x.png', 256], ['128x128.png', 128]] as const) {
      const png = decodePng(readFileSync(repo(`${ICONS}/${file}`)));
      expect([png.width, png.height], file).toEqual([size, size]);
      expect(isOrange(png.pixel(...at(size, 64, start, ANVIL_SCALE, 35, 22))), `${file} : table`).toBe(true);
      expect(isOrange(png.pixel(...at(size, 64, start, ANVIL_SCALE, 44, 9))), `${file} : étincelle`).toBe(true);
      expect(isTurquoise(png.pixel(...at(size, 64, start, ANVIL_SCALE, 32, 50))), `${file} : socle`).toBe(true);
      expect(isTile(png.pixel(...at(size, 64, start, ANVIL_SCALE, 4, 40))), `${file} : tuile`).toBe(true);
    }
  });

  it('Android : icône adaptative (enclume au premier plan, fond noir) et icônes classiques', () => {
    const adaptive = text(`${RES}/mipmap-anydpi-v26/ic_launcher.xml`);
    expect(adaptive).toContain('@mipmap/ic_launcher_foreground');
    expect(adaptive).toContain('@color/ic_launcher_background');
    expect(text(`${RES}/values/ic_launcher_background.xml`)).toContain(`>${TILE_COLOR}<`);
    // Premier plan (108 dp) : l'enclume à l'échelle 0,66, centrée.
    const fg = decodePng(readFileSync(repo(`${RES}/mipmap-xxxhdpi/ic_launcher_foreground.png`)));
    const k = 0.66;
    const offset = (108 - 64 * k) / 2;
    expect(isOrange(fg.pixel(...at(fg.width, 108, offset, k, 35, 22)))).toBe(true);
    expect(isTurquoise(fg.pixel(...at(fg.width, 108, offset, k, 32, 50)))).toBe(true);
    // Icônes classiques (anciens Android), à chaque densité d'écran : une tuile noire et opaque qui couvre
    // l'essentiel de l'icône, avec l'orange de la braise et le turquoise du socle. (L'icône par défaut de
    // Tauri, deux cercles jaune et bleu sur un fond transparent, n'a ni tuile ni orange.)
    for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      for (const file of ['ic_launcher.png', 'ic_launcher_round.png']) {
        const png = decodePng(readFileSync(repo(`${RES}/mipmap-${density}/${file}`)));
        let tile = 0;
        let orange = 0;
        let turquoise = 0;
        for (let y = 0; y < png.height; y++) {
          for (let x = 0; x < png.width; x++) {
            if (png.alpha(x, y) < 250) continue;
            const p = png.pixel(x, y);
            if (isTile(p)) tile++;
            else if (isOrange(p)) orange++;
            else if (isTurquoise(p)) turquoise++;
          }
        }
        const area = png.width * png.height;
        expect(tile / area, `${density}/${file} : part de tuile noire`).toBeGreaterThan(0.4);
        expect(orange / area, `${density}/${file} : part d'orange`).toBeGreaterThan(0.015);
        expect(turquoise / area, `${density}/${file} : part de turquoise`).toBeGreaterThan(0.005);
      }
    }
  });
});
