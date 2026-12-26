/**
 * @eco/site · un site web fait sans coder (15-3).
 *
 * - `site.ts` : ce qu'est un site, et ce que l'on peut lui faire ;
 * - `themes.ts` : ses couleurs et son écriture ;
 * - `links.ts` : l'adresse de chaque page, et celle du site ;
 * - `check.ts` : ce qui sera publié, et ce qui manque ;
 * - `render.ts` : les pages, les mêmes à modifier et à publier.
 */
export {
  addBlock, addItem, addPage, addPhotos, allBlocks, BLOCK_KINDS, blockLabel, blockPhotos, changePhoto, copyBlock, describePhoto, findBlock, hasLines, isNewerSite, moveBlock, movePage, movePhoto, newSite, PAGE_KINDS, pageOf,
  photoRoom, readSite, removeBlock, removeItem, removePage, sendBlock, setButton, setFoot, setSharePhoto, setText, setTheme, setWhole, SITE_LIMITS, sitePhotos,
  type BlockKind, type PageKind, type Site, type SiteBlock, type SitePage, type SitePhoto,
} from './site.ts';
export { checkSite, isEmptyBlock, sharePhoto, shownPages, shownPhotos, type SiteRemark } from './check.ts';
export { mailLink, phoneLink, routeLink } from './contact.ts';
export { pageFile, pageName, previewLinks, siteAddress, type SiteLinks } from './links.ts';
export { editorPage, renderPage, siteAbout, siteCss, siteName, sitePage, siteTogether, type PhotoSource, type RenderMode, type ShareImage } from './render.ts';
export { THEMES, themeOf, type Theme, type ThemeId } from './themes.ts';
