import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Window} from 'happy-dom';
import {PGlite} from '@electric-sql/pglite';
import vm from 'node:vm';
import * as C from '../bill/core.js';
import * as Groups from '../bill/invoice-groups.js';
import * as Payment from '../bill/payment-status.js';
import * as Settlement from '../bill/invoice-settlement.js';
import * as Demand from '../bill/payment-demand.js';
import * as Service from '../supabase/functions/cleanfleet-bill/fleet-batch.js';
import * as UI from '../bill/fleet-batch.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const wash=(n,overrides={})=>({id:id(n),company_id:id(90),plate:'TEST'+n,billing_company_id:id(91),approved:true,paid:false,wash_date:'2026-12-30',cost:200,currency:'PLN',performed_by:'Michał',wash_base_cost:170,additional_services:[{name:'Ozonowanie',price:30}],...overrides});
const payer=(n=91)=>({id:id(n),company_id:id(90),name:'Spółka '+n,tax_id:'5260250995',address:'Testowa 1, 00-001 Warszawa',active:true,currency:'PLN'});
function payload(rows=[wash(1),wash(2,{wash_date:'2026-11-20'}),wash(3,{billing_company_id:id(92),performed_by:'Inna osoba'})]){
 return Service.batchPayload(Service.classifyWashes(rows,rows.map(w=>({plate:w.plate,billing_company_id:w.billing_company_id})),[payer(),payer(92)],new Map()));
}
test('preflight uses wash IDs, excludes invoices and reserved drafts first, and reads current vehicle payers',()=>{
 const rows=[wash(1),wash(2,{plate:'TEST1'}),wash(3),wash(4),wash(5,{billing_company_id:null}),wash(6,{approved:false}),wash(7,{paid:true})];
 const vehicles=rows.map(w=>({plate:w.plate,billing_company_id:w.billing_company_id}));
 const result=Service.classifyWashes(rows,vehicles,[payer()],new Map([[id(1),{id:id(70),number:'A1/12/2026'}],[id(3),{id:id(71),number:null}]]));
 assert.deepEqual(result.map(r=>r.reason),['invoiced',null,'draft',null,'missing-company','ineligible','ineligible']);
 const batch=Service.batchPayload(result);assert.deepEqual(batch.groups[0].selected,[id(2),id(4)]);assert.equal(batch.excluded.length,5);
 const changed=Service.classifyWashes([wash(8)],[{plate:'TEST8',billing_company_id:id(92)}],[payer(),payer(92)],new Map());
 assert.equal(changed[0].reason,'changed');
 assert.equal(Service.classifyWashes([wash(8)],[],[payer()],new Map())[0].reason,'missing-company');
});
test('review groups by payer across months and performers, preserves exclusions, and does not trust input snapshots',()=>{
 const before=payload();assert.equal(before.groups.length,2);assert.equal(before.groups[0].rows.length,2);
 const input=structuredClone(before);input.groups[0].selected=[id(1)];input.groups[0].decision='included';input.groups[1].decision='skipped';input.phase='ready';input.cursor=2;
 input.groups[0].rows[0].cost=999;
 const saved=Service.reviewUpdate(before,input);assert.equal(saved.phase,'ready');assert.deepEqual(saved.groups[0].selected,[id(1)]);assert.equal(saved.groups[0].rows.find(r=>r.id===id(1)).cost,200);
 assert.equal(UI.groupTotal(saved.groups[0]),20000);assert.equal(UI.groupLines(saved.groups[0]),2);
 assert.throws(()=>Service.reviewUpdate(saved,input),/przekazana/);
 const malicious=structuredClone(input);malicious.groups[0].selected=[id(3)];assert.throws(()=>Service.reviewUpdate(before,malicious),/wybór/);
 const incomplete=structuredClone(input);incomplete.groups[1].decision='pending';assert.throws(()=>Service.reviewUpdate(before,incomplete),/każdą spółkę/);
 const many=payload(Array.from({length:101},(_,i)=>wash(i+1)));many.groups[0].decision='included';assert.throws(()=>Service.reviewUpdate(many,many),/200 pozycji/);
});
test('queue finishes only numbered invoices, keeps skipped drafts resumable, and escapes names',()=>{
 const p=payload();for(const g of p.groups)g.decision='included';p.phase='ready';p.groups[0].name='<img src=x onerror=alert(1)>';
 const batch={id:id(95),payload:p,invoices:[{id:p.groups[0].invoiceId,status:'draft',number:null}]};
 assert.equal(UI.pendingGroups(batch).length,2);batch.invoices[0].number='A1/01/2027';assert.equal(UI.pendingGroups(batch).length,1);
 batch.payload.groups[1].billSkipped=true;assert.equal(UI.pendingGroups(batch).length,0);
 const html=UI.queueHtml(batch);assert.ok(!html.includes('<img src=x'));assert.match(html,/&lt;img/);assert.match(html,/Przywróć spółkę/);
});
test('CleanFleet review saves selections, skips a payer, survives close/resume and passes only a ready queue to BILL',async()=>{
 const window=new Window({url:'https://test.invalid/app/'});globalThis.window=window;globalThis.document=window.document;
 let saved=null,routes=[],calls=[];
 const bridge={isAdmin:()=>true,userId:()=>id(80),companyId:()=>id(90),visibleIds:()=>[id(1),id(2),id(3)],editVehicle(){},openBill:url=>routes.push(url),call:async body=>{
  calls.push(body);
  if(body.action==='fleet-batch-list')return saved?[structuredClone(saved)]:[];
  if(body.action==='fleet-batch-create'){saved={id:body.id,revision:1,payload:payload(),invoices:[]};return structuredClone(saved);}
  if(body.action==='fleet-batch-get')return structuredClone(saved);
  if(body.action==='fleet-batch-save'){assert.equal(body.revision,saved.revision);saved={...saved,revision:saved.revision+1,payload:Service.reviewUpdate(saved.payload,body.payload)};return structuredClone(saved);}
  throw Error(body.action);
 }};
 async function click(action){const el=document.querySelector('[data-fb-action="'+action+'"]');assert.ok(el,action);await el.closest('dialog').onclick({target:el});}
 try{
  await UI.openReview(bridge);await click('new');assert.match(document.querySelector('dialog').textContent,/Spółka 1 z 2/);
  const checks=document.querySelectorAll('[name="fleet-batch-wash"]');checks[0].checked=false;
  await click('include');assert.equal(saved.payload.groups[0].selected.length,1);assert.equal(saved.payload.cursor,1);
  await click('close');assert.equal(document.querySelector('dialog').open,false);
  await UI.openReview(bridge);await click('resume');assert.match(document.querySelector('dialog').textContent,/Spółka 2 z 2/);
  await click('skip');assert.match(document.querySelector('dialog').textContent,/Podsumowanie paczki/);
  await click('ready');assert.equal(saved.payload.phase,'ready');assert.equal(routes.length,1);assert.match(routes[0],/^\/bill\/\?batch=/);
  assert.ok(calls.every(c=>!['fleet-create','issue-only','fleet-batch-draft'].includes(c.action)));
 }finally{window.happyDOM.abort();delete globalThis.window;delete globalThis.document;}
});

test('BILL prepares one invoice at a time, requires explicit issue, then continues with the next payer',async()=>{
 const window=new Window({url:'https://test.invalid/bill/?batch='+id(95)});
 window.document.body.innerHTML='<div id="app"></div><dialog id="modal"></dialog><div id="toast"></div>';
 const p=payload();p.phase='ready';p.groups.forEach(g=>g.decision='included');
 const batch={id:id(95),payload:p,revision:1,invoices:[]},calls=[],documents=new Map();
 const boot=()=>({invoices:[...documents.values()],payments:[],receipts:[],parties:[],settings:{},counters:[],sources:{},ksefConfigured:true});
 const api={restoreSession:()=>null,call:async body=>{
  calls.push(body);
  if(body.action==='bootstrap')return boot();
  if(body.action==='fleet-batch-get')return structuredClone({...batch,invoices:[...documents.values()]});
  if(body.action==='fleet-batch-draft'){
   const g=p.groups.find(g=>g.id===body.groupId),invoice={id:g.invoiceId,revision:1,status:'draft',number:null,payload:{...C.newInvoice(),payment:'cash',buyer:{kind:'company',name:g.name,nip:'5260250995',address:'Testowa 1',city:'00-001 Warszawa',country:'PL'},source:{app:'cleanfleet',id:id(90),fleetId:g.invoiceId,fleetLayout:'vehicle-lines'},lines:UI.chosenRows(g).map(r=>({name:'Pranie — '+r.plate,price:String(r.cost),qty:'1',unit:'szt.'}))}};
   documents.set(invoice.id,invoice);return structuredClone(invoice);
  }
  if(body.action==='save-draft'){const invoice=documents.get(body.id);Object.assign(invoice,{payload:body.payload,revision:invoice.revision+1});return structuredClone(invoice);}
  if(body.action==='issue-only'){const invoice=documents.get(body.id);Object.assign(invoice,{status:'issued',number:'TEST/'+documents.size});return structuredClone(invoice);}
  throw Error(body.action);
 }};
 const context=vm.createContext({console,crypto,URL,URLSearchParams,structuredClone,document:window.document,window,location:window.location,history:window.history,FormData:window.FormData,setTimeout:()=>0,clearTimeout(){}});
 const source=await readFile(new URL('../bill/app.js',import.meta.url),'utf8');
 const m=new vm.SourceTextModule(source+'\nexport async function beginBatch(){data='+JSON.stringify(boot())+';await openRequested();}export {handleFleetBatchAction,issueSavedInvoice};export function state(){return {view,editor,selected,fleetBatch};}',{context});
 await m.link(spec=>{const values=spec.includes('fleet-batch')?UI:spec.includes('invoice-groups')?Groups:spec.includes('invoice-settlement')?Settlement:spec.includes('payment-status')?Payment:spec.includes('payment-demand')?Demand:spec.includes('./core')?C:spec.includes('./api')?api:{preview(){},previewHtml(){}};return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context});});
 try{
  await m.evaluate();const n=m.namespace;await n.beginBatch();assert.equal(n.state().view,'fleet-batch');
  await n.handleFleetBatchAction('batch-open',{dataset:{id:p.groups[0].id}});assert.equal(n.state().view,'edit');assert.equal(documents.size,1);
  assert.match(window.document.querySelector('main').textContent,/Faktura 1 z 2/);assert.equal(calls.filter(c=>c.action==='issue-only').length,0);
  await n.issueSavedInvoice();assert.equal(n.state().view,'detail');assert.ok(window.document.querySelector('[data-action="batch-next"]'));
  await n.handleFleetBatchAction('batch-next',{dataset:{}});assert.equal(n.state().view,'edit');assert.equal(documents.size,2);
  assert.match(window.document.querySelector('main').textContent,/Faktura 2 z 2/);assert.equal(calls.filter(c=>c.action==='issue-only').length,1);
  assert.ok(calls.every(c=>c.action!=='send'));
 }finally{window.happyDOM.abort();}
});

const schema=`
create role anon;create role authenticated;create role service_role;
create schema auth;create table auth.users(id uuid primary key);
create table public.user_roles(user_id uuid,role text);
create table public.companies(id uuid primary key,active boolean default true);
create table public.billing_companies(id uuid primary key,company_id uuid,currency text,active boolean default true);
create table public.vehicles(company_id uuid,plate text,billing_company_id uuid,primary key(company_id,plate));
create table public.wash_records(id uuid primary key,company_id uuid,plate text,billing_company_id uuid,approved boolean,paid boolean,wash_date date,cost numeric,currency text,performed_by text,wash_base_cost numeric,additional_services jsonb);
create table public.bill_invoices(id uuid primary key,creator_id uuid,number text,status text default 'draft',revision int default 1,payload jsonb);
create table public.invoices(id uuid primary key default gen_random_uuid(),user_id uuid,company_id uuid,billing_company_id uuid,invoice_number text,invoice_date date,period text,amount numeric,currency text,status text);
create table public.invoice_items(invoice_id uuid,wash_record_id uuid,plate text,cost numeric,currency text);
create table public.bill_fleet_attachments(invoice_id uuid primary key references public.bill_invoices(id) on delete cascade,company_id uuid,billing_company_id uuid,period text,snapshot jsonb,options jsonb,cf_invoice_id uuid);
create table public.bill_fleet_items(wash_record_id uuid primary key,invoice_id uuid references public.bill_fleet_attachments(invoice_id) on delete cascade);
`;
async function fixture(){
 const db=new PGlite();await db.waitReady;await db.exec(schema);
 const helpers=await readFile(new URL('../supabase/migrations/20261115194807_vehicle_additional_services.sql',import.meta.url),'utf8');
 for(const name of ['bill_fleet_lines','bill_fleet_lines_valid']){
  const pattern=new RegExp('create (?:or replace )?function public\\.'+name+'\\(');const start=helpers.search(pattern),end=helpers.indexOf('$$;',start)+3;
  assert.ok(start>=0&&end>start,name);await db.exec(helpers.slice(start,end));
 }
 await db.exec(await readFile(new URL('../supabase/bill-fleet-batch.sql',import.meta.url),'utf8'));
 await db.exec("create trigger issue after update of status on public.bill_invoices for each row when(old.status='draft' and new.status='issued') execute function public.bill_fleet_on_issue();");
 await db.query('insert into auth.users values($1)',[id(80)]);await db.query('insert into user_roles values($1,$2)',[id(80),'admin']);
 await db.query('insert into companies(id) values($1)',[id(90)]);
 for(const n of [91,92])await db.query('insert into billing_companies(id,company_id,currency) values($1,$2,$3)',[id(n),id(90),'PLN']);
 const p=payload();p.phase='ready';p.groups.forEach(g=>g.decision='included');
 for(const g of p.groups)for(const w of g.rows){
  await db.query('insert into vehicles values($1,$2,$3)',[id(90),w.plate,w.billing_company_id]);
  await db.query('insert into wash_records values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[w.id,w.company_id,w.plate,w.billing_company_id,w.approved,w.paid,w.wash_date,w.cost,w.currency,w.performed_by,w.wash_base_cost,w.additional_services]);
 }
 await db.query('insert into bill_fleet_batches(id,creator_id,company_id,payload) values($1,$2,$3,$4)',[id(95),id(80),id(90),p]);
 const draft=async (group=0,user=id(80))=>(await db.query('select to_jsonb(public.bill_batch_draft($1,$2,$3,$4)) as invoice',[id(95),user,p.groups[group].id,{documentType:'standard',issueDate:'2027-01-01',globalDiscount:'0',lines:[]}])).rows[0].invoice;
 const issue=async row=>db.query("update bill_invoices set number='TEST/1',status='issued' where id=$1 returning *",[row.id]);
 return {db,p,draft,issue,close:()=>db.close()};
}
test('Postgres creates one draft per payer across months, includes extra services, issues atomically and leaves washes unpaid',async()=>{
 const t=await fixture();try{
  const r=await t.draft();assert.equal(r.payload.lines.length,4);assert.equal(r.payload.saleDate,'2026-12-30');assert.equal(r.payload.currency,'PLN');
  assert.equal((await t.draft()).id,r.id);assert.equal((await t.db.query('select * from bill_invoices')).rows.length,1);
  await t.issue(r);const invoices=(await t.db.query('select * from invoices')).rows;assert.equal(invoices.length,1);assert.equal(Number(invoices[0].amount),400);assert.equal(invoices[0].billing_company_id,id(91));
  assert.equal((await t.db.query('select * from invoice_items')).rows.length,2);
  assert.ok((await t.db.query('select * from wash_records')).rows.every(w=>w.paid===false));
  const other=await t.draft(1);await t.issue(other);assert.equal((await t.db.query('select * from invoices')).rows.length,2);
 }finally{await t.close();}
});
test('Postgres blocks stale values/payers, concurrent invoice reservations, unauthorized users and browser table access',async()=>{
 const t=await fixture();try{
  await assert.rejects(t.draft(0,id(79)),/uprawnień/);
  await t.db.query('update wash_records set cost=201 where id=$1',[id(1)]);await assert.rejects(t.draft(),/zmieniły/);
  assert.equal((await t.db.query('select * from bill_invoices')).rows.length,0);
  await t.db.query('update wash_records set cost=200 where id=$1',[id(1)]);
  await t.db.query('insert into invoice_items(wash_record_id) values($1)',[id(1)]);await assert.rejects(t.draft(),/już fakturę/);
  await t.db.query('delete from invoice_items');
  await t.db.query('update vehicles set billing_company_id=$1 where plate=$2',[id(92),'TEST1']);await assert.rejects(t.draft(),/zmieniły/);
  await t.db.exec('set role authenticated');await assert.rejects(t.db.query('select * from bill_fleet_batches'),/permission denied/);await assert.rejects(t.draft(),/permission denied/);await t.db.exec('reset role');
  assert.equal((await t.db.query('select * from bill_invoices')).rows.length,0);
 }finally{await t.close();}
});
test('Postgres rechecks payment, payer and additional services at issue and rolls back numbering and receivables',async()=>{
 const t=await fixture();try{
  const r=await t.draft();await t.db.query('update wash_records set paid=true where id=$1',[id(1)]);await assert.rejects(t.issue(r),/zmieniły/);
  assert.equal((await t.db.query('select * from invoices')).rows.length,0);assert.equal((await t.db.query('select number from bill_invoices')).rows[0].number,null);
  await t.db.query('update wash_records set paid=false,additional_services=$1 where id=$2',[[{name:'Inna usługa',price:30}],id(1)]);await assert.rejects(t.issue(r),/zmieniły/);
  await t.db.query('update wash_records set additional_services=$1 where id=$2',[[{name:'Ozonowanie',price:30}],id(1)]);
  await t.db.query('update vehicles set billing_company_id=$1 where plate=$2',[id(92),'TEST1']);await assert.rejects(t.issue(r),/zmieniły/);
 }finally{await t.close();}
});
