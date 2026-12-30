'use strict';
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const path = require('node:path');
const { envId, functions } = require('../cloudbaserc.json');

// Public minimum counts only. Never log the function response, codes, or URLs.
const minimum = {
  things: 8,
  'ai-innovative-design': 2,
  'hci-prototyping': 8,
  'composition-and-form': 4,
  'cultural-brand-innovation': 5,
  'ux-design-innovation': 2,
};

function decode(raw, field) {
  try {
    if (raw.startsWith('base64:')) raw = Buffer.from(raw.slice(7), 'base64').toString('utf8');
    const value = JSON.parse(raw);
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw new Error('Invalid JSON in ' + field);
  }
}

function validate(env) {
  const resources = decode(env.PERMIT_RESOURCES_JSON, 'PERMIT_RESOURCES_JSON');
  if (!resources || typeof resources !== 'object' || Array.isArray(resources)) {
    throw new Error('Invalid course map');
  }
  // Legacy Digital & Experience configuration is still accepted by dm-api.
  if (!Object.hasOwn(resources, 'things') && env.THINGS_PERMIT_CODE?.trim()) {
    resources.things = { code: env.THINGS_PERMIT_CODE,
      items: decode(env.THINGS_CONTENT_JSON, 'THINGS_CONTENT_JSON') };
  }
  const failures = [];
  for (const [name, count] of Object.entries(minimum)) {
    const config = resources[name];
    const code = String(config?.code || config?.permitCode || '').trim();
    const items = config?.items || config?.content;
    if (!code || code.length > 256) failures.push(name + ' missing or invalid code');
    if (!Array.isArray(items) || items.length < count) {
      failures.push(name + ' needs at least ' + count + ' items');
      continue;
    }
    const links = new Set();
    for (const item of items) {
      const url = typeof item?.url === 'string' ? item.url.trim() : '';
      if (typeof item?.name !== 'string' || !item.name.trim() ||
          !/^https:\/\//i.test(url) || !URL.canParse(url) || links.has(url)) {
        failures.push(name + ' invalid or duplicate item');
        break;
      }
      links.add(url);
    }
  }
  if (failures.length) throw new Error(failures.join(', '));
}

async function cloud(args) {
  // npm scripts prepend the repository's older CLI. Use the global CloudBase CLI 3.x.
  const PATH = process.env.PATH.split(path.delimiter)
    .filter(dir => !dir.endsWith('/node_modules/.bin')).join(path.delimiter);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { stdout } = await execFile('tcb', [...args, '-e', envId, '--json'], {
        env: { ...process.env, PATH, CI: '1' }, timeout: 25000, killSignal: 'SIGKILL',
      });
      return JSON.parse(stdout.slice(stdout.indexOf('{'))).data;
    } catch (error) {
      if (attempt === 1 && (error.killed || /ECONNRESET|ETIMEDOUT/.test(error.stdout))) continue;
      throw new Error('CloudBase ' + args[0] + ' lookup failed. Check login, network and permissions.');
    }
  }
}

async function verify(run = cloud) {
  const target = functions.find(f => f.dir === 'cloudfunctions/dm-api');
  const routes = await run(['service', 'list', '-p', '/dm-api']);
  if (!target || !Array.isArray(routes) ||
      !routes.some(r => r.path === '/dm-api' && r.name === target.name)) {
    throw new Error('Unexpected /dm-api route');
  }
  const fn = await run(['fn', 'detail', target.name]);
  if (fn?.Status !== 'Active' || fn.FunctionName !== target.name ||
      fn.Namespace !== envId || !Array.isArray(fn.Environment?.Variables)) {
    throw new Error('Unexpected or unavailable function');
  }
  validate(Object.fromEntries(fn.Environment.Variables.map(v => [v.Key, v.Value])));
}

module.exports = { minimum, validate, verify };
if (require.main === module) {
  verify().then(() => console.log('Course configuration OK for all six courses.'))
    .catch(error => {
      console.error('Course check failed:', error.message);
      process.exitCode = 1;
    });
}
