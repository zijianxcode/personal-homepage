'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

test('visitor footer adds historical UV once and keeps the CloudBase count raw', async () => {
  const script = new vm.Script(fs.readFileSync(path.resolve(__dirname, '../Assets/js/analytics.js'), 'utf8'));
  const counter = { textContent: '-', dataset: {} };
  const window = { location: { pathname: '/' } };
  async function visit(uv) {
    script.runInNewContext({
      window,
      document: { readyState: 'complete', getElementById: () => counter },
      fetch: async () => ({ ok: true, json: async () => ({ uv, pv: 56 }) })
    });
    await new Promise(resolve => setImmediate(resolve));
  }
  for (const uv of [null, -1, '19', 1.5, Number.MAX_SAFE_INTEGER]) {
    await visit(uv);
    assert.equal(counter.textContent, '-');
  }
  for (const [uv, total] of [[0, '3131'], [19, '3150'], [19, '3150'], [20, '3151']]) {
    await visit(uv);
    assert.equal(counter.textContent, total);
    assert.equal(counter.dataset.selfHostedUv, String(uv));
    assert.equal(window.__selfHostedAnalytics.siteUv, uv);
  }
});

test('both builds compact only shipped site scripts and keep their public API', t => {
  const scripts = require('../package.json').scripts;
  for (const [key, directory] of [['postbuild', 'dist'], ['postbuild:cloudbase', '.cloudbase-deploy']]) {
    assert.ok(scripts[key].includes('node scripts/compact-site-js.js ' + directory));
  }
  const source = path.resolve(__dirname, '../Assets/js');
  const tool = path.resolve(__dirname, '../scripts/compact-site-js.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'homepage-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dest = path.join(root, 'dist/Assets/js');
  fs.cpSync(source, dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'script.js.map'), '{}');
  const run = folder => execFileSync(process.execPath, [tool, folder], { cwd: root, stdio: 'pipe' });
  assert.throws(() => run('.'), /build directory/);
  run('dist');
  assert.ok(!fs.existsSync(path.join(dest, 'script.js.map')));
  let before = 0, after = 0;
  const read = name => fs.readFileSync(path.join(dest, name), 'utf8');
  for (const file of fs.readdirSync(source).filter(file => file.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(source, file), 'utf8');
    const js = read(file);
    assert.notEqual(js, src, file);
    assert.doesNotMatch(js, /sourceMappingURL|\bdebugger\b|\beval\(/);
    new vm.Script(js, { filename: file });
    before += Buffer.byteLength(src);
    after += Buffer.byteLength(js);
  }
  assert.ok(after < before, 'the production scripts should reduce bytes transferred');
  assert.doesNotMatch(read('dm-chat.js'), /ensureVisitorSession/);
  assert.doesNotMatch(read('things-page.js'), /getThingsPageConfig/);
  const context = vm.createContext({ window: {} });
  for (const file of ['config.js', 'permit-modal.js', 'particle-title.js']) vm.runInContext(read(file), context);
  assert.match(context.window.APP_CONFIG.apiBase, /\.service\.tcloudbase\.com\/dm-api$/);
  assert.equal(typeof context.window.PermitCodeModal.openPermitCodeModal, 'function');
  assert.equal(vm.runInContext('typeof ParticleTitle', context), 'function');
});
