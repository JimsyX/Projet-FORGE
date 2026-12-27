import type { AssetFile, EngineHandle } from '@eco/engine';

/** Ce dont l'aperçu a besoin du moteur. */
export type PreviewEngine = Pick<EngineHandle, 'loadAsset' | 'showAsset' | 'releaseAsset' | 'stats' | 'assetInfo'>;

export type PreviewState = 'empty' | 'pending' | 'shown' | 'failed';

/**
 * L'aperçu 3D de la Conception : montre le dernier fichier .glb dans la scène « ressources »
 * du moteur. Chaque correction donne un nouveau fichier ; l'ancien modèle reste affiché jusqu'à
 * ce que le nouveau soit prêt (pas d'image vide), puis il est libéré. Chaque chargement est
 * compté par le moteur : on rend exactement ce qu'on a pris.
 */
export class ModelPreview {
  /** Un numéro par chargement (le même fichier chargé deux fois donne deux fois le même numéro). */
  private loads: number[] = [];
  private latest: number | null = null;

  /** `real` (14q-3b) : à sa vraie taille ; la vue et son mouvement ne changent pas quand un autre le remplace. */
  constructor(
    private readonly engine: PreviewEngine,
    private readonly options: { real?: boolean } = {},
  ) {}

  /** Montre ce fichier (lève l'erreur du moteur s'il est refusé tout de suite). */
  show(file: AssetFile): PreviewState {
    const id = this.engine.loadAsset(file);
    this.loads.push(id);
    if (id !== this.latest) {
      this.latest = id;
      try {
        this.engine.showAsset(id, this.options);
      } catch (e) {
        this.settle();
        throw e;
      }
    }
    return this.settle();
  }

  /** Où en est le dernier fichier ; libère les anciens dès qu'il est affiché (ou refusé). */
  settle(): PreviewState {
    const latest = this.latest;
    if (latest === null) return 'empty';
    const shown = this.engine.stats().shownAsset;
    const state: PreviewState = shown === latest ? 'shown' : this.engine.assetInfo(latest)?.status === 'failed' ? 'failed' : 'pending';
    if (state === 'pending') return state;
    // Refusé : l'ancien modèle, toujours affiché, est gardé.
    let kept = false;
    const keep: number[] = [];
    for (const id of this.loads) {
      if (id === shown && !kept) {
        kept = true;
        keep.push(id);
      } else this.engine.releaseAsset(id);
    }
    this.loads = keep;
    if (state === 'failed') this.latest = kept ? shown : null;
    return state;
  }

  /** Ce qu'on voit a-t-il des morceaux qui bougent (14p-4) ? */
  get lively(): boolean {
    const shown = this.engine.stats().shownAsset;
    return shown >= 0 && this.engine.assetInfo(shown)?.lively === true;
  }

  /** Rend tout au moteur (la page se ferme). */
  clear(): void {
    for (const id of this.loads) this.engine.releaseAsset(id);
    this.loads = [];
    this.latest = null;
  }

  /** Chargements gardés en ce moment (tests). */
  get held(): readonly number[] {
    return this.loads;
  }
}
