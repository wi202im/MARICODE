import {randomUUID} from 'node:crypto';
import {checkLive,interpretAudio} from './voice-live.mjs';
import {createVoiceCodex} from './voice-codex.mjs';
import {checkRealtime,interpretRealtime} from './voice-openai.mjs';

const audioEngines={
  google:{check:checkLive,interpret:interpretAudio,rate:16000,format:/^(?!sk-)[A-Za-z0-9_.-]{16,256}$/},
  openai:{check:checkRealtime,interpret:interpretRealtime,rate:24000,format:/^sk-[A-Za-z0-9_.-]{16,500}$/}
};

async function jsonBody(req,limit){
  req.setEncoding('utf8');
  let body='';
  for await(const chunk of req){
    body+=chunk;
    if(body.length>limit)return null;
  }
  try{return JSON.parse(body);}catch{return null;}
}

function validTurn(input,rate){
  if(!input||typeof input.requestId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(input.requestId))return false;
  if(Object.keys(input).some(k=>!['requestId','version','activation','provider','audio','text'].includes(k)))return false;
  if(input.text!==undefined)return input.audio===undefined&&typeof input.text==='string'&&input.text.length<=4000&&!!input.text.trim();
  if(!rate)return false;
  const audio=input.audio;
  if(typeof audio!=='string'||audio.length%4!==0)return false;
  const size=Buffer.byteLength(audio,'base64');
  return size>=rate/2&&size<=31*2*rate&&size%2===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(audio);
}

function failureReason(error){
  return ['quota','access','timeout','unclear'].includes(error?.reason)?error.reason:'network';
}

export function createVoiceService(updates,interpret,check,accountConfig){
  const engines={...audioEngines,codex:createVoiceCodex(accountConfig)};
  const keys=new Map();
  let provider=null,limit=50,pending=null,checking=null,revision=randomUUID();
  // Per server process, shared by all devices. Switching keys cannot replenish the budget.
  const used=new Set();
  const status=()=>({live:!!provider,provider,configured:[...keys.keys()],limit,used:used.size});

  const watchers=new Set();
  function deactivate(){
    revision=randomUUID();
    provider=null;
    pending?.abort();
    for(const finish of watchers)finish();
  }
  function disable(){
    checking?.abort();
    keys.clear();
    deactivate();
  }

  // Only an open panel waits for revocation. No provider traffic, audio or workspace data.
  function watch(res,activation){
    const finish=()=>{
      clearTimeout(timer);
      watchers.delete(finish);
      res.removeListener('close',finish);
      if(!res.destroyed)res.end(JSON.stringify({active:!!provider&&activation===revision}));
    };
    const timer=setTimeout(finish,20000);
    if(!provider||activation!==revision)return finish();
    watchers.add(finish);
    res.once('close',finish);
  }

  async function setup(req,res,allowed){
    const prior=revision;
    const body=await jsonBody(req,768);
    res.setHeader('Content-Type','application/json');
    const reply=(code,reason)=>res.writeHead(code).end(JSON.stringify({...status(),reason}));
    if(!body||Object.keys(body).some(name=>!['provider','key','limit'].includes(name)))return reply(400,'format');
    if(body.key===''&&Object.keys(body).length===1){
      disable();
      return reply(200);
    }
    const next=body.provider;
    if(typeof next!=='string'||!Object.hasOwn(engines,next))return reply(400,'format');
    const key=body.key===undefined?keys.get(next):body.key;
    const nextLimit=body.limit===undefined?limit:body.limit;
    if(!Number.isInteger(nextLimit)||nextLimit<1||nextLimit>1000)return reply(400,'limit');
    if(!await allowed()||checking||prior!==revision||res.destroyed)return reply(409,'changed');
    // No active provider while checking a replacement. Never fall back to the old key on failure.
    deactivate();
    if(next==='codex'?key!==undefined:typeof key!=='string'||!engines[next].format.test(key))return reply(400,'format');
    const activating=revision;
    const controller=checking=new AbortController();
    res.once('close',()=>controller.abort());
    try{
      await (check??engines[next].check)({provider:next,key,signal:controller.signal});
      if(!await allowed()||controller.signal.aborted||activating!==revision)return reply(409,'changed');
      // A recording from a previously opened panel must never be charged to a new key.
      revision=randomUUID();
      if(next!=='codex')keys.set(next,key);
      provider=next;
      limit=nextLimit;
      reply(200);
    }catch(error){
      if(!res.destroyed){
        if(controller.signal.aborted)reply(409,'changed');
        else{
          if(keys.get(next)===key&&failureReason(error)==='access')keys.delete(next);
          reply(502,failureReason(error));
        }
      }
    }finally{checking=null;}
  }

  async function serve(req,res,url,authorize,assets=updates){
    const path=url.pathname;
    if(path==='/voice-control.mjs'||path==='/voice-control.css'){
      if(!provider){res.writeHead(409).end();return;}
      const pkg=await assets.current();
      if(!provider||req.method!=='GET'||url.search!=='?v='+pkg.version){res.writeHead(409).end();return;}
      const js=path.endsWith('.mjs');
      res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/css; charset=utf-8'}).end(js?pkg.js:pkg.css);
      return;
    }
    if(req.method!=='POST'||url.search){res.writeHead(405).end();return;}
    const prior=revision;
    const input=await jsonBody(req,path==='/api/voice/turn'?(provider==='codex'?26000:1985000):128);
    if(!input){res.writeHead(400).end();return;}
    if(!await authorize()||res.destroyed)return;
    res.setHeader('Content-Type','application/json');
    if(path==='/api/voice/watch')return watch(res,input.activation);
    const inactive=()=>res.writeHead(409).end(JSON.stringify({reason:'inactive'}));
    if(!provider||prior!==revision)return inactive();
    if(path==='/api/voice/module'){
      const {version}=await assets.check();
      if(!provider||prior!==revision)return inactive();
      res.end(JSON.stringify({version,live:true,provider,failed:assets.failed,activation:revision,remaining:Math.max(0,limit-used.size)}));
      return;
    }
    const engine=engines[provider];
    if(!validTurn(input,engine.rate)){res.writeHead(400).end();return;}
    const pkg=await assets.current();
    if(input.provider!==provider||prior!==revision||input.activation!==revision)return inactive();
    if(pending||input.version!==pkg.version||used.has(input.requestId)){res.writeHead(409).end();return;}
    if(used.size>=limit){res.writeHead(429).end(JSON.stringify({reason:'limit'}));return;}
    used.add(input.requestId);
    const controller=pending=new AbortController();
    res.once('close',()=>controller.abort());
    try{
      const command=await (interpret??engine.interpret)({provider,key:keys.get(provider),audio:input.audio,text:input.text,prompt:pkg.prompt,signal:controller.signal});
      controller.signal.throwIfAborted();
      res.end(JSON.stringify({...command,remaining:Math.max(0,limit-used.size)}));
    }catch(error){
      const reason=failureReason(error);
      const stale=controller.signal.aborted||prior!==revision;
      if(!stale&&(reason==='access'||reason==='quota')){
        if(reason==='access')keys.delete(provider);
        deactivate();
      }
      if(!res.destroyed){
        if(stale)inactive();
        else res.writeHead(502).end(JSON.stringify({reason,remaining:Math.max(0,limit-used.size)}));
      }
    }
    finally{pending=null;}
  }
  return {serve,setup,disable,status,get activation(){return provider?revision:undefined;}};
}
