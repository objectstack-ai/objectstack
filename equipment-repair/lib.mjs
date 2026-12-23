import fs from 'node:fs';import {execSync} from 'node:child_process';
export const B='http://localhost:3791';const W='REPO_ROOT';
const jars={};
export async function call(who,m,p,b,h={}){const r=await fetch(B+p,{method:m,headers:{'content-type':'application/json',origin:B,cookie:jars[who]||'',...h},body:b===undefined?undefined:JSON.stringify(b),redirect:'manual'});const sc=r.headers.getSetCookie?.()||[];if(sc.length){const c=Object.fromEntries((jars[who]||'').split('; ').filter(Boolean).map(x=>[x.split('=')[0],x]));for(const s of sc){const x=s.split(';')[0];c[x.split('=')[0]]=x}jars[who]=Object.values(c).join('; ')}const t=await r.text();let j;try{j=JSON.parse(t)}catch{j=t}return{s:r.status,b:j}}
export async function login(who,email,pw){const r=await call(who,'POST','/api/v1/auth/sign-in/email',{email,password:pw});if(r.s!==200)throw new Error('login '+who+' '+r.s+' '+JSON.stringify(r.b).slice(0,200));return r.b.user}
export async function admin(){// default dev admin, from the CLI's own dev seed
 const src=execSync(`grep -rhoE "(DEV_ADMIN_PASSWORD|DEFAULT_ADMIN_PASSWORD|password)[^\\n]{0,40}'[a-z]+[0-9]+'" ${W}/packages/cli/src ${W}/packages/plugins/plugin-auth/src --include='*.ts' | grep -oE "'[a-z]+[0-9]+'" | sort | uniq -c | sort -rn | awk '{print $2}'`,{shell:'/bin/bash'}).toString().replace(/'/g,'').trim().split('\n').slice(0,12);
 for(const p of src){try{return await login('admin','admin@objectos.ai',p)}catch{}}throw new Error('no dev admin login; tried '+src.length)}
export const msg=r=>{const e=r.b?.error||r.b;return r.s+' '+(typeof e==='string'?e.slice(0,300):JSON.stringify(e).slice(0,500))};
export const jar=w=>jars[w]||'';
