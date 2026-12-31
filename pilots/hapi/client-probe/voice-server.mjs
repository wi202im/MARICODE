import {createHash,randomUUID} from 'node:crypto';
import {createVoiceEngine} from './voice-engine.mjs';
import {validCommand} from './voice-command.mjs';
import {readBody} from './request-body.mjs';

async function jsonBody(req,res,limit){
 try{
  const obj=JSON.parse(await readBody(req,res,limit));
  return obj&&typeof obj==='object'&&!Array.isArray(obj)?obj:null;
 }catch{return null;}
}

const only=(obj,keys)=>Object.keys(obj).every(k=>keys.includes(k));
const panelFields=['panel','provider','activation','version'];
const reason=e=>['access','quota','timeout','unclear'].includes(e?.reason)?e.reason:'network';
const owner=req=>createHash('sha256').update(JSON.stringify([req.headers.origin,req.headers.authorization])).digest('hex');
const bounded=(n,max)=>Number.isInteger(n)&&n>=1&&n<=max;
const validTurn=b=>only(b,[...panelFields,'requestId','text'])&&typeof b.requestId==='string'&&
 /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(b.requestId)&&typeof b.text==='string'&&!!b.text.trim()&&b.text.length<=4000;

export function createVoiceService(updates,accountConfig,factory=provider=>createVoiceEngine(accountConfig,provider),idleMs,device=async()=>null){
 const panels=new Map(),used=new Set();
 const deviceOf=req=>device((req.headers.authorization??'').slice(7));
 // A login refreshed while the panel is open has a new token but is still the same registered device.
 const mine=async(p,req)=>p.owner===owner(req)||!!p.device&&p.origin===req.headers.origin&&p.device===await deviceOf(req);
 let provider=null,engine,checking,activation,limit=50,idleMinutes=5;
 const status=()=>({live:!!provider,provider,limit,idleMinutes,used:used.size});
 function drop(p,why='expired'){
  if(!panels.delete(p.id))return;
  clearTimeout(p.orphan);clearTimeout(p.idle);
  p.controller.abort();
  for(const finish of p.watchers)finish(why);
 }
 function disable(why='inactive'){
  checking?.abort();
  activation=engine=undefined;provider=null;
  for(const p of panels.values())drop(p,why);
 }
 function resetIdle(p){
  clearTimeout(p.idle);
  p.idle=setTimeout(()=>drop(p),idleMs??idleMinutes*60000);
  p.idle.unref();
 }
 // Losing the tab without a close request must release the CLI too. Polls never extend user activity.
 function lease(p){
  clearTimeout(p.orphan);
  p.orphan=setTimeout(()=>drop(p),45000);
  p.orphan.unref();
 }
 function watch(p,res){
  lease(p);
  const finish=why=>{
   clearTimeout(timer);p.watchers.delete(finish);
   if(!res.destroyed)res.end(JSON.stringify({active:!why,reason:why}));
  };
  const timer=setTimeout(finish,20000);
  p.watchers.add(finish);
  res.once('close',()=>{clearTimeout(timer);p.watchers.delete(finish);});
 }
 async function setup(req,res,allowed){
  const before=activation,b=await jsonBody(req,res,512);
  if(res.headersSent)return;
  res.setHeader('Content-Type','application/json');
  const reply=(code,reason)=>res.writeHead(code).end(JSON.stringify({...status(),reason}));
  if(!b)return reply(400,'format');
  if(only(b,['enabled'])&&b.enabled===false){disable();return reply(200);}
  if(!only(b,['provider','limit','idleMinutes'])||!['codex','agy'].includes(b.provider))return reply(400,'format');
  const cap=b.limit===undefined?limit:b.limit,minutes=b.idleMinutes===undefined?idleMinutes:b.idleMinutes;
  if(!bounded(cap,1000)||!bounded(minutes,30))return reply(400,'limit');
  if(!await allowed()||checking||activation!==before||res.destroyed)return reply(409,'changed');
  disable();
  const control=checking=new AbortController();
  res.once('close',()=>control.abort());
  try{
   const next=factory(b.provider);
   await next.check(control.signal);
   if(!await allowed()||control.signal.aborted||res.destroyed)return reply(409,'changed');
   activation=randomUUID();engine=next;provider=b.provider;limit=cap;idleMinutes=minutes;
   reply(200);
  }catch(error){
   if(!res.destroyed)control.signal.aborted?reply(409,'changed'):reply(502,reason(error));
  }finally{checking=null;}
 }
 function failed(p,why){
  if(!panels.has(p.id))return;
  if(why==='access'||why==='quota')disable(why);
  else drop(p,why);
 }
 async function serve(req,res,url,authorize,assets=updates){
  const path=url.pathname;
  if(path==='/voice-control.mjs'||path==='/voice-control.css'){
   // A second device can update the channel between opening a panel and fetching
   // its assets. Retain the verified bundle only for the lifetime of its panels.
   const current=await assets.current();
   const pkg=url.search==='?v='+current.version?current:
    [...panels.values()].find(p=>p.assets===assets&&url.search==='?v='+p.version)?.pkg;
   if(!provider||req.method!=='GET'||!pkg){res.writeHead(409).end();return;}
   const js=path.endsWith('.mjs');
   res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/css; charset=utf-8'}).end(js?pkg.js:pkg.css);
   return;
  }
  if(req.method!=='POST'||url.search){res.writeHead(405).end();return;}
  const before=activation;
  const b=await jsonBody(req,res,path==='/api/voice/turn'?26000:512);
  if(res.headersSent)return;
  if(!b){res.writeHead(400).end();return;}
  if(!await authorize()||res.destroyed)return;
  res.setHeader('Content-Type','application/json');
  const fail=(code,reason)=>path==='/api/voice/watch'&&code===409
   ?res.end(JSON.stringify({active:false,reason}))
   :res.writeHead(code).end(JSON.stringify({reason,remaining:Math.max(0,limit-used.size)}));
  // A watcher can announce shutdown before the browser's close request reaches us.
  if(path==='/api/voice/close'&&!panels.has(b.panel)&&only(b,panelFields)&&panelFields.every(k=>Object.hasOwn(b,k))){
   res.end('{}');return;
  }
  if(!provider||before!==activation||b.activation!==activation)return fail(409,'inactive');
  if(path==='/api/voice/module'){
   if(!only(b,['activation']))return fail(400,'format');
   const pkg=await assets.check();
   const {version,prompt}=pkg,from=await deviceOf(req);
   if(!provider||before!==activation||res.destroyed)return fail(409,'inactive');
   if(panels.size>=8)return fail(429,'busy');
   const p={id:randomUUID(),owner:owner(req),origin:req.headers.origin,device:from,assets,pkg,version,controller:new AbortController(),watchers:new Set()};
   panels.set(p.id,p);resetIdle(p);lease(p);
   const selected=engine;
   p.ready=Promise.resolve().then(()=>selected.open({signal:p.controller.signal,prompt}))
    .catch(error=>{p.error=reason(error);failed(p,p.error);});
   res.end(JSON.stringify({panel:p.id,version,live:true,provider,idleMinutes,failed:assets.failed,activation,remaining:Math.max(0,limit-used.size)}));
   return;
  }
  const p=panels.get(b.panel);
  if(!p||p.assets!==assets||!await mine(p,req)||!panels.has(p.id)||p.version!==b.version||provider!==b.provider)return fail(409,'expired');
  if(path!=='/api/voice/turn'){
   if(!only(b,panelFields))return fail(400,'format');
   if(path==='/api/voice/watch')return watch(p,res);
   if(path==='/api/voice/touch'){resetIdle(p);res.end('{}');return;}
   if(path==='/api/voice/close'){drop(p);res.end('{}');return;}
   return fail(404,'format');
  }
  if(!validTurn(b))return fail(400,'format');
  if(p.pending||used.has(b.requestId))return fail(409,'busy');
  if(used.size>=limit)return fail(429,'limit');
  used.add(b.requestId);p.pending=true;resetIdle(p);
  res.once('close',()=>{if(!res.writableFinished)drop(p);});
  try{
   const interpret=await p.ready;
   if(p.controller.signal.aborted||res.destroyed)return fail(409,p.error??'expired');
   const command=await interpret(b.text.trim());
   if(p.controller.signal.aborted||before!==activation)return fail(409,'expired');
   if(!validCommand(command))throw Object.assign(Error(),{reason:'unclear'});
   resetIdle(p);
   res.end(JSON.stringify({...command,remaining:Math.max(0,limit-used.size)}));
  }catch(error){
   if(!panels.has(p.id))return fail(409,'expired');
   const why=reason(error);
   if(why!=='unclear')failed(p,why);
   if(!res.destroyed)fail(502,why);
  }finally{p.pending=false;}
 }
 return {serve,setup,disable:()=>disable(),status,get activation(){return activation;}};
}
