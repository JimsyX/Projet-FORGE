/** Une application Linux : le lecteur, avec le paquet à la fin, dans une archive `.tar.gz`. */
import { concat, DesktopAppError, padded, utf8 } from './bytes.ts';
import { appendPack, writePack, type PackParts } from './pack.ts';

export interface LinuxParts extends PackParts {
  /** Le nom du dossier et du programme dans l'archive. */
  fileName: string;
}

interface TarEntry {
  path: string;
  bytes?: Uint8Array;
  /** Les droits : `0o755` pour un programme ou un dossier, `0o644` pour un texte. */
  mode: number;
}

/**
 * Une archive « ustar ». Elle existe pour une raison : elle garde le droit de lancer le programme, que
 * perdent un ZIP ou un fichier seul. La date est fixe : le même jeu donne les mêmes octets.
 */
export function writeTar(entries: readonly TarEntry[]): Uint8Array {
  const files = entries.map(({ path, bytes = new Uint8Array(), mode }) => {
    const folder = path.endsWith('/');
    const cut = path.lastIndexOf('/', path.length - 2);
    const [prefix, name] = [utf8(path.slice(0, Math.max(cut, 0))), utf8(path.slice(cut + 1))];
    if (name.length > 100 || prefix.length > 155) throw new DesktopAppError('Le nom du jeu est trop long pour une archive Linux.');
    const header = new Uint8Array(512);
    const octal = (n: number, at: number, size: number) => header.set(utf8(n.toString(8).padStart(size - 1, '0')), at);
    header.set(name, 0);
    octal(mode, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(bytes.length, 124, 12);
    octal(Date.UTC(2020, 0, 1) / 1000, 136, 12);
    header.set(utf8(' '.repeat(8)), 148);
    header.set(utf8(folder ? '5' : '0'), 156);
    header.set(utf8('ustar\x0000'), 257);
    header.set(prefix, 345);
    header.set(utf8(`${header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `), 148);
    return concat(header, padded(bytes, 512));
  });
  return concat(...files, new Uint8Array(1024));
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') throw new DesktopAppError('Cet appareil est trop ancien pour faire une archive Linux. Mets son navigateur à jour, puis recommence.');
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

/** Un nom de fichier d'au plus `max` octets, sans couper une lettre accentuée. */
function shorten(name: string, max: number): string {
  let out = '';
  for (const letter of name) {
    if (utf8(out + letter).length > max) break;
    out += letter;
  }
  return out.trim();
}

const readme = (name: string, program: string) => `${name}
${'='.repeat([...name].length)}

Pour jouer : ouvre le fichier « ${program} » d'un double clic.
Si rien ne se passe, ouvre un terminal dans ce dossier et tape :

    "./${program}"

Il faut WebKitGTK 4.1, déjà présent sur beaucoup d'ordinateurs. S'il manque :

    Ubuntu, Debian, Mint :  sudo apt install libwebkit2gtk-4.1-0
    Fedora :                sudo dnf install webkit2gtk4.1
    Arch, Manjaro :         sudo pacman -S webkit2gtk-4.1

Ta partie est gardée dans ton dossier personnel (.local/share/jeux-forge).
Ce jeu n'a pas besoin d'Internet. Il a été publié avec Forge.
`;

export async function makeLinuxApp(model: Uint8Array, parts: LinuxParts): Promise<Uint8Array> {
  if (model[0] !== 0x7f || model[1] !== 0x45 || model[2] !== 0x4c || model[3] !== 0x46) throw new DesktopAppError('Le lecteur Linux rangé dans Forge n’est pas lisible. Mets Forge à jour, puis recommence.');
  const program = shorten(parts.fileName, 90);
  return gzip(
    writeTar([
      { path: `${program}/`, mode: 0o755 },
      { path: `${program}/${program}`, bytes: appendPack(model, writePack(parts)), mode: 0o755 },
      { path: `${program}/LISEZ-MOI.txt`, bytes: utf8(readme(parts.name, program)), mode: 0o644 },
    ]),
  );
}
