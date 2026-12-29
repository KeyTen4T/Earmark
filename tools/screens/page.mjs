// Headless Chrome for the screen checks (run.mjs) and the README's pictures (readme.mjs).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Starts Chrome with a profile of its own. Resolves with its port and a way to stop it. */
export async function startChrome() {
  const chrome = [process.env.CHROME, 'google-chrome', 'chromium', 'chromium-browser'].find((c) => c && !spawnSync(c, ['--version']).error);
  if (!chrome) { console.error('No Chrome found: set CHROME to its path.'); process.exit(1); }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-screens-'));
  const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  const stop = async () => {
    const gone = new Promise((r) => { browser.once('exit', r); setTimeout(r, 5000); }); // it writes to its folder until then
    browser.kill();
    await gone;
    await wait(500);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await wait(100);
    await wait(200);
    return { port: fs.readFileSync(portFile, 'utf8').split('\n')[0], stop };
  } catch (e) { await stop(); throw e; }
}

/** A page of its own, with nothing stored in it yet. */
export async function open({ port, url, shots }, width, height, deviceScaleFactor = 1) {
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
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: width < 700 });
  const run = async (js) => {
    const r = await cdp('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const text = () => run('document.body.innerText');
  const names = () => run(`[...document.querySelectorAll('[role=button],button,[role=tab],[role=switch],input[type=checkbox]')].filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden=true]')).map(e=>e.getAttribute('aria-label')||e.innerText.trim())`);
  const until = async (what, test) => {
    for (const end = Date.now() + 9000; Date.now() < end; await wait(100)) if (await test()) return;
    throw new Error(`never saw ${what}`);
  };
  return {
    go: async (query) => { await cdp('Page.navigate', { url: url + query }); await wait(300); },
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
    /** As with the device set to less motion. */
    calm: () => cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }),
    size: (w, h) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor, mobile: w < 700 }),
    picture: async (name) => {
      if (!shots) return;
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
    },
    close: () => { ws0.close(); },
  };
}
