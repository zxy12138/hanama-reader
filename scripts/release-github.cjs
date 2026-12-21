// Safe by default: local rehearsal. Publishing requires the reviewed digest and the public parent SHA.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {prepare, readSource, sha256} = require('./prepare-source.cjs');
const {verify} = require('./verify-source.cjs');
const {resolveRuntime} = require('./shared-electron.cjs');
const repository = 'https://github.com/zxy12138/hanama-reader.git';
const root = path.resolve(__dirname, '..');
const required = [...require('./release-files.json'), 'SOURCE_AUDIT.json', 'SOURCE_MANIFEST.json'];

function options(args) {
  if (!args.length) return {};
  const publish = args.find(s => /^--publish=[a-f0-9]{64}$/.test(s));
  const base = args.find(s => /^--base=[a-f0-9]{40}$/.test(s));
  if (args.length !== 2 || !publish || !base)
    throw Error('发布需同时提供 --publish=审核过的清单摘要 和 --base=远端主分支完整提交号');
  return {digest:publish.slice(10), base:base.slice(7)};
}

function releaseInfo(get) {
  const {version} = JSON.parse(get('package.json'));
  const lock = JSON.parse(get('package-lock.json'));
  if (!/^\d+\.\d+\.\d+$/.test(version) || lock.version !== version || lock.packages[''].version !== version)
    throw Error('请同步更新 package.json 和 package-lock.json');
  for (const name of ['README.md','docs/USER_GUIDE.zh-CN.md','docs/GITHUB_GUIDE.zh-CN.md']) {
    if (!get(name).split(/\r?\n/).slice(0, 8).join('\n').includes('v' + version))
      throw Error('请在文档开头标注并核对 v' + version + ' 的教程：' + name);
  }
  const section = get('CHANGELOG.md').split(/^## /m)[1] || '';
  if (!section.startsWith('v' + version + ' ') || !section.includes('### 升级') || !section.includes('### 新功能'))
    throw Error('请更新 CHANGELOG.md 顶部的新功能和升级说明');
  return {version, notes:section.slice(section.indexOf('\n') + 1).trim()};
}

function reviewed(dir, digest) {
  const result = verify(dir);
  if (!result.ok || result.files !== required.length ||
      sha256(readSource(dir, 'SOURCE_MANIFEST.json')) !== digest)
    throw Error('内容或清单改变，请重新检查。');
  const files = new Map(required.map(file => [file, readSource(dir, file)]));
  const manifest = files.get('SOURCE_MANIFEST.json');
  if (sha256(manifest) !== digest) throw Error('清单摘要不一致');
  for (const {file,sha256:hash} of JSON.parse(manifest)) {
    if (!files.has(file) || sha256(files.get(file)) !== hash) throw Error('清单与内容不一致');
  }
  return files;
}

function runTests(dir) {
  // Never allow test profiles, logs or screenshots into the candidate.
  const isolated = fs.mkdtempSync(path.join(path.dirname(dir), 'qa-'));
  fs.cpSync(dir, isolated, {recursive:true});
  const env = {...process.env, HANAMA_ELECTRON_PATH:resolveRuntime(), ELECTRON_SKIP_BINARY_DOWNLOAD:'1'};
  if (!process.env.npm_execpath) throw Error('请用 npm run release:github 启动');
  const test = spawnSync(process.execPath, [process.env.npm_execpath, 'test'],
    {cwd:isolated, env, stdio:'inherit', windowsHide:true});
  if (test.status !== 0) throw Error('测试未完成或失败，停止发布');
}

function gitClient(dir) {
  const user = 'zxy12138', email = '23453125+' + user + '@users.noreply.github.com';
  const env = {...process.env, GIT_AUTHOR_NAME:user, GIT_COMMITTER_NAME:user,
    GIT_AUTHOR_EMAIL:email, GIT_COMMITTER_EMAIL:email};
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_AUTHOR_DATE','GIT_COMMITTER_DATE']) delete env[key];
  return (args, input) => {
    const child = spawnSync('git', ['-c','core.autocrlf=false','-c','core.hooksPath=disabled-hooks',...args],
      {cwd:dir, env, input, encoding:'utf8', windowsHide:true, maxBuffer:8*1024*1024});
    if (child.status !== 0) throw Error('Git ' + args[0] + ' 失败，请检查 Git、网络、凭据及分支状态。');
    return child.stdout.trimEnd();
  };
}

function stage(dir, files, git) {
  // This directory was just created and has an empty index. Verify the actual Git objects too.
  for (const [name, bytes] of files) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    fs.writeFileSync(target, bytes, {flag:'wx'});
  }
  git(['add','--force','--pathspec-from-file=-','--pathspec-file-nul'], [...files.keys()].join('\0') + '\0');
  const rows = git(['ls-files','--stage','-z']).split('\0').filter(Boolean);
  if (rows.length !== files.size) throw Error('Git 暂存文件数不匹配');
  for (const row of rows) {
    const [header, name] = row.split('\t'), bytes = files.get(name);
    if (!bytes) throw Error('暂存区存在额外文件');
    const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    if (header !== '100644 ' + hash + ' 0') throw Error('Git 暂存内容不一致：' + name);
  }
  return git(['write-tree']);
}

function publish(files, version, base) {
  const dir = fs.mkdtempSync(path.join(root, 'dist', 'publish-'));
  const git = gitClient(dir);
  git(['init','--quiet','--initial-branch=main']);
  git(['fetch','--no-tags',repository,'refs/heads/main']);
  if (git(['rev-parse','FETCH_HEAD']) !== base) throw Error('远端已变化，请先比对合并');
  const prev = JSON.parse(git(['show',base + ':package.json'])).version;
  if (version.localeCompare(prev, 'en', {numeric:true}) <= 0) throw Error('新版本必须高于远端版本');
  const previous = git(['ls-tree','-r','--name-only','-z',base]).split('\0').filter(Boolean);
  if (previous.some(f => !files.has(f))) throw Error('有远端文件不在白名单中，请先检查差异');
  const tree = stage(dir, files, git);
  const commit = git(['commit-tree',tree,'-p',base,'-m','Release Hanama Reader v' + version]);
  const tag = 'refs/tags/v' + version;
  git(['push','--atomic',repository,commit + ':refs/heads/main',commit + ':' + tag]);
  const after = git(['ls-remote',repository,'refs/heads/main',tag]);
  for (const ref of ['refs/heads/main',tag]) {
    if (!after.split('\n').includes(commit + '\t' + ref)) throw Error('远端校验失败，请先核对 main 和标签');
  }
  console.log('已核对 main 和 v' + version + '，提交 ' + commit);
}

function main(args) {
  const {digest, base} = options(args);
  const {destination, manifest} = prepare();
  if (digest && digest !== manifest) throw Error('候选内容已改变，请重新审核。');
  const {version} = releaseInfo(name => readSource(destination, name).toString());
  runTests(destination);
  const files = reviewed(destination, manifest);
  console.log(JSON.stringify({version,destination,files:files.size,manifest},null,2));
  if (digest) publish(files,version,base);
  else console.log('仅本地检查完成。请复核候选目录、与 main 的差异和截图。未上传。');
}
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {options, releaseInfo, reviewed, gitClient, stage};
