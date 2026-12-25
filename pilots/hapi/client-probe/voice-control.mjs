// Remote voice module, host API 1. It receives the visible session metadata, never the login token.
const ordinals=['첫','두','세','네','다섯','여섯','일곱','여덟','아홉','열'];

export function parseCommand(input){
  const text=input.trim().replace(/[.?!]+$/,'').trim();
  const draft=/^(?:지시|초안|명령)\s*[:：]?\s+(.+)$/s.exec(text);
  if(draft)return {action:'draft',text:draft[1]};
  if(/삭제|지워|전송|보내|허용|거절|승인해|종료해|취소해/.test(text))return null;
  const order=/(?:^|\s)(첫|두|세|네|다섯|여섯|일곱|여덟|아홉|열|\d+)\s*(?:번째|째|번)/.exec(text);
  const index=order?Number(order[1])||ordinals.indexOf(order[1])+1:undefined;
  if(!order&&/(번째|째|\d+\s*번)/.test(text))return null;
  if(/변경\s*(파일|내역|내용)|바뀐\s*파일|깃\s*상태|git\s*상태/i.test(text))return {action:'changes',index};
  if(/파일\s*(목록|트리|탐색)/.test(text))return {action:'files',index};
  if(/결과|마지막\s*(?:답변|응답)|최신\s*답변/.test(text))return {action:'result',index};
  if(order&&(/열|보여|상세|자세|어떤/.test(text)||/^(?:거|것|걸|꺼|거로|걸로)?$/.test(text.replace(order[0],'').trim())))return {action:'open',index};
  if(/승인\s*(대기|필요|기다)|승인.*보여/.test(text))return {action:'list',filter:'approval'};
  if(/작업\s*중|진행\s*중|실행\s*중/.test(text))return {action:'list',filter:'working'};
  if(/목록|전체|상태|작업들/.test(text))return {action:'list'};
  const target=/^(.+?)\s*열어(?:\s*줘)?$/.exec(text);
  if(target)return {action:'open',query:target[1]};
  return null;
}

// Narrow an ambiguous target within this dialog. A different command replaces the pending intent.
export function chooseTarget(cmd,pending){
  if(!pending||cmd?.action!=='open'||!cmd.index)return cmd;
  const {query,...intent}=pending;
  return {...intent,index:cmd.index};
}

export function resolveCommand(cmd,rows,displayed,current){
  if(!['list','open','result','changes','files','draft'].includes(cmd?.action)){
    throw Error('목록, 대화 열기, 마지막 결과 또는 지시 초안을 요청해 주세요.');
  }
  let matches=rows;
  if(cmd.index!==undefined){
    const target=displayed[cmd.index-1];
    matches=rows.filter(row=>row.id===target?.id);
    if(!matches.length)throw Error('그 순서의 대화를 확인할 수 없습니다. 목록을 다시 열어 주세요.');
  }else if(cmd.query){
    const query=cmd.query.trim().toLowerCase();
    matches=rows.filter(row=>[row.title,row.project,row.engine].some(s=>s?.toLowerCase().includes(query)));
  }else if(cmd.action!=='list')matches=rows.filter(row=>row.id===current);
  if(cmd.action==='list'){
    const state={working:'작업 중',approval:'승인 필요'}[cmd.filter];
    return {action:'list',rows:state?matches.filter(row=>row.state===state):matches};
  }
  if(!matches.length)throw Error('대상을 찾을 수 없습니다. 대화 목록을 확인해 주세요.');
  if(matches.length>1)return {action:'list',rows:matches};
  const target={action:cmd.action,id:matches[0].id};
  if(cmd.action==='draft'){
    if(!cmd.text?.trim()||cmd.text.length>4000)throw Error('지시할 내용을 확인해 주세요.');
    target.text=cmd.text.trim();
  }
  return target;
}

export function pcm16(samples){
  const bytes=new Uint8Array(samples.length*2);
  const view=new DataView(bytes.buffer);
  samples.forEach((sample,i)=>view.setInt16(i*2,Math.min(32767,Math.max(-32768,Math.round(sample*32768))),true));
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}

// Ignore silence and isolated clicks before sending a clip.
export function hasAudio(samples){
  let audible=0;
  for(const sample of samples)if(Math.abs(sample)>0.001&&++audible>=160)return true;
  return false;
}

class RecordingError extends Error {}

export function voiceMode(info){
  if(!info.live)return null;
  if(info.provider==='openai')return {rate:24000,label:'OpenAI GPT Realtime'};
  if(info.provider===undefined||info.provider==='google')return {rate:16000,label:'Google Gemini Live'};
  throw Error('지원하지 않는 음성 서비스입니다. Mac 앱을 업데이트하세요.');
}

async function recordTurn(signal,ready,rate){
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  const release=()=>stream.getTracks().forEach(track=>track.stop());
  try{
    signal.throwIfAborted();
    const recorder=new MediaRecorder(stream);
    const parts=[];
    let confirmed=false;
    await new Promise((resolve,reject)=>{
      const stop=()=>{
        if(recorder.state==='recording'){
          confirmed=true;
          recorder.stop();
        }
      };
      recorder.ondataavailable=e=>parts.push(e.data);
      recorder.onstop=resolve;
      recorder.onerror=reject;
      signal.addEventListener('abort',()=>{release();reject(signal.reason);},{once:true});
      recorder.start();
      ready(stop);
    });
    release();
    signal.throwIfAborted();
    if(!confirmed)throw new RecordingError('녹음이 중단되어 전송하지 않았습니다.');
    const decoder=new OfflineAudioContext(1,1,rate);
    const decoded=await decoder.decodeAudioData(await new Blob(parts).arrayBuffer());
    if(decoded.duration<0.25||decoded.duration>31)throw new RecordingError('한 번에 0.25초 이상, 30초 이내로 말씀해 주세요.');
    const samples=decoded.getChannelData(0);
    if(!hasAudio(samples))throw new RecordingError('소리가 작아 전송하지 않았습니다. 마이크를 확인해 주세요.');
    return pcm16(samples);
  }finally{release();}
}

function listenInBrowser(host,signal,ready){
  return new Promise((resolve,reject)=>{
    let text='';
    const adapter=host.recognizer(event=>{
      if(event.type==='ready')ready(()=>adapter.stop());
      if(event.type==='result')text=event.text;
      if(event.type==='end')resolve(text);
      if(event.type==='error')reject(Error(event.message));
    });
    signal.addEventListener('abort',()=>{adapter.abort();reject(signal.reason);},{once:true});
    adapter.start();
  });
}

// A new dialog may load a newer signed module. Only plain view data survives between turns.
export function showVoice(host,info,memory){
  const panel=document.createElement('dialog');
  panel.id='voice-control';
  panel.setAttribute('aria-labelledby','voice-heading');
  panel.innerHTML=`
    <header><h2 id="voice-heading">음성 조작</h2><button type="button" aria-label="닫기" class="vc-close">×</button></header>
    <div class="vc-content">
      <div class="vc-scope"></div>
      <section aria-label="작업 목록"></section>
      <div class="vc-answer" hidden></div>
    </div>
    <footer>
      <div class="vc-filters"><button>전체</button><button>작업 중</button><button>승인 대기</button><button>최근 답변</button></div>
      <p class="vc-status" role="status"></p>
      <div class="vc-record">
        <button class="vc-mic primary" aria-pressed="false"></button>
        <button class="vc-cancel" hidden>취소</button>
      </div>
      <form><input aria-label="텍스트 명령" placeholder="예) 두 번째 결과 보여줘" autocomplete="off" maxlength="4000"><button>실행</button></form>
      <small></small>
    </footer>`;
  const get=selector=>panel.querySelector(selector);
  const status=get('.vc-status'),scope=get('.vc-scope'),mic=get('.vc-mic'),answer=get('.vc-answer');
  const form=get('form'),input=get('input'),list=get('section');
  const live=voiceMode(info);
  const available=live?!!(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder&&window.OfflineAudioContext):!!host.recognizer;
  const label=live?live.label+'로 말하기':'기본 명령 말하기';
  get('small').textContent=(!available?'이 브라우저는 음성 조작을 지원하지 않습니다. 텍스트로 명령하세요.':live
    ?'마치면 음성을 '+live.label+'에 전송합니다. API 요금이 발생할 수 있습니다.'
    :'브라우저가 음성을 외부 서비스에 보낼 수 있습니다. 서버 Mac에서 음성 API를 선택할 수 있습니다.')+' · v'+info.version+(info.failed?' · 업데이트 확인 실패':'');
  const discard=get('.vc-cancel');
  let turn=null,finishRecording,timer,tick,pending,recording=false;
  function clearTimers(){
    clearTimeout(timer);
    clearInterval(tick);
  }
  function controls(){
    const listening=!!finishRecording;
    for(const button of panel.querySelectorAll('section button,.vc-filters button,form button,input'))button.disabled=!!turn;
    discard.hidden=!recording;
    const capped=live&&info.remaining===0;
    mic.disabled=capped||!!turn&&!listening;
    mic.hidden=!available;
    const count=live&&Number.isInteger(info.remaining)?' · '+info.remaining+'회 남음':'';
    mic.textContent=listening?'명령 마치기':capped?'한도 도달 · 텍스트 명령 가능':label+count;
    mic.setAttribute('aria-pressed',String(listening));
  }
  function draw(rows){
    memory.rows=rows;
    scope.textContent='대화 '+rows.length+'개';
    answer.hidden=true;
    list.replaceChildren();
    rows.forEach((row,i)=>{
      const button=document.createElement('button');
      const number=document.createElement('span'),title=document.createElement('strong'),meta=document.createElement('small');
      number.textContent=i+1;
      title.textContent=row.title;
      meta.textContent=[row.project,row.engine,row.state].filter(Boolean).join(' · ');
      button.append(number,title,meta);
      button.onclick=()=>run(()=>({action:'open',index:i+1}));
      list.append(button);
    });
    if(!rows.length)scope.textContent='조건에 맞는 대화가 없습니다.';
    get('.vc-content').scrollTop=0;
  }
  function cancel(){
    clearTimers();
    recording=false;
    turn?.abort();
    turn=null;
    finishRecording=null;
  }
  function discardRecording(message){
    cancel();
    controls();
    status.textContent=message;
  }
  discard.onclick=()=>discardRecording(finishRecording?'녹음을 취소했습니다.':'명령을 취소했습니다.');
  function close(){
    cancel();
    window.removeEventListener('pagehide',close);
    document.removeEventListener('visibilitychange',background);
    panel.close();
    panel.remove();
  }
  function background(){if(document.hidden)close();}
  async function run(command){
    if(turn)return;
    const controller=turn=new AbortController();
    const {signal}=controller;
    const context=host.context();
    controls();
    try{
      const intent=chooseTarget(await command(signal,context),pending);
      if(signal.aborted)return;
      recording=false;
      controls();
      if(host.context()!==context)throw Error('작업 화면이 바뀌었습니다. 대상을 다시 확인해 주세요.');
      const target=resolveCommand(intent,host.rows(),memory.rows,host.current());
      pending=null;
      if(target.action==='list'){
        draw(target.rows);
        if(intent.action==='list')status.textContent='순서로 대화를 선택할 수 있습니다.';
        else{
          pending=intent;
          const action={draft:'초안 작성',files:'파일 목록',changes:'변경 내역',result:'최근 답변',open:'열기'}[intent.action];
          status.textContent=action+' · 대화가 여러 개입니다. 번호를 말하거나 누르세요.';
        }
        return;
      }
      status.textContent='대화를 확인하고 있습니다…';
      const result=await host.open(target,signal);
      if(signal.aborted)return;
      if(target.action==='result'){
        answer.textContent=result.text;
        answer.hidden=false;
        scope.textContent=result.title+' · 최근 답변';
        list.replaceChildren();
        status.textContent='현재 대화에 이어서 지시할 수 있습니다.';
        get('.vc-content').scrollTop=0;
      }else close();
    }catch(error){
      if(!signal.aborted)status.textContent=error.message||'마이크와 연결을 확인해 주세요.';
    }finally{
      if(turn===controller){cancel();controls();}
    }
  }
  mic.onclick=()=>{
    if(finishRecording){finishRecording();return;}
    run(async (signal,context)=>{
      recording=true;
      controls();
      status.textContent='마이크 준비 중…';
      function ready(stop){
        if(signal.aborted)return;
        const deadline=performance.now()+30000;
        status.textContent=live?'듣고 있습니다. 30초 안에 마치면 전송합니다.':'듣고 있습니다. 말을 마치면 아래 버튼을 누르세요.';
        finishRecording=()=>{
          clearTimers();
          finishRecording=null;
          controls();
          status.textContent='명령을 해석하고 있습니다…';
          stop();
        };
        timer=setTimeout(()=>{
          if(live)discardRecording('30초가 지나 전송하지 않았습니다. 짧게 다시 말씀해 주세요.');
          else finishRecording?.();
        },30000);
        controls();
        const tickLabel=()=>{mic.textContent='명령 마치기 · '+Math.max(0,Math.ceil((deadline-performance.now())/1000))+'초';};
        tickLabel();
        tick=setInterval(tickLabel,500);
      }
      if(live){
        let audio;
        try{audio=await recordTurn(signal,ready,live.rate);}
        catch(error){
          if(error instanceof RecordingError)throw error;
          if(error.name==='NotAllowedError')throw Error('이 사이트의 마이크 사용을 허용한 뒤 다시 눌러 주세요.');
          if(error.name==='NotFoundError')throw Error('마이크를 찾지 못했습니다. 기기 연결을 확인해 주세요.');
          throw Error('녹음을 마치지 못했습니다. 마이크 사용 상태를 확인해 주세요.');
        }
        signal.throwIfAborted();
        if(host.context()!==context)throw Error('작업 화면이 바뀌어 녹음을 취소했습니다.');
        return host.interpret(audio,signal);
      }
      const text=await listenInBrowser(host,signal,ready);
      input.value=text;
      return parseCommand(text);
    });
  };
  const filters=['all','working','approval'];
  panel.querySelectorAll('.vc-filters button').forEach((button,i)=>{
    button.onclick=()=>run(()=>i===3?{action:'result'}:{action:'list',filter:filters[i]});
  });
  form.onsubmit=event=>{
    event.preventDefault();
    run(()=>parseCommand(input.value));
  };
  get('.vc-close').onclick=close;
  panel.oncancel=event=>{event.preventDefault();close();};
  panel.addEventListener('keydown',event=>event.stopPropagation());
  document.addEventListener('visibilitychange',background);
  window.addEventListener('pagehide',close);
  const catalog=host.rows();
  const currentById=new Map(catalog.map(row=>[row.id,row]));
  draw(memory.rows?.length?memory.rows.map(row=>currentById.get(row.id)??{...row,state:'확인 불가'}):catalog);
  status.textContent='“작업 중인 것만 보여줘” 또는 “지시 테스트 돌려줘”';
  controls();
  document.body.append(panel);
  panel.showModal();
  return close;
}
