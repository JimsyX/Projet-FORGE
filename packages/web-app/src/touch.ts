/** Cet appareil se touche-t-il ? Et n'a-t-il que cela (un téléphone, une tablette) ? */
// Un écran qui accepte aussi un stylet : les navigateurs Android d'avant l'été 2023 ne parlent que du stylet
// (issues.chromium.org/40878325). Le nombre de doigts, lui, est juste.
export const touchable = (): boolean => navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches;
export const onlyTouch = (): boolean => matchMedia('(pointer: coarse), (hover: none)').matches;
