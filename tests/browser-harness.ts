import { installDomHelpers } from './dom-helpers.mjs';
import { TFile, StringValue, NullValue, Platform, type App, type BasesEntry, type BasesQueryResult, type BasesViewConfig, type QueryController } from 'obsidian';
import { NosyCalendarView } from '../src/view';
import { SerialSaves } from '../src/writeback';
import { ROLES_KEY } from '../src/roles';
import { COLORS_KEY } from '../src/colors';
import type { Calendar } from '@fullcalendar/core';
import { FocusedNoteTracker } from '../src/focused-note';
import { focusFixture } from './focus-fixture';
import { DailyNoteResolver } from '../src/daily-notes';
import { linkCalendarFixture } from './link-calendar-fixture';

installDomHelpers(document);
Platform.isMobile = new URLSearchParams(location.search).has('mobile');
const focusedWorkspace = focusFixture();
const focusedNotes = new Map(['Meeting.md', 'All day.md', 'folder/Meeting.md', 'outside/Invisible.md'].map(path => {
  const note = focusedWorkspace.note(document, path);
  note.view.containerEl.style.cssText = 'position:fixed;right:0;top:0;width:140px;height:24px;z-index:10';
  return [path, note] as const;
}));
const focusedNote = new FocusedNoteTracker(focusedWorkspace.app, document);
const host = document.createElement('div'); host.id='calendar-test'; host.style.cssText='height:850px;width:1100px;max-width:100%;';document.body.append(host);
const notes = [
  {name:'Meeting',scheduled:'2026-11-23T09:00',until:'2026-11-23T10:00',status:'Waiting',check:'2026-11-24T14:00',checkEnd:'2026-11-24T14:30'},
  {name:'Short',scheduled:'2026-11-23T09:30',until:'2026-11-23T09:35',status:'Other',fallback:'2026-11-23T16:00'},
  {name:'All day',scheduled:'2026-11-23',until:'2026-11-23',status:'Waiting'},
  ...Array.from({length:Platform.isMobile ? 9 : 4},(_,i)=>({name:`Overflow ${i}`,scheduled:'2026-11-23',until:'2026-11-23',status:'Other'})),
  ...(Platform.isMobile ? Array.from({length:6},(_,i)=>({name:`Busy day ${i}`,scheduled:`2026-11-${24+i}`,until:`2026-11-${24+i}`})) : [])
].map(note=>({file:Object.assign(new TFile(),{path:note.name+'.md',basename:note.name,extension:'md'}),fm:{...note} as Record<string,unknown>}));
let writes=0, opens=0, empty=false, valueReads=0;
let lastOpened: {path:string; leaf:unknown} | null = null;
const dailyFiles = new Map<string,TFile>();
const dailyFolders = new Set<string>();
const dailyCreations: {path:string; body:string}[] = [];
let customDailySettings = true;
const setDailyFile = (path:string, exists:boolean) => {
  if (!exists) {dailyFiles.delete(path);return null;}
  const file=Object.assign(new TFile(),{path,extension:'md'});
  dailyFiles.set(path,file);
  return file;
};
for(const path of ['Daily Notes #1/2026/11/Log 23-11-2026.md','Daily Notes #1/2026/10/Log 26-10-2026.md','Override/2026/11/2026-11-23.md']) {
  setDailyFile(path,true);
}
const cacheListeners = new Set<(file:TFile)=>void>(), styleListeners = new Set<()=>void>();
const config: Record<string,unknown> = {
  [ROLES_KEY]: [
    {id:'scheduled',label:'Scheduled',startProperty:'note.scheduled',endProperty:'note.until',edgeColor:'#325cff',rollPastDates:false},
    {id:'check',label:'Check',startProperty:'note.check',endProperty:'note.checkEnd',edgeColor:'#d93b54',rollPastDates:false},
    {id:'fallback',label:'Fallback',startProperty:'note.fallback',endProperty:null,edgeColor:null,rollPastDates:false}
  ], [COLORS_KEY]: [{id:'waiting',property:'note.status',operator:'=',operand:{type:'text',value:'Waiting'},color:'#fbd1d9'}]
};
const app = {
  vault:{
    configDir:'.custom-obsidian',getName:()=> 'Test Vault',
    adapter:{exists:async (path:string)=>customDailySettings && path==='.custom-obsidian/daily-notes.json',
      read:async ()=>JSON.stringify({folder:'Daily Notes #1',format:'YYYY/MM/[Log ]DD-MM-YYYY'})},
    getFileByPath:(path:string)=>dailyFiles.get(path)??null,
    getFolderByPath:(path:string)=>dailyFolders.has(path)?{path}:null,
    createFolder:async (path:string)=>{dailyFolders.add(path);return {path};},
    create:async (path:string,body:string)=>{
      const parent=path.slice(0,Math.max(path.lastIndexOf('/'),0));
      if(dailyFiles.has(path) || (parent && !dailyFolders.has(parent))) throw Error('Cannot create '+path);
      dailyCreations.push({path,body});
      return setDailyFile(path,true);
    },
    getMarkdownFiles:()=>notes.map(n=>n.file),
    getAbstractFileByPath:(path:string)=>notes.find(n=>n.file.path===path)?.file??dailyFiles.get(path)??null
  },
  metadataCache:{getFileCache:(file:TFile)=>({frontmatter:notes.find(n=>n.file===file)!.fm}),on:(_name:string,fn:(file:TFile)=>void)=>{cacheListeners.add(fn);return fn;},offref:(fn:(file:TFile)=>void)=>cacheListeners.delete(fn)},
  workspace:{on:(_name:string,fn:()=>void)=>{styleListeners.add(fn);return fn;},offref:(fn:()=>void)=>styleListeners.delete(fn),getLeaf:(leaf:unknown)=>({openFile:async(file:TFile)=>{opens++;lastOpened={path:file.path,leaf};}})},
  fileManager:{processFrontMatter:async(file:TFile,callback:(fm:Record<string,unknown>)=>void)=>{const note=notes.find(n=>n.file===file)!;const draft={...note.fm};callback(draft);Object.assign(note.fm,draft);writes++;for(const fn of cacheListeners)fn(file);setData();view.onDataUpdated();}}
} as unknown as App;
const dailyNotes = new DailyNoteResolver(app.vault);
const view=new NosyCalendarView({app} as unknown as QueryController,host,()=>{},new SerialSaves(),()=>new Date(2026,10,23,12),focusedNote,dailyNotes);
view.config={get:(key:string)=>config[key],getAsPropertyId:()=>null,set:(key:string,value:unknown)=>{config[key]=value;view.onDataUpdated();}} as unknown as BasesViewConfig;
const setData=()=>{view.data={data:empty?[]:notes.map(note=>{const fm={...note.fm};return {file:note.file,getValue:(property:string)=>{valueReads++;return typeof fm[property.slice(5)]==='string'?new StringValue(fm[property.slice(5)] as string):NullValue.value;}};})} as unknown as BasesQueryResult;};
setData();view.onload();
const calendar=(view as unknown as {calendar:Calendar}).calendar;
const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
let sibling: NosyCalendarView | null = null, siblingHost: HTMLElement | null = null;
let colorFixture: ReturnType<typeof linkCalendarFixture> | null = null;
Object.assign(window,{nosyHarness:{calendar,view,host,notes,config,frame,
  async createColorFixture(){
    colorFixture?.close();
    if(!focusedNotes.has('Alpha/One.md'))focusedNotes.set('Alpha/One.md',focusedWorkspace.note(document,'Alpha/One.md'));
    colorFixture=linkCalendarFixture(document,focusedNote);await colorFixture.frame();colorFixture.calendar.changeView('dayGridMonth','2026-11-23');await colorFixture.frame();
  },
  colorFixture:()=>colorFixture,
  removeColorFixture(){colorFixture?.close();colorFixture=null;},
  async useDefaultDailyNotes() {customDailySettings=false;await dailyNotes.refresh();await frame();},
  async dailyPattern(pattern:string) { await dailyNotes.setPattern(pattern);await frame(); },
  async dailyFile(path:string,exists:boolean) { setDailyFile(path,exists);dailyNotes.notifyChange();await frame(); },
  lastOpened:()=>lastOpened,dailyCreations:()=>dailyCreations,
  focusNote(path:string) { const note=focusedNotes.get(path)!;focusedWorkspace.active(note.view);note.input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));note.input.focus();focusedWorkspace.emit('active-leaf-change'); },
  focusCalendar() { host.querySelector<HTMLButtonElement>('.fc-next-button')!.focus(); },
  focusState() { return {valueReads,focusListeners:focusedWorkspace.listeners(),highlights:[...host.querySelectorAll('.nosy-focused-note')].map(el=>el.getAttribute('aria-label'))}; },
  async refresh() {setData();view.onDataUpdated();await frame();},
  async secondCalendar(enabled:boolean) {
    sibling?.unload();sibling=null;siblingHost?.remove();siblingHost=null;
    if(enabled) {
      siblingHost=document.body.createDiv();siblingHost.id='second-calendar';siblingHost.style.cssText='position:fixed;left:0;top:0;width:500px;height:600px;opacity:0;pointer-events:none';
      sibling=new NosyCalendarView({app} as unknown as QueryController,siblingHost,()=>{},new SerialSaves(),()=>new Date(2026,10,23,12),focusedNote);
      sibling.config=view.config;sibling.data=view.data;sibling.onload();
      (sibling as unknown as {calendar:Calendar}).calendar.changeView('dayGridMonth','2026-11-23');
    }
    await frame();
  },
  async mode(mode:string,date='2026-11-23'){calendar.changeView(mode,date);await frame();},
  async style(css:string,classes:string[]=[]){let el=document.getElementById('css-settings-manager');if(!el){el=document.createElement('style');el.id='css-settings-manager';document.head.append(el);}el.textContent=css;for(const c of [...document.body.classList])if(c.startsWith('nosy-calendar-'))document.body.classList.remove(c);document.body.classList.add('css-settings-manager',...classes);for(const fn of styleListeners)fn();await frame();},
  async empty(value:boolean){empty=value;setData();view.onDataUpdated();await frame();},
  snapshot(){return {writes,opens,notes:JSON.stringify(notes.map(n=>n.fm)),config:JSON.stringify(config),period:calendar.getDate().toISOString(),mode:calendar.view.type,events:calendar.getEvents().map(e=>({title:e.title,start:e.startStr,end:e.endStr,allDay:e.allDay}))};},
  close(){sibling?.unload();siblingHost?.remove();view.unload();focusedNote.dispose();return {styleListeners:styleListeners.size,cacheListeners:cacheListeners.size,focusListeners:focusedWorkspace.listeners()};}
}});
