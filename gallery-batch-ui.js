window.GalleryBatchUI = { create({ root, run, getState, onState, render, notify }) {
  const toolbar = root.querySelector('.gallery-toolbar');
  toolbar.insertAdjacentHTML('beforeend', '<button id="galleryBatchSelect" class="btn" aria-pressed="false">批量重绘</button>');
  root.querySelector('#galleryGrid').insertAdjacentHTML('beforebegin', `
    <section id="galleryBatchSelection" class="gallery-batch-box" hidden aria-label="批量选择图片">
      <div class="gallery-batch-controls">
        <strong id="galleryBatchCount"></strong>
        <button class="btn" id="galleryBatchSelectVisible">全选筛选结果</button>
        <button class="btn" id="galleryBatchClear">清空选择</button>
        <button class="btn primary" id="galleryBatchEdit">填写修改要求</button>
      </div>
      <p class="studio-note" id="galleryBatchSelectionHint"></p>
    </section>
    <section id="galleryBatchProgress" class="gallery-batch-box" aria-label="批量重绘任务" hidden>
      <strong id="galleryBatchHeading"></strong>
      <progress id="galleryBatchBar" aria-label="批量重绘进度"></progress>
      <p id="galleryBatchStatus" role="status"></p>
      <div class="gallery-batch-controls">
        <button id="galleryBatchPause" class="btn" hidden>暂停</button>
        <button id="galleryBatchResume" class="btn primary" hidden>继续</button>
        <button id="galleryBatchSkip" class="btn" hidden>跳过本张</button>
        <button id="galleryBatchDismiss" class="btn" hidden></button>
      </div>
    </section>`);
  const $ = id => root.querySelector('#' + id);
  const openSelect = $('galleryBatchSelect'), grid = $('galleryGrid');
  const composer = document.createElement('dialog');
  composer.id = 'galleryBatchDialog';
  composer.className = 'gallery-batch-dialog';
  composer.setAttribute('aria-labelledby', 'galleryBatchTitle');
  composer.innerHTML = `<h2 id="galleryBatchTitle">批量重绘</h2>
    <ul id="galleryBatchPreview" class="gallery-batch-preview" aria-label="已选图片预览"></ul>
    <label class="field-label" for="galleryBatchInstruction">统一修改要求</label>
    <textarea id="galleryBatchInstruction" class="text-field" rows="4" maxlength="3000" placeholder="例如：把每张图的光照改为黄昏，保留各自的人物、动作和服装。"></textarea>
    <p class="studio-note">每张图分别修改自己的提示词，再用随机种子重绘。原图保留在图库。</p>
    <p id="galleryBatchEstimate" role="status" class="gallery-batch-quote"></p>
    <p id="galleryBatchComposeError" role="alert" hidden></p>
    <div class="dialog-actions">
      <button class="btn" data-back>返回选择</button><button class="btn" data-quote hidden>重新估算</button>
      <button id="galleryBatchStart" class="btn primary">开始逐张重绘</button>
    </div>`;
  document.body.append(composer);
  const instruction = composer.querySelector('textarea'), start = composer.querySelector('#galleryBatchStart');
  const cost = composer.querySelector('#galleryBatchEstimate'), error = composer.querySelector('#galleryBatchComposeError');
  const recheck = composer.querySelector('[data-quote]');
  const decision = document.createElement('dialog');
  decision.id = 'galleryBatchDecision';
  decision.className = 'gallery-batch-dialog';
  decision.setAttribute('aria-labelledby', 'galleryBatchDecisionText');
  decision.innerHTML = '<p id="galleryBatchDecisionText"></p><form method="dialog" class="dialog-actions"><button class="btn" value="cancel" autofocus>取消</button><button class="btn primary" id="galleryBatchConfirmDecision" value="yes">确认</button></form>';
  document.body.append(decision);

  let selecting = false, visibleIds = [], selected = new Set(), bookId, quote, quoteVersion = 0;
  let lastPictures, picturesById = new Map();
  let requestedStart = null, controlling = null;
  const selectable = p => {
    const prompt = p.scenePrompt ?? p.prompt;
    return !p.deletedAt && !p.missing && p.kind !== 'cover' && typeof prompt === 'string' && !!prompt.trim();
  };
  const activeJob = () => getState()?.batchRedraw;
  const unfinished = job => !!job && job.status !== 'completed';
  function setError(text = '') { error.textContent = text; error.hidden = !text; }
  function syncSelection() {
    root.classList.toggle('gallery-selecting', selecting);
    $('galleryBatchSelection').hidden = !selecting;
    openSelect.textContent = selecting ? '退出选择' : '批量重绘';
    openSelect.setAttribute('aria-pressed', String(selecting));
    openSelect.disabled = !selecting && unfinished(activeJob());
    openSelect.title = openSelect.disabled ? '请先处理下方的批量重绘任务' : '为多张图片填写统一修改要求';
    $('galleryBatchCount').textContent = '已选 ' + selected.size + ' 张';
    const all = selecting && visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
    $('galleryBatchSelectVisible').disabled = !visibleIds.length;
    $('galleryBatchSelectVisible').textContent = all ? '取消选择筛选结果' : '全选筛选结果';
    $('galleryBatchClear').disabled = !selected.size;
    $('galleryBatchEdit').disabled = !selected.size || unfinished(activeJob());
    $('galleryBatchSelectionHint').textContent = visibleIds.length ? '勾选要修改的图片，切换筛选会保留已选项。' : '当前结果中没有可重绘的图片。请选择具有原图和提示词的图库图片。';
  }
  function syncChecks() {
    for (const input of grid.querySelectorAll('[data-batch-image-id]')) input.checked = selected.has(input.dataset.batchImageId);
    syncSelection();
  }
  function setSelecting(value) {
    selecting = value;
    if (value) {
      for (const card of grid.querySelectorAll('.gallery-card')) {
        if (!card.querySelector('.gallery-batch-pick')) decorate(card, picturesById.get(card.dataset.galleryId));
      }
    } else selected.clear();
    syncChecks();
  }
  openSelect.onclick = () => setSelecting(!selecting);
  $('galleryBatchClear').onclick = () => { selected.clear(); syncChecks(); };
  $('galleryBatchSelectVisible').onclick = () => {
    const deselect = visibleIds.every(id => selected.has(id));
    for (const id of visibleIds) { if (deselect) selected.delete(id); else selected.add(id); }
    syncChecks();
  };
  function decorate(card, p) {
    if (!selecting || !p) return;
    const enabled = selectable(p);
    const label = document.createElement('label');
    label.className = 'gallery-batch-pick';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.dataset.batchImageId = p.id;
    input.setAttribute('aria-label', '选择 ' + (p.caption || '图片'));
    input.disabled = !enabled; input.checked = selected.has(p.id);
    label.title = enabled ? '选择这张图' : '仅可选择具有原图和提示词的非封面图库图片';
    input.onchange = () => { if (input.checked) selected.add(p.id); else selected.delete(p.id); syncSelection(); };
    label.append(input); card.append(label);
  }
  grid.addEventListener('click', e => {
    if (!selecting || e.target.closest('.gallery-batch-pick')) return;
    const card = e.target.closest('.gallery-card');
    if (!card) return;
    e.stopPropagation(); e.preventDefault(); card.querySelector('[data-batch-image-id]')?.click();
  }, true);
  grid.addEventListener('keydown', e => {
    if (!selecting || e.target.tagName !== 'IMG' || !['Enter',' '].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation(); e.target.closest('.gallery-card')?.querySelector('[data-batch-image-id]')?.click();
  }, true);
  grid.addEventListener('dragstart', e => { if (selecting) e.preventDefault(); }, true);

  function syncStart() {
    start.disabled = !quote || !instruction.value.trim() || !!requestedStart || DrawingWorkflow.blocked(getState(), bookId) || unfinished(activeJob());
  }
  async function estimate() {
    const revision = ++quoteVersion, id = bookId, imageIds = [...selected];
    setError(); quote = null; recheck.hidden = true; syncStart();
    cost.textContent = '正在估算 ' + imageIds.length + ' 张图片的绘图费用…';
    try {
      const q = await run('image.batchEstimate', {storyId:id, imageIds});
      if (revision !== quoteVersion || bookId !== id || !composer.open) return;
      const title = getState().story.title;
      quote = {storyId:id, imageIds, token:q.token};
      cost.textContent = `共 ${q.count} 张 · 预计 ${q.estimatedTotal} Anlas，全部按付费计算为 ${q.paidTotal} Anlas。大模型用量另计。\n其中 ${q.inserted} 张会替换《${title}》里的原图位置。其他书或尚未插入的图片，重绘结果仅存入图库。`;
    } catch (e) {
      if (revision !== quoteVersion || !composer.open) return;
      cost.textContent = '费用估算未完成。'; setError(e.message); recheck.hidden = false;
    }
    syncStart();
  }
  function previewSelection() {
    const preview = composer.querySelector('#galleryBatchPreview');
    preview.replaceChildren();
    const first = [...selected].slice(0,4);
    for (const id of first) {
      const p = picturesById.get(id);
      if (!p) continue;
      const entry = document.createElement('li'), img = document.createElement('img'), caption = document.createElement('span');
      img.src = p.dataUrl || ''; img.alt = '';
      caption.textContent = p.caption || '故事插图'; entry.title = caption.textContent;
      entry.append(img,caption); preview.append(entry);
    }
    if (selected.size > first.length) {
      const more = document.createElement('li');
      more.className = 'gallery-batch-remainder';
      more.textContent = '另 ' + (selected.size-first.length) + ' 张'; preview.append(more);
    }
  }
  $('galleryBatchEdit').onclick = () => {
    if (!selected.size || composer.open || unfinished(activeJob())) return;
    previewSelection(); composer.showModal(); instruction.focus(); estimate();
  };
  composer.querySelector('[data-back]').onclick = () => composer.close();
  composer.onclose = () => { quoteVersion++; quote = null; };
  recheck.onclick = estimate;
  instruction.oninput = syncStart;
  start.onclick = async () => {
    if (start.disabled || !quote) return;
    const pending = {priorId:activeJob()?.id}, payload = {...quote, instruction:instruction.value.trim()};
    requestedStart = pending; syncStart(); setError();
    try {
      const state = await run('image.batchRun', payload);
      onState(state); render();
    } catch (e) {
      if (composer.open && requestedStart === pending) {
        setError(e.message); quote = null; recheck.hidden = false;
      } else notify(e.message);
    } finally {
      if (requestedStart === pending) requestedStart = null;
      syncStart();
    }
  };

  function syncProgress(s) {
    const job = s.batchRedraw, progress = $('galleryBatchProgress');
    progress.hidden = !job;
    if (!job) return;
    const pending = job.status === 'running', completed = job.status === 'completed';
    const phaseLabels = {rewriting:'大模型正在优化提示词', ready:'提示词已就绪', generating:'正在绘图', pending:'等待处理'};
    const source = picturesById.get(job.imageIds?.[job.cursor]);
    $('galleryBatchHeading').textContent = '批量重绘 · ' + job.title;
    const bar = $('galleryBatchBar'); bar.max = job.total || 1; bar.value = job.cursor;
    let stateText = ({running:job.pauseRequested?'正在暂停':'正在处理', paused:'已暂停', failed:'处理失败', uncertain:'绘图结果待核对', completed:'已完成'})[job.status] || '已保存';
    stateText += ' · 已重绘 ' + job.done + ' / ' + job.total + ' 张' + (job.skipped ? ' · 已跳过 ' + job.skipped + ' 张' : '');
    if (!completed && job.cursor < job.total) stateText += '\n第 ' + (job.cursor+1) + ' 张' + (source?.caption?' · '+source.caption:'') + (pending&&phaseLabels[job.phase]?' · '+phaseLabels[job.phase]:'');
    if (job.error) stateText += '\n' + job.error;
    $('galleryBatchStatus').textContent = stateText;
    const pause = $('galleryBatchPause'), resume = $('galleryBatchResume'), skip = $('galleryBatchSkip'), dismiss = $('galleryBatchDismiss');
    pause.hidden = !pending; pause.disabled = controlling || !!job.pauseRequested;
    resume.hidden = pending || completed;
    resume.textContent = job.status === 'uncertain' ? '核对后重试本张' : job.status === 'failed' ? '重试并继续' : '继续重绘';
    skip.hidden = !['failed','uncertain'].includes(job.status);
    dismiss.hidden = pending; dismiss.textContent = completed ? '关闭结果' : '结束这批任务';
    for (const n of [resume, skip, dismiss]) n.disabled = !!controlling || DrawingWorkflow.blocked(s, job.storyId);
  }
  async function confirmAction(message, label) {
    decision.querySelector('p').textContent = message;
    decision.querySelector('#galleryBatchConfirmDecision').textContent = label;
    decision.returnValue = 'cancel'; decision.showModal();
    return await new Promise(resolve=>decision.addEventListener('close',()=>resolve(decision.returnValue==='yes'),{once:true}));
  }
  async function control(action) {
    const job = activeJob();
    if (!job || controlling) return;
    const ticket = {resuming:false};
    controlling = ticket; syncProgress(getState());
    const target = {jobId:job.id, cursor:job.cursor};
    try {
      if (action === 'dismiss' && job.status !== 'completed' && !await confirmAction('结束后将保留已经重绘的图片。确定结束这批任务，放弃剩余图片吗？','结束任务')) return;
      if (action === 'resume' && job.status === 'uncertain' && !await confirmAction('上一张绘图请求可能已扣费。请先核对图库和服务账单，再决定是否重新提交这张图。','重新提交本张')) return;
      if (activeJob()?.id !== job.id || activeJob()?.cursor !== job.cursor || activeJob()?.status !== job.status) { notify('任务进度已变化，请按当前状态操作'); return; }
      if (action === 'pause') { await run('image.batchPause', target); return; }
      ticket.resuming = action === 'skip' || action === 'resume';
      const state = action === 'dismiss'
        ? await run('image.batchDismiss', target)
        : await run('image.batchRun', {...target, decision:action==='skip'?'skip':job.status==='uncertain'?'retry':undefined});
      onState(state); render();
    } catch (e) { notify(e.message); }
    finally { if (controlling === ticket) controlling = null; syncProgress(getState()); }
  }
  $('galleryBatchPause').onclick = () => control('pause');
  $('galleryBatchResume').onclick = () => control('resume');
  $('galleryBatchSkip').onclick = () => control('skip');
  $('galleryBatchDismiss').onclick = () => control('dismiss');

  function syncJob(s) {
    if (controlling?.resuming && s.batchRedraw?.status === 'running') controlling = null;
    if (requestedStart && s.batchRedraw && s.batchRedraw.id !== requestedStart.priorId) {
      requestedStart = null; instruction.value = ''; selected.clear(); selecting = false;
      if (composer.open) composer.close();
    }
    syncSelection(); syncProgress(s);
    if (composer.open) syncStart();
  }
  function update(s, pictures, visible) {
    if (pictures !== lastPictures) {
      lastPictures = pictures; picturesById = new Map(pictures.map(p=>[p.id,p]));
    }
    if (bookId !== undefined && s.story.id !== bookId) {
      selected.clear(); selecting = false; instruction.value = '';
      if (composer.open) composer.close();
    }
    bookId = s.story.id;
    if (selected.size) {
      let removed = false;
      for (const id of selected) {
        const p = picturesById.get(id);
        if (!p || !selectable(p)) { selected.delete(id); removed = true; }
      }
      if (removed && composer.open) composer.close();
    }
    visibleIds = visible.filter(selectable).map(p=>p.id);
    syncJob(s);
  }
  return {decorate, update, selectable, syncJob};
}};
