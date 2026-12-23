// Run the actual migration in an isolated, in-memory PostgreSQL database.
// All identities, XML and financial data below are synthetic; no production API.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.ROBISIE_PG_MODULE||'@electric-sql/pglite');
const owner='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000001',project='30000000-0000-4000-8000-000000000001',other='40000000-0000-4000-8000-000000000001';
const number='6351861297-20261223-AAAAAAAAAAAA-AA';
const migration=await readFile(new URL('../supabase/migrations/20261223161638_robisie_bill_sales_assignment_sync.sql',import.meta.url),'utf8');
async function fixture(){
 const db=new PGlite();await db.waitReady;
 await db.exec(`create role anon;create role authenticated;create role service_role;create table public.user_roles(user_id uuid,role text);create table public.rs_projects(id uuid primary key,owner_id uuid,payload jsonb,revision int default 1);create table public.bill_invoices(id uuid primary key,creator_id uuid,status text,number text,ksef_number text,revision int,payload jsonb,xml text,investment_link jsonb);create table public.rs_ksef_links(ksef_number text primary key,project_id uuid references public.rs_projects(id),owner_id uuid,kind text,document jsonb,items jsonb,created_at timestamptz default now());create table public.bill_investment_link_history(id bigint generated always as identity,invoice_id uuid,actor_id uuid,previous_link jsonb,new_link jsonb);`);
 await db.exec(migration);
 const payload={currency:'PLN',source:{app:'robisie',id:project,invoiceMode:'simple'},lines:[{qty:'1',price:'100'}]},xml='<Faktura><Podmiot1><DaneIdentyfikacyjne><NIP>6351861297</NIP></DaneIdentyfikacyjne></Podmiot1><Fa><P_2>TEST/1</P_2><P_15>100</P_15><KodWaluty>PLN</KodWaluty><RodzajFaktury>VAT</RodzajFaktury></Fa></Faktura>';
 await db.query('insert into public.user_roles values($1,$2)',[owner,'admin']);
 for(const projectId of [project,other])await db.query('insert into public.rs_projects(id,owner_id,payload) values($1,$2,$3)',[projectId,owner,{name:'Synthetic',receipts:[{id:'advance',amount:100}],purchases:[{id:'cost',amount:80,receiptPayments:{advance:80}}],invoiceSettlements:projectId===project?[{id,existingReceipts:[{id:'advance',amount:100}]}]:[]}]);
 await db.query('insert into public.bill_invoices values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,owner,'accepted','TEST/1',number,4,payload,xml,{}]);
 const call=async(revision=4,target=project,actor=owner)=>(await db.query('select public.bill_assign_robisie_sale($1,$2,$3,$4) as result',[actor,id,revision,target])).rows[0].result;
 const rows=async(table)=>(await db.query('select * from public.'+table)).rows;
 return {db,call,rows,close:()=>db.close()};
}
test('new Bill assignment creates both links atomically and preserves fiscal and financial data',async()=>{
 const t=await fixture();try{
 const before=(await t.rows('bill_invoices'))[0],projects=await t.rows('rs_projects'),result=await t.call();assert.equal(result.invoice.revision,5);assert.deepEqual(result.invoice.investment_link,{app:'robisie',id:project});assert.equal(result.link.document.id,id);assert.equal(result.link.document.grossAmount,100);assert.equal(result.link.project_id,project);assert.deepEqual(result.invoice.payload,before.payload);assert.equal((await t.rows('bill_invoices'))[0].xml,before.xml);assert.deepEqual(await t.rows('rs_projects'),projects);assert.equal((await t.rows('bill_investment_link_history')).length,1);
 assert.deepEqual(await t.call(5),result);assert.equal((await t.rows('bill_investment_link_history')).length,1);assert.equal((await t.rows('rs_ksef_links')).length,1);
 await assert.rejects(t.call(4),/zmieniła/);assert.equal((await t.rows('bill_invoices'))[0].revision,5);
 }finally{await t.close();}
});
test('an existing Robisie link is retained while its missing Bill assignment is repaired',async()=>{
 const t=await fixture();try{
 const document={id,sourceBillId:id,number:'TEST/1',grossAmount:100,payload:{currency:'PLN'},retained:'original snapshot'};
 await t.db.query('insert into public.rs_ksef_links(ksef_number,project_id,owner_id,kind,document,items) values($1,$2,$3,$4,$5,$6)',[number,project,owner,'sales',document,[]]);const projects=await t.rows('rs_projects');const result=await t.call();assert.deepEqual(result.link.document,document);assert.equal((await t.rows('rs_ksef_links')).length,1);assert.deepEqual(await t.rows('rs_projects'),projects);assert.equal(result.invoice.investment_link.id,project);
 }finally{await t.close();}
});
test('conflicting assignments, foreign owners, stale revisions and linked settlements prevent all writes',async()=>{
 const t=await fixture();try{
 const initial=await t.rows('bill_invoices');await assert.rejects(t.call(3),/zmieniła/);await assert.rejects(t.call(4,project,other),/uprawnień/);assert.deepEqual(await t.rows('bill_invoices'),initial);
 await t.db.query('update public.bill_invoices set investment_link=$1 where id=$2',[{app:'robisie',id:other},id]);await assert.rejects(t.call(),/innej inwestycji/);await t.db.query('update public.bill_invoices set investment_link=$1 where id=$2',[{},id]);
 await t.db.query('update public.rs_projects set payload=jsonb_set(payload,\'{invoiceSettlements}\',$1) where id=$2',[[{id}],other]);await assert.rejects(t.call(),/rozliczenia w innej/);assert.equal((await t.rows('rs_ksef_links')).length,0);assert.equal((await t.rows('bill_investment_link_history')).length,0);
 }finally{await t.close();}
});
test('a conflicting KSeF link or invalid XML cannot create a Bill assignment',async()=>{
 const t=await fixture();try{
 await t.db.query('insert into public.rs_ksef_links(ksef_number,project_id,owner_id,kind,document,items) values($1,$2,$3,$4,$5,$6)',[number,other,owner,'sales',{id},[]]);await assert.rejects(t.call(),/inne przypisanie/);assert.deepEqual((await t.rows('bill_invoices'))[0].investment_link,{});
 await t.db.query('delete from public.rs_ksef_links');await t.db.query('update public.bill_invoices set xml=$1 where id=$2',['<Faktura/>',id]);await assert.rejects(t.call(),/XML/);assert.equal((await t.rows('rs_ksef_links')).length,0);
 }finally{await t.close();}
});
test('an error after inserting the KSeF link rolls back the complete operation; clients cannot call the service RPC',async()=>{
 const t=await fixture();try{
 await t.db.exec("create function public.reject_test_history() returns trigger language plpgsql as $$ begin raise exception 'synthetic audit failure';end;$$;create trigger reject_test_history before insert on public.bill_investment_link_history for each row execute function public.reject_test_history();");await assert.rejects(t.call(),/synthetic audit failure/);assert.equal((await t.rows('rs_ksef_links')).length,0);assert.deepEqual((await t.rows('bill_invoices'))[0].investment_link,{});assert.equal((await t.rows('bill_invoices'))[0].revision,4);
 const permissions=(await t.db.query("select has_function_privilege('authenticated','public.bill_assign_robisie_sale(uuid,uuid,integer,uuid)','execute') as authenticated,has_function_privilege('anon','public.bill_assign_robisie_sale(uuid,uuid,integer,uuid)','execute') as anon,has_function_privilege('service_role','public.bill_assign_robisie_sale(uuid,uuid,integer,uuid)','execute') as service")).rows[0];assert.deepEqual(permissions,{authenticated:false,anon:false,service:true});
 }finally{await t.close();}
});
