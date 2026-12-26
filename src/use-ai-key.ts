// Whether this device has an AI key, for what is only offered with one.
import { useEffect, useState } from 'react';
import { getAiKey, onAiKeyChange } from './storage';

/** False until the key has been seen. A key that can't be read just now counts as there: what needs it then says so itself. */
export function useHasAiKey(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => { getAiKey().then((k) => { if (live) setHas(!!k); }, () => { if (live) setHas(true); }); };
    read();
    const off = onAiKeyChange(read);
    return () => { live = false; off(); };
  }, []);
  return has;
}
