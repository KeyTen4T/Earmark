// One place that decides between the phone layout and the desktop one (sidebar, wide grids, dialogs).
import { Platform, useWindowDimensions } from 'react-native';
import { C, subscribeTheme } from './theme';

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

/** Dark scrollbars and no focus rings on mouse clicks, with the theme's accent for the keyboard's. */
export function applyDesktopStyles() {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as any).document;
  if (!doc) return;
  const root = doc.documentElement;
  const syncAccent = () => root?.style?.setProperty('--earmark-accent', C.accent);
  syncAccent();
  if (!watchingTheme) {
    watchingTheme = true;
    subscribeTheme(syncAccent);
  }
  if (doc.getElementById('earmark-desktop-css')) return;
  const el = doc.createElement('style');
  el.id = 'earmark-desktop-css';
  el.textContent = `
    html, body { background: #12100D; }
    * { scrollbar-width: thin; scrollbar-color: #352D24 transparent; }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-thumb { background: #352D24; border-radius: 5px; }
    ::-webkit-scrollbar-thumb:hover { background: #4D4235; }
    ::-webkit-scrollbar-track { background: transparent; }
    input, textarea { outline: none; }
    :focus-visible { outline: 2px solid var(--earmark-accent); outline-offset: 2px; }
    input:focus-visible, textarea:focus-visible { outline: none; }
    ::selection { background: rgba(242,178,92,0.35); }
  `;
  doc.head.appendChild(el);
}
