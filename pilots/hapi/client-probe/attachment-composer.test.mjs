import test from 'node:test';
import assert from 'node:assert/strict';
import {createAttachmentComposer} from './attachment-composer.mjs';
// Small DOM double: assert observable controls and identity across server refreshes.
class Element {
 children=[];attributes={};listeners={};
 append(...nodes){this.children.push(...nodes);}
 prepend(...nodes){this.children.unshift(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(k,v){this.attributes[k]=v;}
 addEventListener(k,v){this.listeners[k]=v;}
 querySelector(){return this.footer;}
}
test('duplicate attachment controls stay distinct and survive unrelated refreshes',t=>{
 const prior=globalThis.document;globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};t.after(()=>{globalThis.document=prior;});
 const form=new Element();form.footer=new Element();let context={id:'session-a',active:true,connected:true,busy:false,pending:null},composer;
 composer=createAttachmentComposer({form,prompt:{},context:()=>context,upload:()=>assert.fail('draft must not upload'),changed:()=>composer.render(),notice:()=>{}});
 const file=new File(['trial'],'same.txt',{type:'text/plain'});
 form.listeners.paste({clipboardData:{files:[file,file]},preventDefault(){}});
 const list=form.children[0],first=list.children[1].children.at(-1),second=list.children[2].children.at(-1);
 assert.notEqual(first.attributes['aria-label'],second.attributes['aria-label']);
 assert.notEqual(first.id,second.id);
 composer.render();assert.equal(list.children[1].children.at(-1),first);assert.equal(list.children[2].children.at(-1),second);
 second.onclick();assert.equal(composer.count,1);assert.equal(list.children[1].children.at(-1).id,first.id);
 const oldControl=list.children[1].children.at(-1);context={...context,id:'session-b'};composer.render();oldControl.onclick();assert.equal(composer.count,0);
 context={...context,id:'session-a'};composer.render();assert.equal(composer.count,1);
});
test('sending a pasted image keeps a small thumbnail in the sent attachment metadata',async t=>{
 const prior=globalThis.document;globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};t.after(()=>{globalThis.document=prior;});
 const priorUrl=URL.createObjectURL;URL.createObjectURL=()=>'blob:local';t.after(()=>{URL.createObjectURL=priorUrl;});
 const form=new Element();form.footer=new Element();const context={id:'session-a',active:true,connected:true,busy:false,pending:null};let composer;const made=[];
 composer=createAttachmentComposer({form,prompt:{},context:()=>context,upload:async(id,body)=>({success:true,path:'/owned/'+body.filename}),changed:()=>composer.render(),notice:()=>{},
  thumbnail:async file=>{made.push(file.name);if(file.name==='broken.png')throw Error('decode');return 'data:image/jpeg;base64,/9j/thumb';}});
 const image=new File(['png'],'image.png',{type:'image/png'}),broken=new File(['png'],'broken.png',{type:'image/png'}),text=new File(['t'],'note.txt',{type:'text/plain'});
 form.listeners.paste({clipboardData:{files:[image,broken,text]},preventDefault(){}});
 const sent=await composer.prepare();
 assert.deepEqual(made,['image.png','broken.png']);
 assert.equal(sent[0].previewUrl,'data:image/jpeg;base64,/9j/thumb');
 assert.equal('previewUrl' in sent[1],false,'thumbnail failure must not block sending');
 assert.equal('previewUrl' in sent[2],false);
 assert.deepEqual(composer.metadata(),sent,'retry uses the same metadata as the first send');
});
test('multiple picker selection keeps valid files in order, reports exclusions and uploads only on send',async t=>{
 const prior=globalThis.document;globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};t.after(()=>{globalThis.document=prior;});
 const form=new Element();form.footer=new Element();const uploads=[];let composer,message;
 composer=createAttachmentComposer({form,prompt:{},context:()=>({id:'session-a',active:true,connected:true}),
  upload:async(id,body)=>{uploads.push(body);return {success:true,path:'/owned/'+body.filename};},
  changed:()=>composer.render(),notice:text=>{message=text;}});
 const picker=form.children[1];assert.equal(picker.multiple,true);
 const select=files=>{picker.files=files;picker.onchange();assert.equal(picker.value,'');};
 select([new File(['a'],'a.txt'),new File([],'empty.txt'),new File(['b'],'b.txt')]);
 assert.equal(composer.count,2);assert.match(message,/empty.txt/);assert.match(message,/빈 파일/);
 select(['c','d','e','f'].map(name=>new File([name],name)));
 assert.equal(composer.count,5);assert.match(message,/5개/);assert.equal(uploads.length,0);
 const sent=await composer.prepare();assert.deepEqual(sent.map(a=>a.filename),['a.txt','b.txt','c','d','e']);
 assert.deepEqual(await composer.prepare(),sent);assert.equal(uploads.length,5);
 assert.equal(new Set(uploads.map(a=>a.requestId)).size,5);
});
test('a picker returning during reconnect keeps a local draft only for the original session',t=>{
 const prior=globalThis.document;globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};t.after(()=>{globalThis.document=prior;});
 const form=new Element();form.footer=new Element();const context={id:'a',connected:true,active:true};let composer;
 composer=createAttachmentComposer({form,prompt:{},context:()=>context,upload:()=>assert.fail(),notice:()=>{},changed:()=>composer.render()});
 const picker=form.children[1];picker.click=()=>{};picker.files=[new File(['a'],'a.txt')];
 form.footer.children[0].onclick();context.connected=false;picker.onchange();assert.equal(composer.count,1);
 context.connected=true;composer.render();form.footer.children[0].onclick();context.id='b';picker.onchange();assert.equal(composer.count,0);
 context.id='a';assert.equal(composer.count,1);
});

function uploadFixture(t,files,upload){
 const prior=globalThis.document;globalThis.document={createElement:()=>new Element(),createElementNS:()=>new Element()};t.after(()=>{globalThis.document=prior;});
 const form=new Element();form.footer=new Element();let composer;
 composer=createAttachmentComposer({form,prompt:{},context:()=>({id:'session-a',active:true,connected:true}),upload,changed:()=>composer.render(),notice:()=>{}});
 const picker=form.children[1];picker.files=files;picker.onchange();
 return composer;
}
test('unreadable file can be manually retried without reuploading a completed sibling',async t=>{
 const file=new File(['b'],'b.txt'),sent=[];let readable=false;
 file.arrayBuffer=async()=>{if(!readable)throw Error('read failed');return new Uint8Array([98]).buffer;};
 const composer=uploadFixture(t,[new File(['a'],'a.txt'),new File(['x'],'bad\\name'),file],async(id,p)=>{
  sent.push(p.filename);return {success:true,path:'/owned/'+p.filename};
 });
 assert.equal(composer.count,2);
 await assert.rejects(composer.prepare(),/b.txt/);
 assert.equal(composer.uncertain,false);assert.deepEqual(sent,['a.txt']);
 readable=true;assert.equal((await composer.prepare()).length,2);assert.deepEqual(sent,['a.txt','b.txt']);
});
test('explicit rejection allows manual retry but duplicate ID blocks re-upload',async t=>{
 const calls=[];
 let error=Object.assign(Error('inactive'),{status:409,rejected:true});
 const composer=uploadFixture(t,[new File(['x'],'test.txt')],async(id,p)=>{calls.push(p.requestId);throw error;});
 await assert.rejects(composer.prepare());assert.equal(composer.uncertain,false);assert.equal(calls.length,1);
 error=Object.assign(Error('duplicate'),{status:409});
 await assert.rejects(composer.prepare());assert.equal(composer.uncertain,true);assert.equal(calls[0],calls[1]);
 await assert.rejects(composer.prepare());assert.equal(calls.length,2);
});
for(const result of [null,{success:false}]){
 test('no retry for '+(result?'missing receipt':'timeout'),async t=>{
  let count=0;
  const other=uploadFixture(t,[new File(['x'],'other.txt')],async()=>{count++;if(!result)throw Error('timeout');return result;});
  await assert.rejects(other.prepare());assert.equal(other.uncertain,true);await assert.rejects(other.prepare());assert.equal(count,1);
 });
}
