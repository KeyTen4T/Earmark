// Opens every main screen in Chrome with a made-up account and uses it:  node tools/screens/run.mjs [web folder] [folder for pictures]
// ONLY=<pattern> runs just the checks whose "phone: name" or "window: name" matches.
// Needs Google Chrome or Chromium (CHROME=/path/to/it) and a web export. Exits with 1 when something is wrong.
import { open, startChrome, wait } from './page.mjs';
import { serve } from './site.mjs';

const [web = 'dist', shots] = process.argv.slice(2);
const only = new RegExp(process.env.ONLY ?? '');
const browser = await startChrome();
const site = await serve(web);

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
    await p.offers(/^Emma, Jane Austen.*, local/);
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
  'Local and Purchased show wherever the library has the book': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book, Jane Tester/);
    if (await p.run('innerWidth') < 700) await p.tap(/^Add a book$/); else await p.tap(/^Add a/);
    await p.tap(/^Choose a folder on this device$/);
    await p.offers(/^Emma, Jane Austen.*, local$/);
    // The app can't mark a book from the device as bought, but the badges have to fit if one ever is.
    const emma = await p.run(`(() => { const all = {}; for (let i = 0; i < localStorage.length; i++) for (const h of (localStorage.getItem(localStorage.key(i)) ?? '').matchAll(/"hash":"([0-9a-f]{40})","name":"[^"]*Emma/g)) return h[1]; })()`);
    no(emma, 'the book from the device was not stored');
    await p.run(`localStorage.setItem('purchased', JSON.stringify({ ['${'a'.repeat(40)}']: { value: true, updated: 1 }, ['${emma}']: { value: true, updated: 1 } }))`);
    await p.go('?again');
    await p.offers(/^The Test Book, Jane Tester.*, purchased$/);
    await p.offers(/^Emma, Jane Austen.*, local, purchased$/);
    await p.sees(/Local\s+Purchased/);
    await p.picture('badges');
    await p.tap(/^On this device, 2 books$/);
    await p.offers(/^Emma, Jane Austen.*, local, purchased$/);
    await p.offers(/^The Harbour.*, local$/);
    await p.sees(/Local\s+Purchased/);
    await p.picture('badges-shelf');
    for (const book of ['Emma, Jane', 'The Harbour']) {
      await p.run(`[...document.querySelectorAll('[aria-label^="${book}"]')].pop().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
      await p.tap(/^Mark as finished$/);
      await wait(900);
    }
    await p.tap(/^Back to the library$/);
    await p.tap(/^Finished, 2 books$/);
    await p.sees(/Jane Austen · Local · Purchased · Finished/);
    await p.picture('badges-finished');
    await p.tap(/^Back to the library$/);
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await wait(2500);
    await p.tap(/^Close player$/);
    await p.sees(/Purchased\s+The Test Book/);
    await wait(800);
    await p.picture('badges-listening');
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
  'read-along as a book': async (p) => {
    await p.go('');
    await p.offers(/^The Test Book/);
    await p.tap(/^Settings$/);
    await p.run(`[...document.querySelectorAll('[role=radio]')].find(e=>/^Book:/.test(e.getAttribute('aria-label'))).click()`);
    await p.sees(/Book: A book that opens/);
    await p.go(''); // the choice is kept
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.offers(/^Paragraph 3 says that Maria/); // a paragraph on a page; one only laid out to be counted is no button
    await wait(1300);
    await p.picture('read-along-book');
    no(!(await p.names()).some((n) => /Paragraph 40 /.test(n)), 'pages further on are drawn too');
    if (await p.run('innerWidth') < 900) { // the narrator reaches the foot of the page
      await p.tap(/^Skip forward 30/);
      await p.offers(/Paragraph 10 says/);
      no(!(await p.names()).includes('Back to current'), 'a page the narrator turned counts as turned by hand');
    }
    for (let i = 0; i < 4; i++) await p.tap(/^Skip forward 30/);
    await p.offers(/Paragraph 3[0-9] says/);
    await wait(800);
    await p.tap(/^Previous page$/);
    await p.offers(/^Back to current$/);
    await wait(800);
    no(!(await p.names()).some((n) => /Paragraph 3[89] says/.test(n)), 'the page did not turn back');
    await p.tap(/^Back to current$/);
    await p.offers(/Paragraph 3[0-9] says/);
    await wait(800);
    const para = (await p.names()).filter((n) => /Paragraph \d+ says/.test(n)).pop().match(/\d+/)[0];
    await p.tap(new RegExp(`Paragraph ${para} says`));
    await wait(700);
    const at = await clock(p);
    no(Math.abs(at - para * 4) <= 3, `tapping paragraph ${para} went to ${at} s`);
  },
  'the controls stay while reading along, until their button hides them': async (p) => {
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.offers(/Paragraph 3 says that Maria/);
    await wait(7000); // longer than the 6 s after which they used to go by themselves
    const wide = await p.run('innerWidth') >= 900;
    const has = async (x) => (await p.names()).includes(x);
    no(await has('Previous chapter'), 'the controls went by themselves');
    no((await has('Hide the controls')) === !wide, 'the button to hide them is in the wrong place');
    if (wide) return;
    await p.tap(/^Hide the controls$/);
    await wait(700);
    no(!(await has('Previous chapter')), 'the controls did not hide');
    await p.picture('read-along-controls-hidden');
    await p.run(`[...document.querySelectorAll('[role=button],button')].filter(e=>/Paragraph 5 says/.test(e.innerText)).pop().click()`);
    await wait(500);
    no(!(await has('Previous chapter')), 'a tap on the text brought the controls back');
    await p.tap(/^Show the controls$/);
    await p.offers(/^Previous chapter$/);
    const at = await clock(p);
    no(Math.abs(at - 20) <= 4, `the tapped paragraph was not gone to: ${at} s`);
    // Hidden, they leave the text all of the screen, down to its bottom edge; in a book the buttons lie in the page's margin.
    for (const [style, margin] of [['scroll', 0], ['book', 72]]) {
      await p.run(`localStorage.setItem('read_style', '"${style}"')`);
      await p.go('');
      await p.tap(/^The Test Book, Jane Tester/);
      await p.offers(/^Pause$/);
      await p.tap(/^Read along$/);
      await p.offers(/Paragraph 3 says that Maria/);
      await wait(2200);
      await p.tap(/^Hide the controls$/);
      await wait(1200);
      const left = await p.run(`innerHeight - Math.max(...[...document.querySelectorAll('[role=button],button')].filter(e=>/Paragraph \\d+ says/.test(e.innerText)&&e.getClientRects().length).map(e=>e.getBoundingClientRect().bottom))`);
      no(left <= margin, `${style}: ${left} points are left empty under the text`);
      await p.picture(`read-along-full-${style}`);
      await p.tap(/^Show the controls$/);
      await p.offers(/^Previous chapter$/);
    }
  },
  'the text of a read-along grows and shrinks in every style': async (p) => {
    const pinch = (by) => p.run(`(()=>{ const e=[...document.querySelectorAll('[role=button],button')].filter(e=>/Paragraph \\d+ says/.test(e.innerText)&&e.getClientRects().length).pop(); for (let i=0;i<8;i++) e.dispatchEvent(new WheelEvent('wheel',{deltaY:${by},ctrlKey:true,bubbles:true,cancelable:true})); })()`);
    const size = () => p.run(`(()=>{ const e=[...document.querySelectorAll('[role=button] *,button *')].filter(e=>/^\\s*Paragraph \\d+ says/.test(e.textContent)&&!e.children.length&&e.getClientRects().length).pop(); return parseFloat(getComputedStyle(e).fontSize) })()`);
    for (const style of ['scroll', 'book']) {
      await p.go('');
      await p.run(`localStorage.setItem('read_style', '"${style}"'); localStorage.removeItem('read_size')`);
      await p.go('');
      await p.tap(/^The Test Book, Jane Tester/);
      await p.offers(/^Pause$/);
      await p.tap(/^Read along$/);
      await p.offers(/Paragraph 3 says that Maria/);
      await wait(2200);
      const before = await size();
      await pinch(-20);
      await p.sees(/Text size 1[5-9][05]%|Text size 200%/);
      await wait(1100);
      const after = await size();
      no(after > before * 1.4, `${style}: the text went from ${before} to ${after}`);
      await p.offers(/Paragraph 3 says that Maria/); // still at the place being read
      no(!(await p.names()).includes('Back to current'), `${style}: a pinch counts as leaving the narrator`);
      await p.picture(`text-size-${style}`);
    }
    await p.go(''); // kept
    await p.tap(/^Settings$/);
    await p.offers(/^Smaller text$/);
    const kept = await p.run(`localStorage.getItem('read_size')`);
    no(Number(kept) > 1.4, `the size was not kept: ${kept}`);
    await p.tap(/^Smaller text$/);
    await wait(200);
    no(Number(await p.run(`localStorage.getItem('read_size')`)) < Number(kept), 'Smaller text did nothing');
  },
  'read-along as a book, with less motion': async (p) => {
    await p.calm();
    await p.go('');
    await p.run(`localStorage.setItem('read_style', '"book"')`);
    await p.go('');
    await p.tap(/^The Test Book, Jane Tester/);
    await p.offers(/^Pause$/);
    await p.tap(/^Read along$/);
    await p.offers(/Paragraph 3 says that Maria/);
    const turned = await p.run(`(async()=>{ let seen=false; const look=()=>{ if([...document.querySelectorAll('*')].some(e=>/rotateY/.test(e.style.transform))) seen=true; };
      const id=setInterval(look,16); [...document.querySelectorAll('[aria-label="Next page"]')].pop().click(); await new Promise(r=>setTimeout(r,700)); clearInterval(id); return seen })()`);
    no(!turned, 'a page moved');
    await p.offers(/Paragraph ([89]|1[0-9]) says/);
    await p.offers(/^Back to current$/);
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
  const jobs = [['phone', 412, 900], ['window', 1200, 900]].flatMap(([size, w, h]) => Object.entries(checks).filter(([name]) => only.test(`${size}: ${name}`)).map(([name, check]) => async () => {
    const p = await open({ port: browser.port, url: site.url, shots }, w, h);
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
  await browser.stop();
  site.stop();
}
console.log(failed ? `${failed} failed` : 'every screen works');
process.exit(failed ? 1 : 0);
