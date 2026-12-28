import type { WebApp, WebFile } from './web-app.ts';
import { refreshed } from './web-app.ts';

/**
 * Les personnages qu'un jeu web laisse remplacer (16-1). Un jeu qui le permet a, à sa racine, une fiche
 * (`personnages.json`) avec la liste de ses personnages. Forge range le modèle choisi à côté d'elle
 * (`personnages/<id>.glb`) et l'inscrit dans la fiche ; au jeu de le lire. Le reste du jeu ne change pas.
 */
export const CHARACTER_SHEET = 'personnages.json';
const FORMAT = 'forge-personnages';
const ID = /^[\w-]{1,64}$/;
const MAX_SLOTS = 100;

/** Le personnage de Forge mis à cette place : lequel, son nom, et l'empreinte de ses réglages. */
export interface SlotCharacter {
  id: string;
  name: string;
  print: string;
}

export interface CharacterSlot {
  id: string;
  /** Son nom dans le jeu. */
  name: string;
  /** Vide : c'est celui du jeu. */
  character?: SlotCharacter;
  /** Les réglages d'atelier de celui du jeu, s'il vient de Forge : on peut le reprendre pour le modifier. */
  recipe?: object;
}

type Sheet = { slots: Record<string, unknown>[] } & Record<string, unknown>;

const fileOf = (slot: string) => `personnages/${slot}.glb`;

async function sheetOf(app: Pick<WebApp, 'files'>): Promise<Sheet | undefined> {
  const file = app.files.find((f) => f.path === CHARACTER_SHEET);
  if (!file) return undefined;
  try {
    const sheet = JSON.parse(await file.blob.text()) as Partial<Sheet> | null;
    return sheet?.format === FORMAT && Array.isArray(sheet.slots) ? (sheet as Sheet) : undefined;
  } catch {
    return undefined;
  }
}

const word = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function readSlot(raw: Record<string, unknown> | null, app: Pick<WebApp, 'files'>): CharacterSlot | undefined {
  const id = raw?.id;
  if (typeof id !== 'string' || !ID.test(id)) return undefined;
  const slot: CharacterSlot = { id, name: word(raw?.name, 80) || id };
  if (typeof raw?.recipe === 'object' && raw.recipe !== null) slot.recipe = raw.recipe;
  const made = raw?.character as Partial<SlotCharacter> | undefined;
  const there = raw?.file === fileOf(id) && app.files.some((f) => f.path === fileOf(id));
  if (there && typeof made?.id === 'string' && typeof made.print === 'string') slot.character = { id: made.id, name: word(made.name, 80), print: made.print };
  return slot;
}

/** Les personnages que ce jeu laisse remplacer ; aucun s'il n'a pas de fiche. */
export async function characterSlots(app: Pick<WebApp, 'files'>): Promise<CharacterSlot[]> {
  const seen = new Set<string>();
  return ((await sheetOf(app))?.slots ?? []).slice(0, MAX_SLOTS).flatMap((raw) => {
    const slot = readSlot(raw, app);
    if (!slot || seen.has(slot.id)) return [];
    seen.add(slot.id);
    return [slot];
  });
}

/** Le même jeu, avec ce personnage à cette place ; `undefined` : celui du jeu revient. */
export async function withCharacter(app: WebApp, slot: string, choice?: { character: SlotCharacter; model: Uint8Array }): Promise<WebApp> {
  const sheet = await sheetOf(app);
  if (!sheet || !(await characterSlots(app)).some((s) => s.id === slot)) throw new Error('Ce jeu n’a pas ce personnage.');
  const path = fileOf(slot);
  const slots = sheet.slots.map((raw) => {
    if (raw?.id !== slot) return raw;
    const { file: _file, character: _character, ...own } = raw;
    return choice ? { ...own, file: path, character: choice.character } : own;
  });
  const type = 'model/gltf-binary';
  const written = new Blob([`${JSON.stringify({ ...sheet, slots }, null, 2)}\n`], { type: 'application/json' });
  const files: WebFile[] = app.files.filter((f) => f.path !== path).map((f) => (f.path === CHARACTER_SHEET ? { ...f, blob: written } : f));
  if (choice) files.push({ path, type, blob: new Blob([choice.model as BlobPart], { type }) });
  return refreshed(app, files);
}

/** Une nouvelle version du jeu garde les personnages choisis pour l'ancienne, là où elle a encore leur place. */
export async function keepCharacters(before: WebApp | undefined, next: WebApp): Promise<WebApp> {
  if (!before) return next;
  const places = new Map((await characterSlots(next)).map((s) => [s.id, s]));
  let app = next;
  for (const { id, character } of await characterSlots(before)) {
    const place = places.get(id);
    if (!character || !place || place.character) continue;
    const model = before.files.find((f) => f.path === fileOf(id))!;
    app = await withCharacter(app, id, { character, model: new Uint8Array(await model.blob.arrayBuffer()) });
  }
  return app;
}
