// Pure Hardcover API helpers (no react-native/expo imports), so tests can exercise them in Node.

/** Maps an HTTP status and a parsed JSON body to a user-facing error, or null if there is none. */
export function hardcoverErrorMessage(status: number, body: unknown): string | null {
  const b = body && typeof body === 'object' ? body as Record<string, unknown> : null;
  if (status === 429) return 'Hardcover rate limit reached; try again in a minute';
  if (status === 401) return 'Hardcover rejected the token (it may have expired)';
  if (status === 403) {
    if (b?.error === 'insufficient_scope') {
      const raw = b.scope;
      const scope = typeof raw === 'string' && raw.trim()
        ? raw.trim()
        : Array.isArray(raw) && raw.length ? raw.join(' ')
        : 'required';
      return `Your Hardcover token is missing the ${scope} permission; create a token with read:library and write:library`;
    }
    return 'Hardcover rejected the token';
  }
  const errors = b?.errors;
  if (Array.isArray(errors) && errors.length) {
    const first = errors[0] as any;
    if (typeof first === 'string') return first || 'Hardcover error';
    if (typeof first?.message === 'string' && first.message) return first.message;
    return 'Hardcover error';
  }
  return null;
}

type LinkFinished = { finished?: boolean };

/**
 * The stored links whose local progress is finished but whose Hardcover link is not: the one-time
 * catch-up list. Returned in stored key order with numeric torrent ids.
 */
export function linksNeedingCatchUp<T extends LinkFinished>(
  links: Record<string, T>,
  progress: Record<string, { finished?: boolean }>,
): { torrentId: number; link: T }[] {
  const out: { torrentId: number; link: T }[] = [];
  for (const [key, link] of Object.entries(links)) {
    if (!link || link.finished) continue;
    if (progress[key]?.finished !== true) continue;
    const torrentId = Number(key);
    if (!Number.isInteger(torrentId)) continue;
    out.push({ torrentId, link });
  }
  return out;
}
