/**
 * Du réglage au corps : un mélange de formes adultes, les réglages fins, puis les vêtements posés dessus.
 *
 * Tout est du calcul simple (des additions), refait en quelques millisecondes : on voit le corps changer pendant
 * qu'on glisse le curseur. Les points du corps sont en unités de 10 cm, le résultat en mètres, pieds à zéro.
 */
import { bit, type Library, type Piece, type PieceKind } from './library.ts';
import { checkRecipe, FITTED, type Recipe } from './recipe.ts';
import { drapeHair, keep, layGear, normalsOf, tuckHair } from './settle.ts';

export type PartKind = 'body' | 'nails' | 'mouth' | 'top' | 'bottom' | 'gear' | Exclude<PieceKind, 'outfits'>;

/** Une expression du visage : quels points bougent, et de combien (mètres). */
export interface FaceMove {
  name: string;
  points: number[];
  moves: number[];
}

/** Un morceau du personnage, prêt à dessiner. */
export interface Part {
  kind: PartKind;
  /** Le vêtement ou la coiffure d'où il vient. */
  id: string;
  rough: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  joints: Uint8Array;
  weights: Uint8Array;
  /** De quel point de la bibliothèque vient chacun des siens. */
  origins: Uint16Array;
  face: FaceMove[] | null;
}

export interface Body {
  parts: Part[];
  /** Où est chaque os, en mètres. */
  heads: [number, number, number][];
  height: number;
  triangles: number;
}

function add(library: Library, points: Float32Array, name: string, amount: number): void {
  if (Math.abs(amount) < 1e-4) return;
  const target = library.targets.get(name);
  if (!target) return;
  const { values, points: which } = target;
  if (!which) {
    const n = library.count;
    const k = (amount * target.most) / 16383;
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      points[o]! += values[i]! * k;
      points[o + 1]! += values[n + i]! * k;
      points[o + 2]! += values[2 * n + i]! * k;
    }
    return;
  }
  const k = (amount * target.most) / 127;
  for (let q = 0; q < which.length; q++) {
    const o = which[q]! * 3;
    for (let a = 0; a < 3; a++) points[o + a]! += values[q * 3 + a]! * k;
  }
}

/** Un réglage de 0 à 1 partagé entre trois formes : peu, moyen, beaucoup. */
const three = (v: number) => ({ min: Math.max(0, 1 - 2 * v), average: 1 - Math.abs(2 * v - 1), max: Math.max(0, 2 * v - 1) });

/** Les tailles vont d'environ 1,43 m à 2,07 m : celles d'adultes. Les formes d'origine vont bien au-delà. */
const [SMALL, TALL] = [0.5, 0.44];
const ROUND = 1.6;

/** Le corps seul. Les formes mélangées sont toutes celles d'adultes. */
export function shapeOf(library: Library, r: Recipe): Float32Array {
  const points = library.base.slice();
  const all = r.traits[0] + r.traits[1] + r.traits[2] || 1;
  const traits = { caucasian: r.traits[0] / all, asian: r.traits[1] / all, african: r.traits[2] / all };
  const [muscles, weights] = [three(r.muscle), three(r.weight)];
  // « Ronde » va plus loin que la forme d'origine, qui reste une silhouette plutôt moyenne.
  const round = weights.max * ROUND;
  if (round > 0) [weights.average, weights.max] = [1 - round, round];
  for (const [g, gender] of [['female', 1 - r.shape], ['male', r.shape]] as const) {
    for (const [d, age] of [['young', 1 - r.age], ['old', r.age]] as const) {
      const share = gender * age;
      if (share < 1e-4) continue;
      for (const [t, w] of Object.entries(traits)) add(library, points, `${t}-${g}-${d}`, share * w);
      for (const [m, a] of Object.entries(muscles)) for (const [f, b] of Object.entries(weights)) add(library, points, `u-${g}-${d}-${m}-${f}`, share * a * b);
      add(library, points, `h-${g}-${d}-min`, share * SMALL * Math.max(0, 1 - 2 * r.height));
      add(library, points, `h-${g}-${d}-max`, share * TALL * Math.max(0, 2 * r.height - 1));
      add(library, points, `p-${g}-${d}-ideal`, share * 0.45);
    }
  }
  for (const [id, v] of Object.entries(r.fine)) add(library, points, (v > 0 ? '+' : '-') + id, Math.abs(v));
  // Un air ouvert au repos, plutôt qu'un visage fermé.
  add(library, points, '+eyebrows-angle-up', 0.4);
  add(library, points, '+eyebrows-trans-up', 0.25);
  add(library, points, 'e:mouth-corner-puller', 0.07);
  return points;
}

/** Un vêtement posé sur ce corps : chaque point suit trois points de la peau. `open` : la bouche s'ouvre (0 à 1). */
function wear(piece: Piece, points: Float32Array, open = 0): Float32Array {
  const { refs, shares, offsets, jaw } = piece;
  const size = [0, 1, 2].map((axis) => {
    const rule = piece.scale[axis];
    return rule ? Math.abs(points[rule[0] * 3 + axis]! - points[rule[1] * 3 + axis]!) / rule[2] : 1;
  });
  const out = new Float32Array(refs.length);
  for (let i = 0; i < refs.length; i += 3) {
    const [a, b, c] = [refs[i]! * 3, refs[i + 1]! * 3, refs[i + 2]! * 3];
    const [u, v, w] = [shares[i]!, shares[i + 1]!, shares[i + 2]!];
    for (let k = 0; k < 3; k++) out[i + k] = points[a + k]! * u + points[b + k]! * v + points[c + k]! * w + offsets[i + k]! * size[k]!;
  }
  if (jaw) {
    for (let i = 0; i < jaw.length; i++) {
      const low = jaw[i]! / 255;
      out[i * 3 + 1]! -= low * (0.03 + open * 0.14) + (1 - low) * 0.012;
      out[i * 3 + 2]! -= 0.022;
    }
  }
  if (piece.taut) stretch(out, piece, piece.taut);
  return out;
}

/** Tend un tissu : chaque point rejoint peu à peu le milieu de ses voisins, d'autant plus qu'il doit être tendu. */
function stretch(at: Float32Array, piece: Piece, taut: Uint8Array): void {
  const near = new Map<number, Set<number>>();
  const { faces, vertices } = piece;
  for (let t = 0; t < faces.length; t += 3) {
    const corners = [vertices[faces[t]!]!, vertices[faces[t + 1]!]!, vertices[faces[t + 2]!]!];
    for (const a of corners) {
      if (!taut[a]) continue;
      const set = near.get(a) ?? new Set();
      for (const b of corners) if (b !== a) set.add(b);
      near.set(a, set);
    }
  }
  const moving = [...near].map(([point, set]) => ({ point, around: [...set] }));
  for (let step = 0; step < 14; step++) {
    const next = moving.map(({ point, around }) => {
      const pull = (taut[point]! / 255) * 0.6;
      return [0, 1, 2].map((k) => at[point * 3 + k]! * (1 - pull) + (around.reduce((sum, b) => sum + at[b * 3 + k]!, 0) / around.length) * pull);
    });
    moving.forEach(({ point }, i) => at.set(next[i]!, point * 3));
  }
}

/** Partout la même direction : pour ce qui ne doit pas prendre la lumière (dents, fond de la bouche). */
function facing(length: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 2; i < length; i += 3) out[i] = 1;
  return out;
}

/** En dessous, un point ne bouge pas à l'œil (mètres). */
const STILL = 5e-5;

/**
 * Tout le personnage. `face` : avec ses expressions (pour son fichier) ; sans, c'est bien plus rapide (pour le voir
 * changer en direct). Les vêtements du haut et du bas sont indépendants ; l'un ou l'autre peut rester absent.
 */
export function buildBody(library: Library, r: Recipe, { face = true }: { face?: boolean } = {}): Body {
  r = checkRecipe(r, library.sliders);
  const points = shapeOf(library, r);
  const outfits = [...new Set([r.topWear, r.bottomWear].filter(Boolean))].map((id) => library.pieces.get(`outfits:${id}`));
  if (outfits.some((piece) => !piece)) throw new Error(`Tenue absente de la bibliothèque : ${[r.topWear, r.bottomWear].filter(Boolean).join(', ')}.`);
  const top = outfits.find((piece) => piece?.id === r.topWear);
  const bottom = outfits.find((piece) => piece?.id === r.bottomWear);
  const together = Boolean(top && bottom && top.id === bottom.id);
  const chosen: [PieceKind, string][] = [
    ...outfits.map((piece) => ['outfits', piece!.id] as [PieceKind, string]),
    ['shoes', r.shoes], ['hair', r.hair], ['beards', r.beard], ['hats', r.hat], ['eyebrows', r.brow], ['eyelashes', r.lash], ['eyes', 'eyes'], ['teeth', 'teeth'],
  ];
  const worn = chosen.filter(([, id]) => id).flatMap(([kind, id]) => library.pieces.get(`${kind}:${id}`) ?? []);
  const fitted = new Map(worn.map((p) => [p, wear(p, points)]));
  if (together && top) layGear(library, top, fitted.get(top)!);

  // Le sol : sous les semelles, ou sous les pieds nus.
  let floor = Infinity;
  const shoes = worn.find((p) => p.kind === 'shoes');
  const soles = shoes ? fitted.get(shoes)! : points;
  for (const v of (shoes ?? library.body).vertices) floor = Math.min(floor, soles[v * 3 + 1]!);
  const metres = (from: Float32Array) => {
    const out = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) {
      out[i] = from[i]! * 0.1;
      out[i + 1] = (from[i + 1]! - floor) * 0.1;
      out[i + 2] = from[i + 2]! * 0.1;
    }
    return out;
  };

  const parts: Part[] = [];
  const push = (kind: PartKind, id: string, rough: number, at: Float32Array, normal: Float32Array, source: { vertices: Uint16Array; uvs: Float32Array; joints: Uint8Array; weights: Uint8Array }, faces: ArrayLike<number>, moves?: (points: Uint16Array) => FaceMove[]) => {
    if (!faces.length) return;
    // Seuls les points vraiment utilisés sont gardés.
    const place = new Int32Array(source.vertices.length).fill(-1);
    const kept: number[] = [];
    const indices = new Uint16Array(faces.length);
    for (let i = 0; i < faces.length; i++) {
      const a = faces[i]!;
      if (place[a]! < 0) place[a] = kept.push(a) - 1;
      indices[i] = place[a]!;
    }
    const n = kept.length;
    const welded = new Uint16Array(n);
    const part: Part = { kind, id, rough, indices, positions: new Float32Array(n * 3), normals: new Float32Array(n * 3), uvs: new Float32Array(n * 2), joints: new Uint8Array(n * 4), weights: new Uint8Array(n * 4), origins: welded, face: null };
    kept.forEach((a, i) => {
      const o = source.vertices[a]!;
      welded[i] = o;
      for (let k = 0; k < 3; k++) {
        part.positions[i * 3 + k] = at[o * 3 + k]!;
        part.normals[i * 3 + k] = normal[o * 3 + k]!;
      }
      for (let k = 0; k < 2; k++) part.uvs[i * 2 + k] = source.uvs[a * 2 + k]!;
      for (let k = 0; k < 4; k++) {
        part.joints[i * 4 + k] = source.joints[o * 4 + k]!;
        part.weights[i * 4 + k] = source.weights[o * 4 + k]!;
      }
    });
    if (moves) part.face = moves(welded);
    parts.push(part);
  };

  // ---- la peau. Ce qu'un vêtement cache n'est pas dessiné ; juste sous le tissu, elle est rentrée de quelques
  // millimètres pour ne pas le traverser.
  const { body } = library;
  const skinTriangles = Array.from(body.faces, (i) => body.vertices[i]!);
  const skinNormals = normalsOf(points, skinTriangles);
  const inner = points.slice();
  for (let i = 0; i < library.count; i++) {
    const over = worn.some((p) => {
      if (p.kind !== 'outfits') return Boolean(p.under && bit(p.under, i));
      if (together) return Boolean(p.under && bit(p.under, i));
      return (p.id === r.topWear && Boolean(p.underTop && bit(p.underTop, i))) || (p.id === r.bottomWear && Boolean(p.underBottom && bit(p.underBottom, i)));
    });
    // Un maillot, taillé dans la peau, est tout près d'elle.
    const deep = over ? (worn.filter((p) => p.under && bit(p.under, i)).every((p) => FITTED.has(p.id)) ? 0.06 : 0.07) : 0;
    if (deep) for (let k = 0; k < 3; k++) inner[i * 3 + k]! -= skinNormals[i * 3 + k]! * deep;
  }
  const skinAt = metres(inner);
  const [skin, nails, mouth]: [number[], number[], number[]] = [[], [], []];
  for (let t = 0; t < body.faces.length / 3; t++) {
    const covered = worn.some((p) => {
      if (p.kind !== 'outfits') return Boolean(p.hides && bit(p.hides, t));
      if (together) return Boolean(p.hides && bit(p.hides, t));
      return (p.id === r.topWear && Boolean(p.hidesTop && bit(p.hidesTop, t))) || (p.id === r.bottomWear && Boolean(p.hidesBottom && bit(p.hidesBottom, t)));
    });
    if (covered) continue;
    (t < body.nails ? skin : t < body.mouth ? nails : mouth).push(body.faces[t * 3]!, body.faces[t * 3 + 1]!, body.faces[t * 3 + 2]!);
  }
  const skinSource = { vertices: body.vertices, uvs: body.uvs, joints: body.joints, weights: body.weights };
  const skinMoves = face ? (welded: Uint16Array) => skinFace(library, welded) : undefined;
  push('body', 'skin', 0.75, skinAt, skinNormals, skinSource, skin, skinMoves);
  // Les ongles ont leur propre matière. Leur surface est lissée à part : leur bord reste net.
  push('nails', 'nails', 0.28, skinAt, normalsOf(inner, Array.from(nails, (i) => body.vertices[i]!)), skinSource, nails);
  push('mouth', 'skin', 1, skinAt, facing(skinAt.length), skinSource, withoutVeil(library, mouth, skinAt), skinMoves);

  // ---- ce qu'il porte
  const upperCloth = top ? fitted.get(top)! : undefined;
  const lowerCloth = bottom ? fitted.get(bottom)! : undefined;
  let hem = Infinity;
  if (bottom && lowerCloth) for (const v of bottom.vertices) hem = Math.min(hem, lowerCloth[v * 3 + 1]! - floor);
  const hat = worn.find((p) => p.kind === 'hats');
  if (top && upperCloth) for (const piece of worn) if (piece.kind === 'hair' || piece.kind === 'beards') drapeHair(piece, fitted.get(piece)!, top, upperCloth);
  const helmet = hat?.id.startsWith('casque') ? hat : undefined;
  let brim = Infinity;
  if (hat) for (const v of hat.vertices) brim = Math.min(brim, fitted.get(hat)![v * 3 + 1]!);
  for (const piece of worn) {
    const at = fitted.get(piece)!;
    const heights = (t: number) => [0, 1, 2].map((k) => at[piece.vertices[piece.faces[t + k]!]! * 3 + 1]!);
    let faces: Uint16Array = piece.faces;
    // Le haut d'une chaussure caché par un pantalon, et le dessus des cheveux caché par un chapeau, sont retirés.
    if (piece.kind === 'shoes' && hem < 1.5) faces = keep(faces, (t) => Math.min(...heights(t)) < floor + hem + 0.25);
    // Des mèches en touffes dépassent plus que des nappes de cheveux : elles s'arrêtent plus bas.
    if (piece.kind === 'hair' && helmet) faces = tuckHair(piece, at, helmet, fitted.get(helmet)!);
    else if (piece.kind === 'hair' && hat) faces = keep(faces, (t) => Math.max(...heights(t)) < brim + (piece.light ? 0.04 : 0.16));
    const normal = piece.kind === 'teeth' ? facing(at.length) : piece.light ? Float32Array.from(piece.light, (v) => v / 127) : normalsOf(at, Array.from(faces, (i) => piece.vertices[i]!));
    const follows = face && (piece.kind === 'beards' || piece.kind === 'eyebrows' || piece.kind === 'eyelashes' || piece.kind === 'teeth');
    const moves = follows ? (welded: Uint16Array) => pieceFace(library, piece, points, at, welded) : undefined;
    const put = (kind: PartKind, some: ArrayLike<number>) => push(kind, piece.id, piece.rough, metres(at), normal, piece, some, moves);
    if (piece.kind === 'outfits') {
      if (piece.id === r.topWear) put('top', faces.subarray(0, piece.split * 3));
      if (piece.id === r.bottomWear) put('bottom', faces.subarray(piece.split * 3, piece.gear * 3));
      if (together && piece.id === r.topWear) put('gear', faces.subarray(piece.gear * 3));
    } else put(piece.kind, faces);
  }

  const heads = library.bones.map((bone): [number, number, number] => {
    const sum: [number, number, number] = [0, 0, 0];
    for (const v of bone.at) for (let k = 0; k < 3; k++) sum[k]! += skinAt[v * 3 + k]! / bone.at.length;
    return sum;
  });
  let height = 0;
  for (const v of body.vertices) height = Math.max(height, skinAt[v * 3 + 1]!);
  return { parts, heads, height, triangles: parts.reduce((sum, p) => sum + p.indices.length / 3, 0) };
}

/** Retire la fine peau tendue entre les lèvres dans la forme d'origine : la bouche peut s'ouvrir. */
function withoutVeil(library: Library, mouth: number[], at: Float32Array): number[] {
  const open = library.targets.get('e:mouth-open');
  if (!open?.points) return mouth;
  const drop = new Map<number, number>();
  open.points.forEach((v, q) => drop.set(v, ((open.values[q * 3 + 1]! * open.most) / 127) * 0.1));
  const out: number[] = [];
  for (let i = 0; i < mouth.length; i += 3) {
    const v = [0, 1, 2].map((k) => library.body.vertices[mouth[i + k]!]!);
    const y = v.map((o) => drop.get(o) ?? 0);
    const spread = Math.max(...y) - Math.min(...y);
    const front = Math.max(...v.map((o) => at[o * 3 + 2]!)) > 0.12;
    const middle = Math.max(...v.map((o) => Math.abs(at[o * 3]!))) < 0.02;
    const veil = middle && front && (spread > 0.01 || (spread > 0.002 && Math.min(...y) < -0.008));
    if (!veil) out.push(mouth[i]!, mouth[i + 1]!, mouth[i + 2]!);
  }
  return out;
}

/** Les expressions de la peau : la même liste pour chaque corps, relue sur sa forme. */
function skinFace(library: Library, welded: Uint16Array): FaceMove[] {
  const where = new Map<number, number[]>();
  welded.forEach((o, i) => {
    const list = where.get(o);
    if (list) list.push(i);
    else where.set(o, [i]);
  });
  return library.units.map((name) => {
    const target = library.targets.get(`e:${name}`)!;
    const k = (target.most / 127) * 0.1;
    const move: FaceMove = { name, points: [], moves: [] };
    target.points?.forEach((v, q) => {
      const list = where.get(v);
      if (!list) return;
      const [x, y, z] = [target.values[q * 3]! * k, target.values[q * 3 + 1]! * k, target.values[q * 3 + 2]! * k];
      if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= STILL) return;
      for (const i of list) {
        move.points.push(i);
        move.moves.push(x, y, z);
      }
    });
    return move;
  });
}

/** Les expressions de ce qui est posé sur le visage (sourcils, cils, dents) : il suit la peau. */
function pieceFace(library: Library, piece: Piece, points: Float32Array, rest: Float32Array, welded: Uint16Array): FaceMove[] {
  return library.units.map((name) => {
    const moved = points.slice();
    add(library, moved, `e:${name}`, 1);
    const at = wear(piece, moved, name === 'mouth-open' ? 1 : 0);
    const move: FaceMove = { name, points: [], moves: [] };
    welded.forEach((o, i) => {
      const d = [0, 1, 2].map((k) => (at[o * 3 + k]! - rest[o * 3 + k]!) * 0.1);
      if (Math.max(...d.map(Math.abs)) <= STILL) return;
      move.points.push(i);
      move.moves.push(...d);
    });
    return move;
  });
}
