import { double } from './partage.ts';
/** Un worker écrit en module : ses appels, ses fichiers, son adresse. */
self.onmessage = async (e: MessageEvent<number>) => {
  const carte = (await (await fetch('/donnees/carte.json')).json()) as { cases: number };
  const absent = (await fetch('/donnees/absent.json')).status;
  const tardif = (await import('./tardif-worker.ts')).default;
  self.postMessage({ calcul: double(e.data), cases: carte.cases, absent, tardif: tardif(1), origine: new URL('/x', self.location.href).pathname, base: typeof indexedDB });
};
