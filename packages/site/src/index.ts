/**
 * @eco/site · un site web fait sans coder (15-3a).
 *
 * - `site.ts` : ce qu'est un site, et ce que l'on peut lui faire ;
 * - `themes.ts` : ses couleurs et son écriture ;
 * - `check.ts` : ce qui manque avant de publier ;
 * - `render.ts` : la page, la même à modifier et à publier.
 */
export { addBlock, addItem, addPhotos, BLOCK_KINDS, blockLabel, changePhoto, copyBlock, describePhoto, hasLines, moveBlock, movePhoto, newSite, photoRoom, readSite, removeBlock, removeItem, setText, setTheme, SITE_LIMITS, sitePhotos, type BlockKind, type Site, type SiteBlock, type SitePhoto } from './site.ts';
export { checkSite, isEmptyBlock, type SiteRemark } from './check.ts';
export { mailLink, phoneLink, routeLink } from './contact.ts';
export { editorPage, renderBlocks, siteAbout, siteCss, sitePage, type PhotoSource, type RenderMode } from './render.ts';
export { THEMES, themeOf, type Theme, type ThemeId } from './themes.ts';
