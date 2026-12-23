import * as ReceiptImport from '../bill/receipt-import.js';
import * as Shopping from '../app/robisie/shopping.js';
import * as Completion from '../app/robisie/completion.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import * as PurchaseSettlement from '../app/robisie/purchase-settlement.js';
import * as PurchaseSettlementForm from '../app/robisie/purchase-settlement-form.js';
import * as C from '../app/robisie/core.js';
import * as BI from '../app/robisie/invoices.js';
import * as Auto from '../app/robisie/autosave.js';
import * as PDF from '../app/robisie/pdf.js';
import {changedFields} from '../app/robisie/api.js';
const source=await fs.readFile(new URL('../app/robisie/app.js',import.meta.url),'utf8');
async function open(db){
 const nodes=new Map(),events=new Map(),timers=[];let accept=true;
 const node=key=>{if(!nodes.has(key))nodes.set(key,{innerHTML:'',textContent:'',style:{},dataset:{},open:false,isConnected:true,querySelector:node,querySelectorAll:()=>[],focus(){},showModal(){this.open=true;},close(){this.open=false;},classList:{toggle(){}}});return nodes.get(key);};
 const api={finishProject:async row=>{assert.equal(row.revision,db.revision);db.finishCalls=(db.finishCalls||0)+1;db.payload.status='zakonczona';db.revision++;return structuredClone(db);},addProjectEarnings:async(row,amount,month)=>{assert.equal(row.revision,db.revision);db.earningsCalls=(db.earningsCalls||0)+1;db.earnings||={id:'earning',my_amount:amount,work_date:month===db.payload.handover.date.slice(0,7)?db.payload.handover.date:month+'-01'};return structuredClone(db.earnings);},moveProjectEarnings:async(row,entry,month)=>{assert.equal(row.id,db.id);assert.equal(entry.id,db.earnings.id);db.earnings.work_date=month+'-01';return structuredClone(db.earnings);},projectEarnings:async()=>structuredClone(db.earnings||null),stageInvoices:async()=>structuredClone(db.documents||[]),project:async()=>structuredClone(db),restoreSession:()=>null,getSession:()=>({user:{id:'test'}}),saveProject:async(row,payload)=>{
  assert.equal(row.revision,db.revision);const patch=changedFields(row.payload,payload),stored=structuredClone(db.payload);
  for(const key of patch.p_remove_keys)delete stored[key];Object.assign(stored,structuredClone(patch.p_fields));stored._undo=structuredClone(payload._undo);assert.deepEqual(stored,payload);
  if(db.payload.status==='zakonczona'&&stored.status!=='zakonczona'&&db.earnings){
   (db.earningsHistory??=[]).push({...db.earnings,reopened_at:'2026-11-05T23:00:00Z'});
   db.earnings=null;
  }
  db.payload=stored;db.revision++;return structuredClone(db);
 }};
 api.projectEarningsHistory=async()=>structuredClone(db.earningsHistory||[]);
 const context=vm.createContext({console,crypto,structuredClone,URL,FormData:class extends Map{constructor(fields){super(Object.entries(fields));}getAll(key){const value=this.get(key);return Array.isArray(value)?value:value?[value]:[];}},setTimeout(fn,ms){const timer=setTimeout(fn,ms);timers.push(timer);return timer;},clearTimeout,confirm:()=>accept,fetch:async()=>({ok:true,json:async()=>[]}),window:{location:{href:'https://test.local/app/robisie/'},scrollY:0,scrollTo(){},addEventListener(){}},document:{body:{style:{}},documentElement:{style:{}},querySelector:node,querySelectorAll:()=>[],addEventListener(type,fn){events.set(type,fn);}}});
 const mod=new vm.SourceTextModule(source+`\nexport {receiptDialog};export const data=()=>selected;export function setup(row){all=[structuredClone(row)];selected=structuredClone(row);config={revision:1,payload:{catalog:[],company:{}}};configBaseline=structuredClone(config);view='payments';projectDirty=settingsDirty=dirty=false;render();}`,{context});
 await mod.link(spec=>{const values=spec.includes('receipt-import.js')?ReceiptImport:spec.includes('shopping.js')?Shopping:spec.includes('completion.js')?Completion:spec.includes('purchase-settlement-form')?PurchaseSettlementForm:spec.includes('purchase-settlement')?PurchaseSettlement:spec.includes('invoices')?BI:spec.includes('autosave')?Auto:spec.includes('core')?C:spec.includes('pdf')?PDF:api;return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value]of Object.entries(values))this.setExport(key,value);},{context});});
 await mod.evaluate();await new Promise(resolve=>setImmediate(resolve));mod.namespace.setup(db);
 return {app:mod.namespace,node,accept(value){accept=value;},async click(action,id,extra={}){await events.get('click')({preventDefault(){},target:{closest:()=>({dataset:{action,id,...extra},isConnected:true})}});},async submit(fields){await node('#modal-form').onsubmit({preventDefault(){},target:fields});},close(){timers.forEach(clearTimeout);}};
}
const fixture=()=>{const payload=C.newProject('Test','Test');payload.receipts=[{id:'a',kind:'materials',date:'2026-10-12',amount:1000,note:'Zaliczka'}];payload.purchases=[{id:'p',amount:4725.65,charge:4725.65,paid:false,paidAmount:0}];return {id:'p',contract_number:'UUR',revision:1,payload};};

test('handover shows the previous earning after reopening the investment',async()=>{
 const row=fixture();row.payload.status='zakonczona';row.earnings={id:'earning',my_amount:5000,work_date:'2026-11-01'};
 const ui=await open(row);
 try{
  await ui.click('nav',null,{view:'handover'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(ui.node('#app').innerHTML,/Wpis w Moich zarobkach/);
  await ui.click('reopen');
  const html=ui.node('#app').innerHTML;
  assert.match(html,/Historia zarobku/);
  assert.match(html,/2026-11-01/);
  assert.ok(html.includes(C.money(5000)));
  assert.equal(row.earnings,null);
 }finally{ui.close();}
});

test('completion shows separate balances and counts invoice-linked receipts only once',()=>{
 const p=C.newProject('A','B');p.works=[{id:'w',qty:1,price:1000,done:true},{id:'u',qty:1,price:600,done:false}];p.workDiscount=10;p.workCredit=50;
 p.purchases=[{id:'p',amount:500,charge:500,paidAmount:0}];
 p.receipts=[{id:'m',kind:'materials',amount:600},{id:'w',kind:'work',amount:200}];
 p.invoiceSettlements=[{id:'fv',number:'FV',total:600,allocations:[],existingReceipts:[{id:'m',kind:'materials',amount:600}]}];
 const s=Completion.summary(p);assert.equal(s.workCost,850);assert.equal(s.workReceived,200);assert.equal(s.materialReceived,600);assert.equal(s.materialBalance,-100);assert.equal(s.due,650);assert.equal(s.refund,100);assert.equal(s.unallocated,500);assert.equal(s.unfinished,1);
 const html=Completion.markup({...p,name:'<script>'},[{id:'a',number:'FV',status:'issued',payload:{currency:'PLN',lines:[{qty:'1',price:'600'}]}}]);assert.match(html,/Materiały/);assert.match(html,/Robocizna/);assert.match(html,/completion-invoice-link/);assert.doesNotMatch(html,/<script>/);
});
test('unpaid purchase documents are fully included, while invoices alone never count as received money',()=>{
 const p=C.newProject('A','B');p.purchases=[{id:'p',amount:640.52,charge:640.52,paid:false}];
 const s=Completion.summary(p);assert.equal(s.materialCost,640.52);assert.equal(s.materialReceived,0);assert.equal(s.due,640.52);assert.equal(Completion.status(p),'Do rozliczenia');
});
test('fully allocated receipt settles materials without adding a second inflow; fractional cents stay exact',()=>{
 const p=C.newProject('A','B');p.purchases=[{id:'p',amount:.3,charge:.3,paidAmount:0,receiptPayments:{a:.1,b:.2}}];p.receipts=[{id:'a',kind:'materials',amount:.1},{id:'b',kind:'materials',amount:.2}];
 const s=Completion.summary(p);assert.equal(s.materialReceived,.3);assert.equal(s.due,0);assert.equal(s.unallocated,0);assert.equal(s.open,false);assert.equal(Completion.status(p),'Rozliczona');
});
test('completion cancellation preserves status; confirmation closes without earnings; earnings are an explicit next step',async()=>{
 const db=fixture();db.payload.handover={date:'2026-10-22',accepted:true};db.payload.works=[{id:'w',qty:1,price:1000,done:true}];const ui=await open(db);
 try{
  await ui.click('nav',undefined,{view:'handover'});await ui.click('finish');assert.equal(db.payload.status,'przygotowanie');assert.match(ui.node('#dialog').innerHTML,/Zamknięcie inwestycji/);assert.match(ui.node('#dialog').innerHTML,/Do przypisania do zakupów/);
  ui.accept(false);await ui.submit({completionDate:'2026-10-22',completionAccepted:'on'});assert.equal(db.finishCalls,undefined);assert.equal(db.earnings,undefined);
  ui.accept(true);await ui.submit({completionDate:'2026-10-22',completionAccepted:'on'});assert.equal(db.payload.status,'zakonczona');assert.equal(db.finishCalls,1);assert.equal(db.earnings,undefined);assert.match(ui.node('#app').innerHTML,/Dodaj do moich zarobków/);assert.match(ui.node('#app').innerHTML,/Do rozliczenia/);
  assert.match(ui.node('#dialog').innerHTML,/Dodać robociznę do Moich zarobków/);assert.match(ui.node('#dialog').innerHTML,/value="1000.00"/);assert.match(ui.node('#dialog').innerHTML,/value="2026" selected/);assert.match(ui.node('#dialog').innerHTML,/value="10" selected/);assert.match(ui.node('#dialog').innerHTML,/Pomiń/);await ui.submit({earningsAmount:'950.50',earningsYear:'2026',earningsMonth:'09'});assert.equal(db.earnings.my_amount,950.5);assert.equal(db.earnings.work_date,'2026-09-01');assert.equal(db.payload.handover.date,'2026-10-22');assert.equal(db.earningsCalls,1);assert.match(ui.node('#app').innerHTML,/Zobacz w moich zarobkach/);
  await ui.click('earnings-add');assert.equal(db.earningsCalls,1);
  await ui.click('earnings-period-edit');assert.match(ui.node('#dialog').innerHTML,/Zmień miesiąc zarobku/);await ui.submit({earningsYear:'2025',earningsMonth:'12'});assert.equal(db.earnings.work_date,'2025-12-01');assert.equal(db.earnings.my_amount,950.5);assert.equal(db.earningsCalls,1);assert.match(ui.node('#app').innerHTML,/2025-12/);
 }finally{ui.close();}
});
test('quick work payment returns to a refreshed closeout and never duplicates on closing',async()=>{
 const db=fixture();db.payload.purchases=[];db.payload.receipts=[];db.payload.works=[{id:'w',qty:1,price:1000,done:true}];const ui=await open(db);
 try{
  await ui.click('nav',undefined,{view:'handover'});await ui.click('finish');await ui.click('completion-work-paid');assert.match(ui.node('#dialog').innerHTML,/Potwierdź otrzymanie wpłaty/);
  await ui.submit({date:'2026-10-22'});assert.equal(db.payload.receipts.length,1);assert.equal(db.payload.receipts[0].amount,1000);assert.equal(Completion.summary(db.payload).due,0);assert.match(ui.node('#dialog').innerHTML,/Zamknięcie inwestycji/);
  await ui.submit({completionDate:'2026-10-22',completionAccepted:'on'});assert.equal(db.payload.receipts.length,1);assert.equal(db.payload.status,'zakonczona');assert.equal(db.earnings,undefined);
 }finally{ui.close();}
});
test('bulk material allocation from closeout uses the existing advance and returns to updated summary',async()=>{
 const db=fixture();db.payload.purchases[0].amount=1000;db.payload.purchases[0].charge=1000;const ui=await open(db);
 try{
  await ui.click('finish');await ui.click('completion-purchases');ui.node('#bulk-existing-0').value='1000';ui.node('#bulk-select-available').onclick();await ui.submit({});
  assert.equal(db.payload.receipts.length,1);assert.equal(db.payload.purchases[0].receiptPayments.a,1000);assert.equal(Completion.summary(db.payload).open,false);assert.match(ui.node('#dialog').innerHTML,/Zamknięcie inwestycji/);
 }finally{ui.close();}
});
test('server-side revision conflicts leave the completion open without creating earnings',async()=>{
 const db=fixture(),ui=await open(db);try{
  await ui.click('finish');db.revision++;await ui.submit({completionDate:'2026-10-22',completionAccepted:'on'});assert.notEqual(db.payload.status,'zakonczona');assert.equal(db.earnings,undefined);assert.equal(ui.node('#dialog').open,true);
 }finally{ui.close();}
});

const sale=(id,value)=>({id,number:id,status:'issued',payload:{currency:'PLN',issueDate:'2026-10-20',lines:[{qty:'1',price:String(value)}]}});
const splitFixture=()=>{
 const p=C.newProject('Inwestycja','Inwestor');p.works=[{id:'w',qty:1,price:1000,done:true}];
 p.purchases=[640.52,364.92,81.4,1171.13,2398,45].map((v,i)=>({id:'p'+i,date:'2026-10-'+String(i+1).padStart(2,'0'),amount:v,charge:v,paid:false,paidAmount:0}));
 p.receipts=[{id:'a',kind:'materials',amount:1000,date:'2026-10-12'},{id:'b',kind:'materials',amount:1900,date:'2026-10-06'},{id:'c',kind:'materials',amount:1765.65,date:'2026-10-20'}];
 p.purchases[0].receiptPayments={a:367.65,b:272.87};p.purchases[1].receiptPayments={b:364.92};p.purchases[2].receiptPayments={b:81.4};p.purchases[3].receiptPayments={b:1171.13};p.purchases[4].receiptPayments={a:632.35,c:1765.65};
 p.invoiceSettlements=[{id:'A1',number:'A1',total:1765.65,allocations:[],existingReceipts:[{id:'c',kind:'materials',amount:1765.65}]},{id:'A2',number:'A2',total:2900,allocations:[],existingReceipts:[{id:'a',kind:'materials',amount:1000},{id:'b',kind:'materials',amount:1900}]}];
 return {project:p,documents:[sale('A1',1765.65),sale('A2',2900)]};
};
test('two paid invoices expose actual purchase allocation and the unused 9.68 rather than reporting both fully allocated',()=>{
 const {project,documents}=splitFixture(),rows=Completion.invoiceSummaries(project,documents);
 assert.deepEqual(rows.map(r=>[r.number,r.received,r.materials,r.work,r.available,r.remaining,r.unpaid]),[['A1',1765.65,1765.65,0,0,0,0],['A2',2900,2890.32,0,9.68,9.68,0]]);
 const html=Completion.markup(project,documents);assert.match(html,/Pozostało do rozliczenia/);assert.match(html,/Otrzymane, jeszcze niewykorzystane/);assert.match(html,/Uregulowano całość/);
});
test('settle all uses existing 9.68, records only 35.32 of new materials plus work, and is idempotent',()=>{
 const {project,documents}=splitFixture(),saved=JSON.stringify(project),result=Completion.settleAll(project,documents,'2026-10-22');
 assert.equal(JSON.stringify(project),saved);assert.equal(result.newMoney,1035.32);assert.equal(result.allocated,45);assert.equal(result.after.due,0);assert.equal(result.after.unallocated,0);assert.equal(result.after.open,false);
 assert.deepEqual(result.invoices.map(r=>r.remaining),[0,0]);assert.equal(result.project.receipts.length,5);assert.equal(BI.paid(result.project.invoiceSettlements[1]),2900);
 const again=Completion.settleAll(result.project,documents,'2026-10-22');assert.equal(again.newMoney,0);assert.equal(again.project.receipts.length,5);assert.deepEqual(again.project,result.project);
});
test('missing money is split across unpaid invoice balances and purposes without doubling an earlier receipt',()=>{
 const p=C.newProject('A','B');p.purchases=[{id:'p',amount:300,charge:300,paidAmount:0}];p.works=[{id:'w',qty:1,price:500,done:true}];p.receipts=[{id:'old',kind:'materials',amount:100,date:'2026-10-01'}];
 p.invoiceSettlements=[{id:'FV',number:'FV',total:600,allocations:[],existingReceipts:[{id:'old',kind:'materials',amount:100}]}];
 const result=Completion.settleAll(p,[sale('FV',600)],'2026-10-22');assert.equal(result.newMoney,700);assert.equal(result.after.open,false);assert.equal(BI.paid(result.project.invoiceSettlements[0]),600);
 assert.deepEqual(result.additions.map(r=>[r.kind,r.amount,r.number]),[['materials',200,'FV'],['work',300,'FV'],['work',200,'Wpłata bez faktury']]);assert.equal(result.project.receipts[0].date,'2026-10-01');
 const rows=Completion.invoiceSummaries(result.project,[sale('FV',600)]);assert.equal(rows[0].materials,300);assert.equal(rows[0].work,300);assert.equal(rows[0].remaining,0);
});
test('unpaid invoice amount and available already-received money are separate',()=>{
 const p=C.newProject('A','B');p.receipts=[{id:'a',kind:'materials',amount:100}];p.invoiceSettlements=[{id:'FV',total:500,allocations:[],existingReceipts:[{id:'a',kind:'materials',amount:100}]}];
 const row=Completion.invoiceSummaries(p,[sale('FV',500)])[0];assert.equal(row.remaining,500);assert.equal(row.unpaid,400);assert.equal(row.available,0);assert.equal(row.materials,0);
});
test('invoice pools and legacy paid allocations remain intact, refunds are not silently marked returned',()=>{
 const p=C.newProject('A','B');p.purchases=[{id:'p',amount:100,charge:100,paidAmount:0}];p.invoiceSettlements=[{id:'FV',number:'FV',total:150,date:'2026-10-01',allocations:[{key:'materials:advance',kind:'materials',id:'advance',amount:150,paid:150}],existingReceipts:[]}];
 const result=Completion.settleAll(p,[sale('FV',150)],'2026-10-22');assert.equal(result.newMoney,0);assert.equal(result.after.refund,50);assert.equal(result.after.open,true);assert.equal(C.purchaseTotals(result.project).advances,150);assert.equal(result.invoices[0].remaining,50);
 assert.throws(()=>Completion.settleAll(p,[sale('FV',150)],'2026-02-30'),/prawidłową datę/);
});
test('one-button preview needs confirmation for new money and returns to updated closure after one save',async()=>{
 const f=splitFixture(),db={id:'p',contract_number:'UUR',revision:1,payload:f.project,documents:f.documents},ui=await open(db);try{
  await ui.click('finish');await ui.click('completion-settle-all');assert.match(ui.node('#dialog').innerHTML,/confirmSettlementMoney/);assert.equal(db.payload.receipts.length,3);
  await ui.submit({fullSettlementDate:'2026-10-22'});assert.equal(db.payload.receipts.length,3);assert.equal(db.revision,1);
  await ui.submit({fullSettlementDate:'2026-10-22',confirmSettlementMoney:'on'});assert.equal(db.revision,2);assert.equal(db.payload.receipts.length,5);assert.equal(Completion.summary(db.payload).open,false);assert.match(ui.node('#dialog').innerHTML,/Zamknięcie inwestycji/);assert.equal(db.finishCalls,undefined);assert.equal(db.earnings,undefined);
 }finally{ui.close();}
});
test('guided settlement returns to current balances after allocating earlier money, without finishing',async()=>{
 const db=fixture();db.payload.purchases[0].amount=1000;db.payload.purchases[0].charge=1000;const ui=await open(db);
 try{
  await ui.click('settlement-open');assert.match(ui.node('#dialog').innerHTML,/1\. Sprawdź wpływy/);assert.match(ui.node('#dialog').innerHTML,/2\. Rozlicz zakupy/);assert.match(ui.node('#dialog').innerHTML,/3\. Rozlicz wykonaną robociznę/);
  await ui.click('settlement-purchases');ui.node('#bulk-existing-0').value='1000';ui.node('#bulk-select-available').onclick();await ui.submit({});
  assert.equal(db.payload.purchases[0].receiptPayments.a,1000);assert.match(ui.node('#dialog').innerHTML,/Rozlicz inwestycję/);assert.equal(db.payload.status,'przygotowanie');
 }finally{ui.close();}
});

test('zero settlement closes shortages and overpayments without fabricating receipts, and reopens after changes',()=>{
 const p=fixture().payload;p.works=[{id:'w',qty:1,price:200,done:true}];p.receipts.push({id:'extra',kind:'work',amount:350});
 const original=structuredClone(p),before=Completion.summary(p);assert.ok(before.due>0);assert.equal(before.refund,150);
 const next=Completion.zeroSettlement(p,'2026-12-05'),s=Completion.summary(next);
 assert.equal(s.due,0);assert.equal(s.refund,0);assert.equal(s.unallocated,0);assert.equal(s.open,false);assert.equal(s.zeroed,true);
 assert.equal(C.totals(next).remaining,0);assert.equal(C.totals(next).workRemaining,0);assert.equal(C.totals(next).paid,350);
 assert.deepEqual(next.receipts,original.receipts);assert.deepEqual(next.purchases,original.purchases);assert.deepEqual(p,original);
 assert.equal(next.zeroSettlement.materialAdjustment,-3725.65);assert.equal(next.zeroSettlement.workAdjustment,150);
 assert.deepEqual(Completion.zeroSettlement(next),next);assert.deepEqual(Completion.undoZeroSettlement(next),p);
 assert.match(Completion.markup(next),/Cofnij rozliczenie na 0/);assert.match(Completion.markup(next),/nie jest wpłatą/);
 next.receipts.push({id:'later',kind:'work',amount:1});assert.equal(Completion.summary(next).open,true);assert.equal(Completion.summary(next).stale,true);
});

test('zero settlement is saved in one revision and can be undone in completion view',async()=>{
 const db=fixture();db.payload.status='zakonczona';const original=structuredClone(db.payload.receipts),ui=await open(db);
 try{
  await ui.click('completion-review');assert.match(ui.node('#dialog').innerHTML,/Rozlicz na 0/);
  ui.accept(false);await ui.click('completion-zero');assert.equal(db.revision,1);
  ui.accept(true);await ui.click('completion-zero');assert.equal(db.revision,2);assert.equal(Completion.summary(db.payload).open,false);
  assert.deepEqual(db.payload.receipts,original);assert.match(ui.node('#dialog').innerHTML,/Cofnij rozliczenie na 0/);
  await ui.click('completion-zero-undo');assert.equal(db.revision,3);assert.equal(Completion.summary(db.payload).open,true);assert.deepEqual(db.payload.receipts,original);
 }finally{ui.close();}
});

