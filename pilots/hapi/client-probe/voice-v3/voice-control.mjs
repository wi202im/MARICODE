// Voice panel, host API 3. Only the host handles credentials and model requests.
// Narrow an ambiguous target within this dialog. A different command replaces the pending intent.
export function chooseTarget(cmd,pending){
  if(!pending||cmd?.action!=='open'||!cmd.index)return cmd;
  const {query,filter,...intent}=pending;
  return {...intent,index:cmd.index};
}

export function resolveCommand(cmd,rows,displayed,current){
  if(!['list','open','result','changes','files','draft','delegate','compare'].includes(cmd?.action)){
    throw Error('대상과 원하는 작업을 다시 알려 주세요. 전송·승인은 대화 화면에서 직접 합니다.');
  }
  const byNumber=index=>{
    const target=displayed[index-1];
    if(!target)throw Error('표시된 목록에서 번호를 골라 주세요. 다음 항목은 ‘더 보기’로 확인할 수 있어요.');
    const row=rows.find(row=>row.id===target.id);
    if(!row)throw Error('그 순서의 대화를 확인할 수 없습니다. 목록을 다시 열어 주세요.');
    return row;
  };
  if(cmd.action==='compare'){
    const first=byNumber(cmd.index),second=byNumber(cmd.otherIndex);
    if(!current||first.id===second.id||[first.id,second.id].includes(current))throw Error('현재 대화를 제외하고 서로 다른 대화 두 개를 골라 주세요.');
    return {action:'compare',id:first.id,otherId:second.id};
  }
  const delegate=cmd.action==='delegate';
  if(delegate&&(!current||!cmd.index&&!cmd.query))throw Error('맡길 대화의 이름이나 번호를 알려 주세요.');
  let matches=rows;
  if(cmd.action==='open'&&cmd.filter==='approval'){
    matches=rows.filter(row=>row.state==='승인 필요');
  }else if(cmd.index!==undefined){
    matches=[byNumber(cmd.index)];
  }else if(cmd.query){
    const query=cmd.query.trim().toLowerCase();
    matches=rows.filter(row=>[row.title,row.project,row.engine].some(s=>s?.toLowerCase().includes(query)));
  }else if(cmd.action!=='list')matches=rows.filter(row=>row.id===current);
  if(cmd.action==='list'){
    const state={working:'작업 중',approval:'승인 필요'}[cmd.filter];
    const unknown=state?matches.filter(row=>['상태 확인 필요','확인 중'].includes(row.state)).length:0;
    return {action:'list',rows:state?matches.filter(row=>row.state===state):matches,...(unknown?{unknown}:{})};
  }
  if(delegate)matches=matches.filter(row=>row.id!==current);
  if(!matches.length)throw Error('대상을 찾을 수 없습니다. 대화 목록을 확인해 주세요.');
  if(matches.length>1)return {action:'list',rows:matches};
  const target={action:cmd.action,id:matches[0].id};
  if(cmd.action==='draft'||delegate){
    if(!cmd.text?.trim()||cmd.text.length>4000)throw Error('지시할 내용을 확인해 주세요.');
    target.text=cmd.text.trim();
  }
  return target;
}

// Only the very next attempt can complete an ambiguous command. Take it
// before starting recognition or interpretation, including failures and cancels.
export function beginVoiceTurn(memory){
  const pending=memory.pending;
  memory.pending=null;
  return (command,rows,current,report)=>{
    const request=chooseTarget(command,pending);
    if(request.action==='compare'&&!request.index){
      const pair=report?.rows??memory.rows;
      if(pair.length!==2)throw Error('목록에서 비교할 대화 두 개의 번호를 말해 주세요. 예를 들어 “1번과 3번 비교해 줘”라고 하세요.');
      return {target:resolveCommand({action:'compare',index:1,otherIndex:2},rows,pair,current)};
    }
    const target=request.action==='delegations'?{action:'list',...report}:resolveCommand(request,rows,memory.rows,current);
    if(target.action!=='list')return {target};
    if(!['list','delegations'].includes(request.action))memory.pending=request;
    // Freeze the order, but expose ordinals only as each page is rendered.
    const displayed=memory.rows=[];
    return {target,request,nextPage(){
      const page=target.rows.slice(displayed.length,displayed.length+6);
      displayed.push(...page);
      return page;
    }};
  };
}

export function voiceMode(info){
  if(!info.live)return null;
  if(info.provider==='codex')return {label:'ChatGPT'};
  if(info.provider==='agy')return {label:'Gemini'};
  throw Error('이 대화 엔진을 지원하지 않습니다. Mac 앱을 업데이트하세요.');
}


export function voiceReply(target,intent,title){
  const name='“'+title+'”';
  switch(target.action){
    case 'list': {
      const count=target.rows.length,unsure=target.unknown?' '+target.unknown+'개는 상태를 확인하지 못했어요.':'';
      if(intent.action==='delegations'){
        const label={replied:'답변이 온 대화',waiting:'답변을 기다리는 대화'}[intent.filter]??'작업을 맡긴 대화';
        const scope=target.partial?' 최근 메시지 200개에서만 답변을 찾았어요.':'';
        const status=target.unavailable?' 대기 상태는 확인하지 못했어요.':'';
        if(!count&&target.unavailable&&intent.filter==='waiting')return '대기 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.';
        return '현재 대화에서 '+label+(count?'가 '+count+'개 있어요.':'를 찾지 못했어요.')+scope+status;
      }
      const kind={approval:'승인이 필요한 대화',working:'작업 중인 대화'}[intent.filter]??'대화';
      if(!count)return (intent.query?'조건에 맞는 대화':kind)+'가 없어요.'+unsure;
      if(intent.action!=='list')return '어느 대화에서 진행할까요? 번호를 말하거나 목록에서 골라 주세요.';
      return (intent.query?'조건에 맞는 ': '')+kind+'가 '+count+'개 있어요.'+unsure;
    }
    case 'open':return name+' 대화를 열었어요.';
    case 'result':return name+'의 최근 답변이에요.';
    case 'files':return name+'의 파일 목록을 열었어요.';
    case 'changes':return name+'의 변경 내역을 열었어요.';
    case 'draft':return name+'에 초안을 넣었어요. 확인한 뒤 직접 보내 주세요.';
    case 'delegate':return name+'에 맡길 위임 초안을 현재 대화에 넣었어요. 작업 화면에서 확인하고 보내 주세요.';
    case 'compare':return '두 대화의 의견을 비교할 초안을 현재 대화에 넣었어요. 작업 화면에서 확인하고 보내 주세요.';
    default:throw Error('어떤 작업을 할지 다시 말씀해 주세요.');
  }
}

const paths={
  wave:'M3 10v4 M7.5 6v12 M12 3v18 M16.5 8v8 M21 10v4',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0Z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3',
  fold:'M5 9l7 7 7-7',
  close:'M6 6l12 12 M6 18 18 6',
  send:'M12 20V4 M5 11l7-7 7 7',
  chat:'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',
  work:'M3 12h4l3-8 4 16 3-8h4',
  approval:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M8 12l3 3 5-6',
  result:'M3 10l6-6v4h5a7 7 0 0 1 7 7v4c-2-4-5-5-9-5H9v3z',
  next:'M9 6l6 6-6 6'
};
function icon(name){
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
function element(tag,cls,text){
  const el=document.createElement(tag);
  el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
}

const shortcuts=[
  ['chat','전체 대화','대화 목록을 보여줘',{action:'list',filter:'all'}],
  ['work','작업 중','작업 중인 대화만 보여줘',{action:'list',filter:'working'}],
  ['approval','승인 대기','승인이 필요한 대화를 보여줘',{action:'list',filter:'approval'}],
  ['result','최근 답변','지금 대화의 최근 답변을 보여줘',{action:'result'}],
  ['chat','맡긴 작업','이 대화에서 맡긴 작업을 보여줘',{action:'delegations'}]
];

function dialog(){
  const panel=document.createElement('dialog');
  panel.id='voice-control';
  panel.setAttribute('aria-labelledby','voice-heading');
  panel.innerHTML=`
    <header>
      <span class="vc-mark">${icon('wave')}</span>
      <div><h2 id="voice-heading">AI 대화 모드</h2><small class="vc-engine"></small></div>
      <button class="vc-fold" aria-label="접고 작업 화면 보기" title="접고 작업 화면 보기">${icon('fold')}</button>
      <button class="vc-close" aria-label="대화 종료" title="대화 종료">${icon('close')}</button>
    </header>
    <div class="vc-content" tabindex="0" aria-label="대화 기록">
      <div class="vc-welcome">
        <div class="vc-art" aria-hidden="true"></div>
        <strong>무엇을 확인할까요?</strong>
        <p>“두 번째 대화에 코드 검토를 맡겨 줘.”<br>“맡긴 작업 중 답변 온 것만 보여 줘.”</p>
      </div>
      <div class="vc-log" role="log" aria-label="나와 마리코드의 대화" aria-live="polite"></div>
    </div>
    <footer>
      <div class="vc-context"><span></span><button class="vc-work" hidden>작업 화면 보기 ${icon('next')}</button></div>
      <div class="vc-filters"></div>
      <div class="vc-status" role="status" hidden></div>
      <div class="vc-record">
        <button class="vc-mic" aria-pressed="false">${icon('mic')}<span>말하기</span></button>
        <button class="vc-cancel" hidden>취소</button>
        <form>
          <input aria-label="텍스트 명령" placeholder="글자로 요청하기" autocomplete="off" maxlength="4000">
          <button aria-label="AI로 실행" title="AI로 실행">${icon('send')}</button>
        </form>
      </div>
      <small></small>
    </footer>`;
  const art=panel.querySelector('.vc-art');
  for(const height of [5,13,22,13,7,21,39,55,32,21,37,67,86,56,24,39,66,43,18,10,20,30,18,10,5]){
    const bar=document.createElement('i');
    bar.style.height=height+'px';
    art.append(bar);
  }
  return panel;
}

// The transcript belongs only to this window. It is never added to a coding
// session, included in a subsequent interpretation request, or saved on disk.
function transcript(panel){
  const area=panel.querySelector('.vc-content'),log=panel.querySelector('.vc-log');
  const welcome=panel.querySelector('.vc-welcome');
  function reveal(node){
    // Keep the beginning of a long answer readable, instead of jumping past it.
    const top=node.getBoundingClientRect().top-area.getBoundingClientRect().top+area.scrollTop;
    area.scrollTop=Math.max(0,Math.min(area.scrollHeight-area.clientHeight,top-12));
  }
  function begin(text,spoken){
    welcome.hidden=true;
    const row=element('div','vc-turn'),line=element('div','vc-utterance');
    const body=element('span','',text);
    if(spoken){
      row.classList.add('vc-listening');
      const state=element('div','vc-live','듣고 있어요');
      state.insertAdjacentHTML('afterbegin',icon('wave'));
      state.hidden=true;
      row.append(state);
      line.innerHTML=icon('mic');
    }
    line.setAttribute('aria-label',spoken?'내 음성':'내 요청');
    line.append(body);
    row.append(line);
    log.append(row);
    reveal(row);
    let reply;
    return {
      preview(value){
        const live=row.querySelector('.vc-live');
        if(live)live.hidden=false;
        body.textContent=value;
        area.scrollTop=area.scrollHeight;
      },
      send(value){
        row.classList.remove('vc-listening');
        row.querySelector('.vc-live')?.remove();
        body.textContent=value;
        const agent=element('div','vc-agent');
        agent.innerHTML=icon('wave')+'마리코드';
        reply=element('div','vc-response vc-thinking','확인하고 있어요…');
        row.append(agent,reply);
        reveal(reply);
      },
      answer(message,detail){
        reply.classList.remove('vc-thinking');
        reply.textContent=message;
        if(detail)reply.append(element('div','vc-answer',detail));
        reveal(reply);
        return reply;
      },
      stop(){
        row.querySelector('.vc-live')?.remove();
      },
      discard(){
        row.remove();
        welcome.hidden=!!log.childElementCount;
      }
    };
  }
  return {begin,reveal};
}

// Only the latest list accepts selections. Older cards remain readable but
// their numbers can never address a different, newer list.
function conversationList(rows,container,nextPage,choose){
  const list=element('section','vc-list');
  list.setAttribute('aria-label','대화 목록');
  const more=element('button','vc-more');
  let shown=0;
  function page(){
    for(const row of nextPage()){
      const index=++shown;
      const button=element('button','');
      button.append(element('span','',index),element('strong','',row.title),
        element('small','',[row.project,row.engine,row.state].filter(Boolean).join(' · ')));
      if(row.waiting||row.reply||row.ended){
        const stamp=Number.isFinite(row.at)?new Date(row.at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
        const status=[row.waiting?'답변 대기 중':'',row.ended?'답변 없이 종료':row.reply?'받은 답변':'',stamp].filter(Boolean);
        const detail=element('div','vc-outcome');
        detail.append(element('b','',status.join(' · ')));
        if(row.reply)detail.append(element('div','',row.reply));
        button.append(detail);
      }
      button.onclick=()=>choose(index,row);
      list.append(button);
    }
    more.hidden=shown===rows.length;
    more.textContent='더 보기 · '+(rows.length-shown)+'개 남음';
  }
  more.onclick=page;
  container.append(list,more);
  page();
  return ()=>{
    more.remove();
    list.setAttribute('aria-label','이전 대화 목록');
    list.classList.add('vc-retired');
    for(const item of list.children){
      item.disabled=true;
      item.onclick=null;
    }
  };
}

export function showVoice(host,info,memory={}){
  const live=voiceMode(info);
  if(!live)throw Error('AI 대화 모드가 꺼져 있습니다. 입력창의 마이크로 받아쓰기를 사용하세요.');
  // Some hosts expose dictation state on the composer mic.
  const dictating=()=>host.dictating?.()??(document.getElementById('voice-input')?.getAttribute('aria-pressed')==='true');
  if(dictating())throw Error('받아쓰기를 먼저 마쳐 주세요.');
  const panel=dialog(),log=transcript(panel);
  const get=selector=>panel.querySelector(selector);
  const status=get('.vc-status'),mic=get('.vc-mic'),micLabel=get('.vc-mic span');
  const form=get('form'),input=get('input'),discard=get('.vc-cancel'),work=get('.vc-work');
  const available=!!host.recognition;
  mic.hidden=!available;
  const disclosure=host.recognition==='native'?'Mac에서 음성을 글자로 바꿉니다. ':
    available?'브라우저가 음성을 외부 인식 서비스로 보낼 수 있습니다. ':'마이크를 사용할 수 없어 글자로 입력하세요. ';
  get('footer small').textContent=disclosure+'명령 문장을 '+live.label+'에 보내며 구독 사용량이 차감됩니다.'+
    (info.failed?' 화면 업데이트 확인 실패':'');
  let closed=false,turn=null,finishRecording,timer,tick,retireList,contextAtFold,scroll=0;
  const unsent=new Map();
  let commandOwner=host.current();
  memory.rows=[];
  memory.pending=null;
  function note(text=''){
    status.textContent=text;
    status.hidden=!text;
  }
  function context(){
    const id=host.current();
    if(id!==commandOwner){
      // Both early recognition and typed text belong to the selected session.
      const previous=input.value;
      if(previous)unsent.set(commandOwner,previous);
      input.value=unsent.get(id)??'';
      unsent.delete(id);
      commandOwner=id;
      memory.pending=null;
      work.hidden=true;
      if(input.value)note('이 대화에서 보내지 않은 명령을 불러왔어요. 내용을 확인해 주세요.');
      else if(previous)note('보내지 않은 명령은 원래 대화로 돌아가면 볼 수 있어요.');
    }
    const current=host.rows().find(r=>r.id===id);
    get('.vc-context span').textContent=current?'현재 대화 · '+current.title:'선택한 대화 없음';
  }
  function controls(){
    const listening=!!finishRecording,capped=info.remaining===0;
    for(const button of panel.querySelectorAll('.vc-filters button,.vc-fold,.vc-work,.vc-list:not(.vc-retired) button,.vc-more')){
      button.disabled=!!turn;
    }
    discard.hidden=!listening;
    form.hidden=!!turn?.recording;
    input.disabled=!!turn||capped;
    get('form button').disabled=!!turn||capped;
    mic.disabled=capped||!!turn&&!listening;
    mic.setAttribute('aria-pressed',String(listening));
    if(!listening)micLabel.textContent=turn?.recording?'준비 중…':'말하기';
    const count=Number.isInteger(info.remaining)?' · '+info.remaining+'회 남음':'';
    get('.vc-engine').textContent=live.label+' · '+info.idleMinutes+'분 미사용 시 종료'+count;
    if(capped)note('이번 실행의 명령 한도에 도달했어요.');
  }

  // Folding keeps a visible return control and leaves the workspace interactive.
  // Actual dismissal, backgrounding and expiry still destroy the whole session.
  const bar=element('div','');
  bar.id='voice-resume';
  bar.innerHTML='<button class="vc-return">'+icon('wave')+'<span role="status">AI 대화 이어가기</span></button><button class="vc-end" aria-label="대화 종료">'+icon('close')+'</button>';
  const launcher=document.getElementById('open-voice');
  function fold(){
    if(turn||!panel.open)return;
    contextAtFold=host.context();
    scroll=get('.vc-content').scrollTop;
    panel.close();
    bar.querySelector('.vc-return span').textContent='AI 대화 이어가기';
    if(launcher)launcher.hidden=true;
    document.body.prepend(bar);
    bar.querySelector('.vc-return').focus({preventScroll:true});
  }
  function restore(){
    if(closed||panel.open)return;
    if(dictating()){
      bar.querySelector('.vc-return span').textContent='받아쓰기를 마친 뒤 다시 눌러 주세요.';
      return;
    }
    if(contextAtFold!==host.context()){
      memory.pending=null;
      memory.rows=[];
      retireList?.();retireList=null;
      work.hidden=true;
      note('작업 화면에서 선택한 대화가 바뀌었어요.');
    }
    bar.remove();
    if(launcher)launcher.hidden=false;
    context();
    panel.showModal();
    get('.vc-content').scrollTop=scroll;
  }
  function clearTimers(){
    clearTimeout(timer);clearInterval(tick);
  }
  function cancel(){
    clearTimers();
    finishRecording=null;
    const active=turn;
    turn=null;
    active?.controller.abort();
  }
  function cancelRecording(message){
    turn?.line.discard();
    cancel();
    controls();
    note(message);
  }
  function close(){
    if(closed)return;
    closed=true;
    cancel();
    window.removeEventListener('pagehide',close);
    document.removeEventListener('visibilitychange',background);
    window.visualViewport?.removeEventListener('resize',resize);
    window.visualViewport?.removeEventListener('scroll',resize);
    memory.rows=[];
    memory.pending=null;
    unsent.clear();
    input.value='';
    bar.remove();
    if(launcher)launcher.hidden=false;
    panel.close();
    panel.remove();
    host.closed?.();
  }
  function background(){if(document.hidden)close();}
  function resize(){
    const view=window.visualViewport;
    if(!view)return;
    panel.classList.toggle('vc-short',view.height<480);
    panel.style.setProperty('--vc-height',view.height+'px');
    panel.style.setProperty('--vc-top',view.offsetTop+'px');
  }

  async function run(text,intent,spoken=false){
    if(turn||closed||!panel.open)return;
    if(!intent&&info.remaining===0)return;
    if(commandOwner!==host.current()){
      note('작업 화면에서 선택한 대화가 바뀌었어요. 대상을 확인해 주세요.');
      context();
      return;
    }
    const resolve=beginVoiceTurn(memory);
    const origin=host.context(),controller=new AbortController(),{signal}=controller;
    const line=log.begin(text,spoken);
    const active=turn={line,controller,recording:spoken};
    let submitted=false;
    note();
    controls();
    try{
      if(spoken){
        const result=await host.recognize(signal,stop=>{
          if(signal.aborted)return;
          const deadline=performance.now()+30000;
          line.preview('말씀해 주세요…');
          finishRecording=()=>{
            clearTimers();
            finishRecording=null;
            controls();
            line.stop();
            micLabel.textContent='인식 중…';
            stop();
          };
          timer=setTimeout(()=>cancelRecording('30초가 지나 명령을 보내지 않았어요.'),30000);
          controls();
          const remaining=()=>{micLabel.textContent='명령 마치기 · '+Math.max(0,Math.ceil((deadline-performance.now())/1000))+'초';};
          remaining();
          tick=setInterval(remaining,500);
        },partial=>{
          if(!signal.aborted&&partial)line.preview(partial);
        });
        signal.throwIfAborted();
        if(host.context()!==origin)throw Error('작업 화면이 바뀌어 명령을 취소했어요.');
        if(!result.confirmed){
          if(input.value)throw Error('입력한 글을 유지했어요. 음성 명령은 보내지 않았어요.');
          input.value=result.text;
          throw Error('인식이 먼저 끝났어요. 내용을 확인한 뒤 화살표를 눌러 보내세요.');
        }
        text=result.text;
        active.recording=false;
        controls();
      }
      line.send(text);
      submitted=true;
      if(!intent&&!spoken)input.value='';
      let command=intent??await host.interpretText(text,signal);
      signal.throwIfAborted();
      if(host.context()!==origin)throw Error('작업 화면이 바뀌었어요. 대상을 다시 확인해 주세요.');
      let report;
      if(command.action==='delegations'||command.action==='compare'&&!command.index&&!memory.rows.length){
        report=await host.delegated(command.action==='compare'?'replied':command.filter,signal);
        signal.throwIfAborted();
        if(host.context()!==origin)throw Error('대화가 바뀌었어요. 다시 확인해 주세요.');
        if(command.action==='compare'&&report.rows.length!==2)command={action:'delegations',filter:'replied'};
      }
      const rows=host.rows();
      const {target,request,nextPage}=resolve(command,rows,host.current(),report);
      if(target.action==='list'){
        retireList?.();
        retireList=null;
        const container=line.answer(voiceReply(target,request));
        if(target.rows.length){
          retireList=conversationList(target.rows,container,nextPage,(index,row)=>{
            run(index+'. '+row.title,{action:'open',index});
          });
          if(request.action==='delegations'){
            const help=element('small','vc-guide',target.rows.length>1?'번호를 눌러 대화 열기 · “1번과 2번 비교해 줘”':'번호를 눌러 대화 열기');
            container.append(help);
            const retire=retireList;
            retireList=()=>{retire();help.remove();};
          }
          log.reveal(container);
        }
        return;
      }
      const result=await host.open(target,signal);
      signal.throwIfAborted();
      const title=result?.title??rows.find(row=>row.id===target.id)?.title;
      context();
      work.hidden=false;
      line.answer(voiceReply(target,request,title),result?.text??target.text);
    }catch(error){
      if(signal.aborted)return;
      const message=error.message||'요청을 처리하지 못했어요. 연결을 확인해 주세요.';
      if(submitted){
        line.answer(message);
        context();
      }else{
        line.discard();
        note(message);
      }
    }finally{
      if(turn===active){cancel();controls();}
    }
  }

  for(const [symbol,label,text,intent] of shortcuts){
    const btn=element('button','');
    btn.innerHTML=icon(symbol)+label;
    btn.onclick=()=>run(text,intent);
    get('.vc-filters').append(btn);
  }
  mic.onclick=()=>finishRecording?finishRecording():run('마이크 준비 중…',null,true);
  discard.onclick=()=>cancelRecording('음성 입력을 취소했어요.');
  form.onsubmit=event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(!text||event.isComposing)return;
    input.blur();
    run(text);
  };
  get('.vc-close').onclick=bar.querySelector('.vc-end').onclick=close;
  work.onclick=get('.vc-fold').onclick=fold;
  bar.querySelector('.vc-return').onclick=restore;
  panel.oncancel=event=>{event.preventDefault();close();};
  panel.addEventListener('keydown',event=>event.stopPropagation());
  document.addEventListener('visibilitychange',background);
  window.addEventListener('pagehide',close);
  window.visualViewport?.addEventListener('resize',resize);
  window.visualViewport?.addEventListener('scroll',resize);
  resize();
  context();
  controls();
  document.body.append(panel);
  panel.showModal();
  return close;
}
