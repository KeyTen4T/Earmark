// Turns a web export into the site for an iPhone:  node iphone/build.mjs [web export] [folder to write]
// `npm run iphone:build` makes the export first. With EARMARK_GREETING="Hello" the app opens on a page like an e-reader's
// that says so, with a heart, and starts in the Paper theme.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The page itself, so it is there before any script. shell.js takes it away. */
const launch = (greeting, font) => {
  const text = greeting.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<style>@font-face { font-family: Launch; src: url("${font}"); font-display: block; }</style>
  <div id="launch" role="status" aria-label="${text}">
    <div class="launch-words"><p>${text}</p>
      <svg viewBox="0 0 32 29" width="58" aria-hidden="true"><path d="M16 28C6 20 1 15 1 8.8 1 4.300 4.500 1 8.700 1 11.600 1 14.400 2.600 16 5.300 17.600 2.600 20.400 1 23.300 1 27.500 1 31 4.300 31 8.800 31 15 26 20 16 28Z"/></svg></div>
    <div class="launch-foot"><i></i><span>Opening your library</span></div>
  </div>`;
};

export function build(web, out, greeting = '') {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(web, out, { recursive: true });
  const add = (from, name) => fs.copyFileSync(path.join(HERE, from), path.join(out, name));
  add('shell.js', 'shell.js');
  add('shell.css', 'shell.css');
  add('../assets/icon/icon.png', 'app-icon.png');
  const paper = greeting ? '#EFECE4' : '#12100D';
  fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
    name: 'Earmark', short_name: 'Earmark', start_url: '/', scope: '/', display: 'standalone', background_color: paper, theme_color: paper,
    icons: [{ src: '/app-icon.png', sizes: '1024x1024', type: 'image/png' }],
  }));

  let page = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  const app = /<script src="([^"]+)" defer><\/script>/.exec(page);
  const viewport = /<meta name="viewport"[^>]*>/;
  if (!app || !viewport.test(page) || page.match(/<script/g).length !== 1) throw new Error('The web export looks different than expected: check iphone/build.mjs');
  page = page
    // maximum-scale keeps Safari from zooming in on a text field; pinching still works.
    .replace(viewport, `<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Earmark" />
    <meta name="apple-mobile-web-app-status-bar-style" content="${greeting ? 'default' : 'black-translucent'}" />
    <meta name="robots" content="noindex" />
    <meta name="theme-color" content="${paper}" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/app-icon.png" />
    <link rel="stylesheet" href="/shell.css" />`)
    .replace(app[0], `<script src="/shell.js" data-app="${app[1]}"></script>`);
  if (greeting) {
    const fonts = path.join(out, 'assets/assets/fonts'), font = fs.readdirSync(fonts).find((f) => f.startsWith('Literata-Regular'));
    if (!font) throw new Error('Literata is not in the web export');
    page = page.replace('<html', '<html class="greets"').replace(/<body>/, () => `<body>\n  ${launch(greeting, `/assets/assets/fonts/${font}`)}`);
  }
  fs.writeFileSync(path.join(out, 'index.html'), page);

  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const at = path.join(dir, e.name); if (e.isDirectory()) walk(at); else files.push(at); } };
  walk(out);
  files.sort();
  const sum = crypto.createHash('sha256');
  for (const f of files) sum.update(path.relative(out, f)).update(fs.readFileSync(f));
  const urls = ['/', ...files.map((f) => `/${path.relative(out, f).split(path.sep).join('/')}`).filter((u) => u !== '/index.html')];
  fs.writeFileSync(path.join(out, 'sw.js'), fs.readFileSync(path.join(HERE, 'sw.js'), 'utf8')
    .replace('__BUILD__', sum.digest('hex').slice(0, 12)).replace('__FILES__', () => JSON.stringify(urls)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [web = 'dist', out = 'dist-iphone'] = process.argv.slice(2);
  build(web, out, process.env.EARMARK_GREETING?.trim());
  console.log(`Wrote ${out}`);
}
