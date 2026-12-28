import { describe, expect, it } from 'vitest';
import { contentKey } from '../../packages/engine/src/content-key.ts';
import { readGame } from '../../packages/engine/src/game.ts';
import { faceGame } from '../android/face-game.ts';
import { gaitGame } from '../android/gait-game.ts';
import { humanGame } from '../android/human-game.ts';
import { livelyGame } from '../android/lively-game.ts';

// Les jeux d'essai joués dans Boreal et sur l'émulateur Android : leurs personnages doivent vraiment se voir.
// Un modèle rangé sous un autre nom que la clé de son contenu laisse des boîtes grises, sans rien dire (14q-2).
describe('les personnages des jeux de référence se voient', () => {
  for (const [name, make] of [['La parade', livelyGame], ['La balade', humanGame], ['La rencontre', faceGame], ['La montée', gaitGame]] as const) {
    it(name, () => {
      const game = readGame(make());
      const models = game.assets.filter((a) => a.kind === 'model');
      expect(models.length).toBeGreaterThan(1);
      for (const { key, files } of models) expect(key).toBe(contentKey(files[0]!.bytes));
      const used = game.scenes[0]!.objects.flatMap((o) => (o.kind === 'asset' ? [o.asset!] : []));
      expect(new Set(used)).toEqual(new Set(models.map((m) => m.key)));
    });
  }
});
