import { findMember, plain, readEcosystem, type Scope } from '@eco/ai-conductor';
export { searchWords } from '@eco/ai-conductor';
import map from '../../../PRISME_ECOSYSTEM.md?raw';

/**
 * Le traducteur d'intention (ADR-188) : une demande trop courte pour être un plan (« un jeu », « hope ») devient
 * deux ou trois choix. Un choix n'est qu'une phrase complète, relue par le chef d'orchestre : il montre donc son
 * plan, et attend ton accord, comme si tu l'avais écrite. Aucune IA : les mêmes mots donnent les mêmes choix.
 */
export interface Choice {
  label: string;
  /** La phrase à relire à la place, ou une page à ouvrir. */
  say?: string;
  open?: string;
}

export interface Choices {
  /** Une phrase avant les choix. */
  intro: string;
  /** Le premier est le choix recommandé. */
  list: Choice[];
}

export const MEMBERS = readEcosystem(map);
const DOWNLOADS = 'https://github.com/JimsyX/Projet-FORGE/releases/tag/android-latest';

const IDEAS: [RegExp, Choices][] = [
  [/^(?:jeux?|jeu video|jouer)$/, {
    intro: 'Un jeu ? Voici par où commencer.',
    list: [
      { label: 'Un jeu de plateforme, déjà jouable, à modifier', say: 'Crée un jeu de plateforme' },
      { label: 'Une chasse au trésor, déjà jouable, à modifier', say: 'Crée un jeu de chasse au trésor' },
      { label: 'Choisir moi-même toutes les options', open: '#/creer' },
    ],
  }],
  [/^(?:sites?|site web|site internet|page web)$/, {
    intro: 'Un site ? Dis-moi pour qui.',
    list: [
      { label: 'Un site pour un restaurant ou un commerce', say: 'Crée un site pour mon commerce' },
      { label: 'Un site pour moi', say: 'Crée un site pour me présenter' },
      { label: 'Choisir moi-même toutes les options', open: '#/creer' },
    ],
  }],
  [/^(?:objets?|objet 3d|3d|modele 3d|modele|personnages?)$/, {
    intro: 'Un objet ou un personnage ?',
    list: [
      { label: 'Un objet, à partir d’une phrase', open: '#/conception' },
      { label: 'Un personnage, à régler du visage aux pieds', open: '#/personnages' },
    ],
  }],
  [/^(?:mises? a jour|mettre a jour|nouvelle version|maj)$/, {
    intro: 'Que veux-tu mettre à jour ?',
    list: [
      { label: 'Toutes mes applications, avec Prisme', open: DOWNLOADS },
      { label: 'Voir la version de Forge', open: '#/mises-a-jour' },
    ],
  }],
];

/** `null` : rien à proposer, la conversation répond. */
export function choicesFor(text: string, scope: Scope): Choices | null {
  const said = plain(text).trim().replace(/[.!…]+$/, '');
  if (!said || said.length > 40 || /\?$/.test(said)) return null;
  const bare = said.replace(/^(?:(?:je (?:veux|voudrais)|j'aimerais|cree|creer|fais|faire)(?: moi)?\s+)?(?:l'|(?:un|une|des|mon|ma|mes|le|la|les)\s+)?(?:nouveau |nouvel |nouvelle |petit )?/, '');
  // Un projet d'abord : ton jeu « Hope » passe avant l'application du même nom.
  const named = scope.projects.filter((p) => plain(p.name).trim() === said);
  if (named.length === 1) {
    const { name } = named[0]!;
    return {
      intro: `« ${name} » : que veux-tu faire ?`,
      list: [
        { label: 'L’ouvrir', say: `Ouvre ${name}` },
        { label: 'Y jouer', say: `Joue à ${name}` },
        { label: 'Le publier', say: `Publie ${name}` },
      ],
    };
  }
  for (const [about, choices] of IDEAS) if (about.test(bare)) return choices;
  const member = findMember(said, MEMBERS);
  if (!member) return null;
  const home: Record<string, Choice> = {
    Forge: { label: 'Voir et améliorer le code de Forge', open: '#/forge' },
    'BoréalFX': { label: 'Essayer le moteur graphique', open: '#/moteur' },
  };
  return {
    intro: `${member.name} : ${member.role} ${member.state}`,
    list: [
      home[member.name] ?? (member.state.startsWith('Android') ? { label: `Installer ${member.name} sur Android`, open: DOWNLOADS } : { label: `Voir mes projets`, open: '#/projets' }),
      { label: `Chercher « ${member.name} » dans mes projets`, say: `Cherche ${member.name}` },
    ],
  };
}
