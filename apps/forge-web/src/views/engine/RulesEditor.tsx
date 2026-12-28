import { cleanName, hasPlay, PLAY_GESTURES, PLAY_LIMITS, usesLuck, type EditorObject, type PlayAction, type PlayCondition, type PlayCounter, type PlayError, type PlayRule, type PlaySetup, type PlayTarget, type PlayWhen } from '@eco/engine';
import { useRef, useState } from 'react';
import {
  ACTION_KINDS,
  ANGLES,
  aroundOptions,
  COMPARES,
  CONDITION_KINDS,
  DEFAULT_HERO_SPEED,
  DEFAULT_RHYTHM,
  faceless,
  FEELINGS,
  GAITS,
  GRAVITY_CHOICES,
  gravityChoice,
  HOLDS,
  itAllowed,
  LAUNCH_DIRECTIONS,
  MOVE_DIRECTIONS,
  moveAt,
  moveParts,
  moveVelocity,
  newAction,
  newCondition,
  newCounterName,
  newRule,
  newWhen,
  nextCounterId,
  parseInteger,
  parseThousandths,
  PATH_DIRECTIONS,
  removeAt,
  replaceAt,
  ruleSentence,
  sceneModels,
  seenAs,
  single,
  soundName,
  spawnable,
  steerable,
  targetFromKey,
  targetKey,
  targetOptions,
  thousandths,
  WHEN_KINDS,
  withAngle,
  withAround,
  withConditions,
  withGait,
  withGravity,
  withLife,
  type Faces,
  type SoundChoice,
} from './rules.ts';

const L = PLAY_LIMITS;
const NO_FACES: Faces = new Map();
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Un champ qui n'envoie sa valeur qu'à la fin de la saisie ; une saisie refusée revient à la valeur. */
function Field({
  label,
  value,
  unit,
  parse,
  onCommit,
  testId,
  wide,
  maxLength,
  decimal,
}: {
  label: string;
  value: string;
  unit?: string;
  /** Le texte saisi → la valeur à garder (`null` : refusée). */
  parse: (text: string) => string | null;
  onCommit: (text: string) => void;
  testId: string;
  wide?: boolean;
  maxLength?: number;
  decimal?: boolean;
}) {
  // `null` : rien en cours de saisie, le champ montre la valeur gardée. Après Entrée, il la montre
  // aussitôt (pas l'ancienne un instant) : quitter le champ juste après ne peut rien défaire.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const kept = parse(draft);
    if (kept !== null && kept !== value) onCommit(kept);
    setDraft(null);
  };
  return (
    <label className={wide ? 'editor-field rules-wide' : 'editor-field'}>
      <span>{label}</span>
      <span className="editor-input">
        <input
          value={draft ?? value}
          {...(decimal ? { inputMode: 'decimal' as const } : {})}
          {...(maxLength ? { maxLength } : {})}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          data-testid={testId}
        />
        {unit && <small className="muted">{unit}</small>}
      </span>
    </label>
  );
}

/** Un nombre en millièmes, saisi dans son unité (secondes, m/s), ramené entre `min` et `max`. */
function ThousandthsField({ label, unit, value, min, max, onChange, testId }: { label: string; unit: string; value: number; min: number; max: number; onChange: (n: number) => void; testId: string }) {
  return (
    <Field
      label={label}
      unit={unit}
      decimal
      value={thousandths(value)}
      parse={(text) => {
        const n = parseThousandths(text);
        return n === null ? null : thousandths(clamp(n, min, max));
      }}
      onCommit={(text) => onChange(parseThousandths(text)!)}
      testId={testId}
    />
  );
}

/** Un nombre entier, ramené entre `min` et `max`. */
function IntegerField({ label, unit, value, min, max, onChange, testId }: { label: string; unit?: string; value: number; min: number; max: number; onChange: (n: number) => void; testId: string }) {
  return (
    <Field
      label={label}
      {...(unit ? { unit } : {})}
      decimal
      value={String(value)}
      parse={(text) => {
        const n = parseInteger(text);
        return n === null ? null : String(clamp(n, min, max));
      }}
      onCommit={(text) => onChange(Number(text))}
      testId={testId}
    />
  );
}

function Choose<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: readonly { id: T; label: string }[]; onChange: (id: T) => void; testId: string }) {
  return (
    <label className="editor-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Une liste d'objets à viser : le héros, « celui-ci », un groupe ou un objet (`fits` : ceux qui conviennent). */
function TargetChoice({
  label,
  target,
  objects,
  setup,
  withIt,
  fits,
  onChange,
  testId,
}: {
  label: string;
  target: PlayTarget;
  objects: readonly EditorObject[];
  setup: PlaySetup;
  withIt: boolean;
  fits?: (t: PlayTarget, setup: PlaySetup) => boolean;
  onChange: (t: PlayTarget) => void;
  testId: string;
}) {
  const options = targetOptions(objects, setup, withIt, target, fits);
  return (
    <label className="editor-field">
      <span>{label}</span>
      <select value={targetKey(target)} onChange={(e) => onChange(targetFromKey(e.target.value))} data-testid={testId}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function CounterChoice({ label, counter, setup, onChange, testId }: { label: string; counter: number; setup: PlaySetup; onChange: (id: number) => void; testId: string }) {
  const known = setup.counters.some((c) => c.id === counter);
  return (
    <label className="editor-field">
      <span>{label}</span>
      <select value={String(counter)} onChange={(e) => onChange(Number(e.target.value))} data-testid={testId}>
        {!known && <option value={String(counter)}>un compteur supprimé ⚠</option>}
        {setup.counters.map((c) => (
          <option key={c.id} value={String(c.id)}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const textOk = (text: string) => [...text].length <= L.maxTextChars && cleanName(text.trim() || 'x', L.maxTextChars);

/** Les réglages du déclencheur, selon sa sorte. */
function WhenFields({ when, objects, setup, onChange }: { when: PlayWhen; objects: readonly EditorObject[]; setup: PlaySetup; onChange: (w: PlayWhen) => void }) {
  switch (when.kind) {
    case 'start':
    case 'button':
      return null;
    case 'every': {
      const { to, ...regular } = when;
      return (
        <>
          <ThousandthsField label={to === undefined ? 'Durée' : 'Au moins'} unit="s" value={when.ms} min={L.minTimerMs} max={L.maxTimerMs} onChange={(ms) => onChange({ ...when, ms })} testId="rule-when-ms" />
          {to !== undefined && <ThousandthsField label="Au plus" unit="s" value={to} min={L.minTimerMs} max={L.maxTimerMs} onChange={(n) => onChange({ ...when, to: n })} testId="rule-when-to" />}
          <label className="check" title="À chaque fois, le jeu tire une durée entre les deux.">
            <input type="checkbox" checked={to !== undefined} onChange={(e) => onChange(e.target.checked ? { ...regular, to: Math.min(L.maxTimerMs, when.ms + DEFAULT_RHYTHM) } : regular)} data-testid="rule-when-random" />
            <span>un temps au hasard</span>
          </label>
        </>
      );
    }
    case 'after':
      return <ThousandthsField label="Durée" unit="s" value={when.ms} min={L.minTimerMs} max={L.maxTimerMs} onChange={(ms) => onChange({ ...when, ms })} testId="rule-when-ms" />;
    case 'tap':
      return <TargetChoice label="On touche" target={when.target} objects={objects} setup={setup} withIt={false} onChange={(target) => onChange({ ...when, target })} testId="rule-when-target" />;
    case 'touch':
      return (
        <>
          <TargetChoice label="Celui qui touche" target={when.a} objects={objects} setup={setup} withIt={false} onChange={(a) => onChange({ ...when, a })} testId="rule-when-a" />
          <TargetChoice label="L’objet touché (« celui-ci »)" target={when.b} objects={objects} setup={setup} withIt={false} onChange={(b) => onChange({ ...when, b })} testId="rule-when-b" />
        </>
      );
    case 'land':
      return <TargetChoice label="Il tombe sur (« celui-ci »)" target={when.target} objects={objects} setup={setup} withIt={false} onChange={(target) => onChange({ ...when, target })} testId="rule-when-target" />;
    case 'counter':
      return (
        <>
          <CounterChoice label="Compteur" counter={when.counter} setup={setup} onChange={(counter) => onChange({ ...when, counter })} testId="rule-when-counter" />
          <Choose label="Quand il" value={when.cmp} options={COMPARES} onChange={(cmp) => onChange({ ...when, cmp })} testId="rule-when-cmp" />
          <IntegerField label="Valeur" value={when.value} min={-L.maxCount} max={L.maxCount} onChange={(value) => onChange({ ...when, value })} testId="rule-when-value" />
        </>
      );
  }
}

/** Les réglages d'un « seulement si… » (14p-2). */
function ConditionFields({ condition, setup, onChange }: { condition: PlayCondition; setup: PlaySetup; onChange: (c: PlayCondition) => void }) {
  if (condition.kind === 'chance') return <IntegerField label="Une fois sur" value={condition.of} min={2} max={L.maxOdds} onChange={(of) => onChange({ ...condition, of })} testId="condition-odds" />;
  return (
    <>
      <CounterChoice label="Compteur" counter={condition.counter} setup={setup} onChange={(counter) => onChange({ ...condition, counter })} testId="condition-counter" />
      <Choose label="S’il" value={condition.cmp} options={HOLDS} onChange={(cmp) => onChange({ ...condition, cmp })} testId="condition-cmp" />
      <IntegerField label="Valeur" value={condition.value} min={-L.maxCount} max={L.maxCount} onChange={(value) => onChange({ ...condition, value })} testId="condition-value" />
    </>
  );
}

/** Le choix d'un son du jeu ; un son qui n'y est plus reste montré, avec ⚠. */
function SoundSelect({ label, value, sounds, none, onChange, testId }: { label: string; value: string | undefined; sounds: readonly SoundChoice[]; none?: string; onChange: (key: string | undefined) => void; testId: string }) {
  const known = value === undefined || sounds.some((s) => s.key === value);
  return (
    <label className="editor-field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} data-testid={testId}>
        {none !== undefined ? <option value="">{none}</option> : value === '' && <option value="">choisis un son ⚠</option>}
        {!known && value !== '' && <option value={value}>{soundName(sounds, value)} ⚠</option>}
        {sounds.map((s) => (
          <option key={s.key} value={s.key}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** « Se tourne vers où il va » (14p) : l'avant d'un objet regarde vers Z + quand il n'est pas tourné. */
function TurnCheck({ turn, onChange, testId }: { turn: boolean; onChange: (turn: boolean) => void; testId: string }) {
  return (
    <label className="check" title="L’avant d’un objet est le côté Z + (celui que l’on voit en premier dans l’éditeur).">
      <input type="checkbox" checked={turn} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>se tourne vers où il va</span>
    </label>
  );
}

/** Sans se tourner, l'action ou le héros n'a pas de réglage du tout : il s'écrit comme avant 14p. */
function turned<T extends { turn?: boolean }>(value: T, turn: boolean): T {
  const { turn: _before, ...rest } = value;
  return (turn ? { ...rest, turn: true } : rest) as T;
}

/** Les directions, dites comme on les voit dans ce jeu ; une direction en biais (venue d'un fichier) est gardée. */
const directionChoices = (directions: readonly { id: string; label: string }[], now: string, setup: PlaySetup) => [...seenAs(directions, setup), ...(now === 'other' ? [{ id: 'other', label: 'en biais (gardé tel quel)' }] : [])];

/** Les réglages d'une action, selon sa sorte. */
function ActionFields({ action, when, objects, setup, sounds, faces, onChange }: { action: PlayAction; when: PlayWhen; objects: readonly EditorObject[]; setup: PlaySetup; sounds: readonly SoundChoice[]; faces: Faces; onChange: (a: PlayAction) => void }) {
  const withIt = itAllowed(when);
  const target = (a: Extract<PlayAction, { target: PlayTarget }>, fits?: typeof steerable) => (
    <TargetChoice label="Qui" target={a.target} objects={objects} setup={setup} withIt={withIt} {...(fits ? { fits } : {})} onChange={(t) => onChange({ ...a, target: t })} testId="action-target" />
  );
  const pace = (a: Extract<PlayAction, { kind: 'chase' | 'flee' | 'patrol' }>) => (
    <>
      <ThousandthsField label="Vitesse" unit="m/s" value={a.speed} min={L.minPace} max={L.maxPace} onChange={(speed) => onChange({ ...a, speed })} testId="action-speed" />
      <TurnCheck turn={a.turn === true} onChange={(turn) => onChange(turned(a, turn))} testId="action-turn" />
    </>
  );
  /** Combien de temps cela dure ; 0 : jusqu'à la prochaine fois. */
  const lasting = (a: Extract<PlayAction, { kind: 'say' | 'feel' }>) => (
    <Field
      label="Pendant (0 : reste)"
      unit="s"
      decimal
      value={thousandths(a.ms)}
      parse={(text) => {
        const n = parseThousandths(text);
        return n === null ? null : thousandths(n <= 0 ? 0 : clamp(n, L.minTimerMs, L.maxTimerMs));
      }}
      onCommit={(text) => onChange({ ...a, ms: parseThousandths(text)! })}
      testId="action-ms"
    />
  );
  const noFace = (who: PlayTarget, effect: string) =>
    faceless(who, when, objects, setup, faces) && (
      <small className="status-warn" role="status" data-testid="action-no-face">
        ⚠ Ce personnage n’a pas d’expressions dans son fichier : {effect}
      </small>
    );
  switch (action.kind) {
    case 'hide':
    case 'show':
    case 'return':
      return target(action);
    case 'resume':
      return (
        <>
          {target(action)}
          <TargetChoice label="À la place de" target={action.at} objects={objects} setup={setup} withIt={withIt} fits={single} onChange={(at) => onChange({ ...action, at })} testId="action-at" />
          <small className="muted">« Remettre à sa place » le ramènera là, jusqu’à la fin de la partie : un drapeau, une porte…</small>
        </>
      );
    case 'move': {
      const { direction, speed } = moveParts(action.velocity);
      const directions = directionChoices(MOVE_DIRECTIONS, direction, setup);
      return (
        <>
          {target(action)}
          <Choose label="Direction" value={direction} options={directions} onChange={(d) => onChange({ ...action, velocity: moveVelocity(d, d === 'stop' ? 0 : speed || 1000) })} testId="action-direction" />
          {direction !== 'stop' && direction !== 'other' && (
            <ThousandthsField label="Vitesse" unit="m/s" value={speed} min={1} max={L.maxVelocity} onChange={(n) => onChange({ ...action, velocity: moveVelocity(direction, n) })} testId="action-speed" />
          )}
        </>
      );
    }
    case 'chase':
    case 'flee':
      return (
        <>
          {target(action, steerable)}
          <TargetChoice label={action.kind === 'chase' ? 'Il poursuit' : 'Il fuit'} target={action.goal} objects={objects} setup={setup} withIt={withIt} fits={single} onChange={(goal) => onChange({ ...action, goal })} testId="action-goal" />
          <Field
            label="À moins de (0 : toujours)"
            unit="m"
            decimal
            value={thousandths(action.range ?? 0)}
            parse={(text) => {
              const n = parseThousandths(text);
              return n === null ? null : thousandths(n <= 0 ? 0 : clamp(n, L.minRangeMm, L.maxRangeMm));
            }}
            onCommit={(text) => {
              const { range: _before, ...rest } = action;
              const range = parseThousandths(text)!;
              onChange(range === 0 ? rest : { ...rest, range });
            }}
            testId="action-range"
          />
          {pace(action)}
        </>
      );
    case 'patrol': {
      // Le chemin se choisit comme un déplacement : une direction, et jusqu'où.
      const { direction, speed: far } = moveParts(action.by);
      const directions = directionChoices(PATH_DIRECTIONS, direction, setup);
      return (
        <>
          {target(action, steerable)}
          <Choose label="Direction" value={direction} options={directions} onChange={(d) => onChange({ ...action, by: moveVelocity(d, far) })} testId="action-direction" />
          {direction !== 'other' && <ThousandthsField label="Jusqu’à" unit="m" value={far} min={L.minRangeMm} max={L.maxPathMm} onChange={(n) => onChange({ ...action, by: moveVelocity(direction, n) })} testId="action-path" />}
          {pace(action)}
        </>
      );
    }
    case 'spawn': {
      const { direction, speed } = moveParts(action.velocity ?? [0, 0, 0]);
      const directions = directionChoices(LAUNCH_DIRECTIONS, direction, setup);
      const launch = (d: string, n: number) => {
        const { velocity: _before, ...rest } = action;
        onChange(d === 'stop' ? rest : { ...rest, velocity: moveVelocity(d, n) });
      };
      return (
        <>
          <TargetChoice label="Quoi (le modèle)" target={action.what} objects={objects} setup={setup} withIt={false} fits={spawnable(objects)} onChange={(what) => onChange({ ...action, what })} testId="action-what" />
          <Choose
            label="Comment"
            value={action.spread ? 'spread' : 'place'}
            options={[{ id: 'spread', label: 'quelque part sur, au hasard' }, { id: 'place', label: 'exactement à la place de' }] as const}
            onChange={(how) => {
              const { spread: _before, ...rest } = action;
              onChange(how === 'spread' ? { ...rest, spread: true } : rest);
            }}
            testId="action-spread"
          />
          <TargetChoice label="Où" target={action.at} objects={objects} setup={setup} withIt={withIt} onChange={(at) => onChange({ ...action, at })} testId="action-at" />
          <Choose label="Ensuite, il part" value={direction} options={directions} onChange={(d) => d !== 'other' && launch(d, speed || 1000)} testId="action-direction" />
          {direction !== 'stop' && direction !== 'other' && <ThousandthsField label="Vitesse" unit="m/s" value={speed} min={1} max={L.maxVelocity} onChange={(n) => launch(direction, n)} testId="action-speed" />}
          <IntegerField label="À la fois, au plus" value={action.most} min={1} max={L.maxAlive} onChange={(most) => onChange({ ...action, most })} testId="action-most" />
        </>
      );
    }
    case 'spin':
      return (
        <>
          {target(action)}
          <IntegerField label="Vitesse (0 : arrêter)" unit="°/s" value={action.speed} min={-L.maxSpin} max={L.maxSpin} onChange={(speed) => onChange({ ...action, speed })} testId="action-spin" />
        </>
      );
    case 'color':
      return (
        <>
          {target(action)}
          <label className="editor-field">
            <span>Couleur</span>
            <input type="color" value={action.color} onChange={(e) => onChange({ ...action, color: e.target.value.toLowerCase() })} data-testid="action-color" />
          </label>
        </>
      );
    case 'count':
      return (
        <>
          <Choose label="Comment" value={action.op} options={[{ id: 'add', label: 'ajouter' }, { id: 'set', label: 'mettre à' }] as const} onChange={(op) => onChange({ ...action, op })} testId="action-op" />
          <IntegerField label="Valeur" value={action.value} min={-L.maxCount} max={L.maxCount} onChange={(value) => onChange({ ...action, value })} testId="action-value" />
          <CounterChoice label={action.op === 'add' ? 'À' : 'Le compteur'} counter={action.counter} setup={setup} onChange={(counter) => onChange({ ...action, counter })} testId="action-counter" />
        </>
      );
    case 'say':
      return (
        <>
          <Field label="Texte" value={action.text} wide maxLength={L.maxTextChars} parse={(t) => (textOk(t) ? t.trim() : null)} onCommit={(text) => onChange({ ...action, text })} testId="action-text" />
          {lasting(action)}
          <label className="editor-field">
            <span>Qui le dit</span>
            <select
              value={action.who ? targetKey(action.who) : ''}
              onChange={(e) => {
                // Sans personne pour le dire, il n'y a plus de voix non plus.
                const { who: _gone, voice, ...rest } = action;
                onChange(e.target.value === '' ? rest : { ...rest, who: targetFromKey(e.target.value), ...(voice === undefined ? {} : { voice }) });
              }}
              data-testid="action-who"
            >
              <option value="">personne : un texte en haut</option>
              {targetOptions(objects, setup, withIt, action.who).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {action.who && (
            <>
              <SoundSelect
                label="Sa voix"
                value={action.voice}
                sounds={sounds}
                none="sans : sa bouche suit les lettres"
                onChange={(voice) => {
                  const { voice: _gone, ...rest } = action;
                  onChange(voice === undefined ? rest : { ...rest, voice });
                }}
                testId="action-voice"
              />
              <small className="muted">Le texte vient dans une bulle au-dessus de sa tête. Avec un enregistrement (ajouté dans « Sons du jeu »), sa bouche suit la voix.</small>
              {noFace(action.who, 'on lira la bulle, mais sa bouche ne bougera pas.')}
            </>
          )}
        </>
      );
    case 'feel':
      return (
        <>
          {target(action)}
          <Choose label="Émotion" value={action.mood} options={FEELINGS} onChange={(mood) => onChange({ ...action, mood })} testId="action-mood" />
          {lasting(action)}
          {noFace(action.target, 'on ne verra rien.')}
        </>
      );
    case 'end':
      return (
        <>
          <Choose label="Résultat" value={action.win ? 'win' : 'lose'} options={[{ id: 'win', label: 'gagné' }, { id: 'lose', label: 'perdu' }] as const} onChange={(r) => onChange({ ...action, win: r === 'win' })} testId="action-win" />
          <Field label="Texte" value={action.text} wide maxLength={L.maxTextChars} parse={(t) => (textOk(t) ? t.trim() : null)} onCommit={(text) => onChange({ ...action, text })} testId="action-text" />
        </>
      );
    case 'restart':
      return null;
    case 'jump':
      return (
        <>
          {target(action)}
          <ThousandthsField label="Hauteur" unit="m" value={action.height} min={L.minJumpMm} max={L.maxJumpMm} onChange={(height) => onChange({ ...action, height })} testId="action-height" />
        </>
      );
    case 'gesture':
      return (
        <>
          {target(action)}
          <Choose label="Geste" value={action.gesture} options={PLAY_GESTURES} onChange={(gesture) => onChange({ ...action, gesture })} testId="action-gesture" />
          <small className="muted">
            {action.gesture === 'strike'
              ? 'Il donne un coup, c’est tout : l’effet du coup (cacher, compter…) se dit avec une autre action.'
              : action.gesture === 'fall'
                ? 'Il tombe, puis se relève ; si la partie finit, il reste par terre.'
                : 'Si la partie finit en même temps, l’écran de fin attend que le geste soit terminé.'}
          </small>
        </>
      );
    case 'sound': {
      // D'où vient le son : partout pareil, ou depuis un objet (on l'entend de son côté).
      const from = action.target ? targetKey(action.target) : '';
      const options = targetOptions(objects, setup, withIt, action.target);
      return (
        <>
          <SoundSelect label="Son" value={action.sound} sounds={sounds} onChange={(key) => onChange({ ...action, sound: key ?? '' })} testId="action-sound" />
          <label className="editor-field">
            <span>D’où</span>
            <select
              value={from}
              onChange={(e) => {
                const { target: _gone, ...rest } = action;
                onChange(e.target.value === '' ? rest : { ...rest, target: targetFromKey(e.target.value) });
              }}
              data-testid="action-sound-from"
            >
              <option value="">partout pareil</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  depuis {o.label}
                </option>
              ))}
            </select>
          </label>
        </>
      );
    }
    case 'music':
      return <SoundSelect label="Musique" value={action.sound} sounds={sounds} none="arrêter la musique" onChange={(key) => onChange(key === undefined ? { kind: 'music' } : { kind: 'music', sound: key })} testId="action-music" />;
  }
}

function RuleCard({
  rule,
  index,
  count,
  objects,
  setup,
  sounds,
  faces,
  problem,
  onChange,
  onMove,
  onRemove,
}: {
  rule: PlayRule;
  index: number;
  count: number;
  objects: readonly EditorObject[];
  setup: PlaySetup;
  sounds: readonly SoundChoice[];
  faces: Faces;
  problem?: PlayError;
  onChange: (r: PlayRule) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const conditions = rule.if ?? [];
  const setCondition = (j: number, c: PlayCondition) => onChange(withConditions(rule, replaceAt(conditions, j, c)));
  const setAction = (j: number, a: PlayAction) => onChange({ ...rule, actions: replaceAt(rule.actions, j, a) });
  return (
    <li className={problem ? 'rule rule-problem' : 'rule'} data-testid="rule" data-rule={index} aria-label={`Règle ${index + 1}`}>
      <p className="rule-sentence" data-testid="rule-sentence">
        <strong>{index + 1}.</strong> {ruleSentence(rule, objects, setup, sounds)}
      </p>
      <div className="rules-row">
        <Choose label="Quand" value={rule.when.kind} options={WHEN_KINDS} onChange={(kind) => onChange({ ...rule, when: newWhen(kind, objects, setup) })} testId="rule-when" />
        <WhenFields when={rule.when} objects={objects} setup={setup} onChange={(when) => onChange({ ...rule, when })} />
      </div>
      {conditions.length > 0 && (
        <ul className="rule-actions">
          {conditions.map((c, j) => (
            <li key={j} className="rules-row" data-testid="rule-condition" data-condition={j}>
              <Choose label={j === 0 ? 'Seulement si' : 'Et si'} value={c.kind} options={CONDITION_KINDS} onChange={(kind) => setCondition(j, newCondition(kind, setup))} testId="condition-kind" />
              <ConditionFields condition={c} setup={setup} onChange={(next) => setCondition(j, next)} />
              <button className="btn btn-small btn-ghost" onClick={() => onChange(withConditions(rule, removeAt(conditions, j)))} aria-label="Retirer ce « seulement si »" title="Retirer ce « seulement si »" data-testid="condition-remove">
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="rule-actions">
        {rule.actions.map((a, j) => (
          <li key={j} className="rules-row" data-testid="rule-action" data-action={j}>
            <Choose label={j === 0 ? 'Alors' : 'Et'} value={a.kind} options={ACTION_KINDS} onChange={(kind) => setAction(j, newAction(kind, objects, setup, rule.when, sounds.map((x) => x.key)))} testId="action-kind" />
            <ActionFields action={a} when={rule.when} objects={objects} setup={setup} sounds={sounds} faces={faces} onChange={(next) => setAction(j, next)} />
            <button className="btn btn-small btn-ghost" onClick={() => onChange({ ...rule, actions: removeAt(rule.actions, j) })} disabled={rule.actions.length === 1} aria-label="Retirer cette action" title="Retirer cette action" data-testid="action-remove">
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="row rule-tools">
        <button className="btn btn-small" onClick={() => onChange({ ...rule, actions: [...rule.actions, newAction('hide', objects, setup, rule.when)] })} disabled={rule.actions.length >= L.maxActions} data-testid="rule-add-action">
          + Action
        </button>
        <button
          className="btn btn-small"
          onClick={() => onChange(withConditions(rule, [...conditions, newCondition(setup.counters.length > 0 ? 'counter' : 'chance', setup)]))}
          disabled={conditions.length >= L.maxConditions}
          title="Ce qu’il faut en plus : un compteur à la bonne valeur, ou un coup de chance"
          data-testid="rule-add-condition"
        >
          + Seulement si…
        </button>
        <button className="btn btn-small btn-ghost" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Monter la règle" title="Les règles s’appliquent dans l’ordre" data-testid="rule-up">
          ↑
        </button>
        <button className="btn btn-small btn-ghost" onClick={() => onMove(1)} disabled={index === count - 1} aria-label="Descendre la règle" title="Les règles s’appliquent dans l’ordre" data-testid="rule-down">
          ↓
        </button>
        <button className="btn btn-small btn-ghost" onClick={onRemove} data-testid="rule-remove">
          Supprimer la règle
        </button>
      </div>
      {problem && (
        <p className="status-warn" role="alert" data-testid="rule-problem">
          ⚠ {problem.message.replace(/^Règle \d+ : /, '')}
        </p>
      )}
    </li>
  );
}

function Counters({ setup, onChange }: { setup: PlaySetup; onChange: (counters: PlayCounter[]) => void }) {
  const set = (i: number, c: PlayCounter) => onChange(replaceAt(setup.counters, i, c));
  const id = nextCounterId(setup.counters);
  return (
    <fieldset className="editor-group rules-counters">
      <legend>Compteurs (score, vies, clés…)</legend>
      {setup.counters.map((c, i) => (
        <div key={c.id} className="rules-row" data-testid="rules-counter" data-counter={c.id}>
          <Field label="Nom" value={c.name} maxLength={L.maxCounterNameChars} parse={(t) => (cleanName(t.trim(), L.maxCounterNameChars) ? t.trim() : null)} onCommit={(name) => set(i, { ...c, name })} testId="rules-counter-name" />
          <IntegerField label="Au départ" value={c.start} min={-L.maxCount} max={L.maxCount} onChange={(start) => set(i, { ...c, start })} testId="rules-counter-start" />
          <label className="check">
            <input type="checkbox" checked={c.shown} onChange={(e) => set(i, { ...c, shown: e.target.checked })} data-testid="rules-counter-shown" />
            <span>affiché pendant la partie</span>
          </label>
          <button className="btn btn-small btn-ghost" onClick={() => onChange(removeAt(setup.counters, i))} aria-label={`Retirer le compteur « ${c.name} »`} data-testid="rules-counter-remove">
            ✕
          </button>
        </div>
      ))}
      <div>
        <button className="btn btn-small" onClick={() => id !== undefined && onChange([...setup.counters, { id, name: newCounterName(setup.counters), start: 0, shown: true }])} disabled={id === undefined} data-testid="rules-add-counter">
          + Compteur
        </button>
      </div>
    </fieldset>
  );
}

/** Les fichiers de son acceptés (14j). */
export const SOUND_ACCEPT = '.wav,.ogg,audio/wav,audio/x-wav,audio/ogg';

/** Les sons du jeu (14j) : ceux gardés sur l'appareil, à écouter, et « + Son » pour en importer. */
function Sounds({ sounds, onImport, onListen }: { sounds: readonly SoundChoice[]; onImport: (files: FileList | null) => void; onListen: (key: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="editor-group rules-sounds" data-testid="rules-sounds" data-sounds={sounds.length}>
      <legend>Sons du jeu (bruitages, voix, musique)</legend>
      {sounds.length === 0 && (
        <p className="muted">
          <small>Importe un son (WAV ou Ogg, 30 s au plus) : les règles pourront le jouer, depuis un objet (on l’entend de son côté) ou partout, et en musique de fond.</small>
        </p>
      )}
      {sounds.map((s) => (
        <div key={s.key} className="rules-row" data-testid="rules-sound" data-sound={s.key}>
          <span className="rules-sound-name">🔊 {s.name}</span>
          <button className="btn btn-small btn-ghost" onClick={() => onListen(s.key)} aria-label={`Écouter « ${s.name} »`} data-testid="rules-sound-listen">
            ▶ Écouter
          </button>
        </div>
      ))}
      <div>
        <button className="btn btn-small" onClick={() => input.current?.click()} data-testid="rules-add-sound">
          + Son
        </button>
        <input
          ref={input}
          type="file"
          accept={SOUND_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            onImport(e.target.files);
            e.target.value = '';
          }}
          data-testid="rules-sound-input"
        />
      </div>
    </fieldset>
  );
}

/**
 * Les règles du jeu (14i) : un héros, des compteurs, et des phrases « Quand … → … » choisies dans
 * des listes. Aucune ligne de code : ce sont des données, que le moteur applique au pas fixe.
 * `problems` : ce qui empêche de jouer (voir `playProblems`), montré sous la règle en cause.
 *
 * 14j : la gravité du jeu (sans physique, Terre, Lune, aucune) et ses sons (`sounds`, importés par
 * `onImportSounds`, écoutés par `onListen`).
 */
export default function RulesEditor({
  objects,
  setup,
  problems,
  onChange,
  sounds = [],
  faces = NO_FACES,
  onImportSounds = () => undefined,
  onListen = () => undefined,
}: {
  objects: readonly EditorObject[];
  setup: PlaySetup;
  problems: readonly PlayError[];
  onChange: (next: PlaySetup) => void;
  sounds?: readonly SoundChoice[];
  /** Les modèles dont on sait s'ils ont un visage (14q-2) : sans lui, une expression ne se voit pas. */
  faces?: Faces;
  onImportSounds?: (files: FileList | null) => void;
  onListen?: (key: string) => void;
}) {
  const hero = setup.hero;
  // Un jeu d'avant 14q-4 peut revenir à sa marche ; un jeu neuf ne la voit pas.
  const walkedBefore = useRef(false);
  if (setup.gait === undefined && hasPlay(setup)) walkedBefore.current = true;
  const heroLost = hero !== undefined && !objects.some((o) => o.id === hero.object);
  const general = problems.filter((p) => p.rule === undefined);
  const models = sceneModels(objects, setup);
  const setHero = (value: string) => {
    if (value === '') {
      const { hero: _gone, ...rest } = setup;
      onChange(rest);
    } else onChange({ ...setup, hero: { speed: DEFAULT_HERO_SPEED, ...hero, object: Number(value) } });
  };
  return (
    <section className="rules" aria-label="Règles du jeu" data-testid="rules" data-rules={setup.rules.length} data-problems={problems.length}>
      <h3>🎮 Règles du jeu</h3>
      <p className="muted">
        <small>
          Sans règle, ▶ Jouer fait visiter la scène. Pour en faire un jeu : choisis un héros (le joueur le dirige avec les flèches, ZQSD ou la croix à l’écran), ajoute des compteurs, puis des règles « Quand … alors … ». Mets dans un même
          groupe les objets qui se ressemblent (toutes les pièces, tous les murs) : une seule règle suffit pour tous.
        </small>
      </p>
      <div className="rules-row">
        <label className="editor-field">
          <span>Héros</span>
          <select value={hero ? String(hero.object) : ''} onChange={(e) => setHero(e.target.value)} data-testid="rules-hero">
            <option value="">Aucun : on tourne autour de la scène</option>
            {heroLost && <option value={String(hero.object)}>un objet supprimé ⚠</option>}
            {objects.map((o) => (
              <option key={o.id} value={String(o.id)}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        {hero && <ThousandthsField label="Vitesse du héros" unit="m/s" value={hero.speed} min={L.minHeroSpeed} max={L.maxHeroSpeed} onChange={(speed) => onChange({ ...setup, hero: { ...hero, speed } })} testId="rules-hero-speed" />}
        {hero && <TurnCheck turn={hero.turn === true} onChange={(turn) => onChange({ ...setup, hero: turned(hero, turn) })} testId="rules-hero-turn" />}
        <Choose label="On regarde le jeu" value={setup.angle ?? 'slant'} options={ANGLES} onChange={(angle) => onChange(withAngle(setup, angle))} testId="rules-angle" />
        <Choose
          label="Caméra"
          value={setup.view ?? ''}
          options={[
            { id: '', label: hero ? 'elle suit le héros' : 'elle tourne au doigt ou à la souris' },
            { id: 'scene', label: 'elle reste fixe et montre toute la scène' },
          ]}
          onChange={(choice) => {
            const { view: _before, ...rest } = setup;
            onChange(choice === 'scene' ? { ...rest, view: 'scene' } : rest);
          }}
          testId="rules-view"
        />
        {hero && setup.view === undefined && <Choose label="Ce qu’on voit autour du héros" value={String(setup.around ?? 0)} options={aroundOptions(setup)} onChange={(choice) => onChange(withAround(setup, choice))} testId="rules-around" />}
        <Choose
          label="Gravité (physique)"
          value={gravityChoice(setup)}
          options={GRAVITY_CHOICES.some((g) => g.id === gravityChoice(setup)) ? GRAVITY_CHOICES : [...GRAVITY_CHOICES, { id: gravityChoice(setup), label: `${thousandths(setup.physics!.gravity)} m/s²` }]}
          onChange={(choice) => onChange(withGravity(setup, choice))}
          testId="rules-gravity"
        />
        <label className="check" title="Dans un jeu fait avant, ils glissent : coche pour les faire bouger.">
          <input type="checkbox" checked={setup.lively === true} onChange={(e) => onChange(withLife(setup, e.target.checked))} data-testid="rules-lively" />
          <span>les personnages bougent (jambes, bras, ailes, roues…)</span>
        </label>
        <Choose
          label="La marche"
          value={setup.gait ?? 'before'}
          options={walkedBefore.current ? GAITS : GAITS.filter((g) => g.id !== 'before')}
          onChange={(choice) => onChange(withGait(setup, choice === 'before' ? undefined : choice))}
          testId="rules-gait"
        />
      </div>
      {setup.angle === 'side' && hero && (
        <p className="muted" data-testid="rules-side-hint">
          <small>
            {setup.physics && setup.physics.gravity > 0
              ? 'Vu de côté, le héros va à droite et à gauche, et reste toujours à la même profondeur : place ce qu’il doit toucher sur son chemin. Pour qu’il saute : « Quand on appuie sur le bouton A → faire sauter le héros » (la flèche du haut marche aussi).'
              : 'Vu de côté sans gravité, le héros vole : à droite, à gauche, en haut et en bas. Allume la gravité pour qu’il marche et qu’il saute.'}
          </small>
        </p>
      )}
      {!setup.gait && objects.some((o) => o.kind === 'ramp' || o.kind === 'stairs') && (
        <p className="muted" data-testid="rules-gait-hint">
          <small>Pour bien monter la pente ou l’escalier de cette scène, choisis une marche « naturelle » ou « immédiate ».</small>
        </p>
      )}
      {setup.physics && (
        <p className="muted">
          <small>Avec la physique, chaque objet a un corps (dans ses propriétés) : fixe (le sol, les murs), mobile (il tombe, rebondit, se fait pousser) ou fantôme (on le traverse, mais il sent qu’on le touche : une pièce à ramasser).</small>
        </p>
      )}
      {setup.rules.some((r) => r.actions.some((a) => a.kind === 'chase' || a.kind === 'flee')) && (
        <p className="muted" data-testid="rules-steering-hint">
          <small>
            {setup.physics
              ? 'Un objet fixe qui poursuit ou qui fuit se met à marcher : il va tout droit, les murs l’arrêtent (il ne sait pas les contourner), il monte une marche et peut tomber d’un bord.'
              : 'Sans physique, un objet qui poursuit ou qui fuit va tout droit et traverse les murs. Allume la gravité pour que les murs l’arrêtent.'}
          </small>
        </p>
      )}
      {models.length > 0 && (
        <p className="muted" data-testid="rules-models-hint">
          <small>
            {models.length === 1 ? `« ${models[0]!.name} » sert de modèle` : `${models.slice(0, 4).map((o) => `« ${o.name} »`).join(', ')}${models.length > 4 ? '…' : ''} servent de modèles`} : pendant la partie, on ne voit que
            {models.length === 1 ? ' ses' : ' leurs'} copies, qui suivent les mêmes règles. Une copie cachée est rangée, et pourra resservir.
          </small>
        </p>
      )}
      {usesLuck(setup) && (
        <div className="rules-row">
          <label className="check" title="Sans cela, chaque partie est différente.">
            <input
              type="checkbox"
              checked={setup.seed !== undefined}
              onChange={(e) => {
                const { seed: _before, ...rest } = setup;
                onChange(e.target.checked ? { ...rest, seed: 1 } : rest);
              }}
              data-testid="rules-seed"
            />
            <span>même tirage à chaque partie</span>
          </label>
          {setup.seed !== undefined && <IntegerField label="Tirage n°" value={setup.seed} min={0} max={L.maxSeed} onChange={(seed) => onChange({ ...setup, seed })} testId="rules-seed-number" />}
        </div>
      )}
      <Counters setup={setup} onChange={(counters) => onChange({ ...setup, counters })} />
      <Sounds sounds={sounds} onImport={onImportSounds} onListen={onListen} />
      {general.map((p, i) => (
        <p key={i} className="status-warn" role="alert" data-testid="rules-problem">
          ⚠ {p.message}
        </p>
      ))}
      {setup.rules.length > 0 && (
        <ol className="rules-list" data-testid="rules-list">
          {setup.rules.map((rule, i) => (
            <RuleCard
              key={i}
              rule={rule}
              index={i}
              count={setup.rules.length}
              objects={objects}
              setup={setup}
              sounds={sounds}
              faces={faces}
              {...(problems.find((p) => p.rule === i) ? { problem: problems.find((p) => p.rule === i)! } : {})}
              onChange={(r) => onChange({ ...setup, rules: replaceAt(setup.rules, i, r) })}
              onMove={(by) => onChange({ ...setup, rules: moveAt(setup.rules, i, by) })}
              onRemove={() => onChange({ ...setup, rules: removeAt(setup.rules, i) })}
            />
          ))}
        </ol>
      )}
      <div>
        <button className="btn btn-small" onClick={() => onChange({ ...setup, rules: [...setup.rules, newRule(objects, setup)] })} disabled={objects.length === 0 || setup.rules.length >= L.maxRules} data-testid="rules-add">
          + Règle
        </button>
        {objects.length === 0 && (
          <small className="muted"> Ajoute d’abord des objets à la scène.</small>
        )}
      </div>
    </section>
  );
}
