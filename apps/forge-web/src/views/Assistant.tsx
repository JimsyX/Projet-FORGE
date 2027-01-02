import { rememberedFrom, type Conversation } from '@eco/ai-chat';
import type { Plan } from '@eco/ai-conductor';
import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { answerAgain, MEMORY, send, useChat, useWhere } from '../chat.ts';
import { ForgeMark, Icon } from '../components/Icon.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import { useIntelligence } from '../intelligence.ts';
import { navigate } from '../router.ts';
import { ACTIONS, IDEAS, QUICK } from './assistant/facts.ts';
import type { Choice, Choices } from '../choices.ts';
import type { Acted } from './assistant/Actions.tsx';
import { Bubble, Writing } from './assistant/Exchange.tsx';
import { WhereBadge } from './assistant/Where.tsx';

/** L'accueil s'ouvre sans elles : les actions se chargent au premier message. */
const theConductor = () => import('../abilities.ts').then((m) => m.theConductor());
const ActionPlan = lazy(() => import('./assistant/Actions.tsx').then((m) => ({ default: m.ActionPlan })));
const ActionReport = lazy(() => import('./assistant/Actions.tsx').then((m) => ({ default: m.ActionReport })));

const Offer = lazy(() => import('./assistant/Offer.tsx').then((m) => ({ default: m.Offer })));
const Findings = lazy(() => import('./assistant/Offer.tsx').then((m) => ({ default: m.Findings })));

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const touch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/**
 * L'accueil de Forge et ses conversations (ADR-187) : une zone pour écrire, rien de plus. Une action montre son plan ;
 * une question va à l'IA de l'appareil (ou à Forge, sans IA). `fresh` : une conversation neuve ; sans `id`, la plus récente.
 */
export default function Assistant({ fresh, id }: { fresh?: boolean; id?: string | undefined }) {
  const tick = useForgeTick();
  const intel = useIntelligence();
  const { list, live } = useChat();
  const { data: projects } = useAsync(() => forge.core().projects.list(), [tick]);
  /** `undefined` : la plus récente ; `null` : une nouvelle, pas encore commencée. */
  const [chosen, setChosen] = useState<string | null | undefined>(fresh ? null : id);
  const [about, setAbout] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  /** Une demande d'action : son plan à approuver, ou ce qui a été fait. Elle n'entre pas dans la conversation. */
  const [plan, setPlan] = useState<{ text: string; plan: Plan } | null>(null);
  const [acted, setActed] = useState<Acted | null>(null);
  /** Une demande trop courte : deux ou trois choix. Une recherche : les mots, à chercher sur cet appareil. */
  const [offer, setOffer] = useState<{ text: string; choices: Choices } | null>(null);
  const [look, setLook] = useState<{ text: string; words: string } | null>(null);
  const clear = () => {
    setError(undefined);
    setPlan(null);
    setActed(null);
    setOffer(null);
    setLook(null);
  };
  const end = useRef<HTMLDivElement>(null);

  // L'adresse suit la conversation, et la conversation suit l'adresse : recharger ou revenir en arrière la retrouve.
  useEffect(() => {
    if (chosen && chosen !== id) navigate({ name: 'assistant', id: chosen });
  }, [chosen]);
  useEffect(() => {
    if (chosen === (fresh ? null : id)) return;
    setChosen(fresh ? null : id);
    clear();
  }, [fresh, id]);

  const current: Conversation | undefined = chosen === null ? undefined : (list?.find((c) => c.id === chosen) ?? (chosen === undefined ? list?.[0] : undefined));
  const projectId = current ? current.projectId : about || undefined;
  const { where } = useWhere(intel, projectId);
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
    if (plan || acted || offer || look) end.current?.scrollIntoView({ block: 'end' });
  }, [plan, acted, offer, look]);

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
  const pick = (c: Choice) => (c.open ? (clear(), (location.href = c.open)) : void submit(c.say));
  /** Une action d'abord, si c'en est une : Forge montre ce qu'il ferait. Puis une recherche, puis des choix. Sinon, la conversation répond. */
  const submit = async (said = text) => {
    const choice = offer && /^[1-9]$/.test(said.trim()) ? offer.choices.list[Number(said) - 1] : undefined;
    const taken = () => setText((t) => (t === said ? '' : t));
    if (choice) return (taken(), pick(choice));
    clear();
    try {
      const scope = { projects: projects ?? [] };
      const name = projectId && projects?.find((p) => p.id === projectId)?.name;
      const read = await (await theConductor()).read(said, { ...scope, ...(name && { current: { id: projectId, name } }) });
      if (read && 'plan' in read) return (setPlan({ text: said, plan: read.plan }), taken());
      const { choicesFor, searchWords } = await import('../choices.ts');
      const words = !read && searchWords(said);
      if (words) return (setLook({ text: said, words }), taken());
      const choices = choicesFor(said, scope);
      if (choices) return (setOffer({ text: said, choices }), taken());
      if (read) return setError(read.unclear);
      void ask(said);
    } catch (e) {
      setError(why(e));
    }
  };
  const last = current?.messages.at(-1);
  const forgotten = current ? rememberedFrom(current.messages, MEMORY) : 0;
  const quick = projectId ? QUICK.project : QUICK.general;

  const home = !current && !writing && !plan && !acted && !offer && !look && (chosen === null || !!list);
  const composer = (
    <Composer
      text={text}
      onText={setText}
      onSend={() => void submit()}
      {...(writing && { onStop: writing.stop })}
      busy={live && !writing ? 'Une réponse s’écrit dans une autre conversation.' : undefined}
      error={error}
    >
      <WhereBadge where={where} />
      {projectId && <p className="where muted">À propos de : {nameOf(projectId)}</p>}
    </Composer>
  );

  if (home) {
    return (
      <div className="chat-page chat-home">
        <ForgeMark size={60} />
        <h1>Que veux-tu créer ?</h1>
        {composer}
        <ul className="home-ideas" aria-label="Exemples">
          {ACTIONS.map((q) => <li key={q}><button onClick={() => void submit(q)}><span>{q}</span><Icon name="arrow" size={18} /></button></li>)}
        </ul>
        <details className="home-more">
          <summary>Plus d’idées</summary>
          {!!projects?.length && (
            <label className="chat-about">
              <span className="muted">Parler d’un projet</span>
              <select aria-label="Projet concerné" value={about} onChange={(e) => setAbout(e.target.value)}>
                <option value="">Aucun projet</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <p className="muted">Forge répond tout de suite, sans IA :</p>
          <div className="chips">{quick.map((q) => <button key={q} className="chip" disabled={!!live} onClick={() => void ask(q, 'forge')}>{q}</button>)}</div>
          {where && where.kind !== 'none' && (
            <>
              <p className="muted">Ou demande à l’IA :</p>
              <div className="chips">{IDEAS.map((q) => <button key={q} className="chip" disabled={!!live} onClick={() => void ask(q)}>{q}</button>)}</div>
            </>
          )}
        </details>
      </div>
    );
  }

  return (
    <div className="chat-page">
      <h1 className="visually-hidden">{current?.title ?? 'Forge AI'}</h1>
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
        <Suspense fallback={null}>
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
        {offer && <Offer {...offer} onPick={pick} onTalk={() => (setOffer(null), void ask(offer.text))} />}
        {look && <Findings key={look.words} {...look} projects={projects ?? []} onTalk={() => (setLook(null), void ask(look.text))} />}
        </Suspense>
      </section>
      {composer}
      <div ref={end} className="chat-end" />
    </div>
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
  const box = useRef<HTMLTextAreaElement>(null);
  // Prêt à écrire, sauf au doigt : le clavier du téléphone cacherait la moitié de l'écran.
  useEffect(() => {
    if (!touch()) box.current?.focus({ preventScroll: true });
  }, []);
  const onKey = (e: KeyboardEvent) => {
    // Au doigt, « Entrée » va à la ligne : le bouton est juste à côté.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || touch()) return;
    e.preventDefault();
    if (!blocked) onSend();
  };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); if (!blocked) onSend(); }}>
      {(error || busy) && <p className={error ? 'error' : 'muted'} role="alert">{error ?? busy}</p>}
      <div className="composer-field">
        <textarea ref={box} aria-label="Ton message" placeholder="Écris ce que tu veux faire" rows={rowsFor(text)} value={text} onChange={(e) => onText(e.target.value)} onKeyDown={onKey} />
        {onStop ? (
          <button type="button" className="round-btn" onClick={onStop}><Icon name="stop" /><span className="visually-hidden">Arrêter</span></button>
        ) : (
          <button className="round-btn" disabled={blocked}><Icon name="send" /><span className="visually-hidden">Envoyer</span></button>
        )}
      </div>
      {children}
    </form>
  );
}
