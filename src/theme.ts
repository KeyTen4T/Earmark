// ---- Themes. Ember is the original look and the default. A theme is chosen per device (Settings → Look).
// `C` is one object changed in place by applyTheme, so every style that reads C.x while it renders follows the
// theme; App redraws the screens when it changes (subscribeTheme). Nothing may copy a colour out of C at load time.

import { mixColor } from './contrast';

export type ThemeName = 'ember' | 'midnight' | 'paper' | 'forest' | 'black' | 'graphite' | 'lagoon' | 'plum' | 'claret' | 'mist' | 'sage' | 'blossom';

type Palette = {
  bg: string; surface: string; elevated: string; hover: string; line: string; text: string; sub: string; faint: string;
  accent: string; accentDeep: string; accentInk: string; good: string; danger: string;
  /** Hardcover's own colour, for what links to it: the border, the icon and the text on it. */
  hc: string; hcIcon: string; hcText: string;
  /** The seek bar's handle. */
  knob: string;
  /** A switch's knob. */
  thumb: string;
};
type Theme = { name: string; note: string; dark: boolean; colors: Palette };

const HC_DARK = { hc: '#7C5CFF', hcIcon: '#B9A8FF', hcText: '#D8CEFF' };
const HC_LIGHT = { hc: '#6B4FD8', hcIcon: '#6B4FD8', hcText: '#4B34B0' };

export const THEMES: Record<ThemeName, Theme> = {
  ember: { name: 'Ember', note: 'Warm dark, amber accent', dark: true, colors: {
    bg: '#12100D', surface: '#1B1713', elevated: '#241F19', hover: 'rgba(255,255,255,0.06)', line: '#352D24',
    text: '#F6EEDF', sub: '#B8AC9A', faint: '#948875', accent: '#F2B25C', accentDeep: '#E8834A', accentInk: '#1A1205',
    good: '#4ADE80', danger: '#FF6B6B', ...HC_DARK, knob: '#FFFFFF', thumb: '#F6EEDF' } },
  midnight: { name: 'Midnight', note: 'Cool blue-black, sky accent', dark: true, colors: {
    bg: '#0E1116', surface: '#161B22', elevated: '#1D232C', hover: 'rgba(255,255,255,0.06)', line: '#2A3240',
    text: '#E8EDF4', sub: '#A3AFC0', faint: '#8A96A8', accent: '#7FB2E5', accentDeep: '#5A8FCC', accentInk: '#0A1420',
    good: '#4ADE80', danger: '#FF7B7B', ...HC_DARK, knob: '#E8EDF4', thumb: '#E8EDF4' } },
  paper: { name: 'Paper', note: 'Light: cream page, clay accent', dark: false, colors: {
    bg: '#F6F1E7', surface: '#FFFDF8', elevated: '#FFFFFF', hover: 'rgba(0,0,0,0.05)', line: '#E2D8C6',
    text: '#2A2118', sub: '#5E5244', faint: '#6F6252', accent: '#A94A22', accentDeep: '#8E3D1A', accentInk: '#FFFFFF',
    good: '#1F7A43', danger: '#B3261E', ...HC_LIGHT, knob: '#A94A22', thumb: '#FFFFFF' } },
  forest: { name: 'Forest', note: 'Deep green-grey, brass accent', dark: true, colors: {
    bg: '#0F1411', surface: '#171E19', elevated: '#1E2620', hover: 'rgba(255,255,255,0.06)', line: '#2B362E',
    text: '#EAF0E6', sub: '#A9B8A8', faint: '#8C9C8B', accent: '#C9B26B', accentDeep: '#A8924F', accentInk: '#16140A',
    good: '#5EE08F', danger: '#FF7B7B', ...HC_DARK, knob: '#EAF0E6', thumb: '#EAF0E6' } },
  black: { name: 'True black', note: 'For OLED screens, saves battery', dark: true, colors: {
    bg: '#000000', surface: '#0E0D0B', elevated: '#1A1714', hover: 'rgba(255,255,255,0.07)', line: '#26221C',
    text: '#F6EEDF', sub: '#B8AC9A', faint: '#958A79', accent: '#F2B25C', accentDeep: '#E8834A', accentInk: '#1A1205',
    good: '#4ADE80', danger: '#FF6B6B', ...HC_DARK, knob: '#FFFFFF', thumb: '#F6EEDF' } },
  graphite: { name: 'Graphite', note: 'Neutral grey, silver accent', dark: true, colors: {
    bg: '#121212', surface: '#1B1B1C', elevated: '#242426', hover: 'rgba(255,255,255,0.06)', line: '#363638',
    text: '#F0F0F0', sub: '#B4B4B6', faint: '#949496', accent: '#D6D8DC', accentDeep: '#A9ADB5', accentInk: '#141414',
    good: '#4ADE80', danger: '#FF7B7B', ...HC_DARK, knob: '#FFFFFF', thumb: '#F0F0F0' } },
  lagoon: { name: 'Lagoon', note: 'Deep teal, seafoam accent', dark: true, colors: {
    bg: '#0A1516', surface: '#112021', elevated: '#182A2B', hover: 'rgba(255,255,255,0.06)', line: '#24403F',
    text: '#E4F2F0', sub: '#A2BAB7', faint: '#86A09D', accent: '#5FD3BC', accentDeep: '#35A893', accentInk: '#06201B',
    good: '#7BE38B', danger: '#FF7F7A', ...HC_DARK, knob: '#E4F2F0', thumb: '#E4F2F0' } },
  plum: { name: 'Plum', note: 'Aubergine, lilac accent', dark: true, colors: {
    bg: '#15101A', surface: '#1F1826', elevated: '#292032', hover: 'rgba(255,255,255,0.06)', line: '#3D3149',
    text: '#F1EAF6', sub: '#BBADC6', faint: '#9C8DA9', accent: '#CFA2F2', accentDeep: '#A874D6', accentInk: '#1E0F2B',
    good: '#4ADE80', danger: '#FF7B86', ...HC_DARK, knob: '#F1EAF6', thumb: '#F1EAF6' } },
  claret: { name: 'Claret', note: 'Dark wine, blush accent', dark: true, colors: {
    bg: '#180D0F', surface: '#231417', elevated: '#2E1B1F', hover: 'rgba(255,255,255,0.06)', line: '#46292F',
    text: '#F8E9E8', sub: '#C8AAAB', faint: '#AB8B8D', accent: '#F3B4BC', accentDeep: '#CF7885', accentInk: '#2A0B0E',
    good: '#4ADE80', danger: '#FF6F61', ...HC_DARK, knob: '#F8E9E8', thumb: '#F8E9E8' } },
  mist: { name: 'Mist', note: 'Light: cool grey, deep blue accent', dark: false, colors: {
    bg: '#EEF2F6', surface: '#FAFCFE', elevated: '#FFFFFF', hover: 'rgba(0,0,0,0.05)', line: '#D3DCE6',
    text: '#1A2430', sub: '#465566', faint: '#566577', accent: '#1F5FA8', accentDeep: '#184B86', accentInk: '#FFFFFF',
    good: '#1F7A43', danger: '#B3261E', ...HC_LIGHT, knob: '#1F5FA8', thumb: '#FFFFFF' } },
  sage: { name: 'Sage', note: 'Light: soft green, pine accent', dark: false, colors: {
    bg: '#EEF3EA', surface: '#FAFDF7', elevated: '#FFFFFF', hover: 'rgba(0,0,0,0.05)', line: '#D2DDCA',
    text: '#1C261B', sub: '#48573F', faint: '#586850', accent: '#2F6B45', accentDeep: '#245436', accentInk: '#FFFFFF',
    good: '#1F7A43', danger: '#B3261E', ...HC_LIGHT, knob: '#2F6B45', thumb: '#FFFFFF' } },
  blossom: { name: 'Blossom', note: 'Light: pale pink, raspberry accent', dark: false, colors: {
    bg: '#FBF0F2', surface: '#FFFBFC', elevated: '#FFFFFF', hover: 'rgba(0,0,0,0.05)', line: '#EBD3D9',
    text: '#2E1A20', sub: '#654B53', faint: '#765A63', accent: '#A82A5C', accentDeep: '#872049', accentInk: '#FFFFFF',
    good: '#1F7A43', danger: '#B3261E', ...HC_LIGHT, knob: '#A82A5C', thumb: '#FFFFFF' } },
};
/** As the picker shows them: the dark ones, then the light ones. */
export const THEME_ORDER: ThemeName[] = ['ember', 'midnight', 'forest', 'black', 'graphite', 'lagoon', 'plum', 'claret', 'paper', 'mist', 'sage', 'blossom'];
export const isThemeName = (v: unknown): v is ThemeName => typeof v === 'string' && v in THEMES;
/** The stored choice. Christmas, a light theme up to 1.3.61, is Paper now. */
export const storedTheme = (v: unknown): ThemeName => (isThemeName(v) ? v : v === 'christmas' ? 'paper' : 'ember');

export const C: Palette = { ...THEMES.ember.colors };

let current: ThemeName = 'ember';
let version = 0;
const listeners = new Set<() => void>();

/** "#RRGGBB" as "r,g,b". */
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');

/** The accent and the background, see-through. */
export const accentWash = (opacity: number) => `rgba(${rgb(C.accent)},${opacity})`;
/** Hardcover's colour, see-through. */
export const hcWash = (opacity: number) => `rgba(${rgb(C.hc)},${opacity})`;
export const bgWash = (opacity: number) => `rgba(${rgb(C.bg)},${opacity})`;
/** The text colour, see-through: light on a dark theme, dark on a light one. */
export const textWash = (opacity: number) => `rgba(${rgb(C.text)},${opacity})`;
/** A light veil on a dark theme, a dark one on a light theme: for pressed states, pill backgrounds and tracks. */
export const tint = (opacity: number) => (THEMES[current].dark ? `rgba(255,255,255,${opacity})` : `rgba(0,0,0,${opacity * 0.9})`);

export const themeName = () => current;
export const isDarkTheme = () => THEMES[current].dark;
/** Changes every time the theme does; a key on what must redraw. */
export const themeVersion = () => version;

/** Whether text on an accent wash should take the deeper accent: light themes need it to reach 4.5:1. */
export const accentOnWashColor = (colors: Palette, dark: boolean) => (dark ? colors.accent : colors.accentDeep);
/** Accent-coloured text on an accentWash background, darker on light themes. */
export const accentOnWash = () => accentOnWashColor(C, isDarkTheme());
/** A theme colour for the dark pills that lie on a cover. Those are dark in every theme, so a light theme's own colours are lightened to be seen. */
export const onPill = (color: string, dark = isDarkTheme()) => (dark ? color : mixColor('#FFFFFF', color, 0.7));
/** How dim the read-along's other paragraphs are: deeper on light themes to keep 4.5:1. */
export const readalongDim = (dark = isDarkTheme()) => (dark ? 0.62 : 0.7);

const LIGHT_BADGE: Record<string, string> = {
  '#4ADE80': '#166534', '#FF6B6B': '#B42318', '#E08D3C': '#9A5B13', '#2BB673': '#0E7A4B', '#3D7BFF': '#1D4ED8',
};
/** Hard-coded badge colours keep their brightness on dark themes; light themes get darker versions. */
export function badgeColor(color: string, dark = isDarkTheme()): string {
  return dark ? color : LIGHT_BADGE[color.toUpperCase()] ?? color;
}

/** The setup page's backdrop: today's warm brown on dark themes, a light accent wash on light ones. */
export function setupBackdrop(name: ThemeName = current): [string, string, string] {
  const t = THEMES[name];
  if (t.dark) return ['#3B1F0A', '#1F140D', t.colors.bg];
  return [
    mixColor(t.colors.accent, t.colors.surface, 0.08),
    mixColor(t.colors.accent, t.colors.surface, 0.04),
    t.colors.bg,
  ];
}

/**
 * The theme to show. With "Match the phone's dark mode" on, a phone in light mode gets the chosen theme when it is a light
 * one and Paper otherwise; in dark mode the chosen theme when it is dark and Ember otherwise.
 * Off, or with the mode unknown, the choice.
 */
export function resolveTheme(chosen: ThemeName, follow: boolean, scheme: string | null | undefined): ThemeName {
  if (!follow || (scheme !== 'light' && scheme !== 'dark')) return chosen;
  const light = !THEMES[chosen].dark;
  if (scheme === 'light') return light ? chosen : 'paper';
  return light ? 'ember' : chosen;
}

export function applyTheme(name: ThemeName) {
  if (!isThemeName(name) || name === current) return;
  current = name;
  Object.assign(C, THEMES[name].colors);
  for (const k of Object.keys(T) as (keyof typeof T)[]) T[k].color = TEXT_COLOR[k]();
  version++;
  listeners.forEach((f) => f());
}
export function subscribeTheme(f: () => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

export const R = { sm: 8, md: 14, lg: 22, xl: 30, pill: 999 };

/**
 * Literata, for the names of books and the text of read-alongs; everything else keeps the device's own font.
 * Each weight is its own family (loaded in App.tsx), so the weight stays 'normal': asking for bold as well makes
 * Android fall back to the system font and browsers thicken it artificially.
 */
export const SERIF = 'Literata';
// The line height is set because Literata's own is half as tall again as its letters, which spreads long titles out.
// Not below 1.4: Android cuts anything outside the last line, and at 1.3 the tails of g and y were cut off.
export const bookFont = (fontSize: number) => ({ fontFamily: 'Literata-SemiBold', fontWeight: 'normal' as const, letterSpacing: 0, fontSize, lineHeight: Math.ceil(fontSize * 1.4) });

export const T = {
  hero: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.8, color: C.text },
  h2: { fontSize: 20, fontWeight: '700' as const, letterSpacing: -0.3, color: C.text },
  title: { fontSize: 16, fontWeight: '600' as const, color: C.text },
  body: { fontSize: 14, color: C.sub },
  small: { fontSize: 12, color: C.faint },
  label: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.2, color: C.faint, textTransform: 'uppercase' as const },
};
/** Which palette colour each text style takes, for applyTheme. */
const TEXT_COLOR: Record<keyof typeof T, () => string> = {
  hero: () => C.text, h2: () => C.text, title: () => C.text, body: () => C.sub, small: () => C.faint, label: () => C.faint,
};

// Cover gradients for books with no artwork; picked deterministically from the title.
const PALETTES: [string, string][] = [
  ['#FF7A3D', '#7C2D92'], ['#3D7BFF', '#1B1F6B'], ['#22C3A6', '#0B4F6C'], ['#FF4D8D', '#4A1B6B'],
  ['#F5B400', '#B23A00'], ['#7C5CFF', '#21124F'], ['#00B4D8', '#3A0CA3'], ['#E76F51', '#264653'],
];
export function paletteFor(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return PALETTES[Math.abs(h) % PALETTES.length];
}

export function fmtTime(s: number) {
  const t = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

/** Coarse duration for an estimate, e.g. "6 h 40 m" or "40 m". */
export function fmtApprox(s: number) {
  const mins = Math.max(0, Math.round((s || 0) / 60));
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h && m) return `${h} h ${m} m`;
  if (h) return `${h} h`;
  return `${m} m`;
}

// The title/format logic is pure so it runs under the Node test runner; see src/titles.ts.
export { prettyName, audioTags } from './titles';

/** Percentage string typed for React Native's DimensionValue. */
export const pct = (fraction: number) => `${Math.max(0, Math.min(1, fraction || 0)) * 100}%` as `${number}%`;
