// Whether the phone is on Wi-Fi (or a cable), from the app's own Android module. Web, desktop and a build without the
// module answer null: unknown, which never holds anything back.
import { requireOptionalNativeModule } from 'expo';

type NetworkModule = {
  onWifi?(): boolean;
  addListener?(event: 'onNetwork', fn: (e: { wifi: boolean }) => void): { remove(): void };
};

let native: NetworkModule | null = null;
try { native = requireOptionalNativeModule<NetworkModule>('EarmarkSurround'); } catch { native = null; }

export function onWifi(): boolean | null {
  try { return native?.onWifi?.() ?? null; } catch { return null; }
}

/** Calls `fn` when the phone joins or leaves Wi-Fi, also while the app is in the background. */
export function watchWifi(fn: (wifi: boolean) => void): void {
  try { if (native?.onWifi) native.addListener?.('onNetwork', (e) => fn(e.wifi)); } catch { /* stays unknown */ }
}
