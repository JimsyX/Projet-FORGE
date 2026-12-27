/**
 * Le personnage montré pendant qu'on le crée. Un réglage qui ne change que ses mesures ou ses couleurs lui redonne une
 * forme en quelques millisecondes ; une nouvelle image (la peau, une tenue) est la seule à être relue ; un morceau de
 * plus ou de moins (un chapeau) le recharge en entier. La vue et ses mouvements ne changent pas.
 */
import { buildBody, faceTouch, writeGlb, type Body, type Library, type Picture, type Recipe } from '@eco/characters';
import { AssetLoadError, type AssetFile, type EngineHandle } from '@eco/engine';
import { ModelPreview } from '../conception/preview.ts';
import { pictureKey } from './studio.ts';

export type StageEngine = Pick<EngineHandle, 'loadAsset' | 'showAsset' | 'releaseAsset' | 'stats' | 'assetInfo' | 'reshapeAsset' | 'aimAsset'>;

interface Wanted {
  recipe: Recipe;
  name: string;
  /** Un curseur glisse encore : son visage ne s'anime pas, c'est plus rapide. */
  sliding: boolean;
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export class CharacterStage {
  private readonly preview: ModelPreview;
  private wanted: Wanted | null = null;
  private running: Promise<void> | null = null;
  private closed = false;
  /** L'image de chaque morceau montré. */
  private shown: string[] | null = null;
  private body: Body | null = null;
  /** Combien de fois il a été rechargé en entier, et combien de fois seulement remodelé (tests). */
  readonly counts = { full: 0, light: 0 };

  constructor(
    private readonly engine: StageEngine,
    private readonly library: Library,
    private readonly pictures: (keys: Iterable<string>) => Promise<Map<string, Picture>>,
    private readonly pause: (ms: number) => Promise<void> = wait,
  ) {
    this.preview = new ModelPreview(engine, { real: true });
  }

  /** Montre ce personnage dès que possible. Des demandes rapprochées : seule la dernière compte. */
  show(wanted: Wanted): Promise<void> {
    this.wanted = wanted;
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  private async run(): Promise<void> {
    while (this.wanted && !this.closed) {
      const { recipe, name, sliding } = this.wanted;
      this.wanted = null;
      const body = buildBody(this.library, recipe, { face: !sliding });
      const keys = body.parts.map((p) => pictureKey(p, recipe));
      const before = this.shown?.length === keys.length ? this.shown : null;
      const missing = keys.filter((key, i) => before?.[i] !== key);
      const pictures = missing.length ? await this.pictures(missing) : new Map<string, Picture>();
      if (this.closed) return;
      const file = (light: boolean) => {
        let i = 0;
        return writeGlb(this.library, recipe, body, name, () => {
          const at = i++;
          return light && before?.[at] === keys[at] ? undefined : pictures.get(keys[at]!);
        });
      };
      let done = false;
      if (before) {
        try {
          this.engine.reshapeAsset(file(true));
          this.counts.light++;
          done = true;
        } catch (e) {
          // Le moteur ne montre plus ce personnage : il est rechargé en entier.
          if (!(e instanceof AssetLoadError)) throw e;
          this.shown = null;
          this.wanted ??= { recipe, name, sliding };
          continue;
        }
      }
      if (!done) {
        let state = this.preview.show({ name: `${name}.glb`, bytes: file(false) });
        this.counts.full++;
        while (state === 'pending' && !this.closed) {
          await this.pause(16);
          if (!this.closed) state = this.preview.settle();
        }
        if (this.closed) return;
        if (state !== 'shown') throw new Error('Ce personnage n’a pas pu être montré.');
      }
      this.shown = keys;
      this.body = body;
      // Laisse le moteur dessiner avant la demande suivante.
      if (this.wanted) await this.pause(0);
    }
  }

  /** La partie du visage sous ce point de l'écran (de -1 à 1, Y vers le haut). */
  touch(x: number, y: number): string | null {
    const ray = this.body && this.engine.aimAsset(x, y);
    return ray ? faceTouch(this.library, this.body!, ray) : null;
  }

  /** Sa hauteur (mètres), pieds nus. */
  get height(): number | undefined {
    return this.body?.height;
  }

  /** Les mesures d'un fichier de personnage, telles que les jeux les verront (mètres). */
  async measure(file: AssetFile): Promise<[number, number, number]> {
    const id = this.engine.loadAsset(file);
    try {
      for (;;) {
        const info = this.engine.assetInfo(id);
        if (info?.extent) return info.extent;
        if (this.closed || !info || info.status === 'failed') throw new Error('Ce personnage n’a pas pu être mesuré.');
        await this.pause(16);
      }
    } finally {
      this.engine.releaseAsset(id);
    }
  }

  close(): void {
    this.closed = true;
    this.preview.clear();
  }
}
