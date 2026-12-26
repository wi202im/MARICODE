const actions=['list','open','result','changes','files','draft','clarify'];
const filters=['all','working','approval'];
export const commandProperties={
  action:{type:'STRING',enum:actions},
  filter:{type:'STRING',enum:filters},
  index:{type:'INTEGER',description:'One-based position in the last displayed list'},
  query:{type:'STRING',description:'Session or project name from the command'},
  text:{type:'STRING',description:'Instruction to draft for the selected coding agent'}
};

export function validCommand(value){
  if(!value||!actions.includes(value.action)||Object.keys(value).some(key=>!Object.hasOwn(commandProperties,key)))return false;
  if(value.action==='clarify'&&Object.keys(value).length!==1||value.action==='list'&&value.index!==undefined)return false;
  if(value.filter!==undefined&&(!filters.includes(value.filter)||value.action!=='list'))return false;
  if(value.index!==undefined&&(!Number.isSafeInteger(value.index)||value.index<1||value.query!==undefined))return false;
  if(value.query!==undefined&&(typeof value.query!=='string'||!value.query.trim()||value.query.length>150))return false;
  return value.action==='draft'
    ?typeof value.text==='string'&&!!value.text.trim()&&value.text.length<=4000
    :value.text===undefined;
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
