import type { ScraperDef } from './engine';

// Public-domain audiobooks read by LibriVox volunteers, hosted on the Internet Archive.
export const LIBRIVOX: ScraperDef = {
  id: 'librivox',
  name: 'LibriVox',
  version: 1,
  icon: '📚',
  description: 'Free public-domain audiobooks via the Internet Archive.',
  baseUrl: 'https://archive.org',
  type: 'json',
  search: {
    url:
      'https://archive.org/advancedsearch.php?q=collection%3Alibrivoxaudio+AND+%28{query|urlencode}%29' +
      '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=item_size&fl%5B%5D=runtime' +
      '&sort%5B%5D=downloads+desc&rows=40&page={page}&output=json',
  },
  results: {
    path: 'response.docs',
    fields: {
      title: '{title|clean}',
      author: '{creator|first}',
      cover: 'https://archive.org/services/img/{identifier}',
      size: '{item_size|bytes}',
      duration: '{runtime}',
      torrentUrl: 'https://archive.org/download/{identifier}/{identifier}_archive.torrent',
    },
  },
};

/** What a new installation searches. Only sources whose books are free to share belong here; anything else is for the user to import. */
export const BUILTIN_SCRAPERS = [LIBRIVOX];
