// @-mentions in the composer. Picking a file inserts "@path " as text; the AI reads the file itself (nothing is
// attached). Conversation references come from the sidebar and are available before HAPI returns file matches.
export function mentionQuery(text,caret=text.length){
 const m=/(^|\s)@([^\s@]{0,200})$/.exec(String(text??'').slice(0,caret));
 return m?{term:m[2],start:caret-m[2].length-1}:null;
}
export function insertMention(text,caret,query,path,reference='@'+path){
 const before=text.slice(0,query.start),after=text.slice(caret).replace(/^\S*/,'');
 const insert=reference+(after.startsWith(' ')?'':' ');
 return {text:before+insert+after,caret:before.length+insert.length};
}
export function createFileMentions({input,list,search,sessions=()=>[],delay=150,setTimer=setTimeout,clearTimer=clearTimeout}){
 let items=[],buttons=[],active=0,timer=null,query=null,pending=false;
 const doc=input.ownerDocument;
 const current=()=>mentionQuery(input.value,input.selectionStart??input.value.length);
 function matches(now){return query&&query.start===now?.start&&query.term===now.term;}
 function close(){
  clearTimer(timer);query=null;pending=false;items=[];buttons=[];
  if(list.dataset.owner!=='mention')return;
  list.hidden=true;list.replaceChildren();input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
 }
 function choose(item){
  if(!items.includes(item))return;
  const caret=input.selectionStart??input.value.length,now=current();if(!matches(now)){close();return;}
  if(item.insert&&!sessions(now.term).some(s=>s.fullPath===item.fullPath&&s.insert===item.insert)){close();return;}
  const next=insertMention(input.value,caret,now,item.fullPath,item.insert);input.value=next.text;input.setSelectionRange?.(next.caret,next.caret);
  input.dispatchEvent(new Event('input',{bubbles:true}));close();input.focus();
 }
 function highlight(index){
  const previous=buttons[active];
  if(previous){previous.className='command-option mention-option';previous.setAttribute('aria-selected','false');}
  active=index;
  const current=buttons[index];
  current.className='command-option mention-option active';current.setAttribute('aria-selected','true');
  input.setAttribute('aria-activedescendant',current.id);
  current.scrollIntoView?.({block:'nearest'});
 }
 function appendGroup(kind,label,rows){
  if(!rows.length)return;
  const group=doc.createElement('div');group.className='mention-group mention-'+kind;
  group.setAttribute('role','group');group.setAttribute('aria-label',label+' '+rows.length);
  for(const item of rows){
   const b=doc.createElement('button');b.type='button';b.id='mention-option-'+items.length;
   b.className='command-option mention-option';b.setAttribute('role','option');b.setAttribute('aria-selected','false');
   const name=doc.createElement('span');name.className='command-name';name.textContent=item.fileName;
   const detail=doc.createElement('span');detail.className='command-description';detail.textContent=item.filePath||'프로젝트 폴더';
   b.title=name.textContent+' · '+detail.textContent;
   b.append(name,detail);b.onmousedown=e=>e.preventDefault();b.onclick=()=>choose(item);
   items.push(item);buttons.push(b);group.append(b);
  }
  if(list.dataset.owner!=='mention'){list.dataset.owner='mention';list.replaceChildren();}
  list.append(group);list.hidden=false;input.setAttribute('aria-expanded','true');
  if(items.length===rows.length){list.scrollTop=0;highlight(0);}
 }
 function update(){
  close();query=current();if(!query)return;
  const ticket=query;pending=true;
  appendGroup('sessions','대화',sessions(ticket.term));
  timer=setTimer(async()=>{
   let files=[];
   try{files=await search(ticket.term);}catch{/* File search must not dismiss local conversations. */}
   if(ticket!==query)return;
   if(!matches(current())){close();return;}
   pending=false;
   const paths=Array.isArray(files)?files.filter(f=>typeof f?.fullPath==='string').slice(0,12):[];
   appendGroup('files','파일',paths.map(({fileName,filePath,fullPath})=>({fileName,filePath,fullPath})));
   if(!items.length)close();
  },delay);
 }
 input.addEventListener('input',update);
 input.addEventListener('blur',()=>{const ticket=query;setTimeout(()=>{if(query===ticket)close();},100);});
 // Registered before the Enter-to-send binding, which skips events this handler already handled.
 input.addEventListener('keydown',e=>{
  if(e.isComposing||e.keyCode===229||!query)return;
  if(pending&&!items.length){
   if(!matches(current())){close();return;}
   // An Enter meant to select a suggestion must not send the half-typed command.
   if((e.key==='Enter'&&!e.shiftKey)||e.key==='Tab')e.preventDefault();
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
   return;
  }
  if(list.hidden||list.dataset.owner!=='mention'||!items.length)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();highlight((active+(e.key==='ArrowDown'?1:items.length-1))%items.length);}
  else if((e.key==='Enter'&&!e.shiftKey)||e.key==='Tab'){e.preventDefault();choose(items[active]);}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
 });
 return {reset:close};
}
