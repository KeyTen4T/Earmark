// The pictures in the README:  node tools/screens/readme.mjs [web folder] [folder for pictures]
// A made-up library of books in the public domain, with covers drawn here, so no picture shows anyone's cover art or account.
// Needs what run.mjs needs. Look at the pictures before committing them.
import fs from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { open, startChrome, wait } from './page.mjs';
import { serve } from './site.mjs';

const [web = 'dist', shots = 'docs/pictures'] = process.argv.slice(2);
const FONT = fs.readFileSync(new URL('../../assets/fonts/Literata-SemiBold.ttf', import.meta.url)).toString('base64');

/** A cover: two background colours, a drawing on a 600 by 600 field, and the title in the free space at the bottom. */
const cover = (top, bottom, ink, art, title, author) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs>
<style>@font-face{font-family:L;src:url(data:font/ttf;base64,${FONT})}text{font-family:L;fill:${ink};text-anchor:middle}</style>
<linearGradient id="g" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>${art}
${title.map((t, i) => `<text x="300" y="${520 - (title.length - 1 - i) * 66}" font-size="62">${t}</text>`).join('')}<text x="300" y="566" font-size="27" opacity=".8">${author}</text></svg>`;

const chapters = (names) => names.map((n, i) => `${String(i + 1).padStart(2, '0')} - ${n}.mp3`);
const numbered = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(2, '0')}.mp3`);
const BOOKS = [
  { title: 'Moby-Dick', author: 'Herman Melville', at: [2, 212], files: chapters(['Loomings', 'The Carpet-Bag', 'The Spouter-Inn', 'The Counterpane', 'Breakfast', 'The Street', 'The Chapel', 'The Pulpit', 'The Sermon', 'A Bosom Friend', 'Nightgown', 'Biographical', 'Wheelbarrow', 'Nantucket']),
    cover: cover('#0E3A4F', '#0A1E2E', '#F3E9D2', '<circle cx="500" cy="236" r="40" fill="#F3E9D2"/><path d="M0 330q75-34 150 0t150 0 150 0 150 0v270H0z" fill="#0B2C3E"/><path d="M300 150C262 92 176 74 104 108c34 12 52 36 74 64 24 30 62 42 88 48 8 44 2 92-22 140h112c-24-48-30-96-22-140 26-6 64-18 88-48 22-28 40-52 74-64-72-34-158-16-196 42z" fill="#E4D7B8"/><path d="M0 352q75-34 150 0t150 0 150 0 150 0v250H0z" fill="#0A2333"/>', ['Moby-Dick'], 'HERMAN MELVILLE') },
  { title: 'Alice’s Adventures in Wonderland', author: 'Lewis Carroll', at: [5, 300], files: numbered(12),
    cover: cover('#5B2A6E', '#2A1238', '#FBE7B5', '<g fill="#FBE7B5"><circle cx="300" cy="190" r="120"/></g><circle cx="300" cy="190" r="102" fill="#3B1B4B"/><g stroke="#FBE7B5" stroke-width="9" stroke-linecap="round"><path d="M300 190V115M300 190l52 34"/></g><rect x="284" y="36" width="32" height="30" rx="6" fill="#FBE7B5"/>', ['Alice in', 'Wonderland'], 'LEWIS CARROLL') },
  { title: 'The Time Machine', author: 'H. G. Wells', at: [7, 100], files: numbered(16),
    cover: cover('#D9622B', '#7A1F2B', '#FFF1DC', '<g fill="none" stroke="#FFF1DC" stroke-width="10"><circle cx="300" cy="200" r="130"/><ellipse cx="300" cy="200" rx="130" ry="46"/><ellipse cx="300" cy="200" rx="46" ry="130"/></g><circle cx="300" cy="200" r="24" fill="#FFF1DC"/>', ['The Time', 'Machine'], 'H. G. WELLS') },
  { title: 'Pride and Prejudice', author: 'Jane Austen', files: numbered(20),
    cover: cover('#E9C9B8', '#C98F86', '#4A1F2A', '<g fill="#4A1F2A"><ellipse cx="225" cy="195" rx="78" ry="102"/><ellipse cx="375" cy="195" rx="78" ry="102"/></g><g fill="none" stroke="#F7E6DA" stroke-width="5"><ellipse cx="225" cy="195" rx="62" ry="86"/><ellipse cx="375" cy="195" rx="62" ry="86"/></g>', ['Pride and', 'Prejudice'], 'JANE AUSTEN') },
  { title: 'Treasure Island', author: 'Robert Louis Stevenson', files: numbered(18),
    cover: cover('#F0C064', '#C9782E', '#3A1E0C', '<path d="M90 300c60-120 170-60 230-130s120-80 190-40" fill="none" stroke="#3A1E0C" stroke-width="10" stroke-dasharray="26 20" stroke-linecap="round"/><path d="M468 84l74 74m0-74l-74 74" stroke="#A3261B" stroke-width="20" stroke-linecap="round"/>', ['Treasure', 'Island'], 'R. L. STEVENSON') },
  { title: 'Frankenstein', author: 'Mary Shelley', files: numbered(24),
    cover: cover('#1F3B2D', '#0B1711', '#D8F2B0', '<path d="M335 40L195 235h85l-35 150 160-215h-90z" fill="#D8F2B0"/>', ['Frankenstein'], 'MARY SHELLEY') },
];
const DONE = [
  { title: 'Dracula', author: 'Bram Stoker', files: numbered(27), rating: 4.5,
    cover: cover('#8E1220', '#23060B', '#F6E3D6', '<circle cx="300" cy="200" r="120" fill="#F6E3D6"/><path d="M300 170c18-34 26-22 34-6 40-26 92-22 128 14-40-6-62 8-72 34-22-16-44-8-54 14-10-10-24-14-36 4-12-18-26-14-36-4-10-22-32-30-54-14-10-26-32-40-72-34 36-36 88-40 128-14 8-16 16-28 34 6z" fill="#23060B"/>', ['Dracula'], 'BRAM STOKER') },
  { title: 'The Adventures of Sherlock Holmes', author: 'Arthur Conan Doyle', files: numbered(12), rating: 5,
    cover: cover('#2B4C7E', '#14233D', '#F4E4C1', '<circle cx="275" cy="180" r="96" fill="none" stroke="#F4E4C1" stroke-width="22"/><path d="M345 252l88 92" stroke="#F4E4C1" stroke-width="34" stroke-linecap="round"/>', ['Sherlock', 'Holmes'], 'ARTHUR CONAN DOYLE') },
];

// The opening of chapter 3 of Moby-Dick (1851).
const TEXT = [
  'Entering that gable-ended Spouter-Inn, you found yourself in a wide, low, straggling entry with old-fashioned wainscots, reminding one of the bulwarks of some condemned old craft.',
  'On one side hung a very large oil-painting so thoroughly besmoked, and every way defaced, that in the unequal cross-lights by which you viewed it, it was only by diligent study and a series of systematic visits to it, and careful inquiry of the neighbors, that you could any way arrive at an understanding of its purpose.',
  'Such unaccountable masses of shades and shadows, that at first you almost thought some ambitious young artist, in the time of the New England hags, had endeavored to delineate chaos bewitched.',
  'But by dint of much and earnest contemplation, and oft repeated ponderings, and especially by throwing open the little window towards the back of the entry, you at last come to the conclusion that such an idea, however wild, might not be altogether unwarranted.',
];
const epub = Buffer.from(zipSync({
  'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>'),
  'c.opf': strToU8('<package><metadata><dc:title>Moby-Dick</dc:title></metadata><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>'),
  'a.xhtml': strToU8(`<html><body>${TEXT.map((p) => `<p>${p}</p>`).join('')}</body></html>`),
}));

const all = [...BOOKS, ...DONE], now = Date.now(), DAY = 86_400_000, SECONDS = 600;
const store = {}, progress = {}, meta = {}, files = { '/book.epub': epub };
all.forEach((b, i) => {
  const hash = (i + 1).toString(16).padStart(40, String(i + 1)), id = parseInt(hash.slice(0, 13), 16); // `idFromHash` in src/debrid/common.ts
  files[`/cover${i}.svg`] = Buffer.from(b.cover);
  b.picture = `/cover${i}.svg`;
  store[`local_book:${hash}`] = { hash, name: `${b.author} - ${b.title}`, added: now - (30 + i) * DAY, files: b.files.map((n, k) => ({ id: k + 1, name: `${b.title}/${n}`, size: 2_400_000 + k, uri: '/a.mp3' })) };
  meta[hash] = { title: b.title, author: b.author, cover: b.picture, coverChecked: now, detailsSource: 'user', detailsChecked: now, ...(b.rating ? { finished: true, finishedAt: now - (3 + i * 4) * DAY, rating: b.rating } : {}) };
  if (b.at) progress[id] = { fileId: b.at[0] + 1, chapterIndex: b.at[0], chapterCount: b.files.length, position: b.at[1], duration: SECONDS, updated: now - i * DAY - 60_000 };
  if (i === 0) {
    let word = 0;
    const anchors = TEXT.map((p, k) => { const a = [195 + k * 14, k, word]; word += p.split(' ').length; return a; });
    store[`readalong:${hash}`] = { epub: { hash: 'b'.repeat(40), fileId: 1, title: b.title, paragraphs: TEXT.length, paragraphsSha1: '' }, timing: 2, created: 1, files: [{ id: 3, duration: SECONDS, anchors }] };
  }
});
Object.assign(store, { progress, meta });

/** Runs in the page, after what site.mjs sets up: the library, and a chart in Discover. */
function library(store, chart) {
  for (const [k, v] of Object.entries(store)) if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v));
  const before = window.fetch;
  window.fetch = async (u, init) => (String(u?.url ?? u).startsWith('https://itunes.apple.com/us/rss/')
    ? new Response(JSON.stringify({ feed: { entry: chart } }), { status: 200, headers: { 'content-type': 'application/json' } }) : before(u, init));
}
const MORE = [['Middlemarch', 'George Eliot'], ['The Count of Monte Cristo', 'Alexandre Dumas'], ['Jane Eyre', 'Charlotte Brontë'], ['Great Expectations', 'Charles Dickens'], ['The War of the Worlds', 'H. G. Wells'], ['Little Women', 'Louisa May Alcott']];
const chart = [...[5, 3, 0, 7, 4, 2, 1, 6].map((i) => all[i]), ...MORE.map(([title, author]) => ({ title, author }))].map((b, i) => ({ id: { label: `https://books.example/${i}`, attributes: { 'im:id': String(i + 1) } }, 'im:name': { label: b.title }, 'im:artist': { label: b.author }, ...(b.picture ? { 'im:image': [{ label: b.picture }] } : {}) }));

fs.mkdirSync(shots, { recursive: true });
const browser = await startChrome();
const site = await serve(web, 0, { files, script: `(${library})(${JSON.stringify(store)},${JSON.stringify(chart)})` });
try {
  const at = { port: browser.port, url: site.url, shots };
  const blur = (p) => p.run('document.activeElement?.blur()'); // no ring around what was just tapped
  const phone = await open(at, 390, 844, 2);
  await phone.go('?nokey');
  await phone.offers(/^Moby-Dick/);
  await wait(1500);
  await phone.picture('library');
  await phone.tap(/^Discover$/);
  await phone.sees(/Top 10/i);
  await wait(1500); await blur(phone);
  await phone.picture('discover');
  await phone.go('?nokey&again');
  await phone.tap(/^Moby-Dick/);
  await phone.offers(/^Pause$/);
  await wait(1500); await blur(phone);
  await phone.picture('player');
  await phone.go(''); // the text of a read-along needs an account, so one is there
  await phone.tap(/^Moby-Dick/);
  await phone.offers(/^Pause$/);
  await phone.tap(/^Read along$/);
  await phone.sees(/Spouter-Inn, you found/);
  await wait(1500); await blur(phone);
  await phone.picture('read-along');
  phone.close();
  const desk = await open(at, 1280, 800, 1.5);
  await desk.go('?nokey');
  await desk.tap(/^Moby-Dick/);
  await desk.offers(/^Pause$/);
  await wait(1500); await blur(desk);
  await desk.picture('desktop');
  desk.close();
} finally {
  await browser.stop();
  site.stop();
}
