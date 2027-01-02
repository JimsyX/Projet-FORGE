import { ability, after, Conductor, findProject, plain, type Ability, type Phrase, type Target } from '@eco/ai-conductor';
import { namespaced } from '@eco/core';
import { completeWithDefaults, understandIdea, type ForgeCoreAPI, type ProjectTypeId } from '@eco/forge';
import { forge } from './forge.ts';
import { ALL } from './nav.ts';
import { appStorage } from './platform.ts';
import { SPACES } from './project-spaces.ts';
import { href, type Route } from './router.ts';
import { READY_GAMES, readyGame } from './views/ready/list.ts';

/**
 * Ce que l'IA sait demander à chaque module de Forge (ADR-186). Dans le coffre : ajouter une capacité, c'est
 * donner un pouvoir à l'IA. Aucune ne supprime, ne publie, n'envoie ni ne touche aux autorisations.
 */

const CREATE = ['cree', 'creer', 'fais', 'faire', 'fabrique', 'fabriquer', 'prepare', 'preparer'];
const SHOW = ['ouvre', 'ouvrir', 'affiche', 'afficher', 'montre', 'montrer', 'va', 'aller', 'modifie', 'modifier'];
const PLAY = ['joue', 'jouer', 'lance', 'lancer', 'essaie', 'essayer', 'teste', 'tester'];
const RENAME = ['renomme', 'renommer', 'appelle', 'appeler'];
const PUBLISH = ['publie', 'publier'];
const REMOVE = ['supprime', 'supprimer', 'efface', 'effacer'];

/** « me une chaise », « moi un jeu » : le petit mot entre le verbe et la chose. */
const thing = (p: Phrase | null): Phrase | null => {
  const m = p && /^(?:moi|nous)\s+/.exec(p.plain);
  return p && m ? { raw: p.raw.slice(m[0].length), plain: p.plain.slice(m[0].length) } : p;
};

const idOf = (target: Target, previousId?: string): string => {
  const id = target.id ?? previousId;
  if (!id) throw new Error('Ce projet n’existe plus.');
  return id;
};

/** Le jeu prêt que l'idée demande clairement, sinon aucun. */
function readyFor(text: string, genre: unknown): string | undefined {
  const t = plain(text);
  if (/tresor|fantome/.test(t)) return 'chasse-au-tresor';
  if (/fruit/.test(t)) return 'pluie-de-fruits';
  return genre === 'platformer' && /plateforme/.test(t) ? READY_GAMES.find((g) => g.genre === 'platformer')?.id : undefined;
}

export function forgeAbilities(core: () => ForgeCoreAPI): Ability[] {
  const nameOf = async (id: string) => {
    const project = await core().projects.get(id);
    if (!project) throw new Error('Ce projet n’existe plus.');
    return project.name;
  };
  /** « ouvre / joue / publie » un projet : on ouvre sa page, rien d'autre. */
  const page = (id: string, label: string, verbs: string[], verb: string, route: (projectId: string) => Promise<Route>) =>
    ability<Target>({
      id,
      label,
      effect: 'show',
      understand(p, scope) {
        const rest = after(p, verbs);
        const target = rest && findProject(rest, scope);
        if (!target || 'unclear' in target) return target;
        return { args: target, says: `${verb} « ${target.name} »`, project: target };
      },
      async run(target, { previousId }) {
        const projectId = idOf(target, previousId);
        return { says: `${verb} « ${await nameOf(projectId)} »`, projectId, open: href(await route(projectId)) };
      },
    });

  return [
    ability<{ name: string; idea: string; ready?: string }>({
      id: 'project.create',
      label: 'Projets',
      effect: 'create',
      understand(p) {
        const said = thing(after(p, CREATE));
        if (!said?.raw) return null;
        const u = understandIdea(said.raw);
        const type = u.answers.type as ProjectTypeId | undefined;
        if (!u.typeFound || (type !== 'game' && type !== 'website')) return null;
        const ready = type === 'game' ? readyGame(readyFor(said.raw, u.answers.game_genre)) : undefined;
        const name = ready?.projectName ?? u.name;
        const without = u.missing.length ? `. Pas encore dans Forge, donc sans : ${u.missing.join(', ')}` : '';
        return {
          args: { name, idea: said.raw, ...(ready && { ready: ready.id }) },
          says: ready ? `Créer « ${name} » à partir du jeu prêt « ${ready.name} », déjà jouable${without}` : `Créer le projet « ${name} » (${type === 'game' ? 'jeu, avec une scène à remplir' : 'site web'})${without}`,
          project: { name },
        };
      },
      async run({ name, idea, ready }) {
        const game = readyGame(ready);
        if (game) {
          const { createReadyGame } = await import('./views/ready/create.ts');
          const project = await createReadyGame(game, core());
          return { says: `« ${project.name} » est créé`, projectId: project.id, open: href({ name: 'moteur', scene: 'editeur', project: project.id }) };
        }
        const { answers } = completeWithDefaults(understandIdea(idea).answers);
        const project = await core().projects.create(name, core().blueprint(answers));
        return { says: `« ${project.name} » est créé`, projectId: project.id, open: href(answers.type === 'website' ? { name: 'site', project: project.id } : { name: 'projet', id: project.id }) };
      },
    }),

    ability<string>({
      id: 'object.create',
      label: 'Conception 3D',
      effect: 'create',
      async understand(p) {
        const said = thing(after(p, CREATE));
        if (!said || !/^(?:un|une|des|le|la) /.test(said.plain) || /\b(?:jeu|site|appli|application|personnage)\b/.test(said.plain)) return null;
        const result = await draw(said.raw);
        return result && { args: said.raw, says: `Créer l’objet 3D « ${result.plan.name} »` };
      },
      async run(phrase) {
        const result = await draw(phrase);
        if (!result) throw new Error('Forge ne sait pas dessiner cet objet.');
        const { library, plan, shelf } = result;
        const id = shelf.newCreationId();
        const keep = (list: Parameters<typeof shelf.saveCollection>[0]) => {
          if (!shelf.saveCollection(list, globalThis.localStorage, library)) throw new Error('L’objet n’a pas pu être gardé sur cet appareil (stockage plein ou refusé).');
        };
        const before = shelf.loadCollection(library);
        // Règle 5 : pleine, la collection laisserait partir sa plus ancienne création.
        if (before.length >= shelf.MAX_CREATIONS) throw new Error(`Ta collection 3D est pleine (${shelf.MAX_CREATIONS} objets). Supprime un objet dont tu n’as plus besoin, puis recommence.`);
        keep(shelf.putCreation(before, id, plan));
        return {
          says: `L’objet « ${plan.name} » est créé`,
          open: href({ name: 'conception', id }),
          undo: async () => {
            const list = shelf.loadCollection(library);
            const now = list.find((c) => c.id === id);
            // Règle 5 : annuler ne doit jamais effacer ton travail fait depuis.
            if (now && JSON.stringify(now.plan) !== JSON.stringify(plan)) throw new Error('Tu as modifié cet objet depuis : Forge ne l’efface pas. Tu peux le supprimer toi-même dans la Conception 3D.');
            keep(shelf.removeCreation(list, id).creations);
          },
        };
      },
    }),

    ability<{ target: Target; name: string }>({
      id: 'project.rename',
      label: 'Projets',
      effect: 'change',
      understand(p, scope) {
        const rest = after(p, RENAME);
        // « renomme-le en X » et « puis le renommer en X » : le début peut être vide.
        const cut = rest ? ` ${rest.plain}`.lastIndexOf(' en ') : -1;
        if (!rest || cut < 0) return null;
        const name = rest.raw.slice(cut + 3).replace(/^["«\s]+|["»\s]+$/g, '').slice(0, 80);
        const target = findProject({ raw: rest.raw.slice(0, cut), plain: rest.plain.slice(0, cut) }, scope);
        if (!name) return null;
        if (!target) return { unclear: `Je ne trouve pas de projet « ${rest.raw.slice(0, cut)} ».` };
        if ('unclear' in target) return target;
        return { args: { target, name }, says: `Renommer « ${target.name} » en « ${name} »`, project: { ...target, name } };
      },
      async before({ target, name }, { previousId }) {
        const id = idOf(target, previousId);
        const old = await nameOf(id);
        return async () => {
          const now = await nameOf(id);
          if (now === old) return;
          if (now !== name) throw new Error(`Ce projet s’appelle maintenant « ${now} » : Forge n’y touche pas.`);
          await core().projects.update(id, { name: old }, { note: 'Nom remis comme avant' });
        };
      },
      async run({ target, name }, { previousId }) {
        const id = idOf(target, previousId);
        const old = await nameOf(id);
        await core().projects.update(id, { name }, { note: 'Renommé par l’IA, avec ton accord' });
        return { says: `« ${old} » s’appelle maintenant « ${name} »`, projectId: id };
      },
    }),

    page('project.play', 'Jouer', PLAY, 'Jouer à', async (id) => ({ name: 'jouer', project: id })),
    page('project.publish', 'Publier', PUBLISH, 'Ouvrir la page de publication de', async (id) => ({ name: 'projet', id, tab: 'diffuser' })),
    page('project.open', 'Projets', SHOW, 'Ouvrir', async (id) => ({ name: 'projet', id })),

    ability<Route>({
      id: 'page.open',
      label: 'Navigation',
      effect: 'show',
      understand(p) {
        const wanted = after(p, SHOW)?.plain.replace(/^(?:moi )?(?:(?:a|dans|sur|vers) )?(?:(?:la|le|les|mes|ma|mon|l')\s*)?(?:page )?(?:de |du |des )?/, '');
        const to = wanted && ALL.find((d) => [plain(d.label), plain(d.label).replace(/^mes /, '')].includes(wanted));
        return to ? { args: to.route, says: `Ouvrir « ${to.label} »` } : null;
      },
      run: async (route) => ({ says: 'La page est ouverte', open: href(route) }),
    }),

    ability<never>({
      id: 'project.remove.explain',
      label: 'Projets',
      effect: 'show',
      // Règle 5 : l'IA ne supprime rien, et le dit.
      understand: (p) => (after(p, REMOVE) ? { unclear: 'L’IA ne supprime jamais rien. Pour supprimer un projet, ouvre « Projets », garde le doigt ou la souris appuyé dessus, puis touche la corbeille.' } : null),
      run: () => Promise.reject(new Error('L’IA ne supprime jamais rien.')),
    }),
  ];
}

/** L'architecte 3D ne se charge que si l'on demande un objet. */
async function draw(phrase: string) {
  const [{ design }, { conceptionLibrary }, memory, shelf] = await Promise.all([
    import('@eco/architect'),
    import('./views/conception/library.ts'),
    import('./views/conception/memory.ts'),
    import('./views/conception/collection.ts'),
  ]);
  const library = conceptionLibrary();
  const { plan, model } = design(phrase, { library, ...memory.usable(memory.loadMemory(), library) });
  return plan && model ? { library, plan, shelf } : null;
}

let conductor: Conductor | undefined;
export const theConductor = (): Conductor => (conductor ??= new Conductor({ abilities: forgeAbilities(() => forge.core()), storage: namespaced(appStorage(), SPACES.conductor) }));
