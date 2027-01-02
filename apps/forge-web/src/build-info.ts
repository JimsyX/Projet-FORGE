// Le commit à partir duquel CETTE application a été construite (Forge Core, 12e, ADR-110).
// Il sert à savoir si une amélioration fusionnée est « installée » : l'application la contient-elle ?
// Vide si inconnu (construction hors d'un dépôt Git, tests).
export const BUILD_COMMIT: string = typeof __FORGE_COMMIT__ === 'string' && /^[0-9a-f]{40}$/.test(__FORGE_COMMIT__) ? __FORGE_COMMIT__ : '';
/** Le numéro de cette construction : celui de l'installateur, affiché « 0.0.N ». 0 si inconnu (navigateur, essais). */
export const BUILD_NUMBER: number = typeof __FORGE_BUILD__ === 'number' && __FORGE_BUILD__ > 0 ? __FORGE_BUILD__ : 0;
/** Ce que l'écran montre : « 0.0.1276 », ou à défaut le début du commit. */
export const BUILD_LABEL: string = BUILD_NUMBER ? `0.0.${BUILD_NUMBER}` : BUILD_COMMIT.slice(0, 7) || '—';
