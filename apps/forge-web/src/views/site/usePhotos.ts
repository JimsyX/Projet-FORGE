import { sitePhotos, type PhotoSource, type Site } from '@eco/site';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPhoto } from './store.ts';

/**
 * Les images des photos d'un site, lues sur l'appareil. `gone` : celles qui n'y sont pas ; tant qu'une
 * photo n'a pas été cherchée, elle n'est dans aucune des deux listes.
 */
export function usePhotos(projectId: string, site: Site | undefined): { src: PhotoSource; gone: ReadonlySet<string>; add(id: string, image: Blob): void } {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const made = useRef<string[]>([]);
  const alive = useRef(true);

  const add = useCallback((id: string, image: Blob) => {
    asked.current.add(id);
    const url = URL.createObjectURL(image);
    made.current.push(url);
    setUrls((all) => new Map(all).set(id, url));
    setGone((all) => (all.has(id) ? new Set([...all].filter((x) => x !== id)) : all));
  }, []);

  const wanted = useMemo(() => (site ? [...new Set(sitePhotos(site).map((p) => p.id))].join(' ') : ''), [site]);
  useEffect(() => {
    for (const id of wanted.split(' ')) {
      if (!id || asked.current.has(id)) continue;
      asked.current.add(id);
      getPhoto(projectId, id).then(
        (kept) => {
          if (!alive.current) return;
          if (kept) add(id, new Blob([kept.bytes as BlobPart], { type: kept.type }));
          else setGone((all) => new Set(all).add(id));
        },
        () => alive.current && setGone((all) => new Set(all).add(id)),
      );
    }
  }, [projectId, wanted, add]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const url of made.current) URL.revokeObjectURL(url);
    };
  }, []);

  const src = useCallback<PhotoSource>((photo) => urls.get(photo.id), [urls]);
  return { src, gone, add };
}
