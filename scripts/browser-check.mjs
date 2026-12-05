import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { styleSettingsHost } from '../tests/style-settings-host.mjs';
import { numeric, colors, prefix, groups } from './style-catalog.mjs';
import { browserExecutable } from './browser-executable.mjs';
await import('./styles.mjs');
await mkdir('.test-build/browser',{recursive:true});
await build({entryPoints:['tests/browser-harness.ts'],outfile:'.test-build/browser/app.js',bundle:true,platform:'browser',format:'iife',alias:{obsidian:'./tests/obsidian-stub.ts'}});
await writeFile('.test-build/browser/index.html',`<!doctype html><html><head><meta charset="UTF-8"><style>
body{margin:12px;font:13px system-ui;--font-interface:system-ui;--font-ui-small:13px;--background-primary:#fff;--background-secondary:#f5f5f5;--text-normal:#222;--text-muted:#666;--text-faint:#999;--interactive-accent:#6750a4;--text-on-accent:#fff;--background-modifier-border:#ddd;--interactive-normal:#eee;--interactive-hover:#ddd;--background-modifier-hover:#eee;--background-modifier-border-hover:#aaa}
body.theme-dark{--background-primary:#202020;--background-secondary:#262626;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#666;--background-modifier-border:#444;--interactive-normal:#303030;--interactive-hover:#444;background:#202020;color:#ddd}
</style><style>${await readFile('styles.css','utf8')}</style></head><body class="theme-light"><div id="unrelated" class="fc"><span class="fc-event fc-h-event">Other calendar</span></div><script src="app.js"></script></body></html>`);
const profile=path.resolve('.test-build/browser/profile-'+Date.now());
const executable = browserExecutable();
const browser=spawn(executable,[
  '--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--disable-component-update','--disable-sync',
  '--remote-debugging-port=0','--user-data-dir='+profile, 'about:blank'
],{windowsHide:true,stdio:['ignore','ignore','pipe']});
let socket,nextId=0,session,stderr='';const pending=new Map(), pageErrors=[];
browser.on('error', error => { stderr += error.message; });
browser.stderr.on('data',data=>{stderr=(stderr+data).slice(-2000)});
const cdp=(method,params={},targetSession=session)=>new Promise((resolve,reject)=>{const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout: ${method}. ${stderr}`))},20000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...(targetSession?{sessionId:targetSession}:{})}));});
const evaluate=async expression=>{const result=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);return result.result.value;};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const palette=styleSettingsHost();let checks=0;
const check=(condition,message)=>{assert.ok(condition,message);checks++;};
const command=async expression=>evaluate(`(async()=>{${expression}})()`);
const apply=async settings=>{const output=palette.apply(settings);await evaluate(`nosyHarness.style(${JSON.stringify(output.css)},${JSON.stringify(output.classes)})`);};
const cssValue=(selector,property)=>evaluate(`(()=>{const [base,pseudo]=${JSON.stringify(selector)}.split('::');const el=document.querySelector(base);return el?getComputedStyle(el,pseudo?'::'+pseudo:null).getPropertyValue(${JSON.stringify(property)}):null})()`);
const rect=selector=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('Missing '+${JSON.stringify(selector)});const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
const mouse=async(type,x,y)=>cdp('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons:type==='mouseReleased'?0:1,clickCount:type==='mouseMoved'?0:1});
const rgb=hex=>`rgb(${[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(', ')})`;
try{
  let endpoint;
  for(let i=0;i<150;i++){try{const [port,resource]=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n');endpoint=`ws://127.0.0.1:${port.trim()}${resource.trim()}`;break;}catch{await wait(100);}}
  if(!endpoint)throw new Error('Headless browser did not expose its isolated debugging endpoint. '+stderr);
  socket=new WebSocket(endpoint);await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{const msg=JSON.parse(event.data),p=pending.get(msg.id);if(msg.method==='Runtime.exceptionThrown')pageErrors.push(msg.params.exceptionDetails.exception?.description??msg.params.exceptionDetails.text);if(p){pending.delete(msg.id);clearTimeout(p.timer);msg.error?p.reject(new Error(msg.error.message)):p.resolve(msg.result);}});
  const target=await cdp('Target.createTarget',{url:'about:blank'},null);
  session=(await cdp('Target.attachToTarget',{targetId:target.targetId,flatten:true},null)).sessionId;
  await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:1050,deviceScaleFactor:1,mobile:false});
  await cdp('Page.navigate',{url:pathToFileURL(path.resolve('.test-build/browser/index.html')).href});
  for(let i=0;i<80;i++){if(await evaluate('Boolean(window.nosyHarness)'))break;await wait(100);}
  check(await evaluate('Boolean(window.nosyHarness)'),'real browser harness loaded: '+pageErrors.join('; '));
  console.log(`Isolated headless browser (${path.basename(executable)}) loaded real calendar.`);
  await command(`nosyHarness.calendar.setOption('now','2026-11-23T09:30:00');await nosyHarness.mode('timeGridWeek');await nosyHarness.frame();`);
  const baseline=await evaluate('nosyHarness.snapshot()');const unrelated=await cssValue('#unrelated .fc-event','border-radius');
  const changed=Object.fromEntries(numeric.map(c=>['nosy-calendar@@'+c.id,Math.min(c.max,c.default+c.step*2)]));
  const seen=new Set();
  for(const mode of ['timeGridWeek','timeGridDay','dayGridMonth','multiMonthYear']){
    await apply({});await evaluate(`nosyHarness.mode('${mode}')`);
    if(mode==='dayGridMonth'||mode==='multiMonthYear')await command(`nosyHarness.calendar.setOption('dayMaxEvents',1);await nosyHarness.frame();document.querySelector('.fc-daygrid-more-link')?.click();await nosyHarness.frame();`);
    await evaluate(`nosyHarness.focusNote('Meeting.md')`);
    const before={};
    for(const c of numeric)if(!c.selector.includes(':hover')&&!c.selector.includes(':focus'))before[c.id]=await cssValue(c.selector,c.property.split(',')[0].trim());
    await apply(changed);
    if(mode==='dayGridMonth'||mode==='multiMonthYear')await command(`if(!document.querySelector('.fc-popover'))document.querySelector('.fc-daygrid-more-link')?.click();await nosyHarness.frame();`);
    for(const c of numeric){
      if(c.selector.includes(':hover')||c.selector.includes(':focus'))continue;
      const after=await cssValue(c.selector,c.property.split(',')[0].trim());
      if(before[c.id]===null||after===null)continue;
      check(after!==before[c.id],`${c.id} must change its actual target (${mode}): ${after}`);seen.add(c.id);
    }
    const expected=mode==='dayGridMonth'?'2026-W44–W49':mode==='multiMonthYear'?'2026-W01–W53':'2026-W48';
    check(await evaluate(`document.querySelector('.nosy-iso-indicator').textContent`)===expected,mode+' ISO heading');
    if(mode==='dayGridMonth'||mode==='multiMonthYear')check(await evaluate(`document.querySelectorAll('.fc-daygrid-week-number').length>0`),mode+' native row numbers');
    console.log('Checked live controls and ISO heading:',mode);
  }
  // Theme/custom checks are generated by the installed 1.0.9 settings engine, not a replacement system.
  const custom={};for(const [group]of groups)custom['nosy-calendar@@'+prefix+group+'-colors']=prefix+group+'-custom';
  colors.forEach((c,i)=>{custom['nosy-calendar@@'+c.id+'@@light']='#'+(0x244466+i*0x020301).toString(16).padStart(6,'0');custom['nosy-calendar@@'+c.id+'@@dark']='#'+(0x875533+i*0x010203).toString(16).padStart(6,'0');});
  const targets={
    'focused-note':['.nosy-event.nosy-focused-note::after','outline-color'],
    'toolbar-fg':['.fc-toolbar-title','color'],'toolbar-bg':['.fc-prev-button','background-color'],'toolbar-border':['.fc-prev-button','border-top-color'],
    'header-bg':['.fc-col-header-cell','background-color'],'weekday-fg':['.nosy-weekday','color'],'header-date-fg':['.nosy-header-date','color'],'header-separator':['.fc-col-header-cell','border-bottom-color'],
    'day-fg':['.fc-daygrid-day:not(.fc-day-other):not(.fc-day-today) .fc-daygrid-day-number','color'],'today-fg':['.fc-day-today .fc-daygrid-day-number','color'],'outside-fg':['.fc-day-other .fc-daygrid-day-number','color'],'month-title-fg':['.fc-multimonth-title','color'],
    'grid-horizontal':['.fc-daygrid-day','border-bottom-color'],'grid-vertical':['.fc-daygrid-day','border-left-color'],'minor-line':['.fc-timegrid-slot-minor','border-top-color'],'major-line':['.fc-timegrid-slot-lane:not(.fc-timegrid-slot-minor)','border-top-color'],'day-separator':['.fc-timegrid-col','border-left-color'],'frame':['.fc-scrollgrid','border-top-color'],
    'event-fill':['.nosy-event[aria-label*="Short · Fallback"]','background-color'],'event-edge':['.nosy-event[aria-label*="Short · Fallback"]','border-top-color'],'event-text':['.nosy-event[aria-label*="Short · Fallback"] .fc-event-main','color'],
    'badge-fg':['.nosy-role-label','color'],'badge-bg':['.nosy-role-label','background-color'],'axis-fg':['.fc-timegrid-slot-label','color'],'axis-bg':['.fc-timegrid-slot-label','background-color'],'all-day-fg':['.fc-timegrid-axis','color'],'all-day-bg':['.fc-timegrid-axis','background-color'],
    'today-bg':['.fc-daygrid-day.fc-day-today','background-color'],'weekend-bg':['.fc-daygrid-day.fc-day-sat:not(.fc-day-today):not(.fc-day-other)','background-color'],'outside-bg':['.fc-daygrid-day.fc-day-other','background-color'],'now':['.fc-timegrid-now-indicator-line','border-top-color'],
    'week-fg':['.nosy-iso-indicator','color'],'week-bg':['.nosy-iso-indicator','background-color'],'week-border':['.nosy-iso-indicator','border-top-color'],'week-row-fg':['.fc-daygrid-week-number','color'],'week-row-bg':['.fc-daygrid-week-number','background-color'],
    'overflow-fg':['.fc-more-link','color'],'popover-bg':['.fc-popover','background-color'],'popover-border':['.fc-popover','border-top-color']
  };
  const colorSeen=new Set();
  await evaluate(`document.body.classList.replace('theme-dark','theme-light')`);await apply(custom);
  for(const mode of ['timeGridWeek','dayGridMonth','multiMonthYear']){
    await evaluate(`nosyHarness.mode('${mode}')`);
    await evaluate(`nosyHarness.focusNote('Meeting.md')`);
    if(mode!=='timeGridWeek')await command(`nosyHarness.calendar.setOption('dayMaxEvents',1);await nosyHarness.frame();document.querySelector('.fc-daygrid-more-link')?.click();await nosyHarness.frame();`);
    for(const [key,[selector,property]]of Object.entries(targets)){
      const actual=await cssValue(selector,property);if(actual===null)continue;
      const expected=rgb(custom['nosy-calendar@@'+prefix+key+'@@light']);
      check(actual===expected,`${key} actual color binding: ${actual} versus ${expected}`);colorSeen.add(prefix+key);
    }
  }
  await apply(custom);await evaluate(`nosyHarness.mode('timeGridWeek')`);
  check(await cssValue('.nosy-weekday','color')===rgb(custom['nosy-calendar@@nosy-calendar-weekday-fg@@light']),'custom light header text');
  await evaluate(`document.body.classList.replace('theme-light','theme-dark');nosyHarness.frame()`);
  check(await cssValue('.nosy-weekday','color')===rgb(custom['nosy-calendar@@nosy-calendar-weekday-fg@@dark']),'custom dark header text');
  check(await cssValue('.nosy-event[aria-label*="Meeting"]','background-color')==='rgb(251, 209, 217)','conditional fill outranks fallback');
  check(await cssValue('.nosy-event[aria-label*="Meeting"]','border-color')==='rgb(50, 92, 255)','role edge outranks fallback');
  check(await cssValue('.nosy-event[aria-label*="Meeting"] .fc-event-main','color')==='rgb(0, 0, 0)','conditional contrast outranks global text');
  check(await cssValue('.nosy-role-label','color')===rgb(custom['nosy-calendar@@nosy-calendar-badge-fg@@dark']),'badge text independent');
  check(await cssValue('#unrelated .fc-event','border-radius')===unrelated,'other calendars unchanged');
  await apply(Object.fromEntries(Object.entries(custom).filter(([key])=>key.endsWith('-colors'))));
  check(await cssValue('.nosy-weekday','color')==='rgb(170, 170, 170)','custom dark reset uses dark picker default');
  await apply({});check(await cssValue('.nosy-weekday','color')==='rgb(170, 170, 170)','Theme mode uses active theme');
  const axisBefore=await rect('.fc-timegrid-slot-label');
  await apply({'nosy-calendar@@nosy-calendar-axis-width':100});
  check((await rect('.fc-timegrid-slot-label')).width>axisBefore.width+20,'axis control expands the measured table column');
  await evaluate(`nosyHarness.mode('multiMonthYear')`);await apply({'nosy-calendar@@nosy-calendar-year-min-width':400});
  check((await rect('.fc-multimonth-month')).width>=400,'Year minimum width controls actual month geometry');
  await apply({});
  // Navigation and empty-source checks, including ISO week-year boundaries.
  for(const [mode,date,label]of [['timeGridWeek','2025-12-29','2026-W01'],['timeGridDay','2027-01-03','2026-W53'],['multiMonthYear','2027-06-01','2026-W53 – 2027-W52']]){
    await evaluate(`nosyHarness.mode('${mode}','${date}')`);check(await evaluate(`document.querySelector('.nosy-iso-indicator').textContent`)===label,label);
  }
  await evaluate('nosyHarness.empty(true)');check(await evaluate(`document.querySelector('.nosy-iso-indicator').textContent`)==='2026-W53 – 2027-W52','empty results retain displayed ISO range');await evaluate('nosyHarness.empty(false)');
  check((await evaluate('nosyHarness.snapshot()')).notes===baseline.notes,'style/week navigation never writes notes');
  check((await evaluate('nosyHarness.snapshot()')).config===baseline.config,'style/week navigation never writes per-view configuration');
  // Physical browser pointer interactions after live sizing changes.
  await evaluate(`nosyHarness.mode('timeGridWeek')`);
  const sized={'nosy-calendar@@nosy-calendar-slot-height':40,'nosy-calendar@@nosy-calendar-event-min-height':44,'nosy-calendar@@nosy-calendar-event-title-size':16,'nosy-calendar@@nosy-calendar-event-padding-y':5};
  await apply(sized);await command(`nosyHarness.calendar.scrollToTime('08:00');await nosyHarness.frame();`);
  const period=(await evaluate('nosyHarness.snapshot()')).period;
  const meeting='.nosy-event[aria-label*="Meeting · Scheduled"]';
  let r=await rect(meeting),x=r.x+Math.min(r.width/2,30),y=r.y+15;
  check(await cssValue(meeting+' .fc-event-resizer-end','opacity')==='0','handles hidden without hover');
  await mouse('mouseMoved',x,y);await wait(50);check(await cssValue(meeting+' .fc-event-resizer-end','opacity')==='1','handles appear on hover');
  await mouse('mousePressed',x,y);await mouse('mouseMoved',x,y+80);await wait(50);
  check(parseFloat(await cssValue('.fc-event-dragging .fc-event-title','font-size'))===16,'floating clone inherits the pinned event typography');
  check(await cssValue('.fc-event-dragging','background-color')==='rgb(251, 209, 217)','floating clone retains conditional fill');
  const during={...sized,'nosy-calendar@@nosy-calendar-slot-height':48,'nosy-calendar@@nosy-calendar-event-title-size':20};
  await apply(during);
  check(parseFloat(await cssValue('.fc-timegrid-slot','height'))===40,'slot geometry frozen during gesture');
  check(parseFloat(await cssValue(meeting+' .fc-event-title','font-size'))===16,'text geometry frozen during gesture');
  await mouse('mouseReleased',x,y+80);await wait(300);await evaluate('nosyHarness.frame()');
  let snap=await evaluate('nosyHarness.snapshot()');
  check(snap.writes===1,'native drag writes once');
  check(JSON.parse(snap.notes)[0].scheduled==='2026-11-23T10:00','native drag uses accurate post-style hit coordinates');
  check(parseFloat(await cssValue('.fc-timegrid-slot','height'))===48,'deferred style applied after gesture');
  check(snap.period===period,'styles retain displayed period');
  // Both endpoint handles remain physical native resize targets after the style change.
  await command(`nosyHarness.calendar.scrollToTime('09:00');await nosyHarness.frame();`);
  r=await rect(meeting);await mouse('mouseMoved',r.x+r.width/2,r.y+15);await wait(50);
  let h=await rect(meeting+' .fc-event-resizer-end');x=h.x+h.width/2;y=h.y+h.height/2;
  check(h.height>=8,'resize hit area remains usable');
  await mouse('mousePressed',x,y);await mouse('mouseMoved',x,y+48);await mouse('mouseReleased',x,y+48);await wait(300);await evaluate('nosyHarness.frame()');
  snap=await evaluate('nosyHarness.snapshot()');check(snap.writes===2,'native end resize writes once');
  check(JSON.parse(snap.notes)[0].scheduled==='2026-11-23T10:00'&&JSON.parse(snap.notes)[0].until==='2026-11-23T11:30','resize keeps opposite endpoint fixed: '+JSON.stringify(JSON.parse(snap.notes)[0]));
  r=await rect(meeting);await mouse('mouseMoved',r.x+20,r.y+15);h=await rect(meeting+' .fc-event-resizer-start');x=h.x+h.width/2;y=h.y+h.height/2;
  await mouse('mousePressed',x,y);await mouse('mouseMoved',x,y-48);await mouse('mouseReleased',x,y-48);await wait(300);await evaluate('nosyHarness.frame()');
  snap=await evaluate('nosyHarness.snapshot()');check(snap.writes===3,'native start resize writes once');
  check(JSON.parse(snap.notes)[0].scheduled==='2026-11-23T09:30'&&JSON.parse(snap.notes)[0].until==='2026-11-23T11:30','start resize keeps End fixed');
  await wait(450);r=await rect(meeting);await mouse('mousePressed',r.x+20,r.y+15);await mouse('mouseReleased',r.x+20,r.y+15);await wait(50);check((await evaluate('nosyHarness.snapshot()')).opens===1,'native click opens note');
  // The two pseudo-state controls consume their settings with actual focus/hover.
  await apply({...custom,...sized,'nosy-calendar@@nosy-calendar-hover-width':3,'nosy-calendar@@nosy-calendar-focus-width':4});
  r=await rect(meeting);await mouse('mouseMoved',r.x+20,r.y+15);
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await evaluate(`document.querySelector(${JSON.stringify(meeting)}).focus()`);
  const visiblePoint=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(meeting)}),r=el.getBoundingClientRect();for(const dy of [15,Math.min(r.height/2,35),r.height-15])for(const fraction of [.2,.5,.8]){const x=r.x+r.width*fraction,y=r.y+dy;if(document.elementFromPoint(x,y)?.closest('.nosy-event')===el)return {x,y};}return null;})()`);
  check(Boolean(visiblePoint),'focused event has an unobstructed pointer target');
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:visiblePoint.x,y:visiblePoint.y,buttons:0});await wait(30);
  check((await cssValue(meeting,'box-shadow')).includes('3px'),'hover width applies: '+await cssValue(meeting,'box-shadow'));seen.add('nosy-calendar-hover-width');
  check(parseFloat(await cssValue(meeting,'outline-width'))===4,'focus width applies');seen.add('nosy-calendar-focus-width');
  check((await cssValue(meeting,'box-shadow')).includes(rgb(custom['nosy-calendar@@nosy-calendar-hover@@dark'])),'hover ring color applies');colorSeen.add(prefix+'hover');
  check(await cssValue(meeting,'outline-color')===rgb(custom['nosy-calendar@@nosy-calendar-focus@@dark']),'focus ring color applies');colorSeen.add(prefix+'focus');
  check(colorSeen.size===colors.length,'all themed color targets exercised: '+colors.filter(c=>!colorSeen.has(c.id)).map(c=>c.id));
  const missing=numeric.filter(c=>!seen.has(c.id)).map(c=>c.id);check(missing.length===0,'all practical numeric controls exercised: '+missing.join(', '));
  const beforeDisabled=await evaluate('nosyHarness.snapshot()');
  await command(`document.getElementById('css-settings-manager').remove();document.body.classList.remove('css-settings-manager');await nosyHarness.frame();`);
  check(parseFloat(await cssValue('.nosy-event .fc-event-title','font-size'))===13,'disabled Style Settings restores usable defaults');
  check((await evaluate('nosyHarness.snapshot()')).period===beforeDisabled.period,'disabled Style Settings retains period');
  await apply(sized);check(parseFloat(await cssValue('.nosy-event .fc-event-title','font-size'))===16,'re-enabled preferences apply live');
  await apply({});await evaluate(`document.body.classList.replace('theme-dark','theme-light');nosyHarness.frame()`);
  await evaluate(`document.activeElement?.blur()`);await mouse('mouseMoved',1200,950);await mouse('mousePressed',1200,950);await mouse('mouseReleased',1200,950);await evaluate('nosyHarness.frame()');
  await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}).then(result=>writeFile('.test-build/iteration07-week.png',Buffer.from(result.data,'base64')));
  for(const mode of ['dayGridMonth','multiMonthYear']){
    await evaluate(`nosyHarness.mode('${mode}')`);
    await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}).then(result=>writeFile(`.test-build/iteration07-${mode}.png`,Buffer.from(result.data,'base64')));
  }
  // Focus must decorate existing segments without touching queries, writes, geometry or scroll.
  for(const mode of ['timeGridDay','timeGridWeek','dayGridMonth','multiMonthYear']) {
    await evaluate(`nosyHarness.mode('${mode}')`);
    if(mode==='dayGridMonth'||mode==='multiMonthYear') await command(`nosyHarness.calendar.setOption('dayMaxEvents',1);await nosyHarness.frame();document.querySelector('.fc-daygrid-day[data-date="2026-11-23"] .fc-daygrid-more-link')?.click();await nosyHarness.frame();`);
    await evaluate(`nosyHarness.focusCalendar()`);
    const beforeFocus=await evaluate(`(()=>{window.focusNodes=[...nosyHarness.host.querySelectorAll('.nosy-event')];return {model:nosyHarness.snapshot(),reads:nosyHarness.focusState().valueReads,scroll:[[window.scrollY,window.scrollX],...[...nosyHarness.host.querySelectorAll('.nosy-calendar,.fc-scroller')].map(el=>[el.scrollTop,el.scrollLeft])],rects:focusNodes.map(el=>[el.offsetWidth,el.offsetHeight])};})()`);
    await evaluate(`nosyHarness.focusNote('Meeting.md')`);
    const highlighted=await evaluate(`nosyHarness.focusState().highlights`);
    check(highlighted.length>0,`${mode}: focused note has displayed segments`);
    check(highlighted.every(label=>label.includes('Meeting')),`${mode}: every highlighted role belongs to the exact note`);
    check(await evaluate(`nosyHarness.host.querySelectorAll('.nosy-event[aria-label*="Meeting"]').length`)===highlighted.length,`${mode}: all mounted roles/overflow highlight`);
    check(await cssValue('.nosy-focused-note::after','pointer-events')==='none',`${mode}: outline cannot intercept gestures`);
    check(await cssValue('.nosy-focused-note::after','outline-width')==='2px',`${mode}: theme outline defaults to 2px`);
    for(const path of ['folder/Meeting.md','outside/Invisible.md']) {
      await evaluate(`nosyHarness.focusNote('${path}')`);
      check((await evaluate('nosyHarness.focusState().highlights')).length===0,`${mode}: no basename collision or navigation to absent note (${path})`);
    }
    await evaluate(`nosyHarness.focusNote('Meeting.md');nosyHarness.focusCalendar()`);
    check((await evaluate('nosyHarness.focusState().highlights')).length===0,`${mode}: calendar focus clears immediately`);
    const afterFocus=await evaluate(`({model:nosyHarness.snapshot(),reads:nosyHarness.focusState().valueReads,scroll:[[window.scrollY,window.scrollX],...[...nosyHarness.host.querySelectorAll('.nosy-calendar,.fc-scroller')].map(el=>[el.scrollTop,el.scrollLeft])],rects:focusNodes.map(el=>[el.offsetWidth,el.offsetHeight]),sameNodes:focusNodes.every((el,i)=>el===nosyHarness.host.querySelectorAll('.nosy-event')[i])})`);
    check(JSON.stringify(beforeFocus.model)===JSON.stringify(afterFocus.model),`${mode}: no writes, note opens, config changes or period changes`);
    check(beforeFocus.reads===afterFocus.reads,`${mode}: focus does not re-read Base entries`);
    check(JSON.stringify(beforeFocus.scroll)===JSON.stringify(afterFocus.scroll),`${mode}: scroll is preserved`);
    check(JSON.stringify(beforeFocus.rects)===JSON.stringify(afterFocus.rects)&&afterFocus.sameNodes,`${mode}: geometry and mounted node identity are preserved`);
    await evaluate(`nosyHarness.focusNote('Meeting.md');nosyHarness.view.onDataUpdated()`);await evaluate('nosyHarness.frame()');
    check((await evaluate('nosyHarness.focusState().highlights')).length>0,`${mode}: data rerender reapplies decoration`);
  }
  await evaluate(`nosyHarness.mode('timeGridWeek')`);await apply({});await evaluate(`nosyHarness.focusNote('Meeting.md')`);
  check(await cssValue('.nosy-focused-note::after','outline-color')==='rgb(103, 80, 164)','focused note follows theme accent');
  const disabledFocus={'nosy-calendar@@nosy-calendar-focused-note-enabled':false};
  await apply(disabledFocus);check(await cssValue('.nosy-focused-note::after','content')==='none','native Style Settings toggle disables the outline');
  await apply({'nosy-calendar@@nosy-calendar-focused-note-width':5,'nosy-calendar@@nosy-calendar-highlights-colors':'nosy-calendar-highlights-custom','nosy-calendar@@nosy-calendar-focused-note@@light':'#123456','nosy-calendar@@nosy-calendar-focused-note@@dark':'#abcdef'});
  check(await cssValue('.nosy-focused-note::after','outline-width')==='5px','focused outline thickness uses the real pseudo-element');
  check(await cssValue('.nosy-focused-note::after','outline-color')==='rgb(18, 52, 86)','focused outline custom light color');
  await evaluate(`document.body.classList.replace('theme-light','theme-dark')`);
  check(await cssValue('.nosy-focused-note::after','outline-color')==='rgb(171, 205, 239)','focused outline custom dark color');
  check(await cssValue('.nosy-event[aria-label*="Meeting"]','background-color')==='rgb(251, 209, 217)','focused outline preserves conditional fill');
  check(await cssValue('.nosy-event[aria-label*="Meeting"]','border-color')==='rgb(50, 92, 255)','focused outline preserves role edge');
  check(await cssValue('.nosy-focused-note .fc-event-resizer','opacity')==='0','focused-note decoration does not expose idle resize handles');
  await apply({});await evaluate(`document.body.classList.replace('theme-dark','theme-light');document.body.classList.remove('css-settings-manager')`);
  check(await cssValue('.nosy-focused-note::after','content')==='""','highlight remains enabled without Style Settings');
  check(await cssValue('.nosy-focused-note::after','outline-width')==='2px','Style Settings removal restores default width');
  await evaluate(`nosyHarness.notes[0].fm.focusPast='2025-11-20T09:00';nosyHarness.config.calendarRoles.push({id:'focused-rolled',label:'Rolled focus',startProperty:'note.focusPast',endProperty:null,edgeColor:'#123456',rollPastDates:true});nosyHarness.refresh()`);
  check(await evaluate(`Boolean(nosyHarness.host.querySelector('.nosy-rolled-event.nosy-focused-note'))`),'rolled projection receives focused-note outline');
  check((await cssValue('.nosy-rolled-event .nosy-role-label::before','content')).includes('↻'),'rolled badge retains its original arrow glyph');
  await evaluate(`delete nosyHarness.notes[0].fm.focusPast;nosyHarness.config.calendarRoles.pop();nosyHarness.refresh();`);
  await evaluate(`nosyHarness.secondCalendar(true);`);await evaluate(`nosyHarness.focusNote('Meeting.md')`);
  check(await evaluate(`document.querySelectorAll('#second-calendar .nosy-focused-note').length>0`),'shared tracker decorates another calendar pane');
  await evaluate(`nosyHarness.focusCalendar()`);
  check(await evaluate(`document.querySelectorAll('.nosy-focused-note').length===0`),'calendar focus clears every pane');
  await evaluate(`nosyHarness.secondCalendar(false)`);
  // Exercise the actual CSS cascade with native selected, focused and pointer-hover states.
  // Include synthetic native handles even on forbidden endpoints, so CSS hiding cannot pass merely through absent DOM.
  for (const orientation of ['fc-h-event','fc-v-event']) for (const marker of ['nosy-continuation-start','nosy-continuation-end','fc-event-mirror','real-endpoints']) {
    await evaluate(`(()=>{
      const root=document.body.createDiv({cls:'nosy-calendar'});root.id='resize-cascade-check';root.style.cssText='position:fixed;left:10px;top:10px;z-index:99999;width:160px;height:80px;background:white';
      const fc=root.createDiv({cls:'fc'}), event=fc.createDiv({cls:'fc-event nosy-event nosy-resize-enabled ${orientation} ${marker}'});
      event.id='cascade-event';event.tabIndex=0;event.style.cssText='display:block;width:140px;height:60px;position:relative';
      for(const edge of ['start','end']) event.createSpan({cls:'fc-event-resizer fc-event-resizer-'+edge});
    })()`);
    for (const state of ['plain','selected','focused','hovered']) {
      if(state==='plain') await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:1200,y:950,buttons:0});
      if(state==='selected') await evaluate(`document.getElementById('cascade-event').classList.add('fc-event-selected')`);
      if(state==='focused') await evaluate(`document.getElementById('cascade-event').focus()`);
      if(state==='hovered') await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:50,y:35,buttons:0});
      for (const edge of ['start','end']) {
        const selector='#cascade-event .fc-event-resizer-'+edge;
        const hidden=marker==='fc-event-mirror'||marker==='nosy-continuation-'+edge;
        if(hidden) {
          check(await cssValue(selector,'display')==='none',`${orientation} ${marker} ${state}: ${edge} remains hidden`);
          check(await cssValue(selector,'pointer-events')==='none',`${orientation} ${marker} ${state}: ${edge} cannot receive pointers`);
        } else if(marker==='real-endpoints') {
          check(await cssValue(selector,'display')!=='none',`${orientation} ${state}: real ${edge} remains rendered`);
          check(await cssValue(selector,'opacity')===(state==='hovered'?'1':'0'),`${orientation} ${state}: real ${edge} is hover-only`);
        }
      }
    }
    // FullCalendar can attach its floating body-drag mirror outside the calendar's root.
    if(marker==='fc-event-mirror') {
      await evaluate(`document.body.append(document.getElementById('cascade-event'))`);
      for(const edge of ['start','end']) check(await cssValue('#cascade-event .fc-event-resizer-'+edge,'display')==='none',`floating ${orientation} mirror ${edge} stays hidden`);
      await evaluate(`document.getElementById('cascade-event').remove()`);
    }
    await evaluate(`document.getElementById('resize-cascade-check').remove()`);
  }


  const dailyPath = 'Daily Notes #1/2026/11/Log 23-11-2026.md';
  const dateLabel = (mode,date) => mode.startsWith('timeGrid')
    ? `.fc-timegrid th[data-date="${date}"] .fc-col-header-cell-cushion`
    : `.fc-view td[data-date="${date}"] .fc-daygrid-day-number[id]`;
  const linkPath = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.dataset.nosyDailyNote`);
  for (const [mode,day] of [['timeGridDay',24],['timeGridWeek',25],['dayGridMonth',26],['multiMonthYear',27]]) {
    await evaluate(`nosyHarness.mode('${mode}')`);
    const selector = dateLabel(mode,'2026-11-23');
    const before = await evaluate('nosyHarness.snapshot()');
    check(await linkPath(selector)===dailyPath,`${mode} date label resolves to the configured nested daily note`);
    await command(`document.querySelector(${JSON.stringify(selector)}).click();await nosyHarness.frame()`);
    const after = await evaluate('nosyHarness.snapshot()');
    check((await evaluate('nosyHarness.lastOpened()')).path===dailyPath && after.opens===before.opens+1,`${mode} date opens its note once`);
    check(after.period===before.period && after.mode===before.mode && after.writes===before.writes,`${mode} daily-note click keeps calendar period, layout and events`);
    const date = `2026-11-${day}`;
    if(mode==='timeGridDay') await evaluate(`nosyHarness.mode('${mode}','${date}')`);
    const missing = dateLabel(mode,date);
    const target = `Daily Notes #1/2026/11/Log ${day}-11-2026.md`;
    check(await linkPath(missing)===target && await evaluate(`document.querySelector(${JSON.stringify(missing)}).hasAttribute('data-nosy-create-daily-note')`),`${mode} offers to create the daily note on its date label`);
    const previousCreations = (await evaluate('nosyHarness.dailyCreations()')).length;
    await command(`document.querySelector(${JSON.stringify(missing)}).click();await nosyHarness.frame()`);
    const creations = await evaluate('nosyHarness.dailyCreations()');
    check(creations.length===previousCreations+1 && creations.at(-1).path===target && creations.at(-1).body==='',`${mode} creates one blank note in the configured folder`);
    check((await evaluate('nosyHarness.lastOpened()')).path===target,`${mode} opens the newly created note`);
  }
  await evaluate(`nosyHarness.mode('dayGridMonth')`);
  const adjacent = dateLabel('dayGridMonth','2026-10-26');
  check(await linkPath(adjacent)==='Daily Notes #1/2026/10/Log 26-10-2026.md','a visible adjacent-month date uses its own year and month');
  const adjacentMissing = dateLabel('dayGridMonth','2026-10-27');
  await command(`document.querySelector(${JSON.stringify(adjacentMissing)}).focus()`);
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  check((await evaluate('nosyHarness.lastOpened()')).path==='Daily Notes #1/2026/10/Log 27-10-2026.md','native Enter creates and opens the focused adjacent-month date note');

  await evaluate(`nosyHarness.mode('timeGridWeek')`);
  const weekDate = dateLabel('timeGridWeek','2026-11-23');
  const weekLabelRect = await rect(weekDate);
  const position = {x:weekLabelRect.x+weekLabelRect.width/2,y:weekLabelRect.y+weekLabelRect.height/2};
  for (const type of ['mousePressed','mouseReleased']) {
    await cdp('Input.dispatchMouseEvent',{type,...position,button:'left',clickCount:1,modifiers:2});
  }
  check((await evaluate('nosyHarness.lastOpened()')).leaf==='tab','modifier-click uses the existing Obsidian new-leaf navigation');

  await evaluate(`nosyHarness.dailyPattern('[Override]/YYYY/MM/YYYY-MM-DD')`);
  check(await linkPath(weekDate)==='Override/2026/11/2026-11-23.md','the explicit path pattern updates a currently visible date');
  await evaluate(`nosyHarness.dailyPattern('')`);
  await evaluate(`nosyHarness.dailyFile(${JSON.stringify(dailyPath)},false)`);
  check(await evaluate(`document.querySelector(${JSON.stringify(weekDate)}).hasAttribute('data-nosy-create-daily-note')`),'deleting a daily note returns the date to create mode');
  await evaluate(`nosyHarness.dailyFile(${JSON.stringify(dailyPath)},true)`);
  check(await linkPath(weekDate)===dailyPath && await evaluate(`!document.querySelector(${JSON.stringify(weekDate)}).hasAttribute('data-nosy-create-daily-note')`),'restoring a daily note returns the date to open mode');
  await command(`document.querySelector('.fc-next-button').click();await nosyHarness.frame()`);
  check(await evaluate(`document.querySelector('.fc-timegrid th[data-date="2026-11-30"]')!==null && !document.querySelector('.fc-timegrid th[data-date="2026-11-23"]')`),'Next still navigates to the next week');
  await evaluate(`nosyHarness.mode('timeGridWeek')`);

  await evaluate(`nosyHarness.useDefaultDailyNotes()`);
  check(await linkPath(weekDate)==='2026-11-23.md','the Test Vault default offers to create a note at the vault root');
  const desktop = await evaluate(`(() => {
    const grid = nosyHarness.host.querySelector('.fc-timegrid');
    const allDay = grid.querySelector('.fc-daygrid-body');
    const timed = grid.querySelector('.fc-timegrid-body');
    return {shared: Boolean(grid.querySelector('.nosy-all-day-summary')),
      separate: allDay.closest('.fc-scroller') !== timed.closest('.fc-scroller'),
      timedScroll: getComputedStyle(timed.closest('.fc-scroller')).overflowY};
  })()`);
  check(!desktop.shared && desktop.separate && ['auto','scroll'].includes(desktop.timedScroll), 'desktop keeps the separate all-day and scrollable timed layout');
  await command(`document.querySelector('.fc-calendarDetails-button').click();await nosyHarness.frame()`);
  check(await evaluate(`document.querySelector('.modal').textContent.includes('omitted')`), 'desktop Calendar details shows routine omissions');
  check(await evaluate(`document.querySelector('.modal').textContent.includes('Click the selected date to create') && document.querySelector('.modal code').textContent==='2026-11-23.md'`), 'Calendar details shows the expected default daily-note path with no matching files');
  const openCount = (await evaluate('nosyHarness.snapshot()')).opens;
  await command(`const label=document.querySelector(${JSON.stringify(weekDate)});label.click();label.click();await nosyHarness.frame()`);
  check((await evaluate('nosyHarness.snapshot()')).opens===openCount+1
    && (await evaluate('nosyHarness.lastOpened()')).path==='2026-11-23.md','two rapid clicks create and open the default weekly date note once');
  check(await evaluate(`nosyHarness.dailyCreations().filter(note=>note.path==='2026-11-23.md').length===1`),'the default root path is created only once');
  check(await evaluate(`!document.querySelector('.modal').textContent.includes('Click the selected date to create')`),'Calendar details reflects the created daily note');
  check(await evaluate(`document.querySelector('.nosy-calendar-status').hidden`), 'desktop routine diagnostics stay out of the persistent status');

  await command(`nosyHarness.config.calendarRoles=[];await nosyHarness.refresh()`);
  check(await evaluate(`!document.querySelector('.nosy-calendar-status').hidden && document.querySelector('.nosy-calendar-status').textContent.includes('map Start')`),'blocking Start mapping prompt stays visible on desktop');
  // Cross-note color regression: real editor/FullCalendar, faithful LinkValue origin identity, synthetic notes only.
  await command(`await nosyHarness.createColorFixture();await nosyHarness.colorFixture().open();`);
  let colorState=await evaluate('nosyHarness.colorFixture().snapshot()');
  check(colorState.feedback.startsWith('3 of 5 source notes'),'editor counts source notes across folders rather than role events');
  check(!colorState.containsDisabled&&colorState.feedback.includes('use ='),'mixed properties retain text contains while explaining link equality');
  check(await evaluate('nosyHarness.colorFixture().selectDone()')===3,'equivalent DONE suggestions deduplicate across aliases and origins');
  await evaluate('nosyHarness.colorFixture().save()');
  for(const mode of ['timeGridWeek','timeGridDay','dayGridMonth','multiMonthYear']){
    await command(`nosyHarness.colorFixture().calendar.changeView('${mode}','2026-11-23');await nosyHarness.colorFixture().frame();`);
    colorState=await evaluate('nosyHarness.colorFixture().snapshot()');
    check(colorState.events.length===10&&colorState.events.filter(event=>event.fill==='#00aa00').length===6,`${mode} fills all matching notes across both roles`);
    check(colorState.events.filter(event=>event.rolled&&event.fill==='#00aa00').length===3,`${mode} rolled role instances match source link targets`);
    check(colorState.events.every(event=>event.border===(event.role==='scheduled'?'#325cff':'#d93b54')),`${mode} role edges remain independent`);
  }
  await command(`nosyHarness.colorFixture().calendar.changeView('dayGridMonth','2026-11-23');nosyHarness.colorFixture().calendar.setOption('dayMaxEvents',1);await nosyHarness.colorFixture().frame();document.querySelector('#link-color-calendar .fc-daygrid-more-link').click();await nosyHarness.colorFixture().frame();`);
  check(await evaluate(`[...document.querySelectorAll('#link-color-calendar .fc-popover .nosy-event')].some(el=>el.style.backgroundColor==='rgb(0, 170, 0)')`),'cross-note fills apply inside actual overflow');
  await evaluate('nosyHarness.colorFixture().onlyLinks(true)');await evaluate('nosyHarness.colorFixture().open()');colorState=await evaluate('nosyHarness.colorFixture().snapshot()');
  check(colorState.containsDisabled&&colorState.feedback.startsWith('3 of 4')&&colorState.feedback.includes('use ='),'scalar-link-only properties disable contains with clear equality guidance');
  await command(`document.querySelector('.nosy-color-editor .nosy-role-actions button:last-child').click();await nosyHarness.colorFixture().onlyLinks(false);`);
  await command(`nosyHarness.focusNote('Alpha/One.md');await nosyHarness.colorFixture().frame();`);
  check(await evaluate(`[...document.querySelectorAll('#link-color-calendar .nosy-focused-note')].filter(el=>el.style.backgroundColor==='rgb(0, 170, 0)').length>=2`),'focused-note decoration preserves cross-note rule fill on both roles');
  for(const kind of ['list','nested']){
    await evaluate(`nosyHarness.colorFixture().list('${kind}')`);await evaluate('nosyHarness.colorFixture().open()');colorState=await evaluate('nosyHarness.colorFixture().snapshot()');
    check(colorState.feedback.startsWith('3 of 5')&&colorState.events.filter(event=>event.fill==='#00aa00').length===6,`${kind} editor counts and calendar fills agree`);
    await command(`document.querySelector('.nosy-color-editor .nosy-role-actions button:last-child').click();await nosyHarness.colorFixture().frame();`);
  }
  colorState=await evaluate('nosyHarness.colorFixture().snapshot()');check(colorState.writes===0&&colorState.notesUnchanged,'color editor/fill tests never write source properties');
  await evaluate('nosyHarness.removeColorFixture()');
  const cleanup=await evaluate('nosyHarness.close()');check(cleanup.styleListeners===0&&cleanup.cacheListeners===0&&cleanup.focusListeners===0,'lifecycle removes external listeners');

  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:650,deviceScaleFactor:1,mobile:false});
  await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await cdp('Page.navigate',{url:pathToFileURL(path.resolve('.test-build/browser/index.html')).href+'?mobile'});
  for(let i=0;i<80;i++){if(await evaluate('Boolean(window.nosyHarness)'))break;await wait(100);}
  check(await evaluate('Boolean(window.nosyHarness)'),'mobile browser harness loaded');
  const scroller = '.nosy-calendar-mobile-timegrid .fc-view-harness';
  const summary = '.nosy-all-day-toggle';
  const timedEvent = '.fc-timegrid-event[aria-label^="Open note: Meeting ·"]';
  const allDayEvent = '.fc-daygrid-body .fc-daygrid-event[aria-label^="Open note: All day ·"]';
  const scroll = () => evaluate(`document.querySelector('${scroller}').scrollTop`);
  const touch = (type,x,y) => cdp('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
  const swipe = async (x,y) => {
    await touch('touchStart',x,y);
    for(let i=1;i<=5;i++) { await touch('touchMove',x,y-i*12);await wait(25); }
    await touch('touchEnd',x,y-60);
    await wait(340);
  };
  const touchPoint = selector => evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const r = element.getBoundingClientRect();
    for (const dy of [0.25, 0.5, 0.75]) for (const dx of [0.5, 0.25, 0.75]) {
      const x = r.x + r.width * dx, y = r.y + r.height * dy;
      if (element.contains(document.elementFromPoint(x,y))) return {x,y};
    }
    throw Error('Element has no visible hit point: ' + ${JSON.stringify(selector)} + ' ' + JSON.stringify(r.toJSON())
      + ' at viewport scroll ' + document.querySelector('${scroller}').scrollTop);
  })()`);
  const tap = async selector => {
    const {x,y} = await touchPoint(selector);
    await touch('touchStart',x,y);
    await touch('touchEnd',x,y);
    await wait(360);
  };
  const mobileDateOpens = (await evaluate('nosyHarness.snapshot()')).opens;
  await tap(dateLabel('timeGridWeek','2026-11-23'));
  check((await evaluate('nosyHarness.snapshot()')).opens===mobileDateOpens+1
    && (await evaluate('nosyHarness.lastOpened()')).path===dailyPath,'a mobile tap opens the linked daily note exactly once');
  await tap(dateLabel('timeGridWeek','2026-11-24'));
  check((await evaluate('nosyHarness.lastOpened()')).path==='Daily Notes #1/2026/11/Log 24-11-2026.md'
    && (await evaluate('nosyHarness.dailyCreations()')).length===1,'a mobile tap creates and opens a missing daily note');
  const reveal = selector => command(`
    const viewport = document.querySelector('${scroller}');
    viewport.scrollTop += document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top
      - viewport.getBoundingClientRect().top - 70;
    await nosyHarness.frame();
  `);
  // System fonts wrap the narrow toolbar differently across platforms. Leave room for it
  // while retaining a short pane and the same minimum usable grid/scrolling assertions.
  for (const [mode, width, height] of [['timeGridWeek', 350, 325], ['timeGridDay', 300, 310]]) {
    await command(`nosyHarness.host.style.width='${width}px';nosyHarness.host.style.height='${height}px';await nosyHarness.mode('${mode}');await nosyHarness.frame();`);
    const geometry = await evaluate(`(() => {
      const viewport=document.querySelector('${scroller}');
      const grid=viewport.querySelector('.fc-timegrid');
      const nested=[...grid.querySelectorAll('.fc-scroller')].filter(e => ['auto','scroll'].includes(getComputedStyle(e).overflowY));
      return {height:viewport.clientHeight,width:viewport.clientWidth,scrollWidth:viewport.scrollWidth,scrollHeight:viewport.scrollHeight,nested:nested.length,
        allDay: grid.querySelector('.fc-daygrid-body').getBoundingClientRect().height};
    })()`);
    check(geometry.nested===0 && geometry.scrollHeight>geometry.height && geometry.height>=85,`${mode} has one usable vertical grid viewport in a short pane ${JSON.stringify(geometry)}`);
    check(geometry.scrollWidth<=geometry.width+1,`${mode} fits the narrow pane without horizontal scrolling ${JSON.stringify(geometry)}`);
    check(geometry.allDay<=108,`${mode} limits the busy all-day section to compact rows`);
    check(await evaluate(`Boolean(document.querySelector('.fc-daygrid-more-link'))`),`${mode} shows native overflow when expanded`);
    await command(`document.querySelector('.fc-daygrid-more-link').click();await nosyHarness.frame()`);
    check(await evaluate(`document.querySelectorAll('.fc-popover .fc-daygrid-event').length>=8`),`${mode} expanded overflow includes hidden events`);
    await command(`document.querySelector('.fc-popover-close').click();const s=document.querySelector('${scroller}');s.scrollTop=450;await nosyHarness.frame()`);
    const anchor = async () => (await rect('.fc-timegrid-slots')).y-(await rect(scroller)).y;
    const before = await anchor();
    await tap(summary);
    check(await evaluate(`document.querySelector('${summary}').getAttribute('aria-expanded')==='false'`),`${mode} summary collapses with a touch`);
    check(Math.abs(await anchor()-before)<=1,`${mode} collapse preserves the top visible time`);
    await tap('.nosy-all-day-more');
    check(await evaluate(`document.querySelectorAll('.nosy-all-day-list button').length===Number(document.querySelector('.nosy-all-day-more').textContent.match(/\\d+/)[0])`),`${mode} collapsed overflow lists every all-day event`);
    const beforeOpen = (await evaluate('nosyHarness.snapshot()')).opens;
    await command(`document.querySelector('.nosy-all-day-list button').click();await nosyHarness.frame()`);
    check((await evaluate('nosyHarness.snapshot()')).opens===beforeOpen+1,`${mode} collapsed overflow opens the event note`);
    await tap(summary);
    check(await evaluate(`document.querySelector('${summary}').getAttribute('aria-expanded')==='true'`),`${mode} summary expands with a touch`);
    check(Math.abs(await anchor()-before)<=1,`${mode} expansion preserves the top visible time`);
  }
  await command(`nosyHarness.host.style.width='350px';nosyHarness.host.style.height='395px';await nosyHarness.mode('timeGridWeek');await nosyHarness.frame()`);
  for (const [section,selector] of [['all-day',allDayEvent],['timed',timedEvent]]) {
    await reveal(selector);
    const {x,y}=await touchPoint(selector);
    const before = await scroll(), snapshot = await evaluate('nosyHarness.snapshot()');
    await swipe(x,y);
    check(await scroll()>before+24,`touch swipe over the ${section} event scrolls the shared viewport`);
    const after = await evaluate('nosyHarness.snapshot()');
    check(after.opens===snapshot.opens && after.writes===snapshot.writes,`${section} swipe neither opens nor moves the event`);
    await reveal(selector);
    await tap(selector);
    check((await evaluate('nosyHarness.snapshot()')).opens===snapshot.opens+1,`${section} tap opens the event note`);
  }
  const touchDrag = async (from,to) => {
    await touch('touchStart',from.x,from.y);
    await wait(1100);
    for(let i=1;i<=7;i++) {
      await touch('touchMove',from.x+(to.x-from.x)*i/7,from.y+(to.y-from.y)*i/7);
      await wait(25);
    }
    await touch('touchEnd',to.x,to.y);
    await wait(430);
  };
  await reveal(timedEvent);
  const timedPoint = await touchPoint(timedEvent);
  const beforeDrag = await evaluate('nosyHarness.snapshot()');
  await touchDrag(timedPoint,{x:timedPoint.x,y:timedPoint.y+56});
  const afterDrag = await evaluate('nosyHarness.snapshot()');
  check(afterDrag.writes===beforeDrag.writes+1 && JSON.parse(afterDrag.notes)[0].scheduled==='2026-11-23T10:00','timed long press and drag writes the correct time once');
  check(afterDrag.opens===beforeDrag.opens,'timed touch drag does not open a note');
  await reveal(allDayEvent);
  const allDayPoint = await touchPoint(allDayEvent);
  const nextDay = await rect('.fc-daygrid-body [data-date="2026-11-24"]');
  await touchDrag(allDayPoint,{x:nextDay.x+nextDay.width/2,y:allDayPoint.y});
  const afterAllDayDrag = await evaluate('nosyHarness.snapshot()');
  check(afterAllDayDrag.writes===afterDrag.writes+1 && JSON.parse(afterAllDayDrag.notes)[2].scheduled==='2026-11-24','all-day long press and drag writes the correct date once');
  check(afterAllDayDrag.opens===afterDrag.opens,'all-day touch drag does not open a note');
  await command(`document.querySelector('.fc-calendarDetails-button').click();await nosyHarness.frame()`);
  check(await evaluate(`document.querySelector('.modal').textContent.includes('omitted') && document.querySelector('.nosy-calendar-status').hidden`),'mobile diagnostics are available through Calendar details');
  await command(`nosyHarness.config.calendarRoles=[];await nosyHarness.refresh()`);
  check(await evaluate(`!document.querySelector('.nosy-calendar-status').hidden && document.querySelector('.nosy-calendar-status').textContent.includes('map Start')`),'blocking Start mapping prompt stays visible on mobile');
  for(const mode of ['dayGridMonth','multiMonthYear','timeGridWeek']) {
    await evaluate(`nosyHarness.mode('${mode}')`);
    check(await evaluate(`nosyHarness.calendar.getOption('height')==='${mode==='timeGridWeek'?'auto':'100%'}'`),`mobile ${mode} restores its own layout after switching views`);
  }
  check(await evaluate(`document.querySelector('${scroller}').classList.contains('fc-scroller')`),'returning to the shared viewport registers it for native drag auto-scrolling');
  const mobileCleanup=await evaluate('nosyHarness.close()');
  check(mobileCleanup.styleListeners===0 && !await evaluate(`Boolean(document.querySelector('.modal, ${scroller}'))`),'mobile removal closes overlays and removes the viewport');

  check(pageErrors.length===0,'no browser runtime errors: '+pageErrors.join('; '));
  await writeFile('.test-build/browser-results-07.json',JSON.stringify({checks,numericControls:seen.size,themedColors:colorSeen.size,installedStyleSettings:'1.0.9',browser:path.basename(executable),notesWrites:'only explicit tested gestures',passed:true},null,2));
  console.log(`Headless browser passed ${checks} checks, including ${seen.size} live numeric controls, style precedence, desktop layout, mobile scrolling and physical touch/mouse gestures.`);
}finally{
  palette.close();if(socket?.readyState===WebSocket.OPEN){try{await cdp('Browser.close',{},null)}catch{}socket.close();}browser.kill();for(const p of pending.values())clearTimeout(p.timer);
}
