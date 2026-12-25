import {interpretAudio} from './voice-live.mjs';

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

export function createVoiceService(updates,interpret=interpretAudio){
  let key='',pending=null;
  const used=new Set();

  function configure(next){
    pending?.abort();
    key=next;
  }

  async function setup(req,res){
    const body=await jsonBody(req,512);
    if(typeof body?.key!=='string'||(body.key!==''&&!/^[A-Za-z0-9_-]{16,256}$/.test(body.key))){
      res.writeHead(400).end();
      return;
    }
    configure(body.key);
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({live:!!key}));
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
    const input=await jsonBody(req,path==='/api/voice/module'?128:1324000);
    if(!input){res.writeHead(400).end();return;}
    if(!await authorize()||res.destroyed)return;
    res.setHeader('Content-Type','application/json');
    if(path==='/api/voice/module'){
      const {version}=await updates.check();
      res.end(JSON.stringify({version,live:!!key,failed:updates.failed}));
      return;
    }
    if(!validTurn(input)){res.writeHead(400).end();return;}
    const pkg=await updates.current();
    if(!key||pending||input.version!==pkg.version||used.has(input.requestId)){res.writeHead(409).end();return;}
    used.add(input.requestId);
    const controller=pending=new AbortController();
    res.once('close',()=>controller.abort());
    try{
      const command=await interpret({key,audio:input.audio,prompt:pkg.prompt,signal:controller.signal});
      controller.signal.throwIfAborted();
      res.end(JSON.stringify(command));
    }catch{if(!res.destroyed)res.writeHead(502).end();}
    finally{pending=null;}
  }
  return {serve,setup,disable:()=>configure(''),get live(){return !!key;}};
}
