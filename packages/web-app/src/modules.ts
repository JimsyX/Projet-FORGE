// La version sans WebAssembly ni « eval » : la politique de sécurité de Forge et de Boreal refuse « eval ».
import { parse } from 'es-module-lexer/js';
import { addressOf, isAddress, isScript, pathOf, type Root } from './address.ts';

/**
 * Préparer le code d'un projet web pour la boîte.
 *
 * En clair : un programme moderne est coupé en morceaux qui s'appellent entre eux (« prends ce qu'il y a
 * dans ./chunk.js »). Dans la boîte, les morceaux sont en mémoire, sans adresse à côté : chaque appel est
 * récrit avec l'adresse complète du morceau, que la boîte sait retrouver. Rien d'autre n'est changé.
 */
export interface PreparedModule {
  code: string;
  /** Les fichiers du projet dont ce morceau a besoin pour démarrer (`import … from`). */
  uses: string[];
}

/** Ce que la boîte met à la disposition du code récrit (voir box/). */
export const HELPER = '__boite';

export function prepareModule(code: string, path: string, root: Root, has: (path: string) => boolean): PreparedModule {
  // Un programme sans appel ni « import.meta » reste tel quel (le cas de presque tous les workers).
  if (!/\bimport\b/.test(code)) return { code, uses: [] };
  const here = addressOf(root, path);
  let imports: ReturnType<typeof parse>[0];
  try {
    [imports] = parse(code, path);
  } catch {
    // Un script d'un autre genre (ou abîmé) : le navigateur dira lui-même ce qui ne va pas.
    return { code, uses: [] };
  }
  const uses = new Set<string>();
  const edits: { from: number; to: number; text: string }[] = [];
  for (const { s, e, d, n } of imports) {
    if (d === -2) {
      edits.push({ from: s, to: e, text: `${HELPER}.meta(${JSON.stringify(here)})` });
    } else if (d > -1) {
      // « import('./carte.js') » : la boîte cherche le morceau au moment de l'appel. Le nom peut être calculé
      // (« import(`./langues/${x}.js`) ») et contenir un autre appel : on l'entoure sans y toucher.
      edits.push({ from: s, to: s, text: `${HELPER}.find((` }, { from: e, to: e, text: `),${JSON.stringify(here)})` });
    } else if (n !== undefined && isAddress(n)) {
      const target = pathOf(n, here, root, has);
      if (target === undefined) continue;
      if (has(target)) uses.add(target);
      edits.push({ from: s, to: e, text: addressOf(root, target) });
    }
  }
  let out = '';
  let done = 0;
  for (const edit of edits.sort((a, b) => a.from - b.from || a.to - b.to)) {
    out += code.slice(done, edit.from) + edit.text;
    done = edit.to;
  }
  return { code: out + code.slice(done), uses: [...uses] };
}

const MODULE_SCRIPT = /(<script\b(?=[^>]*\btype\s*=\s*["']?module\b)(?![^>]*\bsrc\s*=)[^>]*>)([\s\S]*?)(<\/script\s*>)/gi;

/** Les petits programmes écrits dans la page elle-même reçoivent la même préparation. */
export const preparePage = (html: string, path: string, root: Root, has: (path: string) => boolean): string =>
  html.replace(MODULE_SCRIPT, (_all, open: string, code: string, close: string) => `${open}${prepareModule(code, path, root, has).code}${close}`);
