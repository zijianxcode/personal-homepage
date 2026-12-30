'use strict';

// Local preview only. Allow published assets, never the whole working directory.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const root = path.resolve(__dirname, '..');
const keyFile = path.join(root, '.env.local');
const inheritedKey = process.env.GLM_API_KEY || '';
const folders = new Set(['Assets', 'projects', 'documents', 'academy', 'time-ink',
  'card-freeze', 'vibe-fiber', 'far-from-here', 'grid-poster', 'field-camo', 'typeblast', 'pattern-generator']);
const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript',
  css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  woff2: 'font/woff2', woff: 'font/woff', otf: 'font/otf', ttf: 'font/ttf', wasm: 'application/wasm',
  pdf: 'application/pdf', onnx: 'application/octet-stream', bin: 'application/octet-stream'
};

function refreshKey() {
  let key = '';
  try { key = parseEnv(fs.readFileSync(keyFile, 'utf8')).GLM_API_KEY || ''; }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  process.env.GLM_API_KEY = key.trim() || inheritedKey;
}

function fail(res, code) {
  if (!res.headersSent) res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(http.STATUS_CODES[code]);
}

async function serve(req, res) {
  const port = req.socket.localPort;
  const host = req.headers.host;
  if (![ '127.0.0.1:' + port, 'localhost:' + port ].includes(host)) return fail(res, 403);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://' + host).pathname);
  } catch { return fail(res, 400); }
  if (pathname === '/ai-chat') {
    if ((req.headers.origin && req.headers.origin !== 'http://' + host) ||
        (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) {
      return fail(res, 403);
    }
    refreshKey();
    return require('../cloudfunctions/ai-chat').handleChat(req, res);
  }
  // Preview sessions don't touch the production counter, private inbox or course permissions.
  if (pathname === '/dm-api/analytics/track') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (pathname.startsWith('/dm-api/')) {
    res.writeHead(503, { 'content-type': 'application/json' });
    return res.end('{"error":"Unavailable in local preview"}');
  }
  if (!['GET', 'HEAD'].includes(req.method)) return fail(res, 405);
  const parts = pathname.slice(1).split('/');
  if (parts.some(p => p.startsWith('.') || p.includes('\\') || p.includes('\0')) ||
      !(folders.has(parts[0]) || (parts.length === 1 && (!parts[0] || parts[0].endsWith('.html'))))) {
    return fail(res, 404);
  }
  let file = path.join(root, ...parts);
  try {
    if (fs.statSync(file).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(302, { Location: encodeURI(pathname) + '/' });
        return res.end();
      }
      file = path.join(file, 'index.html');
    }
    const type = mime[path.extname(file).slice(1).toLowerCase()];
    if (typeof type !== 'string' || fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) return fail(res, 404);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(file).size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch { fail(res, 404); }
}

function createPreview() {
  return http.createServer((req, res) => {
    serve(req, res).catch(() => fail(res, 500));
  });
}

if (require.main === module) {
  if (!fs.existsSync(keyFile)) {
    fs.writeFileSync(keyFile, '# 保存后刷新对话页即可。请勿提交或分享这个文件。\nGLM_API_KEY=\n', { mode: 0o600, flag: 'wx' });
  }
  const port = Number(process.env.PREVIEW_PORT || 4178);
  createPreview().listen(port, '127.0.0.1', () => {
    console.log('Chat with Zijian  http://127.0.0.1:' + port + '/?lang=en');
  });
}
module.exports = { createPreview };
