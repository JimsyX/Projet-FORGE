import { createId, GateRefusedError, randomToken, redact, VersionedStore, type Gate, type GateRequest, type StorageAdapter } from '@eco/core';
import {
  ControlRuleSchema,
  PERMISSION_KINDS,
  type Actor,
  type ActorKind,
  type ApprovalGrant,
  type ApprovalRequest,
  type BrandId,
  type ControlRule,
  type Decision,
  type HumanActor,
  type PermissionKind,
  type Scope,
} from '@eco/contracts';
import { AuditLog } from './audit.ts';

/**
 * Politique par défaut (docs/SECURITY.md §3). Toute action inconnue est refusée.
 * « ask » = une approbation humaine est nécessaire.
 */
export const DEFAULT_POLICY: Record<PermissionKind, Record<ActorKind, Decision>> = {
  'project.edit': { human: 'allow', module: 'allow', system: 'allow', agent: 'ask' },
  'deps.install': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'fs.delete': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'data.migrate': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'system.exec': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  deploy: { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'ai.cloud.sensitive': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'net.download': { human: 'ask', module: 'ask', system: 'ask', agent: 'ask' },
  'lab.approve': { human: 'ask', module: 'deny', system: 'deny', agent: 'deny' },
  'github.push': { human: 'ask', module: 'deny', system: 'deny', agent: 'deny' },
  'module.enable': { human: 'ask', module: 'deny', system: 'deny', agent: 'deny' },
  // 14h : publier un jeu en application Android (APK), avec la clé de l'auteur.
  'app.publish': { human: 'ask', module: 'deny', system: 'deny', agent: 'deny' },
};

/** Ces permissions demandent toujours une approbation : aucune règle ne peut les autoriser d'office. */
export const ALWAYS_ASK: readonly PermissionKind[] = ['deploy', 'ai.cloud.sensitive', 'lab.approve', 'github.push', 'module.enable', 'app.publish'];

/** Ces permissions ne peuvent être demandées que par l'humain lui-même (jamais par un agent ou un module). */
export const HUMAN_ONLY: readonly PermissionKind[] = ['lab.approve', 'github.push', 'module.enable', 'app.publish'];

export const isPermissionKind = (k: string): k is PermissionKind => (PERMISSION_KINDS as readonly string[]).includes(k);

export const actorLabel = (a: Actor): string => {
  switch (a.kind) {
    case 'human':
      return `humain:${a.userId}`;
    case 'agent':
      return `agent:${a.role}:${a.sessionId}`;
    case 'module':
      return `module:${a.moduleId}`;
    case 'system':
      return `système:${a.id}`;
  }
};

export class ControlError extends Error {
  override name = 'ControlError';
}

export interface ControlOptions {
  brand: BrandId;
  storage: StorageAdapter;
  /** Durée de validité d'une demande d'approbation (défaut : 10 min). */
  requestTtlMs?: number;
  /** Durée de validité d'une autorisation accordée (défaut : 2 min). */
  grantTtlMs?: number;
  now?: () => number;
}

interface Waiter {
  resolve: (grant: ApprovalGrant) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface StoredGrant extends ApprovalGrant {
  used: boolean;
}

/**
 * Forge Control : décide (politique + règles), demande l'approbation d'un humain,
 * délivre des autorisations à usage unique et journalise tout.
 * Une instance par marque : les permissions d'une marque ne valent pas pour une autre.
 */
export class Control {
  readonly audit: AuditLog;
  readonly brand: BrandId;
  private readonly now: () => number;
  private readonly requestTtl: number;
  private readonly grantTtl: number;
  private readonly rulesStore: VersionedStore<unknown[]>;
  private ruleList: ControlRule[] = [];
  private readonly requests = new Map<string, ApprovalRequest>();
  private readonly waiters = new Map<string, Waiter>();
  private readonly grants = new Map<string, StoredGrant>();
  private readonly listeners = new Set<() => void>();

  private constructor(options: ControlOptions) {
    this.brand = options.brand;
    this.now = options.now ?? Date.now;
    this.requestTtl = options.requestTtlMs ?? 10 * 60_000;
    this.grantTtl = options.grantTtlMs ?? 2 * 60_000;
    this.audit = new AuditLog(options.storage, this.now);
    this.rulesStore = new VersionedStore<unknown[]>(options.storage, 'control.rules', { version: 1, defaults: () => [] });
  }

  static async create(options: ControlOptions): Promise<Control> {
    const c = new Control(options);
    await c.audit.init();
    // Les règles enregistrées sont relues et validées : une règle illisible ou interdite est ignorée.
    const stored: unknown = await c.rulesStore.load();
    c.ruleList = (Array.isArray(stored) ? stored : []).flatMap((r) => {
      const p = ControlRuleSchema.safeParse(r);
      return p.success && !(p.data.decision === 'allow' && ALWAYS_ASK.includes(p.data.kind)) ? [p.data] : [];
    });
    return c;
  }

  // ── Décision ──────────────────────────────────────────────────────────────

  check(actor: Actor, kind: string, scope: Scope): Decision {
    if (!isPermissionKind(kind)) return 'deny';
    if (scope.brand !== this.brand) return 'deny';
    if (HUMAN_ONLY.includes(kind) && actor.kind !== 'human') return 'deny';
    const rule = this.matchRule(actor, kind, scope);
    const decision = rule?.decision ?? DEFAULT_POLICY[kind][actor.kind];
    return decision === 'allow' && ALWAYS_ASK.includes(kind) ? 'ask' : decision;
  }

  private matchRule(actor: Actor, kind: PermissionKind, scope: Scope): ControlRule | undefined {
    const score = (r: ControlRule) => (r.actorKind ? 1 : 0) + (r.target ? 2 : 0);
    return this.ruleList
      .filter((r) => r.kind === kind && (!r.actorKind || r.actorKind === actor.kind) && (!r.target || r.target === scope.target))
      .sort((a, b) => score(b) - score(a))[0];
  }

  rules(): readonly ControlRule[] {
    return this.ruleList;
  }

  /** Ajoute ou remplace une règle. Seul un humain peut le faire ; c'est journalisé. */
  async setRule(by: Actor, rule: ControlRule): Promise<void> {
    this.requireHuman(by, 'modifier les règles');
    const parsed = ControlRuleSchema.parse(rule);
    if (parsed.decision === 'allow' && ALWAYS_ASK.includes(parsed.kind)) {
      throw new ControlError(`« ${parsed.kind} » demande toujours une approbation : impossible de l'autoriser d'office.`);
    }
    const same = (r: ControlRule) => r.kind === parsed.kind && r.actorKind === parsed.actorKind && r.target === parsed.target;
    this.ruleList = [...this.ruleList.filter((r) => !same(r)), parsed];
    await this.rulesStore.set(this.ruleList);
    this.audit.append({ type: 'rule.changed', actor: actorLabel(by), kind: parsed.kind, target: parsed.target, note: `${parsed.actorKind ?? 'tous'} → ${parsed.decision}` });
    this.notify();
  }

  async removeRule(by: Actor, rule: ControlRule): Promise<void> {
    this.requireHuman(by, 'modifier les règles');
    this.ruleList = this.ruleList.filter((r) => !(r.kind === rule.kind && r.actorKind === rule.actorKind && r.target === rule.target));
    await this.rulesStore.set(this.ruleList);
    this.audit.append({ type: 'rule.changed', actor: actorLabel(by), kind: rule.kind, target: rule.target, note: 'règle retirée' });
    this.notify();
  }

  // ── Approbations ──────────────────────────────────────────────────────────

  /** Crée une demande d'approbation en attente. */
  request(actor: Actor, input: { kind: PermissionKind; scope: Scope; reason: string; details?: Record<string, unknown> }): ApprovalRequest {
    const at = this.now();
    const req: ApprovalRequest = {
      id: createId('apr'),
      actor,
      kind: input.kind,
      scope: input.scope,
      reason: redact(input.reason),
      ...(input.details && { details: input.details }),
      createdAt: new Date(at).toISOString(),
      expiresAt: new Date(at + this.requestTtl).toISOString(),
      status: 'pending',
    };
    this.requests.set(req.id, req);
    this.audit.append({ type: 'requested', actor: actorLabel(actor), kind: req.kind, target: req.scope.target, requestId: req.id, note: req.reason });
    this.notify();
    return req;
  }

  pending(): ApprovalRequest[] {
    this.expireOld();
    return [...this.requests.values()].filter((r) => r.status === 'pending');
  }

  get(id: string): ApprovalRequest | undefined {
    return this.requests.get(id);
  }

  /**
   * Décision humaine. Renvoie l'autorisation (à usage unique) si la demande est approuvée.
   * Un agent, un module ou le système ne peuvent jamais décider.
   */
  decide(id: string, by: Actor, verdict: 'approve' | 'reject', note?: string): ApprovalGrant | null {
    if (by.kind !== 'human') {
      this.audit.append({ type: 'decision.refused', actor: actorLabel(by), requestId: id, note: 'seul un humain peut décider' });
      throw new ControlError('Seul un humain peut approuver ou refuser une demande.');
    }
    this.expireOld();
    const req = this.requests.get(id);
    if (!req) throw new ControlError(`Demande inconnue : ${id}`);
    if (req.status !== 'pending') throw new ControlError(`Demande déjà traitée (${req.status}).`);

    const at = this.now();
    const decided: ApprovalRequest = {
      ...req,
      status: verdict === 'approve' ? 'approved' : 'rejected',
      decidedBy: actorLabel(by),
      decidedAt: new Date(at).toISOString(),
      ...(note && { note: redact(note) }),
    };
    this.requests.set(id, decided);
    this.audit.append({
      type: verdict === 'approve' ? 'approved' : 'rejected',
      actor: actorLabel(by),
      kind: req.kind,
      target: req.scope.target,
      requestId: id,
      ...(note && { note }),
    });

    const waiter = this.waiters.get(id);
    this.waiters.delete(id);
    if (waiter) clearTimeout(waiter.timer);

    if (verdict === 'reject') {
      waiter?.reject(new GateRefusedError(`Refusé : ${req.reason}`, toGateRequest(req), 'rejected'));
      this.notify();
      return null;
    }
    const grant: StoredGrant = {
      token: randomToken(),
      requestId: id,
      kind: req.kind,
      scope: req.scope,
      expiresAt: new Date(at + this.grantTtl).toISOString(),
      used: false,
    };
    this.grants.set(grant.token, grant);
    const { used: _used, ...publicGrant } = grant;
    waiter?.resolve(publicGrant);
    this.notify();
    return publicGrant;
  }

  /**
   * Vérifie et consomme une autorisation : elle doit exister, ne pas avoir servi, ne pas être expirée,
   * et correspondre exactement à l'action et à la portée. C'est ce que le backend appelle avant d'agir.
   */
  consume(token: string, kind: string, scope: Scope): boolean {
    const g = this.grants.get(token);
    const refuse = (why: string) => {
      this.audit.append({ type: 'grant.refused', actor: 'contrôle', kind, target: scope.target, ...(g && { requestId: g.requestId }), note: why });
      return false;
    };
    if (!g) return refuse('autorisation inconnue');
    if (g.used) return refuse('autorisation déjà utilisée');
    if (Date.parse(g.expiresAt) <= this.now()) return refuse('autorisation expirée');
    if (g.kind !== kind) return refuse(`autorisation prévue pour « ${g.kind} »`);
    if (g.scope.brand !== scope.brand || g.scope.target !== scope.target || g.scope.projectId !== scope.projectId) {
      return refuse('portée différente');
    }
    g.used = true;
    this.audit.append({ type: 'grant.used', actor: 'contrôle', kind, target: scope.target, requestId: g.requestId });
    return true;
  }

  /** Attend la décision sur une demande ; rejette si elle est refusée ou expire. */
  waitFor(id: string): Promise<ApprovalGrant> {
    const req = this.requests.get(id);
    if (!req || req.status !== 'pending') return Promise.reject(new ControlError(`Aucune demande en attente : ${id}`));
    return new Promise((resolve, reject) => {
      const ms = Math.max(0, Date.parse(req.expiresAt) - this.now());
      const timer = setTimeout(() => this.expire(id), ms);
      this.waiters.set(id, { resolve, reject, timer });
    });
  }

  // ── Porte pour le cœur ────────────────────────────────────────────────────

  /**
   * Porte d'autorisation liée à un acteur : c'est elle que reçoit le noyau.
   * allow → passe (journalisé) ; deny → refus ; ask → demande d'approbation, attente,
   * puis consommation de l'autorisation à usage unique.
   */
  gate(actor: Actor): Gate {
    return {
      authorize: async (req: GateRequest) => {
        const scope: Scope = { brand: this.brand, target: req.target };
        const decision = this.check(actor, req.kind, scope);
        if (decision === 'deny') {
          this.audit.append({ type: 'denied', actor: actorLabel(actor), kind: req.kind, target: req.target, note: req.reason });
          throw new GateRefusedError(`Action interdite : ${req.reason}`, req, 'denied');
        }
        if (decision === 'allow') {
          this.audit.append({ type: 'allowed', actor: actorLabel(actor), kind: req.kind, target: req.target, note: req.reason });
          return;
        }
        const pending = this.request(actor, { kind: req.kind as PermissionKind, scope, reason: req.reason, ...(req.details && { details: req.details }) });
        const grant = await this.waitFor(pending.id);
        if (!this.consume(grant.token, req.kind, scope)) {
          throw new GateRefusedError(`Autorisation invalide : ${req.reason}`, req, 'denied');
        }
      },
    };
  }

  // ── Abonnement (interface) ────────────────────────────────────────────────

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }

  private requireHuman(by: Actor, what: string): asserts by is HumanActor {
    if (by.kind !== 'human') {
      this.audit.append({ type: 'decision.refused', actor: actorLabel(by), note: `ne peut pas ${what}` });
      throw new ControlError(`Seul un humain peut ${what}.`);
    }
  }

  private expireOld(): void {
    const t = this.now();
    for (const r of this.requests.values()) if (r.status === 'pending' && Date.parse(r.expiresAt) <= t) this.expire(r.id);
  }

  private expire(id: string): void {
    const req = this.requests.get(id);
    if (!req || req.status !== 'pending') return;
    this.requests.set(id, { ...req, status: 'expired' });
    this.audit.append({ type: 'expired', actor: 'contrôle', kind: req.kind, target: req.scope.target, requestId: id });
    const waiter = this.waiters.get(id);
    this.waiters.delete(id);
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.reject(new GateRefusedError(`Demande expirée : ${req.reason}`, toGateRequest(req), 'expired'));
    }
    this.notify();
  }
}

const toGateRequest = (r: ApprovalRequest): GateRequest => ({ kind: r.kind, target: r.scope.target, reason: r.reason, ...(r.details && { details: r.details }) });
