// The light tick under a tap: from the app's own Android module at a chosen strength (LightTouch.kt), or else Android's own faint
// ticks. Both follow the phone's touch feedback setting. `Vibration` runs the motor at full strength however short it is, and ignores
// that setting.
import { requireOptionalNativeModule } from 'expo';
import * as Haptics from 'expo-haptics';

let native: { touch?(bump: boolean): Promise<boolean>; brush?(): Promise<boolean> } | null = null;
try { native = requireOptionalNativeModule('EarmarkSurround'); } catch { native = null; }

export async function touch(bump: boolean): Promise<void> {
  try { if (await native?.touch?.(bump)) return; } catch { /* the ready-made one, then */ }
  try { await Haptics.performAndroidHapticsAsync(bump ? Haptics.AndroidHaptics.Context_Click : Haptics.AndroidHaptics.Clock_Tick); } catch { /* no vibrator */ }
}

/** Far fainter still, for a cover going by under the finger. A phone that can't play one this soft plays nothing: its ready-made ticks are too strong for it. */
export async function brush(): Promise<void> {
  try { await native?.brush?.(); } catch { /* none, then */ }
}
