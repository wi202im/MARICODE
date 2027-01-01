import {icon} from './icons.mjs';
import {selectedFiles,validateFiles,fileBase64,attachmentMetadata,formatSize,imageThumbnail} from './attachments.mjs';
export function createAttachmentComposer({form,prompt,context,upload,changed,notice,thumbnail=imageThumbnail}){
 const drafts=new Map(),list=document.createElement('div'),picker=document.createElement('input'),button=document.createElement('button');let renderedKey='';
 list.className='attachment-list';list.setAttribute('aria-label','전송할 첨부파일');picker.type='file';picker.multiple=true;picker.hidden=true;
 button.type='button';button.className='attach-button';button.append(icon('attach',document));button.title='파일 첨부 · 이미지/파일 붙여넣기 · 끌어놓기';button.setAttribute('aria-label','파일 첨부');
 form.prepend(list,picker);form.querySelector('.composer-footer').prepend(button);prompt.required=false;
 const entries=()=>drafts.get(context().id)??[];
 const blocked=(pickerOwner=null)=>{const c=context();return !c.id||(!c.connected&&pickerOwner!==c.id)||!c.active||c.busy||c.pending;};
 function add(files,owner=null){
  if(!files.length)return;
  if(owner&&owner!==context().id){notice('대화가 바뀌어 파일을 첨부하지 않았습니다.');return;}
  if(blocked(owner)){notice('연결된 세션에서 이전 요청을 확인한 뒤 첨부해 주세요.');return;}
  const next=[...entries()],excluded=[];
  for(const file of files){
   const name=file.name||'clipboard.png';
   try{
    validateFiles([file],next);
    const entry={id:crypto.randomUUID(),file,name,type:file.type||'application/octet-stream',size:file.size,state:'local'};
    if(/^image\/(png|jpeg|webp|gif)$/.test(file.type)){
     try{entry.preview=URL.createObjectURL(file);}catch{} // A preview is optional.
    }
    next.push(entry);
   }catch(e){excluded.push(name+' · '+e.message);}
  }
  const added=files.length-excluded.length;
  if(added){drafts.set(context().id,next);changed();}
  if(excluded.length)notice(added+'개 추가, '+excluded.length+'개 제외 · '+excluded.slice(0,3).join(' / ')+(excluded.length>3?' 외 '+(excluded.length-3)+'개':''));
  else notice(context().connected?'첨부를 준비했습니다. 보내기를 누를 때 선택한 서버로 업로드합니다.':'첨부를 보관했습니다. 다시 연결되면 보내기를 눌러 주세요.');
 }
 let pickerOwner=null;
 button.onclick=()=>{if(blocked())return;pickerOwner=context().id;picker.click();};
 picker.oncancel=()=>{pickerOwner=null;};
 picker.onchange=()=>{const files=Array.from(picker.files),owner=pickerOwner;pickerOwner=null;picker.value='';add(files,owner);};
 form.addEventListener('paste',e=>{const files=selectedFiles(e.clipboardData);if(files.length){e.preventDefault();add(files);}});
 form.addEventListener('dragover',e=>{if(Array.from(e.dataTransfer?.types??[]).includes('Files')){e.preventDefault();form.classList.add('file-drop');}});
 form.addEventListener('dragleave',e=>{if(!form.contains(e.relatedTarget))form.classList.remove('file-drop');});
 form.addEventListener('drop',e=>{form.classList.remove('file-drop');const files=selectedFiles(e.dataTransfer);if(files.length){e.preventDefault();add(files);}});
 function clear(id=context().id){for(const entry of drafts.get(id)??[])if(entry.preview)URL.revokeObjectURL(entry.preview);drafts.delete(id);render();}
 function render(){
  button.disabled=blocked();const owner=context().id,selected=entries(),disabled=!!context().busy||!!context().pending;
  const key=JSON.stringify([owner,disabled,selected.map(e=>[e.id,e.state])]);
  if(key===renderedKey)return;renderedKey=key;list.hidden=!selected.length;list.replaceChildren();
  if(entries().length){const hint=document.createElement('small');hint.className='attachment-draft-note';hint.textContent=`첨부 ${selected.length}/5개 · ${formatSize(selected.reduce((n,e)=>n+e.size,0))} / 10 MB · 현재 창에서만 유지`;list.append(hint);}
  for(const [index,entry] of selected.entries()){
   const card=document.createElement('div');card.className='attachment-chip '+entry.state;
   if(entry.preview){const image=document.createElement('img');image.src=entry.preview;image.alt=entry.name;card.append(image);}
   const label=document.createElement('span'),name=document.createElement('strong'),state=document.createElement('small');name.textContent=entry.name;
   state.textContent=`${formatSize(entry.size)} · ${{local:'전송 시 업로드',retry:'보내기를 눌러 다시 시도',uploading:'업로드 중',ready:'업로드 완료',unknown:'결과 미확인 · 재전송 안 함'}[entry.state]}`;label.append(name,state);card.append(label);
   const remove=document.createElement('button');remove.type='button';remove.append(icon('close',document));remove.id='attachment-remove-'+entry.id;remove.setAttribute('aria-label',`${entry.name} 첨부 제거 (${index+1}/${selected.length})`);remove.disabled=disabled;
   remove.onclick=()=>{if(context().id!==owner||context().busy||context().pending)return;if(entry.preview)URL.revokeObjectURL(entry.preview);drafts.set(owner,entries().filter(e=>e!==entry));changed();};card.append(remove);list.append(card);
  }
 }
 return {render,clear,clearAll(){for(const id of drafts.keys())clear(id);},get hasDrafts(){return [...drafts.values()].some(items=>items.length);},get count(){return entries().length;},get uncertain(){return entries().some(e=>e.state==='unknown');},metadata(){if(entries().some(e=>e.state!=='ready'))throw Error('첨부 업로드 상태를 확인해 주세요.');return entries().map(e=>e.metadata);},
  async prepare(){const id=context().id,selected=entries();
   for(const entry of selected){
    if(context().id!==id)throw Error('전송 대상이 바뀌었습니다.');if(entry.state==='ready')continue;if(entry.state!=='local'&&entry.state!=='retry')throw Error('첨부 결과가 미확인입니다. 자동으로 다시 업로드하지 않습니다.');
    entry.state='uploading';render();
    let content;
    try{content=await fileBase64(entry.file);}
    catch{entry.state='retry';render();throw Error(entry.name+' 파일을 읽지 못했습니다. 다시 보내거나 파일을 제거해 주세요.');}
    if(context().id!==id){entry.state='local';render();throw Error('전송 대상이 바뀌었습니다.');}
    try{const result=await upload(id,{requestId:entry.id,filename:entry.name,mimeType:entry.type,content});entry.metadata=attachmentMetadata(entry,result);
     // Thumbnail is display-only; a decode failure still sends the attachment without it.
     if(entry.preview){try{const previewUrl=await thumbnail(entry.file);if(previewUrl)entry.metadata.previewUrl=previewUrl;}catch{}}
     entry.state='ready';}
    catch(e){
     if(e?.rejected===true){entry.state='retry';throw Error(entry.name+' 업로드가 거절되었습니다. '+e.message);}
     entry.state='unknown';throw Error(entry.name+' 업로드 결과를 확인할 수 없습니다. 해당 파일을 제거하면 나머지를 보낼 수 있습니다.');
    }finally{render();}
   }
   return selected.map(e=>e.metadata);
  }
 };
}
