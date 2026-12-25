import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Card } from '../components/ui.tsx';
import { loadDesktop } from '../platform.ts';
import type { GameToPublish, PublishKeyStatus } from '../desktop.ts';
import { iconFromCover } from './engine/game-export.ts';

/**
 * Ce que « 📦 Application Android » (14h) et « ▶️ Google Play » (14l-3) ont en commun : les clés de
 * l'auteur (créer, reprendre, copier), les messages, l'icône et la version.
 *
 * - Les clés sont créées sur l'appareil quand tu le demandes, rangées dans son coffre-fort, et jamais
 *   montrées : la page ne voit que leur auteur et leur empreinte.
 * - Chaque étape (créer une clé, en faire une copie, la reprendre, publier) ouvre une fenêtre du
 *   système : permission « app.publish », toi seulement, jamais une IA.
 */

const VERSION = /^(\d{1,4})\.(\d{1,3})\.(\d{1,3})$/;
const MIN_PASSWORD = 10;
const MAX_OWNER = 64;
/** L'icône d'une application Android, en points : la plus grande que montre un téléphone. */
const ICON_SIDE = 288;

/** Même règle que le backend (`forge_apk::version_code`) : x.y.z, y et z de 0 à 999, x de 0 à 2000. */
export function apkVersionProblem(version: string): string | undefined {
  const m = VERSION.exec(version.trim());
  if (!m || Number(m[1]) > 2000) return 'La version s’écrit x.y.z, par exemple 0.1.0 (trois nombres ; les deux derniers de 0 à 999).';
  return undefined;
}

/** « 3b73b50d… » → « 3B:73:B5:0D … » : l'empreinte, plus facile à comparer à l'œil. */
export const groups = (hex: string) => (hex.toUpperCase().match(/.{1,2}/g) ?? []).join(':');
export const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
export const when = (seconds: number) => new Date(seconds * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** L'icône de l'application : le milieu de l'image du jeu. Sans image, Forge laisse l'étoile du lecteur. */
export const androidIcon = async (cover: Uint8Array | undefined): Promise<Uint8Array | undefined> => cover && iconFromCover(cover, ICON_SIDE);

/** Ce qu'il faut pour publier sur Android, quel que soit le jeu. */
export interface AndroidProps {
  name: string;
  version: string;
  projectId: string;
  makeGame: (version: string) => Promise<GameToPublish>;
  /** Un jeu web apporté à Forge (15-2) : il n'a ni page web à publier, ni fichier .forgejeu. */
  web?: boolean | undefined;
  onClose: () => void;
}

export type Note = { ok: boolean; text: string };

export interface Publishing {
  status: PublishKeyStatus | undefined;
  setStatus(status: PublishKeyStatus): void;
  busy: string | undefined;
  note: Note | undefined;
  /** Lance une étape ; un refus (ou ta réponse « non » dans la fenêtre) devient un message clair. */
  step(what: string, run: () => Promise<Note>): Promise<void>;
}

/** L'état des clés et de l'étape en cours. */
export function usePublishing(): Publishing {
  const [status, setStatus] = useState<PublishKeyStatus>();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<Note>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    void loadDesktop()
      .then((d) => d.publishKeyStatus())
      .then((s) => mounted.current && setStatus(s))
      .catch((e) => mounted.current && setNote({ ok: false, text: `La clé de publication n’a pas pu être lue : ${message(e)}` }));
    return () => void (mounted.current = false);
  }, []);

  const step = async (what: string, run: () => Promise<Note>) => {
    setBusy(what);
    setNote(undefined);
    try {
      const out = await run();
      if (mounted.current) setNote(out);
    } catch (e) {
      if (mounted.current) setNote({ ok: false, text: message(e) });
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };
  return { status, setStatus, busy, note, step };
}

/** La carte d'une façon de publier : son contenu, puis l'étape en cours et ce qu'elle a donné. */
export function PublishCard({ title, icon, publishing: { status, busy, note }, onClose, testId, children }: { title: string; icon: string; publishing: Publishing; onClose: () => void; testId: string; children: ReactNode }) {
  return (
    <Card title={title} icon={icon} className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
      <div data-testid={testId}>
        {!status && !note && <p className="muted">Lecture de ta clé de publication…</p>}
        {children}
        {busy && (
          <p className="muted" role="status">
            {busy}
          </p>
        )}
        {note && (
          <p className={note.ok ? 'status-ok' : 'status-warn'} role={note.ok ? 'status' : 'alert'} data-testid="publish-note">
            {note.ok ? '✔ ' : '⚠ '}
            {note.text}
          </p>
        )}
      </div>
    </Card>
  );
}

/** Reprendre ses clés depuis une copie de secours. */
export function RestoreKeys({ publishing: { busy, step, setStatus } }: { publishing: Publishing }) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const restore = () =>
    step('Reprise de ta clé…', async () => {
      if (!file) return { ok: false, text: 'Choisis d’abord ta copie de secours (fichier .forgecle).' };
      const d = await loadDesktop();
      const s = await d.publishKeyRestore(new Uint8Array(await file.arrayBuffer()), password);
      setPassword('');
      setStatus(s);
      return { ok: true, text: `Copie de ${s.owner ?? 'son auteur'} reprise : ${s.google ? 'tes deux clés (APK et Google Play) sont' : 'ta clé de publication (APK) est'} sur cet appareil. Tes jeux déjà publiés pourront être mis à jour.` };
    });
  return (
    <>
      <div className="row">
        <button className="btn btn-small" onClick={() => input.current?.click()}>
          📂 {file ? file.name : 'Choisir le fichier .forgecle'}
        </button>
        <input ref={input} type="file" accept=".forgecle" hidden onChange={(e) => setFile(e.target.files?.[0])} />
      </div>
      <label className="field">
        <span>Mot de passe de la copie</span>
        <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button className="btn btn-primary" disabled={!file || !password || !!busy} onClick={() => void restore()}>
        Reprendre ma clé
      </button>
    </>
  );
}

/** Créer une clé, ou la reprendre depuis une copie : deux onglets. */
export function CreateOrRestore({ publishing, label, children }: { publishing: Publishing; label: string; children: ReactNode }) {
  const [mode, setMode] = useState<'create' | 'restore'>('create');
  return (
    <>
      <div className="row" role="tablist" aria-label={label}>
        <button className={mode === 'create' ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={mode === 'create'} onClick={() => setMode('create')}>
          Créer ma clé
        </button>
        <button className={mode === 'restore' ? 'btn btn-small btn-primary' : 'btn btn-small'} role="tab" aria-selected={mode === 'restore'} onClick={() => setMode('restore')}>
          J’ai déjà une clé (copie de secours)
        </button>
      </div>
      {mode === 'create' ? children : <RestoreKeys publishing={publishing} />}
    </>
  );
}

/** La première clé : la signature de l'auteur. Elle sert aux APK, et donne aux jeux leur identifiant. `next` : quoi faire ensuite. */
export function FirstKey({ publishing, next }: { publishing: Publishing; next: string }) {
  const { busy, step, setStatus } = publishing;
  const [owner, setOwner] = useState('');
  const create = () =>
    step('Création de ta clé…', async () => {
      const d = await loadDesktop();
      setStatus(await d.publishKeyCreate(owner.trim()));
      return { ok: true, text: `Ta clé de publication est créée et rangée dans le coffre-fort de cet appareil. ${next}` };
    });
  return (
    <>
      <p>
        Pour publier, Forge a besoin de ta <strong>clé de publication</strong> : c’est ta signature d’auteur. Android s’en sert pour savoir que chaque nouvelle version de ton jeu vient bien de toi. Elle est créée sur cet appareil, rangée dans son
        coffre-fort, et jamais affichée.
      </p>
      <CreateOrRestore publishing={publishing} label="Clé de publication">
        <label className="field">
          <span>Ton nom d’auteur (écrit dans la signature de tes applications)</span>
          <input value={owner} maxLength={MAX_OWNER} onChange={(e) => setOwner(e.target.value)} placeholder="Camille Aurore" data-testid="publish-owner" />
        </label>
        <button className="btn btn-primary" disabled={!owner.trim() || !!busy} onClick={() => void create()} data-testid="publish-create">
          🔑 Créer ma clé de publication
        </button>
      </CreateOrRestore>
    </>
  );
}

/** Une clé, en une phrase : de qui, depuis quand, et le début de son empreinte. */
export function KeyLine({ label, owner, created, fingerprint, children }: { label: string; owner: string | null; created: number | null; fingerprint: string | null; children: ReactNode }) {
  return (
    <p data-testid="publish-key">
      🔑 {label} de <strong>{owner}</strong>
      {created ? `, créée le ${when(created)}` : ''}.
      <br />
      <small className="muted">
        Empreinte ({children}) : <code>{groups((fingerprint ?? '').slice(0, 16))}…</code>
      </small>
    </p>
  );
}

/** La version publiée, puis les boutons : publier, et la copie de secours des clés. */
export function PublishActions({ publishing: { status, busy, step }, version, onVersion, hint, children }: { publishing: Publishing; version: string; onVersion: (version: string) => void; hint: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const backup = () =>
    step('Copie de secours…', async () => {
      if (password !== again) return { ok: false, text: 'Les deux mots de passe ne sont pas les mêmes.' };
      const d = await loadDesktop();
      const saved = await d.publishKeyBackup(password);
      setPassword('');
      setAgain('');
      if (!saved) return { ok: false, text: 'Copie de secours non enregistrée (tu as annulé).' };
      setOpen(false);
      return { ok: true, text: `Copie de secours enregistrée : ${saved}. Garde-la hors de cet appareil (clé USB, autre ordinateur), et n’oublie pas son mot de passe : personne ne peut le retrouver.` };
    });
  return (
    <>
      <div className="row">
        <label className="field">
          <span>Version publiée</span>
          <input value={version} onChange={(e) => onVersion(e.target.value)} inputMode="decimal" data-testid="publish-version" />
        </label>
      </div>
      <p className="muted">
        <small>{hint}</small>
      </p>
      <div className="row">
        {children}
        <button className="btn btn-small" disabled={!!busy} onClick={() => setOpen(!open)} aria-expanded={open}>
          💾 Copie de secours {status?.google ? 'de mes deux clés' : 'de ma clé'}
        </button>
      </div>
      {open && (
        <div className="publish-backup">
          <p className="muted">
            <small>
              La copie est chiffrée par ce mot de passe ({MIN_PASSWORD} caractères au moins). Sans elle, si tu perds cet appareil, tu ne pourras plus mettre à jour tes jeux déjà installés. Personne, pas même Forge, ne peut retrouver le mot de
              passe.
            </small>
          </p>
          <label className="field">
            <span>Mot de passe</span>
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="field">
            <span>Encore une fois</span>
            <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
          <button className="btn" disabled={password.length < MIN_PASSWORD || !again || !!busy} onClick={() => void backup()}>
            Enregistrer la copie de secours
          </button>
        </div>
      )}
    </>
  );
}
