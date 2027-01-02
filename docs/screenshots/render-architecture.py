"""Draws the architecture picture in the root README: four SVGs, one drawing per
screen width (computer, phone) in two colour themes (light, dark).

Change a label here, never in an SVG, then run from the repository root:

    python3 docs/screenshots/render-architecture.py

The README shows the phone drawing up to 600 px of screen width. It repeats the
picture in its alt text, so a changed label usually changes that text too.
"""
import html
from pathlib import Path

out = Path(__file__).parent
THEMES = {
 'light': dict(bg='#ffffff', ink='#14161c', mut='#57606a', line='#d5dae1', card='#ffffff', frame='#f6f7f9', acc='#e5532f',
               accbg='#fff4f0', accline='#ffb9a6', gate='#14161c', gateink='#ffffff', gatemut='#c9ced6', gateacc='#ff8a6e', arrow='#8b949e'),
 'dark': dict(bg='#0d1117', ink='#f0f3f6', mut='#9ba5b0', line='#323a45', card='#1a2029', frame='#12171f', acc='#ff8a6e',
               accbg='#241815', accline='#7a3b2b', gate='#f0f3f6', gateink='#14161c', gatemut='#454d57', gateacc='#c8411f', arrow='#7d8590'),
}
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif"
I = {
 'code': 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16',
 'user': 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
 'bot': 'M5 9h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM12 9V4M9.5 4h5M9 13.5v2M15 13.5v2',
 'plug': 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4',
 'lock': 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM8 11V8a4 4 0 0 1 8 0v3',
 'table': 'M4 4h16v16H4ZM4 9.5h16M4 15h16M10 4v16',
 'board': 'M4 4h4v16H4ZM10 4h4v11h-4ZM16 4h4v7h-4Z',
 'chart': 'M4 4v16h16M8.5 16v-4M13 16V8M17.5 16v-6',
 'stamp': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 12.2l2.8 2.8L16 9.5',
 'flow': 'M4 4h6v6H4ZM14 14h6v6h-6ZM7 10v4a3 3 0 0 0 3 3h4',
 'link': 'M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L12 6.300M14 10a4 4 0 0 0-5.700 0l-3.100 3.100a4 4 0 0 0 5.700 5.700L12 17.700',
 'db': 'M12 9c4.400 0 8-1.300 8-3s-3.600-3-8-3-8 1.300-8 3 3.600 3 8 3ZM4 6v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3',
 'check': 'M4.500 12.500l5 5L20 7',
}
def draw(t):
    c = THEMES[t]; o = []
    def rect(x,y,w,h,f,s=None,r=12,extra=''):
        o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}"' + (f' stroke="{s}" stroke-width="1.5"' if s else '') + f' {extra}/>')
    def text(x,y,s,size=18,w=400,f=None,a='start'):
        o.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{f or c["ink"]}" text-anchor="{a}">{html.escape(s)}</text>')
    def icon(n,x,y,f,s=24):
        o.append(f'<path transform="translate({x} {y}) scale({s/24})" d="{I[n]}" fill="none" stroke="{f}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>')
    def arrow(d,f=None):
        o.append(f'<path d="{d}" fill="none" stroke="{f or c["arrow"]}" stroke-width="2.25" marker-end="url(#{"b" if f else "a"})"/>')
    W,H = 1200,774
    o.append(f'<rect width="{W}" height="{H}" fill="{c["bg"]}"/>')
    # left: written once
    LX,LW = 16,330
    rect(LX,16,LW,88,c['card'],c['line']); icon('code',LX+20,46,c['acc'],28)
    text(LX+64,54,'Your coding agent',21,600); text(LX+64,81,'Claude Code, Cursor, others',18,400,c['mut'])
    arrow(f'M{LX+LW/2} 106V146'); text(LX+LW/2+14,132,'writes',17,400,c['mut'])
    dy,dh=156,518
    rect(LX,dy,LW,dh,c['accbg'],c['accline'])
    text(LX+24,dy+40,'One definition',23,700,c['acc'])
    text(LX+24,dy+68,'TypeScript in your repository',18,400,c['mut'])
    for i,s in enumerate(['Objects and relations','Permissions','Flows and approvals','Actions','Screens and dashboards','Translations']):
        y=dy+92+i*55
        rect(LX+20,y,LW-40,45,c['card'],c['accline'],8); text(LX+38,y+29,s,19,500)
    icon('check',LX+22,dy+dh-85,c['acc'],24)
    text(LX+56,dy+dh-67,'Validated before it runs:',18,600); text(LX+56,dy+dh-41,'mistakes named, fix given',18,400,c['mut'])
    # right
    RX,RW = 424,760
    gap=20; dw=(RW-2*gap)/3
    for i,(ic,a,b) in enumerate([('user','People','in the Console'),('bot','AI agents','over MCP'),('plug','Other systems','over the REST API')]):
        x=RX+i*(dw+gap); rect(x,16,dw,88,c['card'],c['line']); icon(ic,x+18,46,c['ink'],28)
        text(x+60,54,a,21,600); text(x+60,81,b,18,400,c['mut'])
        arrow(f'M{x+dw/2} 106V204')
    # frame (drawn under the arrows' ends)
    fy,fh=156,408
    o.insert(1,f'<rect x="{RX}" y="{fy}" width="{RW}" height="{fh}" rx="16" fill="{c["frame"]}" stroke="{c["line"]}" stroke-width="1.5"/>')
    gy=214
    rect(RX+20,gy,RW-40,84,c['gate'],None,10); icon('lock',RX+42,gy+28,c['gateacc'],28)
    text(RX+88,gy+36,'Every request passes the same checks',20,600,c['gateink'])
    text(RX+88,gy+64,'Sign-in and SSO  ·  permissions by role, row and field  ·  changes audited',18,400,c['gatemut'])
    tiles=[('table','Records',('Validation, formulas,','search, files, history')),('board','Screens',('Lists, boards, forms,','calendars, Gantt charts')),('chart','Analytics',('Dashboards, reports,','shared metrics')),
           ('stamp','Approvals',('Multi-step, sign-off by','group, escalation')),('flow','Automation',('Record triggers, flows,','schedules, notifications')),('link','Integrations',('Webhooks, connectors,','data import, export'))]
    tw=(RW-40-2*14)/3
    for i,(ic,a,b) in enumerate(tiles):
        x=RX+20+(i%3)*(tw+14); y=312+(i//3)*122
        rect(x,y,tw,108,c['card'],c['line'],10); icon(ic,x+16,y+15,c['acc'],24)
        text(x+50,y+34,a,20,600); text(x+16,y+64,b[0],17.500,400,c['mut']); text(x+16,y+88,b[1],17.500,400,c['mut'])
    # names of the frame, between the arrows
    arrow(f'M{LX+LW+2} 360H{RX-10}',c['acc']); text((LX+LW+RX)/2-2,346,'runs in',18,600,c['acc'],'middle')
    # database
    arrow(f'M{RX+RW/2} 566V594')
    rect(RX,604,RW,70,c['card'],c['line']); icon('db',RX+22,625,c['ink'],28)
    text(RX+66,646,'Your own database',21,600); text(RX+RW-24,646,'PostgreSQL  ·  MySQL  ·  SQLite',19,400,c['mut'],'end')
    # editions
    rect(LX,698,W-32,60,'none',c['arrow'],12,'stroke-dasharray="6 6"')
    text(LX+24,735,'Commercial, not in this repository: ObjectOS Cloud and Enterprise',19,600); text(W-16-24,735,'hosting  ·  built-in AI assistant  ·  support',19,400,c['mut'],'end')
    # runtime label sits on the frame between first and second arrow
    text(RX+dw+gap/2,fy+37,'ObjectStack runtime',20,700,None,'middle'); text(RX+2*dw+1.5*gap,fy+37,'Open source, Apache-2.0',18,400,c['mut'],'middle')
    mk=lambda i,f:f'<marker id="{i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.500" markerHeight="5.500" orient="auto"><path d="M0 0L10 5L0 10z" fill="{f}"/></marker>'
    title='ObjectStack architecture'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}" role="img" aria-label="{title}"><defs>{mk("a",c["arrow"])}{mk("b",c["acc"])}</defs>\n'+'\n'.join(o)+'\n</svg>\n'

def phone(t):
    c = THEMES[t]; o = []
    def rect(x,y,w,h,f,s=None,r=10,extra=''):
        o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{f}"' + (f' stroke="{s}" stroke-width="1.25"' if s else '') + f' {extra}/>')
    def text(x,y,s,size=14,w=400,f=None,a='start'):
        o.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{w}" fill="{f or c["ink"]}" text-anchor="{a}">{html.escape(s)}</text>')
    def icon(n,x,y,f,s=20):
        o.append(f'<path transform="translate({x} {y}) scale({s/24})" d="{I[n]}" fill="none" stroke="{f}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>')
    def arrow(d,f=None):
        o.append(f'<path d="{d}" fill="none" stroke="{f or c["arrow"]}" stroke-width="2" stroke-linejoin="round" marker-end="url(#{"b" if f else "a"})"/>')
    W,H = 390,1002
    o.append(f'<rect width="{W}" height="{H}" fill="{c["bg"]}"/>')
    rect(2,2,386,58,c['card'],c['line']); icon('code',16,20,c['acc'],22)
    text(50,27,'Your coding agent',17,600); text(50,48,'Claude Code, Cursor, others',14,400,c['mut'])
    arrow('M195 62V88'); text(207,80,'writes',14,400,c['mut'])
    rect(2,96,386,232,c['accbg'],c['accline'])
    text(16,124,'One definition',19,700,c['acc']); text(16,145,'TypeScript in your repository',14,400,c['mut'])
    for i,s in enumerate(['Objects, relations','Permissions','Flows, approvals','Actions','Screens, dashboards','Translations']):
        x=14+(i%2)*184; y=158+(i//2)*41
        rect(x,y,178,34,c['card'],c['accline'],7); text(x+12,y+22,s,15,500)
    icon('check',14,290,c['acc'],20); text(40,305,'Validated before it runs',14,600)
    # the definition drives the runtime: down the left edge, past the three doors
    X,FW=34,354
    arrow('M14 330V501H26',c['acc']); text(26,352,'runs in',14,600,c['acc'])
    dw=(FW-16)/3
    for i,(ic,a,b) in enumerate([('user','People','Console'),('bot','AI agents','MCP'),('plug','Systems','REST API')]):
        x=X+i*(dw+8); m=x+dw/2
        rect(x,366,dw,82,c['card'],c['line']); icon(ic,m-10,375,c['ink'],20)
        text(m,415,a,15,600,None,'middle'); text(m,435,b,14,400,c['mut'],'middle')
    fy=478
    rect(X,fy,FW,368,c['frame'],c['line'],14)
    text(X+14,fy+28,'ObjectStack runtime',16,700); text(X+FW-14,fy+28,'Open source',14,400,c['mut'],'end')
    for i in range(3): arrow(f'M{X+i*(dw+8)+dw/2} 450V472')
    rect(X+12,518,FW-24,78,c['gate'],None,9); icon('lock',X+24,532,c['gateacc'],20)
    text(X+54,544,'Every request, the same checks',15.500,600,c['gateink'])
    text(X+54,565,'Sign-in and SSO, permissions by',14,400,c['gatemut']); text(X+54,584,'role, row and field, audit',14,400,c['gatemut'])
    tw=(FW-24-8)/2
    for i,(ic,a,b) in enumerate([('table','Records',('Validation, search,','formulas, files')),('board','Screens',('Lists, boards, forms,','calendars, Gantt')),('chart','Analytics',('Dashboards, reports,','shared metrics')),
           ('stamp','Approvals',('Multi-step, group','sign-off, escalation')),('flow','Automation',('Triggers, schedules,','notifications')),('link','Integrations',('Webhooks, import,','export, connectors'))]):
        x=X+12+(i%2)*(tw+8); y=604+(i//2)*79
        rect(x,y,tw,72,c['card'],c['line'],9); icon(ic,x+10,y+8,c['acc'],18)
        text(x+34,y+23,a,15.500,600); text(x+10,y+44,b[0],13.500,400,c['mut']); text(x+10,y+62,b[1],13.500,400,c['mut'])
    arrow(f'M{X+FW/2} 848V868')
    rect(X,876,FW,54,c['card'],c['line']); icon('db',X+14,892,c['ink'],22)
    text(X+46,899,'Your own database',16,600); text(X+46,919,'PostgreSQL, MySQL or SQLite',14,400,c['mut'])
    rect(2,946,386,54,'none',c['arrow'],10,'stroke-dasharray="5 5"')
    text(195,969,'Commercial: ObjectOS Cloud and Enterprise',14,600,None,'middle'); text(195,989,'hosting, built-in AI assistant, support',13.500,400,c['mut'],'middle')
    mk=lambda i,f:f'<marker id="{i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="{f}"/></marker>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{FONT}" role="img" aria-label="ObjectStack architecture"><defs>{mk("a",c["arrow"])}{mk("b",c["acc"])}</defs>\n'+'\n'.join(o)+'\n</svg>\n'
for t in THEMES:
    (out / f'architecture-{t}.svg').write_text(draw(t))
    (out / f'architecture-phone-{t}.svg').write_text(phone(t))
