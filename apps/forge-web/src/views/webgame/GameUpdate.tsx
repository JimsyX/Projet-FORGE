import { GateRefusedError } from '@eco/core';
import { gameSheet, readWebApp, zipWebApp, type GameSheet, type WebApp } from '@eco/web-app';
import { useEffect, useRef, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { localUserGate } from '../../control.ts';
import { useAsync } from '../../forge.ts';
import { isMobileApp, loadDesktop } from '../../platform.ts';
import { weight } from './about.ts';
import { webGames } from './shelf.ts';

interface Props {
  project: string;
  name: string;
  print: string;
  /** L'empreinte de la dernière version prise par ce bouton. */
  release: string | undefined;
  /** Range les nouveaux fichiers ; rend la version du projet. */
  onNew: (app: WebApp, release: string) => Promise<string>;
}

const SENT = {
  done: { ok: true, text: 'Le jeu installé sur ce téléphone est à jour.' },
  refused: { ok: false, text: 'Le jeu installé n’a pas changé : la mise à jour a été refusée.' },
  absent: { ok: false, text: 'Ce jeu n’est pas installé sur ce téléphone, ou il est trop ancien pour recevoir une mise à jour de Forge : installe une fois son dernier APK.' },
};

/**
 * « Mettre à jour le jeu » (16-2) : prend la dernière version là où le jeu est construit, garde les personnages et la
 * lumière choisis ici, puis remplace les fichiers du jeu installé. Pour un jeu qui le permet (sa fiche `jeu.json`), et
 * dans Forge installé : la page web n'a pas accès à Internet.
 */
export default function GameUpdate({ project, name, print, release, onNew }: Props) {
  const { data: sheet } = useAsync(async () => {
    const app = await webGames().get(project);
    return app?.print === print ? gameSheet(app) : undefined;
  }, [project, print]);
  const [step, setStep] = useState<string>();
  const [notes, setNotes] = useState<{ ok: boolean; text: string }[]>([]);
  const [closed, setClosed] = useState<{ key: boolean }>();
  // Sur un téléphone, la réponse s'écrirait derrière le menu du bas.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step || notes.length > 0 || closed) answer.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [step, notes, closed]);
  const target = isMobileApp ? sheet?.android : undefined;
  if (!sheet || !(sheet.update || target)) return null;

  const say = (ok: boolean, text: string) => setNotes((all) => [...all, { ok, text }]);

  /** Prend la dernière version si elle est nouvelle. `false` : on ne peut pas aller plus loin. */
  const fetchLatest = async ({ update }: GameSheet): Promise<boolean> => {
    if (!update) return true;
    setStep('Recherche d’une nouvelle version…');
    const desktop = await loadDesktop();
    const token = await localUserGate.authorize({ kind: 'net.download', target: `github.com/${update.github}`, reason: `Mettre à jour « ${name} »`, consumeLater: true });
    if (typeof token !== 'string') throw new Error('Autorisation manquante.');
    const latest = await desktop.gameUpdateLook(token, update);
    if (latest.state === 'closed') {
      setClosed({ key: latest.key });
      return false;
    }
    setClosed(undefined);
    if (latest.digest === release) {
      say(true, 'Forge a déjà la dernière version.');
      return true;
    }
    setStep(`Téléchargement (${weight(latest.bytes)})…`);
    const app = await readWebApp(await desktop.gameUpdateGet(), update.file);
    if ((await gameSheet(app))?.id !== sheet.id) throw new Error('Le fichier reçu est celui d’un autre jeu : rien n’a changé.');
    say(true, `Nouvelle version prise : le projet passe en version ${await onNew(app, latest.digest)}. Tes personnages et ta lumière sont gardés.`);
    return true;
  };

  const send = async () => {
    if (!target) return;
    setStep('Envoi au jeu installé…');
    const app = await webGames().get(project);
    if (!app) throw new Error('Les fichiers de ce jeu ne sont plus sur cet appareil.');
    const { ok, text } = SENT[await (await loadDesktop()).gameUpdateSend(target, await zipWebApp(app))];
    say(ok, text);
  };

  const run = async (work: () => Promise<void>) => {
    setNotes([]);
    try {
      await work();
    } catch (e) {
      say(false, e instanceof GateRefusedError ? 'Téléchargement refusé : rien n’a changé.' : e instanceof Error ? e.message : String(e));
    } finally {
      setStep(undefined);
    }
  };

  return (
    <Card title="Mises à jour" icon="🔄">
      <p>{target ? 'Remplace les fichiers du jeu installé par les plus récents. Ta progression, tes personnages et ta lumière sont gardés.' : 'Prend la dernière version du jeu. Tes personnages et ta lumière sont gardés.'}</p>
      <div className="row">
        {sheet.update && (
          <button className="btn btn-primary" disabled={step !== undefined} onClick={() => void run(async () => ((await fetchLatest(sheet)) ? send() : undefined))} data-testid="game-update">
            Mettre à jour le jeu
          </button>
        )}
        {target && (
          <button className="btn" disabled={step !== undefined} onClick={() => void run(send)} data-testid="game-send">
            Envoyer mes réglages au jeu installé
          </button>
        )}
      </div>
      <div className="stack" ref={answer}>
        {step && (
          <p className="muted" role="status">
            {step}
          </p>
        )}
        {notes.map(({ ok, text }) => (
          <p key={text} className={ok ? 'status-ok' : 'status-warn'} role={ok ? 'status' : 'alert'} data-testid="game-update-note">
            {ok ? '✔ ' : '⚠ '}
            {text}
          </p>
        ))}
        {closed && sheet.update && <ReadKey repo={sheet.update.github} wrong={closed.key} onSaved={() => void run(async () => ((await fetchLatest(sheet)) ? send() : undefined))} />}
      </div>
    </Card>
  );
}

/** Une fois pour toutes : la clé qui laisse Forge lire un dépôt privé. */
function ReadKey({ repo, wrong, onSaved }: { repo: string; wrong: boolean; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string>();
  const save = async () => {
    const key = value.trim();
    setValue('');
    setProblem(undefined);
    try {
      const desktop = await loadDesktop();
      await desktop.saveSecret(desktop.GAMES_TOKEN_REF, key);
      onSaved();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <form
      className="stack"
      data-testid="game-key"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="alert alert-warn" role="alert">
        {wrong ? `La clé enregistrée n’ouvre pas ${repo}, ou elle a expiré. Donnes-en une nouvelle.` : `${repo} est privé : Forge a besoin d’une clé de lecture, à donner une seule fois.`}
      </p>
      <ol>
        <li>Sur github.com : Settings, Developer settings, Fine-grained tokens, Generate new token.</li>
        <li>Repository access : seulement {repo}. Permissions : « Contents » en lecture (Read-only).</li>
        <li>Copie la clé et colle-la ici. Elle reste dans le coffre-fort de cet appareil.</li>
      </ol>
      <label className="field">
        <span>Clé de lecture GitHub</span>
        <input type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} placeholder="github_pat_…" />
      </label>
      <div className="row">
        <button className="btn btn-primary" disabled={!value.trim()}>
          Garder la clé et mettre à jour
        </button>
      </div>
      {problem && (
        <p className="status-warn" role="alert">
          ⚠ {problem}
        </p>
      )}
    </form>
  );
}
