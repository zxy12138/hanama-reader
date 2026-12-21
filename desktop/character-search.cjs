const identity=require('./character-identity.cjs');
const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\([^)]*\)|（[^）]*）/g,'').replace(/[\s_]/g,'');
const allowed=url=>{try{const u=new URL(url);return u.protocol==='https:'&&['zh.wikipedia.org','en.wikipedia.org'].includes(u.hostname)&&u.pathname.startsWith('/wiki/')&&!u.username&&!u.password&&!u.port;}catch{return false;}};
function create(fetch){
 const cache=new Map();
 async function search(name,{signal,refresh=false}={}){
  name=String(name||'').trim();if(!name||name.length>80)throw Error('搜索需要 1–80 字角色名');const key=normalize(name),prior=cache.get(key);if(!refresh&&prior&&Date.now()-prior.checkedAt<3600000)return structuredClone(prior);
  const results=[],errors=[];
  for(const lang of ['zh','en']){signal?.throwIfAborted();try{const url=new URL(`https://${lang}.wikipedia.org/w/api.php`);for(const [k,v]of Object.entries({action:'query',format:'json',generator:'search',gsrsearch:name,gsrnamespace:'0',gsrlimit:'3',prop:'extracts|info',exintro:'1',explaintext:'1',exchars:'1400',inprop:'url'}))url.searchParams.set(k,v);
   const response=await fetch(url.href,{redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000),headers:{Accept:'application/json'}});if(!response.ok)throw Error('HTTP '+response.status);const raw=await response.text();if(raw.length>256000)throw Error('搜索响应过大');const data=JSON.parse(raw);if(data.error||(!data.query&&!Object.hasOwn(data,'batchcomplete')))throw Error('搜索服务未返回有效结果');for(const p of Object.values(data.query?.pages||{})){if(!p.title||typeof p.extract!=='string')continue;const link=p.fullurl||`https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`;if(allowed(link)&&!results.some(r=>r.url===link))results.push({title:String(p.title).slice(0,200),summary:p.extract.slice(0,1400),url:link});}
  }catch(e){signal?.throwIfAborted();errors.push(lang+': '+String(e.message).slice(0,160));}}
  const value={query:name,checkedAt:Date.now(),status:errors.length?(results.length?'partial':'unavailable'):results.length?'found':'not-found',results,errors};if(!errors.length){cache.set(key,value);if(cache.size>500)cache.delete(cache.keys().next().value);}return value;
 }
 async function resolve(name,proposed,options={}){const lookup=options.lookup||await search(name,options);const value=identity.normalize(proposed);const aliases=[name,value.name].filter(Boolean).map(normalize);const matches=lookup.results.filter(r=>(aliases.includes(normalize(r.title))||aliases.some(a=>normalize(r.summary).startsWith(a+'是')))&&value.work.length>=3&&normalize(r.summary).includes(normalize(value.work)));const confirmed=lookup.status==='found'&&value.status!=='original'&&value.tags&&matches.length===1;
  return {...value,status:confirmed?'confirmed':'candidate',reviewRequired:!confirmed,lookup};
 }
 return {search,resolve};
}
module.exports={create,allowed};
