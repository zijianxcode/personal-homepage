'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parse } = require('parse5');

const read = name => fs.readFileSync(name, 'utf8');

test('home and gallery share a local font preload and retain licensed WOFF2 subsets', () => {
  for (const file of ['index.html', 'visual-coding.html']) {
    const html = read(file);
    assert.ok(!/fonts\.g(?:oogleapis|static)\.com/.test(html), file);
    assert.ok(html.includes('Assets/css/fonts.css'));
    assert.match(html, /rel="preload"[^>]+inter-[^"]+-latin\.woff2"[^>]+crossorigin/);
  }
  const faces = [...read('Assets/css/fonts.css').matchAll(/url\(\.\.\/fonts\/([\w-]+\.woff2)\)/g)];
  assert.ok(faces.length >= 4);
  for (const [, name] of faces) {
    assert.equal(fs.readFileSync('Assets/fonts/' + name).toString('ascii', 0, 4), 'wOF2');
    assert.match(read('Assets/fonts/' + name.split('-')[0] + '-OFL.txt'), /SIL OPEN FONT LICENSE/i);
  }
});

function loadPage(name, { observer = true, hidden = false } = {}) {
  const events = {}, frames = new Map(), observed = new Set();
  let id = 0, roots = 0, strokes = 0, seed = 42, notify;
  const noop = () => {};
  const ctx = { setTransform: noop, clearRect: noop, beginPath: noop, arc: noop, fill: noop,
    moveTo: noop, lineTo: noop, stroke: () => strokes++ };
  const canvas = { style: {}, getContext: () => ctx };
  const document = {
    hidden, getElementById: () => ({ appendChild: noop }), createElement: () => canvas,
    addEventListener: (type, fn) => { events[type] = fn; },
  };
  const math = Object.create(Math);
  math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  math.sqrt = n => { roots++; return Math.sqrt(n); };
  const window = { innerWidth: 1920, innerHeight: 1080, addEventListener: noop,
    requestAnimationFrame: fn => { frames.set(++id, fn); return id; },
    cancelAnimationFrame: key => frames.delete(key),
    setTimeout: () => assert.fail('no timer should be polling a hidden tab') };
  if (observer) window.IntersectionObserver = class {
    constructor(fn) { notify = fn; }
    observe(el) { observed.add(el); }
    unobserve(el) { observed.delete(el); }
  };
  const source = read('Assets/js/' + name).replace(/\}\)\(\);\s*$/, `
    window.start = () => new ParticleBackground('canvas-container');
    window.preview = () => initPreviews();
  })();`);
  vm.runInNewContext(source, { ...window, window, document, Math: math });
  return { window, document, frames, observed, notify: entries => notify(entries),
    visibility: state => { document.hidden = state; events.visibilitychange(); },
    stats: () => ({ roots, strokes }) };
}

for (const name of ['script.js', 'vc-page.js']) {
  test(name + ' renders the same connections without taking distant square roots', () => {
    const page = loadPage(name);
    page.window.start();
    const { strokes, roots } = page.stats();
    assert.equal(strokes, 315);
    assert.equal(roots, strokes);
  });

  test(name + ' stops while hidden and resumes a single animation loop', () => {
    const page = loadPage(name, { hidden: true });
    page.window.start();
    assert.equal(page.frames.size, 0);
    page.visibility(false);
    page.visibility(false);
    assert.equal(page.frames.size, 1);
    page.visibility(true);
    assert.equal(page.frames.size, 0);
  });
}

test('large covers and live previews stay inert until their card approaches the viewport', () => {
  const active = [], deferred = [];
  function walk(node, list) {
    if (['img', 'iframe'].includes(node.tagName)) list.push(node.attrs.find(a => a.name === 'src').value);
    if (node.tagName === 'template') walk(node.content, deferred);
    for (const child of node.childNodes || []) walk(child, list);
  }
  walk(parse(read('visual-coding.html')), active);
  assert.ok(active.includes('Assets/img/zj-pattern-cover-bw.webp'));
  assert.match(read('visual-coding.html'), /<img src="Assets\/img\/zj-pattern-cover-bw.webp"[^>]*fetchpriority="high"/);
  for (const url of ['Assets/img/effecter-cover.gif', 'Assets/img/vibe-fiber-cover.gif',
    'card-freeze/', 'projects/kinetic-typography-clock.html', 'projects/floating-clock.html']) {
    assert.ok(deferred.includes(url) && !active.includes(url), url);
  }
  for (const observer of [true, false]) {
    const page = loadPage('vc-page.js', { observer });
    let mounts = 0;
    const target = {};
    const template = { parentElement: target, content: {}, replaceWith: () => mounts++ };
    target.querySelector = () => template;
    page.document.querySelectorAll = () => [template];
    page.window.preview();
    if (observer) {
      assert.ok(page.observed.has(target));
      page.notify([{ target, isIntersecting: false }]);
      assert.equal(mounts, 0);
      page.notify([{ target, isIntersecting: true }]);
      assert.equal(page.observed.size, 0);
    }
    assert.equal(mounts, 1);
  }
});
