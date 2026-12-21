const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit, seal, verify, pngMetadata } = require('../scripts/verify-source.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hanama-release-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'));
  for (const file of ['LICENSE', 'README.md', 'docs/USER_GUIDE.zh-CN.md', 'docs/GITHUB_GUIDE.zh-CN.md']) {
    fs.writeFileSync(path.join(root, file), 'example');
  }
  return root;
}

test('release audit blocks secrets, private files and broken documentation without printing values', () => {
  const key = ['s', 'k', '-', 'x'.repeat(40)].join('');
  const entries = new Map([
    ['file.js', Buffer.from(['const token', JSON.stringify(key)].join('='))],
    ['settings.json', Buffer.from('{}')],
    ['docs/a.md', Buffer.from('[missing](missing.md)')]
  ]);
  const findings = audit(entries);
  assert.ok(findings.some(f => f.type === 'possible-credential'));
  assert.ok(findings.some(f => f.type === 'private-or-unapproved-file'));
  assert.ok(findings.some(f => f.type.startsWith('broken-local-link')));
  assert.ok(!JSON.stringify(findings).includes(key));
});

test('release audit rejects private paths, phone numbers, key formats and credential literals', () => {
  const phone = ['13', '8', '0000', '0000'].join('');
  const key = 'x'.repeat(24);
  const samples = [
    ['personal-path-or-account', ['C:', 'Users', 'fixture', 'notes'].join('\\')],
    ['personal-path-or-account', ['C:', 'Users', '示例', 'file'].join('\\\\')],
    ['personal-path-or-account', ['D:', 'test_work', 'file.js'].join('\\\\')],
    ['phone-review', phone],
    ['phone-review', ['+86', phone.slice(0, 3), phone.slice(3, 7), phone.slice(7)].join(' ')],
    ['possible-credential', ['token', JSON.stringify('unmarked-value')].join(' = ')],
    ['possible-credential', JSON.stringify({ api_key: key })],
    ['possible-credential', ['Bearer', key].join(' ')],
    ...['ghp_', 'github_pat_', 'sk-proj-', 'AIza', 'pst-'].map(prefix => ['possible-credential', prefix + key])
  ];
  for (const [type, sample] of samples) {
    const findings = audit(new Map([['sample.js', Buffer.from('start\n' + sample)]]));
    assert.ok(findings.some(item => item.type === type && item.line === 2), type);
    assert.ok(!JSON.stringify(findings).includes(sample));
  }
  const fake = Buffer.from(['apiKey', JSON.stringify('fixture')].join(':'));
  assert.deepEqual(audit(new Map([['test/sample.test.cjs', fake]])), []);
  assert.ok(audit(new Map([['desktop/example.cjs', fake]])).length);
});

test('release audit rejects unsupported files, invalid images and textual PNG metadata', () => {
  const header = Buffer.from('89504e470d0a1a0a', 'hex'), chunk = Buffer.alloc(12);
  chunk.write('tEXt', 4);
  assert.deepEqual(pngMetadata(Buffer.concat([header, chunk])), ['tEXt']);
  const image = fs.readFileSync(path.join(__dirname, '../docs/images/document-editor.png'));
  assert.deepEqual(pngMetadata(image), []);
  const corrupt = Buffer.from(image);
  corrupt[32] ^= 1;
  for (const [file, bytes] of [
    ['file.zip', Buffer.from('archive')], ['file.md', Buffer.of(0xff)], ['file.js', Buffer.of(0)],
    ['invalid.ico', Buffer.alloc(6)], ['invalid.png', header], ['wrong.png', Buffer.from('image')],
    ['corrupt.png', corrupt], ['truncated.png', image.subarray(0, -1)],
    ['appended.png', Buffer.concat([image, Buffer.of(1)])]
  ]) assert.ok(audit(new Map([[file, bytes]])).length, file);
  for (const file of ['.gitattributes', 'scripts/release-files.json', 'scripts/release-github.cjs', 'CHANGELOG.md', '.github/workflows/check.yml']) {
    assert.deepEqual(audit(new Map([[file, Buffer.from('{}')]])), []);
  }
});

test('release audit excludes local assistant transcripts', () => {
  const file = 'profile/assistant-history/example.json';
  assert.ok(audit(new Map([[file, Buffer.from('{}')]])).some(f => f.file === file && f.type === 'private-or-unapproved-file'));
});

test('release manifest includes documentation and rejects modified or extra files', t => {
  const root = fixture(t);
  seal(root);
  assert.equal(verify(root).ok, true);
  fs.appendFileSync(path.join(root, 'README.md'), 'changed');
  assert.ok(verify(root).findings.some(f => f.type === 'hash-mismatch'));
  fs.writeFileSync(path.join(root, 'unexpected.txt'), 'extra');
  assert.ok(verify(root).findings.some(f => f.type === 'unmanifested-file'));
});

test('manifest is reproducible in byte order and rejects malformed and duplicate entries', t => {
  const root = fixture(t);
  const manifest = path.join(root, 'SOURCE_MANIFEST.json');
  fs.writeFileSync(path.join(root, 'a.md'), 'text');
  fs.writeFileSync(path.join(root, 'Z.md'), 'text');
  seal(root);
  const initial = fs.readFileSync(manifest, 'utf8');
  const items = JSON.parse(initial);
  assert.deepEqual(items.map(item => item.file), items.map(item => item.file).sort());
  assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(path.join(root, 'SOURCE_AUDIT.json'))), 'published'));
  seal(root);
  assert.equal(fs.readFileSync(manifest, 'utf8'), initial);
  const first = items[0];
  for (const invalid of [
    null, {}, [], [null], [...items, first], [...items, { ...first, file: first.file.toLowerCase() }],
    [...items, { ...first, file: '../escape.txt' }], [...items, { ...first, file: 'SOURCE_MANIFEST.json' }],
    [{ ...first, sha256: '' }, ...items.slice(1)], [{ ...first, surprise: true }, ...items.slice(1)]
  ]) {
    fs.writeFileSync(manifest, JSON.stringify(invalid));
    assert.equal(verify(root).ok, false);
  }
  fs.writeFileSync(manifest, '{');
  assert.equal(verify(root).ok, false);
});
