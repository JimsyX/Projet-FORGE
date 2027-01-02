import { describe, expect, it } from 'vitest';
import { borealPack, packEnabled, packFiles } from '../boreal-pack.ts';

describe('paquet de données des personnages BoréalFX', () => {
  it('range le corps, les images, les départs et les personnages prêts', async () => {
    const files = [...(await packFiles()).keys()];
    expect(files).toEqual(expect.arrayContaining(['corps.bin', 'images/yeux-blue.png', 'presets/ines.jpg', 'ready/lea.glb', 'ready/malik.glb']));
    expect(files.some((f) => f.endsWith('README.md'))).toBe(false);
  });

  it('le paquet est construit, sauf avec BOREAL_PACK=0', async () => {
    expect(packEnabled({})).toBe(true);
    expect(packEnabled({ BOREAL_PACK: '0' })).toBe(false);
    expect(packEnabled({ BOREAL_PACK: '1' })).toBe(true);
    const emitted: string[] = [];
    const run = async (enabled: boolean) => {
      const plugin = borealPack(enabled);
      await (plugin.generateBundle as unknown as (this: { emitFile: (f: { fileName: string }) => void }) => Promise<void>).call({ emitFile: (f) => void emitted.push(f.fileName) });
    };
    await run(false);
    expect(emitted).toEqual([]);
    await run(true);
    expect(emitted).toContain('boreal/characters/corps.bin');
  });
});
