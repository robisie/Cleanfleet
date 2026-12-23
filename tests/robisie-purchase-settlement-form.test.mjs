import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../app/robisie/core.js';
import * as I from '../app/robisie/invoices.js';
import * as F from '../app/robisie/purchase-settlement-form.js';
function form(paid=false){
 let p=C.newProject('Test','Test');p.purchases=[{id:'p',date:'2026-10-01',amount:2398,charge:2398,paid:false,paidAmount:0}];p.receipts=[{id:'a',kind:'materials',amount:1900,date:'2026-10-02'}];
 const documents=[{id:'f',number:'A1',status:'issued',payload:{currency:'PLN',issueDate:'2026-10-03',lines:[{qty:'1',price:'1900'}]}}];if(paid)p=I.markPaid(p,documents[0],{amount:0,date:'2026-10-03',kind:'materials',receiptIds:['a']});
 const html=F.markup(p,documents),nodes=new Map();for(const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g))nodes.set(match[1],{value:match[0].match(/\bvalue="([^"]*)"/)?.[1]||'',checked:false,innerHTML:'',textContent:''});
 const root={querySelector:key=>nodes.get(key.slice(1))||null},mounted=F.mount(root,p,documents),node=id=>nodes.get(id);return {p,mounted,node,html};
}
test('bulk form exposes saved advances and no controls for new invoice payments',()=>{
 const f=form();assert.doesNotMatch(f.html,/Faktura A1|bulk-new|bulk-link/);assert.match(f.html,/Zapłatę faktury potwierdź najpierw/);f.node('bulk-select-available').onclick();assert.equal(f.mounted.read().allocated,1900);assert.match(f.node('bulk-preview').innerHTML,/498,00/);assert.equal(f.p.purchases[0].receiptPayments,undefined);
});
test('a fully paid invoice exposes only its recorded budget',()=>{
 const f=form(true);assert.match(f.html,/Faktura A1 · Zapłacona ✓/);f.node('bulk-select-available').onclick();const result=f.mounted.read();assert.equal(result.newMoney,0);assert.equal(result.project.receipts.length,1);assert.equal(I.paid(result.project.invoiceSettlements[0]),1900);f.node('bulk-existing-0').value='1900,01';f.node('bulk-existing-0').oninput();assert.ok(f.node('bulk-error').textContent);assert.throws(()=>f.mounted.read());
});
test('preview is invalidated when a source is deselected and cannot be saved from a stale result',()=>{
 const f=form();f.node('bulk-select-available').onclick();assert.equal(f.mounted.read().allocated,1900);f.node('bulk-source-0').checked=false;f.node('bulk-source-0').onchange();assert.throws(()=>f.mounted.read());assert.match(f.node('bulk-preview').innerHTML,/Zaznacz źródła/);
});
