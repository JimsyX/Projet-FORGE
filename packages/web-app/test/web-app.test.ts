import { describe, expect, it } from 'vitest';
import { looksLikeWebApp, packWebApp, readWebApp, screenOf, unpackWebApp, WebAppError } from '../src/index.ts';
import { packZip } from './zip.ts';

const PAGE = '<!DOCTYPE html><title>Mon  jeu &amp; moi</title><meta name="description" content="Un jeu."><script type="module" crossorigin src="./assets/index.js"></script>';
const zip = (files: Record<string, string | Uint8Array>) => new Blob([packZip(files, { deflate: true }) as BlobPart]);
const read = (files: Record<string, string | Uint8Array>, name = 'x.zip') => readWebApp(zip(files), name);
const APP = { 'index.html': PAGE, 'assets/index.js': 'console.log(1)' };

describe('lire un projet web', () => {
  it('prend le nom, la description et les fichiers', async () => {
    const app = await read({ ...APP, 'assets/index.js.map': '{}', '__MACOSX/._index.html': 'x', 'image.png': new Uint8Array(3) });
    expect(app).toMatchObject({ format: 1, name: 'Mon jeu & moi', description: 'Un jeu.', entry: 'index.html' });
    expect(app.files.map((f) => [f.path, f.type])).toEqual([['index.html', 'text/html'], ['assets/index.js', 'text/javascript'], ['image.png', 'image/png']]);
    expect(await app.files[1]!.blob.text()).toBe('console.log(1)');
  });

  it('préfère la fiche d’application, et prend sa plus grande image', async () => {
    const manifest = JSON.stringify({ name: 'Bastion Zéro', description: 'Zombies', icons: [{ src: 'petit.png', sizes: '192x192' }, { src: 'grand.png', sizes: '512x512' }] });
    const app = await read({ ...APP, 'index.html': `${PAGE}<link rel="manifest" href="./manifest.webmanifest">`, 'manifest.webmanifest': manifest, 'petit.png': 'a', 'grand.png': 'b' });
    expect(app).toMatchObject({ name: 'Bastion Zéro', description: 'Zombies', icon: 'grand.png' });
  });

  it('trouve la version construite dans un dossier, ou à côté du code', async () => {
    expect((await read({ 'jeu/dist/index.html': PAGE, 'jeu/dist/assets/index.js': '1' })).files).toHaveLength(2);
    const both = await read({ 'index.html': '<script type="module" src="/index.tsx"></script>', 'index.tsx': 'x', 'package.json': '{}', 'dist/index.html': PAGE, 'dist/assets/index.js': '1' });
    expect(both.files.map((f) => f.path)).toEqual(['index.html', 'assets/index.js']);
  });

  it('comprend un projet construit pour un dossier (GitHub Pages)', async () => {
    const app = await read({ 'index.html': PAGE.replace('./assets', '/Mon-Jeu/assets'), 'assets/index.js': '1' });
    expect(app.folder).toBe('Mon-Jeu/');
  });

  it('reconnaît le code d’AI Studio, pas encore construit, et dit quoi faire', async () => {
    const source = { 'index.html': '<title>x</title><script type="module" src="/index.tsx"></script>', 'index.tsx': 'x', 'package.json': '{}', 'metadata.json': '{}' };
    const refused = await read(source).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(WebAppError);
    expect(refused).toMatchObject({ why: 'source' });
    expect((refused as Error).message).toContain('npm run build');
  });

  it('refuse un .zip sans page, un programme absent, et un fichier abîmé', async () => {
    await expect(read({ 'a.txt': 'x' })).rejects.toThrow('page d’accueil');
    await expect(read({ 'index.html': PAGE })).rejects.toThrow('il manque des fichiers');
    await expect(readWebApp(new Blob(['pas un zip, mais assez long pour la lecture']))).rejects.toThrow('ne peut pas être ouvert');
  });

  it('retire une clé d’accès écrite dans le projet, et le dit', async () => {
    const key = `AIza${'Sy0'.repeat(11)}Ab`;
    const app = await read({ ...APP, 'assets/index.js': `const k="${key}";fetch("https://generativelanguage.googleapis.com/x?key="+k);const image="data:image/png;base64,xx${key}xx"` });
    const code = await app.files[1]!.blob.text();
    expect(code).toContain('const k="CLE-RETIREE"');
    // Au milieu d'une image en texte, ce n'est pas une clé : rien n'est abîmé.
    expect(code).toContain(`xx${key}xx`);
    const notes = app.compatibility.notes.map((n) => n.text).join('\n');
    expect(notes).toContain('clé d’accès');
    expect(notes).toContain('Gemini');
    expect(notes).not.toContain(key);
  });

  it('le même projet a la même empreinte, quel que soit l’ordre de ses fichiers', async () => {
    const a = await read(APP);
    const b = await read(Object.fromEntries(Object.entries(APP).reverse()));
    expect(a.print).toBe(b.print);
    expect((await read({ ...APP, 'assets/index.js': 'autre' })).print).not.toBe(a.print);
  });

  it('distingue un projet web d’un jeu de Forge', async () => {
    expect(await looksLikeWebApp(zip(APP))).toBe(true);
    expect(await looksLikeWebApp(zip({ 'game.json': '{}', 'scenes/main.forge-scene.json': '{}' }))).toBe(false);
    expect(await looksLikeWebApp(new Blob(['{"$forgeBundle":1}']))).toBe(false);
  });
});

describe('le bilan de compatibilité', () => {
  const notes = async (code: string, page = PAGE) => (await read({ 'index.html': page, 'assets/index.js': code })).compatibility;
  it('reconnaît les technologies', async () => {
    const got = await notes('window.__THREE__=1;Symbol.for("react.transitional.element");new Worker(u);".x{--tw-ring:1}"');
    expect(got).toEqual({ technologies: ['React', 'Three.js', 'Tailwind CSS', 'Workers'], notes: [] });
  });
  it('prévient quand le programme vient d’Internet', async () => {
    const page = `<script type="importmap">{"imports":{"react":"https://aistudiocdn.com/react","three/":"https://esm.sh/three/","d3":"https://esm.sh/d3"}}</script><script src="//unpkg.com/pixi.js"></script>${PAGE}`;
    const [first] = (await notes('import{useState}from"react";const a=await import("three/addons/x.js")', page)).notes;
    expect(first).toMatchObject({ level: 'missing' });
    expect(first!.text).toContain('(unpkg.com, aistudiocdn.com, esm.sh)');
  });
  it('ne s’alarme pas des restes d’AI Studio dans un projet construit, sauf pour sa mise en forme', async () => {
    const list = '<script type="importmap">{"imports":{"react":"https://aistudiocdn.com/react@^19"}}</script>';
    expect((await notes('var react="react";console.log("from here")', `${list}${PAGE}`)).notes).toEqual([]);
    for (const src of ['https://cdn.tailwindcss.com', '//cdn.tailwindcss.com?plugins=forms', 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4', 'https://unpkg.com/@tailwindcss/browser@4']) {
      const got = (await notes('1', `${list}<script src="${src}"></script>${PAGE}`)).notes;
      expect(got, src).toEqual([{ level: 'limited', text: expect.stringContaining('Installe Tailwind avec Vite') as string }]);
    }
  });
  it('prévient de ce qui ne marchera pas', async () => {
    const got = (await notes('new WebSocket(u);indexedDB.open("x");navigator.mediaDevices.getUserMedia({});navigator.geolocation.getCurrentPosition(f)')).notes;
    expect(got.map((n) => n.level)).toEqual(['limited', 'limited', 'limited', 'limited']);
  });
});

describe('ranger un projet web dans un seul fichier (15-2)', () => {
  const manifest = (orientation: unknown) => ({ 'index.html': `${PAGE}<link rel="manifest" href="./app.json">`, 'app.json': JSON.stringify({ name: 'Bastion', orientation }) });

  it('le relit tel quel, sous le nom choisi, sans clé ni carte du code', async () => {
    const key = `AIza${'Sy0'.repeat(11)}Ab`;
    const noise = crypto.getRandomValues(new Uint8Array(5000));
    const app = await read({ ...APP, 'assets/index.js': `const k="${key}";${'console.log("encore");'.repeat(500)}`, 'assets/index.js.map': key, 'sons/bruit été.bin': noise });
    const packed = await packWebApp(app, 'Mon jeu à moi');
    // Les textes sont compressés ; ce qui ne gagne rien est rangé tel quel.
    expect(packed.length).toBeLessThan(noise.length + 4000);
    expect(Buffer.from(packed).includes(key)).toBe(false);
    expect(Buffer.from(packed).indexOf('forge-web.json')).toBe(30);
    const back = await unpackWebApp(new Blob([packed as BlobPart]));
    expect({ ...back, files: [] }).toEqual({ ...app, name: 'Mon jeu à moi', files: [] });
    expect(back.files.map((f) => [f.path, f.type])).toEqual(app.files.map((f) => [f.path, f.type]));
    for (const [i, f] of back.files.entries()) expect(new Uint8Array(await f.blob.arrayBuffer())).toEqual(new Uint8Array(await app.files[i]!.blob.arrayBuffer()));
    // Le même projet donne le même fichier.
    expect(await packWebApp(app, 'Mon jeu à moi')).toEqual(packed);
  });

  it('refuse un fichier abîmé, vide, ou qui n’est pas un projet', async () => {
    const packed = await packWebApp(await read(APP));
    const bad = packed.slice();
    bad[60] = bad[60]! ^ 1;
    await expect(unpackWebApp(new Blob([bad as BlobPart]))).rejects.toThrow('Le fichier du jeu est abîmé');
    await expect(unpackWebApp(new Blob([packed.slice(0, -40) as BlobPart]))).rejects.toThrow('abîmé');
    await expect(unpackWebApp(zip(APP))).rejects.toThrow('abîmé');
    await expect(unpackWebApp(zip({ 'forge-web.json': '{"format":1,"entry":"index.html"}' }))).rejects.toThrow('page d’accueil');
  });

  it('sait comment le jeu veut l’écran, et n’invente rien quand il ne dit rien', async () => {
    expect(await screenOf(await read({ ...APP, ...manifest('landscape') }))).toBe('landscape');
    expect(await screenOf(await read({ ...APP, ...manifest('portrait-primary') }))).toBe('portrait');
    for (const silent of ['natural', 'any', 7, undefined]) expect(await screenOf(await read({ ...APP, ...manifest(silent) }))).toBe('any');
    expect(await screenOf(await read(APP))).toBe('any');
  });
});
