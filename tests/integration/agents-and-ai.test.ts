/**
 * Agents et IA sur un vrai projet : Intelligence Hub et agents (6), politique par projet,
 * Evolution (4), Code Studio (7) et Forge Control (2) branchés ensemble.
 * L'IA propose, Forge vérifie, l'humain décide ; une donnée confidentielle ne sort pas sans accord.
 */
import { describe, expect, it } from 'vitest';
import { proposeFix, runAnalyst, suggestFixes, toolbox, type AgentDeps } from '@eco/ai-agents';
import { describeModel, Hub, hubProvider, type ProviderAdapter, type ProviderRequest } from '@eco/ai-hub';
import type { ModelInfo } from '@eco/contracts';
import { ControlError } from '@eco/control';
import { GateRefusedError, namespaced } from '@eco/core';
import { BLUEPRINT_FILE, blueprintChecks, Evolution, MemoryRepository } from '@eco/evolution';
import { SPACES } from '@eco/forge-app/src/project-spaces.ts';
import { device, newGame, type Device } from './device.ts';
import type { Project } from '@eco/forge';

function engine(id: string, location: 'local' | 'cloud', answer = 'Résumé : un petit jeu de plateforme, encore au début.'): ProviderAdapter & { received: ProviderRequest[]; up: boolean } {
  const e = {
    id,
    label: id,
    location,
    received: [] as ProviderRequest[],
    up: true,
    available: async () => e.up,
    listModels: async () => [{ ...describeModel(id, location === 'local' ? 'qwen2.5:7b' : 'grand-modele', location), quality: location === 'cloud' ? 5 : 3 } as ModelInfo],
    async complete(r: ProviderRequest) {
      e.received.push(r);
      return { text: answer };
    },
  };
  return e;
}

async function agentsFor(d: Device, project: Project, providers: ProviderAdapter[]) {
  const evolution = await d.evolutionFor(project);
  const hub = new Hub({ brand: 'forge', providers, policy: d.policy, gate: d.gate, statusTtlMs: 0 });
  const deps: AgentDeps = { projectId: project.id, readBlueprint: async () => (await evolution.current()).tree[BLUEPRINT_FILE]!, hub, evolution };
  return { evolution, hub, deps };
}

describe('agents et IA sur un vrai projet', () => {
  it('l’Architecte propose, Forge vérifie, vous intégrez ; un agent ne peut ni intégrer ni s’approuver', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    const local = engine('ollama', 'local');
    const { evolution, deps } = await agentsFor(d, project, [local]);
    const stable = (await evolution.current()).commit;

    // L'Analyste lit le Blueprint et le fait résumer par l'IA locale, sans rien demander.
    const analysis = await runAnalyst(toolbox('analyst', deps), { summarize: true });
    expect(analysis.summary?.location).toBe('local');
    expect(local.received).toHaveLength(1);
    expect(d.human.asked).toEqual([]);

    // L'Architecte prépare une amélioration à part (le projet n'a pas de suite de tests).
    const fixes = suggestFixes(await deps.readBlueprint());
    expect(fixes.map((f) => f.id)).toContain('tests.manual');
    const { change, report } = await proposeFix(toolbox('architect', deps), 'tests.manual');
    expect(report.ok).toBe(true);
    expect(change.author).toBe('agent:architect');
    expect((await evolution.current()).commit).toBe(stable);
    // Le brouillon du Code Studio n'est pas touché par la proposition.
    expect((await d.workspaceFor(project)).dirty).toBe(false);

    // Un agent qui voudrait intégrer lui-même passe par Control : l'humain refuse, rien ne change.
    const agent = { kind: 'agent' as const, role: 'architect' as const, sessionId: 'session-1' };
    const agentEvolution = new Evolution({
      repo: new MemoryRepository(namespaced(d.storage, SPACES.evolution(project.id))),
      gate: d.control.gate(agent),
      target: project.id,
      checks: blueprintChecks(),
    });
    d.human.answer = () => 'reject';
    await expect(agentEvolution.integrate(change)).rejects.toBeInstanceOf(GateRefusedError);
    expect(d.human.asked.at(-1)).toMatchObject({ kind: 'project.edit', actor: { kind: 'agent', role: 'architect' } });
    expect((await evolution.current()).commit).toBe(stable);
    // … et il ne peut pas approuver sa propre demande : seul l'humain décide.
    d.human.answer = () => 'later';
    const pending = agentEvolution.integrate(change);
    pending.catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    const lastRequest = d.control.pending()[0]!;
    expect(lastRequest.actor).toMatchObject({ kind: 'agent' });
    expect(() => d.control.decide(lastRequest.id, agent, 'approve')).toThrow(ControlError);
    expect(d.control.get(lastRequest.id)?.status).toBe('pending');
    d.control.decide(lastRequest.id, { kind: 'human', userId: 'local' }, 'reject');
    await expect(pending).rejects.toBeInstanceOf(GateRefusedError);

    // L'humain intègre la proposition : permis d'office pour lui.
    d.human.answer = () => 'approve';
    const integrated = await evolution.integrate(change);
    expect(integrated.author).toBe('agent:architect');
    const bp = JSON.parse((await evolution.current()).tree[BLUEPRINT_FILE]!) as { tests?: { suites: unknown[] } };
    expect(bp.tests?.suites.length).toBeGreaterThan(0);
    expect(suggestFixes(await deps.readBlueprint()).map((f) => f.id)).not.toContain('tests.manual');

    const audit = d.control.audit.list();
    expect(audit.filter((e) => e.type === 'decision.refused')).toHaveLength(1);
    expect(audit.some((e) => e.type === 'allowed' && e.kind === 'project.edit' && e.actor.includes('local'))).toBe(true);
    expect(d.control.audit.verify()).toMatchObject({ ok: true });
  });

  it('un projet confidentiel reste local : sans IA locale, l’envoi au distant attend votre accord', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d, 'Dossier médical');
    await d.policy.set({ dataSensitivity: 'confidential' }, project.id);
    // L'IA distante est éteinte au départ : l'allumer demande déjà un premier accord.
    d.human.answer = () => 'approve';
    await d.policy.set({ mode: 'auto' });
    const local = engine('ollama', 'local');
    const cloud = engine('distant', 'cloud', 'Résumé venu du distant.');
    const { deps } = await agentsFor(d, project, [local, cloud]);

    // IA locale disponible : elle répond, le distant (pourtant meilleur) ne reçoit rien.
    expect((await runAnalyst(toolbox('analyst', deps), { summarize: true })).summary?.location).toBe('local');
    expect(cloud.received).toEqual([]);

    // IA locale éteinte : Control demande ; refusé, rien ne part et le rapport l'explique.
    local.up = false;
    d.human.answer = () => 'reject';
    const refused = await runAnalyst(toolbox('analyst', deps), { summarize: true });
    expect(refused.summary).toBeUndefined();
    expect(refused.summaryNote).toBeTruthy();
    expect(refused.findings.length).toBeGreaterThan(0); // le rapport reste utile
    expect(cloud.received).toEqual([]);
    const ask = d.human.asked.at(-1)!;
    expect(ask).toMatchObject({ kind: 'ai.cloud.sensitive', scope: { target: project.id } });
    expect(JSON.stringify(ask)).not.toContain('Dossier médical'); // la demande ne contient pas les données

    // Accepté : envoyé une fois, avec la sensibilité.
    d.human.answer = () => 'approve';
    const accepted = await runAnalyst(toolbox('analyst', deps), { summarize: true });
    expect(accepted.summary?.location).toBe('cloud');
    expect(cloud.received).toHaveLength(1);
    expect(cloud.received[0]).toMatchObject({ sensitivity: 'confidential' });
  });

  it('même un projet ordinaire : son contenu ne part vers le distant qu’avec votre accord, à chaque fois', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    const cloud = engine('distant', 'cloud', 'Résumé venu du distant.');
    const { deps } = await agentsFor(d, project, [cloud]);
    const analyse = () => runAnalyst(toolbox('analyst', deps), { summarize: true });

    // Éteinte au départ : rien ne part, et Control n'a même pas à demander.
    expect((await analyse()).summary).toBeUndefined();
    expect(d.human.asked).toEqual([]);

    d.human.answer = () => 'approve';
    await d.policy.set({ mode: 'auto' });
    for (const n of [1, 2]) {
      expect((await analyse()).summary?.location).toBe('cloud');
      expect(cloud.received).toHaveLength(n);
      expect(d.human.asked).toHaveLength(1 + n);
    }
    expect(d.human.asked.at(-1)).toMatchObject({ kind: 'ai.cloud.sensitive', scope: { target: project.id } });
    d.human.answer = () => 'reject';
    expect((await analyse()).summary).toBeUndefined();
    expect(cloud.received).toHaveLength(2);
  });

  it('un secret n’est envoyé à aucune IA, même locale, même avec votre accord', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    await d.policy.set({ dataSensitivity: 'secret' }, project.id).catch(() => undefined);
    const local = engine('ollama', 'local');
    const cloud = engine('distant', 'cloud');
    const hub = new Hub({ brand: 'forge', providers: [local, cloud], policy: d.policy, gate: d.gate });
    // L'Assistant de Forge (chaîne du cœur) avec le Hub comme dernier niveau.
    const provider = hubProvider(hub, { agent: 'assistant', projectId: () => project.id });
    await expect(provider.complete({ prompt: 'ma clé : sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD', sensitivity: 'internal' })).rejects.toThrow();
    expect(local.received).toEqual([]);
    expect(cloud.received).toEqual([]);
  });

  it('la politique de l’IA ne s’élargit qu’avec votre accord', async () => {
    const d = await device('Ordinateur');
    const project = await newGame(d);
    await d.policy.set({ dataSensitivity: 'confidential' }, project.id);
    // Déclasser un projet confidentiel est un élargissement : Control demande.
    d.human.answer = () => 'reject';
    await expect(d.policy.set({ dataSensitivity: 'internal' }, project.id)).rejects.toBeInstanceOf(GateRefusedError);
    expect(d.policy.get(project.id).dataSensitivity).toBe('confidential');
    d.human.answer = () => 'approve';
    await d.policy.set({ dataSensitivity: 'internal' }, project.id);
    expect(d.policy.get(project.id).dataSensitivity).toBe('internal');
    // Et la synchronisation (phase 10) voit le changement aussitôt.
    expect((await d.sync.preview()).included.map((i) => i.id)).toContain(`project:${project.id}`);
  });
});
