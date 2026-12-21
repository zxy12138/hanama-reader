// Read only reviewed paths. A new file in the development directory never opts itself in.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {audit, seal, verify} = require('./verify-source.cjs');
const allowlist = require('./release-files.json');
const project = path.resolve(__dirname, '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Keep the old public templates compatible without a second editable copy.
const mirrors = new Map([
  ['scripts/public-readme.txt', 'README.md'],
  ['scripts/release-notes.txt', 'RELEASE_CHECKLIST.md']
]);

function readSource(root, name) {
  if (!/^[a-zA-Z0-9._/-]+$/.test(name)) throw Error('Invalid release path');
  let current = root;
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..') throw Error('Invalid release path');
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('Linked source path: ' + name);
  }
  if (!fs.statSync(current).isFile()) throw Error('Not a source file: ' + name);
  return fs.readFileSync(current);
}

function collect(root = project) {
  if (new Set(allowlist.map(f => f.toLowerCase())).size !== allowlist.length)
    throw Error('Duplicate release path');
  const entries = new Map(allowlist.map(file => [file, readSource(root, mirrors.get(file) || file)]));
  const pkg = JSON.parse(entries.get('package.json'));
  for (const script of Object.values(pkg.scripts)) {
    for (const [file] of script.matchAll(/\b(?:scripts|test)\/[\w-]+\.cjs\b/g)) {
      if (!entries.has(file)) throw Error('Missing script or test: ' + file);
    }
  }
  for (const [file, bytes] of entries) {
    if (!file.endsWith('.cjs')) continue;
    for (const [,ref] of bytes.toString().matchAll(/\brequire\(['"](\.{1,2}\/[^'"]+)['"]\)/g)) {
      const target = path.posix.join(path.posix.dirname(file), ref);
      if (!entries.has(target)) throw Error('Missing dependency in ' + file + ': ' + target);
    }
  }
  const findings = audit(entries);
  if (findings.length) throw Error('BLOCKED ' + JSON.stringify(findings));
  return entries;
}

function prepare() {
  const entries = collect();
  const dist = path.join(project, 'dist');
  fs.mkdirSync(dist, {recursive:true});
  if (fs.lstatSync(dist).isSymbolicLink()) throw Error('Linked dist directory');
  const destination = fs.mkdtempSync(path.join(dist, 'source-candidate-'));
  for (const [file, bytes] of entries) {
    const out = path.join(destination, file);
    fs.mkdirSync(path.dirname(out), {recursive:true});
    fs.writeFileSync(out, bytes, {flag:'wx'});
  }
  seal(destination);
  const result = verify(destination);
  if (!result.ok) throw Error('BLOCKED ' + JSON.stringify(result.findings));
  return {destination, ...result, manifest:sha256(readSource(destination, 'SOURCE_MANIFEST.json'))};
}
if (require.main === module) {
  try { console.log(JSON.stringify(prepare(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {prepare, collect, readSource, sha256};
