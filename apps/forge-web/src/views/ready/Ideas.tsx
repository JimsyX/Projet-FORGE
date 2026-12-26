import type { ReadyGame } from './list.ts';

/** Des idées pour s'approprier un jeu prêt (14p), à cacher quand on n'en a plus besoin. */
export function Ideas({ game, playHref, onHide }: { game: ReadyGame; playHref: string; onHide: () => void }) {
  return (
    <details className="ready-ideas" open data-testid="ready-ideas">
      <summary>💡 Fais-en ton jeu : {game.ideas.length} idées pour commencer</summary>
      <ul>
        {game.ideas.map((i) => (
          <li key={i.title}>
            <strong>{i.title}.</strong> {i.how}
          </li>
        ))}
      </ul>
      <div className="editor-tools">
        <a className="btn btn-small btn-primary" href={playHref} data-testid="ready-play">
          ▶ Jouer d’abord
        </a>
        <button className="btn btn-small" onClick={onHide} data-testid="ready-ideas-hide">
          J’ai compris, cacher ces idées
        </button>
      </div>
    </details>
  );
}
