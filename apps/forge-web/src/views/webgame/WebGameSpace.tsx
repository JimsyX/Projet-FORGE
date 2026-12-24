import type { Project } from '@eco/forge';
import type { Kept, WebApp } from '@eco/web-app';
import { useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { forge, useAsync } from '../../forge.ts';
import { href } from '../../router.ts';
import { aboutOf, weight, type WebGameAbout } from './about.ts';
import { PickZip } from './BringGame.tsx';
import { webGames } from './shelf.ts';
import { WebGameReport } from './WebGameReport.tsx';

type Note = { ok: boolean; text: string; undo?: () => Promise<void> };

/** Espace « Créer » d'un jeu apporté tout fait (15-1) : y jouer, lui donner ses nouveaux fichiers, sa progression. */
export function WebGameSpace({ project, web }: { project: Project; web: WebGameAbout }) {
  const [turn, setTurn] = useState(0);
  const [note, setNote] = useState<Note>();
  const { data } = useAsync(async () => {
    const [app, kept] = await Promise.all([webGames().get(project.id), webGames().keep(project.id).read()]);
    return { here: app?.print === web.print, kept: Object.keys(kept ?? {}).length > 0 };
  }, [project.id, web.print, turn]);

  /** D'autres fichiers pour le même jeu : une nouvelle version du projet, qui garde la progression. */
  const replace = async (app: WebApp) => {
    const shelf = webGames();
    if (app.print === web.print) {
      await shelf.put(project.id, app);
      setNote({ ok: true, text: 'Les fichiers du jeu sont là.' });
    } else {
      const before = await shelf.get(project.id);
      await shelf.put(project.id, app);
      try {
        const next = await forge.core().projects.update(project.id, { content: { ...project.content, webGame: aboutOf(app) } }, { bump: 'minor', note: 'Nouveaux fichiers du jeu' });
        setNote({ ok: true, text: `Le jeu passe en version ${next.version}. Ta progression est gardée.` });
      } catch (e) {
        if (before) await shelf.put(project.id, before);
        throw e;
      }
    }
    setTurn((t) => t + 1);
  };

  const erase = async () => {
    const keep = webGames().keep(project.id);
    const before: Kept = (await keep.read()) ?? {};
    await keep.write({});
    setTurn((t) => t + 1);
    setNote({
      ok: true,
      text: 'Progression effacée : le jeu repartira du début.',
      undo: async () => {
        await keep.write(before);
        setNote({ ok: true, text: 'Progression remise.' });
        setTurn((t) => t + 1);
      },
    });
  };

  return (
    <div className="grid-2">
      <div className="stack">
        <Card className="next-step" title="Ton jeu" icon="🎮">
          {data && !data.here ? (
            <>
              <p className="alert alert-warn" role="alert" data-testid="web-game-absent">
                Les fichiers de ce jeu ne sont pas sur cet appareil. Donne son .zip pour y jouer ici (il faut environ {weight(web.bytes)} de libre).
              </p>
              <PickZip primary label="Choisir le .zip du jeu" onApp={replace} onError={(text) => setNote(text ? { ok: false, text } : undefined)} />
            </>
          ) : (
            <>
              <p>Il vient d’ailleurs, et il est complet : il n’y a pas d’étapes à suivre. Pour le changer, retourne là où tu l’as fait, puis redonne son .zip ici.</p>
              <div className="row">
                <a className="btn btn-primary" href={href({ name: 'jouer', project: project.id })}>
                  ▶ Jouer
                </a>
                <PickZip label="Donner une nouvelle version (.zip)" onApp={replace} onError={(text) => setNote(text ? { ok: false, text } : undefined)} />
                {data?.kept && (
                  <button className="btn" onClick={() => void erase()} data-testid="web-game-erase">
                    Effacer la progression
                  </button>
                )}
              </div>
            </>
          )}
          {note && (
            <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="web-game-note">
              {note.ok ? '✔ ' : '⚠ '}
              {note.text}{' '}
              {note.undo && (
                <button className="btn btn-small" onClick={() => void note.undo?.()}>
                  ↶ Annuler
                </button>
              )}
            </p>
          )}
        </Card>
        <Card title="Où il tourne" icon="🛡️">
          <p>Dans une boîte fermée : il a l’écran, le son, le clavier, la souris, les doigts et la manette. Il n’a pas Internet, et ne voit ni tes autres projets ni tes clés.</p>
        </Card>
      </div>
      <Card title="Ce que Forge a reconnu" icon="🔎">
        <WebGameReport web={web} />
      </Card>
    </div>
  );
}
