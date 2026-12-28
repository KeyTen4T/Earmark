// Pictures already loaded since the app started. They are still in memory, so they are drawn at once: fading one in
// again would flash the placeholder each time a screen with it opens. Pure.
const seen = new Set<string>();
export const isSeen = (uri: string | undefined): boolean => !!uri && seen.has(uri);
export const markSeen = (uri: string): void => { seen.add(uri); };
export const forgetSeen = (uri: string): void => { seen.delete(uri); };
