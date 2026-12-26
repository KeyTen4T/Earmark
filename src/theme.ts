// ---- Themes. Ember is the original look and the default. A theme is chosen per device (Settings → Look).
// `C` is one object changed in place by applyTheme, so every style that reads C.x while it renders follows the
// theme; App redraws the screens when it changes (subscribeTheme). Nothing may copy a colour out of C at load time.

import { mixColor } from './contrast';

export type ThemeName = 'ember' | 'midnight' | 'paper' | 'forest' | 'black' | 'christmas';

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
/** `festive`: the theme also draws falling snow and a row of trees (`src/components/Festive.tsx`). */
/** `month` (0 = January): the theme can be picked only in that month; outside it a choice of it shows as Paper. */
type Theme = { name: string; note: string; dark: boolean; festive?: boolean; month?: number; colors: Palette };

/** The trees and snow of a festive theme. Artwork, so the same in every festive theme. */
export const FESTIVE = {
  pine: '#2E6B47', pineDark: '#235637', trunk: '#6B4A2E', star: '#E8B931', bauble: '#C8323A', baubleGold: '#E8B931',
  snow: '#FFFFFF', snowEdge: 'rgba(100,128,144,0.55)',
};

const HC_DARK = { hc: '#7C5CFF', hcIcon: '#B9A8FF', hcText: '#D8CEFF' };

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
    good: '#1F7A43', danger: '#B3261E', hc: '#6B4FD8', hcIcon: '#6B4FD8', hcText: '#4B34B0', knob: '#A94A22', thumb: '#FFFFFF' } },
  forest: { name: 'Forest', note: 'Deep green-grey, brass accent', dark: true, colors: {
    bg: '#0F1411', surface: '#171E19', elevated: '#1E2620', hover: 'rgba(255,255,255,0.06)', line: '#2B362E',
    text: '#EAF0E6', sub: '#A9B8A8', faint: '#8C9C8B', accent: '#C9B26B', accentDeep: '#A8924F', accentInk: '#16140A',
    good: '#5EE08F', danger: '#FF7B7B', ...HC_DARK, knob: '#EAF0E6', thumb: '#EAF0E6' } },
  black: { name: 'True black', note: 'For OLED screens, saves battery', dark: true, colors: {
    bg: '#000000', surface: '#0E0D0B', elevated: '#1A1714', hover: 'rgba(255,255,255,0.07)', line: '#26221C',
    text: '#F6EEDF', sub: '#B8AC9A', faint: '#958A79', accent: '#F2B25C', accentDeep: '#E8834A', accentInk: '#1A1205',
    good: '#4ADE80', danger: '#FF6B6B', ...HC_DARK, knob: '#FFFFFF', thumb: '#F6EEDF' } },
  christmas: { name: 'Christmas', note: 'Snowy white, Christmas red, falling snow. December only', dark: false, festive: true, month: 11, colors: {
    bg: '#E8EFEF', surface: '#FFFFFF', elevated: '#FFFFFF', hover: 'rgba(0,0,0,0.05)', line: '#D3DEDC',
    text: '#1C2B23', sub: '#46574D', faint: '#5E6E65', accent: '#B3262D', accentDeep: '#8E1C22', accentInk: '#FFFFFF',
    good: '#1F7A43', danger: '#C0392B', hc: '#6B4FD8', hcIcon: '#6B4FD8', hcText: '#4B34B0', knob: '#B3262D', thumb: '#FFFFFF' } },
};
export const THEME_ORDER: ThemeName[] = ['ember', 'midnight', 'paper', 'forest', 'black', 'christmas'];
/** Whether a theme can be picked (and shows) on this date: a seasonal one only in its month, by the device's clock. */
export const themeAvailable = (name: ThemeName, now = new Date()) => { const m = THEMES[name].month; return m == null || now.getMonth() === m; };
export const isThemeName = (v: unknown): v is ThemeName => typeof v === 'string' && v in THEMES;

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
export const isFestive = () => !!THEMES[current].festive;
/** Changes every time the theme does; a key on what must redraw. */
export const themeVersion = () => version;

/** Whether text on an accent wash should take the deeper accent: light themes need it to reach 4.5:1. */
export const accentOnWashColor = (colors: Palette, dark: boolean) => (dark ? colors.accent : colors.accentDeep);
/** Accent-coloured text on an accentWash background, darker on light themes. */
export const accentOnWash = () => accentOnWashColor(C, isDarkTheme());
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
 * one (Paper, Christmas) and Paper otherwise; in dark mode the chosen theme when it is dark and Ember otherwise.
 * Off, or with the mode unknown, the choice. A seasonal choice out of season counts as Paper.
 */
export function resolveTheme(chosen: ThemeName, follow: boolean, scheme: string | null | undefined, now = new Date()): ThemeName {
  const pick = themeAvailable(chosen, now) ? chosen : 'paper';
  if (!follow || (scheme !== 'light' && scheme !== 'dark')) return pick;
  const light = !THEMES[pick].dark;
  if (scheme === 'light') return light ? pick : 'paper';
  return light ? 'ember' : pick;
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
