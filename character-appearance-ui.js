window.CharacterAppearanceUI = (() => {
  function negativeField(input) {
    let manual = false;
    const suggestion = document.createElement('button');
    suggestion.type = 'button'; suggestion.className = 'btn character-negative-suggestion'; suggestion.hidden = true;
    input.closest('label').after(suggestion);
    const dismiss = () => { suggestion.hidden = true; suggestion.textContent = ''; suggestion.onclick = null; };
    input.addEventListener('input', () => { manual = true; dismiss(); });
    return {
      reset(profile) {
        input.value = profile?.negativePrompt || '';
        manual = profile?.negativePromptManual ?? !!input.value.trim();
        dismiss();
      },
      suggest(value) {
        dismiss();
        const tags = (value || '').trim();
        if (!manual) { input.value = tags; return; }
        if (tags && tags !== input.value.trim()) {
          suggestion.textContent = '采用负面建议：' + tags;
          suggestion.hidden = false;
          suggestion.onclick = () => {
            input.value = tags;
            input.dispatchEvent(new Event('input', {bubbles:true}));
            manual = false;
          };
        }
      },
      dismiss,
      values: () => ({negativePrompt:input.value.trim(), negativePromptManual:manual})
    };
  }
  // Both the preflight editor and the paused character review use the same
  // description, drawing tags and explicitly requested preview.
  function fields({prefix, prompt, run, getState, name, drawing, status, adopt, forgetPreview, previewPrompt = value => value}) {
    const label = prompt.closest('label'), block = document.createElement('div');
    block.innerHTML = `<label class="field-label">中文外貌设定<textarea id="${prefix}CharacterAppearance" class="text-field" rows="2" maxlength="3000" placeholder="例如：黑色齐肩短发、琥珀色眼睛，左侧有一枚银色发夹"></textarea></label>
      <button type="button" id="compile${prefix === 'review' ? 'Review' : 'Setup'}Appearance" class="btn">转为外貌标签</button>`;
    label.before(block);
    const appearance = block.querySelector('textarea'), compile = block.querySelector('button');
    const negativeLabel = document.createElement('label');
    negativeLabel.className = 'field-label';
    negativeLabel.innerHTML = `角色负面提示词（可留空）<textarea id="${prefix}CharacterNegative" class="text-field" rows="2" maxlength="2000" placeholder="希望这个角色避免的特征，例如 glasses, long hair"></textarea>`;
    label.after(negativeLabel);
    const negative = negativeLabel.querySelector('textarea');
    const trial = document.createElement('div');
    trial.className = 'appearance-trial';
    trial.innerHTML = `<label class="check"><input type="checkbox" id="${prefix}TransparentTrial">仅试画用透明背景</label>
      <button type="button" class="btn" id="${prefix}AppearancePreview">试画外貌</button>
      <div hidden data-trial-quote><p class="studio-note" role="status"></p><button type="button" class="btn primary" data-trial-confirm>确认试画</button> <button type="button" class="btn" data-trial-cancel>取消试画</button></div>
      <figure hidden><img id="${prefix}AppearanceImage" alt="本次角色试画"><figcaption><button type="button" class="btn">存为档案参考图</button><p class="studio-note">一键配图使用固定外貌标签。可在单张配图中选择这张参考图。</p></figcaption></figure>`;
    negativeLabel.after(trial);
    const negatives = negativeField(negative);
    const transparentTrial = trial.querySelector('input');
    const figure = trial.querySelector('figure'), img = trial.querySelector('img'), adoptButton = trial.querySelector('figcaption button');
    const preview = trial.querySelector('button'), quoteBox = trial.querySelector('[data-trial-quote]');
    const dialog = label.closest('dialog');
    const keep = document.createElement('label');
    keep.className='check appearance-preserve'; keep.hidden=true;
    const keepBox=document.createElement('input'), keepLabel=document.createElement('span');keepBox.type='checkbox';
    keep.append(keepBox,keepLabel);trial.after(keep);
    let session = 0, synced = '', previewId = '', adoptedTrial = '', book = '', saved, active, translation, answerQuote, parentBusy=false;
    function syncButtons(busy=parentBusy){
      parentBusy=busy;
      if (parentBusy) answerQuote?.(false);
      compile.disabled=preview.disabled=parentBusy||!!active;
    }
    function cancelSession() {
      session++;
      answerQuote?.(false);
      active = null;
      translation = null;
      syncButtons();
    }
    dialog.addEventListener('close', () => { if (!dialog.open) cancelSession(); });
    function syncKeep() {
      const extra=[saved?.backPrompt && '背面设定',saved?.referenceImageId && '档案参考图'].filter(Boolean);
      keep.hidden=!extra.length || (prompt.value.trim()===(saved.prompt||'') && appearance.value.trim()===(saved.appearance||''));
      keepLabel.textContent='沿用原有'+extra.join('和')+'（取消勾选可移除）';
    }
    function reset(c, storyId) {
      cancelSession(); book = storyId; saved = c;
      appearance.value = synced = c?.appearance || ''; prompt.value = c?.prompt || '';
      negatives.reset(c);
      transparentTrial.checked = false;
      transparentTrial.parentElement.hidden = !String(drawing()?.model || getState()?.drawing?.model || '').startsWith('nai-diffusion-5-');
      keepBox.checked=c?.autoCreated!==true;syncKeep();
      previewId = ''; adoptedTrial=''; img.removeAttribute('src'); figure.hidden = true;
    }
    const valid = token => token === session && book === getState()?.story.id && dialog.open;
    function clearPreview() {
      if(adoptedTrial) forgetPreview(adoptedTrial);
      adoptedTrial='';
      previewId=''; figure.hidden=true; img.removeAttribute('src');
    }
    appearance.addEventListener('input',clearPreview);
    prompt.addEventListener('input',clearPreview);
    negative.addEventListener('input',clearPreview);
    transparentTrial.addEventListener('change',clearPreview);
    appearance.addEventListener('input',negatives.dismiss);
    appearance.addEventListener('input',syncKeep);prompt.addEventListener('input',syncKeep);
    dialog.addEventListener('input', () => answerQuote?.(false));
    dialog.addEventListener('change', () => answerQuote?.(false));
    function confirmQuote(message) {
      quoteBox.querySelector('p').textContent = message;
      quoteBox.hidden = false;
      const confirm = quoteBox.querySelector('[data-trial-confirm]'), cancel = quoteBox.querySelector('[data-trial-cancel]');
      cancel.focus();
      return new Promise(resolve => {
        answerQuote = yes => {
          answerQuote = null;
          confirm.onclick = cancel.onclick = null;
          quoteBox.hidden = true;
          resolve(yes);
        };
        confirm.onclick = () => answerQuote(true);
        cancel.onclick = () => answerQuote(false);
      });
    }
    function translate(token) {
      if (translation?.token===token) return translation.promise;
      const description = appearance.value.trim(), previousPrompt = prompt.value;
      if (!description) throw Error('请先填写中文外貌设定。');
      status('正在把外貌设定转为英文标签…');
      const job = {token};
      translation = job;
      job.promise = run('character.compile', {storyId:book, appearance:description}).then(result=>{
        if (!valid(token)) throw Error('已离开当前角色。');
        if (description!==appearance.value.trim() || previousPrompt!==prompt.value) return false;
        negatives.suggest(result.negativePrompt);
        prompt.value = result.prompt;
        prompt.dispatchEvent(new Event('input', {bubbles:true}));
        synced = appearance.value;
        return true;
      }).finally(()=>{if(translation===job)translation=null;});
      return job.promise;
    }
    // A manual change to the English tags is an explicit choice. A later
    // change to the description will recompile before preview or save.
    prompt.addEventListener('input', () => { synced = appearance.value; });
    async function values() {
      const token = session;
      // A save can start while an explicit conversion is still running. Wait
      // for that service to finish before issuing a competing book action.
      if (translation?.token===token) await translation.promise;
      if (!valid(token)) throw Error('已离开当前角色。');
      if (appearance.value.trim() && (!prompt.value.trim() || appearance.value !== synced) && !await translate(token))
        throw Error('外貌设定已修改，请使用当前内容重试。');
      if (!valid(token)) throw Error('已离开当前角色。');
      return {appearance:appearance.value.trim(), prompt:prompt.value.trim(), ...negatives.values()};
    }
    async function action(fn) {
      if(active||parentBusy)return;
      const token = session, request = active = {};
      syncButtons();
      try { await fn(token); }
      catch (e) { if (valid(token)) status(e.message); }
      finally {
        if (active === request) {
          active = null;
          syncButtons();
        }
      }
    }
    compile.onclick = () => action(async token => {
      if(await translate(token))status('标签已填入，可以直接修改或试画。');
      else status('已保留刚刚修改的外貌设定。');
    });
    const previewKey=()=>JSON.stringify([name(),appearance.value,prompt.value,previewPrompt(prompt.value),negative.value,transparentTrial.checked]);
    preview.onclick = () => action(async token => {
      const draft = await values(), portraitPrompt = previewPrompt(draft.prompt);
      if (!portraitPrompt) throw Error('请先填写中文外貌或英文标签。');
      const key = previewKey(), portraitName = name(), transparent = transparentTrial.checked;
      const options = drawing(), params = {seed:-1, characterIds:[], referenceCharacterId:''};
      for (const field of ['model','width','height','steps','scale','style']) if(options[field] !== undefined) params[field] = options[field];
      const quote = await run('drawing.estimate', params);
      if (!valid(token) || parentBusy || key!==previewKey()) return;
      if (!await confirmQuote(`为“${portraitName || '新角色'}”试画 · ${params.width} × ${params.height} · ${params.steps} 步 · 预计 ${quote.estimated} Anlas。试画保存在图库，实际扣费以服务返回为准。`) || !valid(token) || key!==previewKey()) return;
      status('正在试画角色外貌…');
      const result = await run('character.preview', {...params,storyId:book,name:portraitName,prompt:portraitPrompt,negativePrompt:draft.negativePrompt,transparentTrial:transparent});
      if (!valid(token)) return;
      if (key!==previewKey()) { status('上一版外貌的试画已存入图库，当前修改已保留。'); return; }
      const image = result.state.gallery.find(p => p.id === result.result.imageId);
      if (!image?.dataUrl) throw Error('试画已经完成，请到图库查看。');
      previewId = image.id; img.src = image.dataUrl; figure.hidden = false;
      adoptButton.textContent = '存为档案参考图';
      status('试画已存入图库。可以继续改外貌，也可直接保存标签。');
    });
    adoptButton.onclick = () => {
      if (!previewId) return;
      adoptedTrial=previewId;adopt(previewId); adoptButton.textContent = '已选为参考图'; status('将在保存或确认角色时绑定这张参考图。');
    };
    return {reset, values, keepExtras:()=>keepBox.checked, cancelQuote:()=>answerQuote?.(false), syncButtons};
  }

  function setup({button,run,getState,onState,render,drawing,notify}) {
    const dialog = document.createElement('dialog');
    dialog.className = 'large-dialog appearance-dialog'; dialog.id = 'setupCharacterDialog'; dialog.setAttribute('aria-labelledby','setupAppearanceTitle');
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="setupAppearanceTitle">设定角色外貌</h2><button type="button" class="btn" data-close>返回配图</button></div>
      <label class="field-label">本书原创角色<select id="setupCharacterSelect" class="text-field"></select></label>
      <div class="drawing-grid"><label class="field-label">角色名字<input id="setupCharacterName" class="text-field" maxlength="80"></label>
      <label class="field-label">别名 / 称呼<input id="setupCharacterAliases" class="text-field" maxlength="300"></label></div>
      <label class="field-label">角色正面提示词<textarea id="setupCharacterPrompt" class="text-field" maxlength="4000" rows="2" placeholder="可直接输入英文外貌标签，也可填写中文后自动转换"></textarea></label>
      <p class="studio-note">试画或保存时，新的中文设定会由当前文字模型转成绘图标签。正文只在角色出镜时使用这套外貌，服装仍随剧情变化。</p>
      <p role="status" data-status></p>
      <div hidden data-discard-prompt><p class="studio-note">离开将放弃尚未保存的角色设定。</p><button type="button" class="btn" data-discard-cancel>继续编辑</button> <button type="button" class="btn" data-discard-confirm>放弃修改</button></div>
      <div class="dialog-actions"><button class="btn primary" id="saveSetupCharacter">保存并返回配图</button></div>`;
    document.body.append(dialog);
    const $ = id => dialog.querySelector('#'+id), select = $('setupCharacterSelect'), roleName = $('setupCharacterName'), aliases = $('setupCharacterAliases');
    const discard = dialog.querySelector('[data-discard-prompt]');
    let book = '', original = null, referenceId = '', dirty = false, saving = null, leaveAfterDiscard;
    const status = text => { dialog.querySelector('[data-status]').textContent = text; };
    function lockSave(value) {
      for (const el of dialog.querySelectorAll('button,input,select,textarea')) el.disabled = value && !el.hasAttribute('data-close') && !el.closest('[data-discard-prompt]');
      editor.syncButtons(value);
    }
    const editor = fields({prefix:'setup',prompt:$('setupCharacterPrompt'),run,getState,name:()=>roleName.value,drawing,status,
      adopt:id=>{referenceId=id;dirty=true;},forgetPreview:id=>{if(referenceId===id)referenceId='';}});
    function fill() {
      original = (getState().story.characters || []).find(c => c.id === select.value);
      if(original) original = structuredClone(original);
      referenceId = ''; roleName.value = original?.name || ''; aliases.value = original?.aliases || '';
      editor.reset(original,book); dirty = false; saving=null; lockSave(false); cancelLeave(); status('');
    }
    button.onclick = () => {
      if (dialog.open) return;
      book = getState().story.id;
      const originals = (getState().story.characters || []).filter(c => !c.identity?.status || c.identity.status === 'original');
      select.replaceChildren(new Option('＋ 新建原创角色',''), ...originals.map(c => new Option(c.name,c.id)));
      fill(); dialog.showModal(); roleName.focus();
    };
    dialog.addEventListener('input', e => { if(e.target !== select){dirty = true;cancelLeave();} });
    function cancelLeave(){leaveAfterDiscard=null;discard.hidden=true;}
    function requestLeave(fn){
      editor.cancelQuote();
      if(!dirty||saving?.committing){fn();return;}
      leaveAfterDiscard=fn;discard.hidden=false;
      discard.querySelector('[data-discard-cancel]').focus();
    }
    discard.querySelector('[data-discard-confirm]').onclick=()=>{const fn=leaveAfterDiscard;cancelLeave();fn?.();};
    discard.querySelector('[data-discard-cancel]').onclick=()=>{cancelLeave();roleName.focus();};
    select.onchange = () => {
      const next=select.value;select.value=original?.id||'';
      requestLeave(()=>{select.value=next;fill();});
    };
    const leave = () => requestLeave(()=>dialog.close());
    dialog.querySelector('[data-close]').onclick = leave;
    dialog.addEventListener('cancel', e => { e.preventDefault();if(leaveAfterDiscard)cancelLeave();else leave(); });
    let downOnBackdrop=false;
    const onBackdrop=e=>{
      const bounds=dialog.getBoundingClientRect();
      return e.target===dialog&&(e.clientX<bounds.left||e.clientX>bounds.right||e.clientY<bounds.top||e.clientY>bounds.bottom);
    };
    dialog.addEventListener('pointerdown',e=>{downOnBackdrop=onBackdrop(e);});
    dialog.addEventListener('pointerup',e=>{
      if(downOnBackdrop&&onBackdrop(e)){e.stopImmediatePropagation();leave();}
      downOnBackdrop=false;
    });
    $('saveSetupCharacter').onclick = async () => {
      if (saving) return;
      const request=saving={committing:false},current=()=>saving===request&&dialog.open&&getState().story.id===book;
      cancelLeave(); editor.cancelQuote(); lockSave(true);
      try {
        const name = roleName.value.trim(), nicknames = aliases.value.trim();
        if(!name) throw Error('请填写正文中使用的角色名字。');
        const draft = await editor.values();
        if(!current())return;
        if(!draft.prompt) throw Error('请填写角色的外貌设定或具体绘图标签。');
        const keepOriginal=draft.prompt===(original?.prompt||'') || editor.keepExtras();
        const profile = {...original,...draft,name,aliases:nicknames,identity:original?.identity || {status:'original'},
          referenceImageId:referenceId || (keepOriginal && original?.referenceImageId) || '',backPrompt:keepOriginal?original?.backPrompt:'',
          enabled:original?.enabled!==false};
        request.committing=true;
        const result = await run('character.save',{storyId:book,profile,expectedUpdatedAt:original?.updatedAt,originalAppearance:true});
        if(!current()) return;
        onState(result.state); render(); dirty = false; dialog.close(); notify('已保存“'+name+'”的固定外貌。');
      } catch(e) { if(current())status(e.message); } finally { if(saving===request){saving=null;lockSave(false);} }
    };
    return {sync() { if(dialog.open && getState().story.id !== book) dialog.close(); }};
  }
  return {fields,setup,negativeField};
})();
