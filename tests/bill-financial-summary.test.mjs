import test from 'node:test';
import assert from 'node:assert/strict';
import {periodMonths,summarizeFinancials,financialSummaryMarkup,refreshFinancialArchive} from '../bill/financial-summary.js';

test('month, quarter and year filters use calendar months',()=>{
 assert.deepEqual(periodMonths({year:2026,mode:'month',month:'11'}),['2026-11']);
 assert.deepEqual(periodMonths({year:2026,mode:'quarter',quarter:'4'}),['2026-10','2026-11','2026-12']);
 assert.equal(periodMonths({year:2026,mode:'year'}).length,12);
 assert.throws(()=>periodMonths({year:2026,mode:'quarter',quarter:5}));
});
const invoice=(id,date,price,other={})=>({id,number:id,status:'issued',payload:{issueDate:date,currency:'PLN',lines:[{price,qty:'1'}]},...other});
const doc=(kind,key,date,amount,currency='PLN',invoiceType='Vat')=>({kind,metadata:{ksefNumber:key,issueDate:date,grossAmount:amount,currency,invoiceType}});

test('financial summary includes signed corrections, deduplicates BILL/KSeF and separates currencies',()=>{
 const rows=[
  invoice('A1','2026-11-01','500.00',{ksef_number:'K1',status:'accepted'}),
  invoice('A2','2026-11-30','300.00'),
  invoice('draft','2026-11-30','900.00',{number:null,status:'draft'}),
  invoice('A3','2026-12-01','600.00')
 ];
 const archive=[
  doc('sales','K1','2026-11-01',500),
  doc('sales','K2','2026-11-02',-100,'PLN','Kor'),
  doc('purchases','P1','2026-11-01',350),
  doc('purchases','P1','2026-11-01',350),
  doc('purchases','P2','2026-11-02',-25,'PLN','Kor'),
  doc('sales','K3','2026-11-02',50,'EUR'),
  doc('purchases','P3','2026-11-02',12,'EUR')
 ];
 const result=summarizeFinancials(['2026-11'],rows,archive);
 assert.equal(result.totals[0].sales.amount,70000);
 assert.equal(result.totals[0].sales.count,3);
 assert.equal(result.totals[0].sales.pending,1);
 assert.equal(result.totals[0].purchases.amount,32500);
 assert.equal(result.totals[0].balance,37500);
 assert.equal(result.totals[1].balance,3800);
 assert.match(financialSummaryMarkup(result),/Wynik na fakturach/);
});

test('refresh splits year into quarterly requests and saves pages before reporting an incomplete response',async()=>{
 const requests=[],saved=[];
 const api={call:async body=>{requests.push(body);return {invoices:[{ksefNumber:'test'}],hasMore:false};},storeKsefArchive:async(kind,rows)=>saved.push([kind,rows])};
 await refreshFinancialArchive(api,periodMonths({year:2026,mode:'year'}),()=>{},'2026-12-31');
 assert.equal(requests.length,8);
 assert.equal(requests[0].from,'2026-01-01');
 assert.equal(requests[0].to,'2026-03-31');
 assert.equal(requests.at(-1).to,'2026-12-31');
 api.call=async()=>({invoices:[{ksefNumber:'test'}],partial:true});
 await assert.rejects(refreshFinancialArchive(api,['2026-11'],()=>{},'2026-12-31'),/niepełne dane/);
 assert.equal(saved.length,9);
 api.call=async body=>{requests.push(body);return {invoices:[]};};
 await refreshFinancialArchive(api,['2026-10','2026-11','2026-12'],()=>{},'2026-11-15');
 assert.equal(requests.at(-1).to,'2026-11-15');
});
