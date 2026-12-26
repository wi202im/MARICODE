// Voice panel, host API 2. Only the host handles credentials and model requests.
// Narrow an ambiguous target within this dialog. A different command replaces the pending intent.
export function chooseTarget(cmd,pending){
  if(!pending||cmd?.action!=='open'||!cmd.index)return cmd;
  const {query,...intent}=pending;
  return {...intent,index:cmd.index};
}

export function resolveCommand(cmd,rows,displayed,current){
  if(!['list','open','result','changes','files','draft'].includes(cmd?.action)){
    throw Error('대상과 원하는 작업을 다시 알려 주세요. 전송·승인은 대화 화면에서 직접 합니다.');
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

export function voiceMode(info){
  if(!info.live)return null;
  if(info.provider==='codex')return {label:'ChatGPT'};
  if(info.provider==='agy')return {label:'Gemini'};
  throw Error('이 대화 엔진을 지원하지 않습니다. Mac 앱을 업데이트하세요.');
}

export function showVoice(host,info,memory){
  const live=voiceMode(info);
  if(!live)throw Error('AI 대화 모드가 꺼져 있습니다. 입력창의 마이크로 받아쓰기를 사용하세요.');
  const panel=document.createElement('dialog');
  panel.id='voice-control';
  panel.setAttribute('aria-labelledby','voice-heading');
  panel.innerHTML=`
    <header><div><h2 id="voice-heading">AI 대화 모드</h2><small class="vc-engine"></small></div><button type="button" aria-label="닫기" class="vc-close">×</button></header>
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
      <form><input aria-label="텍스트 명령" placeholder="예) 두 번째 결과 보여줘" autocomplete="off" maxlength="4000"><button>AI로 실행</button></form>
      <small></small>
    </footer>`;
  const get=selector=>panel.querySelector(selector);
  const status=get('.vc-status'),scope=get('.vc-scope'),mic=get('.vc-mic'),answer=get('.vc-answer');
  const form=get('form'),input=get('input'),list=get('section');
  const available=!!host.recognition;
  const label='말하기';
  get('.vc-engine').textContent=live.label+' 구독 · '+info.idleMinutes+'분 미사용 시 종료';
  const disclosure=host.recognition==='native'?'Mac에서 음성을 글자로 바꿉니다. ':
    available?'브라우저가 음성을 외부 인식 서비스로 보낼 수 있습니다. ':'마이크를 사용할 수 없어 글자로 입력하세요. ';
  get('footer small').textContent=disclosure+'명령 문장을 '+live.label+'에 보내며 구독 사용량이 차감됩니다.'+
    (info.failed?' 화면 업데이트 확인 실패':'');
  const discard=get('.vc-cancel');
  let closed=false,turn=null,finishRecording,timer,tick,pending,recording=false;
  function clearTimers(){
    clearTimeout(timer);
    clearInterval(tick);
  }
  function controls(){
    const listening=!!finishRecording;
    for(const button of panel.querySelectorAll('section button,.vc-filters button,form button,input'))button.disabled=!!turn;
    discard.hidden=!recording||!finishRecording;
    const capped=info.remaining===0;
    if(capped&&!available)status.textContent='이번 실행의 명령 한도에 도달했습니다.';
    get('form button').disabled=capped||!!turn;
    mic.disabled=capped||!!turn&&!listening;
    mic.hidden=!available;
    const count=Number.isInteger(info.remaining)?' · '+info.remaining+'회 남음':'';
    mic.textContent=listening?'명령 마치기':capped?'명령 한도에 도달했습니다':label+count;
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
    if(closed)return;
    closed=true;
    cancel();
    window.removeEventListener('pagehide',close);
    document.removeEventListener('visibilitychange',background);
    panel.close();
    panel.remove();
    host.closed?.();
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
        status.textContent='이 대화에 이어서 지시할 수 있습니다. 작업 요청은 전송 전에 초안으로 보여 드립니다.';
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
        status.textContent='듣고 있습니다. 30초 안에 마치면 전송합니다.';
        finishRecording=()=>{
          clearTimers();
          finishRecording=null;
          controls();
          status.textContent='명령을 해석하고 있습니다…';
          stop();
        };
        timer=setTimeout(()=>discardRecording('30초가 지나 전송하지 않았습니다. 짧게 다시 말씀해 주세요.'),30000);
        controls();
        const tickLabel=()=>{mic.textContent='명령 마치기 · '+Math.max(0,Math.ceil((deadline-performance.now())/1000))+'초';};
        tickLabel();
        tick=setInterval(tickLabel,500);
      }
      const result=await host.recognize(signal,ready,text=>{
        if(!signal.aborted&&finishRecording)status.textContent=text.slice(-90)||'듣고 있습니다…';
      });
      signal.throwIfAborted();
      if(host.context()!==context)throw Error('작업 화면이 바뀌어 명령을 취소했습니다.');
      if(!result.confirmed){
        if(input.value)throw Error('입력한 글을 유지했습니다. 인식이 먼저 끝나 명령은 보내지 않았습니다.');
        input.value=result.text;
        throw Error('인식이 먼저 끝났습니다. 내용을 확인하고 ‘AI로 실행’을 누르세요.');
      }
      return host.interpretText(result.text,signal);
    });
  };
  const filters=['all','working','approval'];
  panel.querySelectorAll('.vc-filters button').forEach((button,i)=>{
    button.onclick=()=>run(()=>i===3?{action:'result'}:{action:'list',filter:filters[i]});
  });
  form.onsubmit=event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(!text||!host.interpretText||info.remaining===0)return;
    run(async signal=>{
      status.textContent='명령을 해석하고 있습니다…';
      const command=await host.interpretText(text,signal);
      if(!signal.aborted)input.value='';
      return command;
    });
  };
  get('.vc-close').onclick=close;
  panel.oncancel=event=>{event.preventDefault();close();};
  panel.addEventListener('keydown',event=>event.stopPropagation());
  document.addEventListener('visibilitychange',background);
  window.addEventListener('pagehide',close);
  const catalog=host.rows();
  const currentById=new Map(catalog.map(row=>[row.id,row]));
  draw(memory.rows?.length?memory.rows.map(row=>currentById.get(row.id)??{...row,state:'확인 불가'}):catalog);
  status.textContent='“지금 내 결정이 필요한 대화만 보여줘”';
  controls();
  document.body.append(panel);
  panel.showModal();
  return close;
}
