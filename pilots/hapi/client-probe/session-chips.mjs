// Only drafts containing session references use the bundled editor. Its document is
// the exact HAPI message, so copy, undo, draft restore and retry keep the same IDs.
import {Compartment,EditorState,StateField} from './vendor/codemirror/state.js';
import {Decoration,EditorView,keymap,WidgetType} from './vendor/codemirror/view.js';
import {defaultKeymap,history,historyKeymap} from './vendor/codemirror/commands.js';
import {sessionCitations} from './session-links.mjs';

class SessionChip extends WidgetType{
 constructor(reference){super();Object.assign(this,reference);}
 eq(other){return this.id===other.id&&this.title===other.title&&this.from===other.from&&this.to===other.to;}
 toDOM(view){
  const doc=view.dom.ownerDocument,chip=doc.createElement('span'),link=doc.createElement('a'),remove=doc.createElement('button');
  chip.className='session-chip';chip.contentEditable='false';
  link.href='#';link.dataset.session=this.id;link.textContent='#'+(this.title||this.id.slice(0,8));
  link.title=this.title+' · '+this.id.slice(0,8)+' 대화 열기';
  remove.type='button';remove.textContent='×';remove.setAttribute('aria-label',this.title+' 대화 참조 제거');
  remove.onmousedown=event=>event.preventDefault();
  remove.onclick=()=>{
   if(view.state.readOnly||!view.dom.contains(chip))return;
   const {from,to}=this;
   const end=view.state.sliceDoc(to,to+1)===' '?to+1:to;
   view.dispatch({changes:{from,to:end},selection:{anchor:from},userEvent:'delete.selection',scrollIntoView:true});
   view.focus();
  };
  chip.append(link,remove);return chip;
 }
}
function chips(doc){
 const ranges=[];
 for(const ref of sessionCitations(doc.toString())){
  ranges.push(Decoration.replace({widget:new SessionChip(ref)}).range(ref.from,ref.to));
 }
 return Decoration.set(ranges);
}
const references=StateField.define({
 create:state=>chips(state.doc),
 update:(value,tr)=>tr.docChanged?chips(tr.newDoc):value,
 provide:field=>[EditorView.decorations.from(field),EditorView.atomicRanges.of(view=>view.state.field(field))]
});

// Keep the native textarea as the single source for the existing send and draft flows.
// Never relay a send directly. The same composition and pending-request guards run first.
export function mountSessionEditor(input){
 const access=new Compartment();
 const editable=()=>[EditorState.readOnly.of(input.disabled||input.readOnly),EditorView.editable.of(!input.disabled&&!input.readOnly)];
 const selection=()=>({anchor:input.selectionStart,head:input.selectionEnd});
 let updating=false;
 const view=new EditorView({doc:input.value,selection:selection(),extensions:[
  references,access.of(editable()),EditorView.lineWrapping,history(),
  EditorView.editorAttributes.of({class:'session-composer'}),
  EditorView.contentAttributes.of({role:'combobox','aria-label':'메시지','aria-autocomplete':'list','aria-controls':'command-suggestions','aria-describedby':'keyboard-hint'}),
  EditorView.domEventHandlers({
   keydown(event){
    if(!['ArrowUp','ArrowDown','Enter','Tab','Escape'].includes(event.key))return false;
    const relay=new KeyboardEvent('keydown',{key:event.key,code:event.code,keyCode:event.keyCode,
     shiftKey:event.shiftKey,altKey:event.altKey,ctrlKey:event.ctrlKey,metaKey:event.metaKey,
     isComposing:event.isComposing,repeat:event.repeat,cancelable:true});
    const handled=!input.dispatchEvent(relay);
    if(handled)event.stopPropagation();
    return handled;
   },
   compositionstart(){input.dispatchEvent(new Event('compositionstart'));},
   compositionend(){input.dispatchEvent(new Event('compositionend'));},
   blur(){input.dispatchEvent(new Event('blur'));}
  }),
  keymap.of([...defaultKeymap,...historyKeymap]),
  EditorView.updateListener.of(update=>{
   if(updating||!update.docChanged&&!update.selectionSet)return;
   const {from,to}=update.state.selection.main;
   if(update.docChanged)input.value=update.state.doc.toString();
   input.setSelectionRange(from,to);
   if(update.docChanged)input.dispatchEvent(new Event('input',{bubbles:true}));
  })
 ]});
 const focused=input===input.ownerDocument.activeElement;
 input.after(view.dom);input.hidden=true;
 if(focused)view.focus();
 const copyAria=()=>{
  for(const name of ['aria-expanded','aria-activedescendant']){
   if(input.hasAttribute(name))view.contentDOM.setAttribute(name,input.getAttribute(name));
   else view.contentDOM.removeAttribute(name);
  }
 };
 copyAria();
 const observer=new MutationObserver(changes=>{
  if(changes.some(c=>['readonly','disabled'].includes(c.attributeName)))view.dispatch({effects:access.reconfigure(editable())});
  copyAria();
 });
 observer.observe(input,{attributes:true,attributeFilter:['readonly','disabled','aria-expanded','aria-activedescendant']});
 return {
  sync(){
   const before=view.state.doc.toString(),after=input.value;
   if(before===after)return;
   // Insert just the selected mention or dictation so undo doesn't replace the rest of the draft.
   let from=0,end=before.length,next=after.length;
   while(from<end&&from<next&&before[from]===after[from])from++;
   while(end>from&&next>from&&before[end-1]===after[next-1]){end--;next--;}
   updating=true;
   try{view.dispatch({changes:{from,to:end,insert:after.slice(from,next)},selection:selection(),scrollIntoView:true,userEvent:'input.complete'});}
   finally{updating=false;}
  },
  focus(){view.focus();},
  destroy(){
   const focused=view.hasFocus;
   observer.disconnect();view.destroy();input.hidden=false;
   if(focused)input.focus({preventScroll:true});
  }
 };
}
