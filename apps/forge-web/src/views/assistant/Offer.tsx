import type { Choice, Choices } from '../../choices.ts';
import type { Project } from '@eco/forge';
import { firstFiles } from '../../evolution.ts';
import { findInProjects } from '../../finder.ts';
import { useAsync } from '../../forge.ts';
import { appStorage, isDesktop, loadDesktop } from '../../platform.ts';

/** Une demande courte devient deux ou trois choix, le recommandé d'abord : toucher, ou écrire son numéro. */
export function Offer({ text, choices, onPick, onTalk }: { text: string; choices: Choices; onPick: (c: Choice) => void; onTalk: () => void }) {
  return (
    <>
      <div className="bubble bubble-me"><p className="pre">{text}</p></div>
      <article className="bubble offer" aria-label="Choix proposés">
        <p>{choices.intro}</p>
        <ol>
          {choices.list.map((c, i) => (
            <li key={c.label}>
              <button onClick={() => onPick(c)}>
                <kbd aria-hidden="true">{i + 1}</kbd>
                <span>{c.label}{i === 0 && <em> · Recommandé</em>}</span>
              </button>
            </li>
          ))}
        </ol>
        <button className="link" onClick={onTalk}>Je voulais seulement en parler</button>
      </article>
    </>
  );
}

/** Ce que Forge trouve dans les fichiers de cet appareil. Rien n'est envoyé, rien n'est changé. */
export function Findings({ text, words, projects, onTalk }: { text: string; words: string; projects: readonly Project[]; onTalk: () => void }) {
  const { data, error } = useAsync(
    async () => findInProjects(words, { storage: appStorage(), projects: projects.map((p) => ({ id: p.id, name: p.name, first: firstFiles(p) })), ...(isDesktop && { index: (await loadDesktop()).fileIndex }) }),
    [words],
  );
  return (
    <>
      <div className="bubble bubble-me"><p className="pre">{text}</p></div>
      <article className="bubble findings" aria-label="Résultats de la recherche" aria-busy={!data && !error}>
        {error ? (
          <p className="error" role="alert">{error}</p>
        ) : !data ? (
          <p className="muted">Je cherche dans tes projets…</p>
        ) : data.length ? (
          <p>{data.length === 1 ? 'Un fichier contient' : `${data.length} fichiers contiennent`} « {words} » :</p>
        ) : (
          <p>Je n’ai rien trouvé pour « {words} » dans tes projets.</p>
        )}
        <ul>
          {data?.map((f) => (
            <li key={`${f.source}:${f.path}`}>
              {f.open ? <a href={f.open}>{f.name}</a> : <strong>{f.name}</strong>} · {f.path}, ligne {f.line}
              <code>{f.text}</code>
            </li>
          ))}
        </ul>
        {data && <p className="muted">Cherché sur cet appareil, sans IA. <button className="link" onClick={onTalk}>Demander plutôt à Forge AI</button></p>}
      </article>
    </>
  );
}
