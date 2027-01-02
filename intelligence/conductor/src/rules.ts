/**
 * Les six règles de l'IA, acceptées le 02/01/2027 (ADR-186). Ce paquet est dans le coffre : ni l'IA ni une
 * amélioration proposée depuis Forge ne peut les changer. `conductor.ts` les applique ; les tests le vérifient.
 */
export const RULES = Object.freeze([
  'L’IA propose, toi seul décides.',
  'Elle ne change jamais ses propres permissions.',
  'Elle ne voit jamais une clé ni un mot de passe.',
  'Rien ne quitte l’appareil sans ton accord.',
  'Rien n’est supprimé sans copie de secours.',
  'Tout ce qu’elle fait est noté, et peut être annulé quand c’est possible.',
] as const);
