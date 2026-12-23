/**
 * Ajouter des ressources à un programme Windows (format « PE », décrit par Microsoft :
 * https://learn.microsoft.com/windows/win32/debug/pe-format).
 *
 * En clair : un `.exe` est une boîte rangée en sections. Windows lit l'icône, le nom et la version d'un
 * programme dans sa section de ressources (`.rsrc`). Forge en écrit une nouvelle à la fin du fichier et
 * met à jour le sommaire. Le programme lui-même n'est pas touché.
 */
import { alignUp, concat, DesktopAppError, padded, u16, u32, utf8 } from './bytes.ts';

/** Les familles de ressources utilisées ici (`RT_…` chez Microsoft). */
export const RESOURCE = { icon: 3, data: 10, iconGroup: 14, version: 16, manifest: 24 } as const;

export interface Resource {
  type: number;
  id: number;
  bytes: Uint8Array;
}

const wrong = () => new DesktopAppError('Le lecteur Windows rangé dans Forge n’est pas lisible. Mets Forge à jour, puis recommence.');

/** La section `.rsrc` : un arbre à trois étages (famille, numéro, langue), puis les contenus. */
export function resourceSection(resources: readonly Resource[], address: number): Uint8Array {
  const types = [...new Set(resources.map((r) => r.type))].sort((a, b) => a - b);
  const sorted = types.flatMap((type) => resources.filter((r) => r.type === type).sort((a, b) => a.id - b.id));
  const DIRECTORY = 16;
  const ENTRY = 8;
  const SUB = 0x80000000;
  const directory = (entries: (readonly [id: number, target: number])[]) => concat(u32(0, 0), u16(0, 0, 0, entries.length), ...entries.map(([id, target]) => u32(id, target)));

  const typesAt = DIRECTORY + types.length * ENTRY;
  const languagesAt = typesAt + types.length * DIRECTORY + sorted.length * ENTRY;
  const leavesAt = languagesAt + sorted.length * (DIRECTORY + ENTRY);
  const contentsAt = alignUp(leavesAt + sorted.length * 16, 8);

  let at = typesAt;
  const typeEntries = types.map((type) => {
    const entry = [type, SUB + at] as const;
    at += DIRECTORY + sorted.filter((r) => r.type === type).length * ENTRY;
    return entry;
  });
  const ids = types.map((type) => directory(sorted.flatMap((r, i) => (r.type === type ? [[r.id, SUB + languagesAt + i * (DIRECTORY + ENTRY)] as const] : []))));
  const languages = sorted.map((_, i) => directory([[0, leavesAt + i * 16]]));
  let content = contentsAt;
  const leaves = sorted.map((r) => {
    const leaf = u32(address + content, r.bytes.length, 0, 0);
    content += alignUp(r.bytes.length, 8);
    return leaf;
  });
  return concat(padded(concat(directory(typeEntries), ...ids, ...languages, ...leaves), 8), ...sorted.map((r) => padded(r.bytes, 8)));
}

/** Le même programme, avec ces ressources (elles remplacent les siennes, s'il en a). */
export function withResources(program: Uint8Array, resources: readonly Resource[]): Uint8Array {
  const view = new DataView(program.buffer, program.byteOffset, program.byteLength);
  if (program.length < 0x40 || view.getUint16(0, true) !== 0x5a4d) throw wrong();
  const pe = view.getUint32(0x3c, true);
  if (pe + 24 + 240 > program.length || view.getUint32(pe, true) !== 0x4550) throw wrong();
  const X64 = 0x8664;
  const PE32_PLUS = 0x20b;
  const optional = pe + 24;
  if (view.getUint16(pe + 4, true) !== X64 || view.getUint16(pe + 20, true) !== 240 || view.getUint16(optional, true) !== PE32_PLUS) throw wrong();

  const count = view.getUint16(pe + 6, true);
  const table = optional + 240;
  const slot = table + count * 40;
  const headers = view.getUint32(optional + 60, true);
  const sectionAlign = view.getUint32(optional + 32, true);
  const fileAlign = view.getUint32(optional + 36, true);
  const signature = view.getUint32(optional + 112 + 4 * 8, true);
  // Il faut une place libre dans le sommaire. Un programme signé ne se modifie pas : sa signature ne vaudrait plus rien.
  if (count === 0 || headers > program.length || slot + 40 > headers || program.subarray(slot, slot + 40).some((b) => b !== 0) || !sectionAlign || !fileAlign || signature) throw wrong();

  let end = 0;
  for (let i = 0; i < count; i++) {
    const s = table + i * 40;
    end = Math.max(end, view.getUint32(s + 12, true) + Math.max(view.getUint32(s + 8, true), view.getUint32(s + 16, true)));
  }
  const address = alignUp(end, sectionAlign);
  const section = resourceSection(resources, address);
  const stored = padded(section, fileAlign);
  const before = padded(program, fileAlign);
  const out = concat(before, stored);

  const header = new DataView(out.buffer);
  out.set(utf8('.rsrc'), slot);
  header.setUint32(slot + 8, section.length, true);
  header.setUint32(slot + 12, address, true);
  header.setUint32(slot + 16, stored.length, true);
  header.setUint32(slot + 20, before.length, true);
  // Des données initialisées, à lire seulement : ni écriture, ni exécution.
  header.setUint32(slot + 36, 0x40000040, true);
  header.setUint16(pe + 6, count + 1, true);
  header.setUint32(optional + 8, header.getUint32(optional + 8, true) + stored.length, true);
  header.setUint32(optional + 56, alignUp(address + section.length, sectionAlign), true);
  // Pas de somme de contrôle : Windows ne la demande qu'aux pilotes.
  header.setUint32(optional + 64, 0, true);
  header.setUint32(optional + 112 + 2 * 8, address, true);
  header.setUint32(optional + 112 + 2 * 8 + 4, section.length, true);
  return out;
}
