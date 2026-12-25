import {commandProperties,validCommand} from './voice-live.mjs';

const endpoint='wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1';
const properties=Object.fromEntries(Object.entries(commandProperties)
  .map(([name,field])=>[name,{...field,type:field.type.toLowerCase()}]));
const tool={
  type:'function',name:'maricode',description:'Propose one workspace command for local review.',
  parameters:{type:'object',properties,required:['action'],additionalProperties:false}
};

function reason(error){
  if(['insufficient_quota','rate_limit_exceeded','billing_hard_limit_reached'].includes(error?.code))return 'quota';
  if(['invalid_api_key','model_not_found','permission_denied','insufficient_permissions'].includes(error?.code)||
     error?.type==='authentication_error')return 'access';
  return 'network';
}

export function checkRealtime({key,signal,connect}){
  return session({key,signal,connect,checking:true});
}

export function interpretRealtime({key,audio,text,prompt,signal,connect}){
  return session({key,audio,text,prompt,signal,connect,checking:false});
}

// One server-owned connection per confirmed turn. No VAD, transcription, spoken answer or tool execution.
function session({key,audio,text,prompt,signal,checking,connect=(url,options)=>new WebSocket(url,options)}){
  return new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    const ws=connect(endpoint,{headers:{Authorization:'Bearer '+key}});
    ws.binaryType='arraybuffer';
    let phase='connecting';
    const fail=()=>finish('network');
    const timer=setTimeout(()=>finish('timeout'),checking?9000:18000);
    function finish(error,command){
      if(phase==='closed')return;
      phase='closed';
      clearTimeout(timer);
      signal?.removeEventListener('abort',fail);
      ws.close();
      if(error)reject(Object.assign(Error('OpenAI Realtime 응답을 확인하지 못했습니다.'),{reason:error}));
      else resolve(command);
    }
    const send=packet=>ws.send(JSON.stringify(packet));
    signal?.addEventListener('abort',fail,{once:true});
    ws.onerror=fail;
    ws.onclose=event=>finish(event.code===1008?'access':'network');
    ws.onmessage=({data})=>{
      if(phase==='closed')return;
      try{
        const packet=JSON.parse(typeof data==='string'?data:Buffer.from(data).toString());
        if(packet.type==='error')return finish(reason(packet.error));
        if(packet.type==='session.created'&&phase==='connecting'){
          phase='configuring';
          send({type:'session.update',session:{
            type:'realtime',output_modalities:['text'],
            audio:{input:{format:{type:'audio/pcm',rate:24000},turn_detection:null}},
            tools:[tool],tool_choice:'required',
            ...(checking?{}:{instructions:prompt})
          }});
        }else if(packet.type==='session.updated'&&phase==='configuring'){
          if(checking)return finish();
          if(text!==undefined){
            phase='waiting';
            send({type:'conversation.item.create',item:{type:'message',role:'user',content:[{type:'input_text',text}]}});
            return send({type:'response.create'});
          }
          phase='committing';
          for(let offset=0;offset<audio.length;offset+=32768){
            send({type:'input_audio_buffer.append',audio:audio.slice(offset,offset+32768)});
          }
          send({type:'input_audio_buffer.commit'});
        }else if(packet.type==='input_audio_buffer.committed'&&phase==='committing'){
          phase='waiting';
          send({type:'response.create'});
        }else if(packet.type==='response.done'&&phase==='waiting'){
          const response=packet.response;
          if(response?.status_details?.error)return finish(reason(response.status_details.error));
          if(response?.status!=='completed'||!Array.isArray(response.output))return finish('unclear');
          const items=response.output.filter(item=>item.type!=='reasoning');
          const [call]=items;
          if(items.length!==1||call.type!=='function_call'||call.name!=='maricode'||
             (call.status&&call.status!=='completed')||typeof call.arguments!=='string')return finish('unclear');
          const command=JSON.parse(call.arguments);
          if(!validCommand(command))return finish('unclear');
          finish(null,command);
        }
      }catch{finish('unclear');}
    };
  });
}
