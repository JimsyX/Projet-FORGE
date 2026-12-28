import { completeWithDefaults } from '@eco/forge';
import type { WebApp } from '@eco/web-app';
import { useRef, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { forge } from '../../forge.ts';
import { navigate } from '../../router.ts';
import { aboutOf } from './about.ts';
import { WebGameReport } from './WebGameReport.tsx';

/** Le choix d'un jeu web (`.zip`, `.apk` qui en contient un, ou page `.html` seule), lu et vérifié sur l'appareil (rien ne part ailleurs). */
export function PickZip({ label, primary = false, onApp, onError }: { label: string; primary?: boolean; onApp: (app: WebApp) => void | Promise<void>; onError: (text: string | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    onError(undefined);
    try {
      const { readWebApp } = await import('@eco/web-app');
      await onApp(await readWebApp(file, file.name));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <>
      <button className={primary ? 'btn btn-primary' : 'btn'} onClick={() => input.current?.click()} disabled={busy}>
        {busy ? 'Lecture du jeu…' : label}
      </button>
      <input ref={input} type="file" accept=".zip,.apk,.html,.htm,application/zip,application/vnd.android.package-archive,text/html" hidden aria-label="Le .zip du jeu, son .apk ou sa page .html" onChange={(e) => void read(e.target.files?.[0])} data-testid="web-game-file" />
    </>
  );
}

/**
 * « Apporter un jeu déjà fait » (15-1) : un jeu web construit ailleurs, par exemple avec Google AI Studio,
 * devient un projet de Forge. Forge dit d'abord ce qu'il a reconnu, et ce qui marchera.
 */
export function BringGame() {
  const [app, setApp] = useState<WebApp>();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!app) return;
    setBusy(true);
    try {
      const core = forge.core();
      const pitch = app.description || `« ${app.name} », un jeu web apporté dans Forge.`;
      const { answers } = completeWithDefaults({ type: 'game', pitch });
      const project = await core.projects.create(name.trim() || app.name, core.blueprint(answers), { webGame: aboutOf(app) });
      // Sans place pour les fichiers, le projet existe quand même : sa page le dit et les redemande.
      const { webGames } = await import('./shelf.ts');
      await webGames().put(project.id, app).catch((e: unknown) => console.warn('Fichiers du jeu pas gardés :', e));
      navigate({ name: 'projet', id: project.id });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="titre-apporter" className="bring">
      <h2 id="titre-apporter">Apporter un jeu déjà fait</h2>
      {!app && (
        <>
          <p className="muted">Un jeu web, fait avec Google AI Studio, Unity, Godot, Construct… : donne le .zip de sa version construite, son .apk (l’application Android), ou sa page .html si elle contient tout. Il reste sur ton appareil.</p>
          <PickZip label="🎮 Choisir le fichier du jeu (.zip, .apk, .html)" onApp={(read) => (setApp(read), setName(read.name))} onError={setProblem} />
        </>
      )}
      {app && (
        <Card title="Voici ce que Forge a reconnu" icon="🎮">
          <label className="field">
            <span>Nom du projet</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-testid="web-game-name" />
          </label>
          <WebGameReport web={aboutOf(app)} />
          <div className="row">
            <button className="btn btn-primary btn-forge" onClick={() => void create()} disabled={busy}>
              Créer le projet
            </button>
            <button className="btn btn-ghost" onClick={() => setApp(undefined)} disabled={busy}>
              Annuler
            </button>
          </div>
        </Card>
      )}
      {problem && (
        <p className="alert alert-warn" role="alert" data-testid="web-game-refused">
          {problem}
        </p>
      )}
    </section>
  );
}
