import {engines,engineName,canSteerSession,canInterruptSession} from './engines.mjs';
import {setupVoiceInput} from './voice-input.mjs';
import {setupPanelLayout} from './panel-layout.mjs';
import {cliProfileControls} from './cli-profile-ui.mjs';
import {supportedChatCommands,chatCommandName,chatCommandSupported} from './command-support.mjs';
import {bindComposerEnter} from './composer-input.mjs';
import {createClaudeImportPanel,createImportedHistory} from './claude-import-ui.mjs';
import {updateBlocked} from './workspace-entry.mjs';
import {createQuitFlow} from './quit-flow.mjs';
import {requestQuestions,questionDecision,replayedQuestionIds} from './questions.mjs';
import {questionForm} from './question-form.mjs';
import {createAttachmentComposer} from './attachment-composer.mjs';
import {fitPreviews} from './attachments.mjs';
import {createUsagePanel} from './usage-panel.mjs';
import {readTheme,applyTheme,setTheme} from './theme.mjs';
import {createNotice} from './notice.mjs';
import {renderConversation,renderTool,renderEdit} from './chat-render.mjs';
import {formatDuration,describeTool,contextUsage,latestAnswer} from './chat-presentation.mjs';
import {createCommandSuggest} from './composer-commands.mjs';
import {createFileMentions} from './file-mentions.mjs';
import {peerMessage,fromPeer,sessionMentions,sessionReference,sessionCitations,delegatedResults,peerDraft} from './session-links.mjs';
import {turnAlerts,alertText,sessionWorking} from './turn-alerts.mjs';
import {createBranchPin} from './branch-pin-ui.mjs';
import {createFileTabs,fileErrorMessage} from './file-viewer.mjs';
import {createFileTree} from './file-tree.mjs';
import {icon} from './icons.mjs';
import './vendor/vscode-elements/bundled.js';
import {pinSummary} from './branch-rules.mjs';
import {createPalette,createFind} from './palette.mjs';
import {compactSettings,permissionLabel,modelReadout,settingsControls,settingsDraft,modelListNotice} from './settings.mjs';
import {saveDeviceLogin,clearDeviceLogin,restoreDeviceLogin,refreshDeviceLogin,readDeviceLogin,deviceLabel,validServerId,deviceLoginKey} from './device-login.mjs';
import {renderMarkdown,copyButton} from './markdown.mjs';
import {agyAccountLabel,draftRunnerLabel,draftAccountView,recentWorkspaceSession,readWorkspaceSession,saveWorkspaceSession,workspaceSelection,sessionProject,draftProjectSelection,displayPreferences,createChatDrafts,moreBelow} from './workspace-entry.mjs';
import {createReadRecovery,connectionFailure,desktopRelogin} from './reconnect.mjs';
import {sessionPresentation,sessionTitle,workspaceHierarchy,workspaceChrome,inlineDefaultWorkspace,relativeTime,rowStatus} from './workspace.mjs';
import {createHistory} from './history.mjs';
import {createGitReview} from './git-review.mjs';
import {toolViews,requestSnapshot,createPermissionActions,permissionChoices} from './workflow.mjs';
import {archiveSnapshot,archiveMatches,createActions,messageView,relativePath,createSSEDecoder,buildHandoff,handoffPurposes,confirmedDraft,handoffExcerpt,readTabToken,saveTabToken} from './core.mjs';
const deviceStorage=(()=>{try{return window.localStorage;}catch{return null;}})();
const $=id=>document.getElementById(id);
const navigationBranch=()=>icon('git-branch');
const navigationIcon=name=>icon({plus:'add',folder:'folder',workspace:'git-branch',down:'chevron-down',right:'chevron-right',more:'ellipsis'}[name]);
const pageVersion=document.querySelector('meta[name="maricode-version"]')?.content;
const versionHeaders=/^\d+\.\d+\.\d+$/.test(pageVersion)?{'X-Maricode-Version':pageVersion}:{};
const workspaceLayout=document.body.dataset.layout==='workspace';
const handoffChoice=$('handoff-purpose');
const selectedPurpose=()=>handoffChoice?.value||'summary';
function previewHandoff(){
 if(!handoffChoice)return;
 const purpose=selectedPurpose();
 $('handoff-preview').textContent=handoffPurposes[purpose].request+(purpose==='summary'?'':'\n확인된 편집 경로와 테스트 명령 실행 횟수가 있으면 초안에 포함합니다. 새 세션의 액세스도 확인하세요.');
}
if(handoffChoice){
 for(const [value,{label}] of Object.entries(handoffPurposes))handoffChoice.add(new Option(label,value));
 handoffChoice.onchange=previewHandoff;previewHandoff();
}
const chatDrafts=createChatDrafts(),questionDrafts=new Map();let permissionRenderKey='';
function rememberChat(){chatDrafts.save(sessionId,{text:$('prompt').value,note:$('handoff-note').textContent});}
let delegations={},peerSenders={};
const sessionCards=new Map(),firstPrompts=new Map();let catalogSerial=0,catalogBusy=false,catalogChecked=null,cardSignature='',sidebarSessions=[];
const collapsedProjects=new Set();
// Theme is this device's choice (theme-init.js already applied it before paint); tell the Mac app window too.
applyTheme(document,readTheme(deviceStorage));
if($('display-theme')){$('display-theme').value=readTheme(deviceStorage);$('display-theme').onchange=()=>setTheme(document,deviceStorage,$('display-theme').value);}
let sidebarDisplay=displayPreferences();try{sidebarDisplay=displayPreferences(JSON.parse(localStorage.getItem('maricode-display-preferences')));}catch{}
let navigationEnabled=false,allSessionEntries=[],navigationTarget=null,navigationPending=false;
let gitView={owner:'',data:null,loading:false,checked:0};
// Conversations whose turn finished while the user looked elsewhere; cleared when opened.
const unseenDone=new Set();
let alertSnapshots=new Map(),unseenAlerts=0,runnerHandoff=false,finder=null,palette=null,pairingEnabled=false;
let fileEditEnabled=false,sessionTerminalEnabled=false,terminalBusy=false,pinnedPrompt=null;
let commandSuggest=null,fileMentions=null,settingsData=null,settingsOwner='',settingsLoading=false,settingsSerial=0;
let deviceServerId='';
let token='',sessionId='',session=null,messages=[],actions,streamController,connected=false,paused=false,epoch=0,refreshSerial=0,fileSerial=0,refreshTimer,directory='',selectedFile='',fileLoaded=false,lastFileRequest=null,busy=false,trialSessions=[],permissionActions,history=createHistory(),loadingHistory=false,handoffEnabled=false,handoffState=null;
let desktopLogin=false,recovery=null,workspaceOpened=false,connectionState='login-needed';
const connectionLabels={empty:'연결됨 · 작업 세션 없음','login-needed':'로그인 필요',restoring:'저장된 연결 복원 중',connecting:'서버 상태·이력 확인 중',live:'실시간 연결됨',unavailable:'서버 연결 실패 · 조회 재시도 중',expired:'인증 만료 · 다시 로그인 필요',outdated:'화면 업데이트 필요 · 입력을 보관한 뒤 새로고침',denied:'접근 불가 · 권한 또는 세션 확인 필요',paused:'연결 시험 중지'};
const connectionBanner=document.createElement('section');connectionBanner.className='connection-banner';
const serverLabel=document.createElement('span'),connectionLabel=document.createElement('strong'),reconnectButton=document.createElement('button');
serverLabel.textContent=location.origin;connectionLabel.setAttribute('role','status');reconnectButton.textContent='연결 상태 다시 조회';reconnectButton.type='button';
connectionBanner.append(serverLabel,connectionLabel,reconnectButton);if(!workspaceLayout)document.body.prepend(connectionBanner);
function showConnection(state){connectionState=state;const dot=document.querySelector('.host .dot');if(dot){dot.dataset.state=state;dot.title=connectionLabels[state]??state;}connectionLabel.textContent=connectionLabels[state]??state;if($('connection')){$('connection').textContent=connectionLabel.textContent;$('connection').dataset.connectionState=state;}reconnectButton.disabled=!token||['restoring','connecting'].includes(state);}
const pendingKey=()=>`hapi-d1-pending:${sessionId}`;
// Bottom notice: { fade: true } only for simple confirmations (see notice.mjs).
const notice=createNotice($('notice'));
// Success confirmations would otherwise sit in the status strip long after the reply arrives.
const briefNotice=text=>{notice(text);setTimeout(()=>{if($('notice').textContent===text)notice('');},5000);};
function renderHistorySummary(){
 const imported=importedHistory?.status;
 $('history-status').textContent=(imported?.imported?'이 앱에서 이어간 기록 ':'현재 대화 기록 ')+messages.length+'개'+(history.limited||messages.length>=1000?' · 표시 상한 1,000개':history.hasMore?' · 이전 기록 더 있음':'');
 if(!workspaceLayout)return;
 const label=$('imported-history-status');label.hidden=!imported?.imported&&!imported?.loading&&!imported?.error;
 label.textContent=imported?.error?'가져온 이전 기록을 불러오지 못했습니다':imported?.loading?'가져온 이전 기록 확인 중…':`가져온 이전 기록 ${imported?.shown??0}/${imported?.total??0}개 표시`;
}
function storedPending(){try{return JSON.parse(sessionStorage.getItem(pendingKey()));}catch{return null;}}
// The reason first in plain words; the status code stays for support.
const requestFailure=status=>({401:'로그인이 필요합니다',403:'이 화면에서 할 수 없는 요청입니다',404:'대상을 찾지 못했습니다',409:'지금 상태에서는 할 수 없습니다',413:'보낼 내용이 너무 큽니다',429:'요청이 많습니다'})[status]??(status>=500?'서버가 응답하지 못했습니다':'요청을 처리하지 못했습니다');
// The server may legitimately work longer on these; giving up earlier would report a running request as unknown.
const slowRequest=/^\/api\/(tasks|claude-import|codex-import|account-profiles|branch-pull)\b|\/(archive|resume|settings|handoff(\/check)?)$/;
const requestTimeout=(path,method)=>path.endsWith('/upload')?65000:path.includes('/command-cards')||path.startsWith('/api/branch-remote')?120000:method==='POST'&&slowRequest.test(path)?140000:15000;
async function api(path,{method='GET',body,signal,keepalive=false}={}){
  const usedToken=token;
  let r;try{r=await fetch(path,{method,keepalive,headers:{...versionHeaders,'X-Merry-Protocol':'1',...(token?{Authorization:`Bearer ${token}`} : {}),...(deviceServerId?{'X-Merry-Server-Id':deviceServerId}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:signal??AbortSignal.timeout(requestTimeout(path,method))});}
  // No status: connection recovery still treats it as unavailable, and it is never marked as rejected.
  catch(error){throw Error(error?.name==='TimeoutError'?'서버 응답이 늦어 결과를 확인하지 못했습니다.':'서버에 연결하지 못했습니다. 네트워크와 서버 상태를 확인해 주세요.',{cause:error});}
  if(r.status===426)throw Object.assign(Error('서버와 화면 버전이 맞지 않습니다. 입력 내용을 보관한 뒤 새로고침해 주세요. 이 요청은 실행되지 않았습니다.'),{status:426,rejected:true});
  if(r.status===401&&path!=='/api/pair'){if(usedToken&&usedToken===token)clearLogin('로그인이 만료됐습니다. 다시 연결해 주세요.','expired');throw Object.assign(Error('로그인 정보를 확인하고 다시 연결해 주세요.'),{status:401,rejected:path.endsWith('/upload')});}
  if(!r.ok){const error=Object.assign(Error(`${requestFailure(r.status)} (오류 ${r.status}). 상태를 다시 확인해 주세요.`),{status:r.status});if(path.startsWith('/api/voice/')){
    try{const detail=await r.json();error.reason=detail.reason;error.remaining=detail.remaining;}catch{}
    throw error;
  }
  if(path.endsWith('/upload')||path==='/api/session-terminal'||path.startsWith('/api/tasks')||path.startsWith('/api/claude-import')||path.startsWith('/api/codex-import')||path==='/api/account-profiles'||path==='/api/pair'||path.includes('/permissions/')||/\/(file|directory|resume)$/.test(path.split('?')[0])||path==='/api/navigation'||path.startsWith('/api/branch')||path.endsWith('/settings')||path.endsWith('/archive')||path.endsWith('/file-save')){try{const detail=await r.json();error.rejected=detail.rejected===true;error.reason=detail.reason;if((error.rejected||detail.reason==='RUNNER_SETUP')&&typeof detail.error==='string')error.message=detail.error;}catch{}}throw error;}
  return r.json();
}
const usagePanel=workspaceLayout?createUsagePanel({root:$('usage-info'),api,messages:()=>messages}):null;
const attachmentComposer=workspaceLayout?createAttachmentComposer({form:$('send-form'),prompt:$('prompt'),context:()=>({id:sessionId,active:session?.active,connected,busy,pending:actions?.pending}),upload:(id,body)=>api(`/api/sessions/${id}/upload`,{method:'POST',body}),changed:()=>render(),notice}):null;
const voiceInput=workspaceLayout?setupVoiceInput({form:$('send-form'),prompt:$('prompt'),focus:focusPrompt,context:()=>token&&sessionId||'',changed:()=>render()}):null;
const base=()=>`/api/sessions/${sessionId}`;

// Native workspaces load bundled voice assets. Remote workspaces load verified updates.
let setVoiceActivation=()=>{},voiceCheckTimer;
function showVoiceAvailability(config){
  clearTimeout(voiceCheckTimer);
  setVoiceActivation(config.voiceActivation);
  if(!workspaceLayout||!config.voiceChecking)return;
  // While the Mac checks its subscription, refresh only availability, not every conversation.
  const auth=token;
  const timer=voiceCheckTimer=setTimeout(async()=>{
    if(!auth||token!==auth||document.hidden)return;
    try{
      const next=await api('/config');
      if(token===auth&&voiceCheckTimer===timer)showVoiceAvailability(next);
    }catch{/* The normal catalog refresh will try again. */}
  },1000);
}
if(workspaceLayout){
  const button=document.createElement('button');
  button.id='open-voice';
  button.type='button';
  button.textContent='AI 대화 모드';
  button.setAttribute('aria-haspopup','dialog');
  let activation,closeVoice;
  setVoiceActivation=next=>{
    if(activation===next)return;
    activation=next;
    closeVoice?.();
    if(activation)document.querySelector('.topbar-actions').prepend(button);
    else button.remove();
  };
  function ended(id,reason){
    if(!token||activation!==id)return;
    const reset=['inactive','access','quota'].includes(reason);
    if(reset)setVoiceActivation(undefined);
    else closeVoice?.();
    if(reason==='quota')notice('구독 사용 한도에 도달했습니다. 입력창의 받아쓰기는 계속 사용할 수 있습니다.');
    else if(reset)notice('이 Mac에서 AI 대화 모드의 구독 연결을 확인하세요. 입력창의 받아쓰기는 계속 사용할 수 있습니다.');
    else if(reason==='expired')notice('AI 대화가 종료됐습니다. 다시 열면 새 대화를 시작합니다.');
    else notice('AI 대화 연결이 끊겼습니다. 자동으로 재전송하지 않습니다. 다시 열어 주세요.');
  }
  async function watchPanel(details,signal){
    try{
      while(!signal.aborted){
        const r=await api('/api/voice/watch',{method:'POST',body:details,signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
        if(!r.active){if(!signal.aborted)ended(details.activation,r.reason);return;}
      }
    }catch(error){if(!signal.aborted)ended(details.activation,error.reason);}
  }

  function voiceRows(){
    return trialSessions.map(config=>{
      const card=sessionCards.get(config.id);
      const {title,project,engine,state}=sessionPresentation({...config,firstPrompt:firstPrompts.get(config.id)},card?.snapshot,{stale:card?.stale});
      return {id:config.id,title,project,engine,state};
    });
  }

  async function voiceDelegations(filter,signal){
    const source=sessionId,mine=epoch;
    if(!source||!token||!connected)throw Error('먼저 작업 대화를 열어 주세요.');
    // Only read the selected conversation. Do not wake or message the peers.
    const [history,overview,config]=await Promise.all([
      api(base()+'/messages?limit=200',{signal}),
      filter==='replied'?null:api('/api/delegations?session='+source,{signal}).catch(()=>null),
      api('/config',{signal})
    ]);
    signal.throwIfAborted();
    const visible=new Set(config.sessions.filter(s=>!s.hidden).map(s=>s.id));
    if(epoch!==mine||!visible.has(source)||!token)throw Error('대화를 다시 확인해 주세요.');
    const rows=voiceRows().filter(r=>r.id!==source&&visible.has(r.id));
    const waiting=overview?.states?.[source]?.waiting??[];
    return {rows:delegatedResults(rows,history.messages,waiting,filter),partial:!!history.page?.hasMore,
      unavailable:filter!=='replied'&&!overview};
  }

  async function openVoiceTarget({action,id,text,otherId},signal){
    if(!token||busy||taskCreating||voiceInput?.active||!trialSessions.some(item=>item.id===id)){
      throw Error('작업 상태가 바뀌었습니다. 목록을 다시 확인해 주세요.');
    }
    const peer=action==='delegate'||action==='compare';
    if(peer){
      const mine=epoch,source=sessionId;
      if(!source||!connected||session?.id!==source||session.metadata?.flavor==='agy')throw Error('Claude 또는 Codex 대화에서 요청해 주세요.');
      const config=await api('/config',{signal});
      signal.throwIfAborted();
      const visible=new Set(config.sessions.filter(s=>!s.hidden).map(s=>s.id));
      if(mine!==epoch||!token||!connected||!visible.has(source)||voiceInput?.active||taskCreating)throw Error('작업 상태가 바뀌었습니다. 다시 확인해 주세요.');
      const rows=voiceRows().filter(r=>r.id!==source&&visible.has(r.id));
      const draft=peerDraft({action,id,otherId,text},rows);
      putVoiceDraft(draft);
      workspaceDrawer(false);workspacePanel('chat');fileTabs?.show(null);
      const name=key=>rows.find(r=>r.id===key).title;
      return {title:name(id),text:action==='compare'?'#'+name(id)+' · #'+name(otherId):text};
    }
    const expected=epoch+Number(id!==sessionId);
    if(id!==sessionId)await selectSession(id);
    else await refresh();
    signal.throwIfAborted();
    if(expected!==epoch||!token||id!==sessionId||session?.id!==id)throw Error('대화 전환을 확인하지 못했습니다.');
    if(!$('new-task-panel').hidden)$('close-new-task').click();
    workspaceDrawer(false);
    workspacePanel('chat');
    fileTabs?.show(null);
    if(action==='files'){
      workspacePanel('files');
      openPath('','directory');
      return;
    }
    if(action==='changes'){
      revealInPanel('git-review');
      gitReview.load(true);
      return;
    }
    if(action==='result'){
      return {title:$('title').textContent,text:latestAnswer(messages)??'현재 이력에 표시할 답변이 없습니다.'};
    }
    if(action==='draft')putVoiceDraft(text);
  }
  function putVoiceDraft(text){
    const prompt=$('prompt');
    if(prompt.value||attachmentComposer?.count||actions?.pending||busy||prompt.readOnly||prompt.disabled||!$('new-task-panel').hidden){
      throw Error('작성 중인 내용이나 처리 중인 요청을 먼저 확인해 주세요.');
    }
    prompt.value=text;
    prompt.dispatchEvent(new Event('input',{bubbles:true}));
    notice('지시 대상과 내용을 확인한 뒤 보내세요.');
  }

  async function loadVoice(version){
    const path='/voice-control.mjs?v='+version;
    if($('voice-style')?.dataset.version===String(version))return import(path);
    const style=document.createElement('link');
    style.rel='stylesheet';
    style.href='/voice-control.css?v='+version;
    style.dataset.version=version;
    const ready=new Promise((resolve,reject)=>{style.onload=resolve;style.onerror=reject;});
    document.head.append(style);
    try{
      const [module]=await Promise.all([import(path),ready]);
      $('voice-style')?.remove();
      style.id='voice-style';
      return module;
    }catch{style.remove();throw Error('AI 대화 모드를 열 수 없습니다. 화면을 새로고침해 주세요.');}
  }

  button.onclick=async()=>{
    const id=activation;
    if(!token||!id||button.disabled)return;
    if(voiceInput?.active){notice('받아쓰기를 먼저 마쳐 주세요.');return;}
    const mine=epoch;
    button.disabled=true;
    button.textContent='준비 중…';
    let release;
    try{
      await refreshCatalog();
      if(mine!==epoch||!token||document.hidden||id!==activation)return;
      const info=await api('/api/voice/module',{method:'POST',body:{activation:id}});
      const details={panel:info.panel,version:info.version,activation:id,provider:info.provider};
      const watcher=new AbortController();
      release=()=>{
        if(watcher.signal.aborted)return;
        watcher.abort();
        void api('/api/voice/close',{method:'POST',body:details,keepalive:true}).catch(()=>{});
      };
      if(!info.live||info.activation!==id||!info.panel)throw Error('AI 대화 설정이 바뀌었습니다. 다시 열어 주세요.');
      const {showVoice}=await loadVoice(info.version);
      if(mine!==epoch||!token||document.hidden||id!==activation){release();return;}
      const touch=()=>{if(!watcher.signal.aborted)void api('/api/voice/touch',{method:'POST',body:details}).catch(()=>{});};
      async function interpretText(text,signal){
        const body={...details,requestId:crypto.randomUUID(),text};
        try{
          const answer=await api('/api/voice/turn',{method:'POST',body,signal:AbortSignal.any([signal,watcher.signal,AbortSignal.timeout(60000)])});
          const {remaining,...command}=answer;
          info.remaining=remaining;
          return command;
        }catch(error){
          if(watcher.signal.aborted||signal.aborted)throw error;
          if(error.status===429){
            info.remaining=0;
            throw Error('이 Mac의 이번 실행 한도에 도달했습니다.');
          }
          if(error.reason==='unclear'){
            info.remaining=error.remaining;
            throw Error('대화 이름이나 번호와 원하는 작업을 다시 말씀해 주세요.');
          }
          ended(id,error.reason);
          throw error;
        }
      }
      closeVoice=showVoice({
        // The panel asks for these only when the user acts, so its buttons count as use too.
        context:()=>epoch,current:()=>sessionId,rows:()=>{touch();return voiceRows();},open:(...args)=>{touch();return openVoiceTarget(...args);},
        delegated:(...args)=>{touch();return voiceDelegations(...args);},
        closed:()=>{release();closeVoice=null;},
        dictating:()=>voiceInput.active,recognition:voiceInput.recognition,recognize:voiceInput.command,interpretText
      },info,{});
      void watchPanel(details,watcher.signal);
    }catch(error){
      release?.();
      if(error.status===409||error.status===403)ended(id,'inactive');
      else if(mine===epoch&&activation===id)notice(error.status===429?'열린 AI 대화가 많습니다. 다른 창을 닫고 다시 열어 주세요.':error.message);
    }
    finally{button.disabled=false;button.textContent='AI 대화 모드';}
  };
}

// Pinned sessions: branchTurn marks a sent turn whose end (HAPI 'ready' event after seq) triggers the branch check.
const branchPin=workspaceLayout&&$('branch-pin')?createBranchPin({api,section:$('branch-pin'),banner:$('branch-banner'),changed:()=>refreshCatalog().catch(()=>{}),shown:()=>renderProjects()}):null;let branchTurn=null;
const fileTabs=workspaceLayout&&$('center-tabs')?createFileTabs({api,base,strip:$('center-tabs'),view:$('file-view'),host:document.querySelector('.conversation'),notice,editable:()=>fileEditEnabled,save:(path,content,expectedHash)=>api(base()+'/file-save',{method:'POST',body:{path,content,expectedHash}})}):null;
const fileTree=fileTabs?createFileTree({api,base,list:$('entries'),open:(path,size)=>openFile(path,size),error:e=>fileError(e),active:()=>fileTabs.active}):null;
if(fileTree)$('up').hidden=true;
// Commands the chat cannot carry run in the official CLI on the same session (HAPI `resume`): Claude moves there until
// the app sends again; Codex shares the running session. The typed command is copied for pasting.
async function openSessionTerminal(command=''){
 if(terminalBusy||!sessionId||!sessionTerminalEnabled||session?.metadata?.flavor==='agy')return;
 let copied=false;if(command)try{navigator.clipboard.writeText(command).catch(()=>{});copied=true;}catch{}
 terminalBusy=true;render();const owner=sessionId;
 try{const r=await api('/api/session-terminal',{method:'POST',body:{id:owner}});if(owner!==sessionId)return;
  $('terminal-offer')?.remove();
  notice(`터미널에서 같은 세션을 열었습니다.${copied?` ${command}를 복사해 두었으니 터미널에 붙여넣으세요.`:''} ${r?.agent==='codex'?'Codex는 앱과 함께 쓸 수 있습니다.':'앱에서 메시지를 보내면 세션이 앱으로 돌아옵니다.'}`);
 }catch(e){if(owner===sessionId)notice(e.message+' 자동으로 다시 열지 않습니다.');}
 finally{terminalBusy=false;render();}
}
function offerTerminal(command){
 if(session?.metadata?.flavor==='agy'){notice('이 명령은 Gemini 대화 화면에서 지원되지 않습니다.');return;}
 let box=$('terminal-offer');if(!box){box=document.createElement('div');box.id='terminal-offer';box.className='terminal-offer';box.setAttribute('role','status');$('composer-activity').before(box);}
 const text=document.createElement('p'),open=document.createElement('button'),close=document.createElement('button');
 text.textContent=`${command.split(/\s/)[0]}는 공식 CLI 화면이 필요한 명령입니다. 같은 세션을 터미널에서 열어 입력하세요. 대화는 이 앱에도 이어서 기록됩니다.`;
 open.type=close.type='button';open.className='primary';open.textContent='터미널에서 이 세션 이어가기';open.onclick=()=>openSessionTerminal(command);close.textContent='닫기';close.onclick=()=>box.remove();
 box.replaceChildren(text,open,close);open.disabled=!sessionTerminalEnabled||terminalBusy;
 if(!sessionTerminalEnabled)text.textContent+=' 터미널은 서버 Mac의 앱 화면에서만 열 수 있습니다.';
}

// Programmatic value changes (clear after send, handoff prefill, draft restore) fire no input event.
let fittedPrompt=null,sessionEditor,loadingEditor;
function focusPrompt(){(sessionEditor??$('prompt')).focus({preventScroll:true});}
function resetSessionEditor(){
 loadingEditor=null;sessionEditor?.destroy();sessionEditor=null;fittedPrompt=null;
}
function fitPrompt(){
 const input=$('prompt');if(!input)return;
 fittedPrompt=input.value;
 if(sessionEditor){
  if(input.value){sessionEditor.sync();return;}
  // A final Backspace may be inside an editor update. Destroy only after it finishes.
  const previous=sessionEditor;
  queueMicrotask(()=>{if(previous===sessionEditor&&!input.value){resetSessionEditor();fitPrompt();}});
  return;
 }
 input.style.height='auto';input.style.height=Math.min(input.scrollHeight,180)+'px';
 if(!loadingEditor&&input.value.includes('](/sessions/')&&!sessionCitations(input.value).next().done){
  const load=loadingEditor=import('/session-chips.mjs');
  load.then(({mountSessionEditor})=>{
   if(loadingEditor===load&&!sessionCitations(input.value).next().done)sessionEditor=mountSessionEditor(input);
  }).catch(()=>{if(loadingEditor===load)notice('이름표를 불러오지 못해 대화 링크를 글자로 표시합니다.');})
    .finally(()=>{if(loadingEditor===load)loadingEditor=null;});
 }
}
function render(){
  if(workspaceLayout&&messages.length)$('messages').removeAttribute('data-empty');
  if(workspaceLayout&&$('prompt').value!==fittedPrompt)fitPrompt();
  $('session-select').disabled=busy;
  const relation=trialSessions.find(s=>s.id===sessionId),nextAgent=session?.metadata?.flavor==='codex'?'Claude':'Codex';
  $('new-handoff').textContent=handoffState==='created'?'기존 인계 세션 열기':`새 ${nextAgent} 세션으로 인계 준비`;
  $('handoff-state').textContent=!handoffEnabled?'':handoffState==='pending'?'생성 응답을 기다리거나 결과 ID를 받지 못한 상태입니다. 결과 확인만 하며 새로 만들지 않습니다. 계속 이 상태면 서버 확인이 필요합니다.':handoffState==='verifying'?'만들어진 대화를 기억해 두었습니다. ‘결과 확인’으로 다시 열 수 있습니다.':handoffState==='created'?'이 출처의 인계 세션이 있습니다. 다시 만들지 않고 기존 세션을 엽니다.':'';
  $('check-handoff').hidden=!handoffEnabled||!['pending','verifying'].includes(handoffState);
  $('check-handoff').disabled=busy||!connected;
  $('new-handoff').disabled=!!session?.resumeUnconfirmed||handoffEnabled&&!['none','created'].includes(handoffState)||busy||!connected||!session||session.thinking||!!actions?.pending||Object.keys(session?.agentState?.requests??{}).length>0;
  if(workspaceLayout)$('handoff-controls').hidden=!handoffEnabled&&!runnerHandoff&&!relation?.parentId;
  if(handoffChoice){
   $('handoff-options').hidden=!handoffEnabled&&!runnerHandoff;
   $('menu-handoff').hidden=!session||$('handoff-options').hidden;
   handoffChoice.disabled=busy||taskCreating;
  }
 $('parent-session').hidden=!relation?.parentId;$('parent-session').disabled=busy;
  $('lineage').textContent=relation?.parentId?`별도 인계 세션 · 출처: ${trialSessions.find(s=>s.id===relation.parentId)?.label??relation.parentId}. 원래 native 세션을 이어가는 것이 아닙니다. 맥락 전송은 별도입니다.`:'';
  $('older').disabled=loadingHistory||!connected||!history.hasMore||history.limited||messages.length>=1000;
  renderHistorySummary();
  $('handoff').disabled=!!session?.resumeUnconfirmed||busy||!connected||!session||session.thinking||!!actions?.pending;
  $('title').textContent=session?.metadata?.name??'시험 세션';
  const waiting=Object.keys(session?.agentState?.requests??{}).length;
  const inTerminal=session?.active&&session.agentState?.controlledByUser===true;
  $('session-state').textContent=!session?'상태 확인 중':!connected?'연결 끊김 · 표시된 내용은 마지막 확인 상태':!session.active?'실행 종료 · 메시지를 보내면 같은 세션으로 이어집니다':inTerminal?'터미널에서 사용 중 · 앱에서 보내면 세션이 앱으로 돌아옵니다':waiting?'승인 대기 · 아래 요청 내용을 확인해 주세요':session.thinking?'답변 작성 중':'실행 중 · 입력 대기';
  if($('copy-session-reference'))$('copy-session-reference').disabled=!session;
  if(workspaceLayout)$('prompt').placeholder=session?.metadata?.flavor==='agy'?'다음 작업을 알려주세요…  @ 파일':'다음 작업을 알려주세요…  # 대화  @ 파일';
  if($('check-delegated'))$('check-delegated').hidden=!session||session.metadata?.flavor==='agy';
  if($('menu-terminal')){$('menu-terminal').hidden=!sessionTerminalEnabled||!session||session.metadata?.flavor==='agy';$('menu-terminal').disabled=terminalBusy||!connected;}
  if($('open-terminal')){$('terminal-controls').hidden=!sessionTerminalEnabled||session?.metadata?.flavor==='agy';$('open-terminal').disabled=terminalBusy||!connected||!session||inTerminal;$('terminal-state').textContent=inTerminal?'지금 터미널에서 이 세션을 쓰고 있습니다.':'';}
  $('send').disabled=!!voiceInput?.active||!!attachmentComposer?.uncertain||!!session?.resumeUnconfirmed||!!settingsPending()||busy||!connected||!session||waiting>0||!!actions?.pending;
  // While the engine works a sent message waits in HAPI's queue; stop asks the engine to end the current turn.
  if($('stop')){$('stop').hidden=!(session?.active&&session.thinking);$('stop').disabled=stopping||!connected;}
  if(session?.thinking&&$('session-state'))$('send').title='보내면 지금 작업이 끝난 뒤 전달됩니다';else $('send').title='보내기 (Enter) · 줄바꿈 (Shift+Enter)';
  $('retry-message').hidden=actions?.pending?.kind!=='send';
  $('retry-message').disabled=!!session?.resumeUnconfirmed||busy||!connected||!session?.active||session.thinking||waiting>0;
  $('retry-help').hidden=$('retry-message').hidden;
  $('archive').hidden=!session?.active;
  $('archive').disabled=!!session?.resumeUnconfirmed||busy||!connected||session?.thinking||session?.agentState?.controlledByUser!==false||waiting>0||!!actions?.pending||!!permissionActions?.pending||!!settingsPending();
  if(actions?.pending?.kind==='archive')$('session-state').textContent='세션이 종료됐는지 확인하지 못했습니다. ⋯ 메뉴의 ‘상태 다시 확인’을 눌러 주세요.';
  if(session?.resumeUnconfirmed||actions?.pending?.kind==='resume')$('session-state').textContent=session?.resumeUnconfirmed&&session.active&&actions?.pending?.kind!=='resume'?'앞선 재개·종료 결과를 확인하고 있습니다. 확인되면 자동으로 다시 쓸 수 있습니다.':busy?'실행 환경을 준비하고 같은 세션을 다시 열고 있습니다…':'대화가 다시 시작됐는지 확인하지 못했습니다. ⋯ 메뉴의 ‘상태 다시 확인’을 눌러 주세요.';
  if(workspaceLayout){
    const chrome=workspaceChrome({session,connected,history,loadingHistory,messageCount:messages.length,pendingKind:session?.resumeUnconfirmed?'resume':actions?.pending?.kind});
    $('composer-activity').hidden=!chrome.activity||connected&&session?.active&&(waiting>0||session.thinking&&!session.resumeUnconfirmed&&!actions?.pending);
    $('history-bar').hidden=!chrome.older;
    $('older').textContent=loadingHistory?'이전 대화 불러오는 중…':'이전 대화 더 보기';
  }
  $('connection').textContent=connectionLabels[connectionState];
  attachmentComposer?.render();renderProgress();
  renderWorkflow();
  const scroller=$('conversation-history')??$('messages'),nearBottom=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<90;
  const canFork=workspaceLayout&&session?.metadata?.capabilities?.conversationHistory?.forkAtMessage===true&&session.active&&!session.thinking&&!busy&&!actions?.pending;
  renderConversation($('messages'),messages,{engine:engineName(session?.metadata?.flavor),session,onFork:canFork?forkAt:null,onDiff:fileTabs?change=>{fileTabs.openDiff(change);if(compactSidebar.matches)workspacePanel('chat');}:null,onGitReview:workspaceLayout?()=>{revealInPanel('git-review');gitReview?.load?.(true);}:null,queued:{ids:queuedIds,busy:queueBusy,steer:canSteerSession(session),onCancel:cancelQueued,onSteer:steerQueued,onInterrupt:canInterruptSession(session)?()=>stopTurn('중지를 요청했습니다. 대기 중인 메시지가 바로 이어서 전달됩니다. 이미 바뀐 파일은 되돌리지 않습니다.'):null,stopping},peers:{titles:sessionTitles(),senders:peerSenders}});finder?.refresh();
  usagePanel?.render(session,$('info-tab')?.getAttribute('aria-expanded')==='true'&&!$('session-info').hidden);
  if(workspaceLayout){const usage=contextUsage(messages),k=v=>v>=1000?Math.round(v/1000)+'K':String(v),el=$('context-usage');
   el.hidden=!usage;el.textContent=usage?`컨텍스트 ${k(usage.used)}${usage.window?` / ${k(usage.window)} · ${Math.round(usage.used/usage.window*100)}%`:''}`:'';
   el.classList.toggle('high',!!usage?.window&&usage.used/usage.window>=0.8);
   el.title=usage?`마지막 응답 기준 · ${usage.used.toLocaleString()} 토큰${usage.window?` / 한도 ${usage.window.toLocaleString()}`:' · 한도 미보고'}`:'';}
  if(nearBottom)scroller.scrollTop=scroller.scrollHeight;
  updateJumpLatest();
  if(workspaceLayout){renderWorkspace();renderSettings();}
}
const workProgress=workspaceLayout?document.createElement('div'):null;
if(workProgress){workProgress.className='work-progress';workProgress.hidden=true;document.querySelector('.composer-wrap').prepend(workProgress);}
function renderProgress(){
 if(!workProgress)return;workProgress.hidden=!connected||!session?.active||!session?.thinking&&!Object.keys(session?.agentState?.requests??{}).length;
 if(workProgress.hidden)return;
 const start=messages.findLast(m=>m.content?.role==='user')?.createdAt;
 const latest=toolViews(messages.slice(Math.max(0,messages.findLastIndex(m=>m.content?.role==='user')))).findLast(t=>t.state==='waiting');
 const label=document.createElement('span'),time=document.createElement('time');
 label.textContent=Object.keys(session?.agentState?.requests??{}).length?'\uD655\uC778 \uB300\uAE30':latest?describeTool(latest).label+' \u00b7 '+describeTool(latest).summary:'\uC791\uC5C5 \uC911';
 time.textContent=Number.isFinite(start)?formatDuration(Math.max(0,Date.now()-start)):'';time.title='\uC694\uCCAD \uD6C4 \uACBD\uACFC \uC2DC\uAC04 (\uD655\uC778 \uB300\uAE30 \uD3EC\uD568)';workProgress.replaceChildren(label,time);
}
setInterval(renderProgress,1000);
function readable(value){return typeof value==='string'?value:JSON.stringify(value??null,null,2);}
function renderWorkflow(){
  const requests=session?.agentState?.requests??{};
  $('permissions').hidden=!Object.keys(requests).length;
  const permissionKey=JSON.stringify([sessionId,requests,busy,connected,session?.active,session?.resumeUnconfirmed,permissionActions?.pending]);
  if(permissionKey!==permissionRenderKey){permissionRenderKey=permissionKey;
  const expanded=new Set([...$('permission-list').querySelectorAll('details[open]')].map(x=>x.dataset.requestId));
  const nodes=Object.entries(requests).map(([id,request])=>{
    const card=document.createElement('article');card.className='permission-card';
    const title=document.createElement('h3');title.textContent=`${String(request.tool).replace(/^Codex(?=[A-Z])/,'Codex ')} 실행 허용`;
    const summary=document.createElement('p');summary.className='permission-summary';
    const target=String(request.arguments?.command??request.arguments?.file_path??request.arguments?.path??request.arguments?.message??'AI가 다음 작업의 허용을 요청했습니다.'),root=session?.metadata?.path;
    // Paths inside the project read better relative; the full path stays available on hover.
    summary.textContent=root&&!request.arguments?.command&&target.startsWith(root+'/')?target.slice(root.length+1):target;summary.title=target;
    const detail=document.createElement('details');detail.dataset.requestId=id;detail.open=expanded.has(id);
    const heading=document.createElement('summary');heading.textContent='요청 상세';const raw=document.createElement('pre');raw.textContent=readable(request.arguments);detail.append(heading,raw);
    const buttons=document.createElement('div');buttons.className='buttons';
    const questions=requestQuestions(session?.metadata?.flavor,request),isQuestion=['AskUserQuestion','request_user_input'].includes(request.tool);
    const unsupported=isQuestion&&!questions||new TextEncoder().encode(readable(request)).length>48000;
    for(const choice of (questions?[]:permissionChoices(session?.metadata?.flavor,request))){
      const button=document.createElement('button');button.textContent=choice.label;button.title=choice.detail??choice.label;
      button.disabled=!!session?.resumeUnconfirmed||busy||!connected||!session?.active||!!permissionActions?.pending||unsupported;
      button.onclick=()=>decidePermission(id,request,choice.action,choice.scope);buttons.append(button);
      if(choice.scope==='session'&&request.tool!=='Bash'){const scope=document.createElement('p');scope.className='permission-scope';scope.textContent=choice.detail;card.append(scope);}
    }
    const note=document.createElement('p');note.className='permission-note';note.textContent=questions?'답변은 현재 질문에만 전달되며 도구 실행 권한을 변경하지 않습니다.':unsupported?'이 질문 유형은 아직 이 화면에서 처리할 수 없습니다.':permissionActions?.pending?'결과 확인 중 · 다시 보내지 않습니다.':permissionChoices(session?.metadata?.flavor,request).some(c=>c.scope==='session')?'세션 허용은 표시된 범위에만 적용됩니다. 다른 세션에는 적용되지 않습니다.':'표시된 요청 한 건에만 적용됩니다. 이 요청은 세션 허용을 제공하지 않습니다.';
    if(isQuestion)title.textContent='답변이 필요합니다';
    card.append(title);if(questions){const key=sessionId+':'+id+':'+requestSnapshot(request);if(!questionDrafts.has(key))questionDrafts.set(key,{});card.append(questionForm(questions,questionDrafts.get(key),!!session?.resumeUnconfirmed||busy||!connected||!session?.active||!!permissionActions?.pending,answers=>{questionDecision(session.metadata.flavor,request,answers);void decidePermission(id,request,'approve','once',answers);},notice,()=>void decidePermission(id,request,'deny','once')));}else card.append(summary);const preview=renderEdit(request.arguments);if(preview)card.append(preview);card.append(detail,buttons,note);return card;
  });
  // Old Codex async questions re-registered on resume are folded together so they cannot bury current requests.
  const ids=Object.keys(requests),replayed=new Set(replayedQuestionIds(session?.metadata?.flavor,requests)),current=nodes.filter((_,i)=>!replayed.has(ids[i]));
  if(replayed.size){
   const group=document.createElement('details');group.className='replayed-questions';group.dataset.requestId='replayed-questions';group.open=expanded.has('replayed-questions');
   const heading=document.createElement('summary');heading.textContent=`이전 질문 ${replayed.size}건 · 세션을 다시 열 때 기록에서 다시 나타났습니다`;
   const note=document.createElement('p');note.className='permission-note';note.textContent='이미 답했거나 지난 질문일 수 있습니다. 필요한 질문만 펼쳐 답하고 나머지는 닫으세요. 닫기는 질문마다 거절로 전달되며 진행 중인 작업을 멈추지 않습니다.';
   const dismiss=document.createElement('button');dismiss.type='button';dismiss.textContent=`이전 질문 모두 닫기 (${replayed.size}건)`;
   dismiss.disabled=!!session?.resumeUnconfirmed||busy||!connected||!session?.active||!!permissionActions?.pending;
   dismiss.onclick=()=>void dismissReplayedQuestions([...replayed]);
   group.append(heading,note,dismiss,...nodes.filter((_,i)=>replayed.has(ids[i])));current.unshift(group);
  }
  $('permission-list').replaceChildren(...current);
  }
  // Only the older single-page layout keeps a separate tool list; the workspace shows tools inline in the chat.
  if($('tools')){const opened=new Set([...$('tools').querySelectorAll('details[open]')].map(x=>x.dataset.callId));
  const tools=toolViews(messages).map(tool=>renderTool(tool,opened.has(tool.id),session?.metadata?.path));
  $('tools').replaceChildren(...tools);$('tools-empty').hidden=tools.length>0;}
}
// Each listed question gets its own confirmed deny; stop at the first one that did not resolve.
async function dismissReplayedQuestions(ids){
 const owner=sessionId;
 for(const [index,id] of ids.entries()){
  if(sessionId!==owner)return;
  const request=session?.agentState?.requests?.[id];if(!request)continue;
  await decidePermission(id,request,'deny','once');
  if(sessionId===owner&&session?.agentState?.requests?.[id]){notice(`이전 질문 ${index}건을 닫았습니다. 나머지는 상태를 확인한 뒤 다시 닫아 주세요. 자동으로 다시 보내지 않습니다.`);return;}
 }
 if(sessionId===owner)notice('이전 질문을 모두 닫았습니다.');
}
async function decidePermission(id,request,action,scope,answers){
  if(busy||!connected||permissionActions?.pending)return;
  const mine=epoch,expected=requestSnapshot(request);busy=true;render();
  try{
    await refresh();if(mine!==epoch||!connected)return;
    const current=session?.agentState?.requests?.[id];
    if(!current||requestSnapshot(current)!==expected)throw Error('요청이 바뀌었습니다. 새 내용을 확인해 주세요.');
    const pending=permissionActions.decide(id,request,action,scope,session?.metadata?.flavor,answers);render();const result=await pending;if(result?.ok===false||result?.success===false)throw Error('승인 결과를 확인하지 못했습니다.');await refresh();notice(answers?'질문에 답변을 전달했습니다.':action==='deny'?'거절을 전달했습니다. 요청 상태를 다시 확인했습니다.':scope==='session'?'표시된 범위의 세션 허용을 전달했습니다.':'이번 요청의 허용을 전달했습니다.');
  }catch(e){if(mine===epoch)notice(e.message+' 결과를 다시 확인했고, 자동으로 다시 보내지 않습니다.');}finally{busy=false;render();}
}
async function refresh(){
  if(!token||!sessionId||!actions)return false;
  const mine=++refreshSerial,authEpoch=epoch;
  const [s,m,h]=await Promise.all([api(base()),api(base()+'/messages?limit=50'),handoffEnabled?api(base()+'/handoff'):null]);
  if(mine!==refreshSerial||authEpoch!==epoch)return false;
  handoffState=h?.state??null;session=s.session;sessionCards.set(sessionId,{snapshot:session,stale:false});const historyReset=history.latest(m);messages=history.messages;
  if(workspaceLayout)$('messages').toggleAttribute('data-empty',!messages.length);
  if(!history.hasMore&&!firstPrompts.has(sessionId)){const first=messages.map(messageView).find(v=>v?.role==='user'&&v.text?.trim());if(first)firstPrompts.set(sessionId,((fromPeer(first.localId)&&peerMessage(first.text)?.text)||first.text).trim().replace(/\s+/g,' ').slice(0,80));}
  if(confirmedDraft(messages,actions.pending,$('prompt').value.trim())){$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();}
  if(workspaceLayout&&session?.id===sessionId){
   if(sessionWorking(session)||session.active===false)unseenDone.delete(sessionId);
   const alerts=turnAlerts(alertSnapshots,new Map([[sessionId,session]]),{selectedId:sessionId,visible:!document.hidden});
   alertSnapshots.set(sessionId,session);
   if(alerts.length)showTurnAlerts(alerts);
  }
  if(branchTurn?.id===sessionId&&messages.some(m=>m.seq>branchTurn.seq&&m.content?.content?.type==='event'&&m.content.content.data?.type==='ready')){branchTurn=null;branchPin?.afterTurn(sessionId);}
  refreshQueue(mine);
  const previousPending=actions.pending,released=actions.reconcile(messages,session.active,session.resumeUnconfirmed);
  permissionActions?.reconcile(session?.agentState?.requests??{});
  if(released==='resume-not-started')notice('재개가 시작되지 않았습니다. AI 연결·로그인 상태와 원래 기록을 확인한 뒤 메시지를 다시 보내 주세요. 자동으로 다시 시도하지 않습니다.');
  else if(released==='archive-not-done')notice('세션이 종료되지 않았습니다. 계속 사용하거나 다시 종료해 주세요. 자동으로 다시 시도하지 않습니다.');
  else if(actions.pending)notice('앞서 보낸 메시지가 전달됐는지 확인하고 있습니다.');
  else if(previousPending)briefNotice(previousPending.kind==='resume'?'같은 세션을 다시 열었습니다. 대화를 이어가세요.':previousPending.kind==='archive'?'실행을 종료했습니다. 대화 기록과 파일은 보존됩니다.':'메시지가 전달됐습니다.');
  else if(historyReset)notice('이력이 변경되거나 연결 공백이 있어 최근 이력부터 다시 불러왔습니다.',{fade:true});
  render();if(workspaceLayout)loadGit();return true;
}
function scheduleRefresh(){if(refreshTimer)return;refreshTimer=setTimeout(()=>{refreshTimer=null;refresh().catch(e=>notice(e.message));},300);}
// The live connection retries on its own, so it starts even when this first read fails.
async function openStream(mine){
  let failure=null;try{await refresh();}catch(error){failure=error;}
  if(mine===epoch)stream(mine);
  if(failure)throw failure;
}
// The stream starts without being awaited; an action right after opening a conversation waits for it here.
async function untilConnected(mine=epoch){const start=Date.now();while(mine===epoch&&!connected&&Date.now()-start<4000)await new Promise(r=>setTimeout(r,50));return mine===epoch&&connected;}
async function stream(authEpoch){
  while(token&&!paused&&authEpoch===epoch){
    const controller=streamController=new AbortController();let watchdog,blocked=false;
    showConnection('connecting');
    const touch=()=>{clearTimeout(watchdog);watchdog=setTimeout(()=>controller.abort(),60000);};
    touch();
    try{
      const r=await fetch('/api/events?sessionId='+encodeURIComponent(sessionId),{headers:{...versionHeaders,'X-Merry-Protocol':'1',Authorization:`Bearer ${token}`,...(deviceServerId?{'X-Merry-Server-Id':deviceServerId}:{})},signal:controller.signal});
      if(r.status===401&&authEpoch===epoch){clearLogin('로그인이 만료됐습니다. 다시 연결해 주세요.','expired');return;}
      if(!r.ok||!r.body)throw Object.assign(Error('실시간 연결 실패'),{status:r.status});
      if(authEpoch!==epoch)return;
      // false also means a newer refresh overtook this one; the stream must still go live.
      while(!await refresh())if(authEpoch!==epoch||!token||!actions)return;
      if(authEpoch!==epoch)return;connected=true;showConnection('live');if($('notice').textContent==='연결이 끊겼습니다. 재연결 후 서버 상태와 이력을 다시 확인합니다.')notice('다시 연결했습니다. 서버 상태와 대화 이력을 확인했습니다.',{fade:true});render();touch();
      const decode=new TextDecoder();const parse=createSSEDecoder(event=>{
        if(authEpoch!==epoch)return;
        if(event.sessionId&&event.sessionId!==sessionId)return;
        if(event.type==='message-received'&&event.message){
          history.event(event.message);messages=history.messages;render();
        }
        if(event.type!=='heartbeat')scheduleRefresh();
      });
      const reader=r.body.getReader();
      while(true){const {value,done}=await reader.read();if(done)break;touch();parse(decode.decode(value,{stream:true}));}
    }catch(error){if(authEpoch===epoch&&!paused){const failure=connectionFailure(error);blocked=['denied','expired','outdated'].includes(failure);showConnection(failure);notice(failure==='outdated'?'서버와 화면 버전이 맞지 않습니다. 입력을 보관한 뒤 새로고침해 주세요.':blocked?'접근 권한이나 세션을 확인해 주세요. 자동으로 다시 시도하지 않습니다.':'연결이 끊겼습니다. 재연결 후 서버 상태와 이력을 다시 확인합니다.');}}
    finally{clearTimeout(watchdog);controller.abort();if(authEpoch===epoch){connected=false;if(connectionState==='live')showConnection('unavailable');render();}}
    if(blocked)return;
    if(!paused&&token&&authEpoch===epoch)await new Promise(r=>setTimeout(r,2000));
  }
}
async function openWorkspace(){
 const auth=token;const config=await api('/config');sessionTerminalEnabled=config.sessionTerminal===true;fileEditEnabled=config.fileEdit===true;if(!auth||token!==auth)return;showVoiceAvailability(config);importHistorySupported=config.claudeImport===true;pairingEnabled=config.pairing===true;if(workspaceLayout)$('pairing-open').hidden=!pairingEnabled;allSessionEntries=config.sessions;trialSessions=config.sessions.filter(s=>!s.hidden);navigationEnabled=!!config.navigation;if($('restore-navigation'))$('restore-navigation').hidden=!navigationEnabled;handoffEnabled=!!config.newHandoff;$('new-handoff').hidden=!handoffEnabled&&!(runnerHandoff=!!config.newTask&&!config.newHandoff);
 $('session-select').replaceChildren(...trialSessions.map(s=>{const option=document.createElement('option');option.value=s.id;option.textContent=s.label;return option;}));
 if(!trialSessions.length){
  rememberChat();$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();
  epoch++;streamController?.abort();connected=false;sessionId='';session=null;messages=[];actions=null;permissionActions=null;
  $('login').hidden=true;$('workspace').hidden=false;showConnection('empty');render();
  notice(config.newTask?.generalChat?'프로젝트 작업 또는 일반 대화를 선택하고 AI와 대화를 시작하세요.':'프로젝트를 선택하고 새 세션에서 사용할 AI를 고르세요.');
  if(workspaceLayout){await configureTasks(config);refreshCatalog();}workspaceOpened=true;return;
 }
 const last=readWorkspaceSession(sessionStorage,deviceStorage,deviceServerId);
 let restored;try{restored=workspaceSelection(trialSessions,location.hash,last);}catch(error){notice(error.message);throw error;}
 $('login').hidden=true;$('workspace').hidden=false;
 if(restored===sessionId&&actions){$('session-select').value=sessionId;const mine=++epoch;streamController?.abort();await openStream(mine);}else await selectSession(restored);
 if(location.hash)window.history.replaceState(null,'',location.pathname+location.search);
 if(workspaceLayout){await configureTasks(config);refreshCatalog();}workspaceOpened=true;
}
// A QR link carries the one-time code in the fragment: take it out of the address and pre-fill the login.
// An installed app (or a QR login) usually wants to stay signed in, so that choice starts checked there.
{const code=/^#code=([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(location.hash)?.[1];if(code){window.history.replaceState(null,'',location.pathname+location.search);$('token').value=code;}
 if(code||matchMedia('(display-mode: standalone)').matches||navigator.standalone===true){$('remember-device').checked=true;$('remember-login').checked=false;}}
$('login-form').addEventListener('submit',async e=>{
 e.preventDefault();recovery?.stop();epoch++;streamController?.abort();token='';deviceServerId='';clearDeviceLogin(deviceStorage);saveTabToken(sessionStorage,'',false);const button=e.submitter;button.disabled=true;const credential=$('token').value;$('token').value='';const attempt=epoch;
 try{
  if($('remember-device').checked){
   const identity=await fetch('/api/server-identity',{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!identity.ok)throw Error('서버 신원을 확인할 수 없어 로그인하지 않았습니다.');
   const id=(await identity.json()).serverId;if(attempt!==epoch)return;if(!validServerId(id))throw Error('서버 신원을 확인할 수 없습니다.');
   deviceServerId=id;
  }
  // An 8-character XXXX-XXXX value is a one-time pairing code, never an access token.
  const result=/^[A-Za-z0-9]{4}[-\s]?[A-Za-z0-9]{4}$/.test(credential.trim())?await api('/api/pair',{method:'POST',body:{code:credential.trim(),...($('remember-device').checked?{device:deviceLabel()}:{})}}):await api('/api/auth',{method:'POST',body:{accessToken:credential}});
  if(attempt!==epoch)return;
  if(typeof result.token!=='string'||!result.token)throw Error('로그인 응답을 확인하지 못했습니다.');
  token=result.token;
  const saved=$('remember-device').checked?saveDeviceLogin(deviceStorage,token,deviceServerId,undefined,result.device):saveTabToken(sessionStorage,token,$('remember-login').checked);
  beginRecovery();scheduleDeviceRefresh();if(!saved)notice('로그인 정보를 보관할 수 없어 다시 열면 재로그인이 필요합니다.');
 }catch(e){if(attempt===epoch)notice(e.message);}finally{button.disabled=false;}
});
const paletteRank=st=>({amber:0,done:1,working:2})[st.dot]??3;
async function selectSession(id){
  voiceInput?.cancel();
  if(id!==sessionId&&fileTabs&&!fileTabs.confirmDiscard()){if($('session-select'))$('session-select').value=sessionId;return;}
  unseenDone.delete(id);if(workspaceLayout)$('messages').removeAttribute('data-empty');
  rememberChat();resetSessionEditor();importedHistory?.load(id,importHistorySupported);
  if(handoffChoice&&id!==sessionId){handoffChoice.value='summary';previewHandoff();}
  if(workspaceLayout&&!taskCreating){$('new-task-panel').hidden=true;document.body.classList.remove('creating-workspace');}
  saveWorkspaceSession(sessionStorage,deviceStorage,deviceServerId,id);
  epoch++;refreshSerial++;fileSerial++;streamController?.abort();clearTimeout(refreshTimer);refreshTimer=null;
  settingsSerial++;settingsData=null;settingsOwner='';settingsLoading=false;commandSuggest?.reset();fileMentions?.reset();
  if(workspaceLayout){$('composer-settings').close();$('composer-settings').hidden=true;for(const id of ['model-chip','effort-chip','permissionMode-chip'])$(id).setAttribute('aria-expanded','false');$('setting-model').replaceChildren();$('setting-effort').replaceChildren();$('setting-extras').replaceChildren();$('setting-permissionMode').replaceChildren();$('permission-description').textContent='';$('settings-source').textContent='';$('settings-status').textContent='이 세션의 설정을 조회해 주세요.';}
  sessionId=id;branchTurn=null;fileTabs?.clear();fileTree?.clear();branchPin?.load(id);$('terminal-offer')?.remove();if(workspaceLayout){selectedProject=sessionProject(projectCatalog,trialSessions.find(s=>s.id===id),selectedProject);renderProjects();}session=null;messages=[];history=createHistory();loadingHistory=false;handoffState=null;connected=false;paused=false;directory='';selectedFile='';fileLoaded=false;lastFileRequest=null;fileFeedback('');
  let draft=chatDrafts.read(id);try{const kept=JSON.parse(sessionStorage.getItem('maricode-desktop-draft')||'null');if(kept?.id===id){sessionStorage.removeItem('maricode-desktop-draft');draft={text:kept.text??'',note:kept.note??''};}}catch{}$('handoff-note').textContent=draft.note;$('prompt').value=draft.text;$('prompt').style.height='auto';$('entries').replaceChildren();$('file-content').textContent='';$('file-title').textContent='';
  $('stream-toggle').textContent='실시간 연결 끊기';$('session-select').value=id;
  const permissionKey=`hapi-permission-pending:${id}`;
  permissionActions=createPermissionActions({pending:sessionStorage.getItem(permissionKey),save:p=>{if(p)sessionStorage.setItem(permissionKey,p);else sessionStorage.removeItem(permissionKey);},post:(requestId,action,body)=>api(`/api/sessions/${id}/permissions/${encodeURIComponent(requestId)}/${action}`,{method:'POST',body})});
  const key=`hapi-d1-pending:${id}`;
  actions=createActions({pending:storedPending(),save:p=>{if(p)sessionStorage.setItem(key,JSON.stringify(p));else sessionStorage.removeItem(key);},post:async(kind,body)=>{
    const r=await api(`/api/sessions/${id}`+(kind==='send'?'/messages':kind==='state'?'/messages/queued-state':kind==='archive'?'/archive':'/resume'),{method:'POST',body});
    if(r.type==='error'||r.ok===false)throw Error('요청을 완료하지 못했습니다. 상태를 다시 확인해 주세요.');
    if(r.sessionId&&r.sessionId!==id)throw Error('재개된 세션 식별자가 바뀌었습니다. 자동 전환하지 않습니다.');
    return r;
  }});
  const selectedEpoch=epoch;tab(false);render();void loadDelegations();await openStream(selectedEpoch);
  // Opening a conversation means typing next. Touch devices skip it (no surprise keyboard), and focus already in a field stays.
  if(selectedEpoch===epoch&&workspaceLayout&&matchMedia('(pointer:fine)').matches&&!$('prompt').disabled&&!document.activeElement?.closest?.('input,textarea,select,[contenteditable="true"]'))focusPrompt();
}
$('session-select').onchange=()=>selectSession($('session-select').value).catch(e=>notice(e.message));
// A device registered at the server renews its 4-hour login before it ends, and once more if a request finds it ended.
let deviceRefreshTimer=null,deviceRefreshing=null;
function scheduleDeviceRefresh(){clearTimeout(deviceRefreshTimer);const saved=readDeviceLogin(deviceStorage);if(!saved?.refresh||saved.token!==token)return;
 deviceRefreshTimer=setTimeout(()=>void refreshDevice(),Math.max(0,(saved.expires-600)*1000-Date.now()));}
function refreshDevice(){
 deviceRefreshing??=refreshDeviceLogin(deviceStorage,fetch).then(next=>{if(!next?.token)return false;token=next.token;deviceServerId=next.serverId;scheduleDeviceRefresh();return true;},e=>{notice(e.message);return false;}).finally(()=>{deviceRefreshing=null;});
 return deviceRefreshing;
}
function clearLogin(message,state='login-needed'){
 clearTimeout(voiceCheckTimer);voiceCheckTimer=null;
 setVoiceActivation(undefined);
 voiceInput?.cancel();
 // Only a refused refresh ends the device login; a network failure keeps it for the next reload.
 if(state==='expired'&&!desktopLogin&&readDeviceLogin(deviceStorage)?.refresh){const used=token;void refreshDevice().then(ok=>{if(token!==used&&ok){notice('로그인을 갱신했습니다. 실패한 요청은 다시 보내지 않았으니 결과를 확인한 뒤 다시 시도해 주세요.');beginRecovery();}else if(!ok&&readDeviceLogin(deviceStorage)?.refresh){showConnection('unavailable');}else if(!ok)clearLogin(message,'login-needed');});return;}
 clearTimeout(deviceRefreshTimer);
 // Mac app: an expired login (4h) gets a fresh one from the app instead of the login screen; the unsent draft is kept.
 if(state==='expired'&&desktopLogin&&desktopRelogin(sessionStorage)){rememberChat();const d=chatDrafts.read(sessionId);try{if(sessionId&&(d.text||d.note))sessionStorage.setItem('maricode-desktop-draft',JSON.stringify({id:sessionId,...d}));}catch{}recovery?.stop();epoch++;streamController?.abort();token='';notice('로그인이 만료되어 다시 연결합니다.');location.replace('/workspace');return;}
  sessionTerminalEnabled=false;fileEditEnabled=false;$('terminal-offer')?.remove();attachmentComposer?.clearAll();usagePanel?.clear();questionDrafts.clear();chatDrafts.clear();if($('navigation-dialog'))closeNavigation();
  recovery?.stop();
  saveTabToken(sessionStorage,'',false);clearDeviceLogin(deviceStorage);deviceServerId='';
  catalogSerial++;delegations={};peerSenders={};sessionCards.clear();firstPrompts.clear();alertSnapshots.clear();unseenDone.clear();catalogChecked=null;cardSignature='';sidebarSessions=[];fileMentions?.reset();resetSessionEditor();
  epoch++;refreshSerial++;fileSerial++;streamController?.abort();clearTimeout(refreshTimer);refreshTimer=null;token='';session=null;messages=[];connected=false;permissionActions=null;
  if(workspaceLayout){$('account-list').replaceChildren();$('account-host').textContent='연결 상태를 확인해 주세요.';$('account-notice').textContent='';}
  $('workspace').hidden=true;$('login').hidden=false;fileTabs?.clear();$('messages').replaceChildren();$('file-content').textContent='';$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();showConnection(state);render();notice(message);
}
// Logging out also ends this device's registration at the server (best effort: unused ones expire in 30 days).
$('logout').onclick=()=>{const saved=readDeviceLogin(deviceStorage);if(saved?.refresh)fetch('/api/device-refresh',{method:'POST',credentials:'omit',headers:{...versionHeaders,'X-Merry-Protocol':'1','Content-Type':'application/json'},body:JSON.stringify({...saved.refresh,action:'forget'})}).catch(()=>{});clearLogin('로그아웃했습니다. 보관한 인증 토큰을 삭제했습니다. 불확실한 전송의 식별자는 재로그인 후 확인합니다.');};
$('older').onclick=async()=>{
  if($('older').disabled)return;
  const mine=epoch,held=history,cursor=history.cursor;loadingHistory=true;render();
  try{
    if(cursor?.at==null||cursor?.seq==null)throw Error('이전 이력 위치를 확인하지 못했습니다.');
    const page=await api(base()+`/messages?limit=50&beforeAt=${cursor.at}&beforeSeq=${cursor.seq}`);
    if(mine!==epoch||held!==history||cursor!==history.cursor)return;
    if(!history.older(page)){await refresh();notice('이력이 변경돼 최근 내용부터 다시 확인했습니다.',{fade:true});return;}
    const panel=$('conversation-history')??$('messages'),height=panel.scrollHeight,top=panel.scrollTop;
    messages=history.messages;render();if(messages.length>200)void loadDelegations();panel.scrollTop=top+(panel.scrollHeight-height);
    notice('이전 이력을 추가로 불러왔습니다.',{fade:true});
  }catch(e){if(mine===epoch)notice(e.message);}finally{if(mine===epoch){loadingHistory=false;render();}}
};
$('sync').onclick=()=>Promise.resolve(connectionState==='live'?refresh():reconnect()).catch(e=>notice(e.message));
$('stream-toggle').onclick=()=>{
  paused=!paused;epoch++;streamController?.abort();connected=false;
  $('stream-toggle').textContent=paused?'다시 연결':'실시간 연결 끊기';showConnection(paused?'paused':'connecting');render();
  if(!paused)stream(epoch);
};
$('send-form').addEventListener('submit',async e=>{
  e.preventDefault();if($('send').disabled)return;
  const text=$('prompt').value.trim();if(!text&&!attachmentComposer?.count)return;
  const mine=epoch;let submitted=false;busy=true;render();
  try{
    if(chatCommandName(text)){
      let catalog=null;try{catalog=await api(base()+'/slash-commands');}catch{}
      if(mine!==epoch)return;
      if(!catalog?.success||!chatCommandSupported(session?.metadata?.flavor,text,catalog.commands)){notice('채팅으로 보내지 않았습니다. 입력은 그대로 있습니다.');offerTerminal(text);return;}
    }
    await refresh();if(mine!==epoch||!connected)return;
    if(branchPin&&(await branchPin.beforeSend(sessionId)!=='send'||mine!==epoch))return;
    // An ended session resumes first; the message goes out only after the resume is confirmed (never resent blind).
    if(!session.active&&!actions.pending&&!session.resumeUnconfirmed){
     const resumed=await resumeForAction('같은 세션을 다시 열고 있습니다. 열리면 메시지를 보냅니다…');
     if(mine!==epoch)return;
     if(!resumed){notice('세션 재개를 아직 확인하지 못해 메시지는 보내지 않았습니다. 입력은 그대로 있습니다. 상태를 확인한 뒤 다시 보내 주세요.');return;}
    }
    if(!session.active||Object.keys(session.agentState?.requests??{}).length||actions.pending)return;
    const attachments=await attachmentComposer?.prepare()??[];if(mine!==epoch)return;submitted=true;if(branchPin?.pinned)branchTurn={id:sessionId,seq:Math.max(0,...messages.map(m=>m.seq??0))};const result=actions.send(text,fitPreviews(text,attachments));render();await result;if(mine!==epoch)return;if($('prompt').value.trim()===text){$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();}await refresh();
  }catch(e){if(mine===epoch)notice(submitted&&!actions.pending?'서버 이력에서 전송을 확인했습니다.':e.message+' 메시지는 자동으로 다시 보내지 않습니다.');}finally{busy=false;render();}
});
$('retry-message').onclick=async()=>{
  if($('retry-message').disabled)return;
  const mine=epoch,text=$('prompt').value.trim();busy=true;render();
  try{
    await refresh();if(mine!==epoch||!connected||!session?.active||session.thinking||Object.keys(session.agentState?.requests??{}).length)return;
    if(!actions.pending){notice('메시지가 이미 전달된 것을 확인했습니다. 다시 보내지 않았습니다.');return;}
    await actions.retry(text,fitPreviews(text,attachmentComposer?.metadata()??[]));if(mine!==epoch)return;
    if($('prompt').value.trim()===text){$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();}
    await refresh();
  }catch(e){if(mine===epoch)notice(e.message+' 자동으로 다시 보내지 않습니다.');}finally{busy=false;render();}
};
$('handoff').onclick=async()=>{
  if($('handoff').disabled)return;
  if($('prompt').value.trim()){notice('입력 중인 메시지를 먼저 보내거나 지워 주세요.');return;}
  const mine=epoch,source=trialSessions.find(s=>s.id===sessionId),target=trialSessions.find(s=>s.id!==sessionId),purpose=selectedPurpose();
  busy=true;render();
  try{
    if(!target)throw Error('전달할 다른 시험 세션이 없습니다.');
    await refresh();if(mine!==epoch)return;
    if(session.thinking||actions.pending)throw Error('현재 요청이 끝난 뒤 맥락을 준비해 주세요.');
    const report=handoffExcerpt(messages),hasOlder=history.hasMore||history.limited;
    const text=buildHandoff(source,target,messages,{hasOlder,limited:history.limited,purpose});
    await selectSession(target.id);
    if(sessionId!==target.id||!token)return;
    if(hasTargetDraft()){notice('대상 대화의 기존 초안을 유지했습니다.');return;}
    $('prompt').value=text;
    $('handoff-note').textContent=`${source.label} → ${target.label} · 불러온 텍스트 ${report.loaded}개 중 ${report.included}개 포함, ${report.omitted}개 생략, ${report.truncated}개 일부 잘림. ${hasOlder?'아직 포함하지 않은 이전 이력도 있습니다.':'처음까지 조회한 이력에서 발췌했습니다.'} 내용을 확인·수정한 뒤 보내기를 누르세요. 아직 전송하지 않았습니다.`;
    notice('전달 초안을 준비했습니다. 세션을 바꾸거나 새로고침하면 초안은 지워집니다.');
    $('prompt').focus();
  }catch(e){notice(e.message);}finally{busy=false;render();}
};
function confirmArchive(label,id){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');dialog.className='archive-dialog';
    dialog.setAttribute('aria-labelledby','archive-heading');dialog.setAttribute('aria-describedby','archive-explanation');
    const heading=document.createElement('h2');heading.id='archive-heading';heading.textContent='세션 실행을 종료할까요?';
    const target=document.createElement('p');target.className='archive-target';target.textContent=label;
    const identity=document.createElement('small');identity.textContent=`세션 ${id}`;
    const detail=document.createElement('p');detail.id='archive-explanation';detail.textContent='대화 기록과 파일은 그대로 보존됩니다. 이후 같은 세션을 재개할 수 있습니다. 다른 세션은 종료하지 않습니다.';
    const buttons=document.createElement('div');buttons.className='archive-buttons';
    const cancel=document.createElement('button');cancel.textContent='취소';cancel.autofocus=true;cancel.onclick=()=>dialog.close('cancel');
    const end=document.createElement('button');end.textContent='실행 종료';end.className='archive-confirm';end.onclick=()=>dialog.close('end');
    buttons.append(cancel,end);dialog.append(heading,target,identity,detail,buttons);document.body.append(dialog);
    dialog.addEventListener('close',()=>{const accepted=dialog.returnValue==='end';dialog.remove();resolve(accepted);},{once:true});
    dialog.showModal();
  });
}
// Returns true once the session is confirmed ended. `ask` is false when the caller already confirmed.
async function endCurrentSession(ask=true){
  if($('archive').disabled){if(!ask)notice('지금은 세션 실행을 종료할 수 없습니다. 답변·승인 대기가 끝난 뒤 다시 시도하세요.');return false;}
  const mine=epoch,id=sessionId,label=$('title').textContent;
  let approval;try{approval=archiveSnapshot(id,session);}catch(error){notice(error.message);return false;}
  if(ask&&!await confirmArchive(label,id))return false;
  if(mine!==epoch||id!==sessionId)return false;
  busy=true;render();
  try{
    await refresh();
    if(mine!==epoch||id!==sessionId||!connected||!session?.active||session.thinking||Object.keys(session.agentState?.requests??{}).length||actions.pending||permissionActions?.pending||settingsPending()){notice('확인하는 동안 세션 상태가 바뀌어 종료하지 않았습니다.');return false;}
    if(!archiveMatches(approval,sessionId,session))throw Error('확인하는 동안 세션 상태가 바뀌었습니다. 내용을 확인한 뒤 다시 종료해 주세요.');
    const request=actions.archive(approval.expected);render();await request;await refresh();
    notice(session?.active?'종료 요청을 보냈습니다. 상태 다시 확인으로 종료 여부를 확인해 주세요.':'세션 실행을 종료했습니다. 대화 기록은 보존됩니다. 다른 활성 세션도 종료한 뒤 앱을 닫을 수 있습니다.');
    return !session?.active;
  }catch(error){notice(error.message);return false;}finally{busy=false;render();}
}
$('archive').onclick=()=>endCurrentSession();
// Resume runs only for an action (send, settings apply), never on opening. Callers hold busy.
// true only once the session is confirmed active; otherwise nothing that depends on it is sent.
async function resumeForAction(status){
  const mine=epoch;$('session-state').textContent=status;
  await actions.resume();
  for(let i=0;i<40&&mine===epoch;i++){await refresh();if(session.active&&!actions.pending)break;await new Promise(r=>setTimeout(r,750));}
  return mine===epoch&&!!session?.active&&!actions.pending;
}
// Showing the files on request re-reads them (open folders stay), so files the AI just made appear.
function tab(files){if(workspaceLayout){workspacePanel(files?'files':'chat');if(files)openPath(directory,'directory');return;}$('files').hidden=!files;$('chat').hidden=files;$('files-tab').setAttribute('aria-pressed',String(files));$('chat-tab').setAttribute('aria-pressed',String(!files));if(files&&!fileLoaded)openPath(directory,'directory');}
if($('chat-tab'))$('chat-tab').onclick=()=>tab(false);$('files-tab').onclick=()=>tab(true);
async function openPath(path,kind){
  if(fileTree&&kind==='directory'){const serial=++fileSerial;lastFileRequest={path:'',kind};fileLoaded=true;fileFeedback('불러오는 중…');if(await fileTree.reload()&&serial===fileSerial)fileFeedback('');return;}
  const serial=++fileSerial,authEpoch=epoch;path=relativePath(path);lastFileRequest={path,kind};fileLoaded=true;fileFeedback('불러오는 중…');
  try{
    let d;
    if(kind!=='file')d=await api(base()+'/directory?path='+encodeURIComponent(path));
    if(serial!==fileSerial||authEpoch!==epoch)return;
    if(d?.success){
      directory=path;selectedFile='';$('file-title').textContent='';$('file-content').textContent='';fileFeedback('');$('path').textContent=path||'프로젝트 폴더';$('up').disabled=!path;
      const nodes=d.entries.map(entry=>{const li=document.createElement('li'),btn=document.createElement('button');btn.textContent=entry.name;btn.dataset.kind=entry.type;btn.title=entry.type==='directory'?'폴더':entry.type==='file'?'파일':'링크·기타';btn.onclick=()=>{const p=[path,entry.name].filter(Boolean).join('/');if(fileTabs&&entry.type==='file')openFile(p,entry.size);else openPath(p,entry.type);};li.append(btn);return li;});
      $('entries').replaceChildren(...nodes);notice('폴더 목록을 서버에서 읽었습니다.');
    }else{
      if(kind==='directory')throw Error('폴더를 열 수 없습니다.');
      if(fileTabs){fileFeedback('');openFile(path);return;}
      const f=await api(base()+'/file?path='+encodeURIComponent(path));
      if(serial!==fileSerial||authEpoch!==epoch)return;
      if(!f.success||typeof f.content!=='string')throw Error('파일을 열 수 없습니다.');
      const bytes=Uint8Array.from(atob(f.content),c=>c.charCodeAt(0));
      selectedFile=path;fileFeedback('');$('file-title').textContent=path;$('file-content').textContent=new TextDecoder().decode(bytes);notice('읽기 전용 파일 보기',{fade:true});
    }
  }catch(e){if(serial===fileSerial&&authEpoch===epoch)fileError(e);}
}
const fileError=e=>fileFeedback(fileErrorMessage(e),true,e.reason==='RUNNER_OFFLINE');
// Workspace layout opens files as center tabs; the narrow layout closes the inspector overlay to show them.
function openFile(path,size){fileTabs.open(path,{size});fileTree?.render();if(compactSidebar.matches)workspacePanel('chat');}
// Paths in replies (data-path from markdown.mjs): folders reveal in the file tree, other paths open as center tabs.
document.addEventListener('click',e=>{const a=e.target.closest?.('a[data-path]');if(!a)return;e.preventDefault();openReplyPath(a.dataset.path);});
document.addEventListener('click',e=>{const a=e.target.closest?.('a[data-session]');if(!a)return;e.preventDefault();const id=a.dataset.session;if(id===sessionId)return;
 if(trialSessions.some(s=>s.id===id))selectSession(id).catch(error=>notice(error.message));else notice('왼쪽 목록에 없는 대화입니다. 숨겼거나, 등록하지 않은 폴더에서 실행한 대화일 수 있습니다.');});
async function openReplyPath(value){
 const root=session?.metadata?.path,outside=()=>{workspacePanel('files');fileFeedback('프로젝트 밖 경로는 열 수 없습니다: '+value);};
 let path=value.replace(/\/+$/,'');
 if(path.startsWith('/')){if(!root||!(path===root||path.startsWith(root+'/')))return outside();path=path.slice(root.length+1);}
 try{path=relativePath(path);}catch{return outside();}
 const folder=value.endsWith('/')||(await api(base()+'/directory?path='+encodeURIComponent(path)).catch(()=>null))?.success;
 if(folder&&fileTree){workspacePanel('files');fileFeedback('');if(!await fileTree.reveal(path))fileFeedback('폴더를 열 수 없습니다: '+value,true);}
 else if(folder)openPath(path,'directory');
 else if(fileTabs)openFile(path);
 else openPath(path,'file');
}
const fileStatus=document.createElement('div');fileStatus.className='file-feedback';fileStatus.setAttribute('role','status');$('entries').before(fileStatus);
function fileFeedback(message,retry=false,offline=false){
 fileStatus.replaceChildren();if(!message)return;const text=document.createElement('p');text.textContent=message;fileStatus.append(text);
 if(retry){const button=document.createElement('button');button.textContent='다시 읽기';button.onclick=()=>lastFileRequest&&openPath(lastFileRequest.path,lastFileRequest.kind);fileStatus.append(button);}
 if(offline){if(document.querySelector('a[href="/setup"]')){const setup=document.createElement('a');setup.href='/setup';setup.textContent='컴퓨터 설정에서 실행 환경 시작';fileStatus.append(setup);}else{const guide=document.createElement('p');guide.textContent='실행 서버에서 실행 환경을 시작한 뒤 다시 읽어 주세요.';fileStatus.append(guide);}}
}
$('up').onclick=()=>openPath(directory.split('/').slice(0,-1).join('/'),'directory');
$('files-refresh').onclick=()=>fileTree?openPath('','directory'):openPath(selectedFile||directory,selectedFile?'file':'directory');
window.addEventListener('online',()=>{if(token&&!paused&&connectionState!=='denied')reconnect();});
window.addEventListener('offline',()=>{if(token&&!paused){connected=false;showConnection('unavailable');streamController?.abort();render();}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&token&&!paused&&connectionState!=='denied')refresh().catch(e=>notice(e.message));});

$('parent-session').onclick=()=>{const parent=trialSessions.find(s=>s.id===sessionId)?.parentId;if(parent)selectSession(parent).catch(e=>notice(e.message));};
function hasTargetDraft(){
 return !!($('prompt').value||attachmentComposer?.count||actions?.pending||voiceInput?.active);
}
async function prepareNewHandoff(checkOnly=false){
 if($(checkOnly?'check-handoff':'new-handoff').disabled)return;
 if($('prompt').value.trim()){notice('작성 중인 메시지를 먼저 보내거나 비워 주세요.');return;}
 const mine=epoch,source=trialSessions.find(s=>s.id===sessionId),purpose=selectedPurpose();busy=true;render();
 try{
  await refresh();if(mine!==epoch)return;
  if(session.thinking||actions.pending||Object.keys(session.agentState?.requests??{}).length)throw Error('현재 작업이 끝난 뒤 인계해 주세요.');
  const original=messages.slice(),hasOlder=history.hasMore||history.limited,limited=history.limited;
  if(!handoffExcerpt(original).included)throw Error('전달할 대화가 없습니다.');
  const result=await api(`/api/sessions/${source.id}/handoff${checkOnly?'/check':''}`,{method:'POST',body:{}});
  if(mine!==epoch)return;
  handoffState=result.state;
  if(result.state!=='created'){notice('생성 결과 ID를 아직 확인할 수 없습니다. 새 세션을 만들지 않았습니다.');return;}
  if(mine!==epoch)return;
  const config=await api('/config');sessionTerminalEnabled=config.sessionTerminal===true;fileEditEnabled=config.fileEdit===true;if(mine!==epoch)return;allSessionEntries=config.sessions;trialSessions=config.sessions.filter(s=>!s.hidden);
  $('session-select').replaceChildren(...trialSessions.map(s=>{const o=document.createElement('option');o.value=s.id;o.textContent=s.label;return o;}));
  const target=result.session,text=buildHandoff(source,target,original,{hasOlder,limited,purpose});
  await selectSession(target.id);if(sessionId!==target.id||!token)return;
  if(hasTargetDraft()){notice('대상 대화의 기존 초안을 유지했습니다.');return;}
  $('prompt').value=text;
  const report=handoffExcerpt(original);
  $('handoff-note').textContent=`${handoffPurposes[purpose].label} · ${source.label} → ${target.label} · 텍스트 ${report.included}개 포함, ${report.omitted}개 생략, ${report.truncated}개 일부 잘림. 아직 전송하지 않았습니다. 내용을 검토하고 보내기를 누르세요.`;
  notice('출처별 인계 세션은 하나만 만듭니다. 같은 요청은 기존 인계 세션을 엽니다.');
 }catch(e){if(mine===epoch){await refresh().catch(()=>{});notice(e.message+' 인계 생성 결과 확인으로 조회할 수 있습니다.');}}finally{busy=false;render();}
}
// Runner workspaces hand off through the normal new-session request (same requestId guard and
// check flow); the excerpt is only placed in the composer for review, never sent automatically.
const handoffPlaceholder='00000000-0000-4000-8000-000000000000';
async function prepareRunnerHandoff(){
 if($('new-handoff').disabled||taskCreating||busy)return;
 if(hasTargetDraft()){notice('작성 중인 메시지나 첨부를 먼저 확인해 주세요.');return;}
 if(taskPending()){notice('확인되지 않은 새 대화 생성 요청이 있습니다. 새 대화 화면에서 결과를 먼저 확인하세요. 새로 만들지 않았습니다.');return;}
 const mine=epoch,purpose=selectedPurpose();
 busy=true;render();
 try{await refresh();}catch{notice('최신 대화를 확인하지 못해 인계하지 않았습니다.');return;}
 finally{busy=false;render();}
 if(mine!==epoch||!connected||!token||taskPending()||hasTargetDraft()||$('new-handoff').disabled)return;
 if(claudeImportPanel?.pending){notice('확인이 필요한 가져오기 요청이 있어 인계하지 않았습니다. 새 대화 화면에서 가져오기 결과를 먼저 확인하세요.');return;}
 if(!session||session.thinking||actions.pending||Object.keys(session.agentState?.requests??{}).length){notice('현재 작업이 끝난 뒤 인계해 주세요.');return;}
 const source=trialSessions.find(s=>s.id===sessionId),agent=session.metadata?.flavor==='codex'?'claude':'codex',project=projectCatalog.find(p=>p.path===source?.project);
 if(!source||!project){notice('이 대화의 프로젝트를 찾지 못해 인계하지 않았습니다.');return;}
 let text;try{text=buildHandoff(source,{id:handoffPlaceholder,label:'새 인계 세션'},messages,{hasOlder:history.hasMore||history.limited,limited:history.limited,purpose});}catch(e){notice(e.message);return;}
 const request={requestId:crypto.randomUUID(),agent,project:project.key,handoffFrom:source.id,workspace:{mode:'current'}};
 const {included,omitted,truncated}=handoffExcerpt(messages);
 try{sessionStorage.setItem('maricode-handoff:'+request.requestId,JSON.stringify({text,source:source.label,purpose,report:{included,omitted,truncated}}));sessionStorage.setItem(taskPendingKey,JSON.stringify(request));}catch{notice('요청을 보관하지 못해 인계하지 않았습니다.');return;}
 // createTask is a no-op while the new-session panel is in import mode.
 draftSessionMode='new';draftContinue=true;await createTask(false);
 if(taskPending())notice('인계 세션 생성 결과를 확인하지 못했습니다. 새 대화 화면의 결과 확인을 눌러 주세요. 다시 만들지 않습니다.');
}
$('new-handoff').onclick=()=>runnerHandoff&&!handoffEnabled?prepareRunnerHandoff():prepareNewHandoff();
$('check-handoff').onclick=()=>prepareNewHandoff(true);

const gitReview=workspaceLayout?createGitReview({element:$('git-review'),api,base,openDiff:change=>{fileTabs?.openDiff(change);if(compactSidebar.matches)workspacePanel('chat');},owner:()=>sessionId&&token?`${epoch}:${sessionId}`:null,untracked:()=>gitView.data?.state==='ready'?gitView.data.untracked:0}):null;
let reviewOwner=null;
function renderGit(){
 if(!workspaceLayout)return;
 if(reviewOwner!==`${epoch}:${sessionId}`){reviewOwner=`${epoch}:${sessionId}`;gitReview?.reset();}
 const current=gitView.owner===`${epoch}:${sessionId}`?gitView:null,data=current?.data;
 const worktree=sessionPresentation(trialSessions.find(s=>s.id===sessionId)??{id:sessionId,label:''},session?.id===sessionId?session:null).worktree;
 const name=worktree?`워크트리 ${worktree.name}`:'';
 $('git-refresh').disabled=!token||!sessionId||!!current?.loading||paused;
 $('git-summary').disabled=!sessionId;
 $('git-commit').textContent=data?.state==='ready'&&data.commit?data.commit.slice(0,7):'';
 const suffix=data?.state==='ready'?`${data.branch} · ${data.changed?'변경 '+data.changed:'변경 없음'}`:current?.loading?'Git 확인 중…':'Git 정보 없음';
 $('git-label').textContent=!sessionId?'세션 선택':`${name?name+' · ':''}${suffix}${data?.state==='ready'&&!connected?' · 이전 조회':''}`;
 $('git-summary').title=`${$('git-label').textContent} · 상세 보기`;
 $('info-worktree').textContent=worktree?`워크트리: ${worktree.name}\n기준 프로젝트: ${worktree.base}\n실행 폴더: ${worktree.path}\n생성 시 브랜치: ${worktree.branch||'미제공'}`:'워크트리 없이 위 작업 폴더에서 실행합니다.';
 $('info-git').textContent=!sessionId?'대화를 고르면 Git 상태가 표시됩니다.':data?.state==='ready'?`브랜치: ${data.branch}\n현재 커밋: ${data.commit??'아직 커밋 없음'}\n변경 파일 ${data.changed}개 · 스테이징 ${data.staged} · 작업본 ${data.unstaged} · 새 파일 ${data.untracked} · 충돌 ${data.conflicts}\n${data.ahead===null?'추적 브랜치 없음':`추적 브랜치 대비 +${data.ahead} / −${data.behind} (마지막으로 받아온 원격 기준)`}\n조회: ${new Date(current.checked).toLocaleTimeString()}${!connected?' · 연결 끊김, 이전 조회 결과':''}`:current?.loading?'Git 상태를 확인하고 있습니다.':'Git 정보를 읽지 못했습니다. Git 저장소가 아니거나 아직 연결 중일 수 있습니다.';
}
async function loadGit(force=false){
 if(!workspaceLayout||!token||!sessionId||paused)return;
 const owner=`${epoch}:${sessionId}`;
 // Only a ready result is cached; an inactive session's failure must not hide status right after resume.
 if(gitView.owner===owner&&(gitView.loading||!force&&gitView.data?.state==='ready'&&Date.now()-gitView.checked<30000))return;
 gitView={owner,data:gitView.owner===owner?gitView.data:null,loading:true,checked:Date.now()};renderGit();
 try{const data=await api(base()+'/git-status');if(owner!==`${epoch}:${sessionId}`||!token)return;gitView={owner,data,loading:false,checked:Date.now()};}
 catch{if(owner!==`${epoch}:${sessionId}`||!token)return;gitView={owner,data:{state:'unavailable'},loading:false,checked:Date.now()};}
 finally{if(owner===`${epoch}:${sessionId}`)renderGit();}
}
function renderWorkspace(){
 document.body.classList.toggle('creating-workspace',!$('new-task-panel').hidden);
 document.body.classList.toggle('compact-workspaces',sidebarDisplay.compact);document.body.classList.toggle('hide-workspace-details',!sidebarDisplay.details);
 renderGit();
 const empty=!sessionId;document.body.classList.toggle('without-session',empty);
 if($('empty-workspace')){$('empty-workspace').hidden=!empty;$('empty-description').textContent=projectCatalog.length?'프로젝트에서 새 대화를 시작하거나 기존 대화를 가져오세요.':draftGeneralSupported?'프로젝트 없이 일반 대화를 시작하거나, 작업할 프로젝트 폴더를 추가하세요.':'프로젝트 폴더를 추가하면 이곳에서 AI와 작업할 수 있습니다.';$('empty-action').textContent=projectCatalog.length?'대화 추가':'프로젝트 폴더 추가';$('empty-action').hidden=!projectCatalog.length&&!window.webkit?.messageHandlers?.maricode;}

 const config=trialSessions.find(s=>s.id===sessionId)??{id:sessionId,label:'작업 세션'};
 const current=sessionPresentation({...config,firstPrompt:firstPrompts.get(sessionId)},session,{stale:!!session&&!connected});
 $('title').textContent=sessionId?current.title:'새 작업을 시작하세요';$('session-status').textContent=actions?.pending?.kind==='archive'?'종료 결과 확인 필요':current.state;
 $('project-name').textContent=current.project;$('model-name').textContent=current.engine;
 $('selected-short-id').textContent=current.shortId;
 $('info-workspace').textContent=current.workspace;$('info-workspace').title=current.workspaceId??'';$('info-engine').textContent=current.engine;$('info-state').textContent=current.state;
 $('info-id').textContent=sessionId||'확인 중';{const p=session?.metadata?.path??'확인 중',b=document.createElement('bdi');b.textContent=p;$('info-path').replaceChildren(b);$('info-path').title=p;}
 $('info-host').textContent=session?.metadata?.host??'확인 중';$('host-name').textContent=session?.metadata?.host??'서버 확인 중';
 $('execution-target').textContent=`실행 서버 · ${current.host||'확인 중'}`;
 $('send-target').textContent=`${current.host||'확인 중'} · ${current.project}`;
 $('file-server').textContent=`파일 위치 · ${current.host||'확인 중'}`;
 $('new-task-server').textContent=`실행 컴퓨터 · ${sessionCards.get(trialSessions[0]?.id)?.snapshot?.metadata?.host||'현재 연결 서버'}`;
 $('approval-guidance').textContent=`${current.host||'확인 중'} / ${current.project}의 요청입니다. 표시된 한 건만 허용하거나 거절합니다.`;
 $('approval-guidance').hidden=true;
 if(empty){$('session-status').textContent='세션 없음';$('host-name').textContent=window.webkit?.messageHandlers?.maricode?'이 Mac':'연결된 컴퓨터';$('execution-target').textContent=$('host-name').textContent;$('project-name').textContent=projectCatalog.find(p=>p.key===selectedProject)?.label??'프로젝트를 추가하세요';}

 const query=$('search').value.trim().toLowerCase();
 const cards=trialSessions.map(c=>({config:c,...sessionPresentation({...c,firstPrompt:firstPrompts.get(c.id)},sessionCards.get(c.id)?.snapshot,{stale:sessionCards.get(c.id)?.stale}),selected:c.id===sessionId,unseenDone:unseenDone.has(c.id)&&c.id!==sessionId,peer:peerState(c.id)}));

 const groups=workspaceHierarchy(projectCatalog,cards);groups.sort((a,b)=>a.label.localeCompare(b.label));
 $('server-summary').textContent=['프로젝트 '+groups.length,projectCatalog.length?'작업공간 '+projectCatalog.filter(p=>!p.delegated).length:'','대화 '+trialSessions.length].filter(Boolean).join(' · ');
 $('project-empty').hidden=groups.length>0;
 const signature=JSON.stringify([cards,projectCatalog,selectedProject,query,busy,taskCreating,sidebarDisplay,[...collapsedProjects],!$('new-task-panel').hidden]);
 if(signature!==cardSignature){
  cardSignature=signature;const nodes=[],mentions=[];
  function header(key,label,path,count,selected,onselect,onadd,addLabel,kind,management){
   const section=document.createElement('section');section.className=kind+'-group';
   const expanded=!!query||!collapsedProjects.has(key),row=document.createElement('div');row.className='project-row';
   const toggle=document.createElement('button');toggle.className='project-disclosure';toggle.append(navigationIcon(expanded?'down':'right'));toggle.setAttribute('aria-label',label+' '+(expanded?'접기':'펼치기'));toggle.setAttribute('aria-expanded',String(expanded));
   toggle.onclick=()=>{if(expanded)collapsedProjects.add(key);else collapsedProjects.delete(key);renderWorkspace();};
   const choice=document.createElement('button');choice.className='project-choice';choice.title=path;choice.setAttribute('aria-pressed',String(selected));choice.disabled=busy||taskCreating;
   const name=document.createElement('span');name.textContent=label;const number=document.createElement('small');number.textContent=String(count);choice.append(navigationIcon(kind==='project'?'folder':'workspace'),name,number);choice.onclick=onselect;row.append(toggle,choice);
   if(onadd&&!$('new-task-toggle').hidden){const add=document.createElement('button');add.className='project-new-session';add.append(navigationIcon('plus'));add.title=addLabel;add.setAttribute('aria-label',addLabel);add.disabled=busy||taskCreating;add.onclick=onadd;row.append(add);}
   if(management&&navigationEnabled)row.append(navigationMenu(management));
   const children=document.createElement('div');children.className=kind==='project'?'project-workspaces':'project-sessions';children.hidden=!expanded;section.append(row,children);return {section,children};
  }
  for(const project of groups){
   const inline=inlineDefaultWorkspace(project);
   const projectMatch=(project.label+' '+project.path).toLowerCase().includes(query),workspaceNodes=[];
   for(const w of project.workspaces){
    const workspaceMatch=projectMatch||(w.label+' '+w.path+' '+w.host).toLowerCase().includes(query);
    const matches=w.cards.filter(c=>(sidebarDisplay.ended||c.selected||c.active!==false)&&(workspaceMatch||(c.title+' '+c.engine+' '+c.config.id).toLowerCase().includes(query)));
    // Sorting keeps the list-time order so rows do not jump while a session works; the row time is live.
    const recent=c=>{const t=c.config.updatedAt??c.config.createdAt??0;return typeof t==='string'?Date.parse(t)||0:t;};
    matches.sort((a,b)=>sidebarDisplay.sort==='active'?(b.priority-a.priority||a.title.localeCompare(b.title)):sidebarDisplay.sort==='recent'?recent(b)-recent(a):a.title.localeCompare(b.title));
    if(query&&!workspaceMatch&&!matches.length)continue;
    const label=(sidebarDisplay.group==='flat'?project.label+' / ':'')+w.label+(w.project?.available===false?' · 폴더 확인 필요':'')+(w.kind==='worktree'?' · 워크트리':'');
    const onselect=async()=>{try{if(w.project)await chooseProject(w.project);else if(w.cards.length)await selectSession(w.cards[0].config.id);}catch(e){notice(e.message);}};
    const content=inline?document.createElement('div'):null;
    const {section,children}=inline?{section:content,children:content}:header(w.key,label,w.path,w.cards.length,w.project?.key===selectedProject,onselect,w.project?()=>openNewWorkspace(w.project.key):null,w.label+'에 대화 추가','workspace',w.project?.workspaceId?{kind:'workspace',id:w.project.workspaceId,name:w.label,path:w.path,default:!w.project.parentKey}:null);
    for(const c of matches){
     const button=document.createElement('button');button.className='task';button.dataset.sessionId=c.config.id;button.title=[c.engine,c.state,...(c.peer?.lines??[]),c.config.project&&c.config.project!==w.path?'워크트리 '+c.config.project:'',c.config.id].filter(Boolean).join(' · ');button.setAttribute('aria-current',String(c.selected));button.disabled=busy||taskCreating;
     const dot=document.createElement('span');const status=rowStatus(c.state,c.unseenDone,c.peer);dot.className='task-dot'+(status.dot?' '+status.dot:'');
     // Use the exact sidebar rows, including its visibility filters, titles and ordering.
     if(!c.selected)mentions.push({id:c.config.id,title:c.title,location:inline?project.label:project.label+' / '+w.label,
       detail:c.engine+' · '+status.label,dot:status.dot});
     const text=document.createElement('span'),title=document.createElement('strong'),state=document.createElement('small');const when=relativeTime(c.updatedAt);title.textContent=c.title;state.textContent=c.engine+' · '+status.label+(when?' · '+when:'');text.append(title,state);
     // Pinned: an icon on every row (branches in its tooltip); only the open session spells them out. Orange = the open session is off its branches.
     if(c.config.branchPin){const summary=pinSummary(c.config.branchPin),off=c.selected&&branchPin?.sessionId===c.config.id&&branchPin.offBranch,icon=document.createElement('span');icon.className='task-pin-icon'+(off?' off':'');icon.append(navigationBranch());icon.title=(off?'고정 목록 밖 브랜치에 있습니다 · ':'고정한 브랜치 · ')+summary;icon.setAttribute('aria-label',icon.title);title.prepend(icon);
      if(c.selected){const pin=document.createElement('small');pin.className='task-pin'+(off?' off':'');pin.textContent=summary;pin.title=icon.title;text.append(pin);}}button.append(dot,text);
     button.onclick=()=>{workspaceDrawer(false);selectSession(c.config.id).catch(e=>notice(e.message));};const row=document.createElement('div');row.className='session-row';row.append(button);if(navigationEnabled)row.append(navigationMenu({kind:'session',id:c.config.id,name:c.title,path:w.path}));children.append(row);
    }
    if(!matches.length){const empty=document.createElement('p');empty.className='project-no-sessions';empty.textContent=query?'일치하는 세션 없음':w.cards.length?'보기 설정으로 세션이 숨겨져 있습니다':'＋ 버튼으로 대화를 추가하세요';children.append(empty);}
    workspaceNodes.push(section);
   }
   if(!workspaceNodes.length)continue;
   if(sidebarDisplay.group==='flat'&&!inline){nodes.push(...workspaceNodes);continue;}
   const projectLabel=project.label+(inline&&project.workspaces[0].project.available===false?' · 폴더 확인 필요':'');
   const {section,children}=header(project.key,projectLabel,project.path,inline?project.workspaces[0].cards.length:project.workspaces.length,project.workspaces.some(w=>w.project?.key===selectedProject),()=>{if(collapsedProjects.has(project.key))collapsedProjects.delete(project.key);else collapsedProjects.add(project.key);renderWorkspace();},inline&&project.project?()=>openNewWorkspace(project.project.key):null,project.label+'에 대화 추가','project',project.project?.projectId?{kind:'project',id:project.project.projectId,name:project.label,path:project.path}:null);
   if(inline){children.className='project-sessions';children.append(...workspaceNodes[0].childNodes);}else children.append(...workspaceNodes);
   nodes.push(section);
  }
  if(!nodes.length&&query){const empty=document.createElement('p');empty.className='list-state';empty.textContent='검색 결과가 없습니다.';nodes.push(empty);}
  $('project-list').replaceChildren(...nodes);
  sidebarSessions=mentions;
 }
 $('session-count').textContent=String(groups.length);$('refresh-list').disabled=catalogBusy||busy||!token;
 // Only problems are shown; a healthy list keeps its last check time in the tooltip.
 $('list-state').textContent=!token?'로그인 필요':catalogChecked?'':catalogBusy?'목록 상태 확인 중…':'목록 상태를 확인해 주세요.';$('list-state').title=catalogChecked?`목록 조회 ${catalogChecked} · 선택한 대화는 실시간 갱신`:'';
}
const baseTitle=document.title;
function showTurnAlerts(list){
 for(const a of list)if(a.kind==='done')unseenDone.add(a.id);if(list.some(a=>a.kind==='done'))renderWorkspace();
 const box=$('turn-alerts');if(!box||!list.length)return;
 for(const a of list){
  const label=trialSessions.find(s=>s.id===a.id)?.label??'대화',item=document.createElement('div'),text=document.createElement('span'),open=document.createElement('button'),close=document.createElement('button');
  item.className='turn-alert '+a.kind;text.textContent=`${alertText[a.kind]} · ${label}`;text.title=text.textContent;open.type=close.type='button';open.textContent='열기';close.append(icon('close'));close.setAttribute('aria-label','알림 닫기');
  const dismiss=()=>item.remove();open.onclick=()=>{dismiss();selectSession(a.id).catch(e=>notice(e.message));};close.onclick=dismiss;setTimeout(dismiss,30000);
  item.append(text,open,close);box.append(item);while(box.children.length>4)box.firstElementChild.remove();
 }
 if(document.hidden){unseenAlerts+=list.length;document.title=`(${unseenAlerts}) ${baseTitle}`;}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden){unseenAlerts=0;document.title=baseTitle;}});
async function forkAt(localId){
 if(busy)return;const from=sessionId;busy=true;render();notice('이 메시지 직전까지의 대화로 새 세션을 만드는 중입니다…');
 try{
  const r=await api(base()+'/fork',{method:'POST',body:{messageLocalId:localId}});
  if(typeof r?.sessionId!=='string'||!/^[-a-f0-9]{36}$/.test(r.sessionId))throw Error('새 세션을 확인하지 못했습니다.');
  await refreshCatalog();await selectSession(r.sessionId);
  notice('분기한 새 대화입니다. 원래 대화는 그대로 남아 있고, 파일 변경은 되돌리지 않았습니다.');
 }catch(e){if(sessionId===from)notice(`분기하지 못했습니다(${e.message}). 다시 보내기 전에 대화 목록에서 새 세션이 생겼는지 확인하세요.`);await refreshCatalog().catch(()=>{});}
 finally{busy=false;render();}
}
let pairingTimer=null,pairingExpires=0,pairingCodeBusy=false;
function renderPairingExpiry(){const left=Math.max(0,Math.round((pairingExpires-Date.now())/1000));$('pairing-expiry').textContent=pairingExpires?(left?`${Math.floor(left/60)}분 ${left%60}초 남음`:'만료됐습니다. 새 코드를 만드세요.'):'';if(!left){clearInterval(pairingTimer);pairingTimer=null;}}
async function pairingAction(action){
 if(pairingCodeBusy)return false;pairingCodeBusy=true;
 $('pairing-new').disabled=true;$('pairing-cancel').disabled=true;
 try{const r=await api('/api/pairing-code',{method:'POST',body:{action}});
  if(action==='issue'){$('pairing-code').textContent=r.code;pairingExpires=r.expiresAt;clearInterval(pairingTimer);pairingTimer=setInterval(renderPairingExpiry,1000);}
  else{$('pairing-code').textContent='----';pairingExpires=0;clearInterval(pairingTimer);pairingTimer=null;$('pairing-expiry').textContent='코드를 취소했습니다.';return;}
  renderPairingExpiry();return true;
 }catch{$('pairing-expiry').textContent='코드를 만들지 못했습니다. 이 Mac의 앱에서 로그인한 상태인지 확인하세요.';return false;}
 finally{pairingCodeBusy=false;$('pairing-new').disabled=false;$('pairing-cancel').disabled=false;}
}
// Devices that stay signed in; revoking ends refresh and the device's current token at this server.
async function renderDevices(action){
 const list=$('pairing-devices');if(!list)return;
 try{const r=await api('/api/devices',action?{method:'POST',body:action}:{});list.replaceChildren(...(r.devices.length?r.devices.map(d=>{const li=document.createElement('li'),name=document.createElement('span'),when=document.createElement('small'),revoke=document.createElement('button');
   name.textContent=d.name;when.textContent=' · 마지막 사용 '+relativeTime(d.lastUsed);when.title=new Date(d.lastUsed).toLocaleString();revoke.type='button';revoke.textContent='끊기';revoke.setAttribute('aria-label',d.name+' 연결 끊기');
   revoke.onclick=()=>{revoke.disabled=true;void renderDevices({action:'revoke',id:d.id});};li.append(name,when,revoke);return li;}):[Object.assign(document.createElement('li'),{textContent:'없음'})]));}
 catch{list.replaceChildren(Object.assign(document.createElement('li'),{textContent:'기기 목록을 불러오지 못했습니다.'}));}
}
let pairingPreparing=false,pairingRequest=null;
function preparePairingQR(){
 if(pairingPreparing||pairingCodeBusy)return;
 pairingPreparing=true;pairingRequest=crypto.randomUUID();$('pairing-qr').disabled=true;
 clearInterval(pairingTimer);pairingTimer=null;pairingExpires=0;$('pairing-code').textContent='----';
 $('pairing-new').disabled=true;$('pairing-cancel').disabled=true;
 $('pairing-expiry').textContent='주소와 HTTPS 전달을 준비하고 있습니다…';
 window.webkit.messageHandlers.maricode.postMessage('pairing-prepare:'+pairingRequest);
}
function openPairing(){
 if(!pairingEnabled||$('pairing-dialog').open)return;
 $('pairing-dialog').showModal();void renderDevices();
 if(window.webkit?.messageHandlers?.maricode)preparePairingQR();else void pairingAction('issue');
 window.webkit?.messageHandlers?.maricode?.postMessage('remote-state');
}
// Issue a fresh code only after the Mac confirms its owned HTTPS forwarding is running.
async function pairingReady(request,ready){
 if(request!==pairingRequest||!pairingPreparing||!$('pairing-dialog').open)return;
 try{
  if(!ready){$('pairing-expiry').textContent='연결을 준비하지 못했습니다. Tailscale 연결·HTTPS 승인·주소 또는 기존 전달 설정을 확인하세요.';return;}
  if(!await pairingAction('issue')||request!==pairingRequest||!$('pairing-dialog').open)return;
  const code=$('pairing-code').textContent;
  if(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code))window.webkit.messageHandlers.maricode.postMessage('pairing-qr:'+code);
 }finally{if(request===pairingRequest){pairingPreparing=false;$('pairing-qr').disabled=false;$('pairing-new').disabled=false;$('pairing-cancel').disabled=false;}}
}
if(workspaceLayout&&window.webkit?.messageHandlers?.maricode){
 const bridge=window.webkit.messageHandlers.maricode;$('pairing-qr').hidden=false;$('pairing-qr').onclick=preparePairingQR;window.maricodePairingReady=pairingReady;
 $('pairing-dialog').addEventListener('close',()=>{if(pairingRequest)bridge.postMessage('pairing-cancel:'+pairingRequest);pairingRequest=null;pairingPreparing=false;$('pairing-qr').disabled=false;$('pairing-new').disabled=pairingCodeBusy;$('pairing-cancel').disabled=pairingCodeBusy;});
 // The Mac app owns the address and HTTPS forwarding; it reports them here; opening the dialog prepares a usable QR in one request.
 window.maricodeRemoteState=state=>{$('pairing-remote').hidden=false;$('pairing-address').textContent=state.address??'등록 안 됨';
  $('pairing-forward').textContent=state.forwarding?'실행 중':state.canStart?'꺼짐':'확인 중';
  const toggle=$('pairing-forward-toggle');toggle.hidden=!state.address||!state.forwarding&&!state.canStart;toggle.textContent=state.forwarding?'전달 종료':'전달 시작';
  toggle.onclick=()=>bridge.postMessage(state.forwarding?'remote-stop':'remote-start');};
 $('pairing-address-set').onclick=()=>bridge.postMessage('remote-settings');
 // Settings live in another WebView; returning here does not reload this page's cached config.
 let pairingOpening=false;
 window.maricodeOpenPairing=async()=>{
  if(pairingOpening||$('pairing-dialog').open)return;
  pairingOpening=true;notice('다른 기기 접속 설정을 확인하고 있습니다.');
  try{
   const config=await api('/config');pairingEnabled=config.pairing===true;$('pairing-open').hidden=!pairingEnabled;
   if(!pairingEnabled){notice('먼저 이 Mac의 설정에서 ‘다른 기기에서 접속 허용’을 켜세요.');return;}
   notice('');openPairing();
  }catch{notice('접속 설정을 확인하지 못했습니다. 작업 화면의 연결 상태를 확인한 뒤 다시 시도하세요.');}
  finally{pairingOpening=false;}
 };
}
if(workspaceLayout){$('pairing-open').onclick=openPairing;$('pairing-new').onclick=()=>pairingAction('issue');$('pairing-cancel').onclick=()=>pairingAction('cancel');$('pairing-close').onclick=()=>$('pairing-dialog').close();}
const sessionTitles=()=>Object.fromEntries(trialSessions.map(s=>[s.id,sessionTitle({...s,firstPrompt:firstPrompts.get(s.id)},sessionCards.get(s.id)?.snapshot)]));
function peerState(id){
 const state=delegations[id];if(!state)return undefined;const titles=sessionTitles(),name=x=>titles[x]??x.slice(0,8);
 return {...state,lines:[...(state.waiting??[]).map(x=>`‘${name(x)}’의 답변을 기다림`),...(state.from?[`‘${name(state.from)}’가 맡긴 일`]:[])]};
}
// Which conversations wait for or work on another one's request. Extra information only: a failed read keeps the last answer.
async function loadDelegations(){
 if(!workspaceLayout||!token)return;const usedToken=token,id=sessionId;
 try{const r=await api('/api/delegations'+(id?'?session='+encodeURIComponent(id)+(messages.length>200?'&depth='+messages.length:''):''));if(usedToken!==token)return;
  delegations=r.states??{};const known=JSON.stringify(peerSenders);peerSenders={...peerSenders,...r.senders};
  if(id===sessionId&&session&&JSON.stringify(peerSenders)!==known)render();else renderWorkspace();}catch{}
}
async function refreshCatalog(){
 if(!workspaceLayout||!token||catalogBusy)return;
 const mine=++catalogSerial,usedToken=token;catalogBusy=true;renderWorkspace();
 try{
  const config=await api('/config');sessionTerminalEnabled=config.sessionTerminal===true;fileEditEnabled=config.fileEdit===true;
  if(mine!==catalogSerial||usedToken!==token)return;
  showVoiceAvailability(config);
  const results=await Promise.allSettled(config.sessions.map(c=>api(`/api/sessions/${c.id}`)));
  if(mine!==catalogSerial||usedToken!==token)return;
  allSessionEntries=config.sessions;trialSessions=config.sessions.filter(s=>!s.hidden);
  results.forEach((r,i)=>{const id=config.sessions[i].id;if(id===sessionId&&session&&connected)return;sessionCards.set(id,r.status==='fulfilled'?{snapshot:r.value.session,stale:false}:{...sessionCards.get(id),stale:true});});
  $('session-select').replaceChildren(...trialSessions.map(c=>{const o=document.createElement('option');o.value=c.id;o.textContent=c.label;return o;}));$('session-select').value=sessionId;
  const snapshots=new Map(trialSessions.map(s=>{
   const card=sessionCards.get(s.id);
   const snapshot=card?.stale?alertSnapshots.get(s.id):card?.snapshot;
   if(sessionWorking(snapshot)||snapshot?.active===false)unseenDone.delete(s.id);
   return [s.id,snapshot];
  }));
  if(alertSnapshots.size)showTurnAlerts(turnAlerts(alertSnapshots,snapshots,{selectedId:sessionId,visible:!document.hidden}));
  alertSnapshots=snapshots;
  catalogChecked=new Date().toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'});
  void loadDelegations();
  // A worktree made for a delegated conversation joins the project list while the app is open.
  if(projectCatalog.length&&trialSessions.some(s=>s.workspaceId&&!projectCatalog.some(p=>p.workspaceId===s.workspaceId))){projectCatalog=(await api('/api/projects')).projects;cardSignature='';}
 }catch(e){if(mine===catalogSerial&&usedToken===token){sessionCards.forEach(c=>c.stale=true);notice(e.message);}}
 finally{catalogBusy=false;renderWorkspace();}
}
let workspaceView='chat',lastInspector='info';
// A chat action that opens a part of the side panel brings that part into view and marks it briefly, so the result is seen.
function revealInPanel(id){const el=$(id);if(!el)return;workspacePanel('info');if('open' in el)el.open=true;requestAnimationFrame(()=>{el.scrollIntoView({block:'start',behavior:'smooth'});el.classList.remove('revealed');void el.offsetWidth;el.classList.add('revealed');});}
function workspacePanel(view){
 if(!workspaceLayout)return;
 workspaceView=view;if(view!=='chat')lastInspector=view;
 const panel=view==='chat'?lastInspector:view;
 const label=view==='chat'?'상세 사이드바 보이기':'상세 사이드바 숨기기';
 $('info-tab').setAttribute('aria-expanded',String(view!=='chat'));$('info-tab').setAttribute('aria-label',label);$('info-tab').title=label;
 $('files').hidden=panel!=='files';$('session-info').hidden=panel!=='info';
 $('inspector-title').textContent=panel==='files'?'프로젝트 파일':'세션 정보';
 document.querySelector('.workspace').classList.toggle('inspector-visible',view!=='chat');
 $('chat').hidden=false;
 for(const [id,type] of [['session-info-tab','info'],['files-tab','files']])$(id).setAttribute('aria-pressed',String(panel===type));
 usagePanel?.render(session,view==='info');
}
function workspaceDrawer(open){if(!workspaceLayout)return;$('sidebar').classList.toggle('open',open);$('scrim').hidden=!open;updateSidebarToggle();}
const compactSidebar=window.matchMedia('(max-width:760px)');
let sidebarCollapsed=false;
try{sidebarCollapsed=sessionStorage.getItem('maricode-sidebar-collapsed')==='true';}catch{}
function updateSidebarToggle(){
 if(!workspaceLayout)return;
 document.body.classList.toggle('sidebar-collapsed',sidebarCollapsed);
 const visible=compactSidebar.matches?$('sidebar').classList.contains('open'):!sidebarCollapsed;
 const label=visible?'프로젝트 사이드바 숨기기':'프로젝트 사이드바 보이기';
 $('open-nav').setAttribute('aria-expanded',String(visible));$('open-nav').setAttribute('aria-label',label);$('open-nav').title=label;
}

if(workspaceLayout){
 setupPanelLayout({shell:document.querySelector('.shell'),sidebar:$('sidebar'),inspector:$('inspector'),storage:deviceStorage});
 $('git-summary').onclick=()=>revealInPanel('info-git');$('git-refresh').onclick=()=>{loadGit(true);gitReview?.reset();};
 $('session-info-tab').onclick=()=>workspacePanel('info');$('info-tab').onclick=()=>{const next=workspaceView==='chat'?lastInspector:'chat';workspacePanel(next);if(next==='files'&&fileTree)openPath('','directory');};$('back-chat').onclick=()=>workspacePanel('chat');
 updateSidebarToggle();
 compactSidebar.addEventListener('change',()=>workspaceDrawer(false));
 $('open-nav').onclick=()=>{if(compactSidebar.matches){workspaceDrawer(!$('sidebar').classList.contains('open'));return;}sidebarCollapsed=!sidebarCollapsed;try{sessionStorage.setItem('maricode-sidebar-collapsed',String(sidebarCollapsed));}catch{}updateSidebarToggle();};$('close-nav').onclick=()=>workspaceDrawer(false);$('scrim').onclick=()=>workspaceDrawer(false);
 $('search').oninput=renderWorkspace;
 // Enter opens the first match; Esc clears the search.
 $('search').onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();$('sidebar').querySelector('.task:not(:disabled)')?.click();}else if(e.key==='Escape'&&$('search').value){e.preventDefault();e.stopPropagation();$('search').value='';renderWorkspace();}};
 if($('keyboard-hint'))$('keyboard-hint').textContent=(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘K':'Ctrl+K')+' 명령 · Enter 전송 · Shift+Enter 줄바꿈';$('refresh-list').onclick=refreshCatalog;
 let catalogTick=0;
 setInterval(()=>{
  const busyElsewhere=[...alertSnapshots].some(([id,s])=>(id!==sessionId||document.hidden)&&(sessionWorking(s)||Object.keys(s?.agentState?.requests??{}).length));
  if(!token||paused||connectionState==='denied'||(++catalogTick%3&&!busyElsewhere))return;
  // Hidden windows still check busy conversations so a finished turn can be flagged in the title.
  if(document.hidden&&!busyElsewhere)return;
  refreshCatalog();if(!document.hidden)loadGit();if(actions?.pending?.kind==='resume'&&!busy)refresh().catch(()=>{});
 },10000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&connectionState!=='denied')refreshCatalog();});
}

function beginRecovery(){
 recovery?.stop();connected=false;workspaceOpened=false;
 recovery=createReadRecovery({read:openWorkspace,onState:state=>{if(state==='ready')return;showConnection(state);if(state==='expired'&&token)clearLogin('인증이 만료됐습니다. 다시 로그인해 주세요.','expired');}});
 recovery.start();
}
function reconnect(){
 if(!token)return;
 recovery?.stop();epoch++;streamController?.abort();connected=false;paused=false;$('stream-toggle').textContent='실시간 연결 끊기';
 if(workspaceOpened&&sessionId&&actions){showConnection('connecting');stream(epoch);}else beginRecovery();
}
reconnectButton.onclick=reconnect;
async function restoreLogin(){
 const attempt=epoch;
 const localCredential=document.getElementById('desktop-credential');
 let localToken='';if(localCredential){desktopLogin=true;try{localToken=JSON.parse(localCredential.textContent);}catch{}localCredential.remove();window.history.replaceState(null,'','/workspace');}
 let device;
 try{if(!localToken)device=await restoreDeviceLogin(deviceStorage,fetch);}catch(e){showConnection('login-needed');notice(e.message);return;}
 if(attempt!==epoch)return;
 const saved=localToken||device?.token||readTabToken(sessionStorage);if(!saved){showConnection('login-needed');return;}
 deviceServerId=device?.serverId??'';token=saved;$('remember-login').checked=!localToken&&!device;$('remember-device').checked=!!device;beginRecovery();scheduleDeviceRefresh();
}
$('remember-device').onchange=()=>{if($('remember-device').checked)$('remember-login').checked=false;};
$('remember-login').onchange=()=>{if($('remember-login').checked)$('remember-device').checked=false;};
window.addEventListener('storage',e=>{if(e.key===deviceLoginKey&&e.newValue===null&&deviceServerId)clearLogin('다른 창에서 로그아웃했습니다.');
 else if(e.key===deviceLoginKey&&deviceServerId){const s=readDeviceLogin(deviceStorage);if(s?.serverId===deviceServerId&&s.expires>Date.now()/1000){token=s.token;scheduleDeviceRefresh();}}});
restoreLogin();


// Creation has its own project target, separate from the selected conversation.
const taskPendingKey='hapi-trial-new-task';
let taskCreating=false,taskProjectsReady=false,projectCatalog=[],selectedProject='';
let importHistorySupported=false,draftSessionMode='new';
const importedHistory=workspaceLayout?createImportedHistory({element:$('imported-history'),api,scroller:$('conversation-history'),changed:renderHistorySummary}):null;
let draftAccount=null;
let draftProject=null,draftOptions=null,draftLoading=false,draftSerial=0,draftMessage='',draftContinue=false,draftSupportsGit=false,draftAccountSerial=0,draftGeneralSupported=false,draftDefaultsSerial=0,draftDefaultsLoading=false;
try{selectedProject=sessionStorage.getItem('maricode-project')||'';}catch{}
const claudeImportPanel=workspaceLayout?createClaudeImportPanel({element:$('claude-import-panel'),api,
 context:()=>({connectionState:draftAccount?.agent===$('task-agent').value?(draftAccount.loading?'checking':draftAccount.provider?.state):'checking',mode:draftSessionMode,agent:$('task-agent').value,project:draftProject,path:projectCatalog.find(p=>p.key===draftProject)?.path,general:projectCatalog.find(p=>p.key===draftProject)?.general,projectAvailable:taskProjectsReady&&projectCatalog.some(p=>p.key===draftProject),busy:busy||taskCreating}),
 changed:value=>{taskCreating=value;busy=value;render();renderTaskCreation();},
 // A conversation already in Maricode: just go to it. It may never have been imported (no imported-history)
 // and is not resumed here; a hidden one is explained instead of silently failing.
 openExisting:async id=>{
  await openWorkspace();
  const entry=allSessionEntries.find(s=>s.id===id);
  if(!entry)throw Object.assign(Error('Maricode 대화 목록에서 이 대화를 찾지 못했습니다. 목록 옆 새로고침 후 다시 시도하세요.'),{shown:true});
  if(entry.hidden)throw Object.assign(Error('숨긴 대화입니다. 왼쪽 보기 설정에서 숨긴 대화를 표시한 뒤 열어 주세요.'),{shown:true});
  await selectSession(id);$('new-task-panel').hidden=true;workspaceDrawer(false);
 },
 opened:async(id,agent)=>{
  // Codex imports land as ordinary HAPI messages; only Claude keeps a separate imported-history snapshot.
  if(agent!=='codex'){const previous=await api('/api/sessions/'+encodeURIComponent(id)+'/import-history');
  if(previous.imported!==true)throw Error('이전 대화 기록을 확인하지 못했습니다.');}
  const name=agent==='codex'?'Codex':'Claude',where=agent==='codex'?'위 대화':'‘가져온 이전 기록’';
  await openWorkspace();
  if(!trialSessions.some(s=>s.id===id))throw Error('등록된 대화를 목록에서 찾지 못했습니다.');
  await selectSession(id);$('new-task-panel').hidden=true;workspaceDrawer(false);
  const mine=epoch,manual=`기존 ${name} 기록을 가져왔습니다. 메시지를 보내면 복사한 기록으로 이어갑니다. 이전 대화는 ${where}에서 볼 수 있습니다.`;
  if(await untilConnected(mine)&&session&&!session.active&&!actions.pending){
   busy=true;render();
   try{
    const request=actions.resume();render();await request;await refresh();
    if(mine===epoch)notice(session?.active?`기존 ${name} 기록을 가져와 이어갑니다. 이전 대화는 ${where}에서 볼 수 있습니다.`:manual);
   }catch(e){if(mine===epoch){notice(`기존 ${name} 기록을 가져왔습니다. 자동 재개에 실패했습니다(${e.message}). 메시지를 보내면 다시 시도합니다. 이전 대화는 ${where}에서 볼 수 있습니다.`);await refresh().catch(()=>{});}}
   finally{if(mine===epoch){busy=false;render();}}
  }else notice(manual);
 }
}):null;

function taskPending(){try{return JSON.parse(sessionStorage.getItem(taskPendingKey)||'null');}catch{return null;}}
async function configureTasks(config){
 $('new-task-toggle').hidden=!config.newTask;draftGeneralSupported=config.newTask?.generalChat===true;$('draft-general-mode').hidden=!draftGeneralSupported;$('empty-general').hidden=!draftGeneralSupported;draftSupportsGit=!!config.newTask?.workspaceChoices;claudeImportPanel?.configure(config.claudeImport===true,config.codexImport===true);
 if(config.newTask)await loadTaskProjects(true);
}
async function loadTaskProjects(followSession=false){
 taskProjectsReady=false;renderTaskCreation();
 try{
  const result=await api('/api/projects');projectCatalog=result.projects;
  if(followSession&&$('new-task-panel').hidden)selectedProject=sessionProject(projectCatalog,trialSessions.find(s=>s.id===sessionId),selectedProject);
  const chosen=draftProjectSelection(projectCatalog,claudeImportPanel?.pendingProject??taskPending()?.project??draftProject,selectedProject);
  taskProjectsReady=chosen!==null;
  if(draftProject===null&&chosen!==null)draftProject=chosen;
  renderDraftLocations();
  renderProjects();
 }catch(e){draftMessage='프로젝트 목록을 불러오지 못했습니다. '+e.message;}finally{renderTaskCreation();}
}
function renderDraftLocations(){
 const chosen=projectCatalog.find(p=>p.key===draftProject),rootId=p=>p.projectId??p.parentKey??p.key;
 const roots=projectCatalog.filter(p=>!p.parentKey&&!p.general);
 const options=roots.map(p=>{const o=document.createElement('option');o.value=rootId(p);o.textContent=p.projectLabel??p.label;return o;});
 if(!chosen){const o=document.createElement('option');o.value='';o.disabled=true;o.textContent='프로젝트를 선택하세요';options.unshift(o);}
 $('task-project-select').replaceChildren(...options);$('task-project-select').value=chosen?rootId(chosen):'';
 const workspaces=chosen?projectCatalog.filter(p=>rootId(p)===rootId(chosen)&&(!p.delegated||p===chosen)):[];
 $('task-workspace-select').replaceChildren(...workspaces.map(p=>{const o=document.createElement('option');o.value=p.key;o.textContent=p.workspaceLabel??(p.parentKey?p.label:'기본 작업공간');return o;}));
 $('task-workspace-select').value=chosen?.key??'';
 $('draft-workspace-field').hidden=workspaces.length<=1;
}
async function openNewWorkspace(project=selectedProject){
 if(taskCreating||busy)return;
 voiceInput?.cancel();
 rememberChat();notice('');
 draftSessionMode=claudeImportPanel?.pending?'import':'new';
 draftProject=claudeImportPanel?.pendingProject??taskPending()?.project??(projectCatalog.some(p=>p.key===project)?project:draftProject);draftMessage='';draftContinue=false;draftOptions=null;
 $('new-task-panel').hidden=false;$('draft-git-options').open=false;workspacePanel('chat');workspaceDrawer(false);renderWorkspace();
 await loadTaskProjects();await inheritDraftDefaults();await loadWorkspaceChoices();refreshDraftAccount();
}
async function loadWorkspaceChoices(){
 const owner=++draftSerial,project=draftProject,auth=token;const previous=draftOptions?.owner===project?{mode:$('task-mode').value,branch:$('task-branch').value,key:$('task-worktree').value,name:$('task-worktree-name').value}:null;draftLoading=true;draftOptions=null;draftMessage='';renderTaskCreation();
 try{
  if(!taskProjectsReady)throw Error('프로젝트 폴더를 먼저 추가하거나 선택하세요.');
  const data=draftSupportsGit?await api('/api/workspace-choices?project='+encodeURIComponent(project)):{kind:'folder',branches:[],worktrees:[]};
  if(owner!==draftSerial||auth!==token||project!==draftProject)return;
  draftOptions={...data,owner:project};
  const pending=taskPending()?.workspace??previous;
  $('task-mode').value=pending?.mode==='branch'?'current':pending?.mode??'current';
  const branchOptions=data.branches.map(branch=>{const o=document.createElement('option');o.value=branch;o.textContent=branch+(branch===data.branch?' · 현재':'');return o;});
  if(!branchOptions.length){const o=document.createElement('option');o.value='';o.textContent=data.kind==='git'?'커밋 전 또는 분리된 HEAD':'Git 브랜치 없음';branchOptions.push(o);}
  $('task-branch').replaceChildren(...branchOptions);$('task-branch').value=pending?.branch??data.branch??'';
  $('task-worktree').replaceChildren(...data.worktrees.map(w=>{const o=document.createElement('option');o.value=w.key;o.textContent=w.label+' · '+w.path.split('/').at(-1);return o;}));
  if(pending?.key)$('task-worktree').value=pending.key;
  $('task-worktree-name').value=pending?.name??'';
 }catch(error){if(owner===draftSerial&&auth===token)draftMessage=error.message;}
 finally{if(owner===draftSerial){draftLoading=false;renderTaskCreation();}}
}
function draftWorkspace(){
 const mode=$('task-mode').value;
 if(mode==='existing')return {mode,key:$('task-worktree').value};
 if(mode==='new')return {mode,branch:$('task-branch').value,name:$('task-worktree-name').value.trim()};
 return draftOptions?.kind==='git'&&$('task-branch').value&&$('task-branch').value!==draftOptions.branch?{mode:'branch',branch:$('task-branch').value}:{mode:'current'};
}
async function inheritDraftDefaults(){
 if(taskPending()||draftSessionMode==='import')return;
 const project=projectCatalog.find(p=>p.key===draftProject),owner=draftProject,auth=token,ticket=++draftDefaultsSerial;
 const recent=recentWorkspaceSession(trialSessions.map(c=>{const s=sessionCards.get(c.id)?.snapshot;return {...c,agent:s?.metadata?.flavor??c.agent,updatedAt:s?.updatedAt??c.updatedAt};}),project?.path);
 draftInherited=null;draftDefaultsLoading=false;
 if(!recent){$('draft-defaults').textContent='';return;}
 draftDefaultsLoading=true;$('task-agent').value=recent.agent;$('draft-defaults').textContent='최근 대화의 '+engineName(recent.agent)+' 설정 사용';renderTaskCreation();
 try{const data=await api('/api/sessions/'+encodeURIComponent(recent.id));if(ticket!==draftDefaultsSerial||owner!==draftProject||auth!==token||$('task-agent').value!==recent.agent)return;const s=data.session;
  if(s?.metadata?.path!==project.path||s.metadata.flavor!==recent.agent)return;
  draftInherited={agent:recent.agent,model:s.model??null,effort:(recent.agent==='codex'?s.modelReasoningEffort:s.effort)??null};
  $('draft-defaults').textContent+=' · 모델 '+(draftInherited.model??'자동')+' / 추론 '+(draftInherited.effort??'자동')+'.';
 }catch{if(ticket===draftDefaultsSerial&&owner===draftProject)$('draft-defaults').textContent+=' · 모델 정보를 불러오지 못해 기본값을 씁니다';}
 finally{if(ticket===draftDefaultsSerial){draftDefaultsLoading=false;renderTaskCreation();}}
}
let draftInherited=null;
function renderTaskCreation(){
 if(!workspaceLayout)return;
 if(claudeImportPanel?.pending){draftSessionMode='import';$('task-agent').value=claudeImportPanel.pendingAgent;}
 const importing=draftSessionMode==='import',importPending=!!claudeImportPanel?.pending;
 $('claude-import-panel').open=importing;claudeImportPanel?.render();
 $('session-entry-new').setAttribute('aria-pressed',String(!importing));$('session-entry-import').setAttribute('aria-pressed',String(importing));
 $('session-entry-new').disabled=taskCreating||importPending;
 $('session-entry-import').disabled=taskCreating||!!taskPending()||!importHistorySupported||!projectCatalog.some(p=>!p.general);
 $('session-entry-import').title=!importHistorySupported?'이 실행 환경은 기존 대화 가져오기를 지원하지 않습니다.':!projectCatalog.some(p=>!p.general)?'먼저 원래 대화의 프로젝트 폴더를 등록하세요.':'';
 $('session-entry-note').textContent=importing?`이 컴퓨터에서 진행했던 ${$('task-agent').value==='codex'?'Codex':'Claude'} 대화를 이어갑니다.`:'새로운 주제로 AI와 대화를 시작합니다.';
 $('draft-new-actions').hidden=importing;$('draft-import-actions').hidden=!importing;
 $('draft-scope-modes').hidden=importing||!draftGeneralSupported;
 $('create-task').hidden=importing||importPending;$('draft-defaults').hidden=importing;
 const pending=taskPending();if(pending)$('task-agent').value=pending.agent;
 const project=projectCatalog.find(p=>p.key===draftProject),mode=$('task-mode').value,git=!project?.general&&draftOptions?.kind==='git';
 $('draft-project-fields').hidden=!!project?.general;$('draft-general-note').hidden=!project?.general;
 $('draft-general-mode').setAttribute('aria-pressed',String(!!project?.general));$('draft-project-mode').setAttribute('aria-pressed',String(!project?.general));
 $('draft-general-mode').disabled=$('draft-project-mode').disabled=taskCreating||importPending||!!pending;
 $('task-project').textContent=project?.path??'프로젝트 폴더를 선택하세요.';
 $('task-project-select').disabled=taskCreating||importPending||!!pending;$('task-workspace-select').disabled=taskCreating||importPending||!!pending;
 $('check-task').hidden=!pending;$('check-task').disabled=taskCreating;
 $('park-task').hidden=!pending;$('park-task').disabled=taskCreating;
 for(const id of ['task-agent','task-mode','task-branch','task-worktree','task-worktree-name'])$(id).disabled=taskCreating||importPending||!!pending||id!=='task-agent'&&(!draftOptions||!git);
 for(const option of $('task-mode').options)option.disabled=option.value!=='current'&&(!git||!draftOptions?.head);
 $('draft-git-options').hidden=importing||!git;$('draft-git-summary').textContent='브랜치·워크트리 선택'+(draftOptions?.branch?' · '+draftOptions.branch:'');
 $('draft-branch-field').hidden=!git||mode==='existing';$('draft-worktree-field').hidden=mode!=='existing';$('draft-name-field').hidden=mode!=='new';
 const valid=mode==='new'?!!$('task-worktree-name').value.trim()&&!!$('task-branch').value:mode==='existing'?!!$('task-worktree').value:!git||!!$('task-branch').value||!draftOptions?.branches.length;
 $('create-task').disabled=draftDefaultsLoading||taskCreating||importPending||!!pending&&!draftContinue||!taskProjectsReady||draftLoading||!draftOptions||!valid;
 $('create-task').textContent=draftContinue?'준비된 폴더에서 대화 시작':'새 대화 시작';
 const agyOption=$('task-agent').querySelector('option[value=agy]');if(agyOption)agyOption.disabled=importing;
 document.querySelector('.task-create-heading h2').textContent=importing?'기존 대화 가져오기':'새 대화';
 $('draft-workspace-refresh').disabled=taskCreating||draftLoading||!!pending;
 $('draft-add-project').disabled=taskCreating||importPending||!!pending;
 $('task-status').textContent=taskCreating?'대화를 준비하고 있습니다…':pending?(draftContinue?'작업 공간은 준비됐고 세션 생성은 아직 시작되지 않았습니다. 같은 요청으로 계속할 수 있습니다.':'이전 요청의 결과 확인이 필요합니다. 작업 대상은 고정해 두었습니다.')+(draftMessage?'\n'+draftMessage:''):draftMessage;
 $('draft-workspace-note').textContent=draftLoading?'브랜치와 워크트리를 확인하고 있습니다…':mode==='new'?'선택한 브랜치의 커밋에서 새 작업 폴더를 만듭니다. 미커밋 변경은 옮기지 않습니다.':mode==='existing'?'기존 작업 폴더와 브랜치를 그대로 사용합니다. 기존 세션은 왼쪽 목록에서 이어갈 수 있습니다.':git&&$('task-branch').value!==draftOptions.branch?'선택한 브랜치로 현재 폴더를 전환합니다. 실행 중인 작업이나 미커밋 변경이 있으면 중단합니다.':draftOptions?.note??'현재 폴더의 파일과 작업 상태를 그대로 사용합니다.';
 const target=mode==='existing'?draftOptions?.worktrees.find(w=>w.key===$('task-worktree').value)?.path:mode==='new'?'앱 전용 폴더에 새 워크트리':project?.path;
 $('draft-target').hidden=importing||!!project?.general||(mode==='current'&&draftWorkspace().mode==='current');
 $('task-agent').disabled=taskCreating||importPending||!!pending;
 renderDraftAccount();
 $('draft-target').textContent=(project?.projectLabel??project?.label??'프로젝트 미선택')+' → '+(mode==='new'?'새 작업공간':mode==='existing'?'기존 워크트리':project?.workspaceLabel??'기본 작업공간')+' → '+engineName($('task-agent').value)+'\n'+(target??'작업 위치 확인 중')+(git?'\n브랜치: '+(mode==='new'?$('task-worktree-name').value.trim()||'이름 입력':mode==='existing'?draftOptions?.worktrees.find(w=>w.key===$('task-worktree').value)?.branch:$('task-branch').value||'분리된 HEAD'):'');
}
async function createTask(checkOnly){
 if(taskCreating||busy||!token||claudeImportPanel?.blocksCreation)return;
 let request=taskPending();
 if(!checkOnly&&request&&!draftContinue||checkOnly&&!request)return;
 if(!request){
  if($('create-task').disabled)return;
  request={requestId:crypto.randomUUID(),agent:$('task-agent').value,project:draftProject,...(draftSupportsGit?{workspace:draftWorkspace()}:{})};
  try{sessionStorage.setItem(taskPendingKey,JSON.stringify(request));sessionStorage.setItem('maricode-task-defaults:'+request.requestId,JSON.stringify(draftInherited));if($('task-branch-pin')?.checked&&!$('draft-project-fields').hidden)sessionStorage.setItem('maricode-task-pin:'+request.requestId,'1');}catch{draftMessage='요청을 보관하지 못해 시작하지 않았습니다.';renderTaskCreation();return;}
 }
 draftContinue=false;taskCreating=true;busy=true;$('prompt').disabled=true;$('logout').disabled=true;render();renderTaskCreation();
 try{
  const result=await api('/api/tasks'+(checkOnly?'/check':''),{method:'POST',body:request});
  if(result.state==='prepared'||result.state==='none'){draftContinue=true;return;}
  if(result.state!=='created')return;
  await openWorkspace();await selectSession(result.session.id);
  sessionStorage.removeItem(taskPendingKey);$('new-task-panel').hidden=true;workspaceDrawer(false);
  if(sessionStorage.getItem('maricode-task-pin:'+request.requestId)){sessionStorage.removeItem('maricode-task-pin:'+request.requestId);if(!await branchPin?.enable(result.session.id))notice('세션은 만들었지만 브랜치를 고정하지 못했습니다. 세션 정보에서 다시 시도하세요.');}
  let inherited;try{inherited=JSON.parse(sessionStorage.getItem('maricode-task-defaults:'+request.requestId));sessionStorage.removeItem('maricode-task-defaults:'+request.requestId);}catch{}
  let settingsNote='';
  if(inherited?.agent===request.agent){
   for(const field of ['model','effort']){
    await loadSettings();
    if(settingsPending()){settingsNote='설정 변경 결과 확인이 필요합니다.';break;}
    const options=settingsData?.[field==='model'?'models':field==='effort'?'efforts':'permissionModes'];
    if(settingsOwner!==sessionId||!settingsData?.editable||!options?.some(o=>o.value===inherited[field])){settingsNote='일부 이전 설정은 지원 여부를 확인하지 못해 적용하지 않았습니다.';continue;}
    if(settingsData.current[field]===inherited[field])continue;
    $(`setting-${field}`).value=inherited[field]??'';
    // Keep the creation UI locked while using the existing confirmed setting flow.
    await applySetting(field,true);
    if(settingsPending()){settingsNote='설정 변경 결과 확인이 필요합니다.';break;}
    if(settingsData?.current?.[field]!==inherited[field]){settingsNote='이전 설정을 적용하지 못했습니다. 채팅의 모델·추론 설정에서 확인하세요.';break;}
   }
  }
  notice('세션을 열었습니다. '+settingsNote);
  let handoff=null;try{handoff=JSON.parse(sessionStorage.getItem('maricode-handoff:'+request.requestId));sessionStorage.removeItem('maricode-handoff:'+request.requestId);}catch{}
  if(handoff?.text){
   if(!token||sessionId!==result.session.id||hasTargetDraft()){notice('인계 대상이나 기존 초안을 확인해 주세요. 입력창을 바꾸지 않았습니다.');return;}
   const label=trialSessions.find(s=>s.id===result.session.id)?.label??'새 인계 세션';
   $('prompt').value=handoff.text.replace(`대상: 새 인계 세션 (${handoffPlaceholder})`,()=>`대상: ${label} (${result.session.id})`);
   const r=handoff.report??{};$('handoff-note').textContent=`${handoffPurposes[handoff.purpose]?.label??'맥락 요약'} · ${handoff.source} → ${request.agent==='codex'?'Codex':'Claude'} · 텍스트 ${r.included??'?'}개 포함, ${r.omitted??'?'}개 생략, ${r.truncated??'?'}개 일부 잘림. 아직 전송하지 않았습니다. 내용을 검토하고 보내기를 누르세요.`;
   notice('인계용 새 세션을 열고 최근 대화 일부를 입력창에 넣었습니다. 원래 세션은 그대로이며 파일·도구 결과·승인은 전달하지 않습니다.');
  }
  $('prompt').focus();
 }catch(error){
  if(error.rejected)sessionStorage.removeItem(taskPendingKey);
  draftMessage=error.message;if(error.reason==='AI_SETUP')await refreshDraftAccount();
 }finally{taskCreating=false;busy=false;$('prompt').disabled=false;$('logout').disabled=false;render();renderTaskCreation();}
}
function renderDraftAccount(){
 const state=draftAccount?.agent===$('task-agent').value?draftAccount:null;
 const loading=!state||state.loading;
 const view=draftAccountView(state?.provider,{local:!!window.webkit?.messageHandlers?.maricode,localLogin:!!state?.localLogin,found:state?.found?.source});
 $('draft-account-state').textContent=loading?'연결 확인 중…':view.label;
 $('draft-account-state').dataset.state=state?.provider?.state??'unknown';
 $('draft-account-detail').textContent=loading?'':state?.error??(view.connect?'연결하면 앱과 터미널이 이 폴더의 로그인·설정·MCP를 함께 씁니다.':draftRunnerLabel(state?.runner,$('task-agent').value));
 $('prepare-task-agent').textContent=view.connect?'이 설정으로 연결':state?.provider?.state==='connection-required'?'기존 CLI 설정 연결':'AI 실행 파일 연결';
 $('prepare-task-agent').hidden=loading||!view.setup;
 $('draft-account-check').hidden=loading||!view.check;$('draft-account-check').disabled=taskCreating;
 $('draft-account-login').hidden=loading||!view.login;$('draft-account-login').disabled=taskCreating;
 $('prepare-task-agent').disabled=taskCreating;
 claudeImportPanel?.render();
}
async function refreshDraftAccount(){
 const serial=++draftAccountSerial,agent=$('task-agent').value,auth=token;
 draftAccount={agent,loading:true};renderDraftAccount();
 try{const data=await api('/api/accounts');if(serial!==draftAccountSerial||auth!==token||agent!==$('task-agent').value)return;
  draftAccount={agent,provider:data.providers.find(p=>p.agent===agent),localLogin:data.localLogin,runner:data.runner};
  // Read-only lookup so the first session can connect the terminal CLI folder in place.
  if(draftAccount.provider?.state==='connection-required'&&window.webkit?.messageHandlers?.maricode){const found=await api('/api/account-profiles',{method:'POST',body:{action:'discover',agent}}).catch(()=>null);if(serial===draftAccountSerial&&found?.source&&found.binary)draftAccount.found=found;}
 }catch{if(serial===draftAccountSerial&&auth===token)draftAccount={agent,provider:{state:'unknown'}};}
 finally{if(serial===draftAccountSerial)renderDraftAccount();}
}

if(workspaceLayout){
 $('draft-general-mode').onclick=$('empty-general').onclick=async()=>{
 if(busy||taskCreating||taskPending()||claudeImportPanel?.pending)return;busy=true;render();
 try{const r=await api('/api/conversations/prepare',{method:'POST',body:{}});await loadTaskProjects();busy=false;await openNewWorkspace(r.project);}
 catch(error){notice(error.message);}finally{busy=false;render();}
 };
 $('draft-project-mode').onclick=()=>{if(taskPending()||busy||taskCreating)return;draftProject=projectCatalog.find(p=>!p.general)?.key??null;taskProjectsReady=draftProject!==null;renderDraftLocations();loadWorkspaceChoices();inheritDraftDefaults().then(refreshDraftAccount);};
 $('close-new-task').onclick=()=>{$('new-task-panel').hidden=true;draftSerial++;renderWorkspace();};
 $('new-task-toggle').onclick=()=>openNewWorkspace();
 $('park-task').onclick=()=>{
  const request=taskPending();if(!request||taskCreating)return;
  if(!confirm('새 대화가 만들어졌는지 확인하지 못했습니다. 기록은 그대로 두고 다시 준비할까요? 이미 만들어진 대화는 삭제하지 않습니다.'))return;
  try{sessionStorage.setItem('hapi-trial-held-task:'+request.requestId,JSON.stringify(request));sessionStorage.removeItem(taskPendingKey);draftMessage='기존 기록은 보존했습니다.';renderTaskCreation();}catch{draftMessage='보관하지 못했습니다.';renderTaskCreation();}
 };
 $('session-entry-new').onclick=()=>{if(taskCreating||claudeImportPanel?.pending)return;draftSessionMode='new';renderTaskCreation();};
 $('session-entry-import').onclick=()=>{if($('session-entry-import').disabled)return;draftSessionMode='import';if($('task-agent').value==='agy')$('task-agent').value='codex';draftDefaultsSerial++;draftDefaultsLoading=false;draftInherited=null;if(projectCatalog.find(p=>p.key===draftProject)?.general){draftProject=projectCatalog.find(p=>!p.general).key;renderDraftLocations();loadWorkspaceChoices();}renderTaskCreation();refreshDraftAccount();};
 $('create-task').onclick=()=>createTask(false);$('check-task').onclick=()=>createTask(true);
 for(const id of ['task-mode','task-branch','task-worktree','task-worktree-name'])$(id).addEventListener(id==='task-worktree-name'?'input':'change',renderTaskCreation);
 $('draft-workspace-refresh').onclick=loadWorkspaceChoices;$('draft-account-check').onclick=refreshDraftAccount;
 $('task-agent').onchange=()=>{draftDefaultsSerial++;draftDefaultsLoading=false;draftInherited=null;$('draft-defaults').textContent='선택한 AI로 새 대화를 시작합니다.';renderTaskCreation();refreshDraftAccount();};
 $('draft-account-login').onclick=()=>openAccounts();
 for(const field of ['group','sort','ended','details','compact']){
  const el=$('display-'+field);if(el.type==='checkbox')el.checked=sidebarDisplay[field];else el.value=sidebarDisplay[field];
  el.onchange=()=>{sidebarDisplay=displayPreferences({...sidebarDisplay,[field]:el.type==='checkbox'?el.checked:el.value});try{localStorage.setItem('maricode-display-preferences',JSON.stringify(sidebarDisplay));}catch{}renderWorkspace();};
 }
}
function settingsPending(){try{return JSON.parse(sessionStorage.getItem(`hapi-settings-pending:${sessionId}`));}catch{return null;}}
function settingsCurrent(){return {model:session?.model??null,effort:(session?.metadata?.flavor==='codex'?session?.modelReasoningEffort:session?.effort)??null,permissionMode:session?.permissionMode??null};}
function renderSettings(){
 if(!workspaceLayout)return;
 const current=settingsCurrent(),pending=settingsPending(),label=v=>v??'자동 (실제 값 미확정)';
 $('model-name').textContent=engineName(session?.metadata?.flavor);
 const extraOn=settingsOwner===sessionId?(settingsData?.extras??[]).filter(e=>e.current==='fast'||e.current==='plan').map(e=>e.current==='fast'?'Fast':'계획'):[];
 const view=settingsOwner===sessionId?settingsData:null,modelInfo=modelReadout(session,view,messages);
 // The chip shows the value only; where it came from stays in the tooltip.
 const mobile=matchMedia('(max-width:760px)').matches,compact=compactSettings(session?.metadata?.flavor,current.effort,current.permissionMode);
 const modelText=modelInfo.chip.split(' · ')[0]+(extraOn.length?' · '+extraOn.join(' · '):'');
 const modelName=document.createElement('span');modelName.className='chip-model';modelName.textContent=(mobile?'':'모델: ')+modelText;
 const suffix=document.createElement('span');suffix.className='chip-effort';suffix.textContent=mobile?` · ${compact.effort} ▾`:' ▾';
 $('model-chip').replaceChildren(modelName,suffix);$('effort-chip').textContent=`추론: ${current.effort??'자동'} ▾`;
 const accessLabel=view?.permissionModes?.find(o=>o.value===current.permissionMode)?.label??permissionLabel(session?.metadata?.flavor,current.permissionMode)??'미확인';
 $('permissionMode-chip').textContent=mobile?`${compact.access} ▾`:`액세스: ${accessLabel} ▾`;
 $('permissionMode-chip').classList.toggle('access-elevated',compact.elevated);
 $('permissionMode-chip').title=accessLabel;$('permissionMode-chip').setAttribute('aria-label',`액세스 설정: ${accessLabel}`);
 $('model-chip').title=modelInfo.detail;$('model-chip').setAttribute('aria-label',mobile?`모델 및 추론 설정: ${modelText}, ${compact.effort}`:`모델 설정: ${modelText}`);
 $('effort-chip').title='자동 값은 실제 실행값을 확정하지 않습니다.';
 $('settings-current').textContent=modelInfo.detail+`\n서버 설정: 추론 ${label(current.effort)} / 액세스 ${permissionLabel(session?.metadata?.flavor,current.permissionMode)??'미확인'}`;
 const controls=settingsControls(session,{loaded:!!view,editable:!!view?.editable,connected,busy,loading:settingsLoading,pending:!!pending,actionPending:!!actions?.pending,permissionPending:!!permissionActions?.pending}),allowed=controls.apply;
 $('settings-reason').textContent=controls.reason;
 // Codex gave no model list (ended session or no answer): one explicit button, never an automatic resume.
 const nextStep=modelListNotice(view);$('model-list-notice').hidden=!nextStep;
 if(nextStep){$('model-list-text').textContent=nextStep.text;$('model-list-action').textContent=nextStep.label;$('model-list-action').disabled=busy||settingsLoading||!connected||!!actions?.pending||!!pending;}
 for(const field of ['model','effort','permissionMode']){$(`setting-${field}`).disabled=!controls.browse;$(`apply-${field}`).disabled=!allowed||!settingsData?.[field==='model'?'models':field==='effort'?'efforts':'permissionModes']?.length;}
 for(const e of settingsOwner===sessionId?settingsData?.extras??[]:[])if($(`setting-${e.field}`)){$(`setting-${e.field}`).disabled=!controls.browse;$(`apply-${e.field}`).disabled=!allowed;}
 $('load-settings').disabled=busy||settingsLoading||!connected;
 if(pending)$('settings-status').textContent=`${({model:'모델',effort:'추론',permissionMode:'액세스',serviceTier:'속도',collaborationMode:'협업 방식'})[pending.field]??'설정'} 변경을 확인하지 못했습니다 · 요청 ${label(pending.value)}. 자동으로 다시 보내지 않습니다. 결과 확인 전 대화 전송을 잠급니다.`;
}
async function loadSettings(){
 const id=sessionId,mine=++settingsSerial;settingsLoading=true;renderSettings();
 try{
  const result=await api(`/api/sessions/${id}/settings`);
  if(id!==sessionId||mine!==settingsSerial)return;
  settingsData=result;settingsOwner=id;
  for(const field of ['model','effort','permissionMode']){
   const select=$(`setting-${field}`),options=result[field==='model'?'models':field==='effort'?'efforts':'permissionModes']??[];
   select.replaceChildren(...options.map(item=>{const o=document.createElement('option');o.value=item.value??'';o.textContent=item.label;return o;}));
   if(!options.some(o=>o.value===result.current[field])){const o=document.createElement('option');o.value=result.current[field]??'';o.textContent=`현재: ${result.current[field]??(field==='permissionMode'?'미확인':'자동')}${field==='model'&&result.modelList!=='ok'?'':' (목록 밖)'}`;o.disabled=true;select.prepend(o);}
   select.value=result.current[field]??'';
  }
  $('setting-extras').replaceChildren(...(result.extras??[]).map(e=>{
   const row=document.createElement('div'),label=document.createElement('label'),select=document.createElement('select'),apply=document.createElement('button');
   row.className='setting-extra';label.textContent=e.label;select.id='setting-'+e.field;apply.id='apply-'+e.field;apply.type='button';apply.textContent=e.label+' 적용';apply.onclick=()=>applySetting(e.field);
   select.replaceChildren(...e.options.map(item=>{const o=document.createElement('option');o.value=item.value;o.textContent=item.label;return o;}));select.value=e.current;label.append(select);row.append(label,apply);return row;}));
  $('settings-source').textContent=result.source;renderPermissionDescription();
  const pending=settingsPending();
  if(pending&&(result.extras?.find(e=>e.field===pending.field)?.current??result.current[pending.field])===pending.value)sessionStorage.removeItem(`hapi-settings-pending:${id}`);
  $('settings-status').textContent='고른 뒤 ‘적용’을 눌러야 바뀝니다.';
  await refresh();return id===sessionId&&mine===settingsSerial;
 }catch(e){if(id===sessionId)$('settings-status').textContent=e.message;return false;}
 finally{if(mine===settingsSerial){settingsLoading=false;render();}}
}
async function loadModelList(){
 const nextStep=modelListNotice(settingsOwner===sessionId?settingsData:null);
 if(!nextStep||busy||settingsLoading||!connected||actions?.pending)return;
 const id=sessionId,mine=epoch;
 if(nextStep.action==='resume'){
  let resumed=false;busy=true;render();
  try{resumed=await resumeForAction('같은 세션을 다시 열고 있습니다. 열리면 모델 목록을 불러옵니다…');}catch(e){if(mine===epoch)notice(e.message);}finally{busy=false;render();}
  if(id!==sessionId||mine!==epoch)return;
  if(!resumed){$('settings-status').textContent='세션 재개를 확인하지 못해 모델 목록을 불러오지 않았습니다. 상태를 확인한 뒤 다시 시도하세요. 자동으로 다시 열지 않습니다.';return;}
 }
 if(await loadSettings()&&id===sessionId&&mine===epoch)$('settings-status').textContent=settingsData?.modelList==='ok'?'모델 목록을 불러왔습니다. 고른 뒤 ‘모델 적용’을 누르세요.':'모델 목록을 아직 받지 못했습니다. 잠시 뒤 다시 불러오세요.';
}
async function applySetting(field,fromCreation=false){
 if($(`apply-${field}`).disabled&&!(fromCreation&&taskCreating&&settingsOwner===sessionId&&settingsData?.editable))return;
 if(!fromCreation&&session&&!session.active){
  // Ended session: resume first, reload the server values, keep the user's choice, then apply as usual.
  const id=sessionId,mine=epoch,draft=Object.fromEntries(['model','effort','permissionMode'].map(f=>[f,$(`setting-${f}`).value]));let resumed=false;
  busy=true;render();try{resumed=await resumeForAction('같은 세션을 다시 열고 있습니다. 열리면 설정을 적용합니다…');}catch(e){if(mine===epoch)notice(e.message);}finally{busy=false;render();}
  if(id!==sessionId||mine!==epoch)return;
  if(!resumed){$('settings-status').textContent='세션 재개를 확인하지 못해 설정을 적용하지 않았습니다. 상태를 확인한 뒤 다시 적용하세요.';return;}
  if(!await loadSettings()||id!==sessionId||mine!==epoch)return;
  for(const [f,v] of Object.entries(settingsDraft(draft,settingsData??{})))$(`setting-${f}`).value=v;
  renderPermissionDescription();renderSettings();
  if($(`apply-${field}`).disabled){$('settings-status').textContent='세션을 다시 열었습니다. '+($('settings-reason').textContent||'지금은 설정을 적용할 수 없습니다.');return;}
 }
 const id=sessionId,value=$(`setting-${field}`).value||null,expected={...settingsData.current,...(!['model','effort'].includes(field)?{flavor:settingsData.flavor}:{})};
 if(value===(settingsData.extras?.find(e=>e.field===field)?.current??expected[field])){$('settings-status').textContent='이미 같은 값입니다.';return;}
 const key=`hapi-settings-pending:${id}`;
 try{sessionStorage.setItem(key,JSON.stringify({field,value}));}catch{$('settings-status').textContent='변경 요청 상태를 보관할 수 없어 실행하지 않았습니다.';return;}
 busy=true;render();
 try{
  await api(`/api/sessions/${id}/settings`,{method:'POST',body:{field,value,expected}});
 }catch(error){if(error.rejected)sessionStorage.removeItem(key);if(id===sessionId)$('settings-status').textContent=error.rejected?'전송 전에 거부됐습니다. 최신 설정을 확인해 주세요.':'설정이 바뀌었는지 확인하지 못했습니다. ‘결과 확인’을 눌러 주세요.';}
 finally{busy=fromCreation;if(id===sessionId){await loadSettings();render();}}
}
function renderPermissionDescription(){
 const option=settingsOwner===sessionId?settingsData?.permissionModes?.find(o=>o.value===$('setting-permissionMode').value):null;
 $('permission-description').textContent=option?option.description+' 이 대화에만 적용됩니다.':'';
}
if(workspaceLayout){$('setting-permissionMode').onchange=renderPermissionDescription;$('apply-permissionMode').onclick=()=>applySetting('permissionMode');$('load-settings').onclick=loadSettings;$('model-list-action').onclick=loadModelList;$('apply-model').onclick=()=>applySetting('model');$('apply-effort').onclick=()=>applySetting('effort');}

let accountsBusy=false;
async function refreshAccounts(){
 if(accountsBusy||!token)return;
 const auth=token;accountsBusy=true;$('refresh-accounts').disabled=true;$('account-notice').textContent='실행 머신의 로그인 상태를 확인 중입니다.';
 try{
  const [data,profiles]=await Promise.all([api('/api/accounts'),api('/api/account-profiles').catch(()=>null)]);if(auth!==token)return;
  $('account-host').textContent=`확인 대상: ${data.host}`;
  const labels={'connection-required':'기존 CLI 설정 연결 필요',connected:'구독 로그인 확인', 'signed-out':'로그인 필요', 'not-installed':'설치 경로에서 CLI를 찾지 못함','other-auth':'다른 인증 방식 사용 중 · 자동 변경 안 함','not-configured':'아직 연결하지 않은 AI',unknown:'상태 확인 실패 · 기존 인증을 변경하지 않음'};
  $('account-list').replaceChildren(...data.providers.map(p=>{
   const card=document.createElement('article'),h=document.createElement('h3'),status=document.createElement('p'),button=document.createElement('button');h.textContent=p.agent==='claude'?'Claude Code':engineName(p.agent);status.textContent=p.agent==='agy'?agyAccountLabel(p.state):labels[p.state]??labels.unknown;
   const note=document.createElement('small');note.textContent=p.loginPending?'로그인 창 실행/진행 중입니다. Mac에서 완료한 뒤 상태를 다시 확인하세요.':data.localLogin?'계정 식별 정보는 공식 CLI에서 확인하세요.':'새 로그인은 해당 서버 Mac에서 진행해 주세요.';
   button.textContent='연결한 CLI로 공식 로그인';button.hidden=p.agent==='agy';button.disabled=!data.localLogin||p.state!=='signed-out'||p.loginPending;button.onclick=()=>startAccountLogin(p.agent);card.append(h,status,note);const prof=profiles?.[p.agent];if(prof)card.append(accountProfileControls(p.agent,prof,status,data.localLogin));card.append(button);return card;
  }));$('account-notice').textContent='상태 확인 완료. 기존 로그인은 그대로 사용합니다.';
 }catch{if(auth===token)$('account-notice').textContent='계정 상태를 확인하지 못했습니다. 연결과 서버 설정을 확인해 주세요.';}
 finally{accountsBusy=false;$('refresh-accounts').disabled=false;}
}
// One CLI connection per AI; no app-specific account creation or profile switching UI.
function accountProfileControls(agent,prof,status,local){
 const auth=token;return cliProfileControls({agent,local,active:prof.accounts[0],api,valid:()=>auth===token&&!!token,linked:async()=>{await refreshAccounts();await refreshCatalog();if(workspaceLayout)await refreshDraftAccount();$('account-notice').textContent='기존 CLI 설정을 연결했습니다. 다음 대화부터 이 연결을 사용합니다.';}});
}
async function startAccountLogin(agent){
 if(accountsBusy)return;accountsBusy=true;for(const b of $('account-list').querySelectorAll('button'))b.disabled=true;
 try{await api(`/api/accounts/${agent}/login`,{method:'POST',body:{}});$('account-notice').textContent='Mac의 공식 로그인 창을 확인하세요. 완료 후 상태 확인을 누르세요.';}
 catch{$('account-notice').textContent='로그인 시작 결과를 확인하지 못했습니다. Mac 화면과 연결 상태를 먼저 확인하세요. 자동으로 다시 실행하지 않습니다.';}
 finally{accountsBusy=false;}
}
// AI accounts live in one dialog, opened from the sidebar, the palette and the new-conversation form.
function openAccounts(){const d=$('accounts-dialog');if(!d)return;if(!d.open)d.showModal();refreshAccounts();}
if(workspaceLayout){$('accounts-tab').onclick=openAccounts;$('open-accounts').onclick=openAccounts;$('accounts-close').onclick=()=>$('accounts-dialog').close();$('refresh-accounts').onclick=refreshAccounts;}

if(workspaceLayout){
 const panel=$('composer-settings');
 const mobile=matchMedia('(max-width:760px)');
 function closeSettings(){panel.close();panel.hidden=true;for(const id of ['model-chip','effort-chip','permissionMode-chip'])$(id).setAttribute('aria-expanded','false');}
 for(const field of ['model','effort','permissionMode'])$(field+'-chip').onclick=()=>{
  const opening=panel.hidden||panel.dataset.field!==field;closeSettings();if(!opening)return;
  panel.dataset.field=field;panel.hidden=false;$(field+'-chip').setAttribute('aria-expanded','true');
  $('settings-title').textContent=mobile.matches?'대화 설정':field==='model'?'모델 선택':field==='effort'?'추론 수준':'액세스 모드';
  for(const f of ['model','effort','permissionMode'])$(f+'-field').hidden=!mobile.matches&&f!==field;
  if(mobile.matches)panel.showModal();else panel.show();
  $('close-settings').focus();
  if(!settingsLoading&&!busy&&connected)loadSettings();
 };
 $('close-settings').onclick=closeSettings;
 panel.addEventListener('cancel',e=>{e.preventDefault();closeSettings();});
 panel.addEventListener('click',e=>{if(e.target!==panel)return;const r=panel.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeSettings();});
 mobile.addEventListener('change',()=>{closeSettings();renderSettings();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeSettings();workspacePanel('chat');workspaceDrawer(false);}});
 document.addEventListener('click',e=>{if(!e.composedPath().some(el=>el.classList?.contains('composer-wrap')))closeSettings();});
 commandSuggest=createCommandSuggest({input:$('prompt'),list:$('command-suggestions'),load:{key:()=>sessionId&&session?.active?`${epoch}:${sessionId}`:null,fetch:async()=>{const agent=session?.metadata?.flavor;const [c,s]=await Promise.all([api(base()+'/slash-commands').catch(()=>null),api(base()+'/skills').catch(()=>null)]);const reported=c?.success?c.commands:[],chat=supportedChatCommands(agent,reported),inChat=new Set(chat.map(x=>x.name.toLowerCase()));
  // Commands the chat cannot carry are still listed; sending one offers the terminal.
  const terminal=sessionTerminalEnabled?reported.filter(x=>typeof x?.name==='string'&&/^[a-zA-Z][\w.:-]{0,127}$/.test(x.name)&&!inChat.has(x.name.toLowerCase())).map(x=>({...x,description:'터미널에서 실행 · '+(x.description??x.name)})):[];
  return {commands:[...chat,...terminal],skills:s?.success?s.skills:[]};}}});
 fileMentions=createFileMentions({input:$('prompt'),list:$('command-suggestions'),
  // Gemini has no tool that reads or messages another session, so a reference would mean nothing to it.
  sessions:term=>!sessionId||!session||session.metadata?.flavor==='agy'?[]:sessionMentions(sidebarSessions,term),
  search:async term=>{
   if(!fileTabs||!sessionId)return [];
   const r=await api(base()+'/files?query='+encodeURIComponent(term)+'&limit=20');
   return r?.success?r.files:[];
  }});
 bindComposerEnter({input:$('prompt'),form:$('send-form'),button:$('send')});
 finder=createFind({bar:$('find-bar'),input:$('find-input'),count:$('find-count'),scope:()=>$('messages')});$('find-close').onclick=()=>finder.close();
 const shortcuts=[['⌘K','명령 팔레트'],['⌘F','대화에서 찾기'],['Enter','메시지 보내기'],['Shift+Enter','줄바꿈'],['Esc','패널·팝업 닫기']];
 const click=id=>()=>{const b=$(id);if(b&&!b.disabled&&!b.hidden)b.click();};
 palette=createPalette({root:$('palette'),input:$('palette-input'),list:$('palette-list'),items:()=>[
  {group:'동작',label:'새 대화',run:()=>{click('new-task-toggle')();click('session-entry-new')();}},
  {group:'동작',label:'기존 대화 가져오기',keywords:'import 가져오기',run:()=>{click('new-task-toggle')();setTimeout(click('session-entry-import'),50);}},
  {group:'동작',label:'대화에서 찾기',hint:'⌘F',run:()=>finder.open()},
  {group:'동작',label:'프로젝트 사이드바 보이기/숨기기',keywords:'sidebar',run:click('open-nav')},
  {group:'동작',label:'상세 패널 보이기/숨기기',keywords:'inspector 세션 정보',run:click('info-tab')},
  {group:'동작',label:'AI 계정·로그인 상태',keywords:'account login 계정',run:click('accounts-tab')},
  ...(sessionTerminalEnabled&&sessionId?[{group:'동작',label:'터미널에서 이 세션 이어가기',keywords:'terminal cli 터미널 명령 slash',run:()=>openSessionTerminal()}]:[]),
  {group:'동작',label:'대화 목록 새로고침',keywords:'refresh',run:click('refresh-list')},
  ...(pairingEnabled?[{group:'동작',label:'다른 기기 연결',keywords:'pair qr 연결 코드 원격 remote 기기 주소 https',run:()=>openPairing()}]:[]),
  // Conversations that need the user come first: approval, then finished-unseen, then working.
  ...trialSessions.map(s=>({s,status:rowStatus(sessionPresentation(s,sessionCards.get(s.id)?.snapshot).state,unseenDone.has(s.id)&&s.id!==sessionId,peerState(s.id))})).sort((a,b)=>paletteRank(a.status)-paletteRank(b.status))
   .map(({s,status})=>({group:'대화',label:s.displayName??s.label,detail:[s.agent?engineName(s.agent):'',status.label,s.projectLabel].filter(Boolean).join(' · '),run:()=>selectSession(s.id).catch(e=>notice(e.message))})),
  ...shortcuts.map(([k,l])=>({group:'단축키',label:l,hint:k,keywords:'shortcut 단축키',run:()=>{}}))]});
 // Shortcuts only open existing UI; IME composition and modifier-less keys are left alone.
 document.addEventListener('keydown',e=>{
  if(!(e.metaKey||e.ctrlKey)||e.altKey||e.isComposing||e.keyCode===229||!token)return;
  const key=e.key.toLowerCase();
  if(key==='k'){e.preventDefault();palette.isOpen?palette.close():palette.open();}
  else if(key==='f'&&!e.shiftKey&&sessionId){e.preventDefault();finder.open();}
 });
 $('prompt').addEventListener('input',()=>{fitPrompt();render();});
}

async function chooseProject(project){
 if(busy||taskCreating)return false;
 rememberChat();
 if(project.key!==selectedProject){
  selectedProject=project.key;try{sessionStorage.setItem('maricode-project',selectedProject);}catch{}
  const first=trialSessions.find(s=>s.project===(project.path??project.label));
  if(first)await selectSession(first.id);else{epoch++;streamController?.abort();sessionId='';$('prompt').value='';$('handoff-note').textContent='';attachmentComposer?.clear();session=null;messages=[];actions=null;permissionActions=null;connected=false;render();}
 }
 renderWorkspace();return true;
}
function renderProjects(){if(workspaceLayout&&$('project-list')){cardSignature='';renderWorkspace();}}

if(workspaceLayout){
 const bridge=window.webkit?.messageHandlers?.maricode;
 try{const agent=sessionStorage.getItem('maricode-new-session-agent');if(engines.includes(agent))$('task-agent').value=agent;}catch{}
 if(bridge){$('add-project').hidden=false;$('add-project').onclick=()=>bridge.postMessage('add-project');
  $('prepare-task-agent').onclick=async()=>{const found=draftAccount?.found;if(found&&draftAccount?.provider?.state==='connection-required'){$('prepare-task-agent').disabled=true;try{await api('/api/account-profiles',{method:'POST',body:{action:'connect',agent:draftAccount.agent,source:found.source,confirm:true,create:!found.exists,mode:found.mode}});await refreshDraftAccount();}catch(e){draftAccount={...draftAccount,error:e.message||'연결 결과를 확인하지 못했습니다. 상태를 다시 확인하세요.'};renderDraftAccount();}return;}
   if(draftAccount?.provider?.state==='connection-required'){openAccounts();return;}try{sessionStorage.setItem('maricode-new-session-agent',$('task-agent').value);}catch{}bridge.postMessage($('task-agent').value);};
 }
 window.addEventListener('maricode-projects-changed',async event=>{await loadTaskProjects();const added=projectCatalog.find(p=>p.path===event.detail?.path);if(added)await openNewWorkspace(added.key);else renderWorkspace();});
 $('empty-action').onclick=()=>openNewWorkspace();
 $('task-project-select').onchange=()=>{const root=$('task-project-select').value;draftProject=projectCatalog.find(p=>!p.parentKey&&(p.projectId??p.key)===root)?.key??null;taskProjectsReady=draftProject!==null;renderDraftLocations();inheritDraftDefaults().then(()=>{renderTaskCreation();refreshDraftAccount();});loadWorkspaceChoices();};
 $('task-workspace-select').onchange=()=>{draftProject=$('task-workspace-select').value;taskProjectsReady=projectCatalog.some(p=>p.key===draftProject);inheritDraftDefaults().then(()=>{renderTaskCreation();refreshDraftAccount();});loadWorkspaceChoices();};
 if(bridge){$('draft-add-project').hidden=false;$('draft-add-project').onclick=()=>bridge.postMessage('add-project');}
}

function navigationMenu(target){
 const button=document.createElement('button');button.type='button';button.className='navigation-menu';button.append(navigationIcon('more'));button.title=target.name+' 관리';button.setAttribute('aria-label',button.title);button.disabled=busy||taskCreating;
 button.onclick=()=>openNavigation(target);return button;
}
function closeNavigation(){const dialog=$('navigation-dialog');dialog.close();dialog.hidden=true;}
function showNavigation(){const dialog=$('navigation-dialog');dialog.hidden=false;if(!dialog.open)dialog.showModal();}
function openNavigation(target){
 if(navigationPending||busy||taskCreating)return;navigationTarget={...target};
 showNavigation();$('navigation-edit').hidden=false;$('navigation-restores').hidden=true;$('navigation-confirm').hidden=true;
 $('navigation-title').textContent=({project:'프로젝트',workspace:'작업공간',session:'세션'})[target.kind]+' 관리';
 $('navigation-context').textContent=target.name+' · '+target.path;$('navigation-name').value=target.name;$('navigation-status').textContent='';
 $('navigation-remove').hidden=target.default===true;$('navigation-remove').textContent=target.kind==='session'?'세션 제거':'등록 해제';
 $('navigation-remove-help').textContent=target.default?'기본 작업공간은 프로젝트와 함께 등록 해제합니다.':target.kind==='session'?'목록에서만 제거하거나 앱의 대화 기록까지 삭제할 수 있습니다.':target.kind==='project'?'하위 작업공간과 세션도 목록에서 제외합니다. 소스·Git·대화 기록은 그대로 남습니다.':'이 작업공간과 세션을 목록에서 제외합니다. 실제 폴더와 Git 워크트리는 삭제하지 않습니다.';
 // The server refuses to hide a running session; say so up front instead of failing after confirmation.
 const running=target.kind==='session'&&(target.id===sessionId?session?.active:sessionCards.get(target.id)?.snapshot?.active)===true;
 // Hiding a running session ends it first, after one confirmation, instead of disabling the button.
 navigationTarget.running=running;if(running)$('navigation-remove-help').textContent='실행 중인 세션입니다. 제거하면 먼저 실행을 종료합니다.';
 $('navigation-name').focus();
}
async function changeNavigation(input){
 if(navigationPending)return false;navigationPending=true;for(const b of $('navigation-dialog').querySelectorAll('button,input'))b.disabled=true;$('navigation-status').textContent='변경 중…';
 try{await api('/api/navigation',{method:'POST',body:input});await openWorkspace();closeNavigation();notice(input.action==='rename'?'표시 이름을 변경했습니다.':input.action==='restore'?'목록에 복원했습니다.':input.action==='delete'?'세션 기록을 삭제했습니다. CLI 원본 기록은 남아 있습니다.':'목록에서 정리했습니다. 보기 설정에서 복원할 수 있습니다.',{fade:true});return true;}
 catch(error){const text=error.message+' 응답이 끊긴 경우 목록을 새로고침해 결과부터 확인하세요.';$('navigation-status').textContent=text;if($('navigation-dialog').hidden)notice(text);return false;}
 finally{navigationPending=false;for(const b of $('navigation-dialog').querySelectorAll('button,input'))b.disabled=false;}
}
async function restoreNavigation(){
 if(navigationPending)return;$('display-preferences').open=false;navigationTarget=null;showNavigation();$('navigation-edit').hidden=true;$('navigation-restores').hidden=false;$('navigation-restores').replaceChildren();$('navigation-title').textContent='제거한 항목';$('navigation-context').textContent='같은 항목으로 복원합니다. 세션을 새로 만들거나 실행하지 않습니다.';$('navigation-status').textContent='조회 중…';
 try{const data=await api('/api/navigation');if($('navigation-dialog').hidden||navigationTarget)return;
  const items=[...data.removed.filter(r=>r.kind!=='session'||!allSessionEntries.some(s=>s.id===r.id)),...allSessionEntries.filter(s=>s.hidden).map(s=>({kind:'session',id:s.id,name:s.displayName??s.label}))];
  for(const item of items){const row=document.createElement('div'),label=document.createElement('span'),button=document.createElement('button');label.textContent=({project:'프로젝트',workspace:'작업공간',session:'세션'})[item.kind]+' · '+item.name+(item.parent?` (${item.parent} 안)`:'');if(item.parent)row.className='navigation-child';button.textContent='복원';button.setAttribute('aria-label',item.name+' 복원');button.onclick=()=>changeNavigation({kind:item.kind,id:item.id,action:'restore'});row.append(label);if(!item.parent)row.append(button);
   // Permanent delete removes only the app record; a second click confirms because it cannot be undone.
   if(item.kind==='session'){const remove=document.createElement('button');remove.textContent='기록 삭제';remove.className='danger';remove.setAttribute('aria-label',item.name+' 기록 삭제');
    remove.onclick=()=>{if(remove.dataset.confirm){changeNavigation({kind:'session',id:item.id,action:'delete'});return;}remove.dataset.confirm='1';remove.textContent='삭제 확인';$('navigation-status').textContent='앱의 대화 기록을 영구 삭제합니다. 되돌릴 수 없습니다. 터미널 Claude CLI의 원본 기록은 남습니다. 한 번 더 누르면 삭제합니다.';};row.append(remove);}
   $('navigation-restores').append(row);}
  $('navigation-status').textContent=items.length?'제거한 프로젝트 안의 세션은 프로젝트를 복원하면 함께 돌아옵니다. 기록 삭제는 바로 할 수 있습니다.':'복원할 항목이 없습니다.';
 }catch(e){$('navigation-status').textContent=e.message;}
}
if(workspaceLayout){
 $('navigation-dialog').addEventListener('cancel',e=>{e.preventDefault();if(!navigationPending)closeNavigation();});
 $('navigation-close').onclick=()=>{if(!navigationPending)closeNavigation();};
 $('navigation-rename').onclick=()=>{if(navigationTarget)changeNavigation({kind:navigationTarget.kind,id:navigationTarget.id,action:'rename',name:$('navigation-name').value});};
 $('navigation-remove').onclick=()=>{const t=navigationTarget,session=t.kind==='session';$('navigation-confirm').hidden=false;$('navigation-confirm-delete').hidden=!session;
  $('navigation-confirm-remove').textContent=session?'목록에서만 제거':'등록 해제 확인';
  $('navigation-confirm-text').textContent=session?`${t.running?'실행을 종료한 뒤 ':''}어떻게 제거할까요? 목록에서만 제거하면 ‘제거한 항목 복원’에서 되돌릴 수 있습니다. 기록까지 삭제하면 앱의 대화 기록이 영구 삭제되며 되돌릴 수 없습니다(터미널 CLI 원본 기록은 남음).`:'위 항목을 목록에서 정리할까요? 원본은 유지하며 나중에 복원할 수 있습니다.';};
 $('navigation-cancel-remove').onclick=()=>{$('navigation-confirm').hidden=true;};
 // Session removal: bookmark only (restorable) or also delete the app record. A running session is ended first.
 async function removeTarget(deleteRecord){const t=navigationTarget;if(!t)return;
  if(t.kind==='session'&&t.running){closeNavigation();navigationTarget=null;
   // Ending acts on the open conversation: stop unless it really is this one (unsaved file edits can keep the old one).
   if(t.id!==sessionId){try{await selectSession(t.id);}catch(e){notice(e.message);return;}if(t.id!==sessionId)return;}
   await untilConnected();if(t.id!==sessionId)return;
   if(!await endCurrentSession(false))return;}
  if(await changeNavigation({kind:t.kind,id:t.id,action:'remove'})&&deleteRecord)await changeNavigation({kind:'session',id:t.id,action:'delete'});}
 $('navigation-confirm-remove').onclick=()=>removeTarget(false);
 $('navigation-confirm-delete').onclick=()=>removeTarget(true);
 $('restore-navigation').onclick=restoreNavigation;
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!navigationPending)closeNavigation();});
}

// Native close recovery uses this local workspace's existing authenticated API.
let quitDialogOpen=false;
const quitFlow=createQuitFlow({
 list:async()=>{const c=await api('/config');if(!Array.isArray(c.sessions))throw Error('세션 목록을 확인하지 못했습니다.');return c.sessions.map(s=>s.id);},
 read:async id=>(await api('/api/sessions/'+encodeURIComponent(id))).session,
 archive:(id,body)=>api('/api/sessions/'+encodeURIComponent(id)+'/archive',{method:'POST',body}),
 finish:()=>{const bridge=window.webkit?.messageHandlers?.maricode;if(bridge&&quitNonce){const nonce=quitNonce;quitNonce=null;bridge.postMessage('quit-ready:'+nonce);}}
});
let quitNonce=null;
window.addEventListener('pagehide',()=>{if(quitNonce)window.webkit?.messageHandlers?.maricode?.postMessage('quit-cancelled:'+quitNonce);quitNonce=null;});
window.addEventListener('maricode-close-request',async event=>{
 if(!workspaceLayout||!window.webkit?.messageHandlers?.maricode)return;
 const nonce=event.detail;if(typeof nonce!=='string'||!/^[-a-f0-9]{36}$/i.test(nonce))return;
 if(quitDialogOpen){quitNonce=nonce;const message=document.getElementById('quit-close-status');if(message)message.textContent='서버 종료가 아직 차단되어 있습니다. 돌아가기로 작업·연결·미확인 상태를 확인해 주세요.';return;}
 quitNonce=nonce;quitDialogOpen=true;
 const dialog=document.createElement('dialog');dialog.className='archive-dialog';dialog.setAttribute('aria-label','실행 종료 후 앱 닫기');
 const heading=document.createElement('h2');heading.textContent='앱을 닫기 전에 실행을 종료할까요?';
 const details=document.createElement('p');details.textContent='이 Mac의 실행 상태를 확인 중입니다…';
 const rows=document.createElement('ul'),status=document.createElement('p');status.id='quit-close-status';status.setAttribute('role','status');
 const buttons=document.createElement('div');buttons.className='archive-buttons';
 const cancel=document.createElement('button');cancel.textContent='돌아가기';cancel.autofocus=true;
 const confirm=document.createElement('button');confirm.textContent='실행 종료 후 앱 닫기';confirm.className='archive-confirm';confirm.disabled=true;
 cancel.onclick=()=>dialog.close();buttons.append(cancel,confirm);dialog.append(heading,details,rows,status,buttons);document.body.append(dialog);dialog.showModal();
 dialog.addEventListener('close',()=>{quitDialogOpen=false;if(quitNonce)window.webkit.messageHandlers.maricode.postMessage('quit-cancelled:'+quitNonce);quitNonce=null;dialog.remove();},{once:true});
 let approved;
 try{
  if(!token||busy||actions?.pending||permissionActions?.pending||settingsPending())throw Error('로그인이나 진행 중인 요청이 끝난 뒤 닫아 주세요.');
  approved=await quitFlow.review();if(!dialog.open)return;
  for(const p of approved.sessions){const li=document.createElement('li');li.textContent=p.label+' · '+p.agent;rows.append(li);}
  details.textContent=approved.sessions.length?'표시된 이 Mac 세션의 실행을 종료하고 앱을 닫습니다. 대화·파일·설정은 보존됩니다. 모든 창의 미전송 입력·첨부는 먼저 보관하세요.':'종료할 실행 세션이 없습니다. 미확인 작업이나 서버 상태 때문에 닫기가 막혔을 수 있습니다. 상태를 확인한 뒤 다시 닫아 주세요.';
  confirm.disabled=approved.sessions.length===0;
 }catch(e){status.textContent=e.message;}
 confirm.onclick=async()=>{
  confirm.disabled=true;cancel.disabled=true;busy=true;render();status.textContent='실행 종료 확인 중…';
  const prevent=e=>e.preventDefault();dialog.addEventListener('cancel',prevent);
  try{await quitFlow.confirm(approved);status.textContent='실행 종료 확인 완료 · 앱을 닫는 중…';}
  catch(e){status.textContent=e.message+' 앱은 열어 두었습니다.';}
  finally{busy=false;render();cancel.disabled=false;dialog.removeEventListener('cancel',prevent);}
 };
});
// Messages sent while the engine worked wait in HAPI's queue until the turn ends; HAPI reports which are still waiting.
let queuedIds=new Set(),queueBusy=new Set(),stopping=false;
async function refreshQueue(serial){
 const owner=sessionId,local=messages.filter(m=>m.content?.role==='user'&&typeof m.localId==='string').slice(-20);
 if(!local.length||!session?.thinking&&!queuedIds.size){if(queuedIds.size){queuedIds=new Set();render();}return;}
 try{const r=await api(base()+'/messages/queued-state',{method:'POST',body:{localIds:local.map(m=>m.localId)}});
  if(serial!==refreshSerial||owner!==sessionId||!Array.isArray(r?.queuedLocalIds))return;
  const next=new Set(local.filter(m=>r.queuedLocalIds.includes(m.localId)).map(m=>m.id));
  if([...next].join()!==[...queuedIds].join()){queuedIds=next;render();}
 }catch{}
}
async function queueAction(id,kind){
 if(queueBusy.has(id))return;queueBusy.add(id);render();const owner=sessionId;
 try{const r=await api(base()+'/messages/'+encodeURIComponent(id)+(kind==='steer'?'/steer':''),{method:kind==='steer'?'POST':'DELETE',...(kind==='steer'?{body:{}}:{})});
  if(owner!==sessionId)return;
  notice(r?.status==='cancelled'?'대기 중인 메시지를 취소했습니다.':r?.status==='steered'?'진행 중인 작업에 메시지를 반영했습니다.':r?.status==='invoked'?(kind==='steer'?'이미 AI에 전달된 메시지입니다.':'이미 AI에 전달된 메시지라 취소하지 않았습니다.'):`처리하지 못했습니다. ${r?.error??''} 상태를 확인해 주세요.`);
 }catch(e){if(owner===sessionId)notice(e.message+' 자동으로 다시 시도하지 않습니다.');}
 finally{queueBusy.delete(id);await refresh().catch(()=>{});render();}
}
const cancelQueued=id=>queueAction(id,'cancel'),steerQueued=id=>queueAction(id,'steer');
// HAPI's Claude and ACP Antigravity launchers keep queued messages across an abort and send the next one right away;
// Codex clears its queue on abort, so stop-and-send is only offered where queued messages survive.
async function stopTurn(done='중지를 요청했습니다. 이미 바뀐 파일은 되돌리지 않습니다.'){
 if(stopping||!session?.thinking)return;stopping=true;render();const owner=sessionId;
 try{await api(base()+'/abort',{method:'POST',body:{}});if(owner===sessionId)notice(done);}
 catch(e){if(owner===sessionId)notice('중지 요청을 확인하지 못했습니다. '+e.message);}
 finally{stopping=false;await refresh().catch(()=>{});render();}
}
if($('stop'))$('stop').onclick=()=>stopTurn();
if($('open-terminal'))$('open-terminal').onclick=()=>openSessionTerminal();
if($('menu-terminal'))$('menu-terminal').onclick=()=>openSessionTerminal();
if($('menu-handoff'))$('menu-handoff').onclick=()=>{
 revealInPanel('handoff-controls');
 handoffChoice.focus({preventScroll:true});
};
if($('copy-session-reference'))$('copy-session-reference').onclick=async()=>{const config=trialSessions.find(s=>s.id===sessionId);if(!config)return;
 try{await navigator.clipboard.writeText(sessionReference(sessionId,sessionPresentation({...config,firstPrompt:firstPrompts.get(sessionId)},session).title));notice('참조를 복사했습니다. 다른 대화의 입력창에 붙여 넣으면 그 AI가 이 대화를 찾아 읽을 수 있습니다.');}catch{notice('참조를 복사하지 못했습니다.');}};
// A reply HAPI was waiting for is lost when this session's CLI restarts, so the person can ask for a read-only check.
if($('check-delegated'))$('check-delegated').onclick=()=>{const prompt=$('prompt');if(prompt.value||prompt.readOnly){notice('작성 중인 내용을 먼저 보내거나 지워 주세요.');return;}
 prompt.value='이 대화에서 다른 세션에 맡긴 작업의 진행 상태와 결과를 inspect_peer로 읽어서 정리해 줘. 그 세션에 새 메시지를 보내거나 깨우지는 마.';prompt.dispatchEvent(new Event('input',{bubbles:true}));prompt.focus();notice('요청 내용을 확인한 뒤 보내세요.');};
// Menus close once an item is chosen, so the result they open is not hidden behind them.
for(const menu of document.querySelectorAll('details.connection-menu'))menu.addEventListener('click',e=>{if(e.target.closest('button')&&!e.target.closest('summary'))menu.open=false;});
function updateJumpLatest(){const s=$('conversation-history'),b=$('jump-latest');if(s&&b)b.hidden=!moreBelow(s);updateStuckPrompt();}
// Keep original messages in normal flow. A zero-height sticky layer shows only a visual copy;
// clamping the original bubble changes scrollHeight and can fight browser scroll anchoring.
function updateStuckPrompt(){
 const scroller=$('conversation-history');if(!scroller)return;
 if(!pinnedPrompt){
  const layer=document.createElement('div'),card=document.createElement('div'),label=document.createElement('small'),text=document.createElement('span');
  layer.className='pinned-prompt-layer';layer.setAttribute('aria-hidden','true');card.className='pinned-prompt';card.hidden=true;
  card.append(label,text);layer.append(card);scroller.prepend(layer);pinnedPrompt={card,label,text};
 }
 const bounds=scroller.getBoundingClientRect();
 const bubble=[...$('messages').querySelectorAll('.bubble.user:not(.child-message):not(.queued)')].findLast(b=>b.getBoundingClientRect().top<=bounds.top+1);
 const {card,label,text}=pinnedPrompt;card.hidden=!bubble;if(!bubble)return;
 const rect=bubble.getBoundingClientRect(),heading=[...(bubble.querySelector(':scope > small')?.childNodes??[])].map(n=>n.textContent.trim()).filter(Boolean).join(' '),body=bubble.querySelector(':scope > span')?.textContent??'';
 if(label.textContent!==heading)label.textContent=heading;if(text.textContent!==body)text.textContent=body;
 card.style.left=(rect.left-bounds.left)+'px';card.style.width=rect.width+'px';
}
if($('jump-latest')){const s=$('conversation-history');s.addEventListener('scroll',updateJumpLatest,{passive:true});
 // Cards and streamed replies grow the content without a scroll event.
 const grow=new ResizeObserver(updateJumpLatest);grow.observe($('messages'));grow.observe(s);
 $('jump-latest').onclick=()=>s.scrollTo({top:s.scrollHeight,behavior:'smooth'});}

// Unsaved file edits: the browser asks before the page goes away (closing, reloading).
addEventListener('beforeunload',e=>{if(fileTabs?.unsaved){e.preventDefault();e.returnValue='';}});


// Called by the native updater and by the remote page after a server switch.
// It only reports readiness. An HTTP request cannot initiate installation.
function canChangeVersion(){
 try{
  return workspaceLayout&&!updateBlocked({
   keys:Object.keys(sessionStorage),pending:actions?.pending||permissionActions?.pending||claudeImportPanel?.pending||
    session?.resumeUnconfirmed||Object.keys(session?.agentState?.requests??{}).length,
   unsaved:fileTabs?.unsaved,draft:$('prompt').value||$('handoff-note').textContent||chatDrafts.hasOther(sessionId)||
    (!$('new-task-panel').hidden&&$('task-worktree-name').value),
   attachments:attachmentComposer?.hasDrafts,busy:busy||taskCreating||terminalBusy||navigationPending||session?.thinking,
   voice:voiceInput?.active,dialog:document.querySelector('dialog[open]')
  });
 }catch{return false;}
}
window.maricodeCanUpdate=canChangeVersion;
if(workspaceLayout&&versionHeaders['X-Maricode-Version']&&!window.webkit?.messageHandlers?.maricode){
 let checkingVersion=false,waitingForRefresh=false;
 const refreshVersion=async()=>{
  if(document.hidden||checkingVersion||!token)return;
  checkingVersion=true;
  try{
   const r=await fetch('/manifest.webmanifest',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
   const next=r.headers.get('X-Maricode-Version');
   if(!r.ok||!/^\d+\.\d+\.\d+$/.test(next)||next===pageVersion)return;
   if(canChangeVersion()){
    // Never refresh a document loaded by POST or re-send a command.
    location.replace('/workspace');return;
   }
   if(!waitingForRefresh){waitingForRefresh=true;notice('서버가 업데이트됐습니다. 초안과 첨부를 보관하고 새로고침하세요.');}
  }catch{/* Offline. Existing read recovery owns reconnects. */}
  finally{checkingVersion=false;}
 };
 document.addEventListener('visibilitychange',refreshVersion);
 window.addEventListener('online',refreshVersion);
 setInterval(refreshVersion,30000);
}
