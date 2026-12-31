/**
 * « Mes personnages » (14q-3b) dans Forge installé, sur l'émulateur Android (emulator.sh) : on crée un personnage,
 * on modèle son visage d'un vrai doigt, on change son corps et sa peau (14q-3c), puis on rouvre Forge et il est
 * toujours là.
 *
 *   node --experimental-transform-types tests/android/characters.ts creer|retrouver
 */
import { setTimeout as wait } from 'node:timers/promises';
import { ask, check, finish, read, until } from './page.ts';

const step = process.argv[2];
if (step !== 'creer' && step !== 'retrouver') throw new Error('usage : characters.ts creer|retrouver');
const at = (id: string) => `document.querySelector('[data-testid="${id}"]')`;
const click = async (id: string) => {
  await until(id, at(id));
  await read(`${at(id)}.click()`);
};
const kept = () => read<{ name: string; recipe: { fine: Record<string, number>; height: number; veins: number; nails: string } }[]>(`JSON.parse(localStorage.getItem('forge.characters.v1') ?? '[]')`);
/** Pousse un curseur jusqu'à cette valeur. */
const push = (id: string, value: number) => read(`(() => { const s = ${at(id)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, '${value}'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const counts = () => read<number[]>(`['full', 'light'].map((k) => Number(${at('character-view')}.dataset[k]))`);

await read(`void (location.hash = '#/personnages')`);

if (step === 'creer') {
  await click('start-Inès');
  const ms = await until('le personnage', `${at('character-view')}?.dataset.ready`, 90);
  console.log(`forge: personnage montré en ${(ms / 1000).toFixed(1)} s`);

  // Un doigt posé sur son visage, glissé vers l'extérieur.
  const box = await read<{ x: number; y: number }>(`(() => { const b = ${at('character-view')}.querySelector('canvas').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height * 0.58 }; })()`);
  await wait(1500);
  await ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [box] });
  for (const dx of [10, 20, 30, 40]) await ask('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + dx, y: box.y }] });
  await ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until('le visage modelé', `Object.keys(JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.fine).length > 0`, 20);
  const [{ recipe }] = (await kept()) as [Awaited<ReturnType<typeof kept>>[0]];
  console.log(`forge: visage modelé au doigt : ${Object.entries(recipe.fine).map(([id, v]) => `${id}=${v}`).join(' ')}`);

  // Son corps, en maillot de bain : il grandit sans être rechargé.
  await click('tab-corps');
  // Sans ses chaussures, il a un morceau de moins : il est rechargé une fois, puis plus jamais.
  await until('son maillot de bain', `${at('character-view')}.dataset.full === '2' && /m$/.test(${at('character-height')}?.textContent ?? '')`);
  const small = await read<string>(`${at('character-height')}.textContent`);
  const [full] = await counts();
  await push('body-height', 0.9);
  await until('plus grand', `${at('character-height')}.textContent !== ${JSON.stringify(small)}`, 20);
  await until('gardé', `JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.height === 0.9`, 20);
  const [again, light] = await counts();
  check(again === full && light! > 0, `Le personnage a été rechargé en entier (${full} → ${again}) au lieu d'être remodelé (${light}).`);
  console.log(`forge: corps vu en direct : ${small} → ${await read<string>(`${at('character-height')}.textContent`)}, sans rechargement`);

  // Sa peau, vue de près : ses veines et ses ongles, toujours sans rechargement.
  await click('tab-peau');
  await click('skin-mains');
  await until('le réglage des veines', at('skin-veins'), 20);
  const [, before] = await counts();
  const start = Date.now();
  await push('skin-veins', 0.8);
  await until('sa peau refaite', `Number(${at('character-view')}.dataset.light) > ${before}`, 30);
  console.log(`forge: peau refaite en ${Date.now() - start} ms`);
  await click('nails-1f8f8f');
  await until('ses ongles', `JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.nails === '#1f8f8f'`, 20);
  check((await counts())[0] === full, 'Le personnage a été rechargé en entier pour sa peau.');

  // « Mesurer sur cet appareil » (ADR-180). L'émulateur n'est pas un téléphone : ses chiffres sont notés, jamais jugés.
  await click('skin-measure');
  await until('la mesure de la peau', at('skin-speed'), 90);
  console.log(`forge: mesure de la peau : ${(await read<string>(`${at('skin-speed')}.innerText`)).replace(/\s+/g, ' ')}`);
} else {
  await click('character-card');
  await until('le personnage', `${at('character-view')}?.dataset.ready`, 90);
  const [character] = await kept();
  check(character?.name === 'Inès' && character.recipe.height === 0.9 && character.recipe.veins === 0.8 && character.recipe.nails === '#1f8f8f' && Object.keys(character.recipe.fine).length > 0, `Le personnage n'est plus le même : ${JSON.stringify(character)}`);
  console.log('forge: personnage retrouvé, le même');
}
finish();
