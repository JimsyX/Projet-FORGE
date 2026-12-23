import { describe, expect, it, vi } from 'vitest';
import { base64ToBytes, bytesToBase64, fillWebPage, gameFileName, makeWebPage, packBytes, unpackBytes, WEB_PAGE_EXTENSION, WEB_PAGE_MAX_BYTES, WebPageError, webPageSaveId, webPageZip } from '../src/index.ts';
import { readZip } from '../src/zip.ts';

/** Une page modèle réduite : les cinq emplacements, une seule fois chacun. */
const MODEL = '<title>__FORGE_NOM__</title><link href="__FORGE_ICONE__"><script id="m">__FORGE_MOTEUR__</script><script id="j" data-s="__FORGE_SAUVEGARDE__">__FORGE_JEU__</script>';
const SAVE = webPageSaveId('prj_1');
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const inside = (page: string, id: string) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(page)![1]!;
/** Des octets sans répétition (xorshift), que gzip ne peut pas alléger : comme une image ou un son. */
const noise = (n: number) => {
  let x = 2463534242;
  return Uint8Array.from({ length: n }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x & 255;
  });
};

describe('des octets dans une page (14l-1)', () => {
  it('reviennent à l’identique, quels qu’ils soient, compressés seulement si cela les allège', async () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64ToBytes(bytesToBase64(all))).toEqual(all);
    for (const bytes of [new Uint8Array(0), new Uint8Array([1]), all, noise(100_000), new Uint8Array(200_000).fill(7)]) {
      expect(await unpackBytes(await packBytes(bytes))).toEqual(bytes);
    }
    expect((await packBytes(new Uint8Array(200_000).fill(7))).length).toBeLessThan(2_000);
    // Un contenu déjà compact n'est pas alourdi.
    expect(await packBytes(noise(500))).toBe(bytesToBase64(noise(500)));
  });

  it('un appareil qui ne sait pas compresser publie quand même ; un navigateur trop ancien le dit', async () => {
    const engine = new Uint8Array(5_000).fill(3);
    const small = await packBytes(engine);
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    try {
      const plain = await packBytes(engine);
      expect(plain.length).toBeGreaterThan(small.length);
      expect(await unpackBytes(plain)).toEqual(engine);
      await expect(unpackBytes(small)).rejects.toThrow('trop ancien');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('la page web d’un jeu (14l-1)', () => {
  const engine = new Uint8Array(10_000).fill(9);
  const game = noise(3_000);

  it('contient le nom, le moteur, le jeu et l’icône ; rien ne se confond avec la page', async () => {
    const page = text(await makeWebPage(MODEL, { name: 'Tom & Léa <3 "__FORGE_JEU__" $& \'', saveId: SAVE, engine, game, icon: new Uint8Array([1, 2, 3]) }));
    expect(page).toContain('<title>Tom &#38; Léa &#60;3 &#34;__FORGE_JEU__&#34; $&#38; &#39;</title>');
    expect(page).toContain('href="data:image/png;base64,AQID"');
    expect(page).toContain(`data-s="${SAVE}"`);
    expect(await unpackBytes(inside(page, 'm'))).toEqual(engine);
    expect(await unpackBytes(inside(page, 'j'))).toEqual(game);
    // Sans icône : une adresse vide, pour que le navigateur n'en demande pas une au site.
    expect(text(await makeWebPage(MODEL, { name: 'A', saveId: SAVE, engine, game }))).toContain('href="data:,"');
  });

  it('refuse une page modèle incomplète, en double ou d’une autre version', () => {
    const contents = { NOM: '', ICONE: '', SAUVEGARDE: '', MOTEUR: '', JEU: '' };
    for (const wrong of ['', MODEL.replace('__FORGE_JEU__', ''), `${MODEL}__FORGE_NOM__`, `${MODEL}__FORGE_AUTRE__`, MODEL.replace('__FORGE_JEU__', '__FORGE_NOM__')]) {
      expect(() => fillWebPage(wrong, contents), wrong).toThrow(WebPageError);
    }
    expect(() => fillWebPage(MODEL, contents)).not.toThrow();
  });

  it('refuse un jeu trop lourd, avec la raison et la taille', async () => {
    const model = MODEL + ' '.repeat(WEB_PAGE_MAX_BYTES);
    await expect(makeWebPage(model, { name: 'A', saveId: SAVE, engine, game })).rejects.toThrow(/trop lourd.*65 Mo \(64 Mo au plus\)/);
  });

  it('range chaque jeu dans sa propre sauvegarde, la même d’une version à l’autre, sans rien dire du projet', async () => {
    expect(SAVE).toMatch(/^[0-9a-f]{16}$/);
    expect(webPageSaveId('prj_1')).toBe(SAVE);
    expect(webPageSaveId('prj_2')).not.toBe(SAVE);
    await expect(makeWebPage(MODEL, { name: 'A', saveId: '"><script>', engine, game })).rejects.toThrow(WebPageError);
  });

  it('le ZIP pour un site ne contient que index.html', () => {
    const page = new TextEncoder().encode('<!DOCTYPE html>');
    expect(readZip(webPageZip(page), { maxEntries: 5, maxTotalBytes: 10_000, maxPathChars: 50 })).toEqual([{ path: 'index.html', bytes: page }]);
  });

  it('le fichier porte le nom du jeu, sans caractère interdit', () => {
    expect(gameFileName('Le roi : 1/2 ?', WEB_PAGE_EXTENSION)).toBe('Le roi 1 2.html');
    expect(gameFileName('???', WEB_PAGE_EXTENSION)).toBe('Mon jeu.html');
    expect(gameFileName('Aurore')).toBe('Aurore.forgejeu');
  });
});
