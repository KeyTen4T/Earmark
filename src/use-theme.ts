import { useEffect, useState } from 'react';
import { AppState, Appearance } from 'react-native';
import { applyTheme, resolveTheme, subscribeTheme, themeVersion, type ThemeName } from './theme';
import { loadThemeFollow, loadThemeName, saveThemeFollow, saveThemeName } from './storage';

/** Re-renders the caller when the theme changes; the number changes with it, for use as a key. */
export function useThemeVersion(): number {
  const [v, setV] = useState(themeVersion());
  useEffect(() => subscribeTheme(() => setV(themeVersion())), []);
  return v;
}

// The listener's choices (Settings → Look), kept on this device. What is shown follows from them and the phone's mode.
let chosen: ThemeName = 'ember';
let follow = false;
const show = () => applyTheme(resolveTheme(chosen, follow, Appearance.getColorScheme()));

let started = false;
/** Loads the choices and shows the theme; called once by App before the first screen. */
export async function initTheme() {
  [chosen, follow] = await Promise.all([loadThemeName(), loadThemeFollow()]);
  show();
  if (started) return;
  started = true;
  Appearance.addChangeListener(() => { if (follow) show(); });
  // Coming back to the app checks the date again, so a seasonal theme ends (or starts) without a restart.
  AppState.addEventListener('change', (s) => { if (s === 'active') show(); });
}

export const themePrefs = () => ({ chosen, follow });
export function chooseTheme(name: ThemeName) { chosen = name; void saveThemeName(name); show(); }
export function setFollowPhone(on: boolean) { follow = on; void saveThemeFollow(on); show(); }
