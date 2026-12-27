// overlay used only for the mock-ups
export const LINES=['王敏  wang.min@example.com','2026-12-27 09:41'];
export function inject(p,v){return p.evaluate(({v,L})=>{
 document.getElementById('wm')?.remove(); if(!v) return;
 const d=document.createElement('div');d.id='wm';d.setAttribute('aria-hidden','true');
 let s='position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
 if(v==='C'){d.style.cssText=s;const e=document.createElement('div');e.textContent=L.join('  ');
  e.style.cssText='position:absolute;right:12px;bottom:8px;font:12px Inter,"Noto Sans CJK SC",sans-serif;color:#475569;background:rgba(255,255,255,.75);padding:2px 8px;border-radius:4px;white-space:pre';d.append(e);}
 else{const phone=innerWidth<768;const c={A:{o:0.26,w:phone?240:310,h:phone?150:180,f:phone?14:17},B:{o:.34,w:phone?210:270,h:phone?130:150,f:phone?14:17}}[v];
  const t=(x,y)=>`<g transform="translate(${x} ${y}) rotate(-20)" text-anchor="middle"><text y="0">${L[0]}</text><text y="${c.f*1.4}">${L[1]}</text></g>`;
  // two staggered marks per 2-row cell, wrapped at the edges
  const W=c.w,H=c.h*2;let g='';for(const [x,y] of [[W/2,c.h/2],[0,c.h*1.5],[W,c.h*1.5]])for(const dy of [-H,0,H])g+=t(x,y+dy);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><g fill="rgb(115,115,125)" fill-opacity="${c.o}" font-size="${c.f}" font-family="Inter,Noto Sans CJK SC,PingFang SC,sans-serif" xml:space="preserve">${g}</g></svg>`;
  d.style.cssText=s+`background-image:url("data:image/svg+xml,${encodeURIComponent(svg)}")`;}
 document.documentElement.append(d);
},{v,L:LINES});}
