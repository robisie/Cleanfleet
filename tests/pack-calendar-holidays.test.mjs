import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../pack/calendar-view.js',import.meta.url),'utf8');
function harness(){
  const nodes=new Map();
  const document={
    getElementById(id){if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:'',classList:{add(){},remove(){}}});return nodes.get(id)},
    querySelectorAll(){return []}
  };
  const ctx=vm.createContext({window:{cfIsAdmin:()=>true},document,Date,setTimeout,console});
  vm.runInContext(source.replace('load(true);','window.test={polishHoliday,dayOffClass,holidayHtml,renderMonth,renderWeek,renderDay,setCursor(d){cursor=d}};'),ctx);
  return {...ctx.window.test,nodes};
}
const date=(y,m,d)=>new Date(y,m-1,d,12);
test('Polish public holidays include Wigilia from 2025 and movable feasts across years',()=>{
  const h=harness();
  const cases=[[2024,12,24,''],[2025,12,24,'Wigilia'],[2026,1,6,'Trzech Króli'],[2026,4,5,'Wielkanoc'],[2026,4,6,'Poniedziałek Wielkanocny'],[2026,5,24,'Zielone Świątki'],[2026,6,4,'Boże Ciało'],[2027,3,28,'Wielkanoc'],[2027,3,29,'Poniedziałek Wielkanocny'],[2027,5,16,'Zielone Świątki'],[2027,5,27,'Boże Ciało']];
  for(const [y,m,d,name] of cases){const actual=h.polishHoliday(date(y,m,d));if(name)assert.ok(actual.includes(name),actual);else assert.equal(actual,'')}
  for(const y of [2025,2026,2027,2028]){
    const holidays=[];
    for(let d=date(y,1,1);d.getFullYear()===y;d=date(y,d.getMonth()+1,d.getDate()+1)){const name=h.polishHoliday(d);if(name)holidays.push(name)}
    assert.equal(holidays.length,14);
  }
  assert.equal(h.dayOffClass(date(2026,12,20)),'day-off');
  assert.equal(h.dayOffClass(date(2026,12,19)),'');
  assert.equal(h.dayOffClass(date(2026,12,24)),'day-off');
});
test('all views render holidays separately, preserving business entries and no draggable holiday',()=>{
  const h=harness();
  h.setCursor(date(2026,12,24));
  const events=[{kind:'wash',date:'2026-12-24',id:'w',title:'TEST',sub:'Firma'}];
  for(const render of [h.renderMonth,h.renderWeek,h.renderDay]){
    render(events);
    const html=h.nodes.get('calendarBody').innerHTML;
    assert.match(html,/class="holiday-event"[^>]*>.*?Wigilia/);
    assert.match(html,/class="event wash"[^>]*data-id="w" draggable="true"/);
    assert.doesNotMatch(html,/class="holiday-event"[^>]*(?:data-id|draggable)/);
    assert.match(html,/day-off/);
  }
  assert.equal(h.holidayHtml(date(2026,12,23)),'');
});
