const { app, net } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const parent = path.resolve(__dirname, '../.reader-test');
fs.mkdirSync(parent, { recursive: true });
const dir = fs.mkdtempSync(path.join(parent, 'illustrate-after-last-'));
app.setPath('userData', dir);
const storyFile = path.join(dir, 'story.json');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
const prefix = '海风拂过白色的石阶。', suffix = '潮水涌向石桥。';
const hidden = '隐藏的旧注。';
const picture = (id, afterId, offset, extra = {}) => ({
  id, afterId, offset, dataUrl: 'data:image/png;base64,' + png, ...extra
});
const manual = {
  id: 'shore', title: '潮汐手记',
  messages: [
    { id: 'a', text: '海鸟在岸边休憩。' }, { id: 'b', text: prefix + suffix },
    { id: 'c', text: hidden, manualExcluded: [{ from: 0, to: hidden.length }] },
    { id: 'd', text: '灯塔亮起了。' }
  ],
  // Text order, insertion order, and the final gallery item intentionally differ.
  images: [picture('bridge', 'b', prefix.length), picture('bird', 'a', 1), picture('unused', 'd', 6, { pending: true })]
};
const partial = {
  id: 'trail', title: '山路札记',
  messages: ['松林起雾。', '远处群山环绕。', '石壁上积着雪。'].map((text, i) => ({ id: String(i), text })), images: []
};
fs.writeFileSync(storyFile, JSON.stringify({
  imageDirectory: path.join(dir, 'images'), story: manual, rules: [], archives: { trail: { story: partial, rules: [] } }
}));
const sceneTargets = [];
let imageCalls = 0;
net.fetch = async (url, options) => {
  if (url.endsWith('/chat/completions')) {
    const { messages } = JSON.parse(options.body);
    const scan = messages[0].content.includes('小说角色档案整理员');
    if (!scan) sceneTargets.push(messages.at(-1).content);
    const reply = scan ? { characters: [] } : { prompt: 'landscape, watercolor', needsCharacters: false, characterIds: [] };
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }] });
  }
  if (url.endsWith('/user/data')) return Response.json({ tier: 2, anlas: 1000 });
  if (url.endsWith('/ai/generate-image')) {
    imageCalls++;
    return new Response(Buffer.from(png, 'base64'));
  }
  throw Error('Unexpected network request');
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) {
  for (let i = 0; i < 180; i++) {
    if (await check()) return;
    await delay(40);
  }
  throw Error('Timed out: ' + label);
}
const anchors = story => story.images.map(({ id, afterId, offset, pending }) => [id, afterId, offset, !!pending]);

app.once('browser-window-created', (_, window) => {
  window.hide();
  const web = window.webContents;
  web.setBackgroundThrottling(false);
  const js = code => web.executeJavaScript(code);
  const invoke = (action, args = {}) => js('hanama.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(args) + ')');
  const button = 'document.getElementById("continueAfterImage")';
  const openStudio = () => js('document.getElementById("bookJobsNav").click()');
  const ready = () => until(() => js('!!' + button + '?.getClientRects().length && !' + button + '.disabled'), 'continuation button');
  const done = (book, count) => until(async () => {
    const state = await invoke('state');
    return imageCalls === count && !state.busy && state.story.id === book && state.story.bookJobs?.draw?.status === 'completed';
  }, 'saved results for ' + book);
  async function captureGuide() {
    await js('document.getElementById("afterImagePanel").scrollIntoView({block:"center",behavior:"instant"})');
    const rect = await js(`(()=>{
      const panel=document.getElementById('afterImagePanel').getBoundingClientRect();
      const x=Math.max(0,Math.floor(panel.left)-12), y=Math.max(0,Math.floor(panel.top)-12);
      return {x,y,width:Math.min(innerWidth,Math.ceil(panel.right)+12)-x,height:Math.min(innerHeight,Math.ceil(panel.bottom)+12)-y};
    })()`);
    assert.ok(rect.width > 250 && rect.height > 65);
    await web.capturePage(rect, { stayHidden: true, stayAwake: true });
    await delay(300);
    const screenshot = await web.capturePage(rect, { stayHidden: true, stayAwake: true });
    fs.writeFileSync(path.resolve(__dirname, '../docs/images/illustrate-after-last.png'), screenshot.toPNG());

    // Show where to find the action as well as what the action looks like.
    await js(`(() => {
      const overlay = document.createElement('div');
      overlay.id = 'guideMarkers';
      overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      for (const [index, id] of ['bookJobsNav', 'continueAfterImage'].entries()) {
        const r = document.getElementById(id).getBoundingClientRect();
        const frame = document.createElement('div');
        frame.style.cssText = 'position:absolute;box-sizing:border-box;border:3px solid #ad1655;border-radius:9px;box-shadow:0 0 0 2px white';
        Object.assign(frame.style, {left:(r.left-4)+'px', top:(r.top-4)+'px', width:(r.width+8)+'px', height:(r.height+8)+'px'});
        const label = document.createElement('span');
        label.textContent = String(index+1);
        label.style.cssText = 'position:absolute;right:-13px;top:-14px;border-radius:50%;background:#ad1655;color:white;border:2px solid white;width:24px;height:24px;text-align:center;font:700 15px/24px sans-serif';
        frame.append(label);
        overlay.append(frame);
      }
      document.body.append(overlay);
    })()`);
    try {
      await web.capturePage(undefined, { stayHidden:true, stayAwake:true });
      await delay(200);
      const wholeWindow = await web.capturePage(undefined, { stayHidden:true, stayAwake:true });
      fs.writeFileSync(path.resolve(__dirname,'../docs/images/illustrate-after-last-workspace.png'),wholeWindow.toPNG());
    } finally {
      await js('document.getElementById("guideMarkers")?.remove()');
    }
  }
  web.once('did-finish-load', async () => {
    try {
      await until(() => js('document.getElementById("startupScreen").hidden && !!window.appShell'), 'startup');
      await invoke('settings.save', { baseUrl: 'https://mock.invalid/v1', apiKey: 'fake', model: 'fake', drawing: { apiKey: 'fake' } });
      await openStudio();
      await ready();
      const options = { storyId: manual.id, kind: 'draw', afterLastImage: true, expectedJobId: null };
      const preview = await invoke('bookJob.preview', options);
      assert.equal(preview.afterLastImage.count, 2);
      assert.equal(preview.afterLastImage.anchor.imageId, 'bridge');
      assert.equal(preview.estimate.remaining, 2);
      // A drag in a second panel must invalidate the old quote before any paid call.
      const move = offset => invoke('image.move', { storyId: manual.id, imageId: 'bridge', position: { messageId: 'b', offset } });
      await move(prefix.length - 1);
      await assert.rejects(invoke('bookJob.run', { ...options, afterLastImageToken: preview.afterLastImage.token }), /刷新续配预览/);
      assert.equal(imageCalls, 0);
      assert.equal(sceneTargets.length, 0);
      await move(prefix.length);
      await ready();
      assert.match(await js('document.getElementById("afterImageEstimate").textContent'), /2\s*张[\s\S]*Anlas/);
      if (process.argv.includes('--capture-guide')) await captureGuide();
      await js(button + '.click();' + button + '.click()');
      await done(manual.id, 2);
      let state = await invoke('state');
      assert.deepEqual(anchors(state.story).slice(0, manual.images.length), anchors(manual));
      assert.deepEqual(anchors(state.story).slice(manual.images.length).map(a => a.slice(1)), [
        ['b', prefix.length + suffix.length, false], ['d', manual.messages.at(-1).text.length, false]
      ]);
      assert.deepEqual(sceneTargets, [suffix, manual.messages.at(-1).text]);
      const end = await invoke('bookJob.preview', { ...options, expectedJobId: state.story.bookJobs.draw.id });
      assert.equal(end.afterLastImage.count, 0);
      assert.equal(end.estimate.remaining, 0);
      await until(() => js('!' + button + '.getClientRects().length || ' + button + '.disabled'), 'no remaining text');
      await js(button + '.click()');
      assert.equal(imageCalls, 2);

      await invoke('story.switch', { id: partial.id });
      await invoke('bookJob.run', { kind: 'draw', storyId: partial.id, from: 1, to: 1, autoCharacters: false });
      const original = (await invoke('state')).story;
      assert.equal(imageCalls, 3);
      assert.equal(original.bookJobs.draw.status, 'completed');
      assert.equal(original.bookJobs.draw.units.length, 1);
      await openStudio();
      await until(() => js(`(()=>{
        const control=${button};
        if(!document.getElementById('bookJobsTitle').textContent.includes('山路札记')||
           !control.getClientRects().length||control.disabled)return false;
        control.click();return true;
      })()`), 'partial-book continuation button');
      await done(partial.id, 5);
      state = await invoke('state');
      assert.equal(state.story.images[0].id, original.images[0].id);
      assert.deepEqual(anchors(state.story).map(a => a.slice(1)), partial.messages.map(m => [m.id, m.text.length, false]));
      assert.deepEqual(sceneTargets.slice(-3), partial.messages.map(m => m.text));
      const disk = JSON.parse(fs.readFileSync(storyFile, 'utf8'));
      assert.deepEqual(anchors(disk.story), anchors(state.story));
      assert.deepEqual(anchors(disk.archives.shore.story).slice(0, 3), anchors(manual));
      console.log('PASS: tail from a manual in-paragraph image and a completed partial task, only visible tail sent, stale preview and double-click guarded, old anchors persisted. Five simulated draws.');
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
setTimeout(() => { console.error('Illustrate after last image test timed out'); app.exit(1); }, 60000).unref();
require('../desktop/main.cjs');
