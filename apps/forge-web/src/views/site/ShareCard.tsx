import { sharePhoto, siteAbout, siteAddress, siteName, type Site } from '@eco/site';
import { useEffect, useState } from 'react';
import { Card } from '../../components/ui.tsx';
import { drawShare, SHARE_H, SHARE_W } from './share.ts';
import { getPhoto } from './store.ts';

const DRAW_MS = 300;

/** Ce que montrera le lien du site dans une conversation (15-3b) : l'aperçu, et de quoi le changer. */
export function ShareCard({ projectId, name, site, gone, busy, onText, onPick, onAuto }: { projectId: string; name: string; site: Site; gone: ReadonlySet<string>; busy: boolean; onText: (path: string, text: string) => void; onPick: () => void; onAuto: () => void }) {
  const [url, setUrl] = useState<string>();
  const about = siteAbout(site, name);
  const address = siteAddress(site.address);
  const photo = sharePhoto(site);
  // Sans photo, l'image porte le nom, la phrase et les couleurs du site.
  const look = photo?.id ?? [site.theme, about.title, about.description].join('\n');

  // La même image que dans le site publié, redessinée un instant après le dernier geste.
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const kept = photo && (await getPhoto(projectId, photo.id));
        const bytes = photo && !kept ? undefined : await drawShare(site, name, kept);
        if (alive) setUrl(bytes && URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })));
      } catch (e) {
        console.warn('Aperçu du lien partagé pas dessiné :', e);
      }
    }, DRAW_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [projectId, look, gone]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const text = (path: 'name' | 'about' | 'address') => ({ value: site[path], onChange: (e: { target: { value: string } }) => onText(`site.${path}`, e.target.value) });
  return (
    <Card title="Quand on partage le lien" icon="🔗">
      <figure className={`site-share${address ? '' : ' plain'}`} data-testid="site-share">
        {url ? <img src={url} alt="Image du lien partagé" width={SHARE_W} height={SHARE_H} /> : <span className="gone" aria-hidden>?</span>}
        <figcaption>
          <strong>{about.title}</strong>
          {about.description && <span>{about.description}</span>}
          <small>{address ? new URL(address).host : 'ton-site'}</small>
        </figcaption>
      </figure>
      <div className="stack">
        <label>Le nom du site<input {...text('name')} maxLength={60} placeholder={siteName({ ...site, name: '' }, name)} data-testid="site-name" /></label>
        <label>Une phrase<input {...text('about')} maxLength={200} placeholder={siteAbout({ ...site, about: '' }, name).description || 'Ce que tu fais, et où'} data-testid="site-about" /></label>
        <div className="row">
          <button className="btn btn-small" onClick={onPick} disabled={busy}>📷 Choisir l’image</button>
          {site.photo && <button className="btn btn-small" onClick={onAuto}>Laisser Forge choisir</button>}
        </div>
        <label>L’adresse du site, une fois en ligne<input {...text('address')} maxLength={200} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://" data-testid="site-address" /></label>
        <p className={site.address.trim() && !address ? 'status-warn' : 'muted'} data-testid="site-address-note">
          <small>
            {address
              ? '✔ Le lien montrera aussi l’image. Si tu viens de changer quelque chose ici, remets le site en ligne.'
              : site.address.trim()
                ? '⚠ Ceci ne ressemble pas à l’adresse d’un site. Recopie celle que montre ton navigateur quand tu ouvres ton site.'
                : 'Sans elle, le lien montre le titre et la phrase, mais pas l’image. Mets d’abord le site en ligne, recopie son adresse ici, puis remets-le en ligne.'}
          </small>
        </p>
      </div>
    </Card>
  );
}
