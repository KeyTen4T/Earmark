// Where a book in Discover can be had as audio files that play in Earmark. Shops whose books only play in their own app
// (Audible, Apple Books, Google Play, Libby) are left out on purpose. Pure (test/where-to-buy.test.ts).
import type { CatalogBook } from './catalog';

export type Shop = { name: string; note: string; url: string; icon: 'cart-outline' | 'gift-outline' };

/** Their front pages, for the Discover page itself. */
export const SHOPS = [
  { name: 'Libro.fm', url: 'https://libro.fm', icon: 'cart-outline' },
  { name: 'Downpour', url: 'https://www.downpour.com', icon: 'cart-outline' },
  { name: 'LibriVox · free', url: 'https://librivox.org', icon: 'gift-outline' },
] as const;

export function whereToBuy(book: Pick<CatalogBook, 'title' | 'author'>): Shop[] {
  const q = encodeURIComponent([book.title, book.author].filter(Boolean).join(' '));
  return [
    { name: 'Libro.fm', note: 'Buy · download as MP3 or M4B', url: `https://libro.fm/search?q=${q}`, icon: 'cart-outline' },
    // Its own FAQ: publishers ask for protected files on some books.
    { name: 'Downpour', note: 'Buy · most books download as files, a few are protected', url: `https://www.downpour.com/search?q=${q}`, icon: 'cart-outline' },
    { name: 'LibriVox', note: 'Free · classics out of copyright, as MP3', url: `https://librivox.org/search?q=${encodeURIComponent(book.title)}&search_form=advanced`, icon: 'gift-outline' },
  ];
}
