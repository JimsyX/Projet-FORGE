/** Le worker qui fabrique les peaux. La page lui envoie les images ; il ne lit rien lui-même. */
import { createSkinMaker, type MadeSkin, type SkinJob } from './skin-maker.ts';

/** `files` : les images que ce worker n'a pas encore reçues. */
export interface SkinRequest {
  id: number;
  job: SkinJob;
  files: [name: string, bytes: Uint8Array<ArrayBuffer>][];
}
export type SkinReply = { id: number; made: MadeSkin } | { id: number; problem: string };

const received = new Map<string, Uint8Array<ArrayBuffer>>();
const make = createSkinMaker(
  {
    open: (size) => new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true }),
    encode: (drawing, quality) => (drawing.canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality }),
  },
  async (name) => {
    const bytes = received.get(name);
    if (!bytes) throw new Error(`Image pas reçue : ${name}.`);
    return bytes;
  },
);

const scope = self as unknown as { onmessage: ((e: MessageEvent<SkinRequest>) => void) | null; postMessage(reply: SkinReply, transfer?: Transferable[]): void };
scope.onmessage = ({ data: { id, job, files } }) => {
  for (const [name, bytes] of files) received.set(name, bytes);
  make(job).then(
    (made) => scope.postMessage({ id, made }, [made.color.buffer, made.relief.buffer]),
    (e: unknown) => scope.postMessage({ id, problem: e instanceof Error ? e.message : String(e) }),
  );
};
