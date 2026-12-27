'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const { minify } = require('terser');

async function main(target) {
  if (!['dist', '.cloudbase-deploy'].includes(target)) throw Error('Expected a build directory');
  const folder = path.resolve(target, 'Assets/js');
  if (fs.realpathSync(folder) !== folder) throw Error('Unexpected link in build directory');
  const entries = fs.readdirSync(folder, { withFileTypes: true });
  const scripts = entries.filter(entry => entry.name.endsWith('.js'));
  if (!scripts.length) throw Error('Missing site scripts');
  let input = 0, output = 0;
  for (const script of scripts) {
    if (!script.isFile()) throw Error('Unexpected script link: ' + script.name);
    const file = path.join(folder, script.name);
    const source = fs.readFileSync(file, 'utf8');
    // Rename local bindings only. Other classic scripts call the public globals.
    const { code } = await minify(source, {
      compress: { passes: 2 }, mangle: true, toplevel: false, sourceMap: false,
      format: { comments: /^!|@license|@preserve|copyright/i },
    });
    if (!code || code.includes('sourceMappingURL')) throw Error('Invalid output: ' + script.name);
    new Script(code, { filename: script.name });
    fs.writeFileSync(file, code);
    input += Buffer.byteLength(source);
    output += Buffer.byteLength(code);
  }
  for (const entry of entries) {
    if (entry.name.endsWith('.js.map')) fs.unlinkSync(path.join(folder, entry.name));
  }
  console.log('Site scripts:', scripts.length, 'files,', input, '→', output, 'bytes.');
}

main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
