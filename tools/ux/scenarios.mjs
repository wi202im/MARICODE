// User tasks, written the way a person would try them. Each step names what the person wants;
// the runner records clicks, whether the screen visibly reacted, errors and a screenshot.
import {ids,sessionList} from './fake-hub.mjs';
// Send a normal Enter, letting the browser suppress the character if the picker handled the key.
async function composerEnter(ui){
 for(const type of ['keyDown','keyUp'])await ui.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})});
 await ui.wait(160);
}
// The pinned summary is a non-interactive visual copy; elementFromPoint intentionally sees through it.
async function expectPinnedPrompt(ui){
 const visible=await ui.evaluate("(()=>{const e=document.querySelector('.pinned-prompt'),s=document.getElementById('conversation-history');if(!e||e.hidden)return false;const r=e.getBoundingClientRect(),b=s.getBoundingClientRect();return getComputedStyle(e).display!=='none'&&r.width>20&&r.height>20&&r.height<140&&Math.abs(r.top-b.top)<2;})()");
 if(!visible)throw Error('상단 요약이 보이는 위치에 없음');return {changes:1};
}
async function voiceCommand(ui,words,intent){
 globalThis.uxVoice.intent=intent;
 await ui.evaluate("document.querySelector('#voice-control input').value="+JSON.stringify(words)+";true");
 await ui.click('#voice-control form button');
 await ui.wait(350);
}
export const scenarios=[
 {name:'세션 넘기기 · 대화 모드',remote:true,goal:'두 번째 대화에 말로 검토를 맡기고 실제 전송 전 초안을 확인한다',steps:[
  ['휴대폰에서 전체 대화 목록 열기',async ui=>{
   await globalThis.uxVoice.configure('codex');
   await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await ui.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.SpeechRecognition=class{start(){this.onstart();this.onresult({results:[[{transcript:'두 번째 대화에 코드 검토를 맡겨 줘'}]]});}stop(){this.onend();}abort(){}}"});
   await ui.goto(globalThis.uxVoice.remote+'/workspace');await ui.login();await ui.wait(900);
   await ui.click('#open-voice');await ui.click('.vc-filters button');
   await ui.expectVisible('.vc-list button:nth-child(2)');
  }],
  ['말로 위임 초안 생성',async ui=>{
   globalThis.uxVoice.intent={action:'delegate',index:2,text:'코드를 검토해 줘'};
   await ui.click('.vc-mic');await ui.click('.vc-mic');await ui.wait(400);
   if(!await ui.evaluate("document.querySelector('.vc-turn:last-child').textContent.includes('위임 초안')"))throw Error('위임 응답 누락');
  }],
  ['같은 대화에 이름표 유지, 작성 중인 내용 보호',async ui=>{
   const before=globalThis.uxHub.posted.length;
   await voiceCommand(ui,'3번한테 다시 맡겨 줘',{action:'delegate',index:3,text:'다시 검토해 줘'});
   await ui.click('.vc-work');await ui.expectVisible('.session-chip a');
   const draft=await ui.evaluate("document.getElementById('prompt').value");
   if(!draft.includes(ids.codex)||draft.includes(ids.busy)||!draft.includes('코드를 검토')||await ui.evaluate("document.getElementById('session-select').value")!==ids.claude||globalThis.uxHub.posted.length!==before)throw Error('대상 또는 초안 보호 실패');
   await ui.click('.vc-end');await globalThis.uxVoice.configure('');
  }]
 ]},
 {name:'세션 넘기기 · 결과 모음',remote:true,goal:'받은 답변만 모아 보고 두 대화에 대한 비교 요청을 직접 검토한다',steps:[
  ['위임 결과에서 실제 답변 확인',async ui=>{
   await globalThis.uxVoice.configure('codex');
   globalThis.uxExtra=[ids.codex,ids.busy].map((id,i)=>({session:ids.claude,id:'answer'+i,seq:80+i,localId:'ping-peer-result-'+i,createdAt:Date.now()+i,
    content:{role:'user',content:{type:'text',text:'Reply from peer [예전 이름](/sessions/'+id+'):\n\n검토 의견 '+(i+1)}}}));
   await ui.login();await ui.wait(950);await ui.click('#open-voice');await ui.click('맡긴 작업');
   await ui.expectVisible('.vc-list .vc-outcome');
   if(!await ui.evaluate("document.querySelectorAll('.vc-outcome').length===2&&document.querySelector('.vc-list').textContent.includes('검토 의견 2')"))throw Error('결과 카드 누락');
  }],
  ['답변만 선택, 내용은 해석 요청에서 제외',async ui=>{
   await voiceCommand(ui,'답변 온 것만 보여 줘',{action:'delegations',filter:'replied'});
   if(globalThis.uxVoice.transcript!=='답변 온 것만 보여 줘'||!await ui.evaluate("document.querySelectorAll('.vc-list:not(.vc-retired) .vc-outcome').length===2"))throw Error('답변 필터 또는 명령 분리 실패');
  }],
  ['번호 두 개로 비교 초안 작성',async ui=>{
   try{
    const before=globalThis.uxHub.posted.length;
    await voiceCommand(ui,'1번과 2번의 의견을 비교해 줘',{action:'compare',index:1,otherIndex:2});
    await ui.click('.vc-work');await ui.expectVisible('.session-chip a');
    const draft=await ui.evaluate("document.getElementById('prompt').value");
    if(!draft.includes(ids.codex)||!draft.includes(ids.busy)||!draft.includes('inspect_peer')||draft.includes('검토 의견')||globalThis.uxHub.posted.length!==before)throw Error('비교 초안 오류');
    await ui.click('.vc-end');
   }finally{globalThis.uxExtra=null;await globalThis.uxVoice.configure('');}
  }]
 ]},
 {name:'세션 넘기기 · 인계 목적',runner:true,goal:'코드 리뷰를 선택하면 해당 목적과 범위가 새 세션 초안으로 한 번만 전달된다',steps:[
  ['인계 목적을 코드 리뷰로 설정',async ui=>{
   const runner=globalThis.uxRunner;
   globalThis.uxHandoffs=[];
   runner.target=async()=>({project:globalThis.uxProject});
   runner.projects=async()=>[{key:'demo',label:'예시',path:globalThis.uxProject}];
   runner.task=async input=>{globalThis.uxHandoffs.push(input);return {state:'created',session:{id:ids.codex}};};
   await ui.login();await ui.wait(900);await ui.click('세션 동작');await ui.click('#menu-handoff');
   await ui.expectVisible('#handoff-purpose');
   if(!await ui.evaluate("(()=>{const e=document.getElementById('handoff-purpose');if(e.value!=='summary'||e.options.length!==5)return false;e.value='review';e.dispatchEvent(new Event('change'));return document.getElementById('handoff-preview').textContent.includes('수정하지');})()"))throw Error('목적 미리보기 누락');
  }],
  ['인계용 대화 생성 후 초안만 준비',async ui=>{
   try{
    const before=globalThis.uxHub.posted.length;
    await ui.evaluate("const prepare=document.getElementById('new-handoff');prepare.click();prepare.click();true");await ui.wait(1250);
    const draft=await ui.evaluate("document.getElementById('prompt').value");
    if(!draft.includes('코드 리뷰')||!draft.includes('src/file-viewer.mjs')||!draft.includes(ids.codex)||!draft.includes(ids.claude)||globalThis.uxHandoffs.length!==1||globalThis.uxHub.posted.length!==before)throw Error('인계 생성 횟수 또는 초안 오류');
   }finally{for(const key of ['target','projects','task'])delete globalThis.uxRunner[key];}
  }]
 ]},
 {name:'기능 업데이트 전 초안 보호',goal:'서버 버전이 바뀌어도 작성 중인 내용은 보관하며 빈 화면에서만 새 버전을 연다',session:ids.claude,remote:true,steps:[
  ['입력 전에는 전환 가능',async ui=>{
   if(!await ui.evaluate('window.maricodeCanUpdate()'))throw Error('빈 입력에서 전환이 차단됨');
   await ui.click('#prompt');
   await ui.type('보관할 입력');
  }],
  ['서버 변경을 확인하고 초안 유지',async ui=>{
   await ui.evaluate(`const originalFetch=window.fetch.bind(window);window.checks=0;window.writes=0;
    window.fetch=(path,opts)=>{
     if(path==='/manifest.webmanifest'){window.checks++;return Promise.resolve(new Response('',{headers:{'X-Maricode-Version':'5.0.1'}}));}
     if(opts?.method==='POST')window.writes++;
     return originalFetch(path,opts);
    };window.dispatchEvent(new Event('online'));true`);
   await ui.wait(350);
   if(!await ui.evaluate("window.checks===1&&!window.writes&&!window.maricodeCanUpdate()&&document.getElementById('prompt').value==='보관할 입력'"))throw Error('확인 또는 초안 보관 실패');
  }],
  ['초안을 비우면 새 작업 화면으로 이동',async ui=>{
   await ui.evaluate("document.getElementById('prompt').value='';window.dispatchEvent(new Event('online'));true");
   await ui.wait(1100);
   if(!await ui.evaluate("location.pathname==='/workspace'&&window.checks===undefined&&typeof window.maricodeCanUpdate==='function'"))throw Error('화면 전환 실패');
  }]
 ]},
 {name:'AI 대화 모드 · 재시작',goal:'확인 중에는 작업 화면과 받아쓰기를 제공하고 같은 구독 확인 후에만 버튼을 표시한다',steps:[
  ['Mac 재시작과 원격 구독 확인',async ui=>{
    const voice=globalThis.uxVoice,gate=Promise.withResolvers();
    const {opened,turns}=voice;
    if(await voice.configure('agy')!==200)throw Error('Gemini 활성화 실패');
    voice.pending=gate.promise;
    try{
      await voice.restart();
      await ui.goto(voice.local+'/setup#setup='+globalThis.uxSetupKey);
      await ui.click('#remote-voice summary');
      if(!await ui.evaluate("document.getElementById('voice-badge').textContent.includes('확인 중')&&document.getElementById('voice-provider').value==='agy'&&!document.getElementById('voice-disable').disabled"))throw Error('저장한 구독 확인 상태 누락');
      await ui.goto(voice.remote+'/workspace');
      await ui.login();await ui.expectVisible('#voice-input');
      if(await ui.evaluate("!!document.querySelector('#open-voice')"))throw Error('확인 중 버튼 노출');
      gate.resolve();
      await ui.wait(1600);
      await ui.expectVisible('#open-voice');
      if(opened!==voice.opened||turns!==voice.turns)throw Error('자동 세션 생성 또는 명령 전송');
    }finally{gate.resolve();voice.pending=null;await voice.configure('');}
  }],
  ['구독 확인 실패 후 저장한 설정 끄기',async ui=>{
    const voice=globalThis.uxVoice,gate=Promise.withResolvers();
    // Close the previous workspace stream before simulating a second Mac launch.
    await ui.goto('about:blank');
    if(await voice.configure('agy')!==200)throw Error('Gemini 활성화 실패');
    voice.pending=gate.promise;voice.reject=true;
    try{
      await voice.restart();
      await ui.goto(voice.local+'/setup#setup='+globalThis.uxSetupKey);
      await ui.click('#remote-voice summary');
      gate.resolve();await ui.wait(1500);
      if(!await ui.evaluate("document.getElementById('voice-setting-status').textContent.includes('Google 계정')&&!document.getElementById('voice-disable').disabled"))throw Error('구독 재확인 실패 안내 누락');
      await ui.click('#voice-disable');
      if(!await ui.evaluate("document.getElementById('voice-badge').textContent.includes('꺼짐')"))throw Error('저장한 구독 설정 해제 실패');
    }finally{gate.resolve();voice.pending=null;voice.reject=false;await voice.configure('');}
  }]
 ]},
 {name:'AI 대화 모드',goal:'구독 확인 전·거부·해제 시 받아쓰기만 남고, 확인된 동안만 명령을 처리한다',remote:true,steps:[
  ['켜기 전에는 입력창 마이크만 표시',async ui=>{
    await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await ui.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.confirm=()=>true;window.SpeechRecognition=class{
      start(){this.onstart();this.onresult({results:[[{transcript:'두 번째 거 열어'}]]});this.onend();}
      abort(){}
    }`});
    await ui.evaluate(`sessionStorage.setItem('hapi-trial-selected-session','${ids.claude}');true`);
    await ui.goto(globalThis.uxVoice.remote+'/workspace');
    await ui.login();
    await ui.wait(900);
    await ui.expectVisible('#voice-input');
    if(await ui.evaluate("!!document.querySelector('#open-voice,#voice-control')"))throw Error('활성화 전 AI 대화가 열림');
  }],
  ['구독 거부 후에도 받아쓰기는 대화를 옮기지 않고 글자만 입력',async ui=>{
    globalThis.uxVoice.reject=true;
    try{if(await globalThis.uxVoice.configure('agy')!==502)throw Error('구독 거부 실패');}
    finally{globalThis.uxVoice.reject=false;}
    await ui.evaluate("window.originalTitle=document.getElementById('title').textContent;document.getElementById('refresh-list').click();true");
    await ui.wait(450);
    await ui.click('#voice-input');
    if(!await ui.evaluate("!document.getElementById('open-voice')&&document.getElementById('title').textContent===originalTitle&&document.getElementById('prompt').value==='두 번째 거 열어'"))throw Error('받아쓰기 분리 실패');
  }],
  ['연결 확인 후 같은 화면에서 작업 중 목록 조회',async ui=>{
    if(await globalThis.uxVoice.configure('agy')!==200)throw Error('Gemini 활성화 실패');
    await ui.evaluate("document.getElementById('refresh-list').click();true");
    await ui.expectVisible('#open-voice');
    await ui.click('#open-voice');
    await ui.click('.vc-filters button:nth-child(2)');
    if(!await ui.evaluate("document.querySelectorAll('#voice-control section button').length===2"))throw Error('작업 상태 필터 실패');
  }],
  ['두 번째 거 열어',async ui=>{
    globalThis.uxVoice.intent={action:'open',index:2};
    await ui.evaluate("window.expectedTitle=document.querySelector('#voice-control section button:nth-child(2) strong').textContent;document.querySelector('#voice-control input').value='두 번째 거 열어';true");
    await ui.click('#voice-control form button');
    if(globalThis.uxVoice.provider!=='agy'||!await ui.evaluate("document.querySelector('.vc-turn:last-child .vc-response').textContent.includes(expectedTitle)&&document.getElementById('title').textContent.includes(expectedTitle)"))throw Error('선택 대상 불일치');
  }],
  ['새 대화 화면이 열려 있어도 요청한 대화가 앞에 보임',async ui=>{
    globalThis.uxVoice.intent={action:'result'};
    await ui.click('.vc-fold');
    await ui.evaluate("document.getElementById('new-task-panel').hidden=false;document.body.classList.add('creating-workspace');true");
    await ui.click('.vc-return');
    await ui.evaluate("document.querySelector('#voice-control input').value='최근 답변 보여 줘';true");
    await ui.click('#voice-control form button');
    await ui.wait(600);
    if(!await ui.evaluate("document.getElementById('new-task-panel').hidden&&!document.body.classList.contains('creating-workspace')"))throw Error('새 대화 화면이 대화를 덮음');
  }],
  ['지시 내용을 초안에 넣고 전송은 보류',async ui=>{
    const before=globalThis.uxHub.hits.length;
    globalThis.uxVoice.intent={action:'draft',text:'실패 원인 확인해 줘'};
    await ui.evaluate("document.querySelector('#voice-control input').value='지시 실패 원인 확인해 줘';true");
    await ui.click('#voice-control form button');
    if(globalThis.uxHub.hits.slice(before).some(call=>call.startsWith('POST ')&&!call.endsWith('/messages/queued-state'))||!await ui.evaluate("document.getElementById('prompt').value==='실패 원인 확인해 줘'"))throw Error('초안 확인 실패');
  }],
  ['작업 화면을 본 뒤 같은 대화창으로 복귀',async ui=>{
    const opened=globalThis.uxVoice.opened;
    if(!await ui.evaluate("document.querySelector('.vc-turn:last-child .vc-response').textContent.includes('초안')"))throw Error('초안 처리 결과 누락');
    await ui.click('.vc-work');
    await ui.expectVisible('#prompt');
    if(!await ui.evaluate("!document.querySelector('#voice-control').open&&document.getElementById('prompt').value==='실패 원인 확인해 줘'"))throw Error('작업 화면 전환 실패');
    await ui.click('#voice-resume .vc-return');
    if(globalThis.uxVoice.opened!==opened||!await ui.evaluate("document.querySelectorAll('.vc-turn').length===4&&document.querySelector('#voice-control').open"))throw Error('대화가 초기화됨');
  }],
  ['인식이 먼저 끝나면 작업 초안과 별개로 명령 입력란에서 검토',async ui=>{
    const turns=globalThis.uxVoice.turns;
    await ui.click('.vc-mic');
    if(globalThis.uxVoice.turns!==turns||!await ui.evaluate("document.querySelector('#voice-control input').value==='두 번째 거 열어'&&document.getElementById('prompt').value==='실패 원인 확인해 줘'&&document.querySelectorAll('.vc-turn').length===4&&!document.querySelector('.vc-status').hidden"))throw Error('자동 종료된 음성 처리 오류');
  }],
  ['접은 동안 대화를 바꾸면 검토 중인 명령을 원래 대화에만 보관',async ui=>{
    const turns=globalThis.uxVoice.turns;
    await ui.click('.vc-fold');
    await ui.evaluate(`window.changeVoiceSession=id=>{const s=document.getElementById('session-select');s.value=id;s.dispatchEvent(new Event('change'))};window.firstVoiceId=document.getElementById('session-select').value;changeVoiceSession('${ids.claude}');true`);
    await ui.wait(900);
    await ui.click('.vc-return');
    if(!await ui.evaluate("document.getElementById('session-select').value!==firstVoiceId&&!document.querySelector('#voice-control input').value"))throw Error('이전 명령이 다른 대화로 넘어감');
    await ui.click('#voice-control form button');
    if(globalThis.uxVoice.turns!==turns)throw Error('다른 대화로 명령 전송');
    await ui.click('.vc-fold');
    await ui.evaluate("changeVoiceSession(firstVoiceId);true");
    await ui.wait(900);
    await ui.click('.vc-return');
    if(!await ui.evaluate("document.querySelector('#voice-control input').value==='두 번째 거 열어'&&document.getElementById('prompt').value==='실패 원인 확인해 줘'"))throw Error('원래 대화의 명령 또는 초안 누락');
  }],
  ['작업 채팅에서 받아쓰는 동안에는 대화창 복귀 보류',async ui=>{
    await ui.click('.vc-fold');
    await ui.evaluate("SpeechRecognition.prototype.start=function(){this.onstart()};SpeechRecognition.prototype.stop=function(){this.onend()};true");
    await ui.click('#voice-input');
    await ui.click('.vc-return');
    if(!await ui.evaluate("!document.querySelector('#voice-control').open&&document.getElementById('voice-input').getAttribute('aria-pressed')==='true'&&document.querySelector('#voice-resume').textContent.includes('받아쓰기')"))throw Error('받아쓰기와 대화창 충돌');
    await ui.click('#voice-input');
    await ui.click('.vc-return');
    await ui.expectVisible('.vc-mic');
  }],
  ['Mac에서 모드를 끄면 녹음 중단과 패널 닫기, 기존 초안 보존',async ui=>{
    await ui.evaluate("SpeechRecognition.prototype.start=function(){this.onstart()};SpeechRecognition.prototype.abort=function(){window.ended=true};true");
    await ui.click('.vc-mic');
    await ui.expectVisible('.vc-cancel');
    if(await globalThis.uxVoice.configure('')!==200)throw Error('해제 실패');
    await ui.wait(650);
    if(!await ui.evaluate("window.ended&&!document.querySelector('#voice-control,#open-voice')&&document.getElementById('prompt').value==='실패 원인 확인해 줘'"))throw Error('해제 후 상태 오류');
    await ui.expectVisible('#voice-input');
  }]
 ]},
 ...[false,true].map(remote=>{
   const sentence='내가 있어야 다음으로 넘어갈 수 있는 애들만 추려 봐';
   let count;
   return {name:'AI 대화 모드 · 구독 · '+(remote?'모바일':'Mac'),goal:'키 없이 모의 음성 인식 결과를 Codex로 보내고 허용된 명령만 적용한다',steps:[
     ['Codex 선택 후 API 키 없이 구독 로그인 확인',async ui=>{
       await ui.goto(globalThis.uxVoice.local+'/setup#setup='+globalThis.uxSetupKey);
       await ui.click('#remote-voice summary');
       await ui.evaluate("const provider=document.getElementById('voice-provider');provider.value='codex';provider.dispatchEvent(new Event('change'));true");
       if(!await ui.evaluate("document.getElementById('voice-provider').value==='codex'&&!document.getElementById('voice-key')&&document.getElementById('voice-idle').value==='5'"))throw Error('기본 구독 화면 오류');
       await ui.evaluate("document.querySelector('#voice-limit').value=50;true");
       await ui.click('#voice-enable');
       if(!await ui.evaluate("document.getElementById('voice-badge').textContent.includes('Codex')&&!document.getElementById('voice-disable').disabled"))throw Error('구독 활성화 실패');
     }],
     ['음성 인식 중에는 AI로 보내지 않음',async ui=>{
       if(remote)await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
       const source=remote?`window.SpeechRecognition=class{
         start(){this.onstart();this.onresult({results:[[{transcript:'인식 중'}]]});this.onresult({results:[[{transcript:'${sentence}'}]]});}
         stop(){this.onend();}abort(){}
       }`:`window.webkit={messageHandlers:{maricode:{postMessage(msg){
         const [action,id]=msg.split(':');
         const send=(type,text)=>window.maricodeVoiceEvent({id,type,text});
         if(action==='voice-start'){send('ready');send('result','인식 중');send('result','${sentence}');}
         if(action==='voice-stop')send('end');
       }}}}`;
       await ui.send('Page.addScriptToEvaluateOnNewDocument',{source});
       await ui.goto((remote?globalThis.uxVoice.remote:globalThis.uxVoice.local)+'/workspace');
       await ui.login();
       await ui.wait(900);
       await ui.click('#open-voice');
       if(!await ui.evaluate("document.querySelector('.vc-engine').textContent.includes('5분')&&document.querySelector('#voice-control footer small').textContent.includes('구독 사용량')"))throw Error('자동 종료 또는 사용량 안내 누락');
       count=globalThis.uxVoice.turns;
       if(!await ui.evaluate("!!document.querySelector('#voice-control [role=log]')&&!document.querySelector('.vc-turn')"))throw Error('독립 대화창 누락');
     }],
     ['인식 중인 문장을 한 말풍선에서 갱신',async ui=>{
       await ui.click('.vc-mic');
       if(globalThis.uxVoice.turns!==count||!await ui.evaluate(`document.querySelector('.vc-listening .vc-utterance span').textContent==='${sentence}'&&document.querySelectorAll('.vc-turn').length===1`))throw Error('녹음 중 전송 또는 표시 실패');
     }],
     ['명령 마치기 후 모의 AI의 승인 대기 목록 응답을 적용',async ui=>{
       globalThis.uxVoice.intent={action:'list',filter:'approval'};
       await ui.click('.vc-mic');
       const result=globalThis.uxVoice;
       if(result.turns!==count+1||result.provider!=='codex'||result.transcript!==sentence)throw Error('구독 해석 요청 불일치');
       if(!await ui.evaluate("!document.querySelector('.vc-listening')&&document.querySelectorAll('.vc-turn').length===1&&document.querySelector('.vc-response').textContent.includes('승인')&&document.querySelectorAll('#voice-control section button').length>0&&[...document.querySelectorAll('#voice-control section small')].every(e=>e.textContent.includes('승인 필요'))&&!document.getElementById('prompt').value"))throw Error('승인 목록 표시 실패');
     }],
     ['승인 대기 목록의 두 번째 결과를 같은 세션에서 확인',async ui=>{
       const before=globalThis.uxVoice.opened;
       globalThis.uxVoice.intent={action:'result',index:2};
       await ui.evaluate("window.second=document.querySelector('#voice-control section button:nth-child(2) strong').textContent;document.querySelector('#voice-control input').value='그중 두 번째는 뭐라고 했어?';true");
       await ui.click('#voice-control form button');
       await ui.wait(500);
       if(globalThis.uxVoice.opened!==before||globalThis.uxVoice.turns!==count+2||!await ui.evaluate("document.querySelector('.vc-turn:last-child .vc-response').textContent.includes(second)&&document.querySelector('.vc-answer').textContent.length>0&&document.querySelectorAll('.vc-turn').length===2&&document.querySelectorAll('.vc-turn:first-child section button').length===2"))throw Error('두 번째 결과 확인 실패');
     }],
     ['같은 세션에서 후속 명령 해석',async ui=>{
       const before=globalThis.uxVoice.opened;
       globalThis.uxVoice.intent={action:'list',filter:'working'};
       await ui.evaluate("document.querySelector('#voice-control input').value='그럼 작업 중인 건?';true");
       await ui.click('#voice-control form button');
       if(globalThis.uxVoice.opened!==before||globalThis.uxVoice.turns!==count+3||!await ui.evaluate("document.querySelectorAll('.vc-turn:last-child section button').length===2&&document.querySelectorAll('.vc-turn:first-child section button:enabled').length===0&&!!document.querySelector('.vc-answer')"))throw Error('후속 명령 실패');
     }],
     ['취소한 음성은 기록과 구독 요청에 남기지 않음',async ui=>{
       await ui.click('.vc-mic');
       await ui.click('.vc-cancel');
       if(globalThis.uxVoice.turns!==count+3||!await ui.evaluate("document.querySelectorAll('.vc-turn').length===3&&!document.querySelector('#voice-control input').value"))throw Error('취소한 음성 잔류');
     }],
     ['닫고 다시 열면 이전 대화 기록이 없음',async ui=>{
       await ui.click('.vc-close');
       await ui.click('#open-voice');
       if(!await ui.evaluate("!!document.querySelector('#voice-control[open]')&&!document.querySelector('.vc-turn,.vc-answer')"))throw Error('종료한 대화 노출');
     }],
     ['작업 화면에서 대화를 작게 유지',async ui=>{
       await ui.click('.vc-fold');
       await ui.expectVisible('#voice-resume .vc-return');
       await ui.expectVisible('#voice-input');
       if(await ui.evaluate("document.querySelector('#voice-control').open||!document.querySelector('#open-voice').hidden"))throw Error('작업 화면에서 중복 대화 연결');
     }],
     ['구독 모드 해제 후 받아쓰기 보존',async ui=>{
       await globalThis.uxVoice.configure('');
       await ui.wait(600);
       if(globalThis.uxVoice.opened!==globalThis.uxVoice.closed||await ui.evaluate("!!document.querySelector('#open-voice,#voice-control,#voice-resume')"))throw Error('명령 화면 또는 세션이 남음');
       await ui.expectVisible('#voice-input');
     }]
   ]};
 }),
 {name:'공통 레이아웃과 패널 너비 조절',goal:'데스크톱 패널을 조절하고 모바일에서도 같은 제목과 패널 탐색을 유지한다',session:ids.claude,steps:[
  ['양쪽 패널을 열고 왼쪽 경계 드래그',async ui=>{await ui.click('#info-tab');const p=JSON.parse(await ui.evaluate("(()=>{const r=document.querySelector('.panel-resizer-left').getBoundingClientRect();return JSON.stringify({x:r.x+3,y:r.y+100});})()"));await ui.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});await ui.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+60,y:p.y,button:'left',buttons:1});await ui.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+60,y:p.y,button:'left',clickCount:1});if(!await ui.evaluate("document.getElementById('sidebar').getBoundingClientRect().width>=310"))throw Error('왼쪽 너비 변경 실패');return {changes:1};}],
  ['보이는 경계선 위와 양옆 3px에서 바로 잡힘',async ui=>{const miss=await ui.evaluate(`(()=>{const out=[];for(const [sel,edge] of [['#sidebar','right'],['#inspector','left']]){const b=document.querySelector(sel).getBoundingClientRect(),x=edge==='right'?b.right:b.left;for(const dx of [-3,0,3])if(!document.elementFromPoint(x+dx,b.top+b.height/2)?.closest('.panel-resizer'))out.push(sel+dx);}return out.join(',');})()`);if(miss)throw Error('못 잡는 위치: '+miss);return {changes:1};}],
  ['오른쪽 경계 키보드 조절',async ui=>{await ui.evaluate("document.querySelector('.panel-resizer-right').focus();true");await ui.send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft'});await ui.send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft'});if(!await ui.evaluate("document.getElementById('inspector').getBoundingClientRect().width>=330"))throw Error('오른쪽 너비 변경 실패');return {changes:1};}],
  ['오른쪽 경계 드래그',async ui=>{const p=JSON.parse(await ui.evaluate("(()=>{const r=document.querySelector('.panel-resizer-right').getBoundingClientRect();return JSON.stringify({x:r.x+3,y:r.y+140});})()"));await ui.send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',clickCount:1});await ui.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x-30,y:p.y,button:'left',buttons:1});await ui.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x-30,y:p.y,button:'left',clickCount:1});if(!await ui.evaluate("document.getElementById('inspector').getBoundingClientRect().width>=360"))throw Error('오른쪽 드래그 실패');return {changes:1};}],
  ['다시 열어 너비 복원',async ui=>{await ui.evaluate("location.reload();true");await ui.wait(800);await ui.login();await ui.wait(1200);await ui.click('#info-tab');if(!await ui.evaluate("document.getElementById('sidebar').getBoundingClientRect().width>=310&&document.getElementById('inspector').getBoundingClientRect().width>=330"))throw Error('너비 복원 실패');return {changes:1};}],
  ['좁은 데스크톱에서 대화 너비 확보',async ui=>{await ui.send('Emulation.setDeviceMetricsOverride',{width:800,height:880,deviceScaleFactor:1,mobile:false});await ui.wait(300);if(!await ui.evaluate("document.querySelector('.conversation').getBoundingClientRect().width>=319"))throw Error('대화 영역이 너무 좁음');return {changes:1};}],
  ['모바일 상세에서도 제목과 탐색 유지',async ui=>{await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await ui.wait(300);await ui.expectVisible('#open-nav');await ui.expectVisible('#info-tab');await ui.expectVisible('#back-chat');if(!await ui.evaluate("document.documentElement.scrollWidth<=innerWidth&&document.getElementById('inspector').getBoundingClientRect().width<=innerWidth"))throw Error('모바일 가로 넘침');return {changes:1};}],
  ['모바일 프로젝트와 대화로 돌아가기',async ui=>{await ui.click('#back-chat');await ui.click('#open-nav');await ui.expectVisible('#search');await ui.click('#close-nav');await ui.expectVisible('#prompt');return {changes:1};}],
  ['로컬 창에서도 조절 경계 유지',async ui=>{await ui.send('Emulation.setDeviceMetricsOverride',{width:1400,height:880,deviceScaleFactor:1,mobile:false});await ui.evaluate("document.body.classList.add('maricode-desktop');true");await ui.wait(300);await ui.expectVisible('.panel-resizer-left');return {changes:1};}]]},
 {name:'원격 앱을 다시 열어 같은 대화 읽기',goal:'기기 로그인을 유지한 새 창에서도 마지막 선택한 대화로 돌아온다',steps:[
  ['기기 로그인으로 작업 화면 열기',async ui=>{const {code}=globalThis.uxPairing.issue();await ui.evaluate(`location.href='/install#code=${code}';true`);await ui.wait(1500);await ui.click('#pair-open');await ui.wait(1500);if(!await ui.evaluate("document.getElementById('login').hidden&&!!localStorage.getItem('merry-device-login-v1')"))throw Error('기기 로그인 실패');return {changes:1};}],
  ['첫 번째가 아닌 대화 선택',async ui=>{await ui.evaluate(`(()=>{const s=document.getElementById('session-select');s.value=${JSON.stringify(ids.codex)};s.dispatchEvent(new Event('change'));return true;})()`);await ui.wait(1200);if(!await ui.evaluate(`document.getElementById('session-select').value===${JSON.stringify(ids.codex)}`))throw Error('대화 선택 실패');return {changes:1};}],
  ['앱 창이 사라진 상태로 다시 열기',async ui=>{await ui.evaluate("sessionStorage.clear();location.replace('/workspace');true");await ui.wait(2000);if(!await ui.evaluate(`document.getElementById('login').hidden&&document.getElementById('session-select').value===${JSON.stringify(ids.codex)}`))throw Error('다시 열 때 대상 대화가 변경됨');return {changes:1};}],
  ['재연결 후에도 같은 대화 유지',async ui=>{await ui.evaluate("document.dispatchEvent(new Event('visibilitychange'));true");await ui.wait(1200);if(!await ui.evaluate(`document.getElementById('session-select').value===${JSON.stringify(ids.codex)}`))throw Error('복귀 시 대상 변경');return {changes:1};}]]},
 {name:'연결하고 대화 열기',goal:'처음 화면에서 로그인하고 원하는 대화를 연다',steps:[
  ['토큰 입력칸 찾기',ui=>ui.click('#token')],['토큰 입력',ui=>ui.type('ux')],['연결 누르기',ui=>ui.click('연결')],
  ['목록에서 “파일 뷰어 탭 만들기” 열기',ui=>ui.click('파일 뷰어 탭 만들기')]]},
 {name:'긴 요청을 위에 고정해 읽기',goal:'긴 사용자 요청이 대화 위에 걸려도 스크롤 위치와 메시지 높이가 흔들리지 않는다',session:ids.claude,steps:[
  ['좁은 화면에서 긴 요청 읽기',async ui=>{await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});const touch=await ui.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});if(touch.error)throw Error('터치 에뮬레이션 실패');const version=await ui.send('Browser.getVersion');await ui.send('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 (Linux; Android 14; Test Device) AppleWebKit/537.36 (KHTML, like Gecko) '+version.result.product.replace('HeadlessChrome/','Chrome/')+' Mobile Safari/537.36',platform:'Android'});await ui.evaluate("(()=>{const s=document.getElementById('conversation-history'),b=s.querySelector('.bubble.user');b.querySelector(':scope > span').textContent=Array.from({length:24},(_,i)=>'긴 요청 '+i+' — 이 대화의 스크롤 위치가 유지되는지 확인합니다.').join('\\n');const tail=document.createElement('div');tail.style.height='2000px';document.getElementById('messages').append(tail);s.scrollTop=0;return true;})()");await ui.wait(300);return {changes:1};}],
  ['요청이 위에 걸리는 위치로 스크롤',async ui=>{await ui.evaluate("(()=>{const s=document.getElementById('conversation-history'),b=s.querySelector('.bubble.user');window.__stickyHeight=b.getBoundingClientRect().height;s.scrollTop+=b.getBoundingClientRect().top-s.getBoundingClientRect().top+2;return true;})()");return {changes:1};}],
  ['손을 떼면 대화가 안정적으로 유지됨',async ui=>{const result=await ui.evaluate("(async()=>{const s=document.getElementById('conversation-history'),b=s.querySelector('.bubble.user'),samples=[];for(let i=0;i<90;i++){await new Promise(requestAnimationFrame);samples.push({top:s.scrollTop,height:b.getBoundingClientRect().height,stuck:b.classList.contains('stuck')});}return JSON.stringify(samples);})()");const rows=JSON.parse(result).slice(10);const before=await ui.evaluate('window.__stickyHeight');if(Math.abs(rows.at(-1).height-before)>1)throw Error('고정할 때 원본 메시지 높이가 변경됨: '+before+' → '+rows.at(-1).height);const range=k=>Math.max(...rows.map(r=>r[k]))-Math.min(...rows.map(r=>r[k]));if(range('top')>1||range('height')>1)throw Error('스크롤/높이 흔들림: '+JSON.stringify({top:range('top'),height:range('height')}));return expectPinnedPrompt(ui);}],
  ['터치 관성 스크롤 뒤에도 고정 영역이 안정적',async ui=>{
   const point=JSON.parse(await ui.evaluate("(()=>{const s=document.getElementById('conversation-history'),r=s.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+Math.min(r.height/2,220),before:s.scrollTop});})()"));
   const gesture=await ui.send('Input.synthesizeScrollGesture',{x:point.x,y:point.y,yDistance:-180,gestureSourceType:'touch',preventFling:false,speed:600});if(gesture.error)throw Error('터치 스크롤 실패');await ui.wait(1500);
   const positions=JSON.parse(await ui.evaluate("(async()=>{const s=document.getElementById('conversation-history'),a=[];for(let i=0;i<60;i++){await new Promise(requestAnimationFrame);a.push(s.scrollTop);}return JSON.stringify(a);})()"));
   if(Math.abs(positions[0]-point.before)<10)throw Error('터치 스크롤이 실제 이동하지 않음');if(Math.max(...positions)-Math.min(...positions)>1)throw Error('관성 종료 후 스크롤 흔들림');return expectPinnedPrompt(ui);
  }],
  ['위로 돌아가면 원본만 표시',async ui=>{await ui.evaluate("document.getElementById('conversation-history').scrollTop=0;true");await ui.wait(300);if(!await ui.evaluate("document.querySelector('.pinned-prompt').hidden"))throw Error('상단에서 요약이 남음');return {changes:1};}],
  ['넓은 화면에서도 원본 높이를 유지',async ui=>{await ui.send('Emulation.setDeviceMetricsOverride',{width:1400,height:880,deviceScaleFactor:1,mobile:false});await ui.wait(300);const before=await ui.evaluate("document.querySelector('#messages .bubble.user').getBoundingClientRect().height");await ui.evaluate("(()=>{const s=document.getElementById('conversation-history'),b=s.querySelector('.bubble.user');s.scrollTop+=b.getBoundingClientRect().top-s.getBoundingClientRect().top+2;return true;})()");await ui.wait(500);if(Math.abs(before-await ui.evaluate("document.querySelector('#messages .bubble.user').getBoundingClientRect().height"))>1)throw Error('넓은 화면 높이 변경');return expectPinnedPrompt(ui);}]]},
 {name:'AI가 한 일 읽기',goal:'답변·생각·도구 활동을 펼쳐 무엇을 했는지 본다',session:ids.claude,steps:[
  ['“생각” 펼치기',ui=>ui.click('.reasoning-block summary')],['도구 활동 펼치기',ui=>ui.click('.activity-group summary')]]},
 {name:'바뀐 파일 확인',goal:'이번 작업에서 바뀐 파일의 diff를 보고 대화로 돌아온다',session:ids.claude,steps:[
  ['변경된 파일 카드에서 파일 누르기',ui=>ui.click('.changes-file')],['대화 탭으로 돌아가기',ui=>ui.click('.center-tab-main')],
  ['Git 전체 변경 보기',ui=>ui.click('Git 전체 변경')],['변경 내용 검토가 화면에 보임',ui=>ui.expectVisible('#git-review')],['Git 변경 파일 누르기',ui=>ui.click('.git-review-file')],['가운데 Git diff 탭이 열림',ui=>ui.expectVisible('.center-tab.active')]]},
 {name:'프로젝트 파일 열어 보기',goal:'오른쪽 파일에서 폴더를 펼쳐 코드와 문서를 열어 본다',session:ids.claude,steps:[
  ['오른쪽 패널 열기',ui=>ui.click('#info-tab')],['파일 탭',ui=>ui.click('#files-tab')],['src 폴더 펼치기',ui=>ui.click('vscode-tree-item[data-name="src"]')],
  ['app.mjs 열기',ui=>ui.click('vscode-tree-item[data-name="app.mjs"]')],['가운데에 파일 탭이 열림',ui=>ui.expectVisible('.center-tab.active')],['README.md 열기',ui=>ui.click('vscode-tree-item[data-name="README.md"]')],
  ['마크다운 원본 보기',ui=>ui.click('원본')],['탭 닫기',ui=>ui.click('.center-tab.active .center-tab-close')]]},
 {name:'이 Mac에서 파일 편집하기',goal:'.env를 열면 바로 편집기로 고쳐 저장하고, 그사이 바뀐 파일은 덮어쓰지 않는다',session:ids.claude,localFiles:true,steps:[
  ['.env 열기',async ui=>{await ui.click('#info-tab');await ui.click('#files-tab');return ui.click('vscode-tree-item[data-name=".env"]');}],
  ['바로 편집기로 열림',async ui=>{await ui.expectVisible('.file-editor .cm-content',4000);if(await ui.evaluate("document.activeElement?.closest?.('.cm-editor')!=null"))throw Error('열자마자 입력 포커스가 들어감');if(!await ui.evaluate("document.querySelector('.cm-editor .cm-line')?.textContent==='API_URL=http://localhost:3000'"))throw Error('편집기 내용 불일치');
   if(!await ui.evaluate("(()=>{const g=document.querySelector('.cm-gutters').getBoundingClientRect(),c=document.querySelector('.cm-content').getBoundingClientRect();return g.right<=c.left+1&&Math.abs(g.top-c.top)<4&&getComputedStyle(document.querySelector('.cm-editor')).backgroundColor!=='rgba(0, 0, 0, 0)';})()"))throw Error('편집기 스타일이 적용되지 않음');return {changes:1};}],
  ['값을 바꾸고 ⌘S로 저장',async ui=>{await ui.evaluate("(()=>{const l=[...document.querySelectorAll('.cm-line')].find(x=>x.textContent.startsWith('TOKEN='));const r=document.createRange();r.selectNodeContents(l);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);document.querySelector('.cm-content').focus();return true;})()");await ui.type('-new');await ui.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:4});await ui.send('Input.dispatchKeyEvent',{type:'keyUp',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:4});
   for(let i=0;i<20&&!/저장했습니다/.test(await ui.evaluate("document.querySelector('.file-edit-state')?.textContent??''"));i++)await ui.wait(150);
   const disk=await (await import('node:fs/promises')).readFile(globalThis.uxProject+'/.env','utf8');if(disk!=='API_URL=http://localhost:3000\r\nTOKEN=abc-new\r\n')throw Error('디스크 내용: '+JSON.stringify(disk));return {changes:1};}],
  ['다른 곳에서 바뀐 파일은 덮어쓰지 않음',async ui=>{const fs=await import('node:fs/promises');await fs.writeFile(globalThis.uxProject+'/.env','CHANGED=1\n');await ui.type('x');await ui.click('.file-pane-head button[title="저장 (⌘S)"]');
   for(let i=0;i<20&&!/다른 곳에서/.test(await ui.evaluate("document.querySelector('.file-edit-state.error')?.textContent??''"));i++)await ui.wait(150);
   if(await fs.readFile(globalThis.uxProject+'/.env','utf8')!=='CHANGED=1\n')throw Error('바뀐 파일을 덮어씀');await ui.expectVisible('.file-edit-state.error');return {changes:1};}],
  ['새로고침 전에 변경 버리기 확인',async ui=>{await ui.evaluate("window.confirm=()=>{window.__asked=(window.__asked??0)+1;return true;};true");await ui.click('.file-pane-head button[title="디스크의 최신 내용으로 다시 엽니다"]');if(await ui.evaluate("window.__asked")!==1)throw Error('변경 버리기 확인 없음');
   for(let i=0;i<20&&await ui.evaluate("document.querySelector('.cm-line')?.textContent")!=='CHANGED=1';i++)await ui.wait(150);if(await ui.evaluate("document.querySelector('.cm-line')?.textContent")!=='CHANGED=1')throw Error('최신 내용으로 다시 열리지 않음');return {changes:1};}]]},
 {name:'파일 보기가 아래 안내에 가리지 않음',goal:'파일을 열어도 아래 안내가 뜨지 않고, 다른 안내가 떠도 파일 화면 아래쪽(동영상 재생 바 자리)이 가려지지 않는다',session:ids.claude,steps:[
  ['README 열기',async ui=>{await ui.evaluate("document.getElementById('notice').textContent='';true");await ui.click('#info-tab');await ui.click('#files-tab');await ui.click('vscode-tree-item[data-name="README.md"]');await ui.wait(800);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('notice').textContent,document.querySelector('.file-pane-head .file-mode')?.textContent])"));if(r[0]!==''||!r[1])throw Error('안내/표시: '+JSON.stringify(r));return {changes:1};}],
  ['안내가 떠도 파일 화면 아래가 보임',async ui=>{await ui.evaluate("document.getElementById('notice').textContent='중지 요청을 확인하지 못했습니다. 상태를 다시 확인해 주세요.';true");await ui.wait(300);
   const r=JSON.parse(await ui.evaluate("(()=>{const n=document.getElementById('notice').getBoundingClientRect(),p=document.querySelector('.file-pane').getBoundingClientRect();return JSON.stringify([Math.round(p.bottom),Math.round(n.top)]);})()"));
   await ui.evaluate("document.getElementById('notice').textContent='';true");if(r[0]>r[1]+1)throw Error('파일 화면 아래가 안내에 가려짐: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'답변 속 경로 열기',goal:'AI 답변에 적힌 파일과 폴더를 눌러 바로 연다',session:ids.claude,steps:[
  ['답변의 파일 경로 누르기',ui=>ui.click('a[data-path="src/file-viewer.mjs"]')],['가운데에 파일 탭이 열림',ui=>ui.expectVisible('.center-tab.active')],
  ['대화 탭으로 돌아가기',ui=>ui.click('.center-tab-main')],['답변의 폴더 경로 누르기',ui=>ui.click('a[data-path="docs/"]')],['파일 트리에서 폴더가 펼쳐짐',ui=>ui.expectVisible('vscode-tree-item[data-name="viewer.md"]')]]},
 {name:'작업 중에 끼어들기',goal:'작업 중인 Claude를 멈추고 대기 메시지를 바로 보낸다',session:ids.busy,steps:[
  ['중지하고 바로 보내기',ui=>ui.click('중지하고 바로 보내기')]]},
 {name:'Gemini 작업 중에 끼어들기',goal:'작업 중인 Gemini (Antigravity)에 대기 메시지를 지금 반영으로 끼워 넣고, 중지하고 바로 보내기도 함께 제공한다',session:ids.agyBusy,steps:[
  ['지금 반영과 중지하고 바로 보내기가 함께 보임',async ui=>{await ui.expectVisible('.queue-bar');
   const labels=JSON.parse(await ui.evaluate("JSON.stringify([...document.querySelectorAll('.queue-bar button')].map(b=>b.textContent))"));
   if(!labels.includes('지금 반영')||!labels.includes('중지하고 바로 보내기'))throw Error('버튼 누락: '+JSON.stringify(labels));return {changes:1};}],
  ['지금 반영 누르기',ui=>ui.click('지금 반영')],
  ['대기 표시가 사라지고 반영 안내가 뜸',async ui=>{await ui.wait(800);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.querySelectorAll('.queue-bar').length,document.getElementById('notice')?.textContent??''])"));
   if(r[0]!==0||!r[1].includes('진행 중인 작업에 메시지를 반영했습니다'))throw Error('반영 결과: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'작업 중인 AI 다루기',goal:'작업 중인 대화에서 대기 메시지를 취소하고 작업을 중지한다',session:ids.busy,steps:[
  ['대기 메시지 취소',ui=>ui.click('.queue-bar button')],['중지 버튼',ui=>ui.click('#stop')]]},
 {name:'QR 링크로 설치하고 로그인',goal:'휴대폰으로 QR을 찍어 설치 안내를 보고, 코드가 채워진 로그인 화면으로 간다',steps:[
  ['QR 링크 열기',async ui=>{const {code}=globalThis.uxPairing.issue();await ui.evaluate(`location.href='/install#code=${code}';true`);await ui.wait(1500);return {changes:1};}],
  ['Chrome에서는 바로 로그인되고 코드는 주소에서 빠짐',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('pair-status')?.textContent,location.hash,!!localStorage.getItem('merry-device-login-v1')])"));if(!r[0].includes('로그인했습니다')||r[1]!==''||!r[2])throw Error('상태: '+JSON.stringify(r));return {changes:1};}],
  ['작업 화면 열기',ui=>ui.click('#pair-open')],
  ['로그인된 작업 화면',async ui=>{await ui.wait(1500);if(!await ui.evaluate("document.getElementById('login')?.hidden===true"))throw Error('로그인 화면이 남음');return {changes:1};}],
  ['4시간이 다 되어 가면 다시 열 때 자동 갱신',async ui=>{const before=await ui.evaluate("(()=>{const k='merry-device-login-v1',s=JSON.parse(localStorage.getItem(k));s.expires=Math.floor(Date.now()/1000)+60;localStorage.setItem(k,JSON.stringify(s));return s.refresh.secret;})()");
   await ui.evaluate("location.reload();true");await ui.wait(2500);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([JSON.parse(localStorage.getItem('merry-device-login-v1'))?.refresh?.secret,document.getElementById('login')?.hidden])"));
   if(!r[0]||r[0]===before||r[1]!==true)throw Error('갱신 안 됨: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'iPhone에서 QR 열기',goal:'iPhone은 설치 앱이 저장소를 따로 쓰므로 코드를 아껴 두고 홈 화면 추가를 안내한다',steps:[
  ['iPhone Safari로 QR 링크 열기',async ui=>{await ui.send('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
   const {code}=globalThis.uxPairing.issue();globalThis.uxIphoneCode=code;await ui.evaluate(`location.href='/install#code=${code}';true`);await ui.wait(1500);return {changes:1};}],
  ['홈 화면 추가 안내, 코드는 쓰지 않음',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('pair-status')?.textContent,document.getElementById('pair-open')?.getAttribute('href'),location.hash])"));
   if(!r[0].includes('홈 화면에 추가')||r[1]!=='/workspace#code='+globalThis.uxIphoneCode||r[2]!==''||!globalThis.uxPairing.status.active)throw Error('상태: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'로그인 유지 기기 끊기',goal:'서버 Mac에서 로그인 유지 중인 기기를 보고 끊는다',session:ids.claude,steps:[
  ['다른 기기 연결 코드 열기',async ui=>{const exp=Math.floor(Date.now()/1000)+3600;await globalThis.uxDeviceLogins.register('예시 휴대폰',`x.${Buffer.from(JSON.stringify({exp})).toString('base64url')}.x`);return ui.click('#pairing-open');}],['기기 목록에 휴대폰이 보임',ui=>ui.expectVisible('#pairing-devices button')],
  ['끊기',async ui=>{globalThis.uxDevicesBefore=await ui.evaluate("document.querySelectorAll('#pairing-devices button').length");return ui.click('#pairing-devices button');}],['끊은 기기가 목록에서 빠짐',async ui=>{await ui.wait(800);const n=await ui.evaluate("document.querySelectorAll('#pairing-devices button').length");if(n!==globalThis.uxDevicesBefore-1)throw Error(`기기 수 ${globalThis.uxDevicesBefore} → ${n}`);return {changes:1};}]]},
 {name:'컴퓨터 설정 보기',goal:'이 Mac 설정에서 작업 방식을 보고 다른 기기 접속을 켤 곳을 찾는다',steps:[
  ['키 없이 연 설정 화면은 아무것도 읽지 않음',async ui=>{await ui.evaluate("location.href='/setup';true");await ui.wait(1500);const t=await ui.evaluate("document.getElementById('status')?.textContent??''");if(!/Mac 앱 메뉴/.test(t))throw Error('안내 없음: '+t);if(await ui.evaluate("!!document.getElementById('server').checked"))throw Error('설정을 읽음');return {changes:1};}],
  ['Mac 앱처럼 키를 붙여 설정 화면 열기',async ui=>{await ui.evaluate(`location.replace('/setup#setup=${globalThis.uxSetupKey}');location.reload();true`);await ui.wait(1500);if(await ui.evaluate("location.hash")!=='')throw Error('주소에 키가 남음');if(!/설정 버전/.test(await ui.evaluate("document.getElementById('summary')?.textContent??''")))throw Error('설정을 읽지 못함');return {changes:1};}],
  ['역할 선택 없이 다른 기기 접속 체크만 보임',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([!!document.getElementById('server'),!!document.getElementById('local'),!!document.getElementById('remote'),[...document.querySelectorAll('a')].some(a=>a.getAttribute('href')==='/connections')])"));
   if(JSON.stringify(r)!=='[true,false,false,false]')throw Error('상태: '+JSON.stringify(r));return {changes:1};}],
  ['다른 기기 접속 허용 바꾸기',async ui=>{globalThis.uxServerBefore=await ui.evaluate("document.getElementById('server').checked");return ui.click('#server');}],
  ['상태가 바뀌고 안내가 따라감',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('server').checked,document.getElementById('impact').textContent])"));
   if(r[0]===globalThis.uxServerBefore||r[1].includes('접속 허용')!==r[0])throw Error('상태: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'Mac 앱에서 다른 기기 연결',goal:'다른 기기 연결 창 한 곳에서 주소·HTTPS 전달·QR을 진행한다',session:ids.claude,steps:[
  ['Mac 앱 연결 통로로 다시 열기',async ui=>{await ui.send('Page.addScriptToEvaluateOnNewDocument',{source:"window.webkit={messageHandlers:{maricode:{postMessage:m=>{(window.__posted??=[]).push(m)}}}};"});await ui.evaluate("location.reload();true");await ui.wait(1500);await ui.login();await ui.wait(1500);return {changes:1};}],
  ['접속 허용을 끈 상태로 작업 화면 열기',async ui=>{await ui.evaluate("(async()=>{const s=await(await fetch('/api/environment',{headers:{'x-setup-nonce':"+JSON.stringify(globalThis.uxSetupKey)+"}})).json();const r=await fetch('/api/environment',{method:'POST',headers:{'content-type':'application/json','x-setup-nonce':"+JSON.stringify(globalThis.uxSetupKey)+"},body:JSON.stringify({revision:s.revision,roles:{local:true,server:false,remote:false}})});if(!r.ok)throw Error('설정 저장 실패');location.reload();})()");await ui.wait(1500);await ui.login();await ui.wait(1500);if(!await ui.evaluate("document.getElementById('pairing-open').hidden"))throw Error('접속 꺼짐 미반영');return {changes:1};}],
  ['설정에서 접속 허용 후 기존 작업 화면 유지',async ui=>{await ui.evaluate("(async()=>{const s=await(await fetch('/api/environment',{headers:{'x-setup-nonce':"+JSON.stringify(globalThis.uxSetupKey)+"}})).json();const r=await fetch('/api/environment',{method:'POST',headers:{'content-type':'application/json','x-setup-nonce':"+JSON.stringify(globalThis.uxSetupKey)+"},body:JSON.stringify({revision:s.revision,roles:{local:true,server:true,remote:false}})});if(!r.ok)throw Error('설정 저장 실패');})()");return {changes:1};}],
  ['메뉴의 다른 기기 연결 (앱이 창을 엶)',async ui=>{await ui.evaluate("window.maricodeOpenPairing();true");await ui.wait(1500);if(!await ui.evaluate("document.getElementById('pairing-dialog').open&&(window.__posted??[]).includes('remote-state')"))throw Error('창이 열리지 않았거나 상태 요청 없음');return {changes:1};}],
  ['전달 준비 전에는 QR을 보내지 않음',async ui=>{const posted=await ui.evaluate("JSON.stringify(window.__posted)");if(!posted.includes('pairing-prepare:')||posted.includes('pairing-qr:'))throw Error('준비 전 QR 또는 준비 요청 없음');return {changes:1};}],
  ['준비 실패는 안내하고 QR은 보내지 않음',async ui=>{await ui.evaluate("window.maricodePairingReady(window.__posted.filter(x=>x.startsWith('pairing-prepare:')).at(-1).slice(16),false);true");if(!await ui.evaluate("document.getElementById('pairing-expiry').textContent.includes('준비하지 못했습니다')"))throw Error('실패 안내 없음');return {changes:1};}],
  ['QR 준비 다시 요청',ui=>ui.click('#pairing-qr')],
  ['이전 요청의 늦은 성공은 무시',async ui=>{await ui.evaluate("window.maricodePairingReady(window.__posted.filter(x=>x.startsWith('pairing-prepare:'))[0].slice(16),true);true");if(await ui.evaluate("window.__posted.some(x=>x.startsWith('pairing-qr:'))"))throw Error('이전 요청으로 QR 표시');return {changes:1};}],
  ['앱이 주소·전달 완료를 알려 줌',async ui=>{await ui.evaluate("window.maricodeRemoteState({address:'https://mini.tail1a2b.ts.net',forwarding:true,canStart:false});window.maricodePairingReady(window.__posted.filter(x=>x.startsWith('pairing-prepare:')).at(-1).slice(16),true);true");await ui.wait(1000);const posted=await ui.evaluate("JSON.stringify(window.__posted)");if(!/pairing-qr:[A-Z0-9]{4}-[A-Z0-9]{4}/.test(posted))throw Error('준비 후 QR 요청 없음');return {changes:1};}],
  ['닫힌 창에는 늦은 성공으로 QR을 열지 않음',async ui=>{await ui.click('#pairing-qr');await ui.click('#pairing-close');const before=await ui.evaluate("window.__posted.filter(x=>x.startsWith('pairing-qr:')).length");await ui.evaluate("window.maricodePairingReady(window.__posted.filter(x=>x.startsWith('pairing-prepare:')).at(-1).slice(16),true);true");await ui.wait(300);if(before!==await ui.evaluate("window.__posted.filter(x=>x.startsWith('pairing-qr:')).length"))throw Error('닫은 뒤 QR 요청');return {changes:1};}]]},
 {name:'다른 대화의 작업 완료 알아채기',goal:'보고 있지 않던 대화의 작업이 끝나면 사이드바에서 바로 알고, 열면 표시가 사라진다',session:ids.claude,steps:[
  ['목록 새로고침',async ui=>{globalThis.uxBusyThinking=true;await ui.click('#refresh-list');await ui.wait(1500);return {changes:1};}],
  ['다른 대화의 작업이 끝남',async ui=>{globalThis.uxBusyThinking=false;await ui.click('#refresh-list');await ui.wait(2000);
   const r=JSON.parse(await ui.evaluate(`JSON.stringify((()=>{const b=document.querySelector('.task[data-session-id="${ids.busy}"]');return [b?.querySelector('small')?.textContent,b?.querySelector('.task-dot')?.className];})())`));
   if(!r[0]?.includes('작업 완료')||!r[1]?.includes('done'))throw Error('줄 상태: '+JSON.stringify(r));return {changes:1};}],
  ['그 대화 열기',ui=>ui.click(`.task[data-session-id="${ids.busy}"]`)],
  ['열면 완료 표시가 사라짐',async ui=>{await ui.wait(1500);const t=await ui.evaluate(`document.querySelector('.task[data-session-id="${ids.busy}"] small')?.textContent`);globalThis.uxBusyThinking=true;if(t?.includes('작업 완료'))throw Error('남은 표시: '+t);return {changes:1};}]]},
 {name:'처리할 대화로 바로 가기',goal:'⌘K에서 승인이 필요한 대화를 먼저 보고, 열자마자 입력할 수 있다',session:ids.claude,steps:[
  ['⌘K',async ui=>{await ui.wait(1500);return ui.key('k',4);}],
  ['승인 필요한 대화가 대화 중 맨 위',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([...document.querySelectorAll('#palette-list .palette-option')].map(o=>[o.querySelector('.palette-label')?.textContent,o.querySelector('.palette-detail')?.textContent??'',o.querySelector('.palette-group')?.textContent]).filter(x=>x[2]==='대화'))"));
   if(r[0]?.[0]!=='배포 방식 정하기'||!r[0][1].includes('승인 필요'))throw Error('대화 순서: '+JSON.stringify(r.slice(0,2)));return {changes:1};}],
  ['“결제” 입력 후 Enter로 열기',async ui=>{await ui.type('결제');return ui.key('Enter');}],
  ['입력창에 바로 포커스',async ui=>{await ui.wait(800);if(await ui.evaluate("document.activeElement?.id")!=='prompt')throw Error('포커스: '+await ui.evaluate("document.activeElement?.id||document.activeElement?.tagName"));return {changes:1};}]]},
 {name:'사이드바 검색으로 바로 열기',goal:'검색어를 치고 Enter로 첫 결과를 열고, Esc로 검색을 지운다',session:ids.claude,steps:[
  ['검색칸 누르기',ui=>ui.click('#search')],['“릴리스” 입력',ui=>ui.type('릴리스')],['Enter로 열기',ui=>ui.key('Enter')],
  ['그 대화가 열림',async ui=>{await ui.wait(1200);const t=await ui.evaluate("document.querySelector('.task[aria-current=\"true\"] strong')?.textContent");if(!t?.includes('릴리스 노트 정리'))throw Error('열린 대화: '+t);return {changes:1};}],
  ['검색칸에서 Esc',async ui=>{await ui.click('#search');return ui.key('Escape');}],
  ['검색이 지워짐',async ui=>{if(await ui.evaluate("document.getElementById('search').value"))throw Error('검색어가 남음');if(!(await ui.evaluate("document.getElementById('keyboard-hint').textContent")).includes('K 명령'))throw Error('⌘K 안내 없음');return {changes:1};}]]},
 {name:'마이크와 보내기',goal:'마이크는 보내기 옆에 늘 있고, 보낼 내용이 생기면 보내기가 선명해진다',session:ids.codex,steps:[
  ['비어 있을 때',async ui=>{await ui.wait(1200);const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('voice-input')?.nextElementSibling?.id,getComputedStyle(document.getElementById('send')).opacity])"));
   if(r[0]!=='send'||Number(r[1])>0.5)throw Error('마이크 옆/보내기 흐림: '+JSON.stringify(r));return {changes:1};}],
  ['입력창에 쓰기',async ui=>{await ui.click('#prompt');return ui.type('README 정리해줘');}],
  ['보내기 선명, 마이크 그대로',async ui=>{const r=JSON.parse(await ui.evaluate("JSON.stringify([getComputedStyle(document.getElementById('send')).opacity,!!document.getElementById('voice-input')?.offsetParent])"));
   if(Number(r[0])<0.9||!r[1])throw Error('상태: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'프로젝트 밖을 가리키는 링크 폴더 보기',goal:'프로젝트 안 링크가 밖 폴더를 가리켜도 펼쳐 읽고 이 Mac에서 저장한다',session:ids.claude,localFiles:true,steps:[
  ['밖 폴더를 가리키는 링크 펼치기',async ui=>{const fs=await import('node:fs/promises'),outside=globalThis.uxProject+'/../outside-notes';await fs.mkdir(outside,{recursive:true});await fs.writeFile(outside+'/note.txt','linked note\n');await fs.symlink('../outside-notes',globalThis.uxProject+'/linked');
   await ui.click('#info-tab');await ui.click('#files-tab');return ui.click('vscode-tree-item[data-name="linked"]');}],
  ['링크 안의 파일이 보이고 열림',async ui=>{await ui.expectVisible('vscode-tree-item[data-name="note.txt"]',3000);await ui.click('vscode-tree-item[data-name="note.txt"]');await ui.expectVisible('.file-editor .cm-content',4000);
   if(!await ui.evaluate("document.querySelector('.cm-editor .cm-line')?.textContent==='linked note'"))throw Error('링크 파일 내용 불일치');return {changes:1};}],
  ['고쳐서 저장하면 링크 대상에 반영',async ui=>{const fs=await import('node:fs/promises'),file=globalThis.uxProject+'/../outside-notes/note.txt';await ui.evaluate("document.querySelector('.cm-content').focus();true");await ui.type('x');await ui.click('.file-pane-head button[title="저장 (⌘S)"]');
   for(let i=0;i<20&&!/저장했습니다/.test(await ui.evaluate("document.querySelector('.file-edit-state')?.textContent??''"));i++)await ui.wait(150);
   const disk=await fs.readFile(file,'utf8'),link=(await fs.lstat(globalThis.uxProject+'/linked')).isSymbolicLink();
   await fs.rm(globalThis.uxProject+'/linked',{force:true});await fs.rm(globalThis.uxProject+'/../outside-notes',{recursive:true,force:true});
   if(disk!=='xlinked note\n')throw Error('디스크 내용: '+JSON.stringify(disk));if(!link)throw Error('링크가 사라짐');return {changes:1};}]]},
 {name:'파일 탭을 열면 새로 읽기',goal:'AI가 새로 만든 파일이 파일 탭을 다시 열 때 바로 보인다',session:ids.claude,steps:[
  ['파일 탭 열기',async ui=>{await ui.click('#info-tab');return ui.click('#files-tab');}],
  ['그사이 새 파일이 생김',async ui=>{await (await import('node:fs/promises')).writeFile(globalThis.uxProject+'/NEW-NOTES.md','# 새 파일\n');return ui.click('#session-info-tab');}],
  ['파일 탭 다시 열기',ui=>ui.click('#files-tab')],
  ['새 파일이 보임',async ui=>{await ui.expectVisible('vscode-tree-item[data-name="NEW-NOTES.md"]',3000);await (await import('node:fs/promises')).rm(globalThis.uxProject+'/NEW-NOTES.md',{force:true});return {changes:1};}],
  ['새로고침 아이콘으로 다시 읽기',async ui=>{await (await import('node:fs/promises')).writeFile(globalThis.uxProject+'/ICON-NOTES.md','# 아이콘\n');await ui.click('파일 목록 새로고침');await ui.expectVisible('vscode-tree-item[data-name="ICON-NOTES.md"]',3000);await (await import('node:fs/promises')).rm(globalThis.uxProject+'/ICON-NOTES.md',{force:true});return {changes:1};}]]},
 {name:'AI 질문에 답하기',goal:'AI가 물은 질문에 답하지 않고 거절을 제출한다',session:ids.question,steps:[
  ['질문 카드의 버튼은 제출 하나',async ui=>{const b=await ui.evaluate("[...document.querySelectorAll('.permission-card button')].filter(e=>e.offsetParent).map(e=>e.textContent.trim()).join(',')");if(b!=='제출')throw Error('보이는 버튼: '+b);return {changes:1};}],
  ['답하지 않고 거절 고르기',ui=>ui.click('답하지 않고 거절')],['제출',ui=>ui.click('.question-submit')],
  ['거절이 전달됨',async ui=>{for(let t=0;t<20;t++){if(await ui.evaluate("document.body.innerText.includes('거절을 전달했습니다')"))return {changes:1};await ui.wait(200);}throw Error('거절 전달 안내가 보이지 않음');}]]},
 {name:'되살아난 이전 질문 정리',goal:'세션을 다시 열 때 기록에서 다시 나타난 오래된 질문을 한 번에 닫고, 지금 질문은 남긴다',session:ids.replayed,steps:[
  ['이전 질문은 접힌 묶음, 지금 질문은 바로 보임',async ui=>{await ui.expectVisible('.replayed-questions',4000);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.querySelector('.replayed-questions>summary').textContent,document.querySelector('.replayed-questions').open,[...document.querySelectorAll('#permission-list>.permission-card')].length])"));
   if(!r[0].startsWith('이전 질문 3건')||r[1]!==false||r[2]!==1)throw Error('표시: '+JSON.stringify(r));return {changes:1};}],
  ['이전 질문 모두 닫기',async ui=>{await ui.click('.replayed-questions>summary');return ui.click('.replayed-questions>button');}],
  ['이전 질문만 닫히고 지금 질문은 남음',async ui=>{for(let t=0;t<40;t++){const r=JSON.parse(await ui.evaluate("JSON.stringify([!!document.querySelector('.replayed-questions'),document.querySelectorAll('#permission-list>.permission-card').length,document.body.innerText.includes('이전 질문을 모두 닫았습니다')])"));if(!r[0]&&r[1]===1&&r[2])return {changes:1};await ui.wait(250);}throw Error('정리 후 상태가 다름');}]]},
 {name:'종료된 Codex 세션의 모델 바꾸기',goal:'목록이 없으면 이유와 재개 버튼을 보고, 눌러서 실제 목록을 불러온다',session:ids.codex,steps:[
  ['세션이 종료된 상태로 모델 선택 열기',async ui=>{globalThis.uxCodexEnded=true;await ui.evaluate("location.reload();true");await ui.wait(800);await ui.login();await ui.wait(1500);await ui.click('#model-chip');await ui.expectVisible('#model-list-action',4000);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('model-list-action').textContent,document.getElementById('setting-model').textContent,document.getElementById('apply-model').disabled])"));
   if(r[0]!=='세션 재개하고 모델 목록 불러오기'||/목록 밖/.test(r[1])||r[2]!==true)throw Error('표시: '+JSON.stringify(r));return {changes:1};}],
  ['버튼으로 재개하고 목록 불러오기',async ui=>{await ui.click('#model-list-action');for(let i=0;i<30&&await ui.evaluate("document.getElementById('setting-model').options.length")<3;i++)await ui.wait(300);
   const r=JSON.parse(await ui.evaluate("JSON.stringify([[...document.getElementById('setting-model').options].map(o=>o.value),document.getElementById('model-list-notice').hidden,document.getElementById('apply-model').disabled])"));
   if(!r[0].includes('gpt-6-astra')||r[1]!==true||globalThis.uxCodexEnded)throw Error('불러오기: '+JSON.stringify(r));return {changes:1};}]]},
 {name:'라이트 테마로 바꾸기',goal:'보기 설정에서 라이트를 고르고, 다시 열어도 이 기기에서 유지된다',session:ids.claude,steps:[
  ['처음은 다크',async ui=>{await ui.evaluate("localStorage.removeItem('maricode-theme');true");if(await ui.evaluate("document.documentElement.dataset.theme")!=='dark')throw Error('기본이 다크가 아님');return {changes:1};}],
  ['보기 설정에서 라이트 선택',async ui=>{await ui.click('#display-preferences summary');await ui.expectVisible('#display-theme');await ui.evaluate("(()=>{const s=document.getElementById('display-theme');s.value='light';s.dispatchEvent(new Event('change'));return true;})()");
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.documentElement.dataset.theme,getComputedStyle(document.body).backgroundColor,localStorage.getItem('maricode-theme'),document.querySelector('meta[name=theme-color]').content])"));
   if(r[0]!=='light'||r[2]!=='light'||r[3]!=='#f8f8f8'||!/255|24[0-9]/.test(r[1]))throw Error('라이트 적용: '+JSON.stringify(r));return {changes:1};}],
  ['다시 열어도 라이트 유지',async ui=>{await ui.evaluate("location.reload();true");await ui.wait(1500);if(await ui.evaluate("document.documentElement.dataset.theme")!=='light'||await ui.evaluate("document.getElementById('display-theme').value")!=='light')throw Error('유지 안 됨');await ui.evaluate("localStorage.removeItem('maricode-theme');true");return {changes:1};}]]},
 {name:'구독 사용량 한도 보기',goal:'Claude 한도 알림을 읽기 쉬운 문장으로 보고, 세션 정보에서 현재 Claude 세션의 한도만 확인한다',session:ids.claude,steps:[
  ['대화에서 한도 알림 읽기',async ui=>{await ui.expectVisible('.session-notice.usage-limit',4000);const t=await ui.evaluate("document.querySelector('.session-notice.usage-limit').textContent");if(!/^Claude 주간 한도 85% 사용 · 초기화 .+ \(약 (2시간 5\d분|3시간) 후\)$/.test(t))throw Error('한도 문구: '+t);if(await ui.evaluate("document.getElementById('messages').textContent.includes('usage limit warning|')"))throw Error('원문이 보임');return {changes:1};}],
  ['세션 정보에서 한도 확인',async ui=>{await ui.click('#info-tab');await ui.click('#session-info-tab');await ui.expectVisible('#usage-info .usage-line.high');const t=await ui.evaluate("document.getElementById('usage-info').textContent");if(!t.includes('이 대화의 마지막 Claude 한도 알림')||/Codex|Gemini/.test(t))throw Error('패널 내용: '+t.slice(0,200));return {changes:1};}]]},
 {name:'모바일 여러 파일 첨부',goal:'합계 제한을 넘는 파일만 제외하고 남은 파일을 한 메시지로 보낸다',session:ids.codex,steps:[
  ['여러 파일 선택',async ui=>{
   await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   const count=await ui.evaluate(`(()=>{const input=document.querySelector('#send-form input[type=file]'),dt=new DataTransfer();
    if(!input.multiple)return -1;
    for(const [name,size] of [['a',4],['b',4],['c',3],['d',2]])dt.items.add(new File([new Uint8Array(size*1024*1024)],name+'.bin'));
    input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return document.querySelectorAll('.attachment-chip').length;})()`);
   if(count!==3||!await ui.evaluate("document.getElementById('notice').textContent.includes('c.bin')"))throw Error('첨부 수 또는 제외 안내 오류');
   return ui.expectVisible('.attachment-chip');}],
  ['두 번째 파일 거절 뒤 수동 재시도 가능',async ui=>{
   globalThis.uxRejectUploadOnce='b.bin';
   try{
    await ui.click('#send');await ui.expectVisible('.attachment-chip.retry',10000);
    if(!await ui.evaluate("document.querySelector('.attachment-chip.ready strong')?.textContent==='a.bin'&&!document.getElementById('send').disabled"))throw Error('완료한 첨부 또는 수동 재시도 상태 오류');
    return {changes:1};
   }finally{delete globalThis.uxRejectUploadOnce;}
  }],
  ['한 메시지로 보내기',async ui=>{await ui.click('#send');await ui.expectVisible('.bubble.user .sent-attachment',10000);
   const files=globalThis.uxHub.posted.at(-1)?.attachments;
   if(files?.map(a=>a.path).join(',')!=='/ux-uploads/a.bin,/ux-uploads/b.bin,/ux-uploads/d.bin')throw Error('첨부 누락 또는 순서 오류');
   return {changes:1};}]]},
 {name:'이미지 붙여넣어 질문하기',goal:'클립보드 이미지를 붙여넣어 미리 보고, 보낸 질문에서도 썸네일로 확인한다',session:ids.codex,steps:[
  ['입력창에 이미지 붙여넣기',async ui=>{await ui.click('#prompt');await ui.evaluate("(async()=>{const c=document.createElement('canvas');c.width=1200;c.height=800;const x=c.getContext('2d');x.fillStyle='#1769aa';x.fillRect(0,0,1200,800);x.fillStyle='#ffc107';x.beginPath();x.arc(600,400,300,0,7);x.fill();const blob=await new Promise(r=>c.toBlob(r,'image/png'));const dt=new DataTransfer();dt.items.add(new File([blob],'image.png',{type:'image/png'}));document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return true;})()");await ui.expectVisible('.attachment-chip img');return {changes:1};}],
  ['질문 쓰고 보내기',async ui=>{await ui.type('이 화면에서 무엇이 문제야?');return ui.click('#send');}],
  ['보낸 질문에서 썸네일 확인',async ui=>{await ui.expectVisible('.bubble.user .sent-image img',4000);
   const shown=await ui.evaluate("(()=>{const i=[...document.querySelectorAll('.bubble.user .sent-image img')].at(-1);return i.complete&&i.naturalWidth>0&&i.naturalWidth<=320&&i.src.startsWith('data:image/jpeg;base64,');})()");if(!shown)throw Error('썸네일 이미지가 표시되지 않음');
   const a=globalThis.uxHub.posted.at(-1)?.attachments?.[0];if(!a||a.path!=='/ux-uploads/image.png'||!(a.previewUrl?.length<=9000))throw Error('전송 메타데이터에 작은 썸네일·업로드 경로가 없음');
   if(await ui.evaluate("!document.querySelector('.attachment-list').hidden"))throw Error('보낸 뒤 첨부 초안이 남음');return {changes:1};}]]},
 {name:'# 대화 목록과 사이드바',goal:'다른 대화를 같은 순서로 보고 종료·숨김 필터를 적용하며 파일과 구별한다',steps:[
  ['종료된 세션을 숨기고 이름순으로 정렬한 다음 # 입력',async ui=>{
   const length=sessionList.length,ended=globalThis.uxCodexEnded;
   try{
    globalThis.uxCodexEnded=true;
    for(let i=0;i<17;i++)sessionList.push({id:crypto.randomUUID(),label:'정산 검토 '+(17-i),hidden:i===0});
    await ui.login();await ui.wait(1200);
    await ui.evaluate("document.getElementById('display-ended').click();const sort=document.getElementById('display-sort');sort.value='name';sort.dispatchEvent(new Event('change'));true");
    await ui.click('#prompt');await ui.type('#');
    await ui.wait(300);
    const ok=await ui.evaluate(`(()=>{
     const rows=[...document.querySelectorAll('#project-list .task[aria-current=false]')];
     const options=[...document.querySelectorAll('.mention-sessions .command-name')];
     window.mentionIds=rows.map(r=>r.dataset.sessionId);
     return rows.length>15&&options.length===rows.length&&options.every((s,i)=>s.textContent===rows[i].querySelector('strong').textContent)
       &&!options.some(s=>['정산 검토 17','결제 API 리팩터링'].includes(s.textContent))
       &&!document.querySelector('.mention-files');
    })()`);
    if(!ok)throw Error('대화 선택 목록의 범위·숨김·순서가 다르거나 파일 구분 누락');
   }finally{sessionList.splice(length);globalThis.uxCodexEnded=ended;}
  }],
  ['좁은 화면에서 열여섯 번째 대화까지 키보드로 이동',async ui=>{
   await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   for(let i=0;i<15;i++)await ui.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
   await ui.expectVisible('#mention-option-15.active');
   if(!await ui.evaluate("document.getElementById('command-suggestions').scrollTop>0&&document.getElementById('command-suggestions').scrollWidth<=document.getElementById('command-suggestions').clientWidth"))throw Error('목록 스크롤 또는 너비 오류');
  }],
  ['선택한 대화의 참조만 초안에 입력',async ui=>{
   await composerEnter(ui);await ui.expectVisible('.session-chip a');
   if(!await ui.evaluate("document.getElementById('prompt').value.includes('/sessions/'+window.mentionIds[15]+')')&&document.getElementById('command-suggestions').hidden"))throw Error('다른 대화가 들어갔거나 초안이 사라짐');
  }]
 ]},
 {name:'세션 이름표와 파일 참조',goal:'여러 세션을 한 메시지에서 지정하고 이동과 복귀 후 정확한 ID를 전송한다',session:ids.claude,steps:[
  ['Markdown 제목과 파일 호출에 대화가 뜨지 않음',async ui=>{
   await ui.click('#prompt');await ui.type('# 제목\n@');
   await ui.expectVisible('.mention-files');
   if(await ui.evaluate("!!document.querySelector('.mention-sessions')"))throw Error('파일 목록에 대화가 섞임');
   await ui.key('Escape');
   await ui.evaluate("const prompt=document.getElementById('prompt');prompt.value='';prompt.dispatchEvent(new Event('input',{bubbles:true}));true");
   await ui.type('# ');if(!await ui.evaluate("document.getElementById('command-suggestions').hidden"))throw Error('제목 입력 중 후보가 남음');
  }],
  ['이름표 두 개와 파일 경로 함께 입력',async ui=>{
   await ui.type('검토\n#결제');await composerEnter(ui);await ui.expectVisible('.session-chip a');
   await ui.type('그리고 #릴리스');await ui.expectVisible('.mention-sessions');await composerEnter(ui);
   await ui.type('비교해 줘 @app');await ui.expectVisible('.mention-files');await composerEnter(ui);
   const expected=`# 검토\n[결제 API 리팩터링](/sessions/${ids.codex}) 그리고 [릴리스 노트 정리](/sessions/${ids.busy}) 비교해 줘 @src/app.mjs`;
   if(await ui.evaluate("document.getElementById('prompt').value.trim()")!==expected)throw Error('입력한 문장과 전송 초안이 다름');
   if(!await ui.evaluate("document.querySelectorAll('.session-chip').length===2&&!document.querySelector('.session-composer').textContent.includes('/sessions/')&&document.getElementById('prompt').value.includes('@src/app.mjs')"))throw Error('복수 이름표 또는 파일 경로 누락');
  }],
  ['이름표를 눌러 대화 열고 초안으로 복귀',async ui=>{
   await ui.click('.session-chip a');await ui.wait(650);
   if(!await ui.evaluate(`document.getElementById('session-select').value==='${ids.codex}'&&!document.querySelector('.session-chip')`))throw Error('이름표 이동 오류');
   await ui.click(`[data-session-id="${ids.claude}"]`);await ui.wait(650);await ui.expectVisible('.session-chip a');
   if(!await ui.evaluate("document.querySelectorAll('.session-chip').length===2"))throw Error('초안 이름표 복원 실패');
  }],
  ['이름표 하나만 제거하고 나머지 대화 ID를 전송',async ui=>{
   await ui.click('.session-chip button');
   if(!await ui.evaluate("document.querySelectorAll('.session-chip').length===1"))throw Error('이름표 제거 오류');
   const before=globalThis.uxHub.posted.length;await composerEnter(ui);await ui.wait(700);
   const text=globalThis.uxHub.posted.at(-1)?.text??'';
   if(globalThis.uxHub.posted.length!==before+1||text.includes(ids.codex)||!text.includes(`[릴리스 노트 정리](/sessions/${ids.busy})`)||!text.includes('@src/app.mjs'))throw Error('전송한 대화나 파일이 선택과 다름');
   if(!await ui.evaluate("!document.querySelector('.session-chip')&&!document.getElementById('prompt').value"))throw Error('전송 후 이름표가 남음');
  }]
 ]},
 {name:'세션 이름표와 받아쓰기',goal:'모바일에서 이름표가 있는 초안에 받아쓰기 결과를 더하고 키보드 입력으로 전환한다',steps:[
  ['좁은 화면에서 대화를 선택하고 모의 받아쓰기',async ui=>{
   await ui.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
   await ui.send('Page.addScriptToEvaluateOnNewDocument',{source:`window.confirm=()=>true;window.SpeechRecognition=class{
    start(){this.onstart();if(window.failVoice){this.onerror({error:'aborted'});return;}this.onresult({results:[[{transcript:'검토를 맡겨 줘'}]]});this.onend();}abort(){}
   }`});
   await ui.evaluate("location.reload();true");await ui.wait(850);await ui.login();await ui.wait(1000);
   await ui.click('#prompt');await ui.type('#결제');await ui.click('.mention-sessions .mention-option');await ui.expectVisible('.session-chip a');
   const before=globalThis.uxHub.posted.length;await ui.click('#voice-input');
   if(globalThis.uxHub.posted.length!==before||!await ui.evaluate("document.querySelector('.session-composer').textContent.includes('검토를 맡겨 줘')&&!!document.querySelector('.session-chip')"))throw Error('받아쓰기가 이름표 초안에 추가되지 않음');
  }],
  ['받아쓰기 실패 후 키보드 입력으로 복귀',async ui=>{
   await ui.evaluate('window.failVoice=true');await ui.click('#voice-input');await ui.click('#voice-keyboard');
   if(!await ui.evaluate("!!document.activeElement.closest('.session-composer')"))throw Error('이름표가 있는 입력창으로 복귀 실패');
   await ui.type(' 결과도 알려줘');
   if(!await ui.evaluate("document.getElementById('prompt').value.includes('결과도 알려줘')&&!!document.querySelector('.session-chip')"))throw Error('이름표를 유지한 채 편집하지 못함');
  }]
 ]},
 {name:'파일을 지정해 요청하기',goal:'입력창에서 @로 파일을 골라 요청에 넣는다',session:ids.claude,steps:[
  ['입력창 누르기',ui=>ui.click('#prompt')],['“@app” 입력',ui=>ui.type('이 파일 봐줘 @app')],['Enter로 후보 고르기',async ui=>{
   const r=await ui.key('Enter');
   if(!await ui.evaluate("document.getElementById('prompt').value.trim()==='이 파일 봐줘 @src/app.mjs'"))throw Error('선택한 파일 경로가 입력되지 않음');
   return r;
  }]]},
 {name:'다른 세션에 맡기고 답변 받기',goal:'#으로 다른 대화를 가리키고, 돌아온 답변을 내 메시지와 구분해 읽고, 그 대화로 건너간다',session:ids.claude,steps:[
  ['“#결제” 입력',async ui=>{await ui.click('#prompt');return ui.type('이 작업을 맡겨줘 #결제');}],['Enter로 대화 고르기',async ui=>{const r=await ui.key('Enter');
   const value=await ui.evaluate("document.getElementById('prompt').value");if(!value.includes(`[결제 API 리팩터링](/sessions/${ids.codex})`))throw Error('참조가 들어가지 않음: '+value);return r;}],
  ['작성 중이면 결과 확인이 덮어쓰지 않음',async ui=>{await ui.click('세션 동작');await ui.click('#check-delegated');if(!(await ui.evaluate("document.getElementById('prompt').value")).includes('맡겨줘'))throw Error('작성 중인 내용이 사라짐');
   await ui.evaluate("(()=>{const p=document.getElementById('prompt');p.value='';p.dispatchEvent(new Event('input',{bubbles:true}));return true;})()");return {changes:1};}],
  ['맡긴 작업 결과 확인은 초안만 넣음',async ui=>{const before=globalThis.uxHub.hits.filter(h=>h.endsWith('/messages')).length;await ui.click('세션 동작');const r=await ui.click('#check-delegated');
   if(!(await ui.evaluate("document.getElementById('prompt').value")).includes('inspect_peer'))throw Error('초안 없음');if(globalThis.uxHub.hits.filter(h=>h.endsWith('/messages')).length!==before)throw Error('바로 전송됨');return r;}],
  ['맡긴 기록과 양쪽 목록 상태',async ui=>{const key='ping-peer-ux-1',at=Date.now(),agent=data=>({role:'agent',content:{type:'output',data}});
   globalThis.uxExtra=[{session:ids.claude,id:'send-1',seq:80,createdAt:at,content:agent({type:'assistant',message:{content:[{type:'tool_use',id:'peer-call',name:'mcp__hapi__ping_peer',input:{sessionIdPrefix:ids.busy,message:'이번 릴리스에 **빠진 항목**을 찾아줘'}}]}})},
    {session:ids.claude,id:'send-2',seq:81,createdAt:at+1,content:agent({type:'user',message:{content:[{type:'tool_result',tool_use_id:'peer-call',content:[{type:'text',text:`queued to ${ids.busy} (예전 이름) localId=${key}; its reply will be posted here`}]}]}})},
    {session:ids.busy,id:'recv-1',seq:80,localId:key,createdAt:at,invokedAt:at+2,content:{role:'user',content:{type:'text',text:'이번 릴리스에 **빠진 항목**을 찾아줘'}}}];
   await ui.evaluate("document.dispatchEvent(new Event('visibilitychange'));true");await ui.expectVisible('.bubble.peer-message.sent',10000);
   const label=id=>ui.evaluate(`document.querySelector('[data-session-id="${id}"] small')?.textContent??''`);
   for(let i=0;i<40&&!((await label(ids.claude)).includes('답변 기다리는 중')&&(await label(ids.busy)).includes('맡은 일 작업 중'));i++)await ui.wait(250);
   const seen=[await label(ids.claude),await label(ids.busy),await ui.evaluate("document.querySelector('.bubble.peer-message.sent').textContent")];
   if(!seen[0].includes('답변 기다리는 중')||!seen[1].includes('맡은 일 작업 중')||!seen[2].includes('릴리스 노트 정리 대화에 맡김')||seen[2].includes('**'))throw Error(JSON.stringify(seen));return {changes:1};}],
  ['받은 대화에서 누가 맡겼는지 확인',async ui=>{const r=await ui.click('.bubble.peer-message.sent .session-link');
   for(let i=0;i<40&&!(await ui.evaluate("document.querySelector('.bubble.peer-message:not(.sent) small')?.textContent??''")).includes('파일 뷰어');i++)await ui.wait(250);
   const text=await ui.evaluate("document.querySelector('.bubble.peer-message:not(.sent) small')?.textContent??''");if(!text.includes('파일 뷰어 탭 만들기 대화가 맡긴 작업'))throw Error('보낸 대화 이름 없음: '+text);return r;}],
  ['맡긴 대화로 돌아가기',async ui=>{const r=await ui.click('.bubble.peer-message:not(.sent) .session-link');await ui.wait(800);if(!(await ui.evaluate("document.getElementById('title').textContent")).includes('파일 뷰어'))throw Error('대화가 열리지 않음');return r;}],
  ['답변이 따로 표시됨',async ui=>{globalThis.uxExtra=[{session:ids.claude,id:'peer-1',seq:90,localId:'ping-peer-ux-2',createdAt:Date.now(),content:{role:'user',content:{type:'text',text:`Reply from peer [결제 API 리팩터링](/sessions/${ids.codex}):\n\n**검토 완료** 문제 없음`}}}];
   await ui.evaluate("document.dispatchEvent(new Event('visibilitychange'));true");await ui.expectVisible('.bubble.peer-message:not(.sent)',10000);
   const r=JSON.parse(await ui.evaluate("(()=>{const e=document.querySelector('.bubble.peer-message:not(.sent)');return JSON.stringify([e.querySelector('small').textContent,!!e.querySelector('strong'),e.textContent.includes('Reply from peer')]);})()"));
   if(!r[0].includes('결제 API 리팩터링 대화의 답변')||!r[1]||r[2])throw Error(JSON.stringify(r));return {changes:1};}],
  ['답변한 대화로 이동',async ui=>{const r=await ui.click('.bubble.peer-message:not(.sent) .session-link');globalThis.uxExtra=null;await ui.wait(800);if(!(await ui.evaluate("document.getElementById('title').textContent")).includes('결제 API'))throw Error('대화가 열리지 않음');return r;}]]},
 {name:'CLI 명령 쓰기',goal:'/config 같은 명령을 쓰려 한다',session:ids.claude,steps:[
  ['입력창 누르기',ui=>ui.click('#prompt')],['“/config” 입력',ui=>ui.type('/config')],['보내기',ui=>ui.click('#send')]]},
 {name:'명령 팔레트로 기능 찾기',goal:'⌘K로 터미널 이어가기를 찾는다',session:ids.claude,steps:[
  ['⌘K',ui=>ui.key('k',4)],['“터미널” 검색',ui=>ui.type('터미널')],['Esc로 닫기',ui=>ui.key('Escape')]]},
 {name:'대화 안에서 찾기',goal:'⌘F로 대화 속 단어를 찾는다',session:ids.claude,steps:[
  ['⌘F',ui=>ui.key('f',4)],['“탭” 입력',ui=>ui.type('탭')],['Esc로 닫기',ui=>ui.key('Escape')]]},
 {name:'모델·권한 바꾸기',goal:'입력창 아래에서 모델과 액세스 설정을 연다',session:ids.claude,steps:[
  ['모델 칩 누르기',ui=>ui.click('#model-chip')],['모델 선택칸이 화면에 보임',ui=>ui.expectVisible('#setting-model')],['설정 닫기',ui=>ui.click('#close-settings')],['액세스 칩 누르기',ui=>ui.click('#permissionMode-chip')]]},
 {name:'AI 계정 상태 보기',goal:'AI 로그인 상태가 어디 있는지 찾아 확인한다',session:ids.claude,steps:[
  ['왼쪽 아래 계정 아이콘',ui=>ui.click('#open-accounts')],['AI 계정 창이 보임',ui=>ui.expectVisible('#accounts-dialog')],['창 닫기',ui=>ui.click('#accounts-close')]]},
 {name:'세션 동작 메뉴',goal:'세션에 대한 동작만 모여 있고 상태를 다시 확인한다',session:ids.claude,steps:[
  ['세션 동작 메뉴 열기',ui=>ui.click('세션 동작')],
  ['세션과 무관한 항목이 없음',async ui=>{const extra=await ui.evaluate("[...document.querySelectorAll('.connection-panel button,.connection-panel span')].filter(e=>!e.hidden&&e.offsetParent).map(e=>e.textContent.trim()).filter(t=>/AI 계정|AI 연결|실시간 연결 끊기|http|기기 연결/.test(t)).join(', ')");if(extra)throw Error('남은 항목: '+extra);return {changes:1};}],
  ['상태 다시 확인',ui=>ui.click('#sync')],['메뉴가 닫힘',async ui=>{if(await ui.evaluate("document.querySelector('details.connection-menu')?.open"))throw Error('메뉴가 열린 채 남음');return {changes:1};}]]},
 // Needs the Runner's project registry: run at L3 (isolated real instance).
 {name:'끊긴 실시간 연결 스스로 복구',goal:'대화를 여는 첫 조회가 실패하거나 다시 연결하는 중에 화면으로 돌아와도 입력할 수 있는 상태로 돌아온다',session:ids.claude,steps:[
  ['조회가 실패하는 대화 열기',async ui=>{await ui.wait(1500);globalThis.uxFailReads=ids.codex;const r=await ui.click(`.task[data-session-id="${ids.codex}"]`);globalThis.uxFailReads=null;return r;}],
  ['서버가 돌아오면 다시 연결됨',async ui=>{for(let i=0;i<30;i++){if(!await ui.evaluate("document.getElementById('archive').disabled"))return {changes:1};await ui.wait(200);}throw Error('연결이 돌아오지 않음: '+await ui.evaluate("document.getElementById('notice').textContent"));}],
  ['다시 연결하는 중에 앱으로 돌아오기',async ui=>{globalThis.uxSlowReads=500;await ui.evaluate("window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'));true");await ui.wait(300);await ui.evaluate("document.dispatchEvent(new Event('visibilitychange'));true");await ui.wait(1500);globalThis.uxSlowReads=0;return {changes:1};}],
  ['연결된 상태로 돌아옴',async ui=>{for(let i=0;i<30;i++){if(!await ui.evaluate("document.getElementById('archive').disabled"))return {changes:1};await ui.wait(200);}throw Error('연결이 돌아오지 않음');}]]},
 {name:'보고 있지 않은 실행 중 세션 제거',goal:'다른 대화를 보면서 실행 중인 세션을 목록에서 제거하면 그 세션만 종료하고 정리한다',session:ids.claude,runner:true,steps:[
  ['세션 관리 열기',async ui=>{await ui.wait(1500);return ui.click('결제 API 리팩터링 관리');}],
  ['세션 제거',ui=>ui.click('#navigation-remove')],['목록에서만 제거',ui=>ui.click('#navigation-confirm-remove')],
  ['그 세션만 종료되고 목록에서 사라짐',async ui=>{for(let i=0;i<30&&!globalThis.uxManaged.length;i++)await ui.wait(200);await ui.wait(1000);
   const ended=globalThis.uxHub.hits.filter(h=>h.endsWith('/archive')),left=await ui.evaluate(`!!document.querySelector('.task[data-session-id="${ids.codex}"]')`);
   if(ended.length!==1||!ended[0].includes(ids.codex)||globalThis.uxManaged.length!==1||globalThis.uxManaged[0].id!==ids.codex||left)throw Error(JSON.stringify({ended,managed:globalThis.uxManaged,left,notice:await ui.evaluate("document.getElementById('notice').textContent")}));return {changes:1};}]]},
 {name:'답변을 고르는 중에 새 메시지 받기',goal:'글을 선택하고 도구 내역을 펼친 채 새 메시지가 와도 선택과 펼침이 그대로 남는다',session:ids.codex,steps:[
  ['답변 글 선택',async ui=>{await ui.wait(1000);await ui.evaluate("(()=>{const p=document.querySelector('#messages .bubble.agent p');window.__kept=p;getSelection().selectAllChildren(p);document.querySelector('#messages .reasoning-block').open=true;return true;})()");return {changes:1};}],
  ['새 메시지 도착',async ui=>{globalThis.uxExtra=[{session:ids.codex,id:'extra-1',seq:90,localId:null,createdAt:Date.now(),content:{role:'agent',content:{type:'codex',data:{type:'message',message:'추가 확인을 마쳤습니다.'}}}}];await ui.evaluate("document.dispatchEvent(new Event('visibilitychange'));true");await ui.wait(1500);globalThis.uxExtra=null;
   const r=JSON.parse(await ui.evaluate("JSON.stringify([document.getElementById('messages').textContent.includes('추가 확인을 마쳤습니다.'),getSelection().toString(),window.__kept.isConnected,document.querySelector('#messages .reasoning-block').open])"));
   if(!r[0]||!r[1].includes('오류 처리를 한 곳으로')||!r[2]||!r[3])throw Error(JSON.stringify(r));return {changes:1};}]]},
 {name:'새 대화 시작 화면',goal:'새 대화를 시작하는 화면을 열고 닫는다',session:ids.claude,needs:'프로젝트 목록(L3)',steps:[
  ['대화 추가',ui=>ui.click('#new-task-toggle')],['닫기',ui=>ui.click('#close-new-task')]]}
];
