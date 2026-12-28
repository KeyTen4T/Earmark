import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whereToBuy } from '../src/where-to-buy';

test('where to buy: only places that hand over files, asked for this very book', () => {
  const shops = whereToBuy({ title: 'Dune & more', author: 'Frank Herbert' });
  assert.deepEqual(shops.map((s) => s.name), ['Libro.fm', 'Downpour', 'LibriVox']);
  assert.equal(new URL(shops[0].url).searchParams.get('q'), 'Dune & more Frank Herbert');
  assert.equal(new URL(shops[2].url).searchParams.get('q'), 'Dune & more');
  assert.ok(shops.every((s) => s.url.startsWith('https://')));
});
