import { gameFileName, readGame, type EnginePhoto, type Game } from '@eco/engine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../components/ui.tsx';
import { saveBytes } from '../platform.ts';
import { href } from '../router.ts';
import { AUDIENCES, draftListing, isComplete, lengthOf, LISTING_LIMITS, LISTING_PHOTOS, LISTING_SHAPES, listingNotes, listingShelf, listingZip, newListing, type Audience, type Listing, type Moment, type MomentImages } from './engine/listing.ts';
import { openImage, photoJpeg, storeBanner, storeIcon } from './engine/listing-images.ts';

interface Props {
  name: string;
  projectId: string;
  makeGame: () => Promise<Uint8Array>;
  /** La vue actuelle de la scène, en 1920 × 1080. */
  viewPhoto: () => Promise<EnginePhoto>;
  onClose: () => void;
}

interface Shown extends Moment {
  url: string;
}

const FIELDS = [
  { key: 'title', label: 'Nom du jeu', max: LISTING_LIMITS.title, rows: 0 },
  { key: 'short', label: 'Résumé, en une phrase', max: LISTING_LIMITS.short, rows: 2 },
  { key: 'full', label: 'Description', max: LISTING_LIMITS.full, rows: 12 },
] as const;

const imageUrl = (bytes: Uint8Array, type = 'image/jpeg') => URL.createObjectURL(new Blob([bytes as BlobPart], { type }));

/** Un moment dans toutes ses formes (14o-3). Les images ne s'ouvrent que si on les regarde. */
function Shapes({ images, name }: { images: MomentImages; name: string }) {
  const [shown, setShown] = useState<{ label: string; url: string }[]>([]);
  useEffect(() => {
    const made = LISTING_SHAPES.flatMap(({ id, label }) => (images[id] ? [{ label, url: imageUrl(images[id]) }] : []));
    setShown(made);
    return () => made.forEach((m) => URL.revokeObjectURL(m.url));
  }, [images]);
  return (
    <div className="listing-made" data-testid="listing-shapes">
      {shown.map((s) => (
        <figure key={s.label}>
          <img src={s.url} alt={`${name}, ${s.label}`} />
          <figcaption>{s.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/**
 * « 📁 Fiche » (14l-3b) : tout ce qu'un magasin demande pour présenter le jeu, dans un dossier. Le même
 * sert à itch.io (gratuit) et à Google Play. La fiche se garde sur l'appareil à chaque frappe ; rien
 * n'est envoyé.
 */
export default function PublishListing({ name, projectId, makeGame, viewPhoto, onClose }: Props) {
  const [listing, setListing] = useState<Listing>();
  const [photos, setPhotos] = useState<Shown[]>([]);
  /** Le moment dont on regarde toutes les formes. */
  const [opened, setOpened] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const [made, setMade] = useState<{ label: string; url: string }[]>([]);
  const mounted = useRef(true);
  const urls = useRef<string[]>([]);
  const shelf = listingShelf();

  /** Une image à montrer, oubliée quand le panneau se ferme. */
  const show = (bytes: Uint8Array, type?: string) => {
    const url = imageUrl(bytes, type);
    urls.current.push(url);
    return url;
  };
  const fail = (e: unknown) => mounted.current && setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
  const loadPhotos = async () => {
    const kept = await shelf.moments(projectId);
    if (mounted.current) setPhotos((before) => kept.map((p) => before.find((b) => b.id === p.id) ?? { ...p, url: show(p.images.ecran) }));
  };
  /** Le jeu, pour le brouillon ; s'il n'est pas prêt, le brouillon ne dit que ce qui est sûr. */
  const readyGame = (): Promise<Game | undefined> =>
    makeGame()
      .then((bytes) => readGame(bytes))
      .catch(() => undefined);

  useEffect(() => {
    mounted.current = true;
    const open = async () => {
      const kept = await shelf.get(projectId);
      const next = kept ?? newListing(name, await readyGame());
      if (!mounted.current) return;
      setListing(next);
      await loadPhotos();
    };
    open().catch(fail);
    return () => {
      mounted.current = false;
      for (const url of urls.current.splice(0)) URL.revokeObjectURL(url);
    };
    // Une seule fois : la fiche de ce projet.
  }, []);

  const change = (part: Partial<Listing>) => {
    if (!listing) return;
    const next = { ...listing, ...part };
    setListing(next);
    shelf.save(projectId, next).catch(() => fail(new Error('La fiche n’a pas pu être gardée : l’appareil est peut-être plein.')));
  };

  const redraft = async () => {
    if (!window.confirm('Remplacer le nom, le résumé et la description par un nouveau brouillon ?')) return;
    const game = await readyGame();
    if (mounted.current) change(draftListing(name, game));
  };

  const removePhoto = async (id: string) => {
    if (!window.confirm('Retirer cette photo de la fiche, dans toutes ses formes ?')) return;
    await shelf.removeMoment(id).catch(fail);
    await loadPhotos();
  };

  const notes = useMemo(() => (listing ? listingNotes(listing, { photos: photos.length, complete: photos.filter((p) => isComplete(p.images)).length }) : []), [listing, photos]);
  const missing = notes.filter((n) => n.kind === 'missing');
  const advice = notes.filter((n) => n.kind === 'advice');
  const main = photos.find((p) => p.id === listing?.main) ?? photos[0];
  const looked = photos.findIndex((p) => p.id === opened);

  const prepare = async () => {
    if (!listing) return;
    setBusy(true);
    setNote(undefined);
    try {
      const view = await openImage(await photoJpeg(await viewPhoto()));
      const picture = main ? await openImage(main.images.ecran) : view;
      const title = listing.title.trim() || name;
      const [icon, banner, itch] = [await storeIcon(view), await storeBanner(picture, title, 1024, 500), await storeBanner(picture, title, 630, 500)];
      // La photo choisie passe en premier : c'est elle que le magasin montre d'abord.
      const moments = main ? [main, ...photos.filter((p) => p !== main)].map((p) => p.images) : [];
      const zip = listingZip(listing, { icon, banner, itch, moments });
      if (!mounted.current) return;
      setMade([
        { label: 'Icône', url: show(icon, 'image/png') },
        { label: 'Bannière Google Play', url: show(banner) },
        { label: 'Image itch.io', url: show(itch) },
      ]);
      const file = gameFileName(`${title} - fiche`, '.zip');
      const saved = await saveBytes(file, zip, 'application/zip');
      if (!mounted.current) return;
      setNote(saved ? { ok: true, text: `${file} est enregistré. Ouvre « LISEZ-MOI.txt » : il te guide pour itch.io et pour Google Play.${missing.length ? ' Il rappelle aussi ce qui manque encore.' : ''}` } : { ok: false, text: 'Rien n’a été enregistré (tu as annulé).' });
    } catch (e) {
      fail(new Error(`Le dossier n’a pas pu être fait : ${e instanceof Error ? e.message : String(e)}`));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Card title="La fiche de ton jeu" icon="📁" className="publish-apk" actions={<button className="btn btn-small btn-ghost" onClick={onClose}>Fermer</button>}>
      <div data-testid="publish-listing" data-ready={Boolean(listing)}>
        <p>
          Les images, les textes et la page de confidentialité pour présenter ton jeu, dans <strong>un seul dossier</strong>. Il sert à <strong>itch.io</strong>, gratuit, comme à <strong>Google Play</strong>. Rien n’est envoyé : c’est toi qui publies.
        </p>
        {!listing ? (
          <p className="muted" role="status">
            {note ? note.text : 'La fiche s’ouvre…'}
          </p>
        ) : (
          <>
            <h4>1. Les photos</h4>
            <p className="muted">
              Lance ton jeu et touche « 📸 Garder pour la fiche » aux plus beaux moments ({LISTING_PHOTOS.max} photos au plus). Chaque toucher garde l’image dans les {LISTING_SHAPES.length} formes d’écran que les magasins demandent. La photo choisie ★ passe en premier, et sert aussi à la bannière.
            </p>
            {photos.length > 0 && (
              <ul className="listing-photos" data-testid="listing-photos">
                {photos.map((p, i) => (
                  <li key={p.id}>
                    <img src={p.url} alt={`Photo ${i + 1} du jeu`} width={192} height={108} loading="lazy" />
                    <div className="row">
                      <button className="btn btn-small" aria-pressed={p.id === main?.id} onClick={() => change({ main: p.id })} data-testid="listing-main">
                        {p.id === main?.id ? '★ Choisie' : '☆ Choisir'}
                      </button>
                      <button className="btn btn-small btn-ghost" onClick={() => void removePhoto(p.id)} aria-label={`Retirer la photo ${i + 1}`}>
                        ✕
                      </button>
                      {isComplete(p.images) ? (
                        <button className="btn btn-small btn-ghost" aria-expanded={p.id === opened} onClick={() => setOpened(p.id === opened ? undefined : p.id)} aria-label={`Voir la photo ${i + 1} dans ses ${LISTING_SHAPES.length} formes`} data-testid="listing-open">
                          {LISTING_SHAPES.length} formes
                        </button>
                      ) : (
                        <small className="muted">Téléphone seulement</small>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {looked >= 0 && <Shapes images={photos[looked]!.images} name={`Photo ${looked + 1}`} />}
            <a className="btn btn-small" href={href({ name: 'jouer', project: projectId })}>
              ▶ Jouer et prendre des photos
            </a>

            <h4>2. Les textes</h4>
            <p className="muted">Un brouillon tiré de ton jeu est déjà là. Change tout ce que tu veux : la fiche se garde toute seule sur cet appareil.</p>
            {FIELDS.map(({ key, label, max, rows }) => {
              const count = lengthOf(listing[key]);
              return (
                <label className="field" key={key}>
                  <span>
                    {label} <em className={count > max ? 'error' : ''} data-testid={`listing-${key}-count`}>{`${count} / ${max}`}</em>
                  </span>
                  {rows ? (
                    <textarea rows={rows} value={listing[key]} onChange={(e) => change({ [key]: e.target.value })} aria-invalid={count > max} data-testid={`listing-${key}`} />
                  ) : (
                    <input value={listing[key]} onChange={(e) => change({ [key]: e.target.value })} aria-invalid={count > max} data-testid={`listing-${key}`} />
                  )}
                </label>
              );
            })}
            <button className="btn btn-small btn-ghost" onClick={() => void redraft()} data-testid="listing-redraft">
              ↺ Refaire le brouillon
            </button>

            <h4>3. Toi et tes joueurs</h4>
            <label className="field">
              <span>Ton nom d’auteur, tel que les joueurs le verront</span>
              <input value={listing.author} onChange={(e) => change({ author: e.target.value })} autoComplete="off" data-testid="listing-author" />
            </label>
            <label className="field">
              <span>Un courriel pour te joindre</span>
              <input type="email" value={listing.email} onChange={(e) => change({ email: e.target.value })} autoComplete="off" data-testid="listing-email" />
            </label>
            <p className="muted">
              <small>
                Cette adresse sera <strong>publique</strong> : prends-en une réservée à tes jeux. Google Play affiche aussi ton nom légal et ton pays, et ton adresse complète si tu y gagnes de l’argent.
              </small>
            </p>
            <label className="field">
              <span>À qui s’adresse ton jeu ?</span>
              <select value={listing.audience} onChange={(e) => change({ audience: e.target.value as Audience })} data-testid="listing-audience">
                {AUDIENCES.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>

            <h4>4. Le dossier</h4>
            {missing.length > 0 && (
              <div data-testid="listing-missing">
                <p>Il manque encore, pour Google Play :</p>
                <ul>
                  {missing.map((n) => (
                    <li key={n.text}>{n.text}</li>
                  ))}
                </ul>
              </div>
            )}
            {advice.length > 0 && (
              <ul className="muted" data-testid="listing-advice">
                {advice.map((n) => (
                  <li key={n.text}>💡 {n.text}</li>
                ))}
              </ul>
            )}
            {notes.length === 0 && <p data-testid="listing-complete">✅ Tout est prêt.</p>}
            <button className="btn btn-primary" disabled={busy} onClick={() => void prepare()} data-testid="listing-go">
              {busy ? 'Préparation…' : '📁 Préparer la fiche'}
            </button>
            {missing.length > 0 && (
              <p className="muted">
                <small>Tu peux déjà faire le dossier et le compléter plus tard.</small>
              </p>
            )}
            {made.length > 0 && (
              <div className="listing-made" data-testid="listing-made">
                {made.map((m) => (
                  <figure key={m.label}>
                    <img src={m.url} alt={`${m.label} du jeu`} />
                    <figcaption>{m.label}</figcaption>
                  </figure>
                ))}
              </div>
            )}
            {note && (
              <p className={note.ok ? 'status-ok' : 'status-warn'} role="status" data-testid="listing-note">
                {note.text}
              </p>
            )}
            <p className="muted">
              <small>L’icône montre la vue actuelle de la scène, comme celle de ton application Android : tourne la scène pour en changer.</small>
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
