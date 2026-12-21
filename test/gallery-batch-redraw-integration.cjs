const { app, nativeImage, net } = require('electron');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const scratch = path.resolve(__dirname, '../.reader-test');
fs.mkdirSync(scratch, { recursive: true });
const dir = fs.mkdtempSync(path.join(scratch, 'gallery-batch-redraw-'));
app.setPath('userData', dir);
const captureGuide = process.argv.includes('--capture-guide');
const storyFile = path.join(dir, 'story.json');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const instruction = '把光线改成黄昏的暖色，保留每张图原有的主体与构图。';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64');
let seed = 45000;
const systemRandomInt = crypto.randomInt;
crypto.randomInt = (...args) => args.length === 1 && args[0] === 4294967296 ? ++seed : systemRandomInt(...args);

function thumbnail(index) {
  if (!captureGuide) return 'data:image/png;base64,' + png.toString('base64');
  const asset = index === 1 ? 'hanama-icon.png' : 'startup-reader.png';
  return nativeImage.createFromPath(path.resolve(__dirname, '../assets', asset)).resize({ width: 240 }).toDataURL();
}
const style = { enabled: false, prompt: '', negativePrompt: '' };
function picture(id, caption, prompt, index, storyId) {
  return {
    id, caption, prompt, scenePrompt: prompt, styleSnapshot: style, seed: index + 1,
    negativePrompt: 'fog ' + id, sceneNegativePrompt: 'fog ' + id, model: 'nai-diffusion-5-full',
    width: index === 1 ? 832 : 1216, height: index === 1 ? 1216 : 832, steps: 28, scale: 6,
    sourceStoryId: storyId, dataUrl: thumbnail(index), afterId: 'm', offset: 4, pending: false
  };
}
const a = picture('harbor', '窗边读书 · 人物习作', 'reader, open book, window light', 0, 'book');
const b = picture('bridge', '樱色头像 · 人物习作', 'portrait, pink hair, cherry blossoms', 1, 'other');
const c = { ...picture('forest', '山林晨雾', 'forest path, pine trees', 2, 'book'), pending: true };
function book(id, title, images) {
  return { id, title, images, messages: [{ id: 'm', name: '正文', text: '风吹过码头。她走到桥边，看向海面。' }] };
}
fs.writeFileSync(storyFile, JSON.stringify({
  story: book('book', '港口的四季', [a, c]), gallery: [a, b, c], rules: [], imageDirectory: path.join(dir, 'images'),
  archives: { other: { story: book('other', '桥上来信', [b]), rules: [] } }
}));

const events = [], attempts = [];
let failSecondEdit = true, disconnectNextDraw = false;
let drawGate;
net.fetch = async (url, options) => {
  const route = new URL(url).pathname;
  if (route.endsWith('/user/data')) return Response.json({ tier: 2, anlas: 2000 - 30 * attempts.length });
  const body = JSON.parse(options.body);
  if (route.endsWith('/chat/completions')) {
    const { current, instruction: request } = JSON.parse(body.messages.at(-1).content);
    assert.equal(request, instruction);
    events.push({ type: 'edit', prompt: current.prompt });
    if (failSecondEdit && attempts.length === 1) {
      failSecondEdit = false;
      return Response.json({ error: { message: '测试服务暂时拒绝改词' } }, { status: 401 });
    }
    const edited = { ...current, prompt: current.prompt + ', sunset' };
    return Response.json({ choices: [{ message: { content: JSON.stringify(edited) }, finish_reason: 'stop' }] });
  }
  if (route.endsWith('/ai/generate-image')) {
    events.push({ type: 'draw', prompt: body.input });
    attempts.push(body);
    if (disconnectNextDraw) {
      disconnectNextDraw = false;
      throw Error('net::ERR_CONNECTION_CLOSED');
    }
    if (drawGate) await drawGate;
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  }
  throw Error('未模拟的请求 ' + route);
};

let main, detached;
function execute(win, script) { return win.webContents.executeJavaScript(script); }
function invoke(action, args = {}) {
  return execute(main, 'hanama.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(args) + ')');
}
function click(win, selector) {
  return execute(win, 'document.querySelector(' + JSON.stringify(selector) + ').click()');
}
function input(win, selector, value) {
  return execute(win, '(() => { const el = document.querySelector(' + JSON.stringify(selector)
    + '); el.value = ' + JSON.stringify(value) + '; el.dispatchEvent(new Event("input", {bubbles:true})); })()');
}
async function until(label, predicate) {
  const deadline = Date.now() + 12000;
  do {
    if (await predicate()) return;
    await sleep(40);
  } while (Date.now() < deadline);
  throw Error('等待超时 · ' + label);
}
const state = () => invoke('state');
async function waitStatus(status) {
  await until(status, async () => {
    const current = await state();
    return current.batchRedraw?.status === status && !current.busy;
  });
  return (await state()).batchRedraw;
}
async function capture(win) {
  const web = win.webContents;
  await web.capturePage(undefined, { stayHidden: true, stayAwake: true });
  await sleep(350);
  const rect = await execute(win, '(() => { const r = document.querySelector("#galleryBatchDialog").getBoundingClientRect(); const x = Math.max(0, Math.floor(r.left)-28), y = Math.max(0, Math.floor(r.top)-30); return {x,y,width:Math.ceil(Math.min(innerWidth,r.right+28))-x,height:Math.ceil(Math.min(innerHeight,r.bottom+30))-y}; })()');
  const screenshot = await web.capturePage(rect, { stayHidden: true, stayAwake: true });
  assert.ok(!screenshot.isEmpty());
  fs.writeFileSync(path.resolve(__dirname, '../docs/images/gallery-batch-redraw.png'), screenshot.toPNG());
}

async function run() {
  await until('主窗口图库', () => execute(main, '!!document.querySelector("[data-preview-image=harbor]") && document.getElementById("startupScreen").hidden'));
  await invoke('settings.save', {
    baseUrl: 'https://text.example.invalid/v1', apiKey: 'integration-key', model: 'mock-text',
    drawing: { baseUrl: 'https://drawing.example.invalid', apiKey: 'integration-token' }
  });
  await click(main, '[data-open=gallery]');
  await click(main, '[data-preview-image=harbor]');
  await until('单图编辑', () => execute(main, '!!document.querySelector(".image-editor[open]")'));
  await click(main, '.image-editor [data-close]');
  await click(main, '#galleryBatchSelect');
  await click(main, '[data-preview-image=harbor]');
  assert.equal(await execute(main, 'document.querySelector("[data-batch-image-id=harbor]").checked && !document.querySelector(".image-editor[open]")'), true);
  await click(main, '[data-preview-image=harbor]');
  await input(main, '#gallerySearch', '人物习作');
  await click(main, '#galleryBatchSelectVisible');
  await input(main, '#gallerySearch', '');
  const chosen = await execute(main, 'Array.from(document.querySelectorAll("[data-batch-image-id]:checked"), i => i.dataset.batchImageId)');
  assert.deepEqual(chosen.sort(), ['bridge', 'harbor']);
  await click(main, '#galleryBatchEdit');
  await input(main, '#galleryBatchInstruction', instruction);
  await until('显示估算后可以开始', () => execute(main, 'document.querySelector("#galleryBatchDialog")?.open && !document.querySelector("#galleryBatchStart").disabled'));
  assert.match(await execute(main, 'document.querySelector("#galleryBatchEstimate").textContent'), /Anlas/i);
  assert.equal(await execute(main, 'document.querySelectorAll("#galleryBatchPreview img").length'), 2);
  if (captureGuide) await capture(main);
  await click(main, '#galleryBatchStart');
  await waitStatus('failed');
  assert.deepEqual(events.map(e => e.type), ['edit', 'draw', 'edit']);
  assert.notEqual(events[0].prompt, events[2].prompt);

  await click(main, '#shellTaskStatus');
  await until('后台任务显示待重试图片的批次进度', () => execute(main,
    'document.body.dataset.appView === "tasks" && document.querySelector("#galleryBatchTask").getClientRects().length > 0 && document.querySelector("#galleryBatchTask p").textContent.includes("1 / 2")'));
  await click(main, '#galleryBatchTask button');
  await until('从任务入口返回图库继续处理', () => execute(main,
    'document.body.dataset.appView === "read" && document.querySelector("#galleryBatchResume").getClientRects().length > 0'));

  await invoke('panel.open', { id: 'gallery' });
  await until('独立图库可以续跑', async () => detached && !detached.webContents.isLoading() && await execute(detached, '!!document.querySelector("#galleryBatchResume")?.getClientRects().length'));
  await click(detached, '#galleryBatchResume');
  await waitStatus('completed');
  assert.deepEqual(events.map(e => e.type), ['edit', 'draw', 'edit', 'edit', 'draw']);
  assert.equal(events[2].prompt, events[3].prompt);
  assert.equal(events[1].prompt, events[0].prompt + ', sunset');
  assert.equal(events[4].prompt, events[2].prompt + ', sunset');
  const finish = await state();
  for (const original of [a, b]) {
    const versions = finish.gallery.filter(p => p.redrawOf === original.id);
    assert.equal(versions.length, 1);
    const result = versions[0], expectedPrompt = original.prompt + ', sunset';
    const payload = attempts.find(r => r.input === expectedPrompt);
    assert.ok(payload, '每张沿用自己的提示词');
    assert.deepEqual([payload.parameters.width, payload.parameters.height], [original.width, original.height]);
    assert.equal(payload.parameters.uc, original.negativePrompt);
    assert.ok(payload.parameters.seed > 45000 && result.seed === payload.parameters.seed);
    assert.equal(result.scenePrompt, expectedPrompt);
    assert.equal(result.billing.delta, 30);
    assert.ok(finish.gallery.find(p => p.id === original.id && !p.deletedAt));
  }
  assert.notEqual(attempts[0].parameters.seed, attempts[1].parameters.seed);
  const placed = finish.story.images.filter(p => !p.pending);
  assert.deepEqual(placed.map(p => [p.redrawOf, p.afterId, p.offset]), [[a.id, a.afterId, a.offset]]);
  assert.ok(!finish.gallery.some(p => p.redrawOf === c.id));
  const saved = JSON.parse(fs.readFileSync(storyFile, 'utf8'));
  assert.deepEqual(saved.archives.other.story.images.filter(p => !p.pending).map(p => p.id), [b.id]);
  await invoke('image.batchDismiss', { jobId: finish.batchRedraw.id, cursor: finish.batchRedraw.cursor });

  // A disconnected paid draw needs an explicit decision; skipping must not submit it again.
  disconnectNextDraw = true;
  const args = { storyId: 'book', imageIds: [c.id] };
  const quote = await invoke('image.batchEstimate', args);
  assert.equal(quote.count, 1);
  const started = invoke('image.batchRun', { ...args, instruction, token: quote.token }).catch(() => {});
  const uncertain = await waitStatus('uncertain');
  await started;
  assert.deepEqual(events.slice(5).map(e => e.type), ['edit', 'draw']);
  await assert.rejects(invoke('image.batchRun', { jobId: uncertain.id, cursor: uncertain.cursor }));
  await invoke('image.batchRun', { jobId: uncertain.id, cursor: uncertain.cursor, decision: 'skip' });
  await waitStatus('completed');
  assert.equal(attempts.length, 3);
  assert.ok(!(await state()).gallery.some(p => p.redrawOf === c.id));

  // When a user pauses an in-flight paid request, finish this image and stop before the next one.
  let release;
  drawGate = new Promise(resolve => { release = resolve; });
  const pair = { storyId: 'book', imageIds: [c.id, b.id] };
  const pairQuote = await invoke('image.batchEstimate', pair);
  const running = invoke('image.batchRun', { ...pair, instruction, token: pairQuote.token });
  await until('第一张已经提交', () => attempts.length === 4);
  await until('独立窗显示暂停', () => execute(detached, '!!document.querySelector("#galleryBatchPause")?.getClientRects().length'));
  await click(detached, '#galleryBatchPause');
  await until('主窗收到暂停请求', async () => (await state()).batchRedraw?.pauseRequested);
  release();
  drawGate = null;
  await running;
  const paused = await waitStatus('paused');
  assert.equal(paused.done, 1);
  assert.equal(attempts.length, 4);
  await click(detached, '#galleryBatchResume');
  await waitStatus('completed');
  assert.equal(attempts.length, 5);
  assert.deepEqual(events.slice(7).map(event => event.type), ['edit', 'draw', 'edit', 'draw']);
  console.log('PASS: gallery selection, sequential per-image edits and redraws, random seeds, placements and billing, detached resume, uncertain charge skip, safe pause in flight.');
}

app.on('browser-window-created', (_event, win) => {
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  if (main) { detached = win; return; }
  main = win;
  main.webContents.once('did-finish-load', () => {
    run().then(() => app.exit(0), async error => {
      console.error(error);
      try { console.error('队列', (await state()).batchRedraw, '调用', events); } catch {}
      app.exit(1);
    });
  });
});
setTimeout(() => { console.error('Electron 集成回归超时'); app.exit(1); }, 85000).unref();
require('../desktop/main.cjs');
