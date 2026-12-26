// JavaScript bridge to the Android-only `EarmarkSurround` Expo module, which owns the AC-3 / Dolby
// Digital passthrough audio sink. Web, desktop and any Android build without the module get `null`
// from `requireOptionalNativeModule`, so every function here is a safe no-op there.
import { requireOptionalNativeModule } from 'expo';

type SurroundModule = {
  /** The path the most recently configured sink chose. */
  outputMode(): string;
  /** Whether the sink may encode to AC-3; read at the next configure. */
  setSurroundEnabled(enabled: boolean): void;
  /** Resolves after `ms`, also while the app is in the background. */
  wait?(ms: number): Promise<void>;
  /** Copies the bytes of one file into another that exists; answers how many. */
  copyInto?(from: string, to: string): Promise<number>;
};

// The lookup itself is guarded so a missing or broken module can never crash the caller.
let native: SurroundModule | null = null;
try {
  native = requireOptionalNativeModule<SurroundModule>('EarmarkSurround');
} catch {
  native = null;
}

/** Turns the AC-3 path on or off. Applies at the next sink configure. */
export function setSurroundEnabled(enabled: boolean): void {
  try { native?.setSurroundEnabled(enabled); } catch { /* no-op */ }
}

/** A wait that is not frozen in the background, or null where there is none (see ./player/timer). */
export function nativeWait(ms: number): Promise<void> | null {
  try { return native?.wait?.(ms) ?? null; } catch { return null; }
}

/** Copies a file into one made in a folder the user picked (see ./save-files); answers the bytes written. */
export async function copyInto(from: string, to: string): Promise<number> {
  if (!native?.copyInto) throw new Error('this version of the app can’t do that');
  return native.copyInto(from, to);
}

/** The sink's current path, or 'idle' when the module is absent or the call fails. */
export function outputMode(): 'ac3' | 'pcm' | 'idle' {
  try {
    const mode = native?.outputMode();
    return mode === 'ac3' || mode === 'pcm' ? mode : 'idle';
  } catch {
    return 'idle';
  }
}
