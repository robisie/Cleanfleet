import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentStatus,invoicePaymentSummary} from '../bill/payment-status.js';
import {hint,remember} from '../bill/cost-suggestions.js';

test('invoice delivery never implies receipt; linked receipts and allocations count once',()=>{
 const invoice={id:'invoice',status:'accepted',payload:{currency:'PLN'}};
 assert.equal(paymentStatus(invoice,null).state,'unknown');
 const project={invoiceSettlements:[{id:'invoice',allocations:[{paid:120.32,amount:300}],existingReceipts:[{id:'advance',amount:79.68}]}]};
 assert.deepEqual(paymentStatus(invoice,{kind:'robisie',total:300,project}),{state:'partial',received:200,remaining:100});
 assert.deepEqual(paymentStatus(invoice,{kind:'robisie',total:200,project}),{state:'paid',received:200,remaining:0});
 assert.deepEqual(paymentStatus(invoice,{kind:'cleanfleet',total:300,paid:false}),{state:'unpaid',received:0,remaining:300});
 assert.equal(paymentStatus({...invoice,status:'draft'},{kind:'robisie',total:300,project}).state,'unknown');
});

test('KSeF suggestions stay scoped to account and seller and never include line allocations',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};
 remember(storage,'owner','1234567890',{project:'investment'});
 remember(storage,'owner','1234567890',{cleanfleet:{category:'Chemia',company_id:'company'}});
 assert.deepEqual(hint(storage,'owner','1234567890'),{project:'investment',cleanfleet:{category:'Chemia',company_id:'company'}});
 assert.equal(hint(storage,'other','1234567890'),null);
 assert.equal(hint(storage,'owner','another'),null);
});


test('invoice summary separates currencies and uses the balance on partial invoices',()=>{
 const make=(id,currency,total,extra={})=>({id,number:id,status:'accepted',payload:{currency,total},...extra});
 const rows=[
  make('paid','PLN',24150),
  make('manual','EUR',1999),
  make('partial','PLN',30200),
  make('unconfirmed','EUR',3500),
  make('draft','PLN',90000,{status:'draft',number:null}),
  {number:'correction',status:'accepted',payload:{currency:'PLN',total:1000,correction:{}}},
  make('zero','PLN',0)
 ];
 const statuses={
  paid:{state:'paid',received:241.50,remaining:0},
  manual:{state:'manual_paid',received:null,remaining:null},
  partial:{state:'partial',received:100.02,remaining:201.98},
  unconfirmed:{state:'unknown',received:0,remaining:0}
 };
 assert.deepEqual(invoicePaymentSummary(rows,p=>p.total,row=>statuses[row.id]),{
  paid:{count:2,amounts:new Map([['PLN',24150],['EUR',1999]])},
  unpaid:{count:2,amounts:new Map([['PLN',20198],['EUR',3500]])}
 });
});
