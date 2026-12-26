import { addPage, addPhotos, newSite, setText, type Site } from '@eco/site';
import { createRoot } from 'react-dom/client';
import { lightenPhoto } from './photo.ts';
import { siteInOneFile, siteZip } from './publish.ts';
import { SiteFrame } from './SiteFrame.tsx';

/**
 * Le test de fumée de Forge installé (15-3a) : le vrai cadre de l'éditeur, sous la politique de sécurité de
 * l'application. Il doit montrer le thème et une photo allégée, laisser écrire dedans, et deux pages se publier.
 * Rien n'est gardé sur l'appareil. Rend « ready », ou la raison.
 */
const WAIT_MS = 15_000;

export async function trySite(): Promise<string> {
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'position:fixed;inset:0;z-index:999';
  const root = createRoot(host);
  let url = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1200;
    canvas.getContext('2d')!.fillRect(0, 0, 2400, 1200);
    const file = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    const { photo, kept } = await lightenPhoto(new File([file!], 'essai.png', { type: 'image/png' }));
    url = URL.createObjectURL(new Blob([kept.bytes as BlobPart], { type: kept.type }));
    let site: Site = addPhotos({ ...newSite('Essai', undefined), theme: 'terre' }, 'b1', [photo]);
    let written = '';
    const ignore = () => {};
    root.render(
      <SiteFrame
        site={site} name="Essai" page="p1" src={() => url} screen="phone" editing chosen="b1" reveal={undefined}
        onSelect={ignore} onAct={ignore} onPage={ignore} onFollow={ignore} onUndo={ignore}
        onText={(path, text) => ((written = `${path}=${text}`), (site = setText(site, path, text)))}
      />,
    );
    const page = () => host.querySelector('iframe')?.contentDocument;
    const image = () => page()?.querySelector<HTMLImageElement>('.banner img');
    for (const until = Date.now() + WAIT_MS; !image()?.naturalWidth; await new Promise((done) => setTimeout(done, 50))) {
      if (Date.now() > until) return image() ? 'la photo ne s’affiche pas' : 'la page ne s’affiche pas';
    }
    const doc = page()!;
    const background = doc.defaultView!.getComputedStyle(doc.body).backgroundColor;
    if (background !== 'rgb(251, 246, 238)') return `le thème ne s’applique pas : ${background}`;
    const title = doc.querySelector<HTMLElement>('[data-f="b1.title"]')!;
    title.focus();
    doc.getSelection()!.selectAllChildren(title);
    doc.execCommand('insertText', false, 'Écrit');
    if (written !== 'b1.title=Écrit') return `le texte ne s’écrit pas : « ${written} »`;
    const find = async () => kept;
    const alone = new TextDecoder().decode(await siteInOneFile(site, 'Essai', find));
    if (!alone.includes('>Écrit<') || !alone.includes(`src="data:${kept.type};base64,`)) return 'la page publiée est incomplète';
    // Une deuxième page, et l'image du lien partagé, que l'appareil dessine lui-même.
    const more = addPage(setText(site, 'site.address', 'exemple.fr'), 'about')!.site;
    // Le nom de chaque fichier s'y lit en clair.
    const zip = new TextDecoder('latin1').decode(await siteZip(setText(more, 'b8.body', 'Bonjour'), 'Essai', find));
    const missing = ['index.html', 'a-propos.html', 'photos/photo-1.', 'partage-'].filter((name) => !zip.includes(name));
    return missing.length ? `le .zip est incomplet, sans ${missing.join(', ')}` : 'ready';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    root.unmount();
    host.remove();
    if (url) URL.revokeObjectURL(url);
  }
}
