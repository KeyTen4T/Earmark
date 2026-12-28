// Whether the phone is on Wi-Fi (or a cable), and online at all, from the app's own Android module. Web, desktop and a
// build without the module answer null: unknown, which never holds anything back.
import { requireOptionalNativeModule } from 'expo';

export type Network = { wifi: boolean | null; online: boolean | null };

type NetworkModule = {
  onWifi?(): boolean;
  isOnline?(): boolean;
  addListener?(event: 'onNetwork', fn: (e: { wifi: boolean; online: boolean }) => void): { remove(): void };
};

let native: NetworkModule | null = null;
try { native = requireOptionalNativeModule<NetworkModule>('EarmarkSurround'); } catch { native = null; }

export function network(): Network {
  try { return { wifi: native?.onWifi?.() ?? null, online: native?.isOnline?.() ?? null }; } catch { return { wifi: null, online: null }; }
}

/** Calls `fn` when the phone joins or leaves Wi-Fi or goes on- or offline, also while the app is in the background. */
export function watchNetwork(fn: (net: Network) => void): void {
  try { if (native?.onWifi) native.addListener?.('onNetwork', (e) => fn({ wifi: e.wifi, online: e.online })); } catch { /* stays unknown */ }
}
