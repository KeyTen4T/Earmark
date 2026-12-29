// How the read-along shows the book's text (Settings → Look), chosen per device like a theme. Scroll is the original
// look and the default. Pure, so it runs under the Node test runner; the choice itself is kept by src/use-read-style.ts.

export type ReadStyle = 'scroll' | 'book';

export const READ_STYLES: Record<ReadStyle, { name: string; note: string }> = {
  scroll: { name: 'Scroll', note: 'One long page that follows the narrator' },
  book: { name: 'Book', note: 'A book that opens, with pages that turn by themselves' },
};
export const READ_STYLE_ORDER: ReadStyle[] = ['scroll', 'book'];

/** A stored value as a style; anything unknown (a newer version's style, say) shows as Scroll. */
export const storedReadStyle = (v: unknown): ReadStyle =>
  (typeof v === 'string' && Object.prototype.hasOwnProperty.call(READ_STYLES, v) ? (v as ReadStyle) : 'scroll');
