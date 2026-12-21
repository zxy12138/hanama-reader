const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {options,releaseInfo,gitClient,stage} = require('../scripts/release-github.cjs');
const {readSource,collect} = require('../scripts/prepare-source.cjs');

test('release defaults to local verification and requires the exact candidate and parent for publication', () => {
  const digest = 'a'.repeat(64), base = 'b'.repeat(40);
  assert.deepEqual(options([]), {});
  assert.throws(() => options(['--publish']));
  assert.throws(() => options(['--publish=' + digest]));
  assert.throws(() => options(['--publish=' + digest, '--base=main']));
  assert.deepEqual(options(['--base=' + base, '--publish=' + digest]), {base,digest});
});

test('only approved paths enter the source and docs describe the release', () => {
  const root = path.join(__dirname, '..');
  for (const name of ['../outside', '/absolute', 'a/../test', 'a//b']) assert.throws(() => readSource(root,name));
  const files = collect(root);
  assert.ok(files.has('test/hidden-frame.cjs'));
  assert.ok(!files.has('AGENTS.md'));
  assert.ok(![...files.keys()].some(name => /^(?:data|dist|node_modules|assistant-workspace)\//.test(name)));
  const get = name => files.get(name).toString();
  assert.equal(releaseInfo(get).version, require('../package.json').version);
  for (const name of ['README.md','docs/USER_GUIDE.zh-CN.md','docs/GITHUB_GUIDE.zh-CN.md','CHANGELOG.md']) {
    assert.throws(() => releaseInfo(file => name === file ? 'outdated' : get(file)));
  }
});

test('stage verifies the exact Git bytes without staging other local files', t => {
  if (require('node:child_process').spawnSync('git',['--version'],{windowsHide:true}).status !== 0)
    return t.skip('Git not installed');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'hanama-stage-'));
  t.after(() => fs.rmSync(temp,{recursive:true,force:true}));
  const git = gitClient(temp);
  git(['init','--quiet']);
  fs.writeFileSync(path.join(temp,'unrelated.txt'),'private fixture');
  const files = new Map([['guide.md', Buffer.from('花间序\r\n')], ['docs/sample.png',Buffer.from([0,1,2,3])]]);
  assert.match(stage(temp,files,git), /^[a-f0-9]{40}$/);
  assert.equal(git(['ls-files']), 'docs/sample.png\nguide.md');
});
