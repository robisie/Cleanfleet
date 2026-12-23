import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {investmentSalesLink} from '../supabase/functions/cleanfleet-bill/investment-sales-link.js';
const owner='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000001',projectId='30000000-0000-4000-8000-000000000001';
function db({invoice={id,number:'A1',status:'accepted',revision:4,ksef_number:'K1'},error=null,rpcError=null}={}){
 const calls=[],query={select:()=>query,eq:(...args)=>{calls.push(args);return query;},single:async()=>({data:invoice,error})};return {calls,from:table=>{calls.push(['table',table]);return query;},rpc:async(name,args)=>{calls.push(['rpc',name,args]);return {data:{link:{document:{id},project_id:projectId},invoice:{id,revision:5,investment_link:{app:'robisie',id:projectId}}},error:rpcError};}};
}
test('sales assignment is owner scoped and commits both links through one service RPC',async()=>{
 const database=db(),result=await investmentSalesLink(database,owner,{id,projectId,revision:4,number:'K1'});assert(database.calls.some(c=>c[0]==='creator_id'&&c[1]===owner));assert.deepEqual(database.calls.at(-1),['rpc','bill_assign_robisie_sale',{p_owner:owner,p_invoice:id,p_revision:4,p_project:projectId}]);assert.equal(result.document.id,id);assert.equal(result.billInvoice.investment_link.id,projectId);assert.equal(result.billInvoice.revision,5);
 const current=db();await investmentSalesLink(current,owner,{id,projectId});assert.equal(current.calls.at(-1)[2].p_revision,4);
});
test('invalid identities, revisions, mismatched numbers and unavailable fiscal documents never call the write RPC',async()=>{
 for(const body of [{id,projectId,revision:0},{id,projectId,revision:1.5},{id:'invalid',projectId},{id,projectId:'invalid'},{id,projectId,number:'other'}]){const database=db();await assert.rejects(investmentSalesLink(database,owner,body));assert(!database.calls.some(c=>c[0]==='rpc'));}
 for(const invoice of [null,{id,number:'A1',status:'issued'},{id,number:'A1',status:'draft'},{id,status:'accepted',ksef_number:'K1'}]){const database=db({invoice});await assert.rejects(investmentSalesLink(database,owner,{id,projectId}));assert(!database.calls.some(c=>c[0]==='rpc'));}
 await assert.rejects(investmentSalesLink(db({rpcError:{message:'Konflikt inwestycji'}}),owner,{id,projectId}),/Konflikt inwestycji/);
});
test('the new assignment stays behind the existing authenticated admin endpoint and service-only invoker boundary',async()=>{
 const source=await readFile(new URL('../supabase/functions/cleanfleet-bill/index.ts',import.meta.url),'utf8'),migration=await readFile(new URL('../supabase/migrations/20261223161638_robisie_bill_sales_assignment_sync.sql',import.meta.url),'utf8');
 assert(source.indexOf("role.data?.role!=='admin'")<source.indexOf("body.action==='robisie-sales-link'"));assert.match(migration,/security invoker/);assert.match(migration,/from public,anon,authenticated/);assert.match(migration,/to service_role/);assert.doesNotMatch(migration,/security definer|grant .* on .*bill_invoices/i);
});
