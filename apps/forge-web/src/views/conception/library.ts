import { defaultLibrary, type Library } from '@eco/architect';

/**
 * La bibliothèque de formes utilisée par la Conception 3D et l'éditeur de scène. Pour l'instant,
 * celle de départ (12 familles) ; la bibliothèque modifiable de l'étape 14f-3 viendra ici.
 */
export function conceptionLibrary(): Library {
  return defaultLibrary();
}
