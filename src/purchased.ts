// Books the listener bought: info-hash -> marked or not, and when. Such a book can't be removed from the debrid account until
// the mark is taken off. Free of React Native and storage imports (test/purchased.test.ts).

export type Purchased = Record<string, { value: boolean | null; updated: number }>;

export const isPurchased = (all: Purchased, hash: string | undefined): boolean => all[hash?.toLowerCase() ?? '']?.value === true;

/** Drops anything damaged. A mark without a proper time stays, as the oldest: losing one is worse than keeping one too many. */
export function parsePurchased(raw: unknown): Purchased {
  const out: Purchased = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [hash, v] of Object.entries(raw as Record<string, any>)) {
    if (!v || typeof v !== 'object') continue;
    out[hash.toLowerCase()] = { value: v.value === true, updated: typeof v.updated === 'number' && Number.isFinite(v.updated) ? v.updated : 0 };
  }
  return out;
}

/** For a backup's Replace: the file's marks come back, and none on this device is lost over it. */
export function restorePurchased(device: Purchased, file: Purchased, now: number): Purchased {
  return { ...device, ...Object.fromEntries(Object.keys(file).filter((h) => isPurchased(file, h)).map((h) => [h, { value: true, updated: now }])) };
}
