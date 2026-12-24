import { useEffect, useState } from 'react';
import { subscribeTheme, themeVersion } from './theme';

/** Re-renders the caller when the theme changes; the number changes with it, for use as a key. */
export function useThemeVersion(): number {
  const [v, setV] = useState(themeVersion());
  useEffect(() => subscribeTheme(() => setV(themeVersion())), []);
  return v;
}
