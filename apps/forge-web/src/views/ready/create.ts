import type { ForgeCoreAPI, Project } from '@eco/forge';
import { completeWithDefaults } from '@eco/forge';
import { DEFAULT_FLOW, type Game } from '@eco/engine';
import { levelShelf, type LevelBook, type LevelShelf } from '../engine/levels.ts';
import { modelShelf, type ModelShelf } from '../engine/models.ts';
import type { ReadyGame } from './list.ts';

/** Range les modèles et les sons du jeu sur l'appareil ; lève une erreur, en français, s'ils n'y tiennent pas. */
export async function keepAssets(game: Pick<Game, 'assets'>, shelf: Pick<ModelShelf, 'keep'>): Promise<void> {
  for (const { key, kind, files, plan } of game.assets) {
    const result = await shelf.keep({ key, ...(kind === 'sound' ? { kind } : {}), files, ...(plan !== undefined ? { plan } : {}) });
    if (result === 'full') throw new Error('Il n’y a plus de place pour les modèles de ce jeu. Dans le Laboratoire moteur, retire ceux qui ne servent plus, puis recommence.');
    if (result === 'failed') throw new Error('Cet appareil refuse de garder les modèles du jeu (stockage plein, ou navigation privée). Rien n’a été créé.');
  }
}

/** Le carnet des niveaux d'un jeu prêt : il retient de quel jeu il vient, pour proposer des idées. */
export const readyBook = ({ scenes, flow, record, entry }: Game, ready: string): LevelBook => ({
  levels: scenes.map(({ id, name }) => ({ id, name })),
  flow: flow ?? DEFAULT_FLOW,
  ...(record ? { record } : {}),
  open: entry,
  ready,
});

/**
 * « Créer ce jeu » (14p) : un projet complet, avec ses niveaux, ses modèles et ses sons. Les modèles d'abord :
 * si l'appareil les refuse, aucun projet n'est créé.
 */
export async function createReadyGame(ready: ReadyGame, core: ForgeCoreAPI, models: Pick<ModelShelf, 'keep'> = modelShelf(), levels: Pick<LevelShelf, 'saveScene' | 'saveBook'> = levelShelf()): Promise<Project> {
  const game = await ready.make();
  await keepAssets(game, models);
  const { answers } = completeWithDefaults({ type: 'game', pitch: ready.pitch, game_genre: ready.genre });
  const project = await core.projects.create(ready.projectName, core.blueprint(answers));
  const kept = [];
  for (const { id, name: _name, ...scene } of game.scenes) kept.push(await levels.saveScene(project.id, id, scene));
  kept.push(await levels.saveBook(project.id, readyBook(game, ready.id)));
  if (kept.includes(false)) throw new Error(`Le projet « ${project.name} » est créé, mais ses niveaux n’ont pas tous pu être gardés (stockage plein). Fais de la place, supprime ce projet, puis recommence.`);
  return project;
}
