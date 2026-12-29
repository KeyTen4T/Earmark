// One place that decides between the phone layout and the desktop one (sidebar, wide grids, dialogs).
import { Platform, useWindowDimensions } from 'react-native';
import { C, accentWash, subscribeTheme } from './theme';

export const SIDEBAR_WIDTH = 236;
/** Side padding the desktop shell puts around each screen. */
export const DESKTOP_GUTTER = 16;
/** Android TV: a landscape, remote-driven screen that takes the desktop layout. */
export const isTV = Platform.OS === 'android' && Platform.isTV;

export function useLayout() {
  const { width, height } = useWindowDimensions();
  // A narrow desktop window falls back to the phone layout rather than squeezing the sidebar in.
  // A TV always takes the wide layout: the phone one relies on touch (drag sheets, swipe rows).
  const wide = isTV || (Platform.OS === 'web' && width >= 900);
  return {
    wide,
    width,
    height,
    /** Width a screen has to lay itself out in. */
    contentWidth: wide ? width - SIDEBAR_WIDTH - DESKTOP_GUTTER * 2 : width,
    /** Width of a sheet: the full screen on a phone, a centred dialog on desktop. */
    dialogWidth: wide ? Math.min(560, width - 80) : width,
  };
}

let watchingTheme = false;

/** Scrollbars, text selection and the keyboard's focus ring in the theme's colours, and no ring on mouse clicks. */
export function applyDesktopStyles() {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as any).document;
  if (!doc) return;
  const root = doc.documentElement;
  const syncColors = () => {
    for (const [name, color] of [['accent', C.accent], ['bg', C.bg], ['line', C.line], ['faint', C.faint], ['selection', accentWash(0.35)]]) root?.style?.setProperty(`--earmark-${name}`, color);
  };
  syncColors();
  if (!watchingTheme) {
    watchingTheme = true;
    subscribeTheme(syncColors);
  }
  if (doc.getElementById('earmark-desktop-css')) return;
  const el = doc.createElement('style');
  el.id = 'earmark-desktop-css';
  el.textContent = `
    html, body { background: var(--earmark-bg); }
    * { scrollbar-width: thin; scrollbar-color: var(--earmark-line) transparent; }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-thumb { background: var(--earmark-line); border-radius: 5px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--earmark-faint); }
    ::-webkit-scrollbar-track { background: transparent; }
    input, textarea { outline: none; }
    :focus-visible { outline: 2px solid var(--earmark-accent); outline-offset: 2px; }
    input:focus-visible, textarea:focus-visible { outline: none; }
    ::selection { background: var(--earmark-selection); }
  `;
  doc.head.appendChild(el);
}
