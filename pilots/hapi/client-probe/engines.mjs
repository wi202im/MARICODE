export const engines=Object.freeze(['claude','codex','agy']);
export const engineName=agent=>({claude:'Claude',codex:'Codex',agy:'Gemini (Antigravity)'})[agent]??'에이전트';
// 2026-12-31 user decision: conversations started here run without per-tool approval. Existing and imported ones keep theirs.
export const startPermission=Object.freeze({claude:'bypassPermissions',codex:'yolo',agy:'always-proceed'});

export function geminiModels(catalog){
 if(catalog?.success!==true||catalog.error||!Array.isArray(catalog.availableModels))return [];
 return catalog.availableModels.filter(item=>typeof item?.modelId==='string'&&/^gemini-[a-z0-9._-]+$/i.test(item.modelId));
}

// agy lists effort as model-id suffix variants (gemini-4-neon-high). HAPI 0.37.2 stores the base model and the effort
// separately (shared/src/agyModels.ts), so group the variants the same way. A single variant is a fixed model.
export const agyEfforts=Object.freeze(['low','medium','high','xhigh','max']);
export function geminiChoices(catalog){
 const split=id=>{const m=/^(gemini-.+)-(low|medium|high|xhigh|max)$/.exec(id);return m?{model:m[1],effort:m[2]}:{model:id,effort:null};};
 const entries=geminiModels(catalog),variants=new Map();
 for(const entry of entries){const {model,effort}=split(entry.modelId);if(!effort)continue;if(!variants.has(model))variants.set(model,[]);variants.get(model).push(effort);}
 const choices=new Map();
 for(const entry of entries){
  const {model,effort}=split(entry.modelId),listed=variants.get(model),adjustable=!!listed&&new Set(listed).size>1,value=adjustable?model:entry.modelId;
  if(choices.has(value))continue;
  const label=adjustable?(typeof entry.name==='string'?entry.name.replace(new RegExp(`\\s*\\(${effort}\\)$`,'i'),''):model):(entry.name??entry.modelId);
  choices.set(value,{value,label,efforts:adjustable?agyEfforts.filter(e=>listed.includes(e)):[],first:adjustable?listed[0]:null});
 }
 return [...choices.values()];
}

// Matches HAPI 0.37.2's hasActiveSteeringTurn + remote/approval guards:
// Codex, Claude and ACP Antigravity report agentState.steeringActive while a turn accepts mid-turn steer.
export function canSteerSession(session){
 if(!session?.active||!session.thinking||session.agentState?.steeringActive!==true)return false;
 if(session.agentState?.controlledByUser===true&&!session.metadata?.capabilities?.concurrentClients)return false;
 if(Object.keys(session.agentState?.requests??{}).length>0)return false;
 const flavor=session.metadata?.flavor;
 if(flavor==='codex'||flavor==='claude')return true;
 if(flavor==='agy')return session.metadata?.agyProtocol==='acp';
 return false;
}

// HAPI's Claude and ACP Antigravity launchers keep queued messages across /abort and run the next one right away;
// Codex clears its queue on abort, so stop-and-send is only offered where the queued message survives.
export function canInterruptSession(session){
 if(!session?.active||!session.thinking)return false;
 const flavor=session.metadata?.flavor;
 return flavor==='claude'||flavor==='agy'&&session.metadata?.agyProtocol==='acp';
}
