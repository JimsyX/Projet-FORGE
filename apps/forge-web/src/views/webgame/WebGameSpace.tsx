import type { Project } from '@eco/forge';
import { keepCharacters, keepLook, type WebApp } from '@eco/web-app';
import { lazy, Suspense, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { forge, useAsync } from '../../forge.ts';
import { isDesktop } from '../../platform.ts';
import { href } from '../../router.ts';
import { aboutOf, webReleaseOf, weight, type WebGameAbout } from './about.ts';
import { PickZip } from './BringGame.tsx';
import { webGames } from './shelf.ts';
import { WebGameReport } from './WebGameReport.tsx';

const GameCharacters = lazy(() => import('./GameCharacters.tsx'));
const GameLook = lazy(() => import('./GameLook.tsx'));
const GameUpdate = lazy(() => import('./GameUpdate.tsx'));

type Note = { ok: boolean; text: string; undo?: () => Promise<void> };

/** Espace « Créer » d'un jeu apporté tout fait (15-1) : y jouer, lui donner ses nouveaux fichiers, sa progression. */
export function WebGameSpace({ project, web }: { project: Project; web: WebGameAbout }) {
  const [turn, setTurn] = useState(0);
  const [note, setNote] = useState<Note>();
  const { data } = useAsync(async () => {
    const [app, kept] = await Promise.all([webGames().get(project.id), webGames().hasSaved(project.id)]);
    return { here: app?.print === web.print, kept };
  }, [project.id, web.print, turn]);

  /** D'autres fichiers pour le même jeu : une nouvelle version du projet, qui garde la progression. */
  const replace = async (app: WebApp) => {
    const shelf = webGames();
    if (app.print === web.print) {
      await shelf.put(project.id, app);
      setNote({ ok: true, text: 'Les fichiers du jeu sont là.' });
    } else {
      const version = await renew(app);
      setNote({ ok: true, text: `Le jeu passe en version ${version}. Ta progression est gardée.` });
    }
    setTurn((t) => t + 1);
  };

  /** De nouveaux fichiers, avec les personnages et la lumière choisis ici. `release` : la version publiée dont ils viennent. */
  const renew = async (app: WebApp, release?: string) => {
    const before = await webGames().get(project.id);
    return save(await keepLook(before, await keepCharacters(before, app)), 'Nouveaux fichiers du jeu', { webRelease: release });
  };

  /** Range ces fichiers, et le projet change de version ; s'il refuse, les anciens reviennent. */
  const save = async (app: WebApp, what: string, more: Record<string, unknown> = {}): Promise<string> => {
    const shelf = webGames();
    const before = await shelf.get(project.id);
    await shelf.put(project.id, app);
    try {
      return (await forge.core().projects.update(project.id, { content: { ...project.content, ...more, webGame: aboutOf(app) } }, { bump: 'minor', note: what })).version;
    } catch (e) {
      if (before) await shelf.put(project.id, before);
      throw e;
    }
  };

  const change = async (app: WebApp, what: string) => {
    const version = await save(app, what);
    setNote({ ok: true, text: `${what}. Le jeu passe en version ${version}.` });
  };

  const erase = async () => {
    const before = await webGames().saved(project.id);
    await webGames().erase(project.id);
    setTurn((t) => t + 1);
    setNote({
      ok: true,
      text: 'Progression effacée : le jeu repartira du début.',
      undo: async () => {
        await webGames().restore(project.id, before);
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
                Les fichiers de ce jeu ne sont pas sur cet appareil. Donne son fichier (.zip ou .apk) pour y jouer ici (il faut environ {weight(web.bytes)} de libre).
              </p>
              <PickZip primary label="Choisir le fichier du jeu" onApp={replace} onError={(text) => setNote(text ? { ok: false, text } : undefined)} />
            </>
          ) : (
            <>
              <p>Il vient d’ailleurs, et il est complet : il n’y a pas d’étapes à suivre. Pour le changer, retourne là où tu l’as fait, puis redonne son .zip ou son .apk ici.</p>
              <div className="row">
                <a className="btn btn-primary" href={href({ name: 'jouer', project: project.id })}>
                  ▶ Jouer
                </a>
                <PickZip label="Donner une nouvelle version" onApp={replace} onError={(text) => setNote(text ? { ok: false, text } : undefined)} />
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
        {data?.here && (
          <Suspense fallback={null}>
            {isDesktop && <GameUpdate project={project.id} name={project.name} print={web.print} release={webReleaseOf(project)} onNew={renew} />}
            <GameCharacters project={project.id} print={web.print} onChange={change} />
            <GameLook project={project.id} print={web.print} onChange={change} />
          </Suspense>
        )}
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
