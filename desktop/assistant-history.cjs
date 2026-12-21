const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const interrupted = '该轮对话中断，未收到完整回复。';

function create(directory, notify) {
  let activeTurn = null;
  const filename = bookId => path.join(directory, createHash('sha256').update(bookId).digest('hex') + '.json');

  async function read(bookId) {
    let raw;
    try { raw = await fs.readFile(filename(bookId), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const file = JSON.parse(raw);
    if (file.version !== 1 || !Array.isArray(file.turns) || file.turns.some(t =>
      !t || typeof t.id !== 'string' || typeof t.user !== 'string' || typeof t.assistant !== 'string' ||
      !Array.isArray(t.trace) || !t.trace.every(item => typeof item?.tool === 'string' && typeof item.success === 'boolean')
    )) throw Error('助手对话存档格式无效，请从备份恢复。');
    return file.turns;
  }

  async function write(bookId, turns, publish = true) {
    await fs.mkdir(directory, {recursive:true});
    const file = filename(bookId), temp = file + '.tmp';
    const handle = await fs.open(temp, 'w', 0o600);
    try {
      try { await handle.writeFile(JSON.stringify({version:1, turns})); await handle.sync(); }
      finally { await handle.close(); }
      // On Windows a history refresh can briefly hold the destination open.
      // Retry only the atomic rename, never the model call or the book operation.
      for(let attempt=0;;attempt++){
        try{await fs.rename(temp,file);break;}
        catch(error){
          if(attempt>=5||!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
          await delay(15*2**attempt);
        }
      }
    } catch (error) {
      await fs.rm(temp, {force:true}).catch(() => {});
      throw error;
    }
    if (publish) notify({storyId:bookId});
  }

  async function history(bookId) {
    const saved = await read(bookId);
    return {storyId:bookId, turns:saved.map(({id,user,assistant,trace,error,chapterPaused,symbolPreview}) => {
      const row = {user,assistant,trace};
      if (chapterPaused === true) row.chapterPaused = true;
      if (symbolPreview && assistant && !error) row.canApplySymbols = true;
      if (error) row.error = error;
      else if (!assistant) {
        if (id === activeTurn) row.pending = true;
        else row.error = interrupted;
      }
      return row;
    })};
  }

  async function begin(bookId, user) {
    const turns = await read(bookId);
    const turn = {id:randomUUID(), user, assistant:'', trace:[]};
    turns.push(turn);
    activeTurn = turn.id;
    try { await write(bookId, turns); }
    catch (error) { activeTurn = null; throw error; }
    return {
      // Keep complete text in the transcript. Only recent, completed turns from the
      // same model and authorization context accompany the next request.
      context(scope) {
        const recent = [];
        let remaining = 32000;
        for (let i = turns.length - 2; i >= 0; --i) {
          const entry = turns[i];
          if (!entry.assistant || entry.error) continue;
          if (entry.scope !== scope) break;
          remaining -= entry.user.length + entry.assistant.length;
          if (remaining < 0) break;
          recent.push(entry);
        }
        return recent.reverse().flatMap(t => [{role:'user',content:t.user},{role:'assistant',content:t.assistant}]);
      },
      chapterPage(scope) {
        const previous = turns.at(-2);
        if (previous?.chapterPaused && previous.scope === scope && previous.chapterResume?.storyId === bookId)
          return previous.chapterResume;
      },
      previousProfileIds(scope) {
        const previous=turns.at(-2);
        if(!previous?.assistant||previous.error||previous.scope!==scope||!Array.isArray(previous.profileIds))return [];
        return previous.profileIds.filter(id=>typeof id==='string').slice(0,200);
      },
      previousSymbolPreview(scope) {
        const previous=turns.at(-2);
        if(previous?.assistant&&!previous.error&&previous.scope===scope&&previous.symbolPreview?.storyId===bookId)
          return previous.symbolPreview;
      },
      rememberSymbolPreview({mode,storyId,revision,preview,removed}) {
        // Never save the text or a list of matching passages with the chat.
        if(preview&&removed>0&&storyId===bookId)turn.symbolPreview={mode,storyId,revision};
      },
      rememberProfiles(ids) {
        // Internal conversation context stays with this book and authorization scope.
        turn.profileIds=[...new Set(ids)].filter(id=>typeof id==='string'&&id.length<=100).slice(0,200);
      },
      async tool(tool, success) {
        turn.trace.push({tool,success});
        await write(bookId, turns);
      },
      async finish(assistant, scope, error, {chapterPaused = false, chapterResume} = {}) {
        turn.assistant = assistant;
        if (chapterPaused) turn.chapterPaused = true;
        if (chapterPaused && chapterResume?.storyId === bookId && typeof chapterResume.revision === 'string' &&
            Number.isSafeInteger(chapterResume.nextCursor) && chapterResume.nextCursor > 0) {
          const {revision,nextCursor} = chapterResume;
          turn.chapterResume = {storyId:bookId,revision,nextCursor};
        }
        if (error) turn.error = error;
        if (assistant) turn.scope = scope;
        // A history refresh during the final disk write must still see a pending
        // turn. Wake all views even when saving fails so none stays pending.
        try { await write(bookId, turns, false); }
        finally { activeTurn = null; notify({storyId:bookId}); }
      }
    };
  }

  async function clear(bookId) {
    const file = filename(bookId);
    await fs.rm(file + '.tmp', {force:true});
    await fs.rm(file, {force:true});
    notify({storyId:bookId});
  }
  // Coordinate permanent removal with the separate bookshelf file. A rename is
  // reversible until that book has disappeared from the durable removed list.
  async function forgetWith(bookId, commit) {
    const file = filename(bookId), staged = file + '.deleting';
    await fs.rm(file + '.tmp', {force:true});
    try { await fs.rename(file, staged); }
    catch (e) { if (e.code === 'ENOENT') return commit(); throw e; }
    try { await commit(); }
    catch (error) { await fs.rename(staged, file); throw error; }
    await fs.rm(staged, {force:true});
    notify({storyId:bookId});
  }
  async function recoverDeletes(removedIds) {
    let names;
    try { names = await fs.readdir(directory); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    const retained = new Set(removedIds.map(id=>filename(id)));
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.json\.deleting$/.test(name)) continue;
      const staged = path.join(directory, name), file = staged.slice(0,-'.deleting'.length);
      if (retained.has(file)) await fs.rename(staged, file);
      else await fs.rm(staged, {force:true});
    }
  }
  return {begin, history, clear, forgetWith, recoverDeletes};
}

module.exports = {create};
