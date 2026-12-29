// How the read-along shows the book's text (Settings → Look), chosen per device like a theme. Scroll is the original
// look and the default. Pure, so it runs under the Node test runner; the choice itself is kept by src/use-read-style.ts.

export type ReadStyle = 'scroll' | 'book';

export const READ_STYLES: Record<ReadStyle, { name: string; note: string }> = {
  scroll: { name: 'Scroll', note: 'One long page that follows the narrator' },
  book: { name: 'Book', note: 'A book that opens, with pages that turn by themselves' },
};
export const READ_STYLE_ORDER: ReadStyle[] = ['scroll', 'book'];

/** How much larger or smaller than normal the text can be made, by pinching it or in Settings, in steps of 5%. */
export const READ_SIZE = { least: 0.7, most: 2, step: 0.05 };
export const readSize = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(READ_SIZE.least, Math.min(READ_SIZE.most, v)) * 20) / 20 : 1);

/** The text at a size: whole points, so the lines of a page come out equally high. */
export const readText = (size: number) => ({ fontSize: Math.round(18 * size * 2) / 2, lineHeight: Math.round(30 * size) });

/** A stored value as a style; anything unknown (a newer version's style, say) shows as Scroll. */
export const storedReadStyle = (v: unknown): ReadStyle =>
  (typeof v === 'string' && Object.prototype.hasOwnProperty.call(READ_STYLES, v) ? (v as ReadStyle) : 'scroll');
