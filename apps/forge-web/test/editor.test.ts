import { afterEach, describe, expect, it, vi } from 'vitest';
import { forPhone, withoutMonaco } from '../vite.config.ts';

/** Le module relu comme au démarrage, sur un appareil donné (l'appareil est regardé une seule fois). */
async function on(userAgent: string, touchOnly: boolean, phone = false) {
  vi.resetModules();
  vi.stubGlobal('navigator', { userAgent });
  vi.stubGlobal('matchMedia', () => ({ matches: touchOnly }));
  vi.stubGlobal('__FORGE_PHONE__', phone);
  return import('../src/editor/types.ts');
}

const PC = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const STYLUS_PHONE = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/113.0 Mobile Safari/537.36';

afterEach(() => vi.unstubAllGlobals());

describe('Choix de l’éditeur de code', () => {
  it('ordinateur : Monaco ; écran tactile sans souris : CodeMirror', async () => {
    expect((await on(PC, false)).preferredEngine()).toBe('monaco');
    expect((await on(PC, true)).preferredEngine()).toBe('codemirror');
  });

  it('téléphone à stylet, qui annonce un pointeur précis : CodeMirror quand même, Monaco au choix', async () => {
    const m = await on(STYLUS_PHONE, false);
    expect(m.preferredEngine()).toBe('codemirror');
    expect(m.EDITORS).toEqual(['monaco', 'codemirror']);
  });

  it('application de téléphone : CodeMirror seul, même demandé autrement', async () => {
    const m = await on(PC, false, true);
    expect(m.EDITORS).toEqual(['codemirror']);
    expect(m.preferredEngine()).toBe('codemirror');
    expect((await m.loadEngine('monaco')).id).toBe('codemirror');
  });
});

describe('Construction pour téléphone', () => {
  it('reconnaît les cibles annoncées par Tauri', () => {
    // Valeurs relevées avec le vrai outil (Tauri 2.13.1) ; « androideabi » : téléphones 32 bits.
    for (const p of ['android', 'androideabi', 'ios']) expect(forPhone(p), p).toBe(true);
    for (const p of ['linux', 'windows', 'darwin', '']) expect(forPhone(p), p).toBe(false);
  });

  it('ne lit jamais Monaco, et laisse les autres fichiers tranquilles', () => {
    const resolve = withoutMonaco().resolveId as (source: string, importer?: string) => string | null;
    expect(resolve('./monaco.ts', '/x/apps/forge-web/src/editor/types.ts')).toBe('/x/apps/forge-web/src/editor/codemirror.ts');
    expect(resolve('./monaco.ts', 'C:\\x\\apps\\forge-web\\src\\editor\\types.ts')).toBe('C:\\x\\apps\\forge-web\\src\\editor\\codemirror.ts');
    expect(resolve('./codemirror.ts', '/x/apps/forge-web/src/editor/types.ts')).toBeNull();
    expect(resolve('./monaco.ts', '/x/node_modules/autre/types.ts')).toBeNull();
    expect(resolve('./monaco.ts')).toBeNull();
  });

  it('un seul fichier demande Monaco : celui où il est remplacé', () => {
    const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
    const asking = Object.entries(sources).filter(([, text]) => /['"][^'"]*(\/monaco\.ts|monaco-editor)/.test(text)).map(([file]) => file);
    expect(asking.sort()).toEqual(['../src/editor/monaco.ts', '../src/editor/types.ts']);
  });
});
