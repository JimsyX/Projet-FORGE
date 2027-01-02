import { containsSecret, redact, VersionedStore, type StorageAdapter } from '@eco/core';
import { EFFECTS, type Ability, type Scope, type Step, type Undo, type Understood } from './ability.ts';
import { phrases } from './phrase.ts';

/** Ce qui est montré avant d'agir. Une copie : la modifier ne change rien à ce qui sera fait. */
export interface Plan {
  id: string;
  steps: readonly { ability: string; says: string }[];
}

export type Reading = { plan: Plan } | { unclear: string };

export interface Entry {
  id: string;
  at: string;
  ability: string;
  /** Ce qui était prévu, puis ce qui est arrivé. */
  says: string;
  state: 'started' | 'done' | 'failed' | 'undone';
  note?: string;
}

export interface Report {
  done: { id: string; says: string; canUndo: boolean }[];
  failed?: string;
  open?: string;
}

interface Ready {
  at: number;
  steps: { ability: Ability; understood: Understood<unknown> }[];
}

/** Un plan oublié n'est plus valable : tu ne l'as peut-être plus en tête. */
export const PLAN_MS = 10 * 60_000;
export const JOURNAL_MAX = 200;

const why = (e: unknown) => redact(e instanceof Error ? e.message : String(e));

/**
 * Le chef d'orchestre : il comprend une demande, montre son plan, n'agit qu'après ton accord, note tout et sait
 * revenir en arrière. Tout se fait sur l'appareil, sans modèle d'IA : les mêmes mots donnent le même plan.
 */
export class Conductor {
  private readonly abilities: readonly Ability[];
  private readonly store: VersionedStore<Entry[]>;
  private readonly ready = new Map<string, Ready>();
  private readonly undos = new Map<string, Undo>();
  private readonly listeners = new Set<() => void>();
  private busy = false;
  private readonly now: () => Date;
  private readonly id: () => string;

  constructor(options: { abilities: readonly Ability[]; storage: StorageAdapter; now?: () => Date; id?: () => string }) {
    const ids = new Set<string>();
    for (const a of options.abilities) {
      if (ids.has(a.id)) throw new Error(`Capacité en double : ${a.id}`);
      if (!EFFECTS.includes(a.effect)) throw new Error(`Capacité refusée : ${a.id} (${String(a.effect)})`);
      if (a.effect === 'change' && !a.before) throw new Error(`Capacité refusée : ${a.id} modifie sans prévoir de retour en arrière`);
      ids.add(a.id);
    }
    // Copiées et figées : rien ne peut en ajouter, ni en changer une, après le démarrage.
    this.abilities = Object.freeze(options.abilities.map((a) => Object.freeze({ ...a })));
    this.store = new VersionedStore<Entry[]>(options.storage, 'journal', { version: 1, defaults: () => [] });
    this.now = options.now ?? (() => new Date());
    this.id = options.id ?? (() => crypto.randomUUID());
  }

  /** `null` : ce n'est pas une demande d'action, la conversation répond. Rien n'est fait ici. */
  async read(text: string, scope: Scope): Promise<Reading | null> {
    const parts = phrases(text);
    if (!parts) return null;
    if (containsSecret(text)) return { unclear: 'Ta demande semble contenir une clé ou un mot de passe : l’IA ne la lit pas. Retire-le, puis recommence.' };
    const steps: Ready['steps'] = [];
    let here = scope;
    for (const part of parts) {
      let step: Ready['steps'][number] | undefined;
      for (const a of this.abilities) {
        const understood = await a.understand(part, here);
        if (!understood) continue;
        if ('unclear' in understood) return understood;
        step = { ability: a, understood };
        break;
      }
      // Une étape incomprise : on ne fait pas la moitié de la demande.
      if (!step) return null;
      steps.push(step);
      if (step.understood.project) here = { ...here, previous: step.understood.project };
    }
    const id = this.id();
    // Un seul plan à la fois : un ancien bouton ne lance jamais une ancienne demande.
    this.ready.clear();
    this.ready.set(id, { at: this.now().getTime(), steps });
    return { plan: { id, steps: steps.map(({ ability, understood }) => ({ ability: ability.label, says: understood.says })) } };
  }

  /** Tu as refusé le plan : il ne pourra plus servir. */
  refuse(planId: string): void {
    this.ready.delete(planId);
  }

  /** Ton accord. Il vaut une seule fois, pour ce plan exact. Au premier échec, la suite n'est pas faite. */
  async approve(planId: string): Promise<Report> {
    const plan = this.ready.get(planId);
    this.ready.delete(planId);
    if (!plan || this.now().getTime() - plan.at > PLAN_MS) throw new Error('Ce plan n’est plus valable. Redemande, et un nouveau plan sera préparé.');
    return this.alone(async () => {
      const report: Report = { done: [] };
      const step: Step = {};
      for (const { ability, understood } of plan.steps) {
        const { args, says, project } = understood;
        // Noté avant d'agir : si l'appareil refuse de noter, rien n'est fait.
        const id = await this.note({ ability: ability.id, says: redact(says), state: 'started' });
        try {
          const undo = await ability.before?.(args, { ...step });
          if (ability.effect === 'change' && !undo) throw new Error('Pas de retour en arrière possible : rien n’a été modifié.');
          // Retenu avant d'agir : si l'étape échoue à moitié, on peut encore revenir en arrière.
          if (undo) this.undos.set(id, undo);
          const out = await ability.run(args, { ...step });
          const back = undo ?? out.undo;
          if (back) this.undos.set(id, back);
          step.previousId = out.projectId ?? project?.id ?? step.previousId;
          if (out.open) report.open = out.open;
          const said = redact(out.says);
          report.done.push({ id, says: said, canUndo: !!back });
          await this.change(id, { says: said, state: 'done' });
        } catch (e) {
          report.failed = why(e);
          await this.change(id, { state: 'failed', note: report.failed });
          break;
        }
      }
      return report;
    });
  }

  canUndo(entryId: string): boolean {
    return this.undos.has(entryId);
  }

  async undo(entryId: string): Promise<void> {
    await this.alone(async () => {
      const undo = this.undos.get(entryId);
      if (!undo) throw new Error('Cette action ne peut plus être annulée d’ici.');
      await undo();
      this.undos.delete(entryId);
      await this.change(entryId, { state: 'undone' });
    });
  }

  /** La plus récente d'abord. */
  async journal(): Promise<Entry[]> {
    const all: unknown = await this.store.load();
    return Array.isArray(all) ? [...(all as Entry[])].reverse() : [];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private async alone<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Une action est déjà en cours.');
    this.busy = true;
    try {
      return await action();
    } finally {
      this.busy = false;
    }
  }

  private async note(entry: Omit<Entry, 'id' | 'at'>): Promise<string> {
    const id = this.id();
    await this.save((all) => [...all, { id, at: this.now().toISOString(), ...entry }].slice(-JOURNAL_MAX));
    return id;
  }

  private change(id: string, patch: Partial<Entry>): Promise<void> {
    return this.save((all) => all.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  private async save(fn: (all: Entry[]) => Entry[]): Promise<void> {
    await this.store.update((all) => fn(Array.isArray(all) ? all : []));
    this.listeners.forEach((l) => l());
  }
}
