import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';

export function agyVersion(text){
 const match=/\b(\d+)\.(\d+)\.(\d+)(?![\w.-])/.exec(text??'');
 return !!match&&(Number(match[1])>1||Number(match[1])===1&&Number(match[2])>=5);
}

// Use the CLI's own account store. Allow only the ACP server and catalog probes
// so upstream cannot run a turn through its unattended fallback transport.
export function agyLaunchScript(binary){
 const quote=path=>"'"+path.replaceAll("'","'\\''")+"'";
 const command=quote(binary),node=quote(process.execPath),bridge=quote(fileURLToPath(new URL("agy-acp.mjs",import.meta.url)));
 return `#!/bin/sh
unset GEMINI_FORCE_FILE_STORAGE GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_APPLICATION_CREDENTIALS GOOGLE_CLOUD_PROJECT GOOGLE_CLOUD_LOCATION GOOGLE_GEMINI_BASE_URL
case "$#:$*" in
 '1:acp') exec ${node} ${bridge} ${command} ;;
 '1:--version'|'1:models'|'2:--output-format=json models') exec ${command} "$@" ;;
esac
echo "Maricode requires Antigravity ACP" >&2
exit 126
`;
}

export function agyEnvironment(source){
 const env={...source};
 for(const key of ['GEMINI_FORCE_FILE_STORAGE','GEMINI_API_KEY','GOOGLE_API_KEY','GOOGLE_APPLICATION_CREDENTIALS','GOOGLE_CLOUD_PROJECT','GOOGLE_CLOUD_LOCATION','GOOGLE_GEMINI_BASE_URL'])delete env[key];
 return env;
}

export async function agyAccountSettings(env){
 if(!isAbsolute(env.HOME??''))return false;
 try{
  const data=JSON.parse(await readFile(join(env.HOME,'.gemini','antigravity-cli','settings.json'),'utf8'));
  return !data.modelProvider&&[undefined,'request-review','strict'].includes(data.toolPermission);
 }catch(error){return error.code==='ENOENT';}
}
