import { weight, type WebGameAbout } from './about.ts';

const MARKS: Record<string, string> = { missing: '⛔', limited: '⚠', info: 'ℹ' };

/** Ce que Forge a reconnu dans un jeu web : ses technologies, et ce qui changera pour lui ici. */
export function WebGameReport({ web }: { web: WebGameAbout }) {
  return (
    <div data-testid="web-game-report">
      <p className="muted">
        {web.files} fichier{web.files > 1 ? 's' : ''}, {weight(web.bytes)}
      </p>
      {web.technologies.length > 0 && (
        <div className="chips" aria-label="Technologies reconnues">
          {web.technologies.map((t) => (
            <span key={t} className="chip chip-small">
              ✓ {t}
            </span>
          ))}
        </div>
      )}
      {web.notes.length > 0 ? (
        <ul className="web-notes">
          {web.notes.map((n) => (
            <li key={n.text}>
              <span aria-hidden>{MARKS[n.level] ?? 'ℹ'}</span> {n.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ok">Rien ne manque : il devrait marcher tel quel.</p>
      )}
    </div>
  );
}
