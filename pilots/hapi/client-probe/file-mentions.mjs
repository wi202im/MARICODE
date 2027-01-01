// @ searches the project's files. # searches the local conversation list only.
export function mentionQuery(text,caret=text.length){
 const m=/(?:^|\s)(@[^\s@]{0,200}|#[^\s@#]{0,200})$/.exec(String(text??'').slice(0,caret));
 return m?{prefix:m[1][0],term:m[1].slice(1),start:caret-m[1].length}:null;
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
 function matches(now){return query&&query.start===now?.start&&query.prefix===now.prefix&&query.term===now.term;}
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
   const detail=doc.createElement('span');detail.className='command-description';detail.textContent=item.filePath||(item.insert?'대화':'프로젝트 폴더');
   b.title=[item.location,name.textContent,detail.textContent].filter(Boolean).join(' · ');
   if(item.insert){
    const dot=doc.createElement('span');dot.className='task-dot'+(item.dot?' '+item.dot:'');b.append(dot);
   }
   b.append(name,detail);b.onmousedown=e=>e.preventDefault();b.onclick=()=>choose(item);
   items.push(item);buttons.push(b);group.append(b);
  }
  if(list.dataset.owner!=='mention'){list.dataset.owner='mention';list.replaceChildren();}
  list.append(group);list.hidden=false;input.setAttribute('aria-expanded','true');
  if(items.length===rows.length){list.scrollTop=0;highlight(0);}
 }
 function update(){
  close();query=current();if(!query)return;
  const ticket=query;
  if(ticket.prefix==='#'){
   const rows=sessions(ticket.term);
   for(let i=0;i<rows.length;){
    const location=rows[i].location,start=i++;
    while(i<rows.length&&rows[i].location===location)i++;
    appendGroup('sessions',location?location+' · 대화':'대화',rows.slice(start,i));
   }
   if(!items.length)close();
   return;
  }
  pending=true;
  timer=setTimer(async()=>{
   let files=[];
   try{files=await search(ticket.term);}catch{/* Leave the file query in the draft. */}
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
