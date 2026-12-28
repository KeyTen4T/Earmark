// Opens every main screen in Chrome with a made-up account and uses it:  node tools/screens/run.mjs [web folder] [folder for pictures]
// ONLY=<pattern> runs just the checks whose "phone: name" or "window: name" matches.
// Needs Google Chrome or Chromium (CHROME=/path/to/it) and a web export. Exits with 1 when something is wrong.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from './site.mjs';

const [web = 'dist', shots] = process.argv.slice(2);
const only = new RegExp(process.env.ONLY ?? '');
const chrome = [process.env.CHROME, 'google-chrome', 'chromium', 'chromium-browser'].find((c) => c && !spawnSync(c, ['--version']).error);
if (!chrome) { console.error('No Chrome found: set CHROME to its path.'); process.exit(1); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-screens-'));
const site = await serve(web);
const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });

/** A page of its own, with nothing stored in it yet. */
async function open(port, width, height) {
  const at = `http://127.0.0.1:${port}/json`;
  const ws0 = new WebSocket((await (await fetch(`${at}/version`)).json()).webSocketDebuggerUrl);
  await new Promise((r) => { ws0.onopen = r; });
  let id = 0;
  const waiting = new Map();
  ws0.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { waiting.get(d.id)?.(d); waiting.delete(d.id); } };
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    const n = ++id;
    waiting.set(n, (d) => (d.error ? fail(new Error(`${method}: ${d.error.message}`)) : done(d.result)));
    ws0.send(JSON.stringify({ id: n, method, params, sessionId }));
  });
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (method, params) => send(method, params, sessionId);
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  const run = async (js) => {
    const r = await cdp('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const text = () => run('document.body.innerText');
  const names = () => run(`[...document.querySelectorAll('[role=button],button,[role=tab],[role=switch],input[type=checkbox]')].filter(e=>e.getClientRects().length).map(e=>e.getAttribute('aria-label')||e.innerText.trim())`);
  const until = async (what, test) => {
    for (const end = Date.now() + 9000; Date.now() < end; await wait(100)) if (await test()) return;
    throw new Error(`never saw ${what}`);
  };
  return {
    go: async (query) => { await cdp('Page.navigate', { url: site.url + query }); await wait(300); },
    run, text, names,
    sees: (re) => until(re, async () => re.test(await text())),
    offers: (re) => until(`a button ${re}`, async () => (await names()).some((n) => re.test(n))),
    /** The last match is the one on top. */
    tap: async (re) => {
      await until(`a button ${re}`, async () => (await names()).some((n) => re.test(n)));
      await run(`(()=>{const e=[...document.querySelectorAll('[role=button],button,[role=tab],[role=switch],input[type=checkbox]')].filter(e=>e.getClientRects().length&&${re}.test(e.getAttribute('aria-label')||e.innerText.trim())).pop(); e.click()})()`);
      await wait(450);
    },
    /** Presses at a spot, moves down by `dy` in steps and lets go; `held` runs just before that. */
    pull: async (x, y, dy, held) => {
      const mouse = (type, at, buttons) => cdp('Input.dispatchMouseEvent', { type, x, y: at, button: 'left', buttons, clickCount: 1 });
      await mouse('mousePressed', y, 1);
      for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', y + (dy * i) / 10, 1); await wait(20); }
      await held?.();
      await wait(150); // held still, so it is no flick
      await mouse('mouseMoved', y + dy, 1);
      await mouse('mouseReleased', y + dy, 0);
    },
    size: (w, h) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 }),
    picture: async (name) => {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    },
    close: () => { ws0.close(); },
  };
}

const no = (ok, what) => { if (!ok) throw new Error(what); };
/** Seconds into the chapter, from the open player's own clock. */
const clock = async (p) => { const m = [...(await p.text()).matchAll(/(?:^|\n)(\d+):(\d\d)(?=\n)/g)].pop(); return m ? +m[1] * 60 + +m[2] : NaN; };

const checks = {
  'without an account: the shelves, a book from this device, where to buy': async (p) => {
    await p.go('?nokey');
    await p.sees(/On this device[\s\S]*Want to listen[\s\S]*Finished/);
    await p.picture('blank');
    await p.tap(/^Add audiobooks$/);
    await p.offers(/^Choose audio files$/);
    await p.picture('blank-add');
    await p.tap(/^Choose a folder on this device$/);
    await p.offers(/^Emma, Jane Austen/);
    await p.offers(/^The Harbour/);
    await p.offers(/^On this device, 2 books$/);
    await p.picture('on-this-device');
    await p.tap(/^Emma, Jane Austen/);
    await p.offers(/^Pause$/);
    const a = await clock(p); await wait(2500); const b = await clock(p);
    no(b > a, `the clock stood still (${a}, ${b})`);
    await p.tap(/^Close player$/);
    await wait(800);
    await p.offers(/^On this device, 1 book$/);
    await p.tap(/^Discover$/);
    no(!(await p.names()).includes('My sources'), 'sources are offered with nowhere to send a book');
    await p.sees(/The Chart Book/);
    await p.picture('discover-no-account');
    await p.run(`[...document.querySelectorAll('[tabindex]')].filter(e=>e.getClientRects().length&&/The Chart Book/.test(e.innerText)).pop().click()`);
    await p.sees(/Libro\.fm[\s\S]*Downpour[\s\S]*LibriVox/);
    no(!/Audible|Apple Books|Search my sources|TorBox/.test(await p.text()), 'a place that gives no files is offered');
    await wait(900);
    await p.picture('where-to-buy');
  },
  'a book from this device is still there after a restart, and can be removed': async (p) => {
    await p.go('?nokey');
    await p.tap(/^Add audiobooks$/);
    await p.tap(/^Choose a folder on this device$/);
    await p.offers(/^The Harbour/);
    await p.go('?nokey&again');
    await p.offers(/^The Harbour/);
    await p.run('window.confirm = () => true');
    await p.run(`[...document.querySelectorAll('[aria-label^="The Harbour"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await p.offers(/^Remove from library$/);
    no(!(await p.names()).some((n) => /TorBox/.test(n)), 'TorBox is offered for a book on this device');
    await p.tap(/^Remove from library$/);
    await p.offers(/^On this device, 1 book$/);
  },
  'connecting an account': async (p) => {
    await p.go('?nokey');
    await p.tap(/^Settings$/);
    await p.tap(/Connect a debrid service/);
    await p.sees(/YOUR SERVICE/i);
    await p.offers(/^Continue$/);
    await p.picture('connect');
    await p.tap(/^Back$/);
    await p.offers(/Connect a debrid service/);
  },
  'shops in Discover, with an account too': async (p) => {
    await p.go('?charts');
    await p.tap(/^Discover$/);
    await p.offers(/^Libro\.fm$/);
    await p.offers(/^LibriVox · free$/);
    await p.sees(/The Chart Book/);
    await p.picture('discover-shops');
    await p.run(`[...document.querySelectorAll('[tabindex]')].filter(e=>e.getClientRects().length&&/The Chart Book/.test(e.innerText)).pop().click()`);
    await p.sees(/Search my sources[\s\S]*Where to get it[\s\S]*Libro\.fm[\s\S]*Downpour[\s\S]*LibriVox/i);
    no(!(await p.names()).some((n) => /^(Apple Books|Audible)/.test(n)), 'a shop whose books don’t play in Earmark is offered');
    await wait(900);
    await p.picture('shops-with-account');
  },
  'with an account everything is as it was, and books from this device join it': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book, Jane Tester/);
    no(!/On this device/.test(await p.text()), 'an empty shelf shows');
    if (await p.run('innerWidth') < 700) await p.tap(/^Add a book$/); else await p.tap(/^Add a/);
    await p.offers(/^Add to TorBox$/);
    await p.picture('add-with-account');
    await p.tap(/^Choose a folder on this device$/);
    await p.offers(/^On this device, 2 books$/);
    await p.offers(/^The Test Book, Jane Tester/);
  },
  'library and a book’s menu': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book, Jane Tester/);
    await p.picture('library');
    await p.run(`[...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await p.offers(/^Mark as finished$/);
    await p.offers(/^Edit details and cover$/);
    await p.picture('library-menu');
    no(!(await p.names()).includes('Quiz me'), 'a quiz is offered without an AI key');
  },
  'a purchased book can’t be removed from the account': async (p) => {
    const menu = async () => { await p.run(`[...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`); await p.offers(/^Edit details and cover$/); };
    await p.go('');
    await p.offers(/^The Test Book, Jane Tester/);
    await menu();
    await p.offers(/^Remove from TorBox$/);
    await p.tap(/^I purchased this book$/);
    await p.sees(/Marked as purchased/);
    await p.go('?again');
    await p.offers(/^The Test Book, Jane Tester/);
    await menu();
    await p.sees(/can’t be removed from TorBox here/);
    no(!(await p.names()).includes('Remove from TorBox'), 'a purchased book can be removed');
    await p.picture('purchased');
    await p.run('window.confirm = () => true');
    await p.tap(/^Not purchased after all$/);
    await wait(900);
    await menu();
    await p.offers(/^Remove from TorBox$/);
  },
  'player: play, skip, pause': async (p) => {
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.picture('player');
    const a = await clock(p); await wait(2500); const b = await clock(p);
    no(b > a, `the clock stood still (${a}, ${b})`);
    await p.tap(/^Pause$/);
    const c = await clock(p);
    await p.tap(/^Skip forward 30/);
    await wait(500);
    const d = await clock(p);
    no(d >= c + 29 && d <= c + 32, `skipping 30 s went from ${c} to ${d}`);
    if ((await p.names()).includes('Chapters') && !(await p.names()).some((n) => /^Chapter 5, /.test(n))) await p.tap(/^Chapters$/); // beside the player in a wide window
    await p.tap(/^Chapter 5, /);
    await p.sees(/Chapter 5 of 12/);
  },
  'the player closes by pulling it down': async (p) => {
    await p.go('');
    if (await p.run('innerWidth') > 700) return; // a phone's gesture
    const isOpen = async () => (await p.names()).includes('Close player');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await wait(700);
    await p.pull(200, 300, 180);
    await wait(600);
    no(await isOpen(), 'a short pull closed it');
    await p.pull(200, 300, 290, () => p.picture('player-pulled'));
    await wait(120);
    await p.picture('player-landing');
    // The flying cover comes to rest on the mini player's own: both are square and centred on the same spot.
    await wait(230);
    const covers = await p.run(`[...document.querySelectorAll('div')].map(e=>e.getBoundingClientRect()).filter(r=>r.top>700&&r.bottom<=innerHeight&&Math.abs(r.width-r.height)<1&&r.width>40&&r.width<56&&r.left<30).map(r=>Math.round(r.top+r.height/2))`);
    no(covers.length > 1 && Math.max(...covers) - Math.min(...covers) <= 6, `the cover landed beside the mini player's (${covers})`);
    await wait(900);
    no(!(await isOpen()), 'a long pull did not close it');
    no((await p.names()).includes('Pause'), 'the mini player is not there, or the book stopped');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Close player$/);
    await wait(900);
    await p.picture('player-again');
    const seen = await p.run(`(()=>{let o=1; for(let e=document.querySelector('[aria-label="Close player"]'); e; e=e.parentElement) o*=+getComputedStyle(e).opacity; return o})()`);
    no(seen > 0.99, `the player opened but stayed see-through (${seen})`);
    const top = await p.run(`document.querySelector('[aria-label="Close player"]').getBoundingClientRect().top`);
    no(top >= 0 && top < 80, `it opened again out of place (${top})`);
    await p.tap(/^Close player$/);
    await wait(700);
    no(!(await isOpen()), 'the arrow did not close it');
  },
  'a window opens and closes the player in one spot, and keeps it beside the text': async (p) => {
    await p.go('');
    if (await p.run('innerWidth') < 900) return; // the desktop layout
    const spot = (label) => p.run(`(()=>{const r=document.querySelector('[aria-label="${label}"]').getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]})()`);
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Close player$/);
    await wait(900); // it rises into place
    const down = await spot('Close player');
    const onTop = await p.run(`!!document.elementFromPoint(${down})?.closest('[aria-label="Close player"]')`);
    no(onTop, 'something covers the button that closes the player');
    no((await p.run(`document.activeElement?.getAttribute('aria-label')`)) === 'Close player', 'the keyboard does not start on Close player');
    await p.tap(/^Close player$/);
    for (const end = Date.now() + 5000; (await p.names()).includes('Close player') && Date.now() < end;) await wait(100);
    no(!(await p.names()).includes('Close player'), 'the player stayed open');
    await p.picture('player-bar');
    const up = await spot('Open player');
    no(Math.hypot(up[0] - down[0], up[1] - down[1]) < 1.5, `it opens at ${up} and closes at ${down}`);
    await p.tap(/^Open player$/);
    await p.tap(/^Read along$/);
    await wait(8000); // longer than the 6 s after which a phone hides its controls
    no((await p.names()).includes('Pause') && (await p.names()).includes('Close player'), 'the player hid while reading along');
    await p.picture('player-beside-text');
    await p.size(900, 640);
    await wait(500);
    await p.picture('player-beside-text-small');
  },
  'a panel made only while open slides away': async (p) => {
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.tap(/^More for this book$/);
    await p.tap(/^Edit details and cover$/);
    await p.sees(/Edit details/);
    await wait(500);
    const [soon, later] = await p.run(`(async()=>{const has=()=>/Edit details/.test(document.body.innerText); const w=(ms)=>new Promise(r=>setTimeout(r,ms));
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await w(60); const a=has(); await w(700); return [a,has()]})()`);
    no(soon, 'it vanished at once');
    no(!later, 'it never went away');
  },
  'the book menu scrolls on a short screen': async (p) => {
    await p.go('');
    await p.size(await p.run('innerWidth'), 420);
    await p.offers(/^The Test Book, Jane Tester/);
    await p.run(`[...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await p.offers(/^Remove from TorBox$/);
    await wait(500);
    const bottom = await p.run(`(()=>{const e=[...document.querySelectorAll('[role=button],button')].filter(e=>/^Remove from TorBox$/.test(e.getAttribute('aria-label')||e.innerText.trim())).pop();
      let s=e; while(s&&!(s.scrollHeight>s.clientHeight+1&&/auto|scroll/.test(getComputedStyle(s).overflowY))) s=s.parentElement; if(!s) return 'nothing scrolls'; s.scrollTop=9999; return e.getBoundingClientRect().bottom})()`);
    await p.picture('library-menu-short');
    no(typeof bottom === 'number' && bottom <= 420, `the last option is out of reach (${bottom})`);
  },
  'starting over offers the way back': async (p) => {
    const menu = `[...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`;
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    if ((await p.names()).includes('Chapters') && !(await p.names()).some((n) => /^Chapter 5, /.test(n))) await p.tap(/^Chapters$/);
    await p.tap(/^Chapter 5, /);
    await p.sees(/Chapter 5 of 12/);
    for (let i = 0; i < 4; i++) await p.tap(/^Skip forward 30/);
    await p.tap(/^Pause$/);
    await p.go(''); // a fresh start: only what was saved is known
    await p.offers(/^The Test Book, Jane Tester/);
    await p.run(menu);
    await p.tap(/^Play from the beginning$/);
    await p.sees(/Chapter 1 of 12/);
    await p.picture('start-over');
    await p.tap(/^Back to /);
    await p.sees(/Chapter 5 of 12/);
    no(await clock(p) >= 115, `the way back led to ${await clock(p)} s`);
  },
  'a change that can’t be saved says so': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book, Jane Tester/);
    await p.run(`(()=>{const set=Storage.prototype.setItem; Storage.prototype.setItem=function(k,v){ if(k==='progress'||k==='meta') throw new Error('disk full'); return set.call(this,k,v); };
      [...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))})()`);
    await p.tap(/^Mark as finished$/);
    await p.sees(/Couldn’t save that change/);
  },
  'player menu without an AI key': async (p) => {
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.tap(/^More for this book$/);
    await p.offers(/^Clips and notes$/);
    await p.picture('player-menu');
    no(!(await p.names()).includes('Ask the book'), 'Ask the book is offered without an AI key');
    await p.tap(/^Edit details and cover$/);
    await p.tap(/^Change cover$/);
    await p.sees(/cover/i);
  },
  'ask the book and its pages': async (p) => {
    await p.go('?ai');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    for (let i = 0; i < 8; i++) await p.tap(/^Skip forward 30/);
    await p.tap(/^Pause$/);
    // What a jump passed over doesn't count as heard, so the page is opened afresh at the new place.
    await p.go('?ai');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.tap(/^More for this book$/);
    await p.tap(/^Ask the book$/);
    await p.offers(/^Previously on/);
    await p.offers(/^The story so far/);
    await p.offers(/^Ask$/);
    await p.picture('ask');
    await p.tap(/^Quiz me/);
    await p.sees(/questions on the story so far/);
  },
  'read-along': async (p) => {
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.sees(/Paragraph 3 says that Maria/);
    await p.picture('read-along');
  },
  'an EPUB by direct download says so, and TorBox fetches it': async (p) => {
    await p.go('?noread&build');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.tap(/^Build read-along$/);
    await p.sees(/3 seeders/);
    await p.sees(/Direct download from books\.example/);
    await p.picture('epub-results');
    await p.tap(/plain file/);
    await p.sees(/This is a direct download, not a torrent\. TorBox will download the file from books\.example/);
    await p.picture('epub-direct');
    no(!(await p.run('window.__asked')), 'TorBox was asked before the listener agreed');
    await p.tap(/^Add & build$/);
    for (const end = Date.now() + 9000; !(await p.run(`localStorage.getItem('readalong:${'a'.repeat(40)}')`)) && Date.now() < end;) await wait(200);
    const record = JSON.parse(await p.run(`localStorage.getItem('readalong:${'a'.repeat(40)}')`) ?? 'null');
    no(record?.epub?.hash === 'd'.repeat(32), `the read-along was not saved with its EPUB: ${JSON.stringify(record?.epub)}`);
    no(/link=https:\/\/www\.books\.example\/1\.epub/.test(await p.run('window.__asked')), 'TorBox was given another link');
    no((await p.run('window.__epubFrom')) === 'https://cdn.example/web_id=7', 'the EPUB did not come from TorBox');
  },
  'a read-along waiting on the server names the book being built': async (p) => {
    await p.go('?noread&build&queue');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.tap(/^Build read-along$/);
    await p.tap(/plain file/);
    await p.tap(/^Add & build$/);
    await p.sees(/Queued on the server \(position 2\)\. Now building “The Harbour Book”\./);
    await p.sees(/starts this one by itself when its turn comes/);
    await p.picture('read-along-queued');
  },
  'an EPUB source file: a site searched directly': async (p) => {
    await p.go('?noread&build');
    await p.tap(/^Settings$/);
    await p.tap(/advanced settings/);
    await p.sees(/epubs\.example/);
    await p.tap(/^Add EPUB server$/);
    await p.run(`(()=>{const e=document.querySelector('[aria-label="EPUB server address"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'https://github.com/who/presets/blob/main/site.json'); e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await p.tap(/^Test$/);
    await p.sees(/It works: 1 EPUB of/);
    await p.tap(/^Add$/);
    await p.sees(/A site itself/);
    await p.run(`document.querySelector('[aria-label="Enable A site itself"]').scrollIntoView({block:'center'})`);
    await wait(3500);
    await p.picture('epub-source-list');
    await p.tap(/A site itself\s+site\.example/);
    await p.sees(/Searches site\.example directly/);
    await p.picture('epub-source-edit');
    no((await p.run(`localStorage.getItem('ebook_search_url')`)) === '"https://epubs.example/search"', 'the address older versions use was changed');
    await p.go('?noread&build');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.tap(/^Build read-along$/);
    await p.sees(/Asked for The Test Book/);
    await p.sees(/Direct download from site\.example/);
  },
  'several EPUB servers: added, searched together, switched off': async (p) => {
    const search = async () => {
      await p.tap(/^The Test Book, Jane Tester/);
      await p.offers(/^Pause$/);
      await p.tap(/^Read along$/);
      await p.tap(/^Build read-along$/);
      await p.sees(/3 seeders/);
    };
    const settings = async () => {
      await p.go('?noread&build');
      await p.tap(/^Settings$/);
      await p.tap(/advanced settings/);
      await p.sees(/epubs\.example/);
    };
    await settings();
    await p.tap(/^Add EPUB server$/);
    // As typed: React only notices a value set through the input's own setter.
    await p.run(`(()=>{const e=document.querySelector('[aria-label="EPUB server address"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'https://github.com/who/presets/blob/main/ebooks.json'); e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await p.tap(/^Test$/);
    await p.sees(/It works: 1 EPUB of/);
    await p.picture('epub-server-add');
    await p.tap(/^Add$/);
    await p.sees(/More books/);
    await p.run(`document.querySelector('[aria-label="Enable More books"]').scrollIntoView({block:'center'})`);
    await wait(3500); // the toast goes
    await p.picture('epub-servers');
    await p.go('?noread&build');
    await search();
    await p.sees(/The Test Book from more/);
    await p.go('?noread&build');
    await p.run('window.__moreDown = true');
    await search();
    await p.sees(/No answer from More books/);
    await p.picture('epub-server-down');
    await settings();
    await p.tap(/^Enable More books$/);
    await wait(300);
    await p.go('?noread&build');
    await search();
    no(!/from more|No answer/.test(await p.text()), 'a server that is switched off was searched');
    no((await p.run(`localStorage.getItem('ebook_search_url')`)) === '"https://epubs.example/search"', 'the address older versions use was changed');
  },
  'going on from a Kindle, and telling it': async (p) => {
    await p.go('?kindle');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    const told = () => p.run(`JSON.parse(__gists.kindle['earmark-to-reader.json'].content).books['${'a'.repeat(40)}'] ?? null`);
    for (const end = Date.now() + 9000; !((await clock(p)) > 380) && Date.now() < end;) await wait(200);
    const at = await clock(p); // paragraph 100 is read out at 6:40
    no(at >= 380 && at <= 412, `it plays at ${at} s, not where the Kindle was`);
    // For highlighting along: told once it plays, again after a skip and at the pause.
    const live = async (ok) => {
      let l = null;
      for (const end = Date.now() + 12_000; Date.now() < end; await wait(200)) if ((l = await p.run(`JSON.parse(__gists.kindle['earmark-live.json']?.content ?? 'null')`)) && ok(l)) return l;
      no(false, `the Kindle hears ${JSON.stringify({ ...l, lines: l?.lines.slice(0, 2) })}`);
    };
    const first = await live((l) => l.playing);
    no(first.book === 'a'.repeat(40) && first.lines.length > 5 && Math.abs(first.time - at) < 20, `the Kindle follows from ${first.time} s`);
    no(/^\/body\/DocFragment\[1\]\/body\/p\[\d+\]$/.test(first.lines[0][1]) && first.lines[0][0] <= first.time && first.lines[1][0] > first.time, `the first lines are ${JSON.stringify(first.lines.slice(0, 2))}`);
    for (let i = 0; i < 2; i++) await p.tap(/^Skip forward 30/);
    await live((l) => l.playing && l.time > first.time + 50);
    await p.tap(/^Pause$/);
    await live((l) => !l.playing && l.time > first.time + 50);
    for (const end = Date.now() + 9000; !(await told()) && Date.now() < end;) await wait(200);
    const book = await told(), para = +/^\/body\/DocFragment\[1\]\/body\/p\[(\d+)\]$/.exec(book?.xp ?? '')?.[1];
    no(para >= 111 && para <= 122 && book.probes.length === 5, `the Kindle was told ${JSON.stringify(book)}`);
    no(!(await p.run(`__gists.kindle['earmark-from-reader.json'].content`)).includes('probes'), 'the Kindle’s own file was changed');
    await p.go('?kindle');
    await p.tap(/^Settings$/);
    await p.tap(/advanced settings/);
    await p.tap(/Kindle with KOReader/);
    await p.offers(/^Turn off on this device$/);
    await p.picture('kindle');
  },
  'sending a book to a Kindle': async (p) => {
    await p.go('?kindle');
    await p.sees(/Test Book/);
    await p.run(`[...document.querySelectorAll('[aria-label^="The Test Book, Jane"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
    await p.offers(/^Send to Kindle$/);
    await p.picture('send-to-kindle');
    await p.tap(/^Send to Kindle$/);
    await p.sees(/Open KOReader/);
    const asked = await p.run('__pickup'), text = await p.run(`__gists.kindle['earmark-books.json'].content`), book = JSON.parse(text).books['a'.repeat(40)];
    no(asked.hash === 'b'.repeat(40) && asked.fileId === 1, `the server was asked for ${JSON.stringify(asked)}`);
    no(book.url === `https://readalong.example/readalong/v1/pickups/${'e'.repeat(32)}` && book.code === 'c0de' && /Test Book/.test(book.title), `the Kindle is told ${text}`);
    no(!text.includes('made-up'), 'a key went into the gist');
  },
  'discover without a connection': async (p) => {
    await p.go('');
    await p.tap(/^Discover$/);
    await p.offers(/^Try again$/);
    await p.picture('discover');
  },
  'a book sent from Discover, removed while preparing, can be sent again': async (p) => {
    await p.go('?sources');
    await p.run('window.confirm = () => true');
    await p.tap(/^Discover$/);
    await p.tap(/^My sources$/);
    await p.run(`(()=>{const e=document.querySelector('[aria-label="Search sources"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'lonely'); e.dispatchEvent(new Event('input',{bubbles:true})); e.focus()})()`);
    await wait(200);
    await p.run(`document.querySelector('[aria-label="Search sources"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
    await p.offers(/^Send The Lonely Book to TorBox$/);
    await p.tap(/^(?!Send).*The Lonely Book/s);
    await p.sees(/0 seeders/);
    await p.picture('discover-seeders');
    await p.tap(/Send to TorBox$/);
    await p.sees(/Added to library/);
    no((await p.run('window.__lookups')) === 1, 'the seeders were looked up twice');
    await p.run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await p.offers(/^Sent The Lonely Book to TorBox$/);
    await p.tap(/^Library$/);
    await p.tap(/Preparing The Lonely Book/);
    await p.sees(/Looking for the torrent · 0 seeders/);
    await p.picture('preparing-seeders');
    await p.tap(/^The Lonely Book, /);
    await p.tap(/Remove from TorBox$/);
    await p.sees(/Removed/);
    await p.tap(/^Discover$/);
    await p.offers(/^Send The Lonely Book to TorBox$/);
    await p.tap(/^Send The Lonely Book to TorBox$/);
    await p.offers(/^Sent The Lonely Book to TorBox$/);
  },
  'settings, advanced and backups': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book/);
    await p.tap(/^Settings$/);
    await p.offers(/^Skip|^15s$/);
    await p.picture('settings');
    no(!/LibriVox/.test(await p.text()), 'sources show before Advanced is opened');
    await p.tap(/^Back up every day$/);
    await p.sees(/Saved .* · 1 kept/);
    const saved = JSON.parse(await p.run('Object.values(window.__saved)[0]'));
    no(saved.kind === 'backup' && !JSON.stringify(saved).includes('made-up'), 'the backup is not a backup, or holds a key');
    await p.tap(/advanced settings/);
    await p.sees(/LibriVox/);
    await p.picture('settings-advanced');
  },
  'a backup that fails says so': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book/);
    await p.run('window.__noDisk = true');
    await p.tap(/^Settings$/);
    await p.tap(/^Back up every day$/);
    await p.sees(/disk full/);
  },
};

let failed = 0;
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
  await wait(200);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const jobs = [['phone', 412, 900], ['window', 1200, 900]].flatMap(([size, w, h]) => Object.entries(checks).filter(([name]) => only.test(`${size}: ${name}`)).map(([name, check]) => async () => {
    const p = await open(port, w, h);
    const picture = p.picture;
    p.picture = (n) => picture(`${size}-${n}`);
    try {
      await check(p);
      no(!/Something went wrong/i.test(await p.text()), 'the crash page is up');
      const errors = await p.run('window.__errors');
      no(!errors.length, `errors in the page: ${errors.join(' | ')}`);
      console.log(`ok      ${size}: ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAILED  ${size}: ${name}\n        ${e.message}`);
      await p.picture(`FAILED-${name.replace(/\W+/g, '-')}`).catch(() => {});
    }
    p.close();
  }));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await j(); }));
} finally {
  const gone = new Promise((r) => { browser.once('exit', r); setTimeout(r, 5000); }); // it writes to its folder until then
  browser.kill();
  await gone;
  site.stop();
  await wait(500);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? `${failed} failed` : 'every screen works');
process.exit(failed ? 1 : 0);
