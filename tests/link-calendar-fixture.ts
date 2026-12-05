import { LinkValue, ListValue, NumberValue, NullValue, StringValue, type App, type BasesEntry, type BasesQueryResult, type BasesViewConfig, type QueryController } from 'obsidian';
import { NosyCalendarView } from '../src/view';
import { SerialSaves } from '../src/writeback';
import { ROLES_KEY } from '../src/roles';
import { COLORS_KEY, type ColorRule, type Literal } from '../src/colors';
import type { Calendar } from '@fullcalendar/core';
import type { FocusedNoteTracker } from '../src/focused-note';
import { FuzzySuggestModal } from './obsidian-stub';
import { linkVault } from './link-vault-fixture';

/** Synthetic integration fixture shared by real FullCalendar editor/browser checks. */
export function linkCalendarFixture(doc: Document, focusedNote?: FocusedNoteTracker) {
  const paths=['Alpha/One.md','Beta/Two.md','Gamma/Three.md','Other/Negative.md','Text/Negative.md'];
  const links=linkVault(['States/DONE.md','States/OTHER.md',...paths]);
  const spellings=['[[DONE|Finished]]','[[../States/DONE]]','[[States/DONE.md]]','[[States/OTHER]]','DONE'];
  const records=paths.map((path,i)=>({file:links.files.find(file=>file.path===path)!,
    fm:{scheduled:'2026-11-23',until:'2026-11-23',check:'2025-11-20',checkEnd:'2025-11-20',status:spellings[i]!},
    status:i===4?new StringValue('DONE'):LinkValue.parseFromString(links.app,spellings[i]!,path)!}));
  const host=doc.createElement('div');host.id='link-color-calendar';host.style.cssText='position:fixed;left:0;top:0;width:1100px;height:850px;z-index:40;background:white';doc.body.append(host);
  let writes=0,mode:'scalar'|'list'|'nested'='scalar';
  const settings:Record<string,unknown>={
    [ROLES_KEY]:[{id:'scheduled',label:'Scheduled',startProperty:'note.scheduled',endProperty:'note.until',rollPastDates:false,edgeColor:'#325cff'},
      {id:'check',label:'Check',startProperty:'note.check',endProperty:'note.checkEnd',rollPastDates:true,edgeColor:'#d93b54'}],
    [COLORS_KEY]:[{id:'done',property:'note.status',operator:'=',operand:{type:'link',value:'[[DONE]]',sourcePath:paths[0]},color:'#00aa00'}]
  };
  const app={vault:links.app.vault,metadataCache:{...links.app.metadataCache,
    getFileCache:(file:{path:string})=>({frontmatter:records.find(record=>record.file.path===file.path)?.fm}),on(){},offref(){}},
    workspace:{on(){},offref(){},getLeaf:()=>({openFile:async()=>{}})},fileManager:{processFrontMatter:async()=>{writes++;throw new Error('Color changes must never write notes');}}} as unknown as App;
  const view=new NosyCalendarView({app} as unknown as QueryController,host,()=>{},new SerialSaves(),()=>new Date(2026,10,23,12),focusedNote);
  view.config={get:(key:string)=>settings[key],getAsPropertyId:()=>null,set:(key:string,value:unknown)=>{settings[key]=structuredClone(value);view.onDataUpdated();}} as unknown as BasesViewConfig;
  view.data={data:records.map(record=>({file:record.file,getValue:(property:string)=>{
    if(property==='note.status')return mode==='scalar'?record.status:mode==='list'?new ListValue([record.status]):new ListValue([new ListValue([record.status]),new NumberValue(5)]);
    const value=record.fm[property.slice(5) as keyof typeof record.fm];return value?new StringValue(value):NullValue.value;
  }}))} as unknown as BasesQueryResult;
  const allEntries=view.data.data;
  view.onload();const calendar=(view as unknown as {calendar:Calendar}).calendar;
  const frame=()=>new Promise<void>(resolve=>doc.defaultView!.requestAnimationFrame(()=>doc.defaultView!.requestAnimationFrame(()=>resolve())));
  const originalNotes=JSON.stringify(records.map(record=>record.fm));
  return {view,host,settings,calendar,frame,
    async open(){host.querySelector<HTMLButtonElement>('.fc-eventColors-button')!.click();await frame();},
    selectDone(){
      const editor=doc.querySelector<HTMLElement>('.nosy-color-editor')!;
      [...editor.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='Source values…')!.click();
      const picker=FuzzySuggestModal.instances[FuzzySuggestModal.instances.length-1]! as unknown as {getItems():Literal[];onChooseItem(value:Literal):void;close():void};
      const items=picker.getItems(),done=items.find(item=>item.type==='link'&&item.value.includes('DONE'))!;
      picker.onChooseItem(done);picker.close();return items.length;
    },
    async save(){const editor=doc.querySelector<HTMLElement>('.nosy-color-editor')!;[...editor.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent==='Save')!.click();await frame();},
    async list(kind:'list'|'nested'){
      mode=kind;const link:Literal={type:'link',value:'[[DONE]]',sourcePath:paths[0]};
      const operand:Literal=kind==='list'?link:{type:'list',value:[{type:'list',value:[link]},{type:'number',value:5}]};
      settings[COLORS_KEY]=[{id:'list',property:'note.status',operator:kind==='list'?'contains':'=',operand,color:'#00aa00'}] satisfies ColorRule[];
      view.onDataUpdated();await frame();
    },
    async onlyLinks(enabled:boolean){view.data={data:enabled?allEntries.filter(entry=>entry.file.path!=='Text/Negative.md'):allEntries} as BasesQueryResult;view.onDataUpdated();await frame();},
    snapshot(){return {writes,notesUnchanged:JSON.stringify(records.map(record=>record.fm))===originalNotes,settings:JSON.stringify(settings),
      feedback:doc.querySelector('.nosy-color-editor .nosy-rule-feedback')?.textContent,
      containsDisabled:doc.querySelector<HTMLOptionElement>('.nosy-color-editor option[value="contains"]')?.disabled,
      events:calendar.getEvents().map(event=>({path:event.extendedProps.path,role:event.extendedProps.roleId,rolled:event.extendedProps.rolled,fill:event.backgroundColor,border:event.borderColor}))};},
    close(){view.unload();host.remove();}
  };
}
