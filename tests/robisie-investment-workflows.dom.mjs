// Isolated UI integration tests: no production account, network or fiscal writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as C from '../app/robisie/core.js';
import * as Auto from '../app/robisie/autosave.js';
import * as Shopping from '../app/robisie/shopping.js';
import * as BI from '../app/robisie/invoices.js';
import * as PDF from '../app/robisie/pdf.js';
import * as Completion from '../app/robisie/completion.js';
import * as PurchaseItems from '../app/robisie/purchase-items.js';
import * as PurchasePaymentForm from '../app/robisie/purchase-payment-form.js';
import * as PurchasePayments from '../app/robisie/purchase-payments.js';
import * as PurchaseSettlement from '../app/robisie/purchase-settlement.js';
import * as PurchaseSettlementForm from '../app/robisie/purchase-settlement-form.js';
const {Window}=await import(process.env.SHOPPING_DOM_MODULE||'happy-dom');
const source=await readFile(new URL('../app/robisie/app.js',import.meta.url),'utf8');
const invoice=(id='sale',status='accepted')=>({id,revision:1,number:'FV/'+id,status,ksef_number:status==='accepted'?'KSEF-'+id:null,xml:'<xml/>',payload:{currency:'PLN',issueDate:'2026-12-23',buyer:{name:'Klient'},lines:[{qty:'1',price:'100.00',unit:'szt.',name:'Prace'}]}});
async function setup(){
 const window=new Window({url:'https://example.test/app/robisie/'}),document=window.document;
 document.body.innerHTML='<div id="app"></div><dialog id="dialog"></dialog><div id="toast"></div>';
 document.querySelector('#dialog').showModal=function(){this.open=true;};document.querySelector('#dialog').close=function(){this.open=false;};window.scrollTo=()=>{};
 const db={id:'project',revision:1,contract_number:'UUR-RS/2026/12/001',payload:C.newProject('Inwestycja','Inwestor')};
 const parties=[{id:'party',revision:1,payload:{kind:'person',name:'Jan Kowalski',address:'Testowa 1',city:'40-001 Katowice',country:'PL',nip:'',email:'jan@example.test',phone:'+48123456789'}}];
 const invoices=[invoice(),invoice('cash','issued')],legacyLinks=[],calls=[],confirmations=[],timers=new Set();let consent=true,receiptOptions=null;
 const preview={currency:'PLN',gross:150,canSelect:true,items:[{index:1,name:'Klej',quantity:10,unit:'worek',gross:100},{index:2,name:'Farba',quantity:5,unit:'l',gross:50}]};
 const api={restoreSession:()=>null,getSession:()=>({user:{id:'owner'}}),project:async()=>structuredClone(db),
  saveProject:async(row,payload)=>{assert.equal(row.revision,db.revision);calls.push({type:'save'});db.payload=structuredClone(payload);db.revision++;return structuredClone(db);},
  salesInvoices:async()=>structuredClone(invoices),salesInvoice:async id=>structuredClone(invoices.find(row=>row.id===id)),
  stageInvoices:async()=>structuredClone([...invoices.filter(row=>(row.investment_link??row.payload.source)?.id===db.id),...legacyLinks]),
  linkSalesInvoice:async(row,id)=>{calls.push({type:'sales-link',id:row.id});invoices.find(item=>item.id===row.id).investment_link={app:'robisie',id};},
  billParties:async()=>structuredClone(parties),saveBillParty:async(payload,row)=>{calls.push({type:'party',payload:structuredClone(payload)});const result={id:row?.id||'new-party',revision:(row?.revision||0)+1,payload:structuredClone(payload)},old=parties.findIndex(item=>item.id===result.id);if(old<0)parties.push(result);else parties[old]=result;return structuredClone(result);},
  purchaseDocuments:async()=>[{ksefNumber:'PURCHASE',invoiceNumber:'Z/1',issueDate:'2026-12-22',seller:{name:'Sklep'},currency:'PLN',grossAmount:150}],
  purchaseKsefXml:async()=>'<invoice/>',purchaseKsefPreview:async()=>structuredClone(preview),purchaseKsefAllocationContext:async()=>({links:[],blocked:[]}),
  stockIntegration:()=>({scanReceipt:async()=>[],assign:async options=>{calls.push({type:'allocation',...structuredClone(options)});const choice=PurchaseItems.quantitySelection(preview,options.entries);db.payload.purchases.push({id:'cost',sourceKsefNumber:options.number,date:'2026-12-22',shop:'Sklep',invoice:'Z/1',description:choice.description,amount:choice.total,charge:choice.total,paid:false,invoiceItems:choice.items});db.revision++;return {ksef_number:options.number};}})};
 const context=vm.createContext({console,crypto,structuredClone,URL,window,document,FormData:window.FormData,localStorage:window.localStorage,location:window.location,confirm:message=>{confirmations.push(message);return consent;},setTimeout:(fn,ms)=>{const timer=setTimeout(fn,ms);timers.add(timer);return timer;},clearTimeout,fetch:async()=>({ok:true,json:async()=>[]})});
 const module=new vm.SourceTextModule(source+`\nexport {purchaseSourceDialog,purchaseKsefDialog,selectBillPartyDialog,saveProjectPartyDialog,maybeSyncBillParty,addPaymentDialog,shoppingMatchDialog,flushChanges};export const current=()=>selected;export function configure(row,which='overview'){all=[structuredClone(row)];selected=structuredClone(row);config={payload:{catalog:[],company:{},shops:['Sklep']},revision:1};configBaseline=structuredClone(config);projectDirty=settingsDirty=dirty=false;view=which;render();}`,{context});
 await module.link(spec=>{const values=spec.includes('receipt-import')?{openReceiptImport:async options=>{receiptOptions=options;}}:spec.includes('shopping.js')?Shopping:spec.includes('completion.js')?Completion:spec.includes('purchase-settlement-form.js')?PurchaseSettlementForm:spec.includes('purchase-settlement.js')?PurchaseSettlement:spec.includes('purchase-payment-form.js')?PurchasePaymentForm:spec.includes('purchase-payments.js')?PurchasePayments:spec.includes('purchase-items.js')?PurchaseItems:spec.includes('invoices.js')?BI:spec.includes('autosave.js')?Auto:spec.includes('core.js')?C:spec.includes('pdf.js')?PDF:spec.includes('api.js')?api:{};return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context});});
 await module.evaluate();await new Promise(resolve=>setImmediate(resolve));module.namespace.configure(db);
 const $=selector=>document.querySelector(selector),fill=(name,value)=>{const element=$(`[name="${name}"]`);assert(element,name);element.value=String(value);},submit=()=>$('#modal-form').onsubmit({preventDefault(){},target:$('#modal-form')});
 const until=async predicate=>{for(let i=0;i<100&&!predicate();i++)await new Promise(resolve=>setImmediate(resolve));assert(predicate(),'async UI did not settle');};
 return {n:module.namespace,db,parties,invoices,legacyLinks,calls,confirmations,$,fill,submit,window,until,configure:view=>module.namespace.configure(db,view),consent:value=>consent=value,receipt:()=>receiptOptions,close:async()=>{for(const timer of timers)clearTimeout(timer);await window.happyDOM.abort();}};
}
test('purchase entry exposes all sources and reuses the existing receipt importer',async()=>{
 const t=await setup();try{t.n.purchaseSourceDialog();assert.equal(t.$('.document-source-options').children.length,3);t.$('[data-action="purchase-receipt-scan"]').click();await t.until(()=>!!t.receipt());assert.equal(typeof t.receipt().scan,'function');assert.equal(t.receipt().selectForProject,true);assert.equal(t.$('#dialog').open,false);}finally{await t.close();}
});
test('purchase selection assigns only chosen lines and quantities through the existing allocation transaction',async()=>{
 const t=await setup();try{await t.n.purchaseKsefDialog();t.$('#purchase-ksef-document').value='PURCHASE';await t.$('#purchase-ksef-document').onchange();const second=t.$('[data-allocation-check="2"]');second.checked=false;second.onchange();const quantity=t.$('[data-allocation-quantity="1"]');quantity.value='3';quantity.oninput();await t.submit();const call=t.calls.find(call=>call.type==='allocation');assert.deepEqual(call.entries.map(row=>({index:row.index,quantity:row.quantity})),[{index:1,quantity:3}]);assert.equal(t.db.payload.purchases.length,1);assert.equal(t.db.payload.purchases[0].amount,30);assert.equal(t.db.payload.receipts.length,0);}finally{await t.close();}
});
test('manual matching accepts different units, quantities and amounts, supports partial buying and searches invoice lines',async()=>{
 const t=await setup();try{
 t.db.payload.shoppingList=[{id:'need',name:'Materiał',quantity:10,unit:'m²',boughtQuantity:0,links:[]}];t.db.payload.purchases=[{id:'a',sourceKsefNumber:'A',shop:'Castorama',invoice:'A/1',amount:100,charge:100,invoiceItems:[{index:1,name:'Opakowanie produktu',quantity:2,unit:'opak.',gross:100}]},{id:'b',sourceKsefNumber:'B',shop:'Leroy',invoice:'B/1',amount:80,charge:80,invoiceItems:[{index:1,name:'Drugi materiał',quantity:1,unit:'szt.',gross:80}]}];t.configure('shopping');const before=C.totals(t.db.payload);
 t.n.shoppingMatchDialog('need');t.$('#shopping-match-search').value='castorama';t.$('#shopping-match-search').oninput();assert.equal(t.$('#shopping-source').options.length,1);t.fill('allocationUnit','m²');t.fill('quantity',6);t.fill('allocationAmount',150);await t.submit();assert.equal(Shopping.rows(t.db.payload)[0].remaining,4);assert.equal(Shopping.rows(t.db.payload)[0].amount,150);assert.deepEqual(C.totals(t.db.payload),before);
 t.n.shoppingMatchDialog('need');t.$('#shopping-match-invoice').value='b';t.$('#shopping-match-invoice').onchange();t.fill('quantity',4);t.fill('allocationAmount',95);await t.submit();assert.equal(Shopping.rows(t.db.payload)[0].state,'bought');assert.equal(Shopping.rows(t.db.payload)[0].amount,245);assert(t.$('.shopping-item.shopping-bought'));assert.deepEqual(C.totals(t.db.payload),before);
 }finally{await t.close();}
});
test('invoice transfer and cash select their purpose manually and count incoming money only once',async()=>{
 const t=await setup();try{
 await t.n.addPaymentDialog();t.$('#receipt-payment-type').value='invoice-transfer';t.$('#receipt-payment-type').onchange();assert.equal([...t.$('#receipt-invoice').options].some(option=>option.value==='cash'),false);t.$('#receipt-invoice').value='sale';t.$('#receipt-invoice').onchange();t.fill('amount',40);t.fill('kind','materials');await t.submit();assert.equal(t.db.payload.receipts.length,1);assert.equal(C.purchaseTotals(t.db.payload).advances,40);assert.equal(t.db.payload.receipts[0].paymentType,'invoice-transfer');assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),40);assert.equal(t.calls.filter(call=>call.type==='sales-link').length,1);
 await t.n.addPaymentDialog();t.$('#receipt-payment-type').value='cash-invoice';t.$('#receipt-payment-type').onchange();assert([...t.$('#receipt-invoice').options].some(option=>option.value==='cash'));t.$('#receipt-invoice').value='sale';t.$('#receipt-invoice').onchange();t.fill('amount',60);t.fill('kind','work');await t.submit();assert.equal(C.totals(t.db.payload).paid,60);assert.equal(C.purchaseTotals(t.db.payload).advances,40);assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);assert.equal(t.db.payload.receipts[1].paymentMethod,'cash');assert.equal(t.calls.filter(call=>call.type==='sales-link').length,1);
 await t.n.addPaymentDialog();t.fill('amount',20);t.fill('kind','materials');await t.submit();assert.equal(t.db.payload.receipts.length,3);assert.equal(C.purchaseTotals(t.db.payload).advances,60);assert.equal(t.db.payload.invoiceSettlements.length,1);
 }finally{await t.close();}
});
test('Bill client import, confirmed synchronization and exporting a new client retain stable links',async()=>{
 const t=await setup();try{
 t.configure('data');await t.n.selectBillPartyDialog();t.fill('party','party');await t.submit();assert.equal(t.db.payload.investor,'Jan Kowalski');assert.equal(t.db.payload.billPartyId,'party');assert.equal(t.db.payload.investorAddress,'Testowa 1, 40-001 Katowice');
 const name=t.$('[data-field="investor"]');name.value='Jan Nowak';name.dispatchEvent(new t.window.Event('input',{bubbles:true}));await t.n.flushChanges({normalize:false});await t.n.maybeSyncBillParty();assert.equal(t.parties[0].payload.name,'Jan Nowak');assert(t.confirmations.some(message=>message.includes('również w Billu')));assert.equal(t.parties.length,1);
 t.consent(false);t.n.current().payload.investor='Tylko w Robisię';await t.n.maybeSyncBillParty();assert.equal(t.parties[0].payload.name,'Jan Nowak');
 t.db.payload=C.newProject('Nowa','Nowy Klient');t.db.payload.investorAddress='Nowa 2, 43-190 Mikołów';t.configure('data');await t.n.saveProjectPartyDialog();await t.submit();assert.equal(t.parties.length,2);assert.equal(t.db.payload.billPartyId,'new-party');assert.equal(t.parties[1].payload.city,'43-190 Mikołów');
 }finally{await t.close();}
});
test('offers share one sidebar item and purchase descriptions show three rows before expansion',async()=>{
 const t=await setup();try{t.configure('works');assert.equal([...t.$('nav').querySelectorAll('[data-view="offer"]')].length,1);assert.equal(t.$('nav [data-view="works"]'),null);assert.equal(t.$('[role="tablist"]').children.length,2);assert.equal(t.$('[role="tab"][aria-selected="true"]').textContent,'Oferta końcowa');
 t.db.payload.purchases=[{id:'a',shop:'Sklep',date:'2026-12-23',invoice:'FV/1',amount:50,charge:50,invoiceItems:Array.from({length:5},(_,i)=>({name:'Pozycja '+i,quantity:1,unit:'szt.'}))}];t.configure('purchases');assert.equal(t.$('.purchase-description summary').querySelectorAll('.purchase-description-line').length,3);assert.equal(t.$('.purchase-description').querySelectorAll('.purchase-description-line').length,5);assert.equal(t.$('.purchase-description').open,false);
 }finally{await t.close();}
});
test('sales paid button toggles through confirmation, cancellation, reload and a second payment without duplication',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={app:'robisie',id:t.db.id};t.configure('payments');t.$('[data-action="invoices-refresh"]').click();await t.until(()=>!!t.$('[data-action="invoice-paid"]'));
 const button=()=>t.$('[data-action="invoice-paid"]');assert.equal(button().disabled,false);assert.equal(button().getAttribute('aria-pressed'),'false');
 button().click();await t.until(()=>!!t.$('[name="paidAmount"]'));t.fill('paidAmount',100);t.fill('paidKind','materials');await t.submit();assert.equal(t.db.payload.receipts.length,1);assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(button().getAttribute('aria-pressed'),'true');assert.equal(button().disabled,false);
 button().click();await t.until(()=>!!t.$('[name="invoiceRemoveReceipt"]'));assert.equal(t.$('[name="invoiceRemoveReceipt"]').checked,true);t.$('[data-action="close"]').click();assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(t.calls.filter(call=>call.type==='save').length,1);
 button().click();await t.until(()=>t.$('#dialog').open&&!!t.$('[name="invoiceRemoveReceipt"]'));await t.submit();assert.equal(t.db.payload.receipts.length,0);assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),0);assert.equal(BI.assigned(t.db.payload.invoiceSettlements[0]),100);assert.equal(C.purchaseTotals(t.db.payload).advances,0);assert.equal(button().getAttribute('aria-pressed'),'false');assert.equal(t.invoices[0].investment_link.id,t.db.id);
 t.configure('payments');assert.equal(button().getAttribute('aria-pressed'),'false');button().click();await t.until(()=>!!t.$('[name="paidAmount"]'));await t.submit();assert.equal(t.db.payload.receipts.length,1);assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(button().getAttribute('aria-pressed'),'true');assert.equal(t.calls.filter(call=>call.type==='save').length,3);
 }finally{await t.close();}
});
test('sales payment reset preserves an earlier advance by default and offers it for the next confirmation',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={app:'robisie',id:t.db.id};t.db.payload.receipts=[{id:'advance',kind:'materials',amount:40,date:'2026-12-01',note:'Wcześniejsza zaliczka'}];t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:60,date:'2026-12-23',kind:'materials',receiptIds:['advance']});t.configure('payments');t.$('[data-action="invoices-refresh"]').click();await t.until(()=>!!t.$('[data-action="invoice-paid"]'));
 t.$('[data-action="invoice-paid"]').click();await t.until(()=>!!t.$('[name="invoiceRemoveReceipt"]'));assert.equal(t.$('[name="invoiceRemoveReceipt"][value="advance"]').checked,false);assert.equal([...t.$('#dialog').querySelectorAll('[name="invoiceRemoveReceipt"]')].filter(el=>el.checked).length,1);await t.submit();assert.equal(C.purchaseTotals(t.db.payload).advances,40);assert.equal(t.db.payload.receipts[0].date,'2026-12-01');assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),0);
 t.$('[data-action="invoice-paid"]').click();await t.until(()=>!!t.$('[name="paidReceipt"]'));const advance=t.$('[name="paidReceipt"][value="advance"]');advance.checked=true;advance.onchange();assert.equal(t.$('[name="paidAmount"]').value,'60');await t.submit();assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);assert.equal(t.db.payload.receipts.length,2);
 }finally{await t.close();}
});
test('a partially paid sales invoice exposes withdrawal and recalculates its received amount',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={app:'robisie',id:t.db.id};t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:25,date:'2026-12-23',kind:'materials'});t.configure('payments');t.$('[data-action="invoices-refresh"]').click();await t.until(()=>!!t.$('[data-action="invoice-unpaid"]'));
 t.$('[data-action="invoice-unpaid"]').click();await t.until(()=>!!t.$('[name="invoiceRemoveReceipt"]'));await t.submit();assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),0);assert.equal(C.purchaseTotals(t.db.payload).advances,0);assert.equal(t.$('[data-action="invoice-unpaid"]'),null);
 }finally{await t.close();}
});
test('a paid invoice requires a separate confirmed purchase detach before its payment can be cleared',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={app:'robisie',id:t.db.id};t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:100,date:'2026-12-23',kind:'materials'});const receipt=t.db.payload.receipts[0];t.db.payload.receipts.push({id:'other',kind:'materials',amount:20,date:'2026-12-01'});t.db.payload.purchases=[{id:'cost',shop:'Sklep testowy',invoice:'Z/1',description:'Materiały',amount:100,charge:100,paid:false,paidAmount:0,receiptPayments:{[receipt.id]:60,other:20}}];t.configure('payments');t.$('[data-action="invoices-refresh"]').click();await t.until(()=>!!t.$('[data-action="invoice-paid"]'));
 t.$('[data-action="invoice-paid"]').click();await t.until(()=>t.$('#dialog h2')?.textContent.includes('Najpierw odepnij'));assert.match(t.$('#dialog').textContent,/Sklep testowy/);assert.equal(t.$('[name="invoiceRemoveReceipt"]'),null);t.$('[data-action="close"]').click();assert.equal(t.calls.filter(call=>call.type==='save').length,0);assert.equal(t.db.payload.purchases[0].receiptPayments[receipt.id],60);
 t.$('[data-action="invoice-paid"]').click();await t.until(()=>t.$('#dialog').open&&t.$('#dialog h2')?.textContent.includes('Najpierw odepnij'));await t.submit();assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);assert.equal(t.db.payload.purchases[0].receiptPayments[receipt.id],undefined);assert.equal(t.db.payload.purchases[0].receiptPayments.other,20);assert.equal(C.purchaseTotals(t.db.payload).advances,120);assert.equal(t.calls.filter(call=>call.type==='save').length,1);assert.match(t.$('#dialog h2').textContent,/Cofnij oznaczenie/);
 t.$('[data-action="close"]').click();assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);t.$('[data-action="invoice-paid"]').click();await t.until(()=>t.$('#dialog').open&&!!t.$('[name="invoiceRemoveReceipt"]'));await t.submit();assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),0);assert.equal(C.purchaseTotals(t.db.payload).advances,20);assert.equal(t.db.payload.purchases[0].receiptPayments.other,20);assert.equal(t.calls.filter(call=>call.type==='save').length,2);
 }finally{await t.close();}
});
test('bulk purchase form offers an invoice only after full payment and never creates that payment itself',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={app:'robisie',id:t.db.id};t.db.payload.purchases=[{id:'cost',shop:'Sklep',description:'Materiały',amount:80,charge:80,paid:false,paidAmount:0,date:'2026-12-01'}];t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:40,date:'2026-12-23',kind:'materials'});t.configure('purchases');t.$('[data-action="purchases-settle"]').click();await t.until(()=>t.$('#dialog').open);assert.equal(t.$('[id^="bulk-source-"]'),null);assert.equal(t.$('[id^="bulk-new-"]'),null);t.$('[data-action="close"]').click();
 t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:60,date:'2026-12-23',kind:'materials'});t.configure('purchases');t.$('[data-action="purchases-settle"]').click();await t.until(()=>!!t.$('#bulk-source-0'));assert.match(t.$('#dialog').textContent,/Faktura FV\/sale · Zapłacona/);t.$('#bulk-select-available').click();await t.submit();assert.equal(C.purchasePayment(t.db.payload.purchases[0]).paid,80);assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);assert.equal(t.db.payload.receipts.length,2);
 }finally{await t.close();}
});
test('editing a purchase with an assigned source asks for confirmation and cancellation preserves it',async()=>{
 const t=await setup();try{
 t.db.payload.receipts=[{id:'advance',kind:'materials',amount:100,date:'2026-12-01'}];t.db.payload.purchases=[{id:'cost',shop:'Sklep',invoice:'Z/1',description:'Materiały',date:'2026-12-01',amount:100,charge:100,paid:false,paidAmount:0,receiptPayments:{advance:50}}];t.configure('purchases');t.$('[data-action="purchase-edit"]').click();await t.until(()=>!!t.$('#purchase-payment-state'));t.consent(false);t.$('#purchase-payment-state').value='unpaid';t.$('#purchase-payment-state').onchange();await t.submit();assert.equal(t.db.payload.purchases[0].receiptPayments.advance,50);assert.equal(t.calls.filter(call=>call.type==='save').length,0);assert(t.confirmations.some(message=>message.includes('ma już przypisane')));
 t.consent(true);await t.submit();assert.equal(t.db.payload.purchases[0].receiptPayments,undefined);assert.equal(C.purchaseTotals(t.db.payload).advances,100);
 }finally{await t.close();}
});
test('a legacy Robisie link never suppresses synchronization of a missing Bill investment assignment',async()=>{
 const t=await setup();try{
 t.invoices[0].investment_link={};t.db.payload=BI.markPaid(t.db.payload,t.invoices[0],{amount:40,date:'2026-12-01',kind:'materials'});t.legacyLinks.push({...t.invoices[0],externalKsef:true});t.configure('payments');
 await t.n.addPaymentDialog();t.$('#receipt-payment-type').value='invoice-transfer';t.$('#receipt-payment-type').onchange();t.$('#receipt-invoice').value='sale';t.$('#receipt-invoice').onchange();assert.equal(t.$('[name="amount"]').value,'60');t.fill('kind','materials');await t.submit();assert.equal(t.calls.filter(call=>call.type==='sales-link').length,1);assert.equal(t.invoices[0].investment_link.id,t.db.id);assert.equal(BI.paid(t.db.payload.invoiceSettlements[0]),100);assert.equal(C.purchaseTotals(t.db.payload).advances,100);assert.equal(t.db.payload.receipts.length,2);
 }finally{await t.close();}
});
