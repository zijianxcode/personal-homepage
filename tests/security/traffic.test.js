'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const source = read('cloudfunctions/dm-api/index.js');
const origin = 'https://bananabox.plus';

function fixture() {
  const calls = [];
  const db = {
    command: { neq: value => ({ neq: value }), inc: value => ({ inc: value }) },
    collection(name) {
      calls.push(name);
      return {
        where() { return this; }, limit() { return this; },
        async get() { return { data: [] }; }, async add() { return { id: 'fixture' }; },
      };
    },
  };
  let now = 1000000;
  const context = {
    exports: {}, Buffer, setTimeout, Date: { now: () => now },
    process: { env: { ALLOWED_ORIGINS: origin, APP_SESSION_SECRET: 'only-a-test-fixture' } },
    require(name) {
      if (name === '@cloudbase/node-sdk') return { init: () => ({ database: () => db }) };
      if (name === 'crypto') return require('node:crypto');
      throw Error(name);
    },
  };
  vm.runInNewContext(source, context);
  const request = (route, data, options = {}) => context.exports.main({
    path: route, httpMethod: 'POST', requestContext: { sourceIp: '192.0.2.1' },
    headers: { origin, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(data), ...options,
  });
  return { request, calls, advance: ms => { now += ms; } };
}

test('only the homepage may record analytics, with a valid browser origin and site key', async () => {
  const { request, calls } = fixture();
  const visit = { siteKey: 'personal-homepage', visitorId: 'v_123' };
  for (const headers of [{ origin: 'https://other.invalid' }, { origin: 'null' }, {}]) {
    assert.equal((await request('/analytics/track', visit, { headers })).statusCode, 403);
  }
  for (const siteKey of ['other', '', null, ['personal-homepage']]) {
    assert.equal((await request('/analytics/track', { ...visit, siteKey })).statusCode, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await request('/analytics/track', visit)).statusCode, 200);
  assert.ok(calls.length);
});

test('reject oversized, non-JSON and malformed bodies before dispatch, including encoded inputs', async () => {
  const { request, calls } = fixture();
  const body = JSON.stringify({ data: '字'.repeat(23000) });
  const route = '/visitor/session';
  assert.equal((await request(route, null, { body })).statusCode, 413);
  assert.equal((await request(route, null, { body: Buffer.from(body).toString('base64'), isBase64Encoded: true })).statusCode, 413);
  assert.equal((await request(route, {}, { headers: { origin, 'content-type': 'text/plain' } })).statusCode, 415);
  for (const invalid of ['null', '[]', '{', '42']) {
    assert.equal((await request(route, null, { body: invalid })).statusCode, 400);
  }
  assert.equal((await request(route)).statusCode, 200);
  assert.equal(calls.length, 0);
});

test('session creation has an independent IP budget and recovers after the window', async () => {
  const { request, advance } = fixture();
  const session = () => request('/visitor/session');
  for (let i = 0; i < 60; ++i) assert.equal((await session()).statusCode, 200);
  const limited = await session();
  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers['Retry-After'], '60');
  assert.equal((await request('/visitor/session', undefined, { requestContext: { sourceIp: '192.0.2.2' } })).statusCode, 200);
  advance(60000);
  assert.equal((await session()).statusCode, 200);
});

test('normal chat polling and nickname checks are allowed, excessive reads stop before the DB', async () => {
  const { request, calls } = fixture();
  const token = JSON.parse((await request('/visitor/session')).body).token;
  const headers = { origin, authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  for (const [route, httpMethod, max] of [['/poll', 'GET', 30], ['/check-nickname', 'POST', 12]]) {
    const visit = () => request(route, httpMethod === 'GET' ? undefined : { nickname: 'Test' }, { httpMethod, headers });
    for (let i = 0; i < max; ++i) assert.equal((await visit()).statusCode, 200);
    const before = calls.length;
    assert.equal((await visit()).statusCode, 429);
    assert.equal(calls.length, before);
  }
});

test('only local scripts run on the homepage, research page and private inbox', () => {
  for (const page of ['index.html', 'research.html', 'admin-dm.html']) {
    const html = read(page);
    assert.ok(!/<script\b[^>]*\bsrc\s*=\s*["'](?:https?:)?\/\//i.test(html), page);
    assert.ok(/<meta http-equiv="Content-Security-Policy"[^>]*script-src 'self';/i.test(html), page);
    if (page !== 'admin-dm.html') assert.ok(html.includes('Assets/js/analytics.js'));
  }
});

test('CDN headers block foreign framing without altering CORS or plan-specific traffic controls', () => {
  const { harden } = require('../../scripts/harden-hosting-security');
  const cors = { HeaderName: 'Access-Control-Allow-Origin', HeaderValue: [origin] };
  const config = { RspHeader: { Switch: 'on', HeaderRules: [cors] } };
  const plan = harden(config);
  assert.ok(!('IpFreqLimit' in plan));
  assert.deepEqual(plan.RspHeader.HeaderRules[0], cors);
  assert.deepEqual(harden(plan), plan);
  const rules = Object.fromEntries(plan.RspHeader.HeaderRules.map(r => [r.HeaderName, r.HeaderValue[0]]));
  assert.match(rules['Content-Security-Policy'], /frame-ancestors 'self'/);
  assert.equal(rules['X-Frame-Options'], 'SAMEORIGIN');
  assert.ok(!('IpFreqLimit' in harden({ ...config, IpFreqLimit: { Switch: 'on', Qps: 200 } })));
});

test('a burst of analytics writes has a per-instance ceiling, separate from normal messaging', async () => {
  const { request, calls, advance } = fixture();
  const track = n => request('/analytics/track', { siteKey: 'personal-homepage', visitorId: 'v_' + n },
    { requestContext: { sourceIp: '192.0.2.' + (1 + n % 20) } });
  for (let n = 0; n < 180; n++) assert.equal((await track(n)).statusCode, 200);
  const before = calls.length;
  assert.equal((await track(180)).statusCode, 429);
  assert.equal(calls.length, before);
  assert.equal((await request('/visitor/session')).statusCode, 200);
  advance(60000);
  assert.equal((await track(181)).statusCode, 200);
});

test('a permitted JSON preflight, encoded visit and valid message still work', async () => {
  const { request, calls } = fixture();
  const preflight = await request('/analytics/track', undefined, { httpMethod: 'OPTIONS' });
  assert.equal(preflight.headers['Access-Control-Allow-Origin'], origin);
  const visit = JSON.stringify({ siteKey: 'personal-homepage', visitorId: 'v_abc' });
  assert.equal((await request('/analytics/track', undefined, {
    body: Buffer.from(visit).toString('base64'), isBase64Encoded: true,
  })).statusCode, 200);
  const token = JSON.parse((await request('/visitor/session')).body).token;
  const auth = { origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const message = await request('/send', { content: '你好' }, { headers: auth });
  assert.equal(message.statusCode, 200);
  assert.ok(calls.includes('dm_messages'));
});

test('CloudBase preserves the reviewed dependency overrides when updating the function', () => {
  const config = JSON.parse(read('cloudbaserc.json')).functions.find(fn => fn.name === 'dm-api-node24');
  assert.equal(config.installDependency, false, 'upload the local npm ci output');
  const pkg = JSON.parse(read('cloudfunctions/dm-api/package.json'));
  const lock = JSON.parse(read('cloudfunctions/dm-api/package-lock.json'));
  for (const [name, version] of Object.entries(pkg.overrides)) {
    assert.equal(lock.packages['node_modules/' + name].version, version);
  }
});

test('the homepage keeps its public route while the event function uses Node.js 24 and the existing budget', () => {
  const config = JSON.parse(read('cloudbaserc.json')).functions.find(fn => fn.name === 'dm-api-node24');
  assert.ok(config, 'missing Node 24 deployment target');
  assert.equal(config.dir, 'cloudfunctions/dm-api');
  assert.equal(config.runtime, 'Nodejs24.11');
  assert.equal(config.handler, 'index.main');
  assert.equal(config.memorySize, 256);
  assert.equal(config.timeout, 10);
  const window = { location: { hostname: 'bananabox.plus' } };
  vm.runInNewContext(read('Assets/js/config.js'), { window });
  const gateway = 'https://' + JSON.parse(read('cloudbaserc.json')).envId + '.service.tcloudbase.com';
  assert.equal(window.APP_CONFIG.apiBase, gateway + '/dm-api');
  assert.equal(window.APP_CONFIG.chatEndpoint, 'https://homepage-1gthisc4771d43ac-1256690240.ap-shanghai.app.tcloudbase.com/ai-chat');
  assert.ok(read('index.html').match(/connect-src [^";]*/)[0].includes(window.APP_CONFIG.chatEndpoint));
  assert.ok(!read('cloudfunctions/dm-api/scf_bootstrap').includes('node18'));
});
