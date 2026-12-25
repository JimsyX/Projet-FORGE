/** Une application Windows : le lecteur, avec le nom, la version, l'icône et la page rangés en ressources. */
import { concat, DesktopAppError, padded, u16, u32, utf8 } from './bytes.ts';
import { writePack, type PackParts, type Picture } from './pack.ts';
import { RESOURCE, withResources, type Resource } from './pe.ts';

export interface WindowsParts extends Omit<PackParts, 'icon'> {
  /** « 1.2.3 ». */
  version: string;
  /** Le nom du fichier, tel qu'il est enregistré. */
  fileName: string;
  /** L'icône en plusieurs tailles (16, 32, 48…) : Windows prend la plus proche. */
  icons?: readonly Picture[] | undefined;
  /** L'icône en grand (256 × 256), en PNG. */
  bigIcon?: Uint8Array | undefined;
}

const utf16 = (text: string) => u16(...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)), 0);

/** Une petite icône, comme Windows la range depuis toujours : de bas en haut, en bleu-vert-rouge. */
function smallIcon({ side, rgba }: Picture): Uint8Array {
  if (rgba.length !== side * side * 4 || side > 255) throw new DesktopAppError('L’icône de l’application n’est pas valable.');
  const points = new Uint8Array(rgba.length);
  const maskRow = Math.ceil(side / 32) * 4;
  const mask = new Uint8Array(maskRow * side);
  for (let y = 0; y < side; y++) {
    const row = side - 1 - y;
    for (let x = 0; x < side; x++) {
      const from = (y * side + x) * 4;
      const to = (row * side + x) * 4;
      points[to] = rgba[from + 2]!;
      points[to + 1] = rgba[from + 1]!;
      points[to + 2] = rgba[from]!;
      points[to + 3] = rgba[from + 3]!;
      if (rgba[from + 3] === 0) mask[row * maskRow + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return concat(u32(40, side, side * 2), u16(1, 32), u32(0, points.length + mask.length, 0, 0, 0, 0), points, mask);
}

function iconResources(icons: readonly Picture[], big?: Uint8Array): Resource[] {
  const all = [...icons.map((i) => ({ side: i.side, bytes: smallIcon(i) })), ...(big ? [{ side: 256, bytes: big }] : [])];
  if (!all.length) return [];
  const group = concat(u16(0, 1, all.length), ...all.map(({ side, bytes }, i) => concat(new Uint8Array([side & 255, side & 255, 0, 0]), u16(1, 32), u32(bytes.length), u16(i + 1))));
  return [...all.map(({ bytes }, i) => ({ type: RESOURCE.icon, id: i + 1, bytes })), { type: RESOURCE.iconGroup, id: 1, bytes: group }];
}

/** « Propriétés → Détails » : le nom et la version que montre Windows (structure `VERSIONINFO`). */
function versionInfo({ name, version, fileName }: WindowsParts): Uint8Array {
  const numbers = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  if (!numbers || numbers.some((n) => n > 0xffff)) throw new DesktopAppError('La version s’écrit x.y.z, par exemple 0.1.0 (chaque nombre : 65535 au plus).');
  const [major, minor, patch] = numbers as [number, number, number];
  const block = (key: string, value: Uint8Array, size: number, text: 0 | 1, children: readonly Uint8Array[] = []) => {
    const head = padded(concat(u16(0, size, text), utf16(key)), 4);
    const all = concat(padded(concat(head, value), children.length ? 4 : 1), ...children.map((c, i) => (i < children.length - 1 ? padded(c, 4) : c)));
    all.set(u16(all.length), 0);
    return all;
  };
  const text = (key: string, value: string) => block(key, utf16(value), value.length + 1, 1);
  const FRENCH = 0x040c;
  const UNICODE = 0x04b0;
  const high = (major << 16) | minor;
  const low = patch << 16;
  const fixed = u32(0xfeef04bd, 0x10000, high >>> 0, low >>> 0, high >>> 0, low >>> 0, 0x3f, 0, 0x40004, 1, 0, 0, 0);
  const strings = block('040C04B0', new Uint8Array(), 0, 1, [
    text('FileDescription', name),
    text('FileVersion', version),
    text('OriginalFilename', fileName),
    text('ProductName', name),
    text('ProductVersion', version),
  ]);
  return block('VS_VERSION_INFO', fixed, fixed.length, 0, [
    block('StringFileInfo', new Uint8Array(), 0, 1, [strings]),
    block('VarFileInfo', new Uint8Array(), 0, 1, [block('Translation', u16(FRENCH, UNICODE), 4, 0)]),
  ]);
}

/** Ce que l'application dit à Windows : aucun droit d'administrateur, un affichage net, Windows 10 et 11. */
const MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness></windowsSettings></application>
</assembly>
`;

export function makeWindowsApp(model: Uint8Array, parts: WindowsParts): Uint8Array {
  return withResources(model, [
    ...iconResources(parts.icons ?? [], parts.bigIcon),
    { type: RESOURCE.data, id: 1, bytes: writePack({ name: parts.name, id: parts.id, page: parts.page, web: parts.web }) },
    { type: RESOURCE.version, id: 1, bytes: versionInfo(parts) },
    { type: RESOURCE.manifest, id: 1, bytes: utf8(MANIFEST) },
  ]);
}
