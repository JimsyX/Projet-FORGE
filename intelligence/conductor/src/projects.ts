import type { Scope, Target, Unclear } from './ability.ts';
import { plain, type Phrase } from './phrase.ts';

const IT = /^(?:le|la|les|y|ca|celui-ci|celui-la|ce (?:projet|jeu|site))?$/;
const MINE = /^(?:(?:mon|le|ce) )?(?:projet|jeu|site)$/;
const LEAD = /^(?:(?:mon|le|ce|au|a) )?(?:projet |jeu |site )?/;

/**
 * Le projet que désigne une demande : par son nom, ou « le », « mon jeu » (celui de l'étape d'avant, de la
 * conversation, ou le seul qui existe). `null` : elle ne désigne aucun projet connu.
 */
export function findProject(p: Phrase, scope: Scope): Target | Unclear | null {
  const near = scope.previous ?? scope.current;
  const said = p.plain.replace(/["«»]/g, '').trim();
  const named = (wanted: string) => scope.projects.filter((x) => plain(x.name).trim() === wanted);
  const found = [named(said), named(said.replace(LEAD, '')), said.length > 2 ? scope.projects.filter((x) => plain(x.name).includes(said.replace(LEAD, '') || said)) : []].find((l) => l.length);
  if (IT.test(said) || (MINE.test(said) && (near || !named(said).length))) {
    if (near) return near;
    if (scope.projects.length === 1) return scope.projects[0]!;
    return { unclear: scope.projects.length ? 'De quel projet parles-tu ? Écris son nom.' : 'Tu n’as pas encore de projet.' };
  }
  if (!found) return null;
  if (found.length > 1) return { unclear: `Plusieurs projets correspondent : ${found.slice(0, 5).map((x) => `« ${x.name} »`).join(', ')}. Écris le nom exact${new Set(found.map((x) => x.name)).size === 1 ? ', ou donne-leur des noms différents' : ''}.` };
  return found[0]!;
}
