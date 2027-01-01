import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFile,writeFile,readdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {assetName,featurePath,digest,verifyFiles,verifyManifest} from './feature-updates.mjs';
import {PRODUCT_VERSION} from './version.mjs';

export function packFeatures({version,host,files,privateKey}){
 const archive=gzipSync(JSON.stringify([...files]));
 const info={type:'dev.maricode.desktop.features.v1',version,host,name:assetName(version,'gz'),size:archive.length,sha256:digest(archive)};
 verifyFiles(archive,info);
 const raw=Buffer.from(JSON.stringify(info));
 const manifest=Buffer.from(JSON.stringify({signed:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')})+'\n');
 return {manifest,archive};
}

// Compute the compatibility boundary from the actual files copied by build.mjs.
// Version changes, release notes and mutable web sources do not change the host.
export async function featureInputs(source){
 const fixed=[['node',digest(await readFile(join(source,'..','node')))]],files=new Map();
 async function visit(root,prefix='',native=false){
  for(const name of (await readdir(join(root,prefix))).sort()){
   const rel=prefix+name,path=join(root,rel);
   const st=await lstat(path);
   if(st.isDirectory()){await visit(root,rel+'/',native);continue;}
   if(!st.isFile()||name.startsWith('.'))throw Error('Unexpected feature input');
   if(native&&(rel==='version.mjs'||(!/\.(swift|mjs)$/.test(rel)&&rel!=='release-public.pem.txt')))continue;
   const bytes=await readFile(path);
   if(!native&&featurePath(rel))files.set(rel,new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
   else fixed.push([(native?'host/':'client/')+rel,digest(bytes)]);
  }
 }
 await visit(join(source,'apps/mac-launcher'),'',true);
 await visit(join(source,'pilots/hapi/client-probe'));
 return {host:digest(JSON.stringify(fixed)),files};
}
export async function packageFeatures(resources,output,keyPath){
 const source=join(resources,'source'),native=join(source,'apps/mac-launcher');
 const {host,files}=await featureInputs(source);
 const publicKey=createPublicKey(await readFile(new URL('./release-public.pem.txt',import.meta.url)));
 if(host!==(await readFile(join(resources,'feature-host.txt'),'utf8')).trim()||
   !publicKey.equals(createPublicKey(await readFile(join(native,'release-public.pem.txt'))))||
   (await readFile(join(native,'version.mjs'),'utf8')).trim()!=="export const PRODUCT_VERSION='"+PRODUCT_VERSION+"';")throw Error('Feature host or release mismatch');
 const stat=await lstat(keyPath);
 if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('Private key must be an owner-only regular file');
 const privateKey=createPrivateKey(await readFile(keyPath));
 if(!createPublicKey(privateKey).equals(publicKey))throw Error('Release signing key mismatch');
 const {manifest,archive}=packFeatures({version:PRODUCT_VERSION,host,files,privateKey});
 verifyManifest(manifest,PRODUCT_VERSION,{host,publicKey,base:'0.0.0'});
 await writeFile(join(output,assetName(PRODUCT_VERSION,'gz')),archive,{flag:'wx'});
 await writeFile(join(output,assetName(PRODUCT_VERSION,'json')),manifest,{flag:'wx'});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==4||!process.env.MARICODE_FEATURE_KEY)throw Error('Usage: set MARICODE_FEATURE_KEY and run package-features.mjs <release-app> <new-release-output>');
 await packageFeatures(join(process.argv[2],'Contents/Resources'),process.argv[3],process.env.MARICODE_FEATURE_KEY);
}
