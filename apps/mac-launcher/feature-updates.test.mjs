import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm,symlink,readdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';
import {packFeatures} from './package-features.mjs';
import {openFeatures,verifyManifest,verifyFiles,downloadAsset} from './feature-updates.mjs';
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const host='a'.repeat(64);
const base='1.4.10',version='1.4.11';
const files=new Map([['server.mjs','export const marker=11;'],['workspace/index.html','hello'],['app.mjs','void 0;'],['setup/index.html','setup']]);
const pack=(v=version)=>packFeatures({files,host,version:v,privateKey});
const trust={publicKey,host,base};
const fixture=async t=>{
 const root=await mkdtemp(join(tmpdir(),'maricode-features-'));t.after(()=>rm(root,{recursive:true,force:true}));
 return root;
};
const source=({manifest,archive})=>async name=>name.endsWith('.json')?manifest:archive;
test('signed metadata binds release, host, archive length and content before loading',()=>{
 const {manifest,archive}=pack();
 const info=verifyManifest(manifest,version,trust);
 assert.deepEqual(verifyFiles(archive,info),files);
 for(const opts of [{host:'b'.repeat(64)},{publicKey:generateKeyPairSync('ed25519').publicKey},{base:version}])
  assert.throws(()=>verifyManifest(manifest,version,{...trust,...opts}));
 assert.throws(()=>verifyManifest(manifest,'1.4.12',trust));
 const bad=Buffer.from(archive);bad[2]^=1;
 assert.throws(()=>verifyFiles(bad,info));
 const envelope=JSON.parse(manifest);envelope.signature=envelope.signature.slice(1);
 assert.throws(()=>verifyManifest(Buffer.from(JSON.stringify(envelope)),version,trust));
});
test('even signed feature archives cannot supply traversal, binary, host or duplicate files',()=>{
 for(const name of ['../server.mjs','setup/../../x','/x','foo.node','voice-updates.mjs','voice-preferences.mjs','settings/other.mjs','a\\b.js','apps/mac-launcher/runtime.mjs','vendor/test.js','accounts.mjs','%2e.mjs','Server.mjs','a:b.mjs']){
  assert.throws(()=>packFeatures({files:new Map([...files,[name,'bad']]),host,version,privateKey}),name);
 }
 for(const rows of [[...files,...files],[...files,['../server.mjs','bad']],[],[...files,['more.mjs',1]]]){
  const archive=gzipSync(JSON.stringify(rows));
  assert.throws(()=>verifyFiles(archive,{size:archive.length,sha256:createHash('sha256').update(archive).digest('hex')}));
 }
});
test('feature checks are serialized and only activate after clean shutdown; failed trial never loops',async t=>{
 const directory=await fixture(t),opts={directory,...trust};
 let current=await openFeatures(opts),n=0;
 const get=async name=>{n++;return source(pack())(name)};
 await Promise.all([current.prepare(version,get),current.prepare(version,get)]);
 assert.equal(n,2);
 assert.equal(current.version,base);
 assert.equal((await openFeatures({...opts,auto:true})).version,base,'unclean stop');
 current=await openFeatures(opts);
 await current.shutdown();
 current=await openFeatures(opts);
 assert.equal(current.version,base,'not opted in');
 await current.shutdown();
 current=await openFeatures({...opts,auto:true});
 assert.equal(current.version,version);assert(current.trial);
 await current.confirm();
 await current.prepare('1.4.12',source(pack('1.4.12')));
 await current.shutdown();
 current=await openFeatures({...opts,apply:'1.4.12'});
 assert.equal(current.version,'1.4.12');
 current=await openFeatures({...opts,auto:true});
 assert.equal(current.version,version,'interrupted startup falls back once');
 assert.equal(current.blocked,'1.4.12');
 await assert.rejects(current.prepare('1.4.12',get));
 await assert.rejects(current.prepare(version,get));
 await current.shutdown();
 assert.equal((await openFeatures({...opts,auto:true})).version,version);
});
test('cached downloads are rechecked and symlinks are refused',async t=>{
 const directory=await fixture(t),opts={directory,...trust};
 const s=await openFeatures(opts);await s.prepare(version,source(pack()));await s.shutdown();
 const dir=join(directory,'feature-updates');
 const file=join(dir,(await readdir(dir)).find(f=>f.endsWith('.gz')));
 await writeFile(file,'tamper');
 const revoked=await openFeatures({...opts,auto:true});
 assert.equal(revoked.version,base);assert.equal(revoked.pending,null);
 await assert.rejects(revoked.prepare(version,source(pack())));
 const newer='1.4.12';
 await revoked.prepare(newer,source(pack(newer)));
 revoked.shutdown();
 const next=join(dir,'MARICODE-'+newer+'-arm64.features.gz');
 // A symlink to perfectly valid signed bytes still must not be followed.
 await rename(next,next+'.other');
 await symlink(next+'.other',next);
 const ignored=await openFeatures({...opts,auto:true});
 assert.equal(ignored.version,base);assert.equal(ignored.blocked,newer);
});
test('host mismatch and invalid signatures stop before the payload; a late response cannot commit after shutdown',async t=>{
 const directory=await fixture(t),opts={directory,...trust};
 const current=await openFeatures(opts);
 for(const change of [{host:'b'.repeat(64)},{privateKey:generateKeyPairSync('ed25519').privateKey}]){
  const update=packFeatures({files,host,version,privateKey,...change});
  let calls=0;
  await assert.rejects(current.prepare(version,async name=>{calls++;return source(update)(name);}),
   change.host?{code:'HOST_UPDATE'}:/Invalid feature update/);
  assert.equal(calls,1);
 }
 const late=current.prepare(version,source(pack()));
 current.shutdown();
 await assert.rejects(late);
 const restarted=await openFeatures({...opts,auto:true});
 assert.equal(restarted.version,base);assert.equal(restarted.pending,null);
});
test('network guard rejects off-site redirects and limits streams without content length',async()=>{
 const name='MARICODE-1.4.11-arm64.features.json';
 let calls=0;
 await assert.rejects(downloadAsset(name,20,async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://other.invalid/'}})}));
 assert.equal(calls,1);
 await assert.rejects(downloadAsset(name,20,async()=>new Response('x'.repeat(21))));
});
