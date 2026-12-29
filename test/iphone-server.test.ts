// The iPhone site's server: it may only ever pass things on to the two services it was made for, and keeps nothing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
// @ts-ignore -- plain JavaScript
import { createServer, relayTarget } from '../iphone/server.mjs';

test('the relay reaches only the services it was made for', () => {
  assert.equal(relayTarget('GET', '/relay/torbox/v1/api/torrents/mylist?bypass_cache=true').url.href, 'https://api.torbox.app/v1/api/torrents/mylist?bypass_cache=true');
  assert.equal(relayTarget('GET', '/relay/audible/1.0/catalog/products?x=1').key, false);
  for (const [method, url] of [
    ['GET', '/relay/other/v1/api/x'], ['GET', '/relay/constructor/v1/api/x'], ['GET', '/relay/torbox/'], ['GET', '/relay/torbox//evil.example/v1/api/'],
    ['GET', '/relay/torbox/v1/api/../../admin'], ['GET', '/relay/torbox/v1/api/%2e%2e/%2e%2e/admin'], ['GET', '/relay/torbox/v1/api/..%2f..%2fadmin'],
    ['GET', '/relay/torbox@evil.example/v1/api/x'], ['POST', '/relay/audible/1.0/catalog/products'], ['PATCH', '/relay/torbox/v1/api/x'],
  ]) assert.equal(relayTarget(method, url), null, `${method} ${url}`);
});

test('the site: files, keys as headers, and nothing for other sites', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-iphone-'));
  fs.mkdirSync(path.join(root, 'site'));
  fs.writeFileSync(path.join(root, 'site', 'index.html'), 'the app');
  fs.writeFileSync(path.join(root, 'secret'), 'not for you');
  const asked: any[] = [];
  let answer = () => new Response('{"success":true}', { headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' } });
  const server = createServer(path.join(root, 'site'), { fetchImpl: async (url: string, init: any) => { asked.push({ url, ...init }); return answer(); } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as any;
  // Not fetch: it tidies addresses up and refuses the sec- headers.
  const ask = (url: string, headers: Record<string, string> = {}, method = 'GET', body?: Buffer) => new Promise<any>((done, fail) => {
    const req = http.request({ port, host: '127.0.0.1', path: url, method, headers }, (res) => {
      let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', fail); req.end(body);
  });
  const own = { 'sec-fetch-site': 'same-origin' };
  try {
    assert.equal((await ask('/')).text, 'the app');
    for (const p of ['/../secret', '/%2e%2e/secret', '/..%2fsecret', '/nothing', '/%00']) assert.notEqual((await ask(p)).status, 200, p);

    const key = { authorization: 'Bearer K', 'x-relay-token': 'K', cookie: 'c=1' };
    assert.equal((await ask('/relay/torbox/v1/api/x', key)).status, 403);
    assert.equal((await ask('/relay/torbox/v1/api/x', { ...key, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal(asked.length, 0);

    const ok = await ask('/relay/torbox/v1/api/torrents/requestdl?file_id=2', { ...own, ...key });
    assert.equal(ok.text, '{"success":true}');
    assert.equal(ok.headers['set-cookie'], undefined);
    assert.equal(asked[0].url, 'https://api.torbox.app/v1/api/torrents/requestdl?file_id=2&token=K');
    assert.deepEqual(asked[0].headers, { authorization: 'Bearer K' });

    await ask('/relay/audible/1.0/catalog/products', { ...own, ...key });
    assert.deepEqual(asked[1].headers, {}, 'a key went to a service it is not for');
    assert.ok(!asked[1].url.includes('token'));

    answer = () => new Response('<script>', { headers: { 'content-type': 'text/html' } });
    assert.equal((await ask('/relay/torbox/v1/api/x', own)).headers['content-type'], 'application/octet-stream');
    answer = () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1/' } });
    assert.equal((await ask('/relay/torbox/v1/api/x', own)).status, 502);
    assert.equal((await ask('/relay/torbox/v1/api/x', own, 'POST', Buffer.alloc(13 * 1024 * 1024))).status, 413);
  } finally { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
