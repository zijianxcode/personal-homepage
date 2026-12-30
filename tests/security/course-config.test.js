'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scripts } = require('../../package.json');
const check = () => require('../../scripts/check-course-config.js');
const counts = { things: 8, 'ai-innovative-design': 2, 'hci-prototyping': 8,
  'composition-and-form': 4, 'cultural-brand-innovation': 5, 'ux-design-innovation': 2 };
const encode = value => 'base64:' + Buffer.from(JSON.stringify(value)).toString('base64');
function courses() {
  return Object.fromEntries(Object.entries(counts).map(([name, size]) => [name, {
    code: 'fixture-only',
    items: Array.from({ length: size }, (_, i) => ({ name: 'Item', url: 'https://example.org/' + i })),
  }]));
}

test('deploy and production verification require a live course preflight', () => {
  assert.match(scripts.deploy, /npm run check:courses && .*tcb hosting deploy/);
  assert.match(scripts['verify:production'], /npm run check:courses/);
});

test('all course pages have minimum counts and the live check supports both storage formats', () => {
  const { validate, minimum } = check();
  const data = courses();
  assert.deepEqual(minimum, counts);
  const fs = require('node:fs');
  const root = require('node:path').resolve(__dirname, '../..');
  const ids = fs.readdirSync(root).filter(f => /^things-.*\.html$/.test(f))
    .map(f => fs.readFileSync(root + '/' + f, 'utf8').match(/data-things-resource="([^"]+)"/)[1]);
  assert.deepEqual(ids.sort(), Object.keys(minimum).sort());
  validate({ PERMIT_RESOURCES_JSON: JSON.stringify(data) });
  const legacy = data.things;
  delete data.things;
  validate({ PERMIT_RESOURCES_JSON: encode(data), THINGS_PERMIT_CODE: legacy.code,
    THINGS_CONTENT_JSON: encode(legacy.items) });
  assert.throws(() => validate({ PERMIT_RESOURCES_JSON: encode(data) }), /things\b/);
});

test('invalid codes, missing items, duplicate URLs and malformed data fail without leaking content', () => {
  const { validate } = check();
  for (const modify of [
    c => { c.code = ' '; }, c => c.items.pop(), c => { c.items[0].name = ''; },
    c => { c.items[0].url = 'http://example.org/private'; }, c => { c.items[1] = c.items[0]; },
  ]) {
    const data = courses();
    modify(data.things);
    assert.throws(() => validate({ PERMIT_RESOURCES_JSON: JSON.stringify(data) }),
      e => /things\b/.test(e.message) && !/fixture-only|example.org/.test(e.message));
  }
  assert.throws(() => validate({ PERMIT_RESOURCES_JSON: 'secret-input' }),
    e => !e.message.includes('secret-input'));
});

test('refuse an unexpected gateway target or an inactive function', async () => {
  const { verify } = check();
  await assert.rejects(verify(async () => [{ path: '/dm-api', name: 'old' }]), /route/);
  const route = [{ path: '/dm-api', name: 'dm-api-node24' }];
  await assert.rejects(verify(async args => args[0] === 'service' ? route : { Status: 'Failed' }), /function/);
});
