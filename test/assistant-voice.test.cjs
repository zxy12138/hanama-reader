const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {start, invokeShortcut} = require('../desktop/assistant-voice.cjs');

test('系统语音键入只在点击时启动，发送前保留选区和草稿', async () => {
  const context = {window:{}, document:{createElement:()=>button}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assistant-voice-ui.js'), 'utf8'), context);
  const button = {addEventListener(type, handler) { this[type] = handler; }};
  const input = {value:'旧稿', selectionStart:1, selectionEnd:2, focus() { this.focused = true; }};
  const send = {before(node) { assert.equal(node, button); }};
  let resolve, actions = [], book = 'one', notices = [];
  const run = (name, args) => {
    actions.push([name, args.storyId]);
    assert.ok(input.focused);
    return new Promise(r => { resolve = r; });
  };
  const voice = context.window.AssistantVoiceUI.attach({input, send, run, notify:m=>notices.push(m), getStoryId:()=>book});
  assert.equal(actions.length, 0);
  const opening = button.click();
  assert.ok(button.disabled);
  await button.click();
  assert.deepEqual(actions, [['chat.voiceTyping', 'one']]);
  resolve(true);
  await opening;
  assert.equal(input.value, '旧稿');
  assert.deepEqual([input.selectionStart, input.selectionEnd], [1,2]);
  assert.match(notices[0], /核对文字/);
  book = undefined;
  voice.sync();
  assert.ok(button.disabled);
});

test('原生听写在准备就绪时二次检查窗口、当前书和输入框，防止跨窗口送键', async () => {
  let focused = true, inBook = true, caret = true, checks = 0;
  const window = {
    isDestroyed:()=>false, isFocused:()=>focused,
    getNativeWindowHandle:()=>Buffer.from([52, 18, 0, 0, 0, 0, 0, 0]),
    webContents:{executeJavaScript:async code=>{ assert.match(code, /chatInput/); checks++; return caret; }}
  };
  await start(window, ()=>inBook, async (handle, allowed) => {
    assert.equal(handle, '4660');
    assert.ok(await allowed());
    await assert.rejects(start(window, ()=>true, ()=>assert.fail(), 'win32'), /请稍候/);
    focused = false; assert.equal(await allowed(), false); focused = true;
    inBook = false; assert.equal(await allowed(), false); inBook = true;
    caret = false; assert.equal(await allowed(), false);
    assert.equal(checks, 2);
  }, 'win32');
  await assert.rejects(start(window, ()=>true, ()=>assert.fail(), 'linux'), /Windows/);
  focused = false;
  await assert.rejects(start(window, ()=>true, ()=>assert.fail(), 'win32'), /输入位置/);
});

test('Windows 原生语音桥正常启动，并能在发出快捷键前取消', {skip:process.platform !== 'win32'}, async () => {
  let ready = false;
  await assert.rejects(invokeShortcut('0', () => {
    ready = true;
    return false;
  }), /输入位置/);
  assert.equal(ready, true);
});
