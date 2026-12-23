import {createRequire} from 'node:module';import fs from 'node:fs';import {admin,login,call,jar,B,msg} from './lib.mjs';
const r=createRequire('REPO_ROOT/node_modules/.pnpm/playwright@1.63.0/node_modules/playwright/package.json');const {chromium}=r('playwright');
export const RP='OUT_DIR/';for(const d of ['截图','录像'])fs.mkdirSync(RP+d,{recursive:true});
export const APP=B+'/_console/apps/bx_app';export {call,B,msg};let br;
export async function start(name,{who='admin',w=1280,h=800,locale='zh-CN',video=true,anon=false,dark=false,mobile=false}={}){
 if(!anon){if(who==='admin')await admin();else{const P=JSON.parse(fs.readFileSync(new URL('data/personas.json',import.meta.url)));await login(who,P[who].email,P[who].pw)}}
 br??=chromium.launch({headless:true,channel:'chrome'});const ctx=await (await br).newContext({viewport:{width:w,height:h},locale,colorScheme:dark?'dark':'light',acceptDownloads:true,serviceWorkers:'block',...(mobile?{isMobile:true,hasTouch:true}:{}),...(video?{recordVideo:{dir:'vid/'+name,size:{width:w,height:h}}}:{})});
 if(!anon)await ctx.addCookies(jar(who).split('; ').filter(Boolean).map(c=>{const i=c.indexOf('=');return{name:c.slice(0,i),value:c.slice(i+1),url:B}}));
 const p=await ctx.newPage();p.setDefaultTimeout(7000);const errs=[];p.on('pageerror',e=>errs.push('PAGEERR '+e.message.slice(0,200)));p.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,220))});p.on('response',x=>{if(x.status()>=400)errs.push(x.status()+' '+x.request().method()+' '+x.url().replace(B,'').slice(0,160))});
 const shot=async(n,o={})=>{await p.waitForTimeout(250);await p.screenshot({path:RP+'截图/'+n+'.png',...o})};
 const go=async(u,wait=1200)=>{await p.goto(u.startsWith('http')?u:B+'/_console'+u,{waitUntil:'domcontentloaded'});await p.waitForLoadState('networkidle',{timeout:8000}).catch(()=>{});await p.waitForTimeout(wait)};
 const tx=async(s='main',n=1200)=>{const l=p.locator(s).first();if(!await l.count())return 'NONE '+s;return (await l.innerText()).replace(/\s*\n+\s*/g,' | ').slice(0,n)};
 const dlg=async(n=1500)=>{const l=p.locator('[role=dialog]:visible,[role=alertdialog]:visible');const c=await l.count();return c?(await l.last().innerText()).replace(/\s*\n+\s*/g,' | ').slice(0,n):'NONE'};
 const toast=async()=>(await p.locator('[data-sonner-toast]').allInnerTexts()).join(' || ').replace(/\n/g,' ');
 const step=async(k,f)=>{try{const x=await f();console.log('•',k,typeof x==='string'?x:JSON.stringify(x)??'')}catch(e){console.log('✗',k,String(e.message).split('\n').slice(0,3).join(' ').slice(0,260));await shot('_err-'+k.replace(/[^\w\u4e00-\u9fa5]/g,'').slice(0,20)).catch(()=>{})}};
 const end=async()=>{const v=p.video();await ctx.close();if(v){const f=await v.path();fs.renameSync(f,RP+'录像/'+name+'.webm')}};
 return{p,ctx,errs,shot,go,tx,dlg,toast,step,end}}
export const done=async()=>{await (await br)?.close()};
