import type { Message, Via } from '@eco/ai-chat';
import { useEffect, useState } from 'react';
import type { LiveAnswer } from '../../chat.ts';
import { Markdown } from '../../components/Markdown.tsx';
import { Badge } from '../../components/ui.tsx';
import { tidy } from './text.ts';

function Source({ via }: { via: Via }) {
  if (via.kind === 'forge') return <Badge tone="ok">Forge, sans IA</Badge>;
  return (
    <>
      <Badge tone={via.location === 'local' ? 'ok' : 'warn'}>{via.location === 'local' ? '💻 Sur ton appareil' : '☁️ Distant'}</Badge> {via.model} ·{' '}
      {(via.ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s
    </>
  );
}

const STATE = { stopped: 'Arrêtée à ta demande.', long: 'La réponse a atteint la longueur permise.', cut: 'La réponse s’est interrompue.', failed: 'Pas de réponse.' } as const;

export interface ExchangeActions {
  /** Refaire la dernière réponse, par l'IA. */
  retry?: () => void;
  /** Une réponse trop longue : demander la suite. */
  more?: () => void;
  /** L'IA est là : proposer de lui demander, quand Forge a répondu sans elle. */
  askAI?: () => void;
}

export function Bubble({ message, actions }: { message: Message; actions?: ExchangeActions }) {
  const { role, text, via, state, note } = message;
  if (role === 'user') return <div className="bubble bubble-me"><p className="pre">{text}</p></div>;
  const links = via?.kind === 'forge' ? (via.sources ?? []) : [];
  return (
    <article className="bubble" aria-label="Réponse de Forge AI">
      {text && (via?.kind === 'forge' ? <p className="pre">{text}</p> : <Markdown source={tidy(text)} links={false} />)}
      {links.length > 0 && (
        <ul className="sources">{[...new Set(links)].map((s) => <li key={s}>{/^https?:/.test(s) ? <a href={s} target="_blank" rel="noreferrer noopener">{s}</a> : s}</li>)}</ul>
      )}
      {state && <p className={state === 'failed' || state === 'cut' ? 'error' : 'muted'}>{STATE[state]} {note}</p>}
      <footer className="bubble-foot muted">
        {via && <span className="route"><Source via={via} /></span>}
        {text && <Copy text={text} />}
        {state === 'long' && actions?.more && <button className="link" onClick={actions.more}>Continuer</button>}
        {state && state !== 'long' && actions?.retry && <button className="link" onClick={actions.retry}>Réessayer</button>}
        {via?.kind === 'forge' && actions?.askAI && <button className="link" onClick={actions.askAI}>Demander plutôt à l’IA</button>}
      </footer>
    </article>
  );
}

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = () => void navigator.clipboard?.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1500)), () => undefined);
  return <button className="link" onClick={copy}>{done ? 'Copié' : 'Copier'}</button>;
}

/** La réponse qui s'écrit. Avant le premier mot, le temps qui passe est montré : le modèle peut être lent. */
export function Writing({ live }: { live: LiveAnswer }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((now - live.since) / 1000));
  return (
    <article className="bubble bubble-live" aria-label="Réponse en cours">
      {live.text ? <Markdown source={tidy(live.text)} links={false} /> : <p className="muted">Forge AI réfléchit… {seconds > 2 && `${seconds} s`}</p>}
    </article>
  );
}
