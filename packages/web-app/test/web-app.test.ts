import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { packWebApp, readWebApp, screenOf, unpackWebApp, WebAppError, whatIs } from '../src/index.ts';
import { flashGame, loveGame, scratchGame } from './played.ts';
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
});

describe('reconnaître un fichier de jeu', () => {
  const blob = (content: string | Uint8Array) => new Blob([content as BlobPart]);
  const signed = (...bytes: number[]) => blob(new Uint8Array([...bytes, ...new Uint8Array(200)]));

  it('d’après ce qu’il contient, pas d’après son nom', async () => {
    expect(await whatIs(zip(APP))).toBe('zip');
    expect(await whatIs(zip({ 'game.json': '{}', 'scenes/main.forge-scene.json': '{}' }), 'jeu.zip')).toBe('forge');
    // Une page web a le droit d'avoir un « game.json » ou un « project.json » à elle.
    for (const own of ['game.json', 'project.json', 'main.lua']) expect(await whatIs(zip({ ...APP, [own]: '{}' }))).toBe('zip');
    expect(await whatIs(blob('{"$forgeBundle":1}'))).toBe('json');
    expect(await whatIs(blob('\ufeff\n<!-- enregistrée depuis un site -->\n<!DOCTYPE HTML><p>x'))).toBe('page');
    expect(await whatIs(blob('un texte'), 'Mon jeu.HTML')).toBe('page');
    expect(await whatIs(blob(''))).toBe('unknown');
  });

  it('dit pourquoi un autre genre de fichier ne s’ouvre pas', async () => {
    const refused: [string, Blob, string][] = [
      ['jeu.exe', signed(0x4d, 0x5a), 'programme pour ordinateur'],
      ['windows.zip', zip({ 'Jeu/Jeu.exe': 'MZ', 'Jeu/lisez-moi.html': '<p>Merci' }), 'programme pour ordinateur'],
      ['jeu.apk', zip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'x' }), 'application Android'],
      ['jeu.ipa', zip({ 'Payload/Jeu.app/Info.plist': 'x' }), 'iPhone'],
      // Une application sans leurs lecteurs (Forge) renvoie vers Boreal.
      ['jeu.swf', blob(flashGame()), 'jeu Flash (.swf), pas un projet web : ajoute-le à la ludothèque BoréalFX'],
      ['jeu.love', blob(loveGame()), 'jeu LÖVE (.love), pas un projet web : ajoute-le à la ludothèque BoréalFX'],
      ['jeu.sb3', blob(scratchGame()), 'jeu Scratch (.sb3), pas un projet web : ajoute-le à la ludothèque BoréalFX'],
      ['jeu.sb', blob('ScratchV01'), 'jeu Scratch (.sb3), pas un projet web : ajoute-le à la ludothèque BoréalFX'],
      ['jeu.7z', signed(0x37, 0x7a, 0xbc, 0xaf), 'refais un .zip'],
      ['jeu.forgejeu', zip({ 'game.json': '{}' }), 'ajoute-le à la ludothèque BoréalFX'],
      ['photo.png', signed(0x89, 0x50, 0x4e, 0x47), 'ni un .zip, ni une page .html'],
    ];
    for (const [name, file, why] of refused) await expect(readWebApp(file, name), name).rejects.toThrow(why);
  });
});

describe('les autres façons de donner un jeu web', () => {
  // Dans un navigateur, le décodeur se charge à son adresse ; ici, on répond à sa place.
  beforeAll(() => void vi.stubGlobal('fetch', async () => new Response(readFileSync(createRequire(import.meta.url).resolve('brotli-dec-wasm/web/bg.wasm')))));
  afterAll(() => void vi.unstubAllGlobals());

  it('une seule page, qui contient tout', async () => {
    const story = '<!DOCTYPE html><html><head><title>La grotte</title></head><body><tw-storydata name="La grotte"></tw-storydata><script>1</script></body></html>';
    const app = await readWebApp(new Blob([story]), 'grotte.html');
    expect(app).toMatchObject({ name: 'La grotte', entry: 'index.html', compatibility: { technologies: ['Twine'] } });
    expect((await readWebApp(new Blob(['<html><script>1</script>']), 'mon-jeu.html')).name).toBe('mon jeu');
    // Seule, une page qui a besoin d'un autre fichier ne ferait rien : on dit lequel.
    await expect(readWebApp(new Blob([PAGE]), 'jeu.html')).rejects.toThrow('assets/index.js');
  });

  it('un accueil qui ne s’appelle pas index.html, comme ceux de Godot', async () => {
    const page = '<title>Mon Jeu</title><script src="Mon%20Jeu.js"></script><script>const GODOT_CONFIG = {}; const GODOT_THREADS_ENABLED = false;</script>';
    const godot = { 'Mon Jeu.html': page, 'Mon Jeu.js': '1', 'Mon Jeu.wasm': 'x', 'Mon Jeu.pck': 'x', 'licence.html': '<p>Merci' };
    const app = await read(godot);
    expect(app).toMatchObject({ entry: 'Mon Jeu.html', name: 'Mon Jeu', compatibility: { technologies: ['Godot', 'WebAssembly'], notes: [] } });
    expect((await unpackWebApp(new Blob([(await packWebApp(app)) as BlobPart]))).entry).toBe('Mon Jeu.html');
    const threads = await read({ ...godot, 'Mon Jeu.html': page.replace('= false', '= true') });
    expect(threads.compatibility.notes).toEqual([{ level: 'missing', text: expect.stringContaining('Thread Support') as string }]);
    // « index.html » passe toujours devant, même écrit en majuscules, et une page vide ne compte pas.
    expect((await read({ 'credits.html': '<script>1</script>', 'www/Index.HTML': '<script>2</script>', 'index.html': '' })).entry).toBe('Index.HTML');
  });

  it('un programme absent n’empêche pas les autres', async () => {
    const app = await read({ ...APP, 'index.html': `${PAGE}<script src="/_vercel/insights/script.js"></script>` });
    expect(app.files).toHaveLength(2);
  });

  it('un .zip rangé dans un .zip, la version web d’abord', async () => {
    const web = packZip(APP, { deflate: true });
    expect((await read({ 'jeu-windows.zip': packZip({ 'jeu.exe': 'MZ' }), 'jeu-web.zip': web, 'lisez-moi.txt': 'x' })).name).toBe('Mon jeu & moi');
    // Un seul étage : pas de poupées russes.
    await expect(read({ 'a.zip': packZip({ 'b.zip': web }) })).rejects.toThrow('page d’accueil');
    // Une application Android faite avec du web contient le jeu web.
    expect((await read({ 'AndroidManifest.xml': 'x', 'assets/public/index.html': PAGE, 'assets/public/assets/index.js': '1' })).files).toHaveLength(2);
  });

  it('les fichiers que Unity compresse d’avance, rendus comme le ferait un hébergeur', async () => {
    const code = 'var unityFramework=1;'.repeat(200);
    const data = crypto.getRandomValues(new Uint8Array(3000));
    const unity = {
      'index.html': '<title>Jeu Unity</title><script>s.src="Build/jeu.loader.js"</script>',
      'Build/jeu.loader.js': 'function createUnityInstance(){}',
      'Build/jeu.framework.js.br': new Uint8Array(brotliCompressSync(code)),
      'Build/jeu.data.gz': new Uint8Array(gzipSync(data)),
      'niveaux/carte.json.gz': new Uint8Array(gzipSync('{}')),
    };
    const app = await read(unity);
    const file = (path: string) => app.files.find((f) => f.path === path)!;
    expect(app.compatibility.technologies).toEqual(['Unity']);
    expect([file('Build/jeu.framework.js.br').type, await file('Build/jeu.framework.js.br').blob.text()]).toEqual(['text/javascript', code]);
    expect(new Uint8Array(await file('Build/jeu.data.gz').blob.arrayBuffer())).toEqual(data);
    // Ailleurs, un « .gz » est au jeu : c'est lui qui l'ouvre.
    expect(new Uint8Array(await file('niveaux/carte.json.gz').blob.arrayBuffer())).toEqual(unity['niveaux/carte.json.gz']);
    await expect(read({ ...unity, 'Build/jeu.framework.js.br': 'pas du brotli' })).rejects.toThrow('abîmé : Build/jeu.framework.js.br');
  });

  it('arrête un fichier compressé qui grossit sans fin', async () => {
    const { unpackServed } = await import('../src/archive.ts');
    const zeros = new Uint8Array(6 * 1024 * 1024);
    for (const [path, bytes] of [['a.br', brotliCompressSync(zeros)], ['a.gz', gzipSync(zeros)]] as const) {
      expect((await unpackServed(new Uint8Array(bytes), path, zeros.length)).length).toBe(zeros.length);
      await expect(unpackServed(new Uint8Array(bytes), path, zeros.length - 1)).rejects.toThrow('trop lourd une fois ouvert');
    }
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
    const got = (await notes('new WebSocket(u);navigator.mediaDevices.getUserMedia({});navigator.geolocation.getCurrentPosition(f)')).notes;
    expect(got.map((n) => n.level)).toEqual(['limited', 'limited', 'limited']);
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
