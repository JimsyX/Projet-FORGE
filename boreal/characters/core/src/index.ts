/**
 * @boreal/characters-core — le créateur de personnages de Forge (14q-3b, ADR-162).
 *
 * Des réglages simples ({@link Recipe}) deviennent un corps adulte, nu ou habillé ({@link buildBody}), puis un fichier
 * .glb avec squelette et visage ({@link writeGlb}). Sans réseau, sans IA, sans dépendance. L'écran est dans Forge
 * (`apps/forge-web/src/views/characters`), les données et leur licence dans `data/`.
 */
export { openLibrary, readLibrary, type Library, type Slider } from './library.ts';
export * from './recipe.ts';
export { buildBody, type Body, type Part, type PartKind } from './body.ts';
export { faceTouch, type Ray } from './touch.ts';
export { tintOf, writeGlb, type Picture } from './glb.ts';
export { DETAILS, heightsOf, pictureOf, skinKey, skinOf, type SkinLayer } from './pictures.ts';
export { nailColor, oldness, paintKey, paintSkin, reliefKey, reliefOf, type Pixels, type SkinMaps } from './skin.ts';
