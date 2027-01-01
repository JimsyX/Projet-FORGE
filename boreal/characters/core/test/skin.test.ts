import { describe, expect, it } from 'vitest';
import { BASE, BEARDS, checkRecipe, DETAILS, heightsOf, NAIL_COLORS, nailColor, paintKey, paintSkin, pictureOf, reliefKey, reliefOf, skinKey, type Pixels, type Recipe, type SkinMaps } from '../src/index.ts';

const SIZE = 32;
/** Une image d'une seule couleur, ou qui suit une règle. */
const sheet = (color: (x: number, y: number) => [number, number, number]): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let p = 0; p < SIZE * SIZE; p++) out.set([...color(p % SIZE, Math.floor(p / SIZE)), 255], p * 4);
  return out;
};
const none = sheet(() => [0, 0, 0]);
const maps = (part: Partial<SkinMaps> = {}): SkinMaps => ({ a: none, b: none, c: none, ...part });
const PLAIN: Recipe = { ...BASE, veins: 0, freckles: 0, blush: 0, fuzz: 0, beard: '', hairColor: '#201810' };
const skin = () => sheet(() => [210, 160, 135]);
const at = (image: Pixels, x: number, y: number) => [...image.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)] as [number, number, number];
const painted = (recipe: Partial<Recipe>, part: Partial<SkinMaps>) => {
  const image = skin();
  paintSkin(image, maps(part), { ...PLAIN, ...recipe }, SIZE);
  return image;
};
const left = (channel: 0 | 1 | 2) => sheet((x) => (x < 16 ? ([0, 1, 2].map((c) => (c === channel ? 255 : 0)) as [number, number, number]) : [0, 0, 0]));

describe('la peau peinte (14q-3c)', () => {
  it('sans détail demandé, reste la photo', () => {
    expect(painted({ hair: '' }, { a: left(0), b: left(1), c: left(1) })).toEqual(skin());
  });

  it('chaque réglage ne change que ce qu’il annonce, et là où son dessin le dit', () => {
    const [r, g, b] = at(skin(), 0, 0);
    const vein = painted({ veins: 1 }, { a: left(0) });
    const [vr, vg, vb] = at(vein, 4, 4);
    // Une veine est bleutée : le rouge s'éteint bien plus que le bleu.
    expect(r - vr).toBeGreaterThan(2 * (g - vg));
    expect(vb).toBeGreaterThan(vr);
    expect(at(vein, 28, 4)).toEqual([r, g, b]);
    const spot = at(painted({ freckles: 1 }, { a: left(2) }), 4, 4);
    expect(spot[0]).toBeGreaterThan(spot[1]);
    expect(b - spot[2]).toBeGreaterThan(30);
    const [pr, pg, pb] = at(painted({ blush: 1 }, { c: left(0) }), 4, 4);
    expect([pr >= r, pg < g, pb < b]).toEqual([true, true, true]);
    // Deux fois moins demandé, à peu près deux fois moins marqué.
    expect(g - at(painted({ blush: 0.5 }, { c: left(0) }), 4, 4)[1]).toBeLessThan((g - pg) * 0.6);
  });

  it('les poils prennent la couleur des cheveux ; ceux du torse seulement sur une silhouette masculine', () => {
    const near = (color: string, recipe: Partial<Recipe>, part: Partial<SkinMaps>) => at(painted({ hairColor: color, ...recipe }, part), 4, 4);
    const [red, blue] = [near('#c04020', { fuzz: 1 }, { a: left(1) }), near('#2040c0', { fuzz: 1 }, { a: left(1) })];
    expect(red[0] - blue[0]).toBeGreaterThan(60);
    expect(blue[2] - red[2]).toBeGreaterThan(60);
    expect(near('#201810', { fuzz: 1, shape: 0 }, { c: left(1) })).toEqual(at(skin(), 0, 0));
    expect(near('#201810', { fuzz: 1, shape: 1 }, { c: left(1) })[0]).toBeLessThan(120);
    // Le cuir chevelu ne fonce que sous des cheveux.
    expect(near('#201810', { hair: '' }, { c: left(2) })).toEqual(at(skin(), 0, 0));
    expect(near('#201810', { hair: 'short02' }, { c: left(2) })[0]).toBeLessThan(170);
  });

  it('une barbe reste dans ses zones', () => {
    const zones = sheet((x) => (x < 6 ? [255, 0, 0] : x > 13 && x < 19 ? [0, 255, 0] : x > 25 ? [0, 0, 255] : [0, 0, 0]));
    const dark = (beard: string) => [3, 16, 28].map((x) => at(painted({ beard }, { b: zones }), x, 16)[0] < 120);
    expect(dark('')).toEqual([false, false, false]);
    expect(dark('moustache')).toEqual([true, false, false]);
    expect(dark('bouc')).toEqual([true, true, false]);
    expect(dark('courte')).toEqual([true, true, true]);
    // Entre deux zones, la peau reste nue ; et chaque barbe de l'écran se voit.
    expect(at(painted({ beard: 'courte' }, { b: zones }), 10, 16)).toEqual(at(skin(), 0, 0));
    for (const beard of Object.keys(BEARDS).filter(Boolean)) expect(painted({ beard }, { b: zones }), beard).not.toEqual(skin());
  });

  it('a la même clé quand la peau est la même, une autre quand elle change', () => {
    const same = (part: Partial<Recipe>) => skinKey({ ...BASE, ...part }) === skinKey(BASE);
    for (const part of [{ veins: 0.9 }, { freckles: 0.4 }, { blush: 0 }, { fuzz: 0.3 }, { beard: 'jours' }, { lines: 1 }, { hairColor: '#a3532a' }, { hair: '' }, { tone: 0.9 }, { age: 0.9 }, { shape: 1 }]) expect(same(part), JSON.stringify(part)).toBe(false);
    for (const part of [{ nails: '#b3202c' }, { height: 0.9 }, { eyes: 'blue' }, { topColor: '#000000' }, { fine: { 'nose-hump': 1 } }, { hair: 'bob01' }]) expect(same(part), JSON.stringify(part)).toBe(true);
    // Une teinte suffit à changer sa peinture, pas son relief.
    expect(paintKey({ ...BASE, blush: 1 })).not.toBe(paintKey(BASE));
    expect(reliefKey({ ...BASE, blush: 1 })).toBe(reliefKey(BASE));
    expect([...DETAILS, ...heightsOf(BASE)].every((f) => f.endsWith('.jpg'))).toBe(true);
  });
});

describe('le relief de la peau', () => {
  const flat = sheet(() => [128, 128, 128]);
  const bump = sheet((x) => (x < 16 ? [127, 127, 127] : [129, 129, 129]));
  const lean = (image: Pixels, x: number) => at(image, x, 16)[0] - 128;

  it('est plat quand la peau l’est', () => {
    expect(at(reliefOf(flat, flat, maps(), PLAIN, SIZE), 9, 9)).toEqual([128, 128, 255]);
  });

  it('penche du côté qui monte, plus ou moins selon les rides demandées', () => {
    const force = (lines: number) => lean(reliefOf(bump, bump, maps(), { ...PLAIN, lines }, SIZE), 16);
    // Ça monte vers la droite : la surface regarde vers la gauche.
    expect(force(0.5)).toBeLessThan(-20);
    expect(Math.abs(force(0))).toBeLessThan(Math.abs(force(0.5)));
    expect(Math.abs(force(1))).toBeGreaterThan(Math.abs(force(0.5)));
    expect(lean(reliefOf(bump, bump, maps(), PLAIN, SIZE), 25)).toBe(0);
  });

  it('suit l’âge, et une veine gonfle', () => {
    const wrinkle = (age: number) => Math.abs(lean(reliefOf(flat, bump, maps(), { ...PLAIN, age }, SIZE), 16));
    expect(wrinkle(0)).toBe(0);
    expect(wrinkle(1)).toBeGreaterThan(wrinkle(0.5));
    expect(lean(reliefOf(flat, flat, maps({ a: left(0) }), { ...PLAIN, veins: 1 }, SIZE), 16)).toBeGreaterThan(5);
  });
});

describe('les ongles', () => {
  it('sont naturels, plus foncés sur une peau foncée, ou vernis', () => {
    const nails = { kind: 'nails', id: '' } as const;
    expect(pictureOf(nails, BASE)).toBe('ongles.jpg');
    expect(pictureOf(nails, { ...BASE, nails: '#b3202c' })).toBe('');
    expect(nailColor({ ...BASE, nails: '#b3202c' })).toBe('#b3202c');
    expect(nailColor({ ...BASE, tone: 0 })).toBe('#ffffff');
    expect(parseInt(nailColor({ ...BASE, tone: 1 }).slice(1, 3), 16)).toBeLessThan(200);
    for (const nail of Object.keys(NAIL_COLORS)) expect(checkRecipe({ ...BASE, nails: nail }).nails).toBe(nail);
    expect(checkRecipe({ ...BASE, nails: 'rouge', beard: 'toString', veins: 4, freckles: 'x' })).toMatchObject({ nails: '', beard: '', veins: 1, freckles: 0 });
  });
});
