'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createPreview } = require('../../scripts/preview-ai-chat.cjs');

test('local server only exposes public pages and handles no real DMs', async t => {
  const server = createPreview().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(origin + path, { method: 'HEAD' });
  for (const path of ['/', '/Assets/js/ai-chat.js', '/Assets/css/ai-chat.css', '/vibe-fiber/', '/pattern-generator/']) {
    assert.equal((await get(path)).status, 200, path);
  }
  for (const path of ['/.env.local', '/%2eenv.local', '/.git', '/cloudfunctions/ai-chat/index.js',
    '/cloudfunctions/ai-chat/knowledge/public.json', '/Assets/%2e%2e%2f.env.local', '/package.json']) {
    assert.equal((await get(path)).status, 404, path);
  }
  const denied = await fetch(origin + '/ai-chat', { headers: { Origin: 'https://example.org' } });
  assert.equal(denied.status, 403);
  assert.equal((await fetch(origin + '/dm-api/send', { method: 'POST' })).status, 503);
});

test('only the header button opens the initially hidden chat and preview uses local routes', () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const root = require('node:path').resolve(__dirname, '../..');
  const read = path => readFileSync(root + '/' + path, 'utf8');
  const window = { location: { hostname: '127.0.0.1' } };
  runInNewContext(read('Assets/js/config.js'), { window });
  assert.equal(window.APP_CONFIG.chatEndpoint, '/ai-chat');
  assert.equal(window.APP_CONFIG.apiBase, '/dm-api');
  const html = read('index.html');
  assert.equal(html.match(/aria-controls="zijian-chat"/g)?.length, 1);
  assert.match(html, /<header [^>]*>[^]*?id="chat-launcher"[^>]*aria-expanded="false"[^]*?<\/header>/);
  assert.match(html, /<aside id="zijian-chat"[^>]* hidden>/);
  assert.doesNotMatch(html, /ask-zijian|dm-chat\.(?:css|js)/);
  assert.doesNotMatch(read('Assets/js/ai-chat.js'), /glm-4\.7-flash/i);
});
