import { RULES, type Entry, type Plan, type Report } from '@eco/ai-conductor';
import { useEffect, useRef, useState } from 'react';
import { theConductor } from '../../abilities.ts';
import { Card } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Acted {
  text: string;
  report: Report;
}

interface PlanProps {
  text: string;
  plan: Plan;
  onDone: (acted: Acted) => void;
  onRefuse: () => void;
  /** Ce n'était pas une demande d'action : envoyer le message à la conversation. */
  onTalk: () => void;
}

/** Ce que l'IA propose de faire, étape par étape. Rien n'est fait avant ton clic. */
export function ActionPlan({ text, plan, onDone, onRefuse, onTalk }: PlanProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const approve = async () => {
    setBusy(true);
    try {
      onDone({ text, report: await theConductor().approve(plan.id) });
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  };
  const refuse = (then: () => void) => {
    theConductor().refuse(plan.id);
    then();
  };
  return (
    <>
      <div className="bubble bubble-me"><p className="pre">{text}</p></div>
      <article className="bubble action-plan" aria-label="Plan proposé">
        <p>Voici ce que je vais faire. Je commence quand tu es d’accord.</p>
        <ol>{plan.steps.map((s, i) => <li key={i}>{s.says}</li>)}</ol>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button className="btn btn-primary" disabled={busy || !!error} onClick={() => void approve()}>{busy ? 'En cours…' : 'D’accord, fais-le'}</button>
          <button className="btn" disabled={busy} onClick={() => refuse(onRefuse)}>Non merci</button>
          <button className="link" disabled={busy} onClick={() => refuse(onTalk)}>Je voulais seulement en parler</button>
        </div>
      </article>
    </>
  );
}

function UndoButton({ id, onError }: { id: string; onError: (why: string) => void }) {
  const [busy, setBusy] = useState(false);
  const undo = () => {
    setBusy(true);
    theConductor().undo(id).catch((e: unknown) => onError(why(e))).finally(() => setBusy(false));
  };
  return <button className="link" disabled={busy} onClick={undo}>Annuler</button>;
}

/** Ce qui a été fait, ce qui a échoué, et la page à ouvrir. */
export function ActionReport({ acted: { text, report } }: { acted: Acted }) {
  const entries = useJournal();
  const [error, setError] = useState<string>();
  const open = useRef<HTMLAnchorElement>(null);
  useEffect(() => open.current?.focus(), []);
  return (
    <>
      <div className="bubble bubble-me"><p className="pre">{text}</p></div>
      <article className="bubble action-report" aria-label="Ce que l’IA a fait">
        {report.done.length > 0 && (
          <ul>
            {report.done.map((d) => (
              <li key={d.id}>
                {d.says}. {entries?.find((e) => e.id === d.id)?.state === 'undone' ? <em>Annulé.</em> : d.canUndo && <UndoButton id={d.id} onError={setError} />}
              </li>
            ))}
          </ul>
        )}
        {report.failed && <p className="error" role="alert">Je me suis arrêté ici : {report.failed}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {report.open && <a ref={open} className="btn btn-primary" href={report.open}>Y aller</a>}
      </article>
    </>
  );
}

function useJournal(): Entry[] | undefined {
  const [entries, setEntries] = useState<Entry[]>();
  useEffect(() => {
    let alive = true;
    const refresh = () => void theConductor().journal().then((j) => alive && setEntries(j));
    refresh();
    const off = theConductor().subscribe(refresh);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return entries;
}

const STATE = { started: 'interrompu', done: 'fait', failed: 'échec', undone: 'annulé' } as const;

/** Les règles, et tout ce que l'IA a fait sur cet appareil. */
export function Journal() {
  const entries = useJournal();
  const [error, setError] = useState<string>();
  return (
    <Card title="Ce que l’IA a fait, et ses règles" icon="🛡️">
      <ol>{RULES.map((r) => <li key={r}>{r}</li>)}</ol>
      {error && <p className="error" role="alert">{error}</p>}
      {entries?.length ? (
        <ul className="action-log" aria-label="Journal de l’IA">
          {entries.map((e) => (
            <li key={e.id}>
              <span className="muted">{new Date(e.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span> · {e.says} · {STATE[e.state]}
              {e.note && ` (${e.note})`} {e.state !== 'undone' && theConductor().canUndo(e.id) && <UndoButton id={e.id} onError={setError} />}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Rien pour l’instant.</p>
      )}
    </Card>
  );
}
