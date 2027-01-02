import { KEY_NAMES, keyNamed, MAX_BUTTONS, type Move, type PadKeys } from '@eco/web-app';
import { useEffect, useRef } from 'react';

const MOVE_NAMES: [Move | null, string][] = [['arrows', 'Flèches'], ['zqsd', 'ZQSD'], ['wasd', 'WASD'], [null, 'Aucune']];
/** Les touches à nom d'abord, puis les lettres et les chiffres. */
const ROWS = [KEY_NAMES.filter((name) => name.length > 1), KEY_NAMES.filter((name) => name.length === 1)];

/** Choisir les touches à l'écran d'un jeu (B4). Chaque changement se voit aussitôt derrière. */
export function KeysSheet({ keys, found, onChange, onClose }: { keys: PadKeys; found: PadKeys; onChange: (keys: PadKeys) => void; onClose: () => void }) {
  const sheet = useRef<HTMLDialogElement>(null);
  // Une vraie fenêtre du navigateur : elle passe aussi devant un jeu en plein écran.
  useEffect(() => sheet.current?.showModal(), []);
  const full = keys.buttons.length >= MAX_BUTTONS;
  const flip = (name: string) => onChange({ ...keys, buttons: keys.buttons.includes(name) ? keys.buttons.filter((b) => b !== name) : [...keys.buttons, name] });
  return (
    <dialog ref={sheet} className="keys-sheet" aria-labelledby="keys-title" onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="keys-body">
        <h2 id="keys-title">Touches à l’écran</h2>
        <div className="chips" role="group" aria-label="Pour se déplacer">
          <span className="muted">Pour se déplacer</span>
          {MOVE_NAMES.map(([move, name]) => (
            <button key={name} className="btn small" aria-pressed={keys.move === move} onClick={() => onChange({ ...keys, move })}>
              {name}
            </button>
          ))}
        </div>
        {ROWS.map((names, i) => (
          <div key={i} className="chips" role="group" aria-label={i ? 'Lettres et chiffres' : 'Autres touches'}>
            {!i && <span className="muted">Autres touches ({keys.buttons.length} sur {MAX_BUTTONS} au plus)</span>}
            {names.map((name) => (
              <button key={name} className="btn small" aria-pressed={keys.buttons.includes(name)} disabled={full && !keys.buttons.includes(name)} onClick={() => flip(name)}>
                {keyNamed(name)!.label}
              </button>
            ))}
          </div>
        ))}
        <div className="actions">
          <button className="btn primary" onClick={onClose}>
            C’est bon
          </button>
          <button className="btn ghost" onClick={() => onChange(found)}>
            ↺ Celles d’origine
          </button>
        </div>
      </div>
    </dialog>
  );
}
