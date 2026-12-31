import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire,stripTypeScriptTypes} from 'node:module';
import {createStatementSaver,csvBatch} from '../supabase/functions/pack-bank-mail/sync.mjs';
import {mergeStatement,bankPeriod} from '../supabase/functions/pack-bank-mail/import.mjs';
const require=createRequire(import.meta.url),P=require('../app/priv/engine.js'),bank=require('../app/mbank-mt940.js');
const transfer={date:'2026-10-02',recipient:'ZUS',title:'Składka',account:'',amount:10000,currency:'PLN'};
const initial=()=>({version:1,rules:[{id:'r',recipient:'ZUS',currency:'PLN',start:'2026-01',day:10,offset:0}],transactions:[],incomes:[],imports:[],cash:[{id:'preserved'}]});
const batch=()=>({name:'m konto.pdf',hash:'a'.repeat(64),range:{from:'2026-10-01',to:'2026-10-31'},currency:'PLN',warnings:[],transactions:[transfer,transfer],incomes:[{...transfer,recipient:'Pracodawca',title:'wynagrodzenie'}]});
function vaultDb(){
 let row={envelope:{accountKey:'test-key',salt:'salt',state:initial()},revision:2},conflicts=0,reads=0,owner='';
 return {get row(){return row;},set conflicts(n){conflicts=n;},get reads(){return reads;},get owner(){return owner;},from(table){assert.equal(table,'cf_payment_vaults');let patch=null,revision;
  const query={select(){return query;},update(value){patch=value;return query;},eq(key,value){if(key==='user_id')owner=value;if(key==='revision')revision=value;return query;},maybeSingle:async()=>{reads++;return {data:structuredClone(row)};},then(resolve,reject){try{if(conflicts){conflicts--;row.revision++;row.envelope.state.cash.push({id:'concurrent-edit'});return Promise.resolve({data:[]}).then(resolve,reject);}assert.equal(revision,row.revision);row=structuredClone(patch);return Promise.resolve({data:[{revision:row.revision}]}).then(resolve,reject);}catch(error){return Promise.reject(error).then(resolve,reject);}}};return query;
 }};
}
test('document and scheduled imports share conflict retries, duplicate handling, overrides and Bill refresh',async()=>{
 const db=vaultDb();db.conflicts=1;let reconciled=0;
 const save=createStatementSaver({db,P,openAccount:async envelope=>({state:envelope.state,key:'key'}),seal:async state=>({state}),reconcile:async(uid,state)=>{assert.equal(uid,'owner');reconciled++;assert.equal(state.incomes.length,1);}});
 assert.equal((await save('owner',batch())).ok,true);assert.equal(db.reads,2);assert.equal(db.owner,'owner');assert.equal(db.row.envelope.state.cash.length,2);
 const state=db.row.envelope.state;state.transactions[0].assignment='r';state.incomes[0].excluded=true;state.incomes[0].salary=false;state.imports[0].complete=true;
 await save('owner',batch());assert.equal(reconciled,2);assert.equal(db.row.envelope.state.transactions.length,2);assert.equal(db.row.envelope.state.incomes.length,1);assert.equal(db.row.envelope.state.incomes[0].excluded,true);assert.equal(db.row.envelope.state.incomes[0].salary,false);assert.equal(db.row.envelope.state.imports[0].complete,true);assert.equal(db.row.envelope.state.transactions[0].assignment,'r');
});
test('invalid imports leave the vault untouched; a failed Bill refresh reports a committed finance import',async()=>{
 const db=vaultDb(),save=createStatementSaver({db,P,openAccount:async e=>({state:e.state}),seal:async state=>({state}),reconcile:async()=>{throw Error('offline');}});
 await assert.rejects(save('owner',{...batch(),warnings:['unread']}),/ręcznego/);assert.equal(db.row.revision,2);
 const result=await save('owner',batch());assert(result.warning.includes('Bill'));assert.equal(db.row.revision,3);assert.equal(db.row.envelope.state.incomes.length,1);
});
test('mixed PDF and CSV overlapping operations are flagged instead of being counted twice',()=>{
 const first=mergeStatement(initial(),batch(),P);
 assert.throws(()=>mergeStatement(first,{...batch(),hash:'b'.repeat(64),format:'csv',incomes:batch().incomes.map(t=>({...t,title:'different CSV formatting'}))},P),/innego formatu/);
 assert.equal(first.incomes.length,1);
 const csv=csvBatch({month:'2026-10',from:'2026-10-01',to:'2026-10-31',currency:'PLN',operations:[{booked:'2026-10-02',party:'ZUS',description:'PRZELEW',title:'Składka',counterAccount:'',amount:-10000n},{booked:'2026-10-03',party:'Nadawca',description:'PRZELEW',title:'Wpływ',counterAccount:'PL123',amount:50000n}]},'E konto.csv','hash');
 assert.equal(csv.transactions[0].amount,10000);assert.equal(csv.incomes[0].amount,50000);assert.equal(csv.format,'csv');
 assert.equal(P.businessIncomeState(mergeStatement(initial(),csv,P)).incomes.length,0);
});
test('the authenticated upload route rejects unauthorized callers before parsing files',async()=>{
 let source=fs.readFileSync('supabase/functions/pack-bank-mail/index.ts','utf8').replace(/^import .*\n/gm,'');
 const start=source.indexOf('async function parsePdf('),end=source.indexOf('const saveStatement=',start);
 source=source.slice(0,start)+'const parsePdf=globalThis.testParsePdf;\n'+source.slice(end);
 source=stripTypeScriptTypes(source);
 let handler,admin=true,authenticated=true,parsed=0,saved=0;
 const context=vm.createContext({URL,Request,Response,Uint8Array,Date,Intl,crypto,console,Payments:P,CFMBankMT940:bank,MAX_PART:20*1024*1024,bankPeriod,csvBatch,createStateCodec:()=>({}),openAccount(){},seal(){},reconcileBillPayments(){},invoiceAmount(){},createStatementSaver:()=>async(uid,b)=>{saved++;assert.equal(uid,'owner');assert.equal(b.hash,'a'.repeat(64));assert.equal(b.name,'m konto.pdf');return {ok:true};},testParsePdf:async()=>{parsed++;return batch();},createClient:()=>({auth:{getUser:async()=>authenticated?{data:{user:{id:'owner'}}}:{error:Error('denied')}},from:()=>({select(){return this;},eq(){return this;},single:async()=>({data:{role:admin?'admin':'employee'}})})}),Deno:{env:{get:()=>''},serve:fn=>{handler=fn;}}});
 vm.runInContext(source,context);
 const url='https://edge.example/?action=import-statement&name=m%20konto.pdf&format=pdf&sourceHash='+'a'.repeat(64);
 const call=(token='jwt',body='PDF',suffix='')=>handler(new Request(url+suffix,{method:'POST',headers:token?{Authorization:'Bearer '+token}:{},body}));
 assert.equal((await call('')).status,401);authenticated=false;assert.equal((await call()).status,401);authenticated=true;admin=false;assert.equal((await call()).status,403);assert.equal(parsed,0);
 admin=true;assert.equal((await call()).status,200);assert.equal(parsed,1);assert.equal(saved,1);
 assert.equal((await call('jwt','')).status,400);assert.equal((await call('jwt','PDF','&period=invalid')).status,400);assert.equal(saved,1);
});
test('mail preparation sends the unlocked PDF with original identity, never the PDF password, and retains warnings',async()=>{
 const original=new Blob(['original']),unlocked=new Blob(['unlocked']),calls=[];
 const nodes=new Map(['Results','Cancel','Status','PdfPassword'].map(id=>['#cfMail'+id,{value:id==='PdfPassword'?'private-password':'',querySelectorAll:()=>[{dataset:{index:'0'}}]}]));
 const root={querySelector:id=>nodes.get(id),querySelectorAll:()=>[]};
 const context=vm.createContext({AbortController,DOMException,Blob,Response,CF_SUPABASE_URL:'https://example.com',CF_SUPABASE_KEY:'public',testRoot:root,testItems:[{ticket:'ticket',filename:'m konto.pdf',received:'2026-11-02',size:8}],window:{cfBackupBridge:{isAdmin:()=>true,getClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:'jwt'}}})}})},CFPdfUnlock:{unlock:async(blob,password)=>{assert.equal(password,'private-password');return unlocked;}},CFBankFinanceSync:{hash:async blob=>{assert.equal(await blob.text(),'original');return 'original-hash';},sync:async(blob,name,options)=>{calls.push(options);assert.equal(await blob.text(),'unlocked');assert.equal(name,'m konto.pdf');assert.equal(options.sourceHash,'original-hash');assert.equal(options.password,undefined);return {ok:true,warning:'Bill refresh pending'};}}},fetch:async()=>new Response(original)});
 vm.runInContext(fs.readFileSync('app/mail-documents.js','utf8').replace('window.CFAccountingMail={','root=testRoot;items=testItems;window.CFAccountingMail={'),context);
 const api=context.window.CFAccountingMail;await api.prepareFiles(new AbortController().signal);assert.equal(calls.length,1);assert.match(api.getState().warnings[0],/Bill refresh pending/);await api.exportFiles(new AbortController().signal);assert.equal(calls.length,1);
});
test('finance refresh replaces state atomically and defers while editing or locked',async()=>{
 const source=fs.readFileSync('app/priv/ui.js','utf8');const fn=source.slice(source.indexOf('let bankRefreshBusy='),source.indexOf('async function persist('));
 let opened=0,rendered=0,notify=0,reads=0;
 const context=vm.createContext({db:{from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>{reads++;return {data:{revision:4,envelope:{accountKey:'new-key',salt:'new-salt'}}};}})},user:{id:'owner'},key:'key',state:{old:true},accountSecret:'key',busy:false,importInFlight:false,walletController:null,generation:0,revision:3,$:()=>({open:false}),openAccount:async()=>{opened++;return {state:initial(),key:'new-key'};},validate:s=>s,render:()=>rendered++,cashRefresh:null,financeNotify:()=>notify++,notice(){}});
 vm.runInContext('let envelope,salt;'+fn,context);assert.equal(await context.refreshBankState(),true);assert.equal(opened,1);assert.equal(rendered,1);assert.equal(notify,1);assert.equal(context.revision,4);
 context.busy=true;assert.equal(await context.refreshBankState(),false);assert.equal(reads,1);context.busy=false;context.key=null;assert.equal(await context.refreshBankState(),false);assert.equal(reads,1);
});
