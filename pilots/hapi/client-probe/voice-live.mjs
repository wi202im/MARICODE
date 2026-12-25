const endpoint='wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const actions=['list','open','result','changes','files','draft','clarify'];
const filters=['all','working','approval'];
const properties={
  action:{type:'STRING',enum:actions},
  filter:{type:'STRING',enum:filters},
  index:{type:'INTEGER',description:'One-based position in the last displayed list'},
  query:{type:'STRING',description:'Session or project name from the command'},
  text:{type:'STRING',description:'Instruction to draft for the selected coding agent'}
};

export function validCommand(value){
  if(!value||!actions.includes(value.action)||Object.keys(value).some(key=>!Object.hasOwn(properties,key)))return false;
  if(value.filter!==undefined&&(!filters.includes(value.filter)||value.action!=='list'))return false;
  if(value.index!==undefined&&(!Number.isSafeInteger(value.index)||value.index<1||value.query!==undefined))return false;
  if(value.query!==undefined&&(typeof value.query!=='string'||!value.query.trim()||value.query.length>150))return false;
  return value.action==='draft'
    ?typeof value.text==='string'&&!!value.text.trim()&&value.text.length<=4000
    :value.text===undefined;
}

// A turn ends at the proposed command. The model receives no workspace data or execution authority.
export function interpretAudio({key,audio,prompt,signal,connect=(url,options)=>new WebSocket(url,options)}){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const ws=connect(endpoint,{headers:{'x-goog-api-key':key}});
    ws.binaryType='arraybuffer';
    let ready=false,done=false;
    const fail=()=>finish(null);
    const timer=setTimeout(fail,18000);
    signal?.addEventListener('abort',fail,{once:true});
    function finish(command){
      if(done)return;
      done=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',fail);
      ws.close();
      if(command)resolve(command);
      else reject(Error('Gemini Live 명령을 확인하지 못했습니다.'));
    }
    const send=packet=>ws.send(JSON.stringify(packet));
    ws.onclose=ws.onerror=fail;
    ws.onopen=()=>{
      if(done)return;
      send({setup:{
        model:'models/gemini-live-1',
        generationConfig:{responseModalities:['AUDIO']},
        realtimeInputConfig:{automaticActivityDetection:{disabled:true}},
        systemInstruction:{parts:[{text:prompt}]},
        tools:[{functionDeclarations:[{
          name:'maricode',description:'Propose one workspace command for local review.',
          parameters:{type:'OBJECT',properties,required:['action']}
        }]}]
      }});
    };
    ws.onmessage=({data})=>{
      if(done)return;
      try{
        const packet=JSON.parse(typeof data==='string'?data:Buffer.from(data).toString());
        if(packet.setupComplete){
          if(ready)return fail();
          ready=true;
          send({realtimeInput:{activityStart:{}}});
          // Each 8192-character chunk encodes whole PCM16 samples.
          for(let offset=0;offset<audio.length;offset+=8192){
            send({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000',data:audio.slice(offset,offset+8192)}}});
          }
          send({realtimeInput:{activityEnd:{}}});
        }else if(packet.toolCall){
          const calls=packet.toolCall.functionCalls;
          if(!ready||calls?.length!==1||calls[0].name!=='maricode'||!validCommand(calls[0].args))return fail();
          finish(calls[0].args);
        }else if(packet.error||packet.toolCallCancellation||packet.serverContent?.turnComplete)fail();
      }catch{fail();}
    };
  });
}
