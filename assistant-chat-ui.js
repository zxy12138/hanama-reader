window.AssistantChatUI = { create({run, api, getState, notify}) {
  const $ = id => document.getElementById(id);
  const panel = $('assistantPanel'), log = $('chatLog'), status = $('assistantStatus');
  const input = $('chatInput'), send = $('sendChat'), clear = $('clearChat');
  const voice = window.AssistantVoiceUI.attach({input, send, run, notify, getStoryId:()=>getState()?.story?.id});
  const retryRead = document.createElement('button');
  retryRead.className = 'btn'; retryRead.textContent = '重新读取对话'; retryRead.hidden = true;
  retryRead.onclick = () => load(true);
  status.after(retryRead);
  const shortcuts = [...panel.querySelectorAll('.quick')];
  const pageSize = 40;
  let storyId, turns = [], loaded = false, readError = '', revision = 0, visibleCount = pageSize;
  const sending = new Set(), clearing = new Set();
  let visible = false, draft;

  function applyDraft(value) {
    if (!draft || value.storyId !== storyId || value.revision < draft.latest.revision) return;
    draft.latest = value;
    if (!draft.pending && input.value !== value.text) input.value = value.text;
  }
  async function writeDraft() {
    if (!storyId) return;
    const current = draft, text = input.value;
    current.pending++;
    try {
      const value = await run('chat.draft', {storyId, text});
      if (draft === current) applyDraft(value);
    } catch (error) {
      if (draft === current) notify(error.message);
      return;
    } finally {
      current.pending--;
    }
    if (draft === current && !current.pending) applyDraft(current.latest);
  }
  input.addEventListener('input', writeDraft);
  api?.onChatDraft?.(applyDraft);

  function bubble(text, type) {
    const node = document.createElement('div');
    node.className = 'chat-bubble ' + type;
    node.textContent = text;
    return node;
  }
  const toolLabels={
    inspect_text_symbols:'检查正文符号',clean_text_symbols:'清理正文符号',run_command:'运行外部命令',
    read_character_profiles:'读取角色档案',update_character_profiles:'保存角色档案',
    list_books:'查看书架',inspect_book:'查看书籍详情',rename_book:'修改书名',
    add_bookmark:'添加书签',remove_bookmark:'移除书签',
    get_drawing_style:'查看本书画风',update_drawing_style:'保存本书画风',
    list_gallery_images:'查找本书图库',insert_gallery_images:'插入已有配图',generate_illustration:'生成并插入配图',
    generate_character_portrait:'绘制角色立绘并存入图库',choose_local_image:'选择本地图片'
  };
  function appendToolHistory(fragment, trace) {
    for (let i = 0; i < trace.length; i++) {
      const entry = trace[i];
      let label = toolLabels[entry.tool] || entry.tool;
      if (entry.tool === 'read_chapter_anchors'||entry.tool==='run_command') {
        let count = 1;
        while (trace[i+1]?.tool === entry.tool && trace[i+1].success === entry.success) {
          count++;
          i++;
        }
        if(entry.tool==='read_chapter_anchors')label='查找章节位置';
        if(count>1)label+=' · '+count+' 次';
      } else if (entry.tool === 'insert_chapter_headings') label = '写入章节标题';
      fragment.append(bubble((entry.success ? '✓ ' : '× ') + label, 'trace'));
    }
  }
  function renderTurns(followLatest) {
    const fragment = document.createDocumentFragment();
    if (turns.length > visibleCount) {
      const earlier = document.createElement('button');
      earlier.className = 'btn'; earlier.textContent = '查看更早的对话';
      earlier.onclick = () => {
        const height = log.scrollHeight, top = log.scrollTop;
        visibleCount += pageSize;
        renderTurns(false);
        log.scrollTop = top + log.scrollHeight - height;
      };
      fragment.append(earlier);
    }
    for (const turn of turns.slice(-visibleCount)) {
      fragment.append(bubble(turn.user, 'user'));
      appendToolHistory(fragment, turn.trace || []);
      if (turn.assistant) fragment.append(bubble(turn.assistant, 'bot'));
      if (turn.error) fragment.append(bubble(turn.error, 'error'));
      // Earlier versions could refuse an explicit write after inspecting the
      // book. Offer a fresh, read-only check first, never replay old tools.
      const blockedSymbols = turn.trace?.some(entry => entry.tool === 'clean_text_symbols' && !entry.success) &&
        turn.assistant?.startsWith('符号清理未写入');
      if (turn === turns.at(-1) && (turn.canApplySymbols || blockedSymbols)) {
        const action = document.createElement('button');
        action.className = 'btn symbol-action';
        action.textContent = turn.canApplySymbols ? '按检查结果写入' : '重新检查全书符号';
        action.onclick = () => {
          if (turn === turns.at(-1)) sendMessage(turn.canApplySymbols ? '按检查结果写入' : '检查全书多余符号', false);
        };
        fragment.append(action);
      }
      const oldChapterLimit = /已达到单轮\s*8\s*次模型调用上限/.test(turn.error || '') &&
        turn.trace?.some(entry => entry.tool === 'read_chapter_anchors');
      if (turn === turns.at(-1) && (turn.chapterPaused || oldChapterLimit)) {
        const resume = document.createElement('button');
        resume.className = 'btn chapter-resume';
        resume.textContent = oldChapterLimit ? '重试章节任务' : '继续章节任务';
        resume.onclick = () => {
          if (turn !== turns.at(-1)) return;
          sendMessage(oldChapterLimit ? turn.user : '继续上一次的章节任务，按已记录的进度往下处理。', false, !oldChapterLimit);
        };
        fragment.append(resume);
      }
    }
    if (!turns.length) fragment.append(bubble('本书还没有助手对话。可以从上方选一个问题，或在下面输入。', 'bot'));
    const top = log.scrollTop;
    log.replaceChildren(fragment);
    log.scrollTop = followLatest ? log.scrollHeight : top;
  }
  function controls() {
    const state = getState(), model = state?.config?.provider === 'local' ? state.config.local?.model : state?.config?.model;
    const pending = sending.has(storyId) || turns.at(-1)?.pending;
    const locked = !loaded || pending || clearing.has(storyId);
    send.disabled = locked; clear.disabled = locked || !turns.length;
    for (const action of log.querySelectorAll('.chapter-resume, .symbol-action')) action.disabled = locked;
    input.readOnly = !storyId;
    voice.sync();
    for (const button of shortcuts) button.disabled = !storyId;
    let label;
    if (readError) label = '读取记录失败：' + readError;
    else if (!loaded) label = '正在读取本书对话…';
    else if (clearing.has(storyId)) label = '正在清空本书对话…';
    else if (pending) label = '正在等待助手回复，可先输入下一条消息';
    else label = model ? model + ' · 对话自动保存到本机' : '常用符号清理可在本机执行，其他对话请先选择模型';
    retryRead.hidden = !readError;
    const description = [state?.story?.title, label].filter(Boolean).join(' · ');
    if (status.textContent !== description) status.textContent = description;
  }
  async function load(followLatest = false) {
    const id = storyId;
    if (!visible || !id) return;
    const current = ++revision;
    try {
      const history = await run('chat.history', {storyId:id});
      if (revision !== current || !visible || history.storyId !== storyId) return;
      const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 18;
      turns = history.turns; loaded = true; readError = '';
      renderTurns(followLatest || atEnd);
    } catch (error) {
      if (revision !== current || !visible) return;
      readError = error.message; loaded = false;
    }
    controls();
  }
  function sync() {
    const id = getState()?.story?.id;
    if (id !== storyId) {
      storyId = id; revision++; turns = []; loaded = false; visibleCount = pageSize; readError = '';
      if (input === document.activeElement) input.blur();
      input.value = ''; log.replaceChildren();
      draft = {pending:0, latest:{storyId:id, revision:-1, text:''}};
      if (visible) showConversation();
    }
    if (visible) controls();
  }
  function showConversation() {
    if (!storyId) return;
    const current = draft;
    run('chat.draft', {storyId}).then(value => {
      if (draft === current) applyDraft(value);
    }).catch(error => { if (draft === current) notify(error.message); });
    controls(); load(true);
  }
  new ResizeObserver(([entry]) => {
    const shown = entry.contentRect.width > 0 && entry.contentRect.height > 0;
    if (shown === visible) return;
    visible = shown;
    if (shown) showConversation();
    else { revision++; loaded = false; }
  }).observe(panel);
  for (const button of shortcuts) button.onclick = () => { input.value = button.textContent; writeDraft(); input.focus(); };
  async function sendMessage(text, fromInput, resumeChapters = false) {
    const id = storyId;
    if (!id || !text || send.disabled) return;
    sending.add(id);
    const consumeInput = fromInput || input.value.trim() === text;
    if (consumeInput) { input.value = ''; writeDraft(); }
    input.focus({preventScroll:true});
    controls();
    try {
      await run('chat', {storyId:id, text, includeState:false, resumeChapters});
    } catch (error) {
      if (consumeInput && storyId === id && !input.value) { input.value = text; writeDraft(); }
      notify(error.message);
    } finally {
      sending.delete(id);
      if (storyId === id) { controls(); await load(true); }
    }
  }
  send.onclick = () => sendMessage(input.value.trim(), true);
  clear.onclick = async () => {
    const id = storyId;
    if (clear.disabled || !window.confirm('清空《' + getState().story.title + '》的全部助手对话？清空后无法从软件恢复。')) return;
    clearing.add(id); controls();
    try {
      await run('chat.clear', {storyId:id});
    } catch (error) { notify(error.message); }
    finally {
      clearing.delete(id);
      if (storyId === id) { controls(); await load(true); }
    }
  };
  api?.onChatChanged?.(event => {
    if (event.storyId === storyId && visible) load();
  });
  return {sync};
}};
