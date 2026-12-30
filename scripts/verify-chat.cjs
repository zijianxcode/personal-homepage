'use strict';

// Explicit production smoke test. Sends one public starter question per language.
const assert = require('node:assert/strict');
const { envId } = require('../cloudbaserc.json');
const endpoint = 'https://' + envId + '-1256690240.ap-shanghai.app.tcloudbase.com/ai-chat';
const origin = 'https://bananabox.plus';

async function request(method, headers = {}, body) {
  const res = await fetch(endpoint, {
    method, headers: { Origin: origin, ...headers }, body,
    signal: AbortSignal.timeout(35000)
  });
  assert.ok(res.ok, method + ' returned HTTP ' + res.status);
  assert.equal(res.headers.get('access-control-allow-origin'), origin);
  return res;
}

async function main() {
  const preflight = await request('OPTIONS', {
    'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'content-type'
  });
  assert.match(preflight.headers.get('access-control-allow-methods') || '', /POST/i);
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /content-type|\*/i);
  const status = await request('GET');
  assert.equal((await status.json()).mode, 'glm');
  console.log('Chat preflight and model configuration OK');

  const fallbacks = [];
  for (const [lang, message, source] of [
    ['en', 'Which project should I try first?', '/pattern-generator/'],
    ['cn', '如何把文字变成织物？', '/vibe-fiber/']
  ]) {
    const res = await request('POST', {
      'Content-Type': 'application/json', Accept: 'text/event-stream'
    }, JSON.stringify({ lang, message }));
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/i);
    const events = (await res.text()).split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => JSON.parse(line.slice(5)));
    const modes = events.filter(event => event.type === 'mode').map(event => event.mode);
    assert.equal(modes[0], 'glm');
    if (modes.includes('fallback')) fallbacks.push(lang);
    assert.ok(!events.some(event => event.type === 'error'));
    const answer = events.filter(event => event.type === 'delta').map(event => event.text).join('');
    assert.ok(answer.trim(), 'Empty answer');
    assert.equal(events.find(event => event.type === 'sources')?.sources[0]?.url, source);
    assert.equal(events.at(-1)?.type, 'done');
    console.log(lang, modes.at(-1), 'answer and source OK', source);
  }
  if (fallbacks.length) throw Error('Retrieval fallback in ' + fallbacks.join(', '));
}

main().catch(error => {
  console.error('Chat verification failed:', error.cause?.code || error.message);
  process.exitCode = 1;
});
