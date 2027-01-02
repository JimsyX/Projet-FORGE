// Forge Lab : le .patch Git d'une amélioration autorisée, et sa vérification.
// Ce fichier n'importe rien : il est aussi exécuté tel quel par Node (.github/scripts/verify-lab-patch.ts)
// pour vérifier un patch reçu avant de l'envoyer sur GitHub. TypeScript « effaçable » seulement.

/** Arbre de fichiers : chemin → contenu texte. */
export type PatchTree = Record<string, string>;

export interface PatchHeader {
  title: string;
  author: string;
  repo: string;
  /** Commit (40 caractères) sur lequel le patch s'applique. */
  base: string;
  /** Résumé du rapport de Forge Lab. */
  report: string;
  /** Qui a autorisé, et quand. */
  approvedBy: string;
  approvedAt: string;
}

export interface PatchFile {
  path: string;
  status: 'added' | 'removed' | 'modified';
  added: number;
  removed: number;
}

const SEPARATOR = '---';
const CONTEXT = 3;
/** Au-delà (lignes × lignes après les parties communes), le fichier est remplacé en entier : correct, seulement moins lisible. */
const MAX_CELLS = 4_000_000;
const FIELDS: [keyof PatchHeader, string][] = [
  ['title', 'Titre'],
  ['author', 'Auteur'],
  ['repo', 'Dépôt'],
  ['base', 'Commit de départ'],
  ['report', 'Rapport'],
  ['approvedBy', 'Autorisée par'],
  ['approvedAt', 'Autorisée le'],
];
const TITLE_LINE = 'Forge Lab : proposition d’amélioration de Forge';
const SHA_LABEL = 'Empreinte SHA-256';

/** Chemins acceptés dans un patch : simples, sans espace ni caractère que Git devrait citer. */
export const PATCH_PATH = /^(?!\/)(?!.*\/\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._+@-]+(?:\/[A-Za-z0-9._+@-]+)*$/;

/** Problème qui empêche un fichier d'entrer dans un patch (ou null). */
export function patchProblem(path: string, content: string | undefined): string | null {
  if (!PATCH_PATH.test(path)) return 'nom de fichier non pris en charge par un patch (lettres, chiffres, . _ - + @ et / seulement)';
  if (content !== undefined && content.includes('\u0000')) return 'fichier binaire (caractère nul)';
  return null;
}

interface Line {
  text: string;
  /** Dernière ligne d'un fichier qui ne finit pas par un saut de ligne. */
  noEol: boolean;
}

function toLines(content: string | undefined): Line[] {
  if (content === undefined || content === '') return [];
  const parts = content.split('\n');
  const noEol = parts[parts.length - 1] !== '';
  if (!noEol) parts.pop();
  return parts.map((text, i) => ({ text, noEol: noEol && i === parts.length - 1 }));
}

const same = (a: Line, b: Line) => a.text === b.text && a.noEol === b.noEol;

interface Op {
  op: ' ' | '-' | '+';
  line: Line;
}

/** Différences ligne à ligne : parties communes au début et à la fin, puis plus longue sous-séquence commune. */
function diff(a: Line[], b: Line[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && same(a[start]!, b[start]!)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && same(a[endA - 1]!, b[endB - 1]!)) {
    endA--;
    endB--;
  }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const middle: Op[] = [];
  if (x.length * y.length > MAX_CELLS) {
    for (const line of x) middle.push({ op: '-', line });
    for (const line of y) middle.push({ op: '+', line });
  } else {
    const n = x.length;
    const m = y.length;
    const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) lcs[i]![j] = same(x[i]!, y[j]!) ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (same(x[i]!, y[j]!)) {
        middle.push({ op: ' ', line: x[i]! });
        i++;
        j++;
      } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) middle.push({ op: '-', line: x[i++]! });
      else middle.push({ op: '+', line: y[j++]! });
    }
    while (i < n) middle.push({ op: '-', line: x[i++]! });
    while (j < m) middle.push({ op: '+', line: y[j++]! });
  }
  return [
    ...a.slice(0, start).map((line): Op => ({ op: ' ', line })),
    ...middle,
    ...a.slice(endA).map((line): Op => ({ op: ' ', line })),
  ];
}

function hunks(ops: Op[]): string[] {
  const changes = ops.map((o, i) => (o.op === ' ' ? -1 : i)).filter((i) => i >= 0);
  const out: string[] = [];
  let k = 0;
  while (k < changes.length) {
    const from = Math.max(0, changes[k]! - CONTEXT);
    let last = changes[k]!;
    while (k + 1 < changes.length && changes[k + 1]! - last <= 2 * CONTEXT) last = changes[++k]!;
    k++;
    const to = Math.min(ops.length, last + CONTEXT + 1);
    const before = ops.slice(0, from);
    const part = ops.slice(from, to);
    const oldLen = part.filter((o) => o.op !== '+').length;
    const newLen = part.filter((o) => o.op !== '-').length;
    const oldStart = before.filter((o) => o.op !== '+').length + (oldLen ? 1 : 0);
    const newStart = before.filter((o) => o.op !== '-').length + (newLen ? 1 : 0);
    out.push(`@@ -${oldStart},${oldLen} +${newStart},${newLen} @@`);
    for (const o of part) {
      out.push(`${o.op}${o.line.text}`);
      if (o.line.noEol) out.push('\\ No newline at end of file');
    }
  }
  return out;
}

/** Les différences entre deux arbres, au format de `git diff` (applicable avec `git apply`). */
export function gitDiff(base: PatchTree, next: PatchTree): { text: string; files: PatchFile[] } {
  const paths = [...new Set([...Object.keys(base), ...Object.keys(next)])].sort();
  const lines: string[] = [];
  const files: PatchFile[] = [];
  for (const path of paths) {
    const a = base[path];
    const b = next[path];
    if (a === b) continue;
    const problem = patchProblem(path, a) ?? patchProblem(path, b);
    if (problem) throw new Error(`${path} : ${problem}`);
    const status: PatchFile['status'] = a === undefined ? 'added' : b === undefined ? 'removed' : 'modified';
    const ops = diff(toLines(a), toLines(b));
    files.push({ path, status, added: ops.filter((o) => o.op === '+').length, removed: ops.filter((o) => o.op === '-').length });
    lines.push(`diff --git a/${path} b/${path}`);
    if (status === 'added') lines.push('new file mode 100644');
    if (status === 'removed') lines.push('deleted file mode 100644');
    const body = hunks(ops);
    if (body.length) {
      lines.push(status === 'added' ? '--- /dev/null' : `--- a/${path}`, status === 'removed' ? '+++ /dev/null' : `+++ b/${path}`, ...body);
    }
  }
  return { text: lines.length ? `${lines.join('\n')}\n` : '', files };
}

/** Empreinte SHA-256 (hexadécimal) d'un texte, en UTF-8. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Une valeur d'en-tête sur une seule ligne, sans caractère de contrôle. */
const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();

/** Le patch complet : en-tête lisible, empreinte de l'en-tête et des différences, puis les différences. */
export async function buildPatch(header: PatchHeader, base: PatchTree, next: PatchTree): Promise<{ text: string; sha256: string; files: PatchFile[] }> {
  if (!/^[0-9a-f]{40}$/.test(header.base)) throw new Error('Commit de départ invalide.');
  const { text: body, files } = gitDiff(base, next);
  if (!files.length) throw new Error('Aucun changement : rien à exporter.');
  const head = [TITLE_LINE, ...FIELDS.map(([key, label]) => `${label} : ${oneLine(header[key])}`), `Fichiers : ${files.length} (+${files.reduce((s, f) => s + f.added, 0)} −${files.reduce((s, f) => s + f.removed, 0)})`];
  // L'empreinte couvre l'en-tête (commit de départ, autorisation…) et les différences.
  const sha256 = await sha256Hex(`${head.join('\n')}\n${body}`);
  return { text: `${[...head, `${SHA_LABEL} : ${sha256}`, SEPARATOR].join('\n')}\n${body}`, sha256, files };
}

export interface PatchVerification {
  ok: boolean;
  problems: string[];
  header: Partial<PatchHeader>;
  sha256: string;
  /** Fichiers touchés (des deux côtés d'un renommage ou d'une suppression). */
  paths: string[];
}

/**
 * Vérifie un patch reçu : en-tête complet, empreinte identique aux différences, chemins simples.
 * `allowed(path)` : par exemple « n'est pas au coffre » (carte des zones de main).
 */
export async function verifyPatch(text: string, allowed: (path: string) => boolean = () => true): Promise<PatchVerification> {
  const problems: string[] = [];
  const cut = text.indexOf(`\n${SEPARATOR}\n`);
  const headText = cut >= 0 ? text.slice(0, cut) : '';
  const body = cut >= 0 ? text.slice(cut + SEPARATOR.length + 2) : '';
  const headLines = headText.split('\n');
  if (cut < 0 || headLines[0] !== TITLE_LINE) problems.push('ce n’est pas un patch de Forge Lab (en-tête absent)');
  const value = (label: string) => headLines.find((l) => l.startsWith(`${label} : `))?.slice(label.length + 3);
  const header: Partial<PatchHeader> = {};
  for (const [key, label] of FIELDS) {
    const v = value(label);
    if (v === undefined || v === '') problems.push(`en-tête incomplet : « ${label} » manquant`);
    else header[key] = v;
  }
  if (header.base !== undefined && !/^[0-9a-f]{40}$/.test(header.base)) problems.push('commit de départ invalide');
  const sha256 = await sha256Hex(`${headLines.filter((l) => !l.startsWith(`${SHA_LABEL} : `)).join('\n')}\n${body}`);
  if (value(SHA_LABEL) !== sha256) problems.push('empreinte différente : le patch a été modifié après son export');
  const paths = new Set<string>();
  // Lecture structurée : dans un bloc « @@ », les lignes sont du contenu (une ligne « --- x » peut y être
  // une ligne supprimée) ; hors des blocs, seules les lignes d'en-tête de fichier sont permises.
  let oldLeft = 0;
  let newLeft = 0;
  const lines = body.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (const line of lines) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith(' ')) (oldLeft--, newLeft--);
      else if (line.startsWith('-')) oldLeft--;
      else if (line.startsWith('+')) newLeft--;
      else if (line !== '\\ No newline at end of file') problems.push(`bloc de différences illisible : ${line.slice(0, 80)}`);
      if (oldLeft < 0 || newLeft < 0) problems.push('bloc de différences plus long qu’annoncé');
      continue;
    }
    const git = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
    const side = /^(?:--- a\/|\+\+\+ b\/)(\S+)$/.exec(line);
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (git) {
      if (git[1] !== git[2]) problems.push(`renommage non pris en charge : ${git[1]} → ${git[2]}`);
      paths.add(git[1]!).add(git[2]!);
    } else if (side) paths.add(side[1]!);
    else if (hunk) {
      oldLeft = Number(hunk[1] ?? 1);
      newLeft = Number(hunk[2] ?? 1);
    } else if (!/^(?:new file mode 100644|deleted file mode 100644|--- \/dev\/null|\+\+\+ \/dev\/null|\\ No newline at end of file)$/.test(line)) {
      problems.push(`ligne non prise en charge : ${line.slice(0, 80)}`);
    }
  }
  if (oldLeft > 0 || newLeft > 0) problems.push('patch tronqué : bloc de différences incomplet');
  if (!paths.size) problems.push('aucune différence dans le patch');
  for (const p of paths) {
    if (!PATCH_PATH.test(p)) problems.push(`chemin refusé : ${p}`);
    else if (!allowed(p)) problems.push(`fichier au coffre de Forge : ${p}`);
  }
  return { ok: problems.length === 0, problems, header, sha256, paths: [...paths].sort() };
}
