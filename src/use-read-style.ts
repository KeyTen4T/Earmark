import { useEffect, useState } from 'react';
import { readSize, type ReadStyle } from './read-style';
import { loadReadSize, loadReadStyle, saveReadSize, saveReadStyle } from './storage';

// The listener's choices for the read-along (Settings → Look → Read-along; the size also by pinching), kept on this device.
function choice<V>(start: V, load: () => Promise<V>, save: (v: V) => Promise<unknown>) {
  let chosen = start;
  const listeners = new Set<() => void>();
  return {
    init: async () => { chosen = await load(); },
    choose: (v: V) => {
      if (v === chosen) return;
      chosen = v;
      void save(v);
      listeners.forEach((f) => f());
    },
    use: (): V => {
      const [v, setV] = useState(chosen);
      useEffect(() => {
        const f = () => setV(chosen);
        f();
        listeners.add(f);
        return () => { listeners.delete(f); };
      }, []);
      return v;
    },
  };
}
const style = choice<ReadStyle>('scroll', loadReadStyle, saveReadStyle);
const size = choice<number>(1, loadReadSize, saveReadSize);

/** Loads the choices; called once by App before the first screen. */
export const initReadStyle = () => Promise.allSettled([style.init(), size.init()]);
export const chooseReadStyle = style.choose;
export const useReadStyle = style.use;
/** The size of the read-along's text, 1 being normal. */
export const useReadSize = size.use;
export const chooseReadSize = (v: number) => size.choose(readSize(v));
