import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../app/robisie/core.js';
import * as I from '../app/robisie/invoices.js';
import * as B from '../app/robisie/purchase-settlement.js';
const invoice={id:'fv',number:'A1',status:'issued',payload:{currency:'PLN',lines:[{qty:'1',price:'2900'}]}};
const pay=(p,amount,options={})=>I.markPaid(p,invoice,{amount,date:'2026-10-21',kind:'materials',...options});
test('quick paid confirmation makes the invoice money available for purchases and is idempotent when fully paid',()=>{
 const p=C.newProject('Test','Test'),before=structuredClone(p),next=pay(p,2900);assert.equal(I.paid(next.invoiceSettlements[0]),2900);assert.equal(C.purchaseTotals(next).advances,2900);assert.equal(B.sources(next,[invoice])[0].available,2900);assert.deepEqual(p,before);assert.deepEqual(pay(next,0),next);assert.throws(()=>pay(next,2900));
});
test('an existing advance can mark the invoice paid without a second inflow',()=>{
 const p=C.newProject('Test','Test');p.receipts=[{id:'old',kind:'materials',amount:1900,date:'2026-10-12'}];const next=pay(p,1000,{receiptIds:['old']});assert.equal(C.purchaseTotals(next).advances,2900);assert.equal(next.receipts.length,2);assert.equal(next.receipts[0].date,'2026-10-12');assert.equal(I.paid(next.invoiceSettlements[0]),2900);assert.throws(()=>pay(p,2900,{receiptIds:['old']}));
});
test('partial confirmations preserve earlier dates and add only the new amount',()=>{
 const p=pay(C.newProject('Test','Test'),1000,{date:'2026-10-12'}),next=pay(p,1900);assert.equal(next.receipts[0].date,'2026-10-12');assert.equal(next.receipts[1].date,'2026-10-21');assert.equal(C.purchaseTotals(next).advances,2900);assert.equal(I.paid(next.invoiceSettlements[0]),2900);
});
test('planned purchase and stage allocations are settled without duplicate money or lost existing payments',()=>{
 const p=C.newProject('Test','Test');p.purchases=[{id:'p',amount:1200,charge:1200,paid:false,paidAmount:0,invoicePayments:{fv:200}}];p.stages=[{id:'s',name:'I'}];p.invoiceSettlements=[{id:'fv',number:'A1',date:'2026-10-10',total:2900,allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:1200,paid:200},{key:'stage:s',kind:'stage',id:'s',amount:1700,paid:0}],existingReceipts:[]}];
 const next=pay(p,2700);assert.equal(I.assigned(next.invoiceSettlements[0]),2900);assert.equal(I.paid(next.invoiceSettlements[0]),2900);assert.equal(C.purchasePayment(next.purchases[0]).paid,1200);assert.equal(C.totals(next).paid,1700);assert.equal(C.purchaseTotals(next).advances,1200);assert.equal(next.purchases[0].invoicePayments.fv,200);assert.equal(next.receipts.find(r=>r.kind==='work').stageId,'s');
});
test('quick labour payment and invalid selections retain the correct purpose and invoice limits',()=>{
 const p=C.newProject('Test','Test'),next=pay(p,2900,{kind:'work'});assert.equal(C.totals(next).paid,2900);assert.equal(C.purchaseTotals(next).advances,0);
 assert.throws(()=>pay(p,-1));assert.throws(()=>pay(p,1,{date:''}));assert.throws(()=>pay(p,1,{receiptIds:['missing']}));assert.throws(()=>I.markPaid(p,{...invoice,status:'draft'},{amount:1,date:'2026-10-21',kind:'materials'}));
});
test('paid can be cleared and confirmed again without changing assignment or duplicating money',()=>{
 const paid=pay(C.newProject('Test','Test'),2900),before=structuredClone(paid),preview=I.paymentResetPreview(paid,invoice);
 assert.equal(preview.receipts.length,1);assert.equal(preview.receipts[0].generated,true);
 const cleared=I.clearPaid(paid,invoice,{removeReceiptIds:preview.receipts.map(r=>r.id)});
 assert.equal(I.paid(cleared.invoiceSettlements[0]),0);assert.equal(I.assigned(cleared.invoiceSettlements[0]),2900);assert.equal(cleared.receipts.length,0);assert.equal(C.purchaseTotals(cleared).advances,0);assert.deepEqual(paid,before);assert.deepEqual(I.clearPaid(cleared,invoice),cleared);
 const again=pay(cleared,2900);assert.equal(I.paid(again.invoiceSettlements[0]),2900);assert.equal(C.purchaseTotals(again).advances,2900);assert.equal(again.receipts.length,1);
});
test('clearing preserves earlier advances for relinking and withdraws only selected new receipts',()=>{
 const p=C.newProject('Test','Test');p.receipts=[{id:'advance',kind:'materials',amount:1900,date:'2026-10-12',note:'Zaliczka'}];
 const paid=pay(p,1000,{receiptIds:['advance'],note:'Przelew inwestora'}),preview=I.paymentResetPreview(paid,invoice);
 assert.equal(preview.receipts.find(r=>r.id==='advance').generated,false);const generated=preview.receipts.filter(r=>r.generated);assert.equal(generated.length,1);
 const cleared=I.clearPaid(paid,invoice,{removeReceiptIds:generated.map(r=>r.id)});
 assert.equal(C.purchaseTotals(cleared).advances,1900);assert.equal(I.paid(cleared.invoiceSettlements[0]),0);assert.equal(I.assigned(cleared.invoiceSettlements[0]),2900);assert.equal(I.availableReceipts(cleared,'fv')[0].id,'advance');assert.equal(cleared.receipts[0].date,'2026-10-12');
 const again=pay(cleared,1000,{receiptIds:['advance']});assert.equal(C.purchaseTotals(again).advances,2900);assert.equal(again.receipts.length,2);assert.equal(I.paid(again.invoiceSettlements[0]),2900);
 const kept=I.clearPaid(paid,invoice);assert.equal(kept.receipts.length,2);assert.equal(C.purchaseTotals(kept).advances,2900);assert.equal(I.paid(kept.invoiceSettlements[0]),0);
});
test('withdrawal removes only this invoice payment sources from purchases and leaves other money intact',()=>{
 const p=C.newProject('Test','Test');p.receipts=[{id:'other',kind:'materials',amount:400,date:'2026-10-12'}];p.purchases=[{id:'p',amount:2000,charge:2000,paid:false,paidAmount:0,invoicePayments:{fv:200,second:300},receiptPayments:{other:400}}];
 p.invoiceSettlements=[{id:'fv',number:'A1',total:2900,date:'2026-10-21',allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:1200,paid:200}],existingReceipts:[]},{id:'second',number:'A2',total:700,allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:300,paid:300}],existingReceipts:[{id:'other',amount:400,kind:'materials',date:'2026-10-12'}]}];
 const paid=pay(p,2700),other=structuredClone(paid.invoiceSettlements[1]);assert.equal(C.purchasePayment(paid.purchases[0]).paid,1900);
 assert.throws(()=>I.clearPaid(paid,invoice),/odepnij/);const detached=I.detachInvoicePurchases(paid,invoice.id);assert.equal(I.paid(detached.invoiceSettlements[0]),2900);
 const cleared=I.clearPaid(detached,invoice,{removeReceiptIds:I.paymentResetPreview(detached,invoice).receipts.map(r=>r.id)});
 assert.equal(C.purchasePayment(cleared.purchases[0]).paid,700);assert.deepEqual(cleared.purchases[0].invoicePayments,{second:300});assert.deepEqual(cleared.purchases[0].receiptPayments,{other:400});assert.equal(cleared.purchases[0].amount,2000);assert.deepEqual(cleared.invoiceSettlements[1],other);assert.equal(I.assigned(cleared.invoiceSettlements[0]),2900);assert.equal(I.paid(cleared.invoiceSettlements[0]),0);
});
test('direct stage, work and purchase allocations clear but manual purchase payments remain',()=>{
 const p=C.newProject('Test','Test');p.stages=[{id:'s',name:'Etap',percent:100}];p.purchases=[{id:'p',amount:600,charge:600,paid:true,paidAmount:300,invoicePayments:{fv:200}}];
 p.invoiceSettlements=[{id:'fv',number:'A1',date:'2026-10-21',total:2900,allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:200,paid:200},{key:'stage:s',kind:'stage',id:'s',amount:1000,paid:1000},{key:'work:all',kind:'work',id:'all',amount:1400,paid:1400}],existingReceipts:[{id:'purchase-payment:p',kind:'materials',amount:300,date:'2026-10-21'}]}];
 const preview=I.paymentResetPreview(p,invoice);assert.equal(preview.receipts[0].removable,false);assert.equal(preview.allocationPaid,2600);
 assert.throws(()=>I.clearPaid(p,invoice),/odepnij/);const detached=I.detachInvoicePurchases(p,invoice.id);assert.equal(I.paid(detached.invoiceSettlements[0]),2900);const cleared=I.clearPaid(detached,invoice,{removeReceiptIds:I.paymentResetPreview(detached,invoice).receipts.filter(r=>r.generated).map(r=>r.id)});assert.equal(I.paid(cleared.invoiceSettlements[0]),0);assert.equal(I.assigned(cleared.invoiceSettlements[0]),2900);assert.equal(C.purchasePayment(cleared.purchases[0]).paid,0);assert.equal(C.purchaseTotals(cleared).advances,300);assert.equal(C.totals(cleared).paid,0);
 assert.throws(()=>I.clearPaid(p,invoice,{removeReceiptIds:['purchase-payment:p']}));
});
test('partial reset and legacy payment provenance work while invalid withdrawal selections are rejected',()=>{
 const paid=pay(C.newProject('Test','Test'),1000),id=paid.receipts[0].id;delete paid.receipts[0].invoicePaymentSource;
 assert.equal(I.paymentResetPreview(paid,invoice).receipts[0].generated,true);paid.receipts[0].note='Inna wpłata';assert.equal(I.paymentResetPreview(paid,invoice).receipts[0].generated,false);
 const cleared=I.clearPaid(paid,invoice,{removeReceiptIds:[id]});assert.equal(I.paid(cleared.invoiceSettlements[0]),0);assert.equal(I.assigned(cleared.invoiceSettlements[0]),1000);
 for(const removeReceiptIds of [null,'bad',['missing'],[id,id]])assert.throws(()=>I.clearPaid(paid,invoice,{removeReceiptIds}));
 for(const row of [{...invoice,status:'draft'},{...invoice,payload:{...invoice.payload,currency:'EUR'}},{...invoice,payload:{...invoice.payload,correction:{}}}])assert.throws(()=>I.clearPaid(paid,row));
 paid.invoiceSettlements.push({id:'other',number:'A2',total:1000,allocations:[],existingReceipts:[{id,amount:1000,kind:'materials'}]});assert.throws(()=>I.clearPaid(paid,invoice,{removeReceiptIds:[id]}),/inną fakturą/);
});

test('invoice-specific detach keeps other invoice sources, payment dates and amounts while releasing plans',()=>{
 const p=C.newProject('Test','Test');p.receipts=[{id:'other',kind:'materials',amount:100,date:'2026-10-01'}];p.purchases=[{id:'p',amount:1000,charge:1000,paid:false,paidAmount:0,invoicePayments:{fv:200,second:300},receiptPayments:{other:100}}];p.invoiceSettlements=[{id:'fv',number:'A1',total:2900,date:'2026-10-21',allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:500,paid:200,date:'2026-10-02'},{key:'materials:advance',kind:'materials',id:'advance',amount:2400,paid:2400}],existingReceipts:[]},{id:'second',number:'A2',total:400,allocations:[{key:'purchase:p',kind:'purchase',id:'p',amount:300,paid:300}],existingReceipts:[{id:'other',kind:'materials',amount:100,date:'2026-10-01'}]}];
 const before=structuredClone(p),next=I.detachInvoicePurchases(p,'fv');assert.deepEqual(p,before);assert.equal(I.paid(next.invoiceSettlements[0]),2600);assert.equal(I.assigned(next.invoiceSettlements[0]),2900);assert.equal(I.purchaseAssignments(next,'fv').length,0);assert.deepEqual(next.invoiceSettlements[1],p.invoiceSettlements[1]);assert.equal(C.purchasePayment(next.purchases[0]).paid,400);assert.equal(next.receipts.find(r=>r.invoicePaymentSource==='fv').date,'2026-10-02');assert.deepEqual(I.detachInvoicePurchases(next,'fv'),next);
});
