/**
 * Les adresses d'un projet web dans sa boîte.
 *
 * En clair : un jeu demande ses fichiers par leur adresse (« /assets/musique.mp3 », « ./image.png »).
 * Dans la boîte, aucun serveur ne répond : ces adresses sont traduites en noms de fichiers du `.zip`.
 * Le même calcul sert à la page, à ses workers et à l'application qui l'ouvre.
 */
export interface Root {
  /** L'origine que le projet voit (`location.origin`), sans « / » à la fin. */
  origin: string;
  /**
   * Les dossiers devant lesquels le projet peut se croire rangé, avec un « / » à la fin : celui de la page
   * de la boîte, et celui prévu à sa construction (« Mon-Jeu/ » pour GitHub Pages).
   */
  folders: readonly string[];
}

/** Le nom de l'accueil d'un projet web. */
export const INDEX = 'index.html';

/** L'adresse d'un fichier du projet, telle que le projet la voit. */
export const addressOf = (root: Root, path: string): string => `${root.origin}/${path.split('/').map(encodeURIComponent).join('/')}`;

/**
 * Le fichier du projet désigné par une adresse. `undefined` : l'adresse n'est pas celle d'un fichier du
 * projet (Internet, `data:`, `blob:`…). Un nom rendu sans que `has` le connaisse est un fichier absent.
 */
export function pathOf(address: string, from: string, root: Root, has: (path: string) => boolean): string | undefined {
  let url: URL;
  try {
    url = new URL(address, from);
  } catch {
    return undefined;
  }
  if (url.origin !== root.origin) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname).slice(1);
  } catch {
    return undefined;
  }
  const inside = ['', ...root.folders].filter((folder) => path.startsWith(folder)).map((folder) => path.slice(folder.length));
  for (const name of inside) if (has(name)) return name;
  // Une page demandée par son dossier ou sans son « .html », comme sur un hébergeur.
  for (const name of inside) for (const page of [name === '' || name.endsWith('/') ? `${name}${INDEX}` : `${name}/${INDEX}`, `${name}.html`]) if (has(page)) return page;
  return path;
}

/** « ./morceau.js » est une adresse ; « three » est un nom de bibliothèque, que la carte des imports de la page connaît. */
export const isAddress = (name: string): boolean => /^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(name);

const TYPES: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  map: 'application/json',
  wasm: 'application/wasm',
  txt: 'text/plain',
  md: 'text/markdown',
  xml: 'application/xml',
  csv: 'text/csv',
  glsl: 'text/plain',
  vert: 'text/plain',
  frag: 'text/plain',
  wgsl: 'text/plain',
  fnt: 'text/plain',
  atlas: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  vtt: 'text/vtt',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  pdf: 'application/pdf',
};

export const extensionOf = (path: string): string => /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

/** Le type d'un fichier, d'après la fin de son nom (comme un hébergeur) : « jeu.wasm.br » est un « .wasm ». */
export const typeOf = (path: string): string => TYPES[extensionOf(path.replace(/\.(?:br|gz)$/i, ''))] ?? 'application/octet-stream';

export const isScript = (path: string): boolean => typeOf(path) === 'text/javascript';
export const isStyle = (path: string): boolean => typeOf(path) === 'text/css';
export const isPage = (path: string): boolean => typeOf(path) === 'text/html';
