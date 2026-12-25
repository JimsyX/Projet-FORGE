// Une page web rangée dans le lecteur pour ordinateur (14l-2) : ce que Windows et Linux y liront.
// Le vrai lecteur, lancé sous Windows et sous Linux : tests/desktop/play.ts, en CI.
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { makeLinuxApp, makeWindowsApp, type Picture } from '../src/index.ts';

const ID = '0123456789abcdef';
const page = new TextEncoder().encode('<!DOCTYPE html><title>Le jeu</title>');
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const read = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Une image dont le premier point (en haut à gauche) est transparent, et les autres orange. */
const picture = (side: number): Picture => ({ side, rgba: Uint8Array.from({ length: side * side * 4 }, (_, i) => (i < 4 ? 0 : [255, 120, 10, 255][i & 3]!)) });

/** Le plus petit programme Windows 64 bits que ce code accepte : un sommaire et une section. */
function program({ sections = 1, signed = 0, machine = 0x8664 } = {}): Uint8Array {
  const bytes = new Uint8Array(0x600);
  const v = read(bytes);
  const pe = 0x80;
  v.setUint16(0, 0x5a4d, true);
  v.setUint32(0x3c, pe, true);
  v.setUint32(pe, 0x4550, true);
  v.setUint16(pe + 4, machine, true);
  v.setUint16(pe + 6, sections, true);
  v.setUint16(pe + 20, 240, true);
  const optional = pe + 24;
  v.setUint16(optional, 0x20b, true);
  v.setUint32(optional + 32, 0x1000, true);
  v.setUint32(optional + 36, 0x200, true);
  v.setUint32(optional + 56, 0x2000, true);
  v.setUint32(optional + 60, 0x400, true);
  v.setUint32(optional + 64, 0x1234, true);
  v.setUint32(optional + 144, signed, true);
  for (let i = 0; i < sections; i++) {
    const s = optional + 240 + i * 40;
    bytes.set(new TextEncoder().encode('.text'), s);
    v.setUint32(s + 8, 0x123, true);
    v.setUint32(s + 12, 0x1000, true);
    v.setUint32(s + 16, 0x200, true);
    v.setUint32(s + 20, 0x400, true);
  }
  bytes.fill(0xc3, 0x400);
  return bytes;
}

/** Les ressources, retrouvées comme le fait Windows : sommaire → arbre (famille, numéro, langue) → contenu. */
function resources(exe: Uint8Array): Map<string, Uint8Array> {
  const v = read(exe);
  const pe = v.getUint32(0x3c, true);
  const address = v.getUint32(pe + 24 + 112 + 16, true);
  const sections = Array.from({ length: v.getUint16(pe + 6, true) }, (_, i) => pe + 24 + 240 + i * 40);
  const at = (rva: number) => {
    const s = sections.find((o) => rva >= v.getUint32(o + 12, true) && rva < v.getUint32(o + 12, true) + v.getUint32(o + 8, true))!;
    return rva - v.getUint32(s + 12, true) + v.getUint32(s + 20, true);
  };
  const base = at(address);
  const entries = (offset: number) =>
    Array.from({ length: v.getUint16(base + offset + 14, true) }, (_, i) => {
      const e = base + offset + 16 + i * 8;
      return [v.getUint32(e, true), v.getUint32(e + 4, true) & 0x7fffffff] as const;
    });
  const found = new Map<string, Uint8Array>();
  for (const [type, ids] of entries(0)) {
    for (const [id, languages] of entries(ids)) {
      for (const [, leaf] of entries(languages)) {
        const start = at(v.getUint32(base + leaf, true));
        found.set(`${type}/${id}`, exe.slice(start, start + v.getUint32(base + leaf + 4, true)));
      }
    }
  }
  return found;
}

/** Les morceaux d'un paquet, relus comme le lecteur (pack.rs). */
function pack(bytes: Uint8Array): Record<string, Uint8Array> {
  expect(text(bytes.subarray(0, 8))).toBe('FORGEAPP');
  expect(read(bytes).getUint32(8, true)).toBe(1);
  const parts: Record<string, Uint8Array> = {};
  for (let at = 12; at < bytes.length; ) {
    const length = read(bytes).getUint32(at + 4, true);
    parts[text(bytes.subarray(at, at + 4))] = bytes.slice(at + 8, at + 8 + length);
    at += 8 + length;
  }
  return parts;
}

const windows = { name: 'L’île d’Éloïse', id: ID, page, version: '1.2.3', fileName: 'L’île d’Éloïse.exe' };

describe('Une application Windows', () => {
  it('porte la page, le nom, la version et les icônes, sans toucher au programme', () => {
    const model = program();
    const big = new Uint8Array([1, 2, 3]);
    const exe = makeWindowsApp(model, { ...windows, icons: [picture(16), picture(48)], bigIcon: big });
    const found = resources(exe);
    expect([...found.keys()]).toEqual(['3/1', '3/2', '3/3', '10/1', '14/1', '16/1', '24/1']);

    const game = pack(found.get('10/1')!);
    expect(text(game['NOM.']!)).toBe('L’île d’Éloïse');
    expect(text(game.NUME!)).toBe(ID);
    expect(game.PAGE).toEqual(page);
    // Sous Windows, l'icône de la fenêtre est celle du fichier.
    expect(game.ICON).toBeUndefined();

    const info = new TextDecoder('utf-16le').decode(found.get('16/1')!);
    for (const said of ['ProductName\0', 'FileDescription\0', 'L’île d’Éloïse\0', '1.2.3\0', 'L’île d’Éloïse.exe\0']) expect(info).toContain(said);
    expect(read(found.get('16/1')!).getUint16(0, true)).toBe(found.get('16/1')!.length);
    expect(text(found.get('24/1')!)).toContain('level="asInvoker"');

    // Le programme d'avant est là, au même endroit ; seul le sommaire a changé.
    expect(exe.subarray(0x400, 0x600)).toEqual(model.subarray(0x400, 0x600));
    const v = read(exe);
    expect(v.getUint16(0x80 + 6, true)).toBe(2);
    expect(v.getUint32(0x80 + 24 + 64, true)).toBe(0);
    expect(v.getUint32(0x80 + 24 + 56, true) % 0x1000).toBe(0);
    expect(exe.length % 0x200).toBe(0);
  });

  it('range les petites icônes de bas en haut, en bleu-vert-rouge, avec leur transparence', () => {
    const found = resources(makeWindowsApp(program(), { ...windows, icons: [picture(16)] }));
    const icon = found.get('3/1')!;
    const v = read(icon);
    expect([v.getUint32(0, true), v.getUint32(4, true), v.getUint32(8, true), v.getUint16(14, true)]).toEqual([40, 16, 32, 32]);
    expect(icon.length).toBe(40 + 16 * 16 * 4 + 16 * 4);
    expect([...icon.subarray(40, 44)]).toEqual([10, 120, 255, 255]);
    // Le point transparent, en haut à gauche, est au début de la dernière ligne.
    const last = 40 + 15 * 16 * 4;
    expect([...icon.subarray(last, last + 8)]).toEqual([0, 0, 0, 0, 10, 120, 255, 255]);
    expect(icon[40 + 1024 + 15 * 4]).toBe(0x80);
    const group = found.get('14/1')!;
    expect([...group]).toEqual([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, ...new Uint8Array(new Uint32Array([icon.length]).buffer), 1, 0]);
  });

  it('se fait sans icône, et donne les mêmes octets pour le même jeu', () => {
    const exe = makeWindowsApp(program(), windows);
    expect([...resources(exe).keys()]).toEqual(['10/1', '16/1', '24/1']);
    expect(makeWindowsApp(program(), windows)).toEqual(exe);
  });

  it('refuse un lecteur illisible, signé, trop plein ou fait pour une autre machine', () => {
    for (const model of [new Uint8Array(10), new Uint8Array(4096), program({ signed: 0x600 }), program({ machine: 0x14c }), program({ sections: 15 }), program().subarray(0, 0x100)]) {
      expect(() => makeWindowsApp(model, windows)).toThrow(/lecteur Windows/);
    }
  });

  it('refuse une version, un dossier ou un contenu qui ne vont pas', () => {
    expect(() => makeWindowsApp(program(), { ...windows, version: '1.2' })).toThrow(/version/);
    expect(() => makeWindowsApp(program(), { ...windows, version: '70000.0.0' })).toThrow(/version/);
    expect(() => makeWindowsApp(program(), { ...windows, id: '../../secret' })).toThrow(/dossier/);
    expect(() => makeWindowsApp(program(), { ...windows, page: new Uint8Array() })).toThrow(/page/);
  });
});

/** Les fichiers d'une archive « .tar.gz » : chemin, droits, contenu. */
function untar(archive: Uint8Array) {
  const bytes = new Uint8Array(gunzipSync(archive));
  const files: { path: string; mode: number; bytes: Uint8Array }[] = [];
  const field = (at: number, size: number) => text(bytes.subarray(at, at + size)).split('\0')[0]!;
  for (let at = 0; bytes[at] !== 0; ) {
    const header = bytes.slice(at, at + 512);
    const sum = parseInt(field(at + 148, 8), 8);
    header.fill(32, 148, 156);
    expect(header.reduce((a, b) => a + b, 0)).toBe(sum);
    const size = parseInt(field(at + 124, 12), 8);
    const folder = field(at + 345, 155);
    files.push({ path: (folder ? `${folder}/` : '') + field(at, 100), mode: parseInt(field(at + 100, 8), 8), bytes: bytes.slice(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

describe('Une application Linux', () => {
  const model = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3]);
  const linux = { name: 'L’île d’Éloïse', id: ID, page, fileName: 'L’île d’Éloïse' };

  it('est une archive : le programme, qui a le droit de se lancer, et un mode d’emploi', async () => {
    const files = untar(await makeLinuxApp(model, { ...linux, icon: picture(64) }));
    expect(files.map((f) => [f.path, f.mode])).toEqual([
      ['L’île d’Éloïse/', 0o755],
      ['L’île d’Éloïse/L’île d’Éloïse', 0o755],
      ['L’île d’Éloïse/LISEZ-MOI.txt', 0o644],
    ]);
    const { bytes } = files[1]!;
    expect(bytes.subarray(0, model.length)).toEqual(model);
    expect(text(bytes.subarray(-8))).toBe('FORGEFIN');
    const length = read(bytes).getUint32(bytes.length - 12, true);
    expect(length).toBe(bytes.length - 12 - model.length);
    const game = pack(bytes.slice(model.length, -12));
    expect(text(game['NOM.']!)).toBe('L’île d’Éloïse');
    expect(game.PAGE).toEqual(page);
    expect(game.ICON).toEqual(picture(64).rgba);
    expect(text(files[2]!.bytes)).toContain('libwebkit2gtk-4.1-0');
  });

  it('raccourcit un nom très long sans couper une lettre', async () => {
    const [folder, file] = untar(await makeLinuxApp(model, { ...linux, fileName: 'é'.repeat(60) }));
    expect(folder!.path).toBe(`${'é'.repeat(45)}/`);
    expect(file!.path).toBe(`${'é'.repeat(45)}/${'é'.repeat(45)}`);
  });

  it('refuse un lecteur illisible', async () => {
    await expect(makeLinuxApp(new Uint8Array(20), linux)).rejects.toThrow(/lecteur Linux/);
  });
});

describe('Un jeu web (15-2)', () => {
  const model = new Uint8Array([0x7f, 0x45, 0x4c, 0x46]);
  const web = { frame: new TextEncoder().encode('<!DOCTYPE html>boîte'), files: new Uint8Array([0x50, 0x4b, 3, 4]), screen: 'portrait' as const };

  it('part avec la page de son cadre, ses fichiers et la forme de sa fenêtre', async () => {
    const [, file] = untar(await makeLinuxApp(model, { name: 'Bastion', id: ID, page, fileName: 'Bastion', web }));
    const linux = pack(file!.bytes.slice(model.length, -12));
    expect([linux.PAGE, linux.BOIT, linux.JEUW, text(linux.ECRA!)]).toEqual([page, web.frame, web.files, 'debout']);
    const game = pack(resources(makeWindowsApp(program(), { ...windows, web: { ...web, screen: 'any' } })).get('10/1')!);
    expect([game.PAGE, game.BOIT, game.JEUW, text(game.ECRA!)]).toEqual([page, web.frame, web.files, 'libre']);
    // Un jeu de Forge, lui, ne change pas d'un octet.
    expect(Object.keys(pack(resources(makeWindowsApp(program(), windows)).get('10/1')!))).toEqual(['NOM.', 'NUME', 'PAGE']);
  });

  it('n’est pas fait s’il en manque un morceau', async () => {
    for (const broken of [{ ...web, frame: new Uint8Array() }, { ...web, files: new Uint8Array() }]) {
      await expect(makeLinuxApp(model, { name: 'Bastion', id: ID, page, fileName: 'Bastion', web: broken })).rejects.toThrow(/cadre/);
    }
  });
});
