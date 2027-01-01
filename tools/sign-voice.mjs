// Sign only the independently replaceable browser files and interpretation prompt.
import {readFile, writeFile} from 'node:fs/promises';
import {sign} from 'node:crypto';
import {readModule, signedContent, verifyModule} from '../pilots/hapi/client-probe/voice-updates.mjs';

const version=Number(process.argv[2]);
const pkg=await readModule();
if(!Number.isSafeInteger(version)||version<=pkg.version)throw Error('현재보다 큰 음성 모듈 버전 번호가 필요합니다.');
pkg.version=version;
const key=await readFile(process.argv[3]??'.runtime/voice-signing.pem');
pkg.signature=sign(null,signedContent(pkg),key).toString('base64');
const {api,prompt,signature}=verifyModule(pkg);
await writeFile(new URL('../pilots/hapi/client-probe/voice-v3/voice-channel.txt',import.meta.url),
  JSON.stringify({api,version,prompt,signature},null,2)+'\n');
