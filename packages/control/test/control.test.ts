import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GateRefusedError, MemoryStorage, staticSource } from '@eco/core';
import { createForge, TOOLS } from '@eco/forge';
import type { Actor, Scope } from '@eco/contracts';
import { Control, ControlError, LOCAL_USER, redact, sha256 } from '../src/index.ts';

const agent: Actor = { kind: 'agent', role: 'developer', sessionId: 's1' };
const scope = (target = 'prj_1'): Scope => ({ brand: 'forge', target });
const make = (opts: Partial<Parameters<typeof Control.create>[0]> = {}) =>
  Control.create({ brand: 'forge', storage: new MemoryStorage(), ...opts });

/** Laisse les promesses en cours avancer. */
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('empreintes SHA-256', () => {
  it('donne les valeurs de référence', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
  it('est identique à celle de Node, y compris en Unicode et sur plusieurs blocs', () => {
    for (const s of ['é', 'Forge 🔥 Hope', 'x'.repeat(55), 'x'.repeat(56), 'y'.repeat(1000)]) {
      expect(sha256(s)).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });
});

describe('masquage des secrets', () => {
  it('masque les clés connues et les affectations sensibles', () => {
    const out = redact('clé AIzaSyA1234567890abcdefghijklmnopqrstuv et password=hunter22 et Bearer abcdefghijklmnop');
    expect(out).not.toContain('AIzaSy');
    expect(out).not.toContain('hunter22');
    expect(out).not.toContain('abcdefghijklmnop');
    expect(out).toContain('password=[masqué]');
  });
  it('laisse le texte ordinaire intact', () => {
    expect(redact('Installer Forge Références v1.1.0')).toBe('Installer Forge Références v1.1.0');
  });
});

describe('politique', () => {
  it('refuse toute action inconnue et toute autre marque', async () => {
    const c = await make();
    expect(c.check(LOCAL_USER, 'root.everything', scope())).toBe('deny');
    expect(c.check(LOCAL_USER, 'project.edit', { brand: 'hope', target: 'x' })).toBe('deny');
  });
  it('applique les valeurs par défaut de SECURITY.md', async () => {
    const c = await make();
    expect(c.check(LOCAL_USER, 'project.edit', scope())).toBe('allow');
    expect(c.check(agent, 'project.edit', scope())).toBe('ask');
    for (const k of ['deps.install', 'fs.delete', 'data.migrate', 'system.exec', 'deploy', 'ai.cloud.sensitive', 'net.download', 'lab.approve', 'github.push', 'module.enable', 'app.publish']) {
      expect(c.check(LOCAL_USER, k, scope())).toBe('ask');
    }
  });
  it('une règle humaine peut assouplir, sauf pour le déploiement et l’IA distante', async () => {
    const c = await make();
    await c.setRule(LOCAL_USER, { kind: 'fs.delete', decision: 'allow', target: 'prj_tmp' });
    expect(c.check(LOCAL_USER, 'fs.delete', scope('prj_tmp'))).toBe('allow');
    expect(c.check(LOCAL_USER, 'fs.delete', scope('prj_autre'))).toBe('ask');
    await expect(c.setRule(LOCAL_USER, { kind: 'deploy', decision: 'allow' })).rejects.toThrow(ControlError);
    await expect(c.setRule(agent, { kind: 'fs.delete', decision: 'allow' })).rejects.toThrow(ControlError);
  });
  it('approuver une amélioration de Forge : toujours demandé, et seulement par l’humain', async () => {
    const c = await make();
    await expect(c.setRule(LOCAL_USER, { kind: 'lab.approve', decision: 'allow' })).rejects.toThrow(ControlError);
    await c.setRule(LOCAL_USER, { kind: 'lab.approve', decision: 'ask', actorKind: 'agent' });
    expect(c.check(agent, 'lab.approve', scope())).toBe('deny');
    expect(c.check(LOCAL_USER, 'lab.approve', scope())).toBe('ask');
  });
  it('envoyer une amélioration sur GitHub : toujours demandé, et seulement par l’humain', async () => {
    const c = await make();
    await expect(c.setRule(LOCAL_USER, { kind: 'github.push', decision: 'allow' })).rejects.toThrow(ControlError);
    expect(c.check(agent, 'github.push', scope())).toBe('deny');
    expect(c.check(LOCAL_USER, 'github.push', scope())).toBe('ask');
  });
  it('activer un module créé avec Forge : toujours demandé, et seulement par l’humain', async () => {
    const c = await make();
    await expect(c.setRule(LOCAL_USER, { kind: 'module.enable', decision: 'allow' })).rejects.toThrow(ControlError);
    expect(c.check(agent, 'module.enable', scope())).toBe('deny');
    expect(c.check(LOCAL_USER, 'module.enable', scope())).toBe('ask');
  });
  it('publier un jeu en APK : toujours demandé, et seulement par l’humain (14h)', async () => {
    const c = await make();
    await expect(c.setRule(LOCAL_USER, { kind: 'app.publish', decision: 'allow' })).rejects.toThrow(ControlError);
    for (const who of [agent, { kind: 'module', moduleId: 'mod_x' } as const]) expect(c.check(who, 'app.publish', scope())).toBe('deny');
    expect(c.check(LOCAL_USER, 'app.publish', scope())).toBe('ask');
  });
  it('les règles sont conservées, mais une règle interdite écrite directement dans le stockage est ignorée', async () => {
    const storage = new MemoryStorage();
    const c1 = await make({ storage });
    await c1.setRule(LOCAL_USER, { kind: 'deps.install', decision: 'allow' });
    await storage.set('control.rules', JSON.stringify({ v: 1, d: [...c1.rules(), { kind: 'deploy', decision: 'allow' }] }));
    const c2 = await make({ storage });
    expect(c2.check(LOCAL_USER, 'deps.install', scope())).toBe('allow');
    expect(c2.check(LOCAL_USER, 'deploy', scope())).toBe('ask');
  });
});

describe('approbations', () => {
  it('ask → attente → approbation humaine → l’action passe une seule fois', async () => {
    const c = await make();
    const gate = c.gate(LOCAL_USER);
    let done = false;
    const p = gate.authorize({ kind: 'fs.delete', target: 'prj_1', reason: 'Supprimer le projet' }).then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    const [req] = c.pending();
    expect(req?.reason).toBe('Supprimer le projet');
    c.decide(req!.id, LOCAL_USER, 'approve');
    await p;
    expect(done).toBe(true);
    expect(c.pending()).toEqual([]);
  });

  it('un refus rejette l’action', async () => {
    const c = await make();
    const p = c.gate(LOCAL_USER).authorize({ kind: 'deploy', target: 'site', reason: 'Publier' });
    await tick();
    c.decide(c.pending()[0]!.id, LOCAL_USER, 'reject', 'pas maintenant');
    await expect(p).rejects.toBeInstanceOf(GateRefusedError);
  });

  it('un agent ne peut jamais décider, même de sa propre demande', async () => {
    const c = await make();
    const p = c.gate(agent).authorize({ kind: 'project.edit', target: 'prj_1', reason: 'Refactoriser' });
    await tick();
    const id = c.pending()[0]!.id;
    expect(() => c.decide(id, agent, 'approve')).toThrow(ControlError);
    expect(c.get(id)?.status).toBe('pending');
    c.decide(id, LOCAL_USER, 'reject');
    await expect(p).rejects.toThrow();
    expect(c.audit.list().some((e) => e.type === 'decision.refused')).toBe(true);
  });

  it('une demande sans réponse expire et l’action est refusée', async () => {
    const c = await make({ requestTtlMs: 20 });
    const p = c.gate(LOCAL_USER).authorize({ kind: 'data.migrate', target: 'prj_1', reason: 'Migrer' });
    await expect(p).rejects.toMatchObject({ reason: 'expired' });
    expect(c.pending()).toEqual([]);
  });
});

describe('autorisations à usage unique', () => {
  async function granted(now = { t: Date.now() }) {
    const c = await make({ now: () => now.t, grantTtlMs: 1000 });
    const req = c.request(LOCAL_USER, { kind: 'fs.delete', scope: scope(), reason: 'Supprimer' });
    const grant = c.decide(req.id, LOCAL_USER, 'approve')!;
    return { c, grant, now };
  }

  it('un jeton inconnu est refusé', async () => {
    const { c } = await granted();
    expect(c.consume('0'.repeat(64), 'fs.delete', scope())).toBe(false);
  });
  it('un jeton ne sert qu’une fois', async () => {
    const { c, grant } = await granted();
    expect(c.consume(grant.token, 'fs.delete', scope())).toBe(true);
    expect(c.consume(grant.token, 'fs.delete', scope())).toBe(false);
  });
  it('un jeton ne vaut que pour son action et sa portée', async () => {
    const { c, grant } = await granted();
    expect(c.consume(grant.token, 'deploy', scope())).toBe(false);
    expect(c.consume(grant.token, 'fs.delete', scope('prj_autre'))).toBe(false);
    expect(c.consume(grant.token, 'fs.delete', { brand: 'hope', target: 'prj_1' })).toBe(false);
    expect(c.consume(grant.token, 'fs.delete', scope())).toBe(true);
  });
  it('un jeton expiré est refusé', async () => {
    const { c, grant, now } = await granted();
    now.t += 1001;
    expect(c.consume(grant.token, 'fs.delete', scope())).toBe(false);
  });
});

describe('journal d’audit', () => {
  it('journalise chaque étape, chaîne les entrées et masque les secrets', async () => {
    const c = await make();
    const p = c.gate(LOCAL_USER).authorize({ kind: 'deps.install', target: 'mod', reason: 'Installer avec token=abcd1234secret' });
    await tick();
    c.decide(c.pending()[0]!.id, LOCAL_USER, 'approve');
    await p;
    expect(c.audit.list().map((e) => e.type)).toEqual(['requested', 'approved', 'grant.used']);
    expect(JSON.stringify(c.audit.list())).not.toContain('abcd1234secret');
    expect(c.audit.verify()).toEqual({ ok: true, count: 3 });
  });

  it('détecte une entrée modifiée ou supprimée dans le stockage', async () => {
    const storage = new MemoryStorage();
    const c = await make({ storage });
    await c.gate(LOCAL_USER).authorize({ kind: 'project.edit', target: 'a', reason: 'un' });
    await c.gate(LOCAL_USER).authorize({ kind: 'project.edit', target: 'b', reason: 'deux' });
    await c.gate(LOCAL_USER).authorize({ kind: 'project.edit', target: 'c', reason: 'trois' });
    await c.audit.flush();
    const saved = JSON.parse((await storage.get('control.audit'))!) as { v: number; d: Record<string, unknown>[] };
    const write = (d: unknown) => storage.set('control.audit', JSON.stringify({ v: 1, d }));

    await write(saved.d.map((e, i) => (i === 1 ? { ...e, target: 'falsifié' } : e)));
    expect((await make({ storage })).audit.verify()).toMatchObject({ ok: false, brokenAt: 1, problem: 'entrée modifiée' });

    await write([saved.d[0], saved.d[2]]);
    expect((await make({ storage })).audit.verify()).toMatchObject({ ok: false, brokenAt: 1 });

    await write(saved.d);
    expect((await make({ storage })).audit.verify()).toEqual({ ok: true, count: 3 });

    await write('pas une liste');
    expect((await make({ storage })).audit.verify()).toMatchObject({ ok: false, problem: 'journal illisible' });

    await write(saved.d);
    expect((await make({ storage })).audit.verify()).toEqual({ ok: true, count: 3 });
  });
});

describe('Forge sous Control', () => {
  async function forgeWithControl() {
    const storage = new MemoryStorage();
    const control = await make({ storage });
    // Une version d'essai, en plus de celle livrée avec Forge : l'accord porte sur l'ensemble.
    const trial = staticSource('essai', [{ targetId: 'tool.publisher', version: '0.4.0', channel: 'stable', payload: TOOLS.find((t) => t.id === 'tool.publisher') }]);
    const forge = createForge({ storage, gate: control.gate(LOCAL_USER), updateSources: [trial] });
    await forge.start();
    return { forge, control };
  }
  const answer = async (control: Control, verdict: 'approve' | 'reject') => {
    for (let i = 0; i < 20 && !control.pending().length; i++) await tick();
    const [req] = control.pending();
    expect(req, 'une demande d’approbation était attendue').toBeDefined();
    control.decide(req!.id, LOCAL_USER, verdict);
    return req!;
  };

  it('les mises à jour demandent une seule approbation ; refusées, rien n’est installé', async () => {
    const { forge, control } = await forgeWithControl();
    const before = forge.update().list().map((t) => `${t.id}@${t.version}`).sort();

    const refused = forge.update().applySafe();
    const req = await answer(control, 'reject');
    expect(req.kind).toBe('deps.install');
    expect((req.details?.items as unknown[]).length).toBe(2);
    await expect(refused).rejects.toBeInstanceOf(GateRefusedError);
    expect(forge.update().list().map((t) => `${t.id}@${t.version}`).sort()).toEqual(before);

    const accepted = forge.update().applySafe();
    await answer(control, 'approve');
    expect((await accepted).applied).toHaveLength(2);
    expect(control.pending()).toEqual([]);
  });

  it('suppression et retour arrière d’un projet passent par une approbation', async () => {
    const { forge, control } = await forgeWithControl();
    const core = forge.core();
    const p = await core.projects.create('Luciole', core.blueprint({ type: 'game', game_dimension: '2d' }));
    await core.projects.update(p.id, { name: 'Luciole 2' }, { note: 'renommage' });

    const rb = core.projects.rollback(p.id);
    expect((await answer(control, 'reject')).kind).toBe('data.migrate');
    await expect(rb).rejects.toThrow();
    expect((await core.projects.get(p.id))?.name).toBe('Luciole 2');

    const del = core.projects.remove(p.id);
    expect((await answer(control, 'reject')).kind).toBe('fs.delete');
    await expect(del).rejects.toThrow();
    expect(await core.projects.get(p.id)).toBeDefined();

    const del2 = core.projects.remove(p.id);
    await answer(control, 'approve');
    await del2;
    expect(await core.projects.get(p.id)).toBeUndefined();
    expect(control.audit.verify().ok).toBe(true);
  });
});
