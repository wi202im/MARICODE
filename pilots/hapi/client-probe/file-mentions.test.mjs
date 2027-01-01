import test from 'node:test';import assert from 'node:assert/strict';
import {mentionQuery,insertMention,createFileMentions} from './file-mentions.mjs';

test('an @ word before the caret is a mention query; e-mail-like text is not',()=>{
 assert.deepEqual(mentionQuery('이 파일 @src/ap'),{term:'src/ap',start:5});
 assert.deepEqual(mentionQuery('@'),{term:'',start:0});
 assert.equal(mentionQuery('mail a@b.c'),null);assert.equal(mentionQuery('@a b'),null);
 assert.deepEqual(insertMention('보기 @ap 다음',6,{term:'ap',start:3},'src/app.mjs'),{text:'보기 @src/app.mjs 다음',caret:15});
 assert.deepEqual(insertMention('@ap',3,{term:'ap',start:0},'src/app.mjs'),{text:'@src/app.mjs ',caret:13});
});
function fake(){
 const handlers={},nodes=[];const doc={createElement:tag=>{const n={tag,children:[],attrs:{},append(...c){this.children.push(...c);},setAttribute(k,v){this.attrs[k]=v;}};nodes.push(n);return n;}};
 const input={value:'',selectionStart:0,ownerDocument:doc,attrs:{},addEventListener:(t,f)=>{(handlers[t]??=[]).push(f);},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(){},dispatchEvent(e){for(const f of handlers[e.type]??[])f(e);},focus(){},setSelectionRange(a){this.selectionStart=a;}};
 const list={hidden:true,dataset:{},children:[],append(...c){this.children.push(...c);},replaceChildren(...c){this.children=c;}};
 return {input,list,handlers,type(text){input.value=text;input.selectionStart=text.length;input.dispatchEvent({type:'input'});},key(key){const e={key,preventDefault(){this.prevented=true;},stopPropagation(){}};for(const f of handlers.keydown)f(e);return e;}};
}
test('all matching conversations are selectable before a slow file lookup, with separate groups',async()=>{
 const f=fake();let next;
 const rows=Array.from({length:20},(_,i)=>({fileName:'검토 '+i,filePath:'프로젝트',fullPath:'id'+i,insert:'[검토 '+i+'](/sessions/id'+i+')'}));
 const files=Promise.withResolvers();
 createFileMentions({input:f.input,list:f.list,sessions:()=>rows,search:()=>files.promise,setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 f.type('@');const pending=next();
 assert.equal(f.list.hidden,false);
 assert.equal(f.list.children[0].attrs.role,'group');
 assert.equal(f.list.children[0].children.length,20);
 for(let i=0;i<15;i++)f.key('ArrowDown');
 files.resolve([{fileName:'검토.txt',fullPath:'검토.txt'}]);await pending;
 assert.equal(f.list.children.length,2);assert.equal(f.list.children[1].children.length,1);
 assert.equal(f.input.attrs['aria-activedescendant'],'mention-option-15');
 assert.equal(f.key('Enter').prevented,true);
 assert.equal(f.input.value,rows[15].insert+' ');
});
test('a conversation can be chosen while files are pending and late files stay closed',async()=>{
 const f=fake(),files=Promise.withResolvers();let next;
 const row={fileName:'작업',fullPath:'id',insert:'[작업](/sessions/id)'};
 createFileMentions({input:f.input,list:f.list,sessions:()=>[row],search:()=>files.promise,setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 f.type('@작');const pending=next();f.key('Enter');
 assert.equal(f.input.value,row.insert+' ');
 files.resolve([{fileName:'작업.md',fullPath:'작업.md'}]);await pending;
 assert.equal(f.list.hidden,true);
});
test('a removed conversation cannot be selected from an open menu',async()=>{
 const f=fake();let next,rows=[{fileName:'작업',fullPath:'id',insert:'[작업](/sessions/id)'}];
 createFileMentions({input:f.input,list:f.list,sessions:()=>rows,search:async()=>[],setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 f.type('@작');await next();rows=[];
 assert.equal(f.key('Enter').prevented,true);
 assert.equal(f.input.value,'@작');assert.equal(f.list.hidden,true);
});
test('a file match cannot insert a session reference',async()=>{
 const f=fake();let next;
 createFileMentions({input:f.input,list:f.list,search:async()=>[{fileName:'a.txt',fullPath:'a.txt',insert:'[다른 대화](/sessions/id)'}],setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 f.type('@a');await next();f.key('Enter');
 assert.equal(f.input.value,'@a.txt ');
});
test('typing @term searches the session files; Enter inserts the chosen path instead of sending',async()=>{
 const f=fake(),terms=[];
 createFileMentions({input:f.input,list:f.list,delay:0,search:async term=>{terms.push(term);return [{fileName:'app.mjs',filePath:'src',fullPath:'src/app.mjs'},{fileName:'api.mjs',filePath:'src',fullPath:'src/api.mjs'}];}});
 f.type('여기 @ap');await new Promise(r=>setTimeout(r,5));
 assert.deepEqual(terms,['ap']);assert.equal(f.list.hidden,false);assert.equal(f.list.children[0].children.length,2);
 f.key('ArrowDown');const e=f.key('Enter');assert.equal(e.prevented,true);
 assert.equal(f.input.value,'여기 @src/api.mjs ');assert.equal(f.list.hidden,true);
 f.type('끝');await new Promise(r=>setTimeout(r,5));assert.equal(f.list.hidden,true);assert.equal(f.key('Enter').prevented,undefined);
});
test('a session entry inserts its reference instead of an @path',async()=>{
 const f=fake();createFileMentions({input:f.input,list:f.list,delay:0,search:async()=>[],sessions:()=>[{fileName:'결제',filePath:'대화',fullPath:'id',insert:'[결제](/sessions/id)'}]});
 f.type('이어서 @결');await new Promise(r=>setTimeout(r,5));f.key('Enter');assert.equal(f.input.value,'이어서 [결제](/sessions/id) ');
});

test('rapid mention edits discard stale buttons and block Enter while the new list is pending',async()=>{
 const f=fake();let next;
 const item=term=>({fileName:term,fullPath:term});
 createFileMentions({input:f.input,list:f.list,search:async term=>[item(term)],setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 f.type('@A');await next();const old=f.list.children[0].children[0];
 f.type('@A-2');
 assert.equal(f.key('Enter').prevented,true);assert.equal(f.input.value,'@A-2');
 assert.equal(f.list.hidden,true);
 old.onclick();assert.equal(f.input.value,'@A-2');
 await next();f.key('Enter');assert.equal(f.input.value,'@A-2 ');
});
test('a late lookup cannot reopen a cancelled or moved mention',async()=>{
 const f=fake();let next,finish;
 createFileMentions({input:f.input,list:f.list,search:()=>new Promise(resolve=>{finish=resolve;}),setTimer:fn=>{next=fn;},clearTimer:()=>{}});
 for(const cancel of [()=>f.type('끝'),()=>f.key('Escape'),()=>{f.input.selectionStart=2;}]){
  f.type('@a @b');const pending=next();cancel();
  finish([{fileName:'b',fullPath:'b'}]);await pending;assert.equal(f.list.hidden,true);
 }
});
