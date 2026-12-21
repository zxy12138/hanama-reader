// Exercise the real studio, background tasks and IPC with an offline image service.
const { app, net } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(__dirname, '../.reader-test/novelai-uncertain-' + Date.now());
fs.mkdirSync(dir, { recursive: true });
app.setPath('userData', dir);
const storyFile = path.join(dir, 'story.json');
fs.writeFileSync(storyFile, JSON.stringify({
  story: {id: 'book', title: '断线测试', messages: [{id: 'm', text: '第一段。\n第二段。\n第三段。\n第四段。'}], images: []},
  rules: []
}));

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let promptCount = 0;
let posts = 0;
let deliverRetry;
net.fetch = async url => {
  if (url.endsWith('/chat/completions')) {
    promptCount++;
    const prompt = JSON.stringify({prompt: 'garden, no humans', negativePrompt: '', needsCharacters: false, characterIds: []});
    return Response.json({choices: [{message: {content: prompt}, finish_reason: 'stop'}]});
  }
  if (url.endsWith('/user/data')) return Response.json({tier: 2, anlas: 1000});
  if (url.endsWith('/ai/generate-image')) {
    posts++;
    if (posts === 3) await new Promise(resolve => { deliverRetry = resolve; });
    else if (posts !== 1) throw Error('net::ERR_HTTP2_PROTOCOL_ERROR');
    return new Response(png);
  }
  throw Error('Unexpected test request: ' + url);
};

async function check(w) {
  const js = command => w.webContents.executeJavaScript(command);
  const invoke = (action, args = {}) => js(`hanama.invoke(${JSON.stringify(action)},${JSON.stringify(args)})`);
  const state = () => invoke('state');
  const click = (id, twice = false) => js(`{ const button=document.getElementById(${JSON.stringify(id)}); button.click(); ${twice ? 'button.click();' : ''} }`);
  const actionable = id => js(`{ const el=document.getElementById(${JSON.stringify(id)}); Boolean(el && !el.disabled && el.getClientRects().length); }`);
  async function until(label, test) {
    for (let i = 0; i < 160; i++) {
      if (await test()) return;
      await sleep(25);
    }
    throw Error('Timed out: ' + label);
  }
  const ready = () => until('desktop startup', () => js('Boolean(window.appShell && document.getElementById("startupScreen")?.hidden)'));
  const pendingAt = cursor => until('unlocked after drawing group ' + (cursor + 1), async () => {
    const s = await state();
    const job = s.story.bookJobs.draw;
    return !s.busy && !s.activeBookJob && job.cursor === cursor && job.units[cursor]?.phase === 'uncertain';
  });

  await ready();
  await invoke('settings.save', {baseUrl: 'https://test.invalid/v1', apiKey: 'fixture', model: 'fixture', drawing: {apiKey: 'fixture'}});
  await assert.rejects(invoke('bookJob.run', {storyId: 'book', kind: 'draw', autoCharacters: false}), /ERR_HTTP2_PROTOCOL_ERROR/);
  await pendingAt(1);
  const first = await state();
  assert.equal(first.story.images.length, 1);
  assert.equal(first.story.bookJobs.draw.units.length, 4);
  assert.equal(posts, 2);

  // Reopen the renderer against the saved failure, before using any recovery control.
  const loaded = new Promise(resolve => w.webContents.once('did-finish-load', resolve));
  w.webContents.reload();
  await loaded;
  // A hidden reloaded renderer needs a compositor frame to restore the reader.
  w.webContents.setBackgroundThrottling(false);
  await until('desktop startup after reload', async () => {
    if (await js('Boolean(window.appShell && document.getElementById("startupScreen")?.hidden)')) return true;
    try {
      await w.webContents.capturePage({x:0,y:0,width:1,height:1}, {stayHidden:true,stayAwake:true});
    } catch (error) {
      if (error.message !== 'UnknownVizError') throw error;
    }
    return false;
  });
  await click('bookJobsNav');
  await until('studio link to the blocked group', () => actionable('viewCurrentTask'));
  assert.equal(await actionable('runDrawJob'), false);
  assert.match(await js('document.getElementById("workspaceTaskState").textContent'), /结果待核对/);
  await click('viewCurrentTask');
  await until('visible retry and skip controls', async () => await actionable('retryBookImage') && await actionable('skipBookImage'));
  assert.match(await js('document.getElementById("drawJobStatus").textContent'), /结果待核对/);
  assert.equal(posts, 2, 'reopening a failed job must not resubmit it');
  assert.equal(promptCount, 2);

  await js('window.confirmCount=0;window.confirm=()=>{window.confirmCount++; return false;};void 0');
  await click('retryBookImage');
  await until('repeat charge confirmation', () => js('window.confirmCount===1'));
  await pendingAt(1);
  assert.equal(posts, 2, 'canceling must not submit a chargeable request');
  assert.equal(await actionable('skipBookImage'), true);

  await js('window.confirm=()=>{window.confirmCount++; return true;};void 0');
  await click('retryBookImage', true);
  await until('explicit retry', () => Boolean(deliverRetry));
  assert.equal(await js('window.confirmCount'), 2, 'a double click can confirm only once');
  assert.equal(posts, 3);
  assert.equal(promptCount, 2, 'retry should reuse the saved prompt');
  assert.equal(await actionable('retryBookImage'), false, 'held paid request cannot be retried again');
  deliverRetry();
  await pendingAt(2);
  assert.equal(posts, 4, 'one retry of group 2, then first attempt at group 3');

  await until('skip group 3', () => actionable('skipBookImage'));
  await click('skipBookImage', true);
  await pendingAt(3);
  assert.equal(posts, 5, 'skipping group 3 may submit only the next group');
  assert.equal((await state()).story.bookJobs.draw.units[2].phase, 'skipped');
  await until('skip last group', () => actionable('skipBookImage'));
  await click('skipBookImage', true);
  await until('completed after skipping last group', async () => {
    const s = await state();
    return !s.busy && !s.activeBookJob && s.story.bookJobs.draw.status === 'completed';
  });
  await until('final decision saved to disk', () => JSON.parse(fs.readFileSync(storyFile, 'utf8')).story.bookJobs.draw.status === 'completed');
  const saved = JSON.parse(fs.readFileSync(storyFile, 'utf8')).story;
  assert.deepEqual(saved.bookJobs.draw.units.map(unit => unit.phase), ['done', 'done', 'skipped', 'skipped']);
  assert.equal(saved.bookJobs.draw.cursor, 4);
  assert.equal(saved.images.length, 2);
  assert.equal(posts, 5, 'skipping the last group must never restart the job');
  assert.equal(promptCount, 4);
}

app.once('browser-window-created', (_event, w) => {
  w.hide();
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', () => {
    check(w).then(() => {
      console.log('PASS: HTTP/2 disconnect, visible recovery after reload, consent, duplicate clicks, resume and final skip (offline).');
      app.exit(0);
    }).catch(error => {
      console.error(error);
      app.exit(1);
    });
  });
});
setTimeout(() => { console.error('NovelAI recovery test timed out'); app.exit(1); }, 30000).unref();
require('../desktop/main.cjs');
