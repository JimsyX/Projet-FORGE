import { rememberedFrom, type Conversation } from '@eco/ai-chat';
import type { Plan } from '@eco/ai-conductor';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { answerAgain, conversations, MEMORY, send, useChat, useWhere, type Where } from '../chat.ts';
import { theConductor } from '../abilities.ts';
import { Icon } from '../components/Icon.tsx';
import { Badge, Card } from '../components/ui.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import { useIntelligence } from '../intelligence.ts';
import { ACTIONS, IDEAS, QUICK } from './assistant/facts.ts';
import { ActionPlan, ActionReport, Journal, type Acted } from './assistant/Actions.tsx';
import { Bubble, Writing } from './assistant/Exchange.tsx';
import { isPhone, ModelGuide } from './assistant/ModelGuide.tsx';
import HubPanel from './HubPanel.tsx';

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const wide = () => typeof matchMedia === 'function' && matchMedia('(min-width: 1000px)').matches;

/** Forge AI : une conversation gardée sur l'appareil, avec l'IA de l'appareil (ou sans IA). */
export default function Assistant() {
  const tick = useForgeTick();
  const intel = useIntelligence();
  const { list, live } = useChat();
  const { data: projects } = useAsync(() => forge.core().projects.list(), [tick]);
  /** `undefined` : la plus récente ; `null` : une nouvelle, pas encore commencée. */
  const [chosen, setChosen] = useState<string | null>();
  const [about, setAbout] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  /** Une demande d'action : son plan à approuver, ou ce qui a été fait. Elle n'entre pas dans la conversation. */
  const [plan, setPlan] = useState<{ text: string; plan: Plan } | null>(null);
  const [acted, setActed] = useState<Acted | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const current: Conversation | undefined = chosen === null ? undefined : (list?.find((c) => c.id === chosen) ?? (chosen === undefined ? list?.[0] : undefined));
  const projectId = current ? current.projectId : about || undefined;
  const { where, check } = useWhere(intel, projectId);
  const writing = live && (current ? live.conversationId === current.id : !live.conversationId) ? live : null;
  const nameOf = (id: string) => projects?.find((p) => p.id === id)?.name ?? 'un projet supprimé';

  // Suivre la réponse qui s'écrit, sauf si tu es remonté relire plus haut.
  const size = (writing?.text.length ?? 0) + (current?.messages.length ?? 0);
  const follow = useRef(true);
  useEffect(() => {
    const seen = () => (follow.current = (end.current?.getBoundingClientRect().top ?? 0) <= window.innerHeight + 80);
    window.addEventListener('scroll', seen, { passive: true });
    return () => window.removeEventListener('scroll', seen);
  }, []);
  useEffect(() => {
    if (size && follow.current) end.current?.scrollIntoView({ block: 'end' });
  }, [size, current?.id]);
  useEffect(() => {
    if (plan || acted) end.current?.scrollIntoView({ block: 'end' });
  }, [plan, acted]);

  const run = async (action: () => Promise<Conversation>) => {
    setError(undefined);
    follow.current = true;
    try {
      const done = await action();
      setChosen((c) => (c === null ? done.id : c));
    } catch (e) {
      setError(why(e));
    }
  };
  const ask = (message: string, by: 'auto' | 'forge' = 'auto') =>
    run(() =>
      send(message, {
        conversationId: current?.id,
        projectId: about || undefined,
        by,
        onKept: (c) => {
          setChosen(c.id);
          setText((t) => (t === message ? '' : t));
        },
      }),
    );
  /** Une action d'abord, si c'en est une : Forge montre ce qu'il ferait. Sinon, la conversation répond. */
  const submit = async () => {
    const said = text;
    setError(undefined);
    setActed(null);
    setPlan(null);
    try {
      const name = projectId && projects?.find((p) => p.id === projectId)?.name;
      const read = await theConductor().read(said, { projects: projects ?? [], ...(name && { current: { id: projectId, name } }) });
      if (!read) return void ask(said);
      if ('unclear' in read) return setError(read.unclear);
      setPlan({ text: said, plan: read.plan });
      setText((t) => (t === said ? '' : t));
    } catch (e) {
      setError(why(e));
    }
  };
  const fresh = () => {
    setChosen(null);
    setPlan(null);
    setActed(null);
    setError(undefined);
  };
  const erase = async (c?: Conversation) => {
    if (!window.confirm(c ? `Effacer la conversation « ${c.title} » de cet appareil ?` : 'Effacer toutes tes conversations de cet appareil ?')) return;
    if (live && (!c || live.conversationId === c.id)) live.stop();
    await (c ? conversations().delete(c.id) : conversations().clear());
    if (!c || c.id === current?.id) fresh();
  };

  const last = current?.messages.at(-1);
  const forgotten = current ? rememberedFrom(current.messages, MEMORY) : 0;
  const quick = projectId ? QUICK.project : QUICK.general;

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div>
          <h1>Forge AI</h1>
          <p className="lead">Pose tes questions, cherche des idées. Tes conversations restent sur cet appareil. L’IA peut se tromper : vérifie ce qui compte.</p>
        </div>
      </header>

      <div className="chat">
        <details className="card chat-list" open={wide()}>
          <summary>Mes conversations{list?.length ? ` (${list.length})` : ''}</summary>
          <button className="btn btn-small" onClick={fresh}>Nouvelle conversation</button>
          <ul>
            {list?.map((c) => (
              <li key={c.id}>
                <button className="chat-open" aria-current={c.id === current?.id || undefined} onClick={() => (setChosen(c.id), setError(undefined))}>
                  {c.title}
                  <small className="muted">{c.projectId ? nameOf(c.projectId) : new Date(c.updatedAt).toLocaleDateString('fr-FR')}</small>
                </button>
                <button className="chat-erase" aria-label={`Effacer « ${c.title} »`} onClick={() => void erase(c)}><Icon name="trash" size={18} /></button>
              </li>
            ))}
          </ul>
          {!!list?.length && <button className="link" onClick={() => void erase()}>Tout effacer</button>}
        </details>

        <div className="chat-main">
          {where?.kind === 'none' && <Card title={isPhone ? 'Forge répond sans IA' : 'Pas encore d’IA sur cet appareil'} icon="💡"><ModelGuide engine={where.engine} onCheck={check} /></Card>}

          <section className="chat-log" role="log" aria-label="Conversation" aria-busy={!!writing}>
            {current && forgotten > 0 && <p className="muted chat-note">Conversation longue : l’IA ne relit plus les {forgotten} premiers messages.</p>}
            {current?.messages.map((m, i) => {
              const latest = m === last && !live;
              const actions = latest && current
                ? {
                    retry: () => void run(() => answerAgain(current.id, 'ai')),
                    more: () => void ask('Continue.'),
                    ...(where && where.kind !== 'none' && { askAI: () => void run(() => answerAgain(current.id, 'ai')) }),
                  }
                : undefined;
              return writing && i > current.messages.map((x) => x.role).lastIndexOf('user') ? null : <Bubble key={m.id} message={m} actions={actions} />;
            })}
            {writing && <Writing live={writing} />}
            {current && last?.role === 'user' && !writing && (
              <p className="muted chat-note">Ce message n’a pas eu de réponse. <button className="link" disabled={!!live} onClick={() => void run(() => answerAgain(current.id))}>Réessayer</button></p>
            )}
            {!current && !writing && !plan && !acted && (
              <div className="chat-empty">
                <p className="muted">Demande à Forge de faire quelque chose. Il te montre son plan, et attend ton accord :</p>
                <div className="chips">{ACTIONS.map((q) => <button key={q} className="chip" onClick={() => setText(q)}>{q}</button>)}</div>
                <p className="muted">Forge répond tout de suite à ces questions, sans IA :</p>
                <div className="chips">{quick.map((q) => <button key={q} className="chip" disabled={!!live} onClick={() => void ask(q, 'forge')}>{q}</button>)}</div>
                {where && where.kind !== 'none' && (
                  <>
                    <p className="muted">Ou demande à l’IA :</p>
                    <div className="chips">{IDEAS.map((q) => <button key={q} className="chip" disabled={!!live} onClick={() => void ask(q)}>{q}</button>)}</div>
                  </>
                )}
              </div>
            )}
            {plan && (
              <ActionPlan
                key={plan.plan.id}
                {...plan}
                onDone={(a) => (setPlan(null), setActed(a))}
                onRefuse={() => setPlan(null)}
                onTalk={() => (setPlan(null), void ask(plan.text))}
              />
            )}
            {acted && <ActionReport acted={acted} />}
          </section>

          <Composer
            text={text}
            onText={setText}
            onSend={() => void submit()}
            {...(writing && { onStop: writing.stop })}
            busy={live && !writing ? 'Une réponse s’écrit dans une autre conversation.' : undefined}
            error={error}
          >
            <WhereBadge where={where} />
            {current ? (
              current.projectId && <span className="muted">À propos de : {nameOf(current.projectId)}</span>
            ) : (
              !!projects?.length && (
                <label className="chat-about">
                  <span className="muted">À propos de</span>
                  <select aria-label="Projet concerné" value={about} onChange={(e) => setAbout(e.target.value)}>
                    <option value="">Aucun projet</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              )
            )}
          </Composer>
          <div ref={end} className="chat-end" />
        </div>
      </div>

      <Journal />
      <details className="chat-settings">
        <summary>Réglages de l’IA</summary>
        {intel ? <HubPanel intel={intel} /> : <p className="empty">Chargement des réglages…</p>}
      </details>
    </div>
  );
}

/** À côté du bouton « Envoyer », donc toujours visible : où partirait ce que tu écris. */
function WhereBadge({ where }: { where: Where | undefined }) {
  if (!where) return <p className="where muted" role="status">Recherche de l’IA…</p>;
  return (
    <p className="where" role="status" data-where={where.kind}>
      {where.kind === 'local' && <><Badge tone="ok">💻 Sur ton appareil</Badge> <span className="muted">{where.model} · rien ne sort</span></>}
      {where.kind === 'cloud' && <><Badge tone="warn">☁️ Distant</Badge> <span className="muted">{where.asks ? 'ton accord sera demandé à chaque envoi' : `${where.model} · tes messages partent sur Internet`}</span></>}
      {where.kind === 'none' && <><Badge>Sans IA</Badge> <span className="muted">Forge répond avec ce qu’il sait</span></>}
    </p>
  );
}

/** La zone d'écriture grandit avec le texte ; les navigateurs récents le font seuls (`field-sizing`). */
const rowsFor = (text: string) => Math.min(8, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 60)), 0));

interface ComposerProps {
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
  onStop?: () => void;
  busy: string | undefined;
  error: string | undefined;
  children: React.ReactNode;
}

function Composer({ text, onText, onSend, onStop, busy, error, children }: ComposerProps) {
  const blocked = !!onStop || !!busy || !text.trim();
  const onKey = (e: KeyboardEvent) => {
    // Au doigt, « Entrée » va à la ligne : le bouton est juste à côté.
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || touch) return;
    e.preventDefault();
    if (!blocked) onSend();
  };
  return (
    <form className="card composer" onSubmit={(e) => { e.preventDefault(); if (!blocked) onSend(); }}>
      <textarea aria-label="Ton message" placeholder="Écris ton message…" rows={rowsFor(text)} value={text} onChange={(e) => onText(e.target.value)} onKeyDown={onKey} />
      {(error || busy) && <p className={error ? 'error' : 'muted'} role="alert">{error ?? busy}</p>}
      <div className="composer-row">
        {children}
        {onStop ? <button type="button" className="btn" onClick={onStop}>Arrêter</button> : <button className="btn btn-primary" disabled={blocked}>Envoyer</button>}
      </div>
    </form>
  );
}
