/**
 * Les thèmes d'un site (15-3a) : des couleurs et une écriture, choisies ensemble.
 *
 * Les lettres sont celles de l'appareil du visiteur : rien à télécharger, la page s'affiche tout de
 * suite. Chaque texte reste lisible sur son fond : test/themes.test.ts le mesure (4,5 : 1 au moins).
 */
export type ThemeId = 'clair' | 'terre' | 'foret' | 'douceur' | 'aurore' | 'nuit';

export interface Theme {
  id: ThemeId;
  name: string;
  /** Fond de la page, et fond d'un bloc sur deux. */
  bg: string;
  bg2: string;
  /** Texte, et texte plus discret. */
  ink: string;
  soft: string;
  /** Boutons et prix, et le texte écrit dessus. */
  accent: string;
  on: string;
  /** Fond de la bannière sans photo (une ou deux couleurs), et son texte. */
  hero: readonly [string, string];
  heroInk: string;
  /** Le bouton de la bannière et son texte, si les couleurs du thème s'y perdraient. */
  heroButton?: readonly [string, string];
  /** Écriture des textes et des titres. */
  font: string;
  head: string;
  /** Arrondi des boutons, des cartes et des photos. */
  round: string;
  dark?: boolean;
}

const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, Ubuntu, 'Noto Sans', sans-serif";
const SERIF = "'Iowan Old Style', 'Palatino Linotype', 'URW Palladio L', P052, 'Noto Serif', Georgia, serif";
const HUMAN = "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', 'Noto Sans', sans-serif";
const ROUND = "ui-rounded, 'Hiragino Maru Gothic ProN', Quicksand, Comfortaa, Nunito, 'Arial Rounded MT Bold', Calibri, 'Noto Sans', sans-serif";

export const THEMES: readonly Theme[] = [
  { id: 'clair', name: 'Clair', bg: '#ffffff', bg2: '#f3f5f9', ink: '#15181f', soft: '#545c6b', accent: '#2450d8', on: '#ffffff', hero: ['#e9eefc', '#f7f9ff'], heroInk: '#15181f', font: SANS, head: SANS, round: '0.75rem' },
  { id: 'terre', name: 'Terre', bg: '#fbf6ee', bg2: '#f3e9da', ink: '#2b2019', soft: '#66564a', accent: '#a13f1c', on: '#ffffff', hero: ['#ecd9bf', '#f7ecdc'], heroInk: '#2b2019', font: SERIF, head: SERIF, round: '0.25rem' },
  { id: 'foret', name: 'Forêt', bg: '#f6f9f4', bg2: '#e6efe2', ink: '#14231a', soft: '#4a5c50', accent: '#1f6a3d', on: '#ffffff', hero: ['#173c28', '#24573b'], heroInk: '#f3f9f1', heroButton: ['#f3f9f1', '#173c28'], font: HUMAN, head: HUMAN, round: '0.5rem' },
  { id: 'douceur', name: 'Douceur', bg: '#fff8f8', bg2: '#fdecee', ink: '#34191f', soft: '#74535b', accent: '#b0325a', on: '#ffffff', hero: ['#fbd9df', '#fff0ec'], heroInk: '#34191f', font: ROUND, head: ROUND, round: '1.4rem' },
  { id: 'aurore', name: 'Aurore', bg: '#13111d', bg2: '#1c1929', ink: '#f2effa', soft: '#b8b1cd', accent: '#ff8d5c', on: '#1c0b10', hero: ['#40206a', '#7d2a5f'], heroInk: '#ffffff', font: SANS, head: SANS, round: '1rem', dark: true },
  { id: 'nuit', name: 'Nuit', bg: '#0e1013', bg2: '#171a1f', ink: '#eceef2', soft: '#a9b0bb', accent: '#f1c75b', on: '#1b1503', hero: ['#0e1013', '#262b33'], heroInk: '#ffffff', font: SANS, head: SERIF, round: '0', dark: true },
];

export const themeOf = (id: ThemeId): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]!;
