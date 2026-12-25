import {randomUUID} from 'node:crypto';
import {checkLive,interpretAudio} from './voice-live.mjs';

async function jsonBody(req,limit){
  req.setEncoding('utf8');
  let body='';
  for await(const chunk of req){
    body+=chunk;
    if(body.length>limit)return null;
  }
  try{return JSON.parse(body);}catch{return null;}
}

function validTurn(input){
  if(!input||typeof input.requestId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(input.requestId))return false;
  const audio=input.audio;
  if(typeof audio!=='string'||audio.length<8000||audio.length>1323000||audio.length%4!==0)return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(audio)&&Buffer.byteLength(audio,'base64')%2===0;
}

function failureReason(error){
  return ['quota','access','timeout','unclear'].includes(error?.reason)?error.reason:'network';
}

export function createVoiceService(updates,interpret=interpretAudio,check=checkLive){
  let key='',limit=50,pending=null,checking=null,revision=randomUUID();
  // Per server process, shared by all devices. Switching keys cannot replenish the budget.
  const used=new Set();
  const status=()=>({live:!!key,limit,used:used.size});

  function disable(){
    revision=randomUUID();
    checking?.abort();
    pending?.abort();
    key='';
  }

  async function setup(req,res,allowed){
    const prior=revision;
    const body=await jsonBody(req,512);
    res.setHeader('Content-Type','application/json');
    const reply=(code,reason)=>res.writeHead(code).end(JSON.stringify({...status(),reason}));
    if(typeof body?.key!=='string'||Object.keys(body).some(name=>!['key','limit'].includes(name)))return reply(400,'format');
    if(!body.key){
      disable();
      return reply(200);
    }
    const nextLimit=body.limit===undefined?limit:body.limit;
    if(!Number.isInteger(nextLimit)||nextLimit<1||nextLimit>1000)return reply(400,'limit');
    if(!/^[A-Za-z0-9_.-]{16,256}$/.test(body.key))return reply(400,'format');
    if(!await allowed()||checking||prior!==revision||res.destroyed)return reply(409,'changed');
    const controller=checking=new AbortController();
    res.once('close',()=>controller.abort());
    try{
      await check({key:body.key,signal:controller.signal});
      if(!await allowed()||controller.signal.aborted||prior!==revision)return reply(409,'changed');
      pending?.abort();
      // A recording from a previously opened panel must never be charged to a new key.
      revision=randomUUID();
      key=body.key;
      limit=nextLimit;
      reply(200);
    }catch(error){
      if(!res.destroyed){
        if(controller.signal.aborted)reply(409,'changed');
        else reply(502,failureReason(error));
      }
    }finally{checking=null;}
  }

  async function serve(req,res,url,authorize){
    const path=url.pathname;
    if(path==='/voice-control.mjs'||path==='/voice-control.css'){
      const pkg=await updates.current();
      if(req.method!=='GET'||url.search!=='?v='+pkg.version){res.writeHead(409).end();return;}
      const js=path.endsWith('.mjs');
      res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/css; charset=utf-8'}).end(js?pkg.js:pkg.css);
      return;
    }
    if(req.method!=='POST'||url.search){res.writeHead(405).end();return;}
    const prior=revision;
    const input=await jsonBody(req,path==='/api/voice/module'?128:1324000);
    if(!input){res.writeHead(400).end();return;}
    if(!await authorize()||res.destroyed)return;
    res.setHeader('Content-Type','application/json');
    if(path==='/api/voice/module'){
      const {version}=await updates.check();
      res.end(JSON.stringify({version,live:!!key,failed:updates.failed,activation:key?revision:undefined,remaining:key?Math.max(0,limit-used.size):undefined}));
      return;
    }
    if(!validTurn(input)){res.writeHead(400).end();return;}
    const pkg=await updates.current();
    if(!key||prior!==revision||input.activation!==revision||pending||input.version!==pkg.version||used.has(input.requestId)){res.writeHead(409).end();return;}
    if(used.size>=limit){res.writeHead(429).end(JSON.stringify({reason:'limit'}));return;}
    used.add(input.requestId);
    const controller=pending=new AbortController();
    res.once('close',()=>controller.abort());
    try{
      const command=await interpret({key,audio:input.audio,prompt:pkg.prompt,signal:controller.signal});
      controller.signal.throwIfAborted();
      res.end(JSON.stringify({...command,remaining:Math.max(0,limit-used.size)}));
    }catch(error){
      if(!res.destroyed){
        if(controller.signal.aborted)res.writeHead(409).end();
        else res.writeHead(502).end(JSON.stringify({reason:failureReason(error),remaining:Math.max(0,limit-used.size)}));
      }
    }
    finally{pending=null;}
  }
  return {serve,setup,disable,status};
}
