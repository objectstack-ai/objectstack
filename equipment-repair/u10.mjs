import {start,done,call,msg} from './ui.mjs';import {Q} from './h.mjs';const S='/apps/com.default.sheji-qi-ceshi';
const u=await start('09-全部字段类型');const{p,step}=u;const L=await Q('sheji_qi_ceshi_alltypes');console.log('已有记录',L.length);await u.go(S+'/sheji_qi_ceshi_alltypes');await step('列表',async()=>{await u.shot('字段-全类型列表');return u.tx('main',900)});
const m=await call('admin','GET','/api/v1/meta/object/sheji_qi_ceshi_alltypes');const f=(m.b.item||m.b.data?.item||m.b.data||m.b).fields;const FF=Array.isArray(f)?f:Object.entries(f).map(([name,x])=>({name,...x}));console.log(FF.length,FF.map(x=>x.name+':'+x.type+':'+x.label).join(' '));
if(L[0]){await u.go(S+'/sheji_qi_ceshi_alltypes/record/'+L[0].id);await step('详情',async()=>{await u.shot('字段-全类型详情',{fullPage:true});return u.tx('main',2500)})}
await step('新建',async()=>{await u.go(S+'/sheji_qi_ceshi_alltypes?form=new',1800);await u.shot('字段-全类型新建');const D=p.locator('[role=dialog]:visible,main').last();const r=await D.innerText();return r.replace(/\s*\n+\s*/g,' | ').slice(0,2500)});
console.log('ERR',[...new Set(u.errs)].join(' ;; ').slice(0,500));await u.end();await done();
