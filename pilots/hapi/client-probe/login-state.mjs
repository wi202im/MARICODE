import {readFile,lstat} from 'node:fs/promises';
import {join} from 'node:path';
// Phase of an official CLI login window (<agent>.login). A window closed hard leaves 'running' behind,
// so its process decides; without this every later login, project change and app reset stays blocked.
const processAlive=pid=>{try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}};
const stat=async path=>{try{return await lstat(path);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
export const loginPending=phase=>phase!==null&&!['finished','failed'].includes(phase);
export async function loginPhase(directory,{alive=processAlive,now=Date.now}={}){
 const lock=await stat(directory);if(!lock)return null;
 const path=join(directory,'state.json'),file=await stat(path);
 if(!lock.isDirectory()||file&&!file.isFile())return 'unknown';
 let state;try{state=JSON.parse(await readFile(path,'utf8'));}catch{}
 const phase=['opening','running','finished','failed'].includes(state?.phase)?state.phase:'opening';
 if(!loginPending(phase))return phase;
 if(phase==='running'&&Number.isInteger(state.pid)&&state.pid>0&&!alive(state.pid))return 'finished';
 if(state?.phase==='opening'&&Number.isFinite(state.at))return now()-state.at>60000?'failed':phase;
 // Older versions recorded neither the process nor the time, and a process number can be reused by another program.
 return now()-(file??lock).mtimeMs>24*3600*1000?'failed':phase;
}
