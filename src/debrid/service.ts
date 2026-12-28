// Which debrid service this device is signed in to. The key is stored in one place, as it always was: a bare key is
// TorBox's, any other service's key carries its name in front ("realdebrid:KEY"). Pure: no react-native/expo imports.

export type ServiceId = 'torbox' | 'realdebrid' | 'alldebrid' | 'premiumize' | 'debridlink';
export type ServiceInfo = { id: ServiceId; name: string; site: string; keyUrl: string; keyHint: string };

export const SERVICES: ServiceInfo[] = [
  { id: 'torbox', name: 'TorBox', site: 'torbox.app', keyUrl: 'https://torbox.app/settings', keyHint: 'torbox.app → Settings → API' },
  { id: 'realdebrid', name: 'Real-Debrid', site: 'real-debrid.com', keyUrl: 'https://real-debrid.com/apitoken', keyHint: 'real-debrid.com/apitoken' },
  { id: 'alldebrid', name: 'AllDebrid', site: 'alldebrid.com', keyUrl: 'https://alldebrid.com/apikeys/', keyHint: 'alldebrid.com → API keys' },
  { id: 'premiumize', name: 'Premiumize', site: 'premiumize.me', keyUrl: 'https://www.premiumize.me/account', keyHint: 'premiumize.me → Account → API key' },
  { id: 'debridlink', name: 'Debrid-Link', site: 'debrid-link.com', keyUrl: 'https://debrid-link.com/webapp/apikey', keyHint: 'debrid-link.com → API key' },
];

/** The stored form of a service's key. */
export const joinKey = (service: ServiceId, key: string): string => (service === 'torbox' ? key.trim() : `${service}:${key.trim()}`);

export function splitKey(stored: string): { service: ServiceId; key: string } {
  const at = stored.indexOf(':');
  const found = at > 0 ? SERVICES.find((s) => s.id === stored.slice(0, at)) : undefined;
  return found && found.id !== 'torbox' ? { service: found.id, key: stored.slice(at + 1) } : { service: 'torbox', key: stored };
}

export const isTorBoxKey = (stored: string): boolean => splitKey(stored).service === 'torbox';

let current: ServiceInfo = SERVICES[0];
let signedIn = false;
/** Remembers whose key is in use, for the texts on screen. Called wherever the stored key is read or written. */
export function rememberService(stored: string | null): void {
  signedIn = !!stored;
  const id = stored ? splitKey(stored).service : 'torbox';
  current = SERVICES.find((s) => s.id === id)!;
}
/** The service's name for texts on screen. Read it while rendering, not at load time. */
export const debridName = (): string => current.name;
/** Whether there is an account at all: without one Earmark plays what is on this device. Read it while rendering. */
export const hasAccount = (): boolean => signedIn;
/** "not in TorBox", or what that comes to without an account. */
export const notInLibrary = (): string => (signedIn ? `not in ${current.name}` : 'not in your library');
export const debridSite = (): string => current.site;
export const debridId = (): ServiceId => current.id;
