import test from 'node:test';
import assert from 'node:assert/strict';
import {replayStatements} from '../supabase/functions/pack-bank-mail/backfill.mjs';
const files=[{id:'one',filename:'m business.pdf',period:'2026-10',sha256:'hash-one'},{id:'two',filename:'E private.pdf',period:'2026-11',sha256:'hash-two'}];
const parsed={transactions:[{date:'2026-10-02',amount:100}],incomes:[],range:{from:'2026-10-01',to:'2026-10-31'},warnings:[],unread:[],unreadIncomes:[]};
test('inspection replays saved PDFs without saving or changing file status',async()=>{
 let reads=0;
 const result=await replayStatements(files,{read:async file=>{reads++;return file.id;},parse:async()=>parsed,save:()=>{throw Error('must not save');},mark:()=>{throw Error('must not mark');}});
 assert.equal(reads,2);assert.equal(result.imported,0);assert(result.files.every(f=>f.status==='inspected'));assert.equal(result.files[0].transactions,1);
});
test('committed replay preserves source identities, continues after one failure, and exposes the failing file',async()=>{
 const calls=[],marks=[];
 const result=await replayStatements(files,{dryRun:false,read:async file=>file.id,parse:async id=>{if(id==='one')throw Error('Unread operation');return parsed;},save:async batch=>{calls.push(batch);return {ok:true};},mark:async(...args)=>marks.push(args)});
 assert.equal(result.errors,1);assert.equal(result.imported,1);assert.equal(calls[0].hash,'hash-two');assert.equal(calls[0].name,'E private.pdf');assert.equal(calls[0].period,'2026-11');assert.equal(marks[0][1],'needs_attention');assert.equal(marks[1][1],'imported');
});
test('a Bill refresh warning is retried rather than silently marking a source complete',async()=>{
 let status;
 const result=await replayStatements(files.slice(0,1),{dryRun:false,read:async()=>null,parse:async()=>parsed,save:async()=>({ok:true,warning:'Bill unavailable'}),mark:async(file,value)=>status=value});
 assert.equal(status,'needs_attention');assert.equal(result.imported,0);assert.equal(result.files[0].error,'Bill unavailable');
});

import {createRequire} from 'node:module';
const P=createRequire(import.meta.url)('../app/priv/engine.js');
const row=(...cells)=>({text:cells.map(c=>c[1]).join(' '),items:cells.map(([x,text])=>({x,text}))});
test('November-style header dates are metadata; repeated mixed-case fee label is part of its priced operation',()=>{
 const parsed=P.parsePages([[
  row([62,'Okres: 01-11-2026 do 30-11-2026']),
  row([62,'30-11-2026'],[169,'Sporządzono: ŁÓDŹ, 01 GRUDNIA 2026 r.']),
  row([169,'Opis rachunku rodzaj rachunku waluta nr rachunku']),
  row([62,'Data operacji'],[169,'Opis'],[401,'Kwota'],[467,'Saldo']),
  row([62,'10-11-2026'],[169,'OPŁATA ZA PROWADZENIE RACHUNKU'],[401,'-19,00'],[467,'-5 782,41']),
  row([62,'10-11-2026'],[169,'Opłata za prowadzenie']),
  row([62,'10-11-2026'],[169,'PRZELEW ZEWNĘTRZNY'],[401,'1 200,00'],[467,'-4 582,41']),
  row([62,'10-11-2026'],[169,'PRZYCHODZĄCY']),
  row([169,'NADAWCA: Przykładowa Firma']),
  row([169,'TYTUŁ: faktura F/11/2026'])
 ]]);
 assert.equal(parsed.warnings.length,0);assert.equal(parsed.transactions.length,1);assert.equal(parsed.transactions[0].amount,1900);assert.equal(parsed.incomes.length,1);assert.equal(parsed.incomes[0].amount,120000);
});
test('an actual unpriced operation still blocks automatic import after the table header',()=>{
 const parsed=P.parsePages([[
  row([62,'Okres: 01-11-2026 do 30-11-2026']),
  row([62,'Data operacji'],[169,'Opis'],[401,'Kwota'],[467,'Saldo']),
  row([62,'11-11-2026'],[169,'OPŁATA ZA PROWADZENIE RACHUNKU']),
 ]]);
 assert.equal(parsed.unread.length,1);assert.equal(parsed.transactions.length,0);
});
test('month-end interest retains operation date but uses the explicit in-range booking date',()=>{
 const parsed=P.parsePages([[
  row([62,'Okres: 01-11-2026 do 30-11-2026']),
  row([62,'Data operacji'],[169,'Opis'],[401,'Kwota'],[467,'Saldo']),
  row([62,'01-12-2026'],[169,'KAPITALIZACJA ODSETEK-OBCIĄŻENIE'],[401,'-51,87'],[467,'-3 450,06']),
  row([62,'30-11-2026'])
 ]]);
 assert.equal(parsed.warnings.length,0);assert.equal(parsed.transactions[0].date,'2026-11-30');assert.equal(parsed.transactions[0].operationDate,'2026-12-01');assert.equal(parsed.transactions[0].amount,5187);
});
