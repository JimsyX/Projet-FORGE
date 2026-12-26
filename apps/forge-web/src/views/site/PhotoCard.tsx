import { SITE_LIMITS, type PhotoSource, type SiteBlock, type SitePhoto } from '@eco/site';
import { Card } from '../../components/ui.tsx';

/** Les photos du bloc choisi : les décrire, les ranger, les retirer, ou redonner celle qui manque. */
export function PhotoCard({ block, src, gone, onDescribe, onMove, onRemove, onReplace, onWhole }: { block: SiteBlock; src: PhotoSource; gone: ReadonlySet<string>; onDescribe: (at: number, alt: string) => void; onMove: (from: number, to: number) => void; onRemove: (at: number) => void; onReplace: (at: number) => void; onWhole: (whole: boolean) => void }) {
  const photos: SitePhoto[] = block.kind === 'photos' ? block.photos : 'photo' in block && block.photo ? [block.photo] : [];
  if (!photos.length) return null;
  return (
    <Card title={photos.length > 1 ? 'Ses photos' : 'Sa photo'} icon="📷">
      {block.kind === 'photos' && photos.length > 1 && (
        <div className="segmented" role="group" aria-label="Présentation des photos">
          <button className={block.whole ? undefined : 'selected'} aria-pressed={!block.whole} onClick={() => onWhole(false)}>Vignettes égales</button>
          <button className={block.whole ? 'selected' : undefined} aria-pressed={!!block.whole} onClick={() => onWhole(true)}>Photos entières</button>
        </div>
      )}
      <p className="muted">Décris chaque photo en quelques mots : c’est ce qu’entend une personne qui ne la voit pas{block.kind === 'photos' && photos.length > 1 ? ', et ce qu’on lit quand on l’agrandit' : ''}.</p>
      <ul className="site-photos">
        {photos.map((p, i) => {
          const n = photos.length > 1 ? ` ${i + 1}` : '';
          return (
            // La même photo peut être mise deux fois : sa place fait partie de sa clé.
            <li key={`${p.id}-${i}`}>
              {gone.has(p.id) ? <span className="gone" aria-hidden>?</span> : <img src={src(p)} alt="" width={p.w} height={p.h} />}
              <div>
                {gone.has(p.id) && <p className="status-warn">Elle n’est pas sur cet appareil.</p>}
                <input value={p.alt} onChange={(e) => onDescribe(i, e.target.value)} maxLength={SITE_LIMITS.alt} placeholder="Ce qu’elle montre" aria-label={`Description de la photo${n}`} />
                <div className="row">
                  {photos.length > 1 && (
                    <>
                      <button className="btn btn-small" disabled={i === 0} onClick={() => onMove(i, i - 1)} aria-label={`Avancer la photo${n}`}>←</button>
                      <button className="btn btn-small" disabled={i === photos.length - 1} onClick={() => onMove(i, i + 1)} aria-label={`Reculer la photo${n}`}>→</button>
                    </>
                  )}
                  <button className="btn btn-small" onClick={() => onReplace(i)} aria-label={`${gone.has(p.id) ? 'Redonner' : 'Changer'} la photo${n}`}>{gone.has(p.id) ? 'Redonner' : 'Changer'}</button>
                  <button className="btn btn-small" onClick={() => onRemove(i)} aria-label={`Retirer la photo${n}`}>Retirer</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
