import type { ScraperDef } from '../src/scrapers/engine';

/** A made-up site that lists books as posts, with the hash and the narrators on each book's own page. */
export const POST_SITE: ScraperDef = {
  id: 'posts', name: 'Posts', version: 1, baseUrl: 'https://posts.example', type: 'html',
  search: { url: 'https://posts.example/page/{page}/?s={query|lower|urlencode}' },
  results: {
    itemRegex: '<div class="post"><div class="postTitle"><h2><a href="(?<href>[^"]+)"[^>]*>(?<title>.*?)</a>.*?<div class=\'postMeta\'>',
    flags: 'gis',
    limit: 40,
    fields: {
      title: '{title|clean|regex:^(.*) - ||title|clean}',
      author: '{title|clean|regex:^.* - (.*)$}',
      cover: '{item|regex:<img src="([^"]+)"}',
      size: '{item|regex:File Size: (<span[^>]*>[^<]*</span> [KMGT]?B)|clean}',
      detailUrl: '{href|abs}',
    },
  },
  detail: {
    regex: 'Info Hash:</td>\\s*<td>\\s*([0-9a-fA-F]{40})',
    trackerRegex: '<td>\\s*((?:udp|https?)://[^<\\s]+)\\s*</td>',
    fields: { infoHash: '{1|lower}', narrator: '{html|regex:Read by\\s*<a[^>]*>(.*?)<br\\s*/?>|clean}' },
  },
};
