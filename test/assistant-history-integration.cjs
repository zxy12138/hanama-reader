const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Every launch uses the same synthetic profile, but has a fresh main and renderer process.
if (!process.versions.electron) {
  const scratch = path.resolve(__dirname, '../.reader-test');
  fs.mkdirSync(scratch, { recursive: true });
  const profile = fs.mkdtempSync(path.join(scratch, 'assistant-history-'));
  const runtime = require('../scripts/shared-electron.cjs').resolveRuntime();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  for (const phase of ['create', 'resume', 'verify-clear']) {
    const child = spawnSync(runtime, [__filename, '--phase', phase, '--profile', profile,
      '--disable-gpu', '--disable-renderer-accessibility'], { env, stdio: 'inherit', timeout: 45000, windowsHide: true });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'assistant history phase ' + phase);
  }
  return;
}

const { app, net, BrowserWindow } = require('electron');
const phase = process.argv[process.argv.indexOf('--phase') + 1];
const profile = process.argv[process.argv.indexOf('--profile') + 1];
app.setPath('userData', profile);
const firstQuestion = '帮我查一下这本测试书。', firstAnswer = '码头边有一座红色灯塔。';
const followup = '上一次提到了什么？', secondQuestion = '你觉得小说里写雪山有什么寓意？';
const secondAnswer = '雪山可以象征距离感。', followupAnswer = '我们刚才提到了灯塔。';
const planQuestion = '读一下这一段，帮我规划一张海港配图，先不用生成图片。';
const planAnswer = '已经规划好一张海港配图。';
const writingQuestion = '回到文字，怎样用第一人称写告别？', writingAnswer = '可以从未说完的那句话写起。';
const legacyChapterQuestion = '把上一轮确定的章名写进正文。', legacyRetryAnswer = '请确认第一章的开头。';
const originalDrawingPrompt = '插画规则甲：只输出英文 NovelAI 标签 JSON。';
const revisedDrawingPrompt = '插画规则乙：只输出含 prompt 的 JSON。';
const customAssistantPrompt = '文学讨论偏好：先谈人物动机，再给建议。';
const draftOnly = 'old-portrait-draft-tags-reserved-for-illustration';
const toolOnly = '测试工具回包独有的占位内容', reasoningOnly = '测试推理字段独有的占位内容';
if (phase === 'create') {
  const book = (id, title) => ({ id, title, messages: [{ id: 'm', name: '正文', text: toolOnly }], images: [] });
  fs.writeFileSync(path.join(profile, 'story.json'), JSON.stringify({
    story: {...book('harbor', '海港'), drawingDraft:{prompt:draftOnly}}, rules: [], gallery: [], imageDirectory: path.join(profile, 'images'),
    archives: { snow: { story: book('snow', '雪山'), rules: [] } }
  }));
}

const requests = [];
const voiceWindows = [];
require('../desktop/assistant-voice.cjs').start = async (window, isCurrentStory) => {
  assert.ok(isCurrentStory());
  assert.equal(await window.webContents.executeJavaScript('document.activeElement?.id'), 'chatInput');
  voiceWindows.push(window.id);
  return true;
};
net.fetch = async (url, options) => {
  assert.equal(String(url), 'https://chat.example.invalid/v1/chat/completions');
  const body = JSON.parse(options.body), {messages} = body;
  requests.push(messages);
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  // The same provider is called from two different entry points, the chat loop
  // and its explicitly requested illustration-planning tool.
  if (!body.tools) {
    assert.ok(system.includes(revisedDrawingPrompt), '配图规划仍应使用原有配图设置');
    assert.ok(!system.includes(customAssistantPrompt), '助手偏好不能覆盖绘图规划器');
    const [{key}] = JSON.parse(messages.at(-1).content);
    const scenes = [{anchorKey:key,needsCharacters:false,characterIds:[],prompt:'empty harbor, lighthouse, no humans',negativePrompt:'',reason:'海港景物'}];
    return Response.json({choices:[{message:{role:'assistant',content:JSON.stringify({scenes})},finish_reason:'stop'}]});
  }
  assert.ok(!system.includes(originalDrawingPrompt) && !system.includes(revisedDrawingPrompt), '聊天不可继承绘图全局提示词');
  assert.doesNotMatch(system, /generate_illustration|NovelAI/, '绘图工具的工作流说明应留在工具定义中');
  assert.equal(body.tool_choice, 'auto');
  assert.ok(!body.response_format || body.response_format.type === 'text', '普通对话应可直接回答自然语言');
  const last = messages.at(-1);
  if (last.content === planQuestion || last.content === writingQuestion || last.content === legacyChapterQuestion || last.tool_call_id === 'plan') {
    assert.ok(system.includes(customAssistantPrompt), '显式设置的助手提示词随该轮请求发送');
  } else {
    assert.ok(!system.includes(customAssistantPrompt));
  }
  let reply;
  if (last.content === firstQuestion) {
    reply = { content: '', tool_calls: [{ id: 'tool-read', type: 'function', function: { name: 'get_story', arguments: '{}' } }] };
  } else if (last.tool_call_id === 'tool-read') {
    assert.ok(last.content.includes(toolOnly));
    assert.ok(!last.content.includes(draftOnly), '普通读书请求不应带出图片草稿');
    reply = { content: firstAnswer, reasoning_content: reasoningOnly };
  } else if (last.content === secondQuestion) {
    assert.ok(!JSON.stringify(messages).includes(firstAnswer), '从第一本书切换后不得带入第一本书对话');
    reply = { content: secondAnswer };
  } else if (last.content === followup) {
    const exchange = messages.filter(m => m.role === 'user' || m.role === 'assistant');
    assert.deepEqual(exchange.map(m => [m.role, m.content]), [
      ['user', firstQuestion], ['assistant', firstAnswer], ['user', followup]
    ], '重启后应能用本书已完成的对话继续聊天');
    for (const privateField of [toolOnly, reasoningOnly, secondAnswer]) assert.ok(!JSON.stringify(messages).includes(privateField));
    assert.ok(messages.every(m => !m.tool_calls && m.role !== 'tool'));
    reply = { content: followupAnswer };
  } else if (last.content === planQuestion) {
    assert.deepEqual(messages.filter(m=>m.role!=='system'), [last], '改了助手偏好后，不再用旧系统指令下的问答作上下文');
    const tools = body.tools.map(t=>t.function.name);
    assert.ok(tools.includes('plan_illustrations') && tools.includes('generate_illustration'));
    reply = {content:'', tool_calls:[{id:'plan',type:'function',function:{name:'plan_illustrations',arguments:'{}'}}]};
  } else if (last.tool_call_id === 'plan') {
    const result = JSON.parse(last.content);
    assert.equal(result.scenes?.length, 1);
    assert.match(result.scenes[0].prompt, /harbor/);
    reply = {content:planAnswer};
  } else if (last.content === writingQuestion) {
    assert.deepEqual(messages.filter(m=>m.role!=='system').map(m=>m.content), [planQuestion,planAnswer,writingQuestion]);
    reply = {content:writingAnswer};
  } else if (last.content === legacyChapterQuestion) {
    reply = {content:legacyRetryAnswer};
  } else throw Error('Unexpected synthetic chat request');
  return Response.json({ choices: [{ message: { role: 'assistant', ...reply }, finish_reason: reply.tool_calls ? 'tool_calls' : 'stop' }] });
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  for (let i = 0; i < 200; i++) {
    if (await predicate()) return;
    await sleep(35);
  }
  throw Error('等待超时 · ' + label);
}

app.once('browser-window-created', (_event, win) => {
  win.hide();
  const web = win.webContents;
  web.setBackgroundThrottling(false);
  const js = value => web.executeJavaScript(value);
  const invoke = (action, args = {}) => js('hanama.invoke(' + JSON.stringify(action) + ',' + JSON.stringify(args) + ')');
  const click = id => js('document.getElementById(' + JSON.stringify(id) + ').click()');
  const chatText = () => js('document.getElementById("chatLog").textContent');
  const users = () => js('Array.from(document.querySelectorAll("#chatLog .chat-bubble.user"), el => el.textContent)');
  const history = storyId => invoke('chat.history', { storyId });
  async function send(question, answer) {
    await js('(() => {const i=document.getElementById("chatInput");i.value=' + JSON.stringify(question)
      + ';i.dispatchEvent(new Event("input", {bubbles:true}));})()');
    await until(() => js('!document.getElementById("sendChat").disabled'), '发送按钮可用');
    await click('sendChat');
    await until(async () => (await chatText()).includes(answer), '助手返回 ' + answer);
    await until(() => js('!document.getElementById("clearChat").disabled'), '回复保存完成');
  }
  async function switchBook(id) {
    await invoke('story.switch', { id });
    await until(async () => (await invoke('state')).story.id === id, '切换书籍 ' + id);
  }
  async function rearrangeAssistant() {
    const draft = '还没发出去的修改意见';
    await js(`(() => {
      const input = document.querySelector('#chatInput');
      input.value = ${JSON.stringify(draft)};
      input.dispatchEvent(new Event('input', {bubbles:true}));
      const tab = document.querySelector('[data-workspace-tab="assistant"]');
      const gallery = document.querySelector('[data-workspace-tab="gallery"]').closest('[data-layout-group]');
      const dataTransfer = new DataTransfer();
      tab.dispatchEvent(new DragEvent('dragstart', {bubbles:true, dataTransfer}));
      gallery.querySelector('[data-workspace-edge="center"]').dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer}));
    })()`);
    assert.equal(await js(`document.querySelector('[data-workspace-tab="gallery"]').closest('[data-layout-group]')
      .contains(document.querySelector('[data-workspace-tab="assistant"]'))`), true);
    async function menuAction(label) {
      await js(`(() => {
        const menu = document.querySelector('[data-workspace-tab="assistant"]').closest('[data-layout-group]').querySelector('.workspace-menu');
        menu.open = true;
        const button = Array.from(menu.querySelectorAll('button')).find(b => b.textContent.includes(${JSON.stringify(label)}));
        if (!button || button.disabled) throw Error('无法使用面板菜单');
        button.click();
      })()`);
    }
    await menuAction('窗口内悬浮');
    assert.equal(await js('!!document.querySelector("#chatInput").closest(".workspace-floating")'), true);
    await click('assistantVoice');
    await until(() => voiceWindows.includes(win.id), '悬浮面板的语音按钮');
    await menuAction('独立窗口');
    const childWindow = () => BrowserWindow.getAllWindows().find(other => other !== win);
    await until(() => !!childWindow(), '助手独立窗口');
    const child = childWindow();
    child.webContents.setBackgroundThrottling(false);
    const childJs = code => child.webContents.executeJavaScript(code);
    await until(() => childJs('document.getElementById("startupScreen").hidden && !!document.querySelector(".native-pane #chatInput") && document.querySelector("#chatLog").textContent.includes('
      + JSON.stringify(firstAnswer) + ')'), '独立窗口载入当前对话');
    assert.equal(await childJs('document.querySelector("#chatInput").value'), draft);
    child.show(); child.focus();
    await childJs('document.querySelector("#assistantVoice").click()');
    await until(() => voiceWindows.includes(child.id), '独立窗口的语音按钮');
    await childJs(`(() => {
      const input = document.querySelector('#chatInput');
      input.value += '（已核对）';
      input.dispatchEvent(new Event('input', {bubbles:true}));
      Array.from(document.querySelectorAll('.native-pane button')).find(b => b.textContent.includes('停靠回主窗口')).click();
    })()`);
    await until(() => !childWindow(), '独立助手停靠回主窗口');
    await until(() => js('!!document.querySelector("[data-workspace-content=assistant]:not([hidden]) #chatInput")'), '回到工作区');
    assert.equal(await js('document.querySelector("#chatInput").value'), draft + '（已核对）');
    assert.deepEqual(await users(), [firstQuestion]);
    assert.equal(requests.length, 2, '移动、弹出和停靠面板不能发送草稿或重放上次请求');
  }
  async function run() {
    await until(() => js('!!window.appShell && document.getElementById("startupScreen").hidden'), '桌面就绪');
    if (phase === 'create') {
      await invoke('settings.save', { baseUrl: 'https://chat.example.invalid/v1', model: 'mock-text', globalPrompt: originalDrawingPrompt });
      await invoke('tags.configure', {enabled:false});
      await click('assistantNav');
      await send(firstQuestion, firstAnswer);
      assert.match(await chatText(), /get_story/);
      await rearrangeAssistant();
      await switchBook('snow');
      await click('assistantNav');
      await send(secondQuestion, secondAnswer);
      await switchBook('harbor');
      await invoke('story.rename', { storyId: 'harbor', title: '雾中的海港' });
      assert.equal(requests.length, 3);
    } else if (phase === 'resume') {
      assert.equal((await invoke('state')).story.title, '雾中的海港');
      await click('assistantNav');
      await until(async () => (await chatText()).includes(firstAnswer), '重启后恢复原书对话');
      assert.match(await chatText(), /get_story/);
      assert.deepEqual(await users(), [firstQuestion]);
      assert.ok(!(await chatText()).includes(secondAnswer));
      const saved = await history('harbor');
      assert.equal(saved.turns.length, 1);
      for (const marker of [toolOnly, reasoningOnly]) assert.ok(!JSON.stringify(saved).includes(marker), '历史不含工具原始返回或模型思考');
      assert.equal(requests.length, 0, '恢复记录时不应请求模型或重放工具');
      const changedDrawingSettings = {baseUrl:'https://chat.example.invalid/v1',model:'mock-text',globalPrompt:revisedDrawingPrompt};
      await invoke('settings.save', changedDrawingSettings);
      await send(followup, followupAnswer);
      assert.equal(requests.length, 1);
      await invoke('settings.save', {...changedDrawingSettings,assistantPrompt:customAssistantPrompt});
      await send(planQuestion, planAnswer);
      assert.equal(requests.length, 4, '仅按要求调用配图规划器，再将规划结果返回助手');
      await send(writingQuestion, writingAnswer);
      assert.equal(requests.length, 5, '转回写作讨论时直接回答，不自动执行绘图工具');
      await js('void (window.confirm = () => false)');
      await click('clearChat');
      assert.equal((await history('harbor')).turns.length, 4);
      await js('void (window.confirm = () => true)');
      await click('clearChat');
      await until(async () => (await history('harbor')).turns.length === 0 && (await users()).length === 0, '清空该书对话');
    } else {
      await click('assistantNav');
      assert.equal((await invoke('state')).config.assistantPrompt, customAssistantPrompt, '独立助手设置重启后仍保留');
      assert.equal((await history('harbor')).turns.length, 0);
      assert.equal((await users()).length, 0);
      await switchBook('snow');
      await until(async () => (await chatText()).includes(secondAnswer), '另一册对话保留');
      assert.deepEqual(await users(), [secondQuestion]);
      assert.equal(requests.length, 0);
      const store = require('../desktop/assistant-history.cjs').create(path.join(profile,'assistant-history'),()=>{});
      const stopped = await store.begin('harbor',legacyChapterQuestion);
      await stopped.tool('read_chapter_anchors',true);
      await stopped.tool('read_chapter_anchors',true);
      await stopped.finish('',undefined,'已达到单轮 8 次模型调用上限，请缩小任务范围');
      await switchBook('harbor');
      await until(()=>js('!!document.querySelector("#chatLog .chapter-resume:not(:disabled)")'),'旧章节记录可重试');
      assert.equal(await js('document.querySelector("#chatLog .trace").textContent'), '✓ 查找章节位置 · 2 次');
      await js(`(() => {
        const input=document.querySelector('#chatInput');
        input.value='需要保留的新草稿';
        input.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelector('#chatLog .chapter-resume').click();
      })()`);
      await until(async ()=>(await chatText()).includes(legacyRetryAnswer),'旧版任务重发原始要求');
      assert.equal(await js('document.querySelector("#chatInput").value'),'需要保留的新草稿');
      assert.equal(requests.length,1);
    }
  }
  web.once('did-finish-load', () => {
    run().then(() => { console.log('PASS assistant history · ' + phase); win.close(); }, error => {
      console.error(error);
      app.exit(1);
    });
  });
});
setTimeout(() => { console.error('assistant history phase timed out: ' + phase); app.exit(1); }, 40000).unref();
require('../desktop/main.cjs');
