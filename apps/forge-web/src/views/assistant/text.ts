/** Les modèles écrivent leurs listes de mille façons : ramenées à celle que Forge sait dessiner. */
export const tidy = (text: string): string =>
  text
    .replace(/^[ \t]*[*•][ \t]+/gm, '- ')
    .replace(/^[ \t]+(?=- |\d+\. )/gm, '')
    .replace(/^#{4,}[ \t]+/gm, '### ')
    // Une ligne vide entre deux éléments d'une liste ne la coupe pas.
    .replace(/^((?:- |\d+\. ).*)\n\s*\n(?=- |\d+\. )/gm, '$1\n');
