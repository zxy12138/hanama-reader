// Real reader windows, synthetic book and local PNGs. No provider calls or user files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

if (!process.versions.electron) {
  const scratch = path.resolve(__dirname, '../.reader-test');
  fs.mkdirSync(scratch, {recursive:true});
  const profile = fs.mkdtempSync(path.join(scratch, 'image-versions-'));
  for (const phase of ['create', 'reopen']) {
    const result = spawnSync(process.execPath, [
      require.resolve('../scripts/shared-electron.cjs'), __filename, '--fixture', profile, '--phase', phase,
      '--disable-renderer-accessibility', '--disable-gpu'
    ], {stdio:'inherit', timeout:60000, windowsHide:true});
    if (result.error) throw result.error;
    if (result.status !== 0) { process.exitCode = 1; break; }
  }
  return;
}

const {app,net,nativeImage} = require('electron');
const fixturePath = process.argv[process.argv.indexOf('--fixture') + 1];
const reopened = process.argv.includes('reopen');
const expectedFile = path.join(fixturePath, 'expected-versions.json');
const storyId = 'fixture-book';
app.setPath('userData', fixturePath);
let imagePosts = 0;
function bitmap(color) {
  const pixel = Buffer.from([color, 40, 180, 255]);
  return nativeImage.createFromBitmap(pixel, {width:1, height:1});
}

if (!reopened) {
  const image = (id, offset, color) => ({
    id, afterId:'m', offset, pending:false, caption:id, prompt:'lake at dawn',
    width:832, height:1216, steps:28, model:'nai-diffusion-5-full', seed:12, dataUrl:bitmap(color).toDataURL()
  });
  const story = {id:storyId,title:'版本对照',messages:[{id:'m',text:'清晨小舟靠岸。午后水面起了涟漪。河岸边花开。'}],
    images:[image('original',3,10),image('neighbor',12,220)]};
  fs.writeFileSync(path.join(fixturePath,'story.json'),JSON.stringify({story,rules:[],imageDirectory:path.join(fixturePath,'images')}));
}
net.fetch = async url => {
  if (url.endsWith('/user/data')) return Response.json({tier:2,anlas:1000});
  if (url.endsWith('/ai/generate-image') && !reopened) return new Response(bitmap(30 * ++imagePosts).toPNG());
  throw Error('Unexpected request in local history test: '+url);
};

const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function until(label, check) {
  for (let attempt = 0; attempt < 240; attempt++) {
    if (await check()) return;
    await wait(25);
  }
  throw Error('Timed out waiting for '+label);
}
async function check(win) {
  const js = script => win.webContents.executeJavaScript(script);
  const invoke = (name, args={}) => js(`hanama.invoke(${JSON.stringify(name)},${JSON.stringify(args)})`);
  const getState = () => invoke('state');
  const active = async () => (await getState()).story.images.filter(image => !image.pending);
  const dialog = '.gallery-lightbox[open]';
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const selector = (id, part) => `.story-picture[data-image-id="${id}"] ${part}`;
  async function open(id, part, count) {
    await until('reader picture '+id,()=>js(`Boolean(document.querySelector(${JSON.stringify(selector(id,part))}))`));
    await click(selector(id,part));
    await until('loaded history',()=>js(`document.querySelector('${dialog}')?.dataset.revisionCount === '${count}'`));
    await selected(id);
    assert.equal(await js(`document.querySelector('${dialog}').dataset.currentId`),id);
  }
  function selected(id) {
    const url='hanama-image://asset/'+encodeURIComponent(id);
    return until('preview of '+id,()=>js(`(() => {
      const preview=document.querySelector('${dialog}');
      const image=preview?.querySelector('img');
      return preview?.dataset.selectedId === ${JSON.stringify(id)} &&
        image?.src === ${JSON.stringify(url)} && image.complete && image.naturalWidth > 0;
    })()`));
  }
  async function close() {
    if (await js(`Boolean(document.querySelector('${dialog}'))`)) {
      await js(`document.querySelector('${dialog}').close()`);
    }
    await until('closed preview',()=>js(`!document.querySelector('${dialog}')`));
  }
  async function quick(imageId) {
    const reply=await invoke('image.quickRedraw',{storyId,imageId});
    const id=reply.result.imageId;
    assert.ok(id && id!==imageId);
    return id;
  }
  async function assertPlaced(id) {
    const images=await active();
    assert.equal(images.length,2);
    assert.deepEqual(images.map(p=>[p.id,p.afterId,p.offset]).sort(),[
      [id,'m',12],['neighbor','m',12]
    ].sort());
  }
  const inReaderOrder=()=>js(`[...document.querySelectorAll('.story-picture')].map(node=>node.dataset.imageId)`);
  const goBack=()=>click(dialog+' [data-version-prev]');
  const forward=()=>click(dialog+' [data-version-next]');
  await until('reader',()=>js('Boolean(window.appShell && document.getElementById("startupScreen")?.hidden && document.querySelector(".story-picture"))'));
  if (!reopened) {
    await invoke('settings.save',{drawing:{apiKey:'test-fixture'}});
    const first=await quick('original');
    const second=await quick(first);
    await invoke('image.move',{storyId,imageId:second,position:{messageId:'m',offset:12}});
    await assertPlaced(second);
    await open(second,'.image-enlarge',3);
    assert.match(await js(`document.querySelector('${dialog} [data-version-count]').textContent`),/第 3 \/ 3 张 · 可查看的重绘 2 张/);
    const oldOrder=await inReaderOrder();
    await js(`document.querySelector('${dialog}').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));void 0`); await selected(first);
    await goBack(); await selected('original');
    await assertPlaced(second);
    await click(dialog+' [data-version-use]');
    await until('explicitly restored original',async()=>(await active()).some(p=>p.id==='original'));
    await assertPlaced('original');
    await close();
    await until('正文显示选回的原图',async()=>(await inReaderOrder()).includes('original'));
    assert.deepEqual(await inReaderOrder(),oldOrder.map(id=>id===second?'original':id),'restore preserves the order of neighbors at the same character offset');
    assert.equal(imagePosts,2,'browsing/restore should never submit an image generation');
    const branch=await quick('original');
    await open(branch,'.story-image',4);
    assert.match(await js(`document.querySelector('${dialog} [data-version-count]').textContent`),/第 4 \/ 4 张 · 可查看的重绘 3 张/);
    await goBack(); await selected(second);
    await goBack(); await selected(first);
    await forward(); await selected(second);
    await assertPlaced(branch);
    await close();
    await open('neighbor','.image-enlarge',1);
    await close();
    fs.writeFileSync(expectedFile,JSON.stringify({first,second,branch}));
    assert.equal(imagePosts,3);
  } else {
    const {first,second,branch}=JSON.parse(fs.readFileSync(expectedFile,'utf8'));
    await assertPlaced(branch);
    await open(branch,'.image-enlarge',4);
    for (const id of [second,first,'original']) { await goBack(); await selected(id); }
    assert.equal(await js(`document.querySelector('${dialog} [data-version-prev]').disabled`),true);
    await forward(); await selected(first);
    await click(dialog+' [data-version-use]');
    await until('reopened book adopts historical version',async()=>(await active()).some(p=>p.id===first));
    await assertPlaced(first);
    assert.equal(imagePosts,0);
    console.log('PASS: history across redraws and branches, browse versus apply, same-offset neighbor, two starts, no charge for restoring.');
  }
}
app.once('browser-window-created',(_event,win)=>{
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load',()=>{
    check(win).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
  });
});
setTimeout(()=>{console.error('Image history fixture did not finish');app.exit(1);},40000).unref();
require('../desktop/main.cjs');
