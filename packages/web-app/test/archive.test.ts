import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { openArchive } from '../src/archive.ts';
import { packZip } from './zip.ts';

const LIMITS = { maxBytes: 1_000_000, maxFiles: 20, maxUnpacked: 2_000_000 };
const open = (bytes: Uint8Array, limits = LIMITS) => openArchive(new Blob([bytes as BlobPart]), limits);
const text = async (file: { read(): Promise<Uint8Array> }) => new TextDecoder().decode(await file.read());

describe('lire un .zip venu d’ailleurs', () => {
  it('lit les fichiers rangés et compressés, sans les dossiers', async () => {
    const files = await open(packZip({ 'dist/': '', 'dist/a.txt': 'bonjour', 'dist/été.txt': 'é'.repeat(500) }, { deflate: true }));
    expect(files.map((f) => f.path)).toEqual(['dist/a.txt', 'dist/été.txt']);
    expect(await text(files[0]!)).toBe('bonjour');
    expect(await text(files[1]!)).toBe('é'.repeat(500));
    const plain = await open(packZip({ 'a.txt': 'tel quel' }));
    expect(await text(plain[0]!)).toBe('tel quel');
  });

  it('refuse ce qui sortirait du dossier, et les doublons', async () => {
    for (const path of ['../a.txt', 'a/../../b', '/etc/passwd', 'C:\\x', 'a/./b']) await expect(open(packZip({ [path]: 'x' }))).rejects.toThrow('refusé');
    await expect(open(packZip([['a.txt', '1'], ['a.txt', '2']]))).rejects.toThrow('double');
  });

  it('refuse un fichier trop lourd, trop rempli, ou trop gros une fois ouvert', async () => {
    const zip = packZip({ 'a.txt': 'x'.repeat(1000), 'b.txt': 'y'.repeat(1000) }, { deflate: true });
    await expect(open(zip, { ...LIMITS, maxBytes: 10 })).rejects.toThrow('trop lourd');
    await expect(open(zip, { ...LIMITS, maxFiles: 1 })).rejects.toThrow('trop de fichiers');
    await expect(open(zip, { ...LIMITS, maxUnpacked: 1500 })).rejects.toThrow('trop lourd une fois ouvert');
  });

  it('arrête un fichier qui grossit plus qu’annoncé, et voit un contenu abîmé', async () => {
    const real = new TextEncoder().encode('z'.repeat(50_000));
    const [bomb] = await open(packZip([['bombe.txt', deflateRawSync(real), { method: 8, size: 100, crc: crc32(real) }]]));
    await expect(bomb!.read()).rejects.toThrow('plus gros');
    const [bad] = await open(packZip([['a.txt', 'abc', { crc: 1 }]]));
    await expect(bad!.read()).rejects.toThrow('abîmé');
    const [cut] = await open(packZip([['a.txt', deflateRawSync(real).subarray(0, 10), { method: 8, size: real.length, crc: crc32(real) }]]));
    await expect(cut!.read()).rejects.toThrow(/abîmé|incomplet/);
  });

  it('refuse un mot de passe, et ce qui n’est pas un .zip', async () => {
    await expect(open(packZip([['a.txt', 'x', { flags: 1 }]]))).rejects.toThrow('mot de passe');
    await expect(open(new TextEncoder().encode('pas un zip du tout, mais assez long pour en avoir l’air'))).rejects.toThrow('pas un .zip');
    await expect(open(new Uint8Array(3))).rejects.toThrow('pas un .zip');
  });
});
