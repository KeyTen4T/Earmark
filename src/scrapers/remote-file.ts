// Reads a source or preset file from a link. Pure (no react-native/expo imports).
import { fetchWithTimeout } from '../fetch-timeout';
import { publicAddress } from './home-network';

/** GitHub's page about a file is not the file: this is where that is. Other addresses stay as they are. */
export const fileAddress = (raw: string): string =>
  raw.trim().replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\//i, 'https://raw.githubusercontent.com/$1/');

/** The same file through GitHub's API, or null when it isn't on GitHub. */
export function githubApi(url: string): string | null {
  const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/(?:refs\/(?:heads|tags)\/)?([^/]+)\/([^?#]+)/i.exec(url);
  return m && `https://api.github.com/repos/${m[1]}/contents/${m[3]}?ref=${m[2]}`;
}

/** The text behind a link. GitHub's raw files often answer 503 for minutes while its API has them, so that is asked next. */
const AT_HOME = 'That link goes to this device or your home network. Earmark only reads files from the internet.';

export async function readRemoteFile(link: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const url = fileAddress(link), api = githubApi(url);
  if (!publicAddress(url)) throw new Error(AT_HOME);
  const get = async (u: string, headers?: Record<string, string>) => {
    const res = await fetchWithTimeout(u, { headers }, 20_000, fetchImpl);
    if (res.url && !publicAddress(res.url)) throw Object.assign(new Error(AT_HOME), { atHome: true }); // sent on to it
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.text();
  };
  try { return await get(url); } catch (e: any) {
    if (e?.atHome) throw e;
    // A missing or private file is just as missing there. No status at all: the request itself failed.
    const passing = !e?.status || e.status === 429 || e.status >= 500;
    if (api && passing) {
      try { return await get(api, { Accept: 'application/vnd.github.raw+json' }); } catch { /* the first answer says more */ }
    }
    if (e?.status === 404) throw new Error('There is no file at that link (HTTP 404).');
    if (e?.status) throw new Error(`Couldn’t read that file (HTTP ${e.status}).${passing ? ' Try again in a moment.' : ''}`);
    throw new Error('Couldn’t reach that link. Check your connection.');
  }
}
