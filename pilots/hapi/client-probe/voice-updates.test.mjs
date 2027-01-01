import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createVoiceUpdates, signedContent, verifyModule} from './voice-updates.mjs';

test('voice update authenticates code, style, prompt, API and version together', () => {
  const {publicKey, privateKey}=generateKeyPairSync('ed25519');
  const pkg={api:3, version:2, js:'export function mount(){}', css:'dialog{}', prompt:'test'};
  pkg.signature=sign(null, signedContent(pkg), privateKey).toString('base64');
  assert.ok(verifyModule(pkg, publicKey));
  for(const field of ['js','css','prompt','version','signature']){
    assert.throws(()=>verifyModule({...pkg,[field]:field==='version'?3:'modified'}, publicKey));
  }
  pkg.api=2;
  pkg.signature=sign(null, signedContent(pkg), privateKey).toString('base64');
  assert.throws(()=>verifyModule(pkg, publicKey));
});

test('one update per check, verified cache survives offline restart, rollback and corruption',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'voice-update-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {publicKey, privateKey}=generateKeyPairSync('ed25519');
  const bundled=(await createVoiceUpdates().current()).version;
  let version=bundled+2, calls=0;
  const load=async()=>{
    calls++;
    const pkg={version,api:3,js:'new',css:'style',prompt:'test'};
    return {...pkg,signature:sign(null,signedContent(pkg),privateKey).toString('base64')};
  };
  const cache=join(dir,'cache.json');
  const updates=createVoiceUpdates({cache,publicKey,load});
  const [a,b]=await Promise.all([updates.check(),updates.check()]);
  assert.equal(a.version,bundled+2);
  assert.equal(b.version,bundled+2);
  assert.equal(calls,1);
  version=bundled+1;
  assert.equal((await createVoiceUpdates({cache,publicKey,load}).check()).version,bundled+2);
  const offline=async()=>{throw Error('offline');};
  assert.equal((await createVoiceUpdates({cache,publicKey,load:offline}).check()).version,bundled+2);
  await writeFile(cache,'{"version":80,"js":"broken"}');
  assert.equal((await createVoiceUpdates({cache,publicKey,load:offline}).check()).version,bundled);
});

test('the delegation panel uses a distinct, signed host protocol and leaves the former channel intact',async()=>{
 const {readModule}=await import('./voice-updates.mjs');
 const pkg=await readModule();
 assert.equal(pkg.api,3);
 assert.ok(verifyModule(pkg));
 for(const action of ['delegate','delegations','compare'])assert.ok(pkg.prompt.includes(action));
 const original=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('voice-channel.txt',import.meta.url)));
 assert.equal(original.api,2);
 assert.throws(()=>verifyModule({...pkg,api:2}));
});
