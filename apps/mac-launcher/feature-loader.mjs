import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
import {featurePath,validVersion} from './feature-updates.mjs';
import {PRODUCT_VERSION} from './version.mjs';

const root=new URL('../../pilots/hapi/client-probe/',import.meta.url).href;
export let runningVersion=PRODUCT_VERSION;
let snapshot;
function key(url){
 if(!url.startsWith(root))return null;
 const name=url.slice(root.length);
 return featurePath(name)?name:null;
}
function required(name){
 if(!snapshot.has(name))throw Error('Incomplete feature package');
 return snapshot.get(name);
}
export async function featureAsset(url){
 const name=key(url.href);
 return snapshot&&name?Buffer.from(required(name)):readFile(url);
}

// The same immutable bytes back ESM imports and HTTP assets. No cache path
// becomes a module search path. Host tools keep their original bundle URLs.
export function registerFeatures(files,version){
 if(snapshot||!validVersion(version))throw Error('Invalid feature activation');
 snapshot=new Map(files);runningVersion=version;
 registerHooks({
  resolve(specifier,context,next){
   if(context.parentURL&&/^(?:\.{1,2}\/|file:)/.test(specifier)){
    const url=new URL(specifier,context.parentURL).href;
    if(key(url)&&url.endsWith('.mjs'))return {url,shortCircuit:true};
   }
   return next(specifier,context);
  },
  load(url,context,next){
   const name=key(url);
   if(name&&name.endsWith('.mjs'))return {format:'module',source:required(name),shortCircuit:true};
   return next(url,context);
  }
 });
}
