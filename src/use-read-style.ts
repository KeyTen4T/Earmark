import { useEffect, useState } from 'react';
import type { ReadStyle } from './read-style';
import { loadReadStyle, saveReadStyle } from './storage';

// The listener's choice (Settings → Look → Read-along), kept on this device.
let chosen: ReadStyle = 'scroll';
const listeners = new Set<() => void>();

/** Loads the choice; called once by App before the first screen. */
export async function initReadStyle() { chosen = await loadReadStyle(); }

export function chooseReadStyle(style: ReadStyle) {
  chosen = style;
  void saveReadStyle(style);
  listeners.forEach((f) => f());
}

export function useReadStyle(): ReadStyle {
  const [style, setStyle] = useState(chosen);
  useEffect(() => {
    const f = () => setStyle(chosen);
    f();
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return style;
}
