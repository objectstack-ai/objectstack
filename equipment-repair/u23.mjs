import {start,done,call,B} from './ui.mjs';import {admin} from './lib.mjs';import fs from 'node:fs';await admin();const f=(await import('./app2.mjs')).forms[0];const P='com.default.baoxiu';
const G=await call('admin','GET','/api/v1/meta/form/'+encodeURIComponent(f.name));console.log('get',G.s,JSON.stringify(G.b.item?.sharing||G.b.sharing||G.b.data?.item?.sharing));
const put=async s=>{const r=await call('admin','PUT','/api/v1/meta/form/'+encodeURIComponent(f.name)+'?package='+P,{...f,sharing:{...f.sharing,...s}});return r.s+' '+JSON.stringify(r.b).slice(0,120)};
const u=await start('36-表单停用',{anon:true,video:false});const see=async n=>{await u.go(B+'/_console/forms/baoxiu',1500);await u.shot(n);return u.tx('body',160)};
console.log('停用',await put({enabled:false}));console.log('  访客',await see('对外表单-停用后'));
const r=await fetch(B+'/api/v1/forms/baoxiu');console.log('  接口',r.status);
console.log('恢复',await put({enabled:true}));console.log('  访客',await see('_try'));await u.end();await done();
