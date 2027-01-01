const actions=['list','open','result','changes','files','draft','delegate','delegations','compare','clarify'];
const filters=['all','working','approval','waiting','replied'];
export const commandProperties={
  action:{type:'STRING',enum:actions},
  filter:{type:'STRING',enum:filters},
  index:{type:'INTEGER',description:'One-based position in the last displayed list'},
  otherIndex:{type:'INTEGER',description:'Second distinct displayed position for compare only'},
  query:{type:'STRING',description:'Session or project name from the command'},
  text:{type:'STRING',description:'Instruction to draft for the selected coding agent'}
};

export function validCommand(value){
  if(!value||!actions.includes(value.action)||Object.keys(value).some(key=>!Object.hasOwn(commandProperties,key)))return false;
  if(value.action==='clarify'&&Object.keys(value).length!==1||value.action==='list'&&value.index!==undefined)return false;
  if(value.filter!==undefined){
    const allowed={list:['all','working','approval'],delegations:['all','waiting','replied'],open:['approval']};
    if(!allowed[value.action]?.includes(value.filter))return false;
    if(value.action==='open'&&(value.index!==undefined||value.query!==undefined))return false;
  }
  if(value.index!==undefined&&(!Number.isSafeInteger(value.index)||value.index<1||value.query!==undefined))return false;
  if(value.query!==undefined&&(typeof value.query!=='string'||!value.query.trim()||value.query.length>150))return false;
  if(value.action==='compare'){
    if(value.query!==undefined||value.text!==undefined)return false;
    return value.index===undefined?value.otherIndex===undefined:
      Number.isSafeInteger(value.otherIndex)&&value.otherIndex>0&&value.otherIndex!==value.index;
  }
  if(value.otherIndex!==undefined)return false;
  if(value.action==='delegations'&&(value.index!==undefined||value.query!==undefined))return false;
  if(value.action!=='delegate'&&value.action!=='draft')return value.text===undefined;
  if(typeof value.text!=='string'||!value.text.trim()||value.text.length>4000)return false;
  return value.action==='draft'||((value.index!==undefined||value.query!==undefined)&&!value.text.includes('/sessions/'));
}


export const schema={
 type:'object',required:Object.keys(commandProperties),additionalProperties:false,
 properties:Object.fromEntries(Object.entries(commandProperties).map(([k,v])=>[k,k==='action'
   ?{type:'string',enum:v.enum}
   :{...v,type:[v.type.toLowerCase(),'null'],...(v.enum?{enum:[...v.enum,null]}:{})}]))
};

export const failure=reason=>Object.assign(Error('AI command unavailable'),{reason});

export function parseCommand(text){
 try{
  const data=JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,''));
  if(Object.keys(data).some(k=>!Object.hasOwn(commandProperties,k)))throw failure('unclear');
  const command=Object.fromEntries(Object.entries(data).filter(([,v])=>v!==null));
  if(validCommand(command))return command;
 }catch{}
 throw failure('unclear');
}
