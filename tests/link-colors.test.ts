import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LinkValue, ListValue, NumberValue, StringValue, Value, type BasesEntry } from 'obsidian';
import { compileColors, nativeLiteral, ruleFeedback, matchesColor, readColorRules, valueSuggestions, supportsContains, type ColorRule } from '../src/colors';
import { ColorComparison } from '../src/color-comparison';
import { linkVault } from './link-vault-fixture';

test('regression: a saved DONE link rule counts and fills notes from every originating folder',()=>{
  const {app,files}=linkVault(['States/DONE.md','Alpha/First.md','Beta/Second.md','Gamma/Third.md']);
  const rule:ColorRule={id:'done',property:'note.status',operator:'=',operand:{type:'link',value:'[[DONE]]',sourcePath:'Alpha/First.md'},color:'#00aa00'};
  const operand=nativeLiteral(app,rule.operand!);
  const entries=files.slice(1).map(file=>({file,getValue:()=>LinkValue.parseFromString(app,'[[DONE]]',file.path)!})) as unknown as BasesEntry[];
  assert.equal(entries.filter(entry=>Value.equals(entry.getValue('note.status'),operand)).length,1,'native strict identity must reproduce the origin-path fault');
  assert.match(ruleFeedback(app,entries,rule),/^3 of 3 source notes/);
  assert.deepEqual(entries.map(compileColors([rule],app)),['#00aa00','#00aa00','#00aa00']);
});

const fixture=()=>linkVault(['States/DONE.md','States/OTHER.md','A/DONE.md','B/DONE.md','A/one.md','B/two.md','Else/three.md']);
test('faithful double retains context and aliases in strict equality and native unresolved loose fallback',()=>{
  const {app}=fixture();
  const a=LinkValue.parseFromString(app,'[[States/DONE|Finished]]','A/one.md')!;
  const b=LinkValue.parseFromString(app,'[[States/DONE|Done]]','B/two.md')!;
  assert.equal(Value.equals(a,b),false);assert.equal(Value.looseEquals(a,b),true);
  assert.equal(Value.looseEquals(LinkValue.parseFromString(app,'[[Missing]]','A/one.md'),LinkValue.parseFromString(app,'[[Missing]]','B/two.md')),true,'the native unresolved fallback must be modeled, not silently improved by the double');
});
test('target equality preserves native contexts for aliases, full and relative spellings, including formula-origin links',()=>{
  const {app}=fixture(),compare=new ColorComparison(app);
  const target=nativeLiteral(app,{type:'link',value:'[[States/DONE]]',sourcePath:'Else/three.md'});
  for(const [text,origin]of [['[[States/DONE|Ready]]','A/one.md'],['[[../States/DONE]]','A/one.md'],['[[States/DONE.md]]','B/two.md'],['[[/States/DONE]]','Else/three.md']]){
    const value=LinkValue.parseFromString(app,text!,origin!)!;
    assert.equal(compare.equal(value,target,'unrelated/formula-row.md'),true,text);
  }
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[States/OTHER]]','A/one.md'),target,'A/one.md'),false);
});
test('duplicate basenames resolve locally or by explicit path; suffix ambiguity and unresolved links never guess',()=>{
  const {app}=fixture(),compare=new ColorComparison(app);
  const target=nativeLiteral(app,{type:'link',value:'[[DONE]]',sourcePath:'A/one.md'});
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[DONE]]','A/other.md'),target,'A/other.md'),true);
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[DONE]]','B/two.md'),target,'B/two.md'),false);
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[DONE]]','Else/three.md'),target,'Else/three.md'),false,'native best-match ties are not target certainty');
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[A/DONE]]','Else/three.md'),target,'Else/three.md'),true);
  const missing=nativeLiteral(app,{type:'link',value:'[[Missing]]',sourcePath:'A/one.md'});
  assert.equal(compare.equal(missing,missing,'A/one.md'),false);
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[Missing]]','B/two.md'),missing,'B/two.md'),false);
  const upper=linkVault(['A/DONE.MD','B/DONE.md','Else/Task.md']),upperCompare=new ColorComparison(upper.app);
  assert.equal(upperCompare.equal(LinkValue.parseFromString(upper.app,'[[DONE]]','Else/Task.md'),nativeLiteral(upper.app,{type:'link',value:'[[A/DONE.MD]]'}),'Else/Task.md'),false,'case-varied extensions must not hide an ambiguous basename');
});
test('heading and block subtargets remain distinct with native link case behavior',()=>{
  const {app}=fixture(),compare=new ColorComparison(app);
  const target=nativeLiteral(app,{type:'link',value:'[[States/DONE#Overview|Finish]]',sourcePath:'A/one.md'});
  for(const text of ['[[../States/DONE#Overview]]','[[States/DONE.md#overview|Alias]]'])assert.equal(compare.equal(LinkValue.parseFromString(app,text,'B/two.md'),target,'B/two.md'),true);
  for(const text of ['[[States/DONE]]','[[States/DONE#Other]]','[[States/DONE#^Overview]]'])assert.equal(compare.equal(LinkValue.parseFromString(app,text,'B/two.md'),target,'B/two.md'),false);
  const block=nativeLiteral(app,{type:'link',value:'[[States/DONE#^item]]'});
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[States/DONE#^other]]','A/one.md'),block,'A/one.md'),false);
  assert.equal(compare.equal(LinkValue.parseFromString(app,'[[../States/DONE#^item|Block]]','A/one.md'),block,'A/one.md'),true);
});
test('nested whole-list equality is ordered and typed; membership uses the same target-aware comparison',()=>{
  const {app}=fixture(),compare=new ColorComparison(app);
  const nested=nativeLiteral(app,{type:'list',value:[{type:'link',value:'[[States/DONE|Done]]',sourcePath:'A/one.md'},{type:'list',value:[{type:'number',value:5},{type:'text',value:'DONE'}]}]});
  const value=new ListValue([LinkValue.parseFromString(app,'[[../States/DONE]]','B/two.md')!,new ListValue([new NumberValue(5),new StringValue('DONE')])]);
  assert.equal(compare.equal(value,nested,'B/two.md'),true);
  assert.equal(compare.matches(new ListValue([value]),nested,'contains','B/two.md'),true);
  assert.equal(compare.equal(new ListValue([value.get(1),value.get(0)]),nested,'B/two.md'),false);
  assert.equal(compare.equal(new ListValue([value.get(0),new ListValue([new StringValue('5'),new StringValue('DONE')])]),nested,'B/two.md'),false);
  assert.equal(compare.equal(new ListValue([value.get(0)]),value.get(0),'B/two.md'),false);
});
test('loose comparison is called only with two explicit links; strict scalar types and text substrings remain',()=>{
  const {app}=fixture(),original=Value.looseEquals;let calls=0;
  Value.looseEquals=(a,b)=>{assert.ok(a instanceof LinkValue&&b instanceof LinkValue);calls++;return original(a,b);};
  try{
    const operand=nativeLiteral(app,{type:'link',value:'[[States/DONE]]'});
    assert.equal(matchesColor(LinkValue.parseFromString(app,'[[States/DONE]]','A/one.md'),operand,'='),true);
    assert.equal(matchesColor(new StringValue('[[States/DONE]]'),operand,'='),false);
    assert.equal(matchesColor(new NumberValue(5),new StringValue('5'),'='),false);
    assert.equal(matchesColor(new StringValue('Waiting'),new StringValue('ait'),'contains'),true);
    assert.equal(matchesColor(new StringValue('Waiting'),new StringValue('wait'),'contains'),false);assert.ok(calls>0);
  }finally{Value.looseEquals=original;}
});
test('resolved suggestions deduplicate aliases and origins but retain a roundtrippable context',()=>{
  const {app,files}=linkVault(['States/DONE.md','States/OTHER.md','A/one.md','B/two.md','C/three.md']);
  const entries=files.slice(2).map((file,i)=>({file,getValue:()=>LinkValue.parseFromString(app,i===0?'[[States/DONE|Ready]]':i===1?'[[../States/DONE]]':'[[States/OTHER]]',file.path)!})) as unknown as BasesEntry[];
  const suggestions=valueSuggestions(app,entries,'note.status');assert.equal(suggestions.length,2);
  assert.equal(suggestions[0]?.type==='link'&&suggestions[0].sourcePath,'A/one.md');
  const rule:ColorRule={id:'done',property:'note.status',operator:'=',operand:suggestions[0]!,color:'#00aa00'};
  const saved=JSON.parse(JSON.stringify(rule));assert.deepEqual(readColorRules([saved],app).rules,[saved]);
  assert.match(ruleFeedback(app,entries,rule),/^2 of 3/);
  assert.deepEqual(entries.map(compileColors([rule,{...rule,id:'fallback',operand:{type:'link',value:'[[States/OTHER]]'},color:'#0000aa'}],app)),['#00aa00','#00aa00','#0000aa']);
  assert.equal(supportsContains(entries,'note.status'),false);assert.match(ruleFeedback(app,entries,rule),/use =.*Contains is unavailable/);
});
test('1498 synthetic source notes count once each and produce one equivalent DONE suggestion',()=>{
  const paths=Array.from({length:1498},(_,i)=>`Folder${i}/Task.md`),{app,files}=linkVault(['States/DONE.md',...paths]);
  const entries=files.slice(1).map(file=>{const link=LinkValue.parseFromString(app,'[[DONE]]',file.path)!;return {file,getValue:()=>link};}) as unknown as BasesEntry[];
  const rule:ColorRule={id:'done',property:'note.status',operator:'=',operand:{type:'link',value:'[[DONE]]',sourcePath:paths[0]},color:'#00aa00'};
  assert.match(ruleFeedback(app,entries,rule),/^1498 of 1498 source notes/);
  const color=compileColors([rule],app);
  assert.equal(valueSuggestions(app,entries,'note.status').length,1);assert.equal(entries.filter(entry=>color(entry)==='#00aa00').length,1498);
});
test('foreign formula-origin suggestions use a proved canonical target when the row context cannot roundtrip',()=>{
  const {app,files}=linkVault(['Origin/States/DONE.md','Origin/Sub/Task.md','Else/Row.md']);
  const value=LinkValue.parseFromString(app,'[[../States/DONE|Finished]]','Origin/Sub/Task.md')!;
  const entries=[{file:files[2],getValue:()=>value}] as unknown as BasesEntry[];
  const suggestions=valueSuggestions(app,entries,'formula.status');assert.equal(suggestions.length,1);
  assert.deepEqual(suggestions[0],{type:'link',value:'[[Origin/States/DONE.md|Finished]]',sourcePath:''});
  assert.equal(new ColorComparison(app).equal(value,nativeLiteral(app,suggestions[0]!),files[2]!.path),true);
});
