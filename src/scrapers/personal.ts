import type { ScraperDef } from './engine';

/**
 * Sources that a build made for one person adds to their own, once, as if they had imported them. Always empty here:
 * tools/build/personal.sh fills it in while it builds, and a test keeps it from being committed any other way.
 */
export const PERSONAL_SOURCES: ScraperDef[] = [];

/** The user's sources with those that were not handed over before. One of the same id gives way, as with an import. */
export function withPersonal(user: ScraperDef[], given: string[], personal: ScraperDef[] = PERSONAL_SOURCES): ScraperDef[] {
  const fresh = personal.filter((p) => !given.includes(p.id));
  return fresh.length ? [...user.filter((u) => !fresh.some((p) => p.id === u.id)), ...fresh] : user;
}
