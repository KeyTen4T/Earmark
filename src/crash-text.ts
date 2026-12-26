// Pure: no react-native or expo imports, so the Node test runner can exercise it.

/** What went wrong, short enough for the crash screen. Addresses are left out: a stream link has the account's key in it. */
export function crashText(error: unknown): string {
  const e = error as { name?: unknown; message?: unknown } | null | undefined;
  const text = typeof e?.message === 'string' && e.message ? `${typeof e.name === 'string' ? e.name : 'Error'}: ${e.message}` : String(error);
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(address)').replace(/\s+/g, ' ').trim().slice(0, 200);
}
