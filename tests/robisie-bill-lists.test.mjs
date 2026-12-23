import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {investmentBillList} from '../supabase/functions/cleanfleet-bill/investment-lists.js';
function database(result={data:[{id:'row'}],error:null}){
 const calls=[],query={};for(const name of ['select','eq','in','order'])query[name]=(...args)=>{calls.push([name,...args]);return query;};query.range=async(...args)=>{calls.push(['range',...args]);return result;};
 return {calls,from:table=>{calls.push(['from',table]);return query;}};
}
test('investment Bill lists keep fiscal tables behind the existing admin service boundary',async()=>{
 const source=await readFile(new URL('../supabase/functions/cleanfleet-bill/index.ts',import.meta.url),'utf8');
 assert(source.indexOf("role.data?.role!=='admin'")<source.indexOf("body.action==='robisie-bill-list'"));
 const db=database();assert.deepEqual(await investmentBillList(db,'owner',{kind:'sales',page:2}),[{id:'row'}]);
 assert(db.calls.some(call=>call[0]==='eq'&&call[1]==='creator_id'&&call[2]==='owner'));
 assert(db.calls.some(call=>call[0]==='in'&&call[1]==='status'&&JSON.stringify(call[2])==='["issued","accepted"]'));
 assert.deepEqual(db.calls.at(-1),['range',1000,1499]);assert(!db.calls.some(call=>['insert','update','delete'].includes(call[0])));
});
test('contact lookup is paged deterministically and rejects arbitrary tables or invalid page numbers',async()=>{
 const db=database();await investmentBillList(db,'owner',{kind:'parties',page:1});assert.deepEqual(db.calls[0],['from','bill_parties']);assert.deepEqual(db.calls.at(-1),['range',500,999]);assert(db.calls.some(call=>call[0]==='order'&&call[1]==='id'));
 for(const body of [{kind:'bill_settings'},{kind:'parties',page:-1},{kind:'parties',page:1.5}])await assert.rejects(investmentBillList(database(),'owner',body),/Nieprawidłowa/);
 await assert.rejects(investmentBillList(database(),null,{kind:'parties'}),/Nieprawidłowa/);
 await assert.rejects(investmentBillList(database({data:null,error:{message:'database unavailable'}}),'owner',{kind:'parties'}),/database unavailable/);
});
