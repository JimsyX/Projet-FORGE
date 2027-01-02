import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isChunkError, reloadOnce } from '../recovery.ts';
import { href } from '../router.ts';

interface State {
  error?: Error;
}

/**
 * Une page qui plante ne fait pas tomber Forge : le menu reste là, et on peut recommencer, recharger ou repartir.
 * Posée sur chaque page (sa clé change avec la page), elle est remise à zéro en changeant de page.
 */
export default class PageGuard extends Component<{ children: ReactNode }, State> {
  override state: State = {};

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Une page de Forge a planté :', error, info.componentStack);
    if (isChunkError(error)) reloadOnce(sessionStorage, Date.now(), () => location.reload());
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = isChunkError(error);
    return (
      <div className="page-error" role="alert" data-testid="page-error">
        <h2>{stale ? 'Cette page vient d’être mise à jour' : 'Cette page a rencontré un problème'}</h2>
        <p>{stale ? 'Recharge la page pour reprendre : tes projets sont gardés sur cet appareil.' : 'Le reste de Forge continue de fonctionner.'}</p>
        <div className="row">
          {/* Une page dont le fichier a manqué reste en échec tant qu'on ne recharge pas. */}
          {!stale && (
            <button type="button" className="btn" onClick={() => this.setState({ error: undefined })} data-testid="page-retry">
              Réessayer
            </button>
          )}
          <button type="button" className="btn" onClick={() => location.reload()} data-testid="page-reload">
            Recharger
          </button>
          <a className="btn" href={href({ name: 'accueil' })}>
            Retour à l’accueil
          </a>
        </div>
        <details>
          <summary>Détails techniques</summary>
          <pre>{error.message}</pre>
        </details>
      </div>
    );
  }
}
