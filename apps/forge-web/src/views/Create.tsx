import type { AnswerValue } from '@eco/core';
import {
  beginnerDefault,
  completeWithDefaults,
  FORGE_QUESTIONNAIRE,
  MAX_QUICK_QUESTIONS,
  nextQuickQuestion,
  STARTERS,
  suggestName,
  understandIdea,
  type Blueprint,
  type Project,
  type ProjectTypeId,
  type Starter,
  type Understanding,
} from '@eco/forge';
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Icon } from '../components/Icon.tsx';
import { QuestionStep } from '../components/QuestionStep.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import { handOff } from '../handoff.ts';
import { ProjectRow } from './project/ProjectRow.tsx';
import { readyGame } from './ready/list.ts';
import { ReadyGames, useReadyGame } from './ready/ReadyGames.tsx';
import { NOT_YET, UPCOMING } from './upcoming/list.ts';
import { BringGame } from './webgame/BringGame.tsx';
import { href, navigate } from '../router.ts';

/**
 * « Créer » (phase 13b) : une phrase ou un modèle, trois questions au plus, et le projet est prêt.
 * Forge montre toujours ce qu'il a compris et ce qu'il a choisi, et tout reste modifiable.
 */

type Answers = Record<string, AnswerValue>;
type Stage = 'idea' | 'shape' | 'forge';

/** Idées proposées en un clic sous le champ : chacune va jusqu'à un résultat (ADR-168). */
const SUGGESTIONS = ['un jeu de plateforme en 2D', 'un site pour mon restaurant', 'un objet 3D à exposer', 'un portfolio pour mes dessins'];

/** Libellés courts des questions oui/non, pour les pastilles. */
const BOOLEAN_LABELS: Record<string, [string, string]> = {
  publish: ['À publier', 'Sans publication'],
};

const question = (id: string) => FORGE_QUESTIONNAIRE.questions.find((q) => q.id === id);

/** « Android, Windows » : le libellé lisible d'une réponse. */
function answerText(id: string, value: AnswerValue): string {
  const q = question(id);
  if (typeof value === 'boolean') return BOOLEAN_LABELS[id]?.[value ? 0 : 1] ?? (value ? 'Oui' : 'Non');
  const values = Array.isArray(value) ? value : [String(value)];
  if (!values.length) return 'Aucune';
  return values.map((v) => q?.options?.find((o) => o.value === v)?.label ?? v).join(', ');
}

const shownQuestions = (answers: Answers) => FORGE_QUESTIONNAIRE.questions.filter((q) => q.id !== 'pitch' && answers[q.id] !== undefined);

export default function Create() {
  const core = forge.core();
  const [stage, setStage] = useState<Stage>('idea');
  const [idea, setIdea] = useState('');
  const [answers, setAnswers] = useState<Answers>({});
  /** Ce que l'idée demande et que Forge ne sait pas encore faire : dit avant de créer. */
  const [limits, setLimits] = useState<Pick<Understanding, 'notYet' | 'missing'>>({ missing: [] });
  const [asked, setAsked] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ bp: Blueprint; project: Project } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // À chaque étape, on amène le regard (et le lecteur d'écran) sur son titre.
  useEffect(() => {
    if (stage !== 'idea') headingRef.current?.focus();
  }, [stage, editing]);

  const startFromIdea = (text: string) => {
    const u = understandIdea(text);
    setIdea(text);
    setAnswers(u.answers);
    setLimits(u);
    setName(u.name);
    setNameTouched(false);
    setAsked([]);
    setEditing(null);
    setStage('shape');
  };

  const startFromStarter = (s: Starter) => {
    setIdea(s.pitch);
    setAnswers({ ...s.answers, pitch: s.pitch });
    setLimits({ missing: [] });
    setName(s.projectName);
    setNameTouched(false);
    setAsked([]);
    setEditing(null);
    setStage('shape');
  };

  const answer = (id: string, value: AnswerValue | undefined) => {
    setError(null);
    const next = { ...answers };
    if (value === undefined) delete next[id];
    else next[id] = value;
    // Le questionnaire retire les réponses devenues hors sujet (ex. après un changement de type).
    const kept = { ...core.startQuestionnaire(next).getAnswers() };
    setAnswers(kept);
    if (id === 'type') setLimits({ missing: [] });
    if (id === 'type' && !nameTouched) setName(suggestName(idea, value as ProjectTypeId));
    if (editing === id) setEditing(null);
    else setAsked((a) => [...a, id]);
  };

  const forgeIt = async () => {
    setError(null);
    setStage('forge');
    try {
      const full = completeWithDefaults(answers).answers;
      const bp = core.blueprint(full);
      const project = await core.projects.create(name.trim() || suggestName(idea, bp.projectType), bp);
      setResult({ bp, project });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStage('shape');
    }
  };

  const restart = () => {
    setStage('idea');
    setResult(null);
    setError(null);
  };

  const allQuestions = () => {
    handOff(answers);
    navigate({ name: 'questions' });
  };

  if (stage === 'idea') return <IdeaStage onIdea={startFromIdea} onStarter={startFromStarter} />;

  if (stage === 'forge') return <ForgeStage headingRef={headingRef} name={name} result={result} onRestart={restart} />;

  const current = editing ?? nextQuickQuestion(answers, asked);
  const q = current ? question(current) : undefined;
  const done = Math.min(asked.length, MAX_QUICK_QUESTIONS);

  return (
    <div className="page page-narrow create">
      <header className="page-head">
        <div>
          <p className="eyebrow">Création rapide</p>
          <h1 ref={headingRef} tabIndex={-1}>{q ? 'Encore une précision' : 'Presque prêt'}</h1>
          {idea && <p className="lead create-idea">« {idea} »</p>}
        </div>
      </header>

      {limits.notYet && <NotYet type={limits.notYet.value as ProjectTypeId} />}
      <Understood answers={answers} onEdit={setEditing} active={editing} />
      {limits.missing.length > 0 && (
        <p className="alert alert-info" role="note" data-testid="idea-missing">
          Pas encore dans Forge : {limits.missing.join(', ')}. Ton projet se fera sans. <a href={href({ name: 'prochaines-sorties' })}>Prochaines sorties</a>
        </p>
      )}

      {q ? (
        <>
          {!editing && (
            <p className="muted create-count" aria-live="polite">
              Question {done + 1} sur {MAX_QUICK_QUESTIONS} au plus
            </p>
          )}
          {/* Le choix conseillé à un débutant est déjà sélectionné : un geste suffit pour l'accepter. */}
          <QuestionStep
            key={q.id}
            question={q}
            initial={answers[q.id] ?? beginnerDefault(q.id)}
            onSubmit={(v) => answer(q.id, v)}
            onBack={editing ? () => setEditing(null) : undefined}
          />
        </>
      ) : (
        <ReadyCard answers={answers} name={name} onName={(v) => (setName(v), setNameTouched(true))} onEdit={setEditing} onForge={forgeIt} />
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <div className="row create-foot">
        <button className="btn btn-ghost" onClick={restart}>← Autre idée</button>
        <button className="link" onClick={allQuestions}>Toutes les questions</button>
      </div>
    </div>
  );
}

// ————————————————————————————————————————————————————————————————
// 1. L'idée
// ————————————————————————————————————————————————————————————————

function IdeaStage({ onIdea, onStarter }: { onIdea: (text: string) => void; onStarter: (s: Starter) => void }) {
  const [text, setText] = useState('');
  const ready = useReadyGame();
  const core = forge.core();
  // Relu à chaque changement : un projet supprimé d'ici quitte la liste aussitôt.
  const tick = useForgeTick();
  const { data: projects } = useAsync(() => core.projects.list(), [tick]);
  const recent = useMemo(() => [...(projects ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4), [projects]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onIdea(text.trim());
  };

  return (
    <div className="page create create-home">
      <section className="create-hero" aria-labelledby="titre-creer">
        <h1 id="titre-creer">
          Que veux-tu <span className="grad">forger</span> aujourd’hui&#8239;?
        </h1>
        <p className="lead">Décris ton idée avec tes mots. Forge choisit les outils, prépare le plan et crée ton projet en moins d’une minute.</p>
        <form className="idea-form" onSubmit={submit} role="search" aria-label="Décrire une idée">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Ton idée"
            placeholder="Ex. : un site pour présenter mes photos de voyage"
            maxLength={500}
            enterKeyHint="go"
          />
          <button className="btn btn-primary btn-forge" type="submit" disabled={!text.trim()}>
            Forger <Icon name="arrow" size={18} />
          </button>
        </form>
        <div className="idea-chips" aria-label="Exemples d’idées">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="chip" onClick={() => onIdea(s)}>{s}</button>
          ))}
        </div>
      </section>

      <section aria-labelledby="titre-modeles">
        <div className="section-head">
          <h2 id="titre-modeles">Partir d’un modèle</h2>
          <a href={href({ name: 'questions' })}>Toutes les questions →</a>
        </div>
        <div className="starters">
          {STARTERS.map((s) => {
            // Un modèle qui est un jeu complet (14p-3) s'ouvre tout de suite, sans question.
            const game = readyGame(s.ready);
            return (
              <button key={s.id} className={`starter tint-${s.tint}`} onClick={() => (game ? void ready.create(game) : onStarter(s))} disabled={ready.busy !== undefined}>
                <span className="starter-kind">{s.kind}</span>
                <strong>{s.name}</strong>
                <span className="starter-desc">{game && ready.busy === game.id ? 'Préparation du jeu…' : s.description}</span>
              </button>
            );
          })}
        </div>
        {ready.problem && <p className="error" role="alert">{ready.problem}</p>}
      </section>

      <ReadyGames />

      <BringGame />

      {recent.length > 0 && (
        <section aria-labelledby="titre-reprendre">
          <h2 id="titre-reprendre">Reprendre</h2>
          <div className="resume">
            {recent.map((p) => <ProjectRow key={p.id} project={p} />)}
          </div>
        </section>
      )}

      <section aria-labelledby="titre-sorties">
        <div className="section-head">
          <h2 id="titre-sorties">Prochaines sorties</h2>
          <a href={href({ name: 'prochaines-sorties' })}>Voir ce qui se prépare →</a>
        </div>
        <p className="muted">{UPCOMING.map((u) => u.name).join(' · ')}. Ici, Forge ne montre que ce qui marche déjà.</p>
      </section>
    </div>
  );
}

// ————————————————————————————————————————————————————————————————
// 2. Ce que Forge a compris, et les réglages
// ————————————————————————————————————————————————————————————————

/** L'idée a été reconnue, mais Forge ne sait pas la mener jusqu'au bout : il le dit, et propose ce qu'il sait faire. */
function NotYet({ type }: { type: ProjectTypeId }) {
  return (
    <div className="alert alert-info not-yet" role="note" data-testid="idea-not-yet">
      {type === 'engine' ? (
        <p>
          Forge a déjà son moteur graphique : <strong>BoréalFX</strong>. Tu peux <a href={href({ name: 'moteur' })}>l’ouvrir</a>, ou créer un jeu qui s’en sert.
        </p>
      ) : (
        <p>
          Forge ne sait pas encore créer <strong>{NOT_YET[type]}</strong> jusqu’au bout. <a href={href({ name: 'prochaines-sorties' })}>Voir les prochaines sorties</a>
        </p>
      )}
      <p>Voici ce qu’il sait faire aujourd’hui&#8239;:</p>
    </div>
  );
}

function Understood({ answers, onEdit, active }: { answers: Answers; onEdit: (id: string) => void; active: string | null }) {
  const shown = shownQuestions(answers);
  if (!shown.length) return null;
  return (
    <section className="understood" aria-label="Forge a compris">
      <p className="understood-title">Forge a compris&#8239;:</p>
      <ul>
        {shown.map((q) => (
          <li key={q.id}>
            <button className={`chip chip-edit ${active === q.id ? 'active' : ''}`} onClick={() => onEdit(q.id)} aria-label={`${answerText(q.id, answers[q.id]!)} (modifier : ${q.text})`} title={`Modifier : ${q.text}`}>
              {answerText(q.id, answers[q.id]!)}
              <span aria-hidden className="chip-pen">✎</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReadyCard({ answers, name, onName, onEdit, onForge }: { answers: Answers; name: string; onName: (v: string) => void; onEdit: (id: string) => void; onForge: () => void }) {
  const { answers: full, defaulted } = useMemo(() => completeWithDefaults(answers), [answers]);
  return (
    <div className="card ready">
      <label className="field">
        <span>Nom du projet</span>
        <input value={name} onChange={(e) => onName(e.target.value)} maxLength={80} onKeyDown={(e) => e.key === 'Enter' && onForge()} />
      </label>
      {defaulted.length > 0 && (
        <details className="defaults">
          <summary>Choisi pour toi ({defaulted.length}) · modifiable à tout moment</summary>
          <dl className="summary">
            {defaulted.map((id) => (
              <div key={id}>
                <dt>{question(id)?.text}</dt>
                <dd>
                  {answerText(id, full[id]!)} <button className="link" onClick={() => onEdit(id)}>modifier</button>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <div className="row">
        <button className="btn btn-primary btn-forge" onClick={onForge}>
          Forger <Icon name="arrow" size={18} />
        </button>
      </div>
    </div>
  );
}

// ————————————————————————————————————————————————————————————————
// 3. Forge construit le projet (étapes réelles, décision B-4)
// ————————————————————————————————————————————————————————————————

/** Temps de lecture de chaque étape ; aucun quand les animations sont coupées. */
const STEP_DELAY = 420;

/** « 1 module », « 16 modules ». */
const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function forgeSteps(bp: Blueprint, project: Project) {
  const type = forge.core().catalogs.projectTypes.get(bp.projectType);
  const tools = bp.tools.map((t) => t.item.name);
  return [
    { label: 'Idée comprise', detail: `${type?.icon ?? ''} ${type?.name ?? bp.projectType}`.trim() },
    { label: 'Outils choisis', detail: tools.length > 3 ? `${tools.slice(0, 3).join(', ')} et ${count(tools.length - 3, 'autre', 'autres')}` : tools.join(', ') || 'Aucun outil nécessaire' },
    { label: 'Plan préparé', detail: `${count(bp.modules.length, 'module', 'modules')}, ${count(bp.technologies.length, 'technologie', 'technologies')}` },
    { label: 'Contrôles', detail: bp.warnings.length ? `${count(bp.warnings.length, 'point d’attention, expliqué', 'points d’attention, expliqués')} dans le projet` : 'Aucun point bloquant' },
    { label: 'Projet enregistré', detail: `Version ${project.version}, retour arrière possible` },
  ];
}

function ForgeStage({ headingRef, name, result, onRestart }: { headingRef: RefObject<HTMLHeadingElement | null>; name: string; result: { bp: Blueprint; project: Project } | null; onRestart: () => void }) {
  const steps = result ? forgeSteps(result.bp, result.project) : [];
  const still = typeof document !== 'undefined' && document.documentElement.dataset.motion === 'still';
  const [shown, setShown] = useState(0);
  const openRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!result) return;
    if (still) return setShown(steps.length);
    if (shown >= steps.length) return;
    const t = window.setTimeout(() => setShown((n) => n + 1), STEP_DELAY);
    return () => window.clearTimeout(t);
  }, [result, shown, still, steps.length]);

  const finished = result !== null && shown >= steps.length;
  useEffect(() => {
    if (finished) openRef.current?.focus();
  }, [finished]);

  const type = result && forge.core().catalogs.projectTypes.get(result.bp.projectType);

  return (
    <div className="page page-narrow create">
      <header className="page-head">
        <div>
          <p className="eyebrow">Création rapide</p>
          <h1 ref={headingRef} tabIndex={-1}>{finished ? 'Ton projet est prêt' : 'Forge construit ton projet'}</h1>
        </div>
      </header>
      <ol className="forge-steps" aria-live="polite">
        {steps.slice(0, shown).map((s) => (
          <li key={s.label} className="forge-step">
            <span className="forge-dot" aria-hidden>✓</span>
            <span>
              <strong>{s.label}</strong>
              <small>{s.detail}</small>
            </span>
          </li>
        ))}
        {!finished && (
          <li className="forge-step pending">
            <span className="forge-dot" aria-hidden />
            <span><strong>{steps[shown]?.label ?? 'Préparation'}…</strong></span>
          </li>
        )}
      </ol>

      {result && (
        <article className={`card project-card ${finished ? 'complete' : ''}`} aria-label={`Fiche du projet ${result.project.name}`}>
          <div className="project-card-head">
            <span className="project-icon" aria-hidden>{type?.icon}</span>
            <div>
              <h2>{result.project.name || name}</h2>
              <small className="muted">{type?.name} · v{result.project.version}</small>
            </div>
          </div>
          {typeof result.bp.answers.pitch === 'string' && <p className="muted">{result.bp.answers.pitch}</p>}
          {shown > 1 && (
            <ul className="tool-chips" aria-label="Outils choisis">
              {result.bp.tools.slice(0, 8).map((t) => (
                <li key={t.item.id} className="chip">{t.item.name}</li>
              ))}
            </ul>
          )}
        </article>
      )}

      {finished && result && (
        <div className="row">
          <a ref={openRef} className="btn btn-primary btn-forge" href={href({ name: 'projet', id: result.project.id })}>
            Ouvrir mon projet <Icon name="arrow" size={18} />
          </a>
          <button className="btn" onClick={onRestart}>Créer autre chose</button>
        </div>
      )}
    </div>
  );
}
