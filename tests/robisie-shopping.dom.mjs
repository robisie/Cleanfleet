import * as ReceiptImport from '../bill/receipt-import.js';
import * as PDF from '../app/robisie/pdf.js';
// Run with SHOPPING_DOM_MODULE pointing to an installed happy-dom module (20.8.4).
// Uses a synthetic API and DOM, never connects to a production account.
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';
import * as C from '../app/robisie/core.js';import * as Shopping from '../app/robisie/shopping.js';import * as Auto from '../app/robisie/autosave.js';
const {Window}=await import(process.env.SHOPPING_DOM_MODULE||'happy-dom');
async function setup(){
 const window=new Window({url:'https://example.test/app/robisie/'});window.document.body.innerHTML='<div id="app"></div><dialog id="dialog"></dialog><div id="toast"></div>';window.scrollTo=()=>{};window.document.querySelector('#dialog').showModal=function(){this.open=true;};window.document.querySelector('#dialog').close=function(){this.open=false;};
 const previews=[];window.open=()=>({document:{write:html=>previews.push(html),close(){}}});
 const db={id:'project',contract_number:'UUR-RS/2026/10/001',revision:1,payload:C.newProject('Shopping test','Investor')},writes=[];let failing=false;
 const api={restoreSession:()=>null,getSession:()=>({user:{id:'owner'}}),project:async()=>structuredClone(db),saveProject:async(row,payload)=>{if(failing)throw Error('Offline test');assert.equal(row.id,db.id);assert.equal(row.revision,db.revision);writes.push(structuredClone(payload));db.payload=structuredClone(payload);db.revision++;return structuredClone(db);}};
 const timers=new Set(),context=vm.createContext({console,crypto,structuredClone,URL,window,document:window.document,location:window.location,FormData:window.FormData,confirm:()=>true,localStorage:window.localStorage,setTimeout:(fn,ms)=>{const id=setTimeout(fn,ms);timers.add(id);return id},clearTimeout,fetch:async()=>({ok:true,json:async()=>[]})});
 const source=await readFile(new URL('../app/robisie/app.js',import.meta.url),'utf8'),module=new vm.SourceTextModule(source+`\nexport function configure(row){selected=structuredClone(row);all=[structuredClone(row)];config={payload:{catalog:[],company:{},shops:[]},revision:1};configBaseline=structuredClone(config);view='shopping';projectDirty=settingsDirty=dirty=false;render();}export {pdfDialog,shoppingDialog,shoppingMatchDialog,flushChanges,undoChanges,refreshLinkedInvestment};export const data=()=>selected;`,{context});
 await module.link(spec=>{const values=spec.includes('receipt-import')?ReceiptImport:spec.includes('shopping.js')?Shopping:spec.includes('autosave')?Auto:spec.includes('core.js')?C:spec.includes('api.js')?api:spec.includes('pdf.js')?PDF:{};return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v)},{context})});await module.evaluate();await new Promise(r=>setImmediate(r));module.namespace.configure(db);
 const $=s=>window.document.querySelector(s),fill=(name,value)=>{$(`[name="${name}"]`).value=String(value)},submit=()=>$('#modal-form').onsubmit({preventDefault(){},target:$('#modal-form')});
 return {n:module.namespace,db,writes,previews,$,fill,submit,window,fail:()=>failing=true,close:async()=>{for(const id of timers)clearTimeout(id);await window.happyDOM.abort()}};
}
test('shopping forms persist, match real rendered selectors, escape names and preserve cost totals',async()=>{
 const t=await setup();try{
 t.n.shoppingDialog();assert.equal(t.$('#f-unit').tagName,'SELECT');assert([...t.$('#f-unit').options].some(o=>o.value==='l'));assert([...t.$('#f-unit').options].some(o=>o.value==='kg'));t.fill('name','Płyta OSB <img src=x>');t.fill('shop','Leroy');t.fill('quantity',10);t.fill('unit','szt.');await t.submit();assert.equal(t.db.payload.shoppingList.length,1);assert.equal(t.db.payload.purchases.length,0);assert.equal(t.$('.shopping-item img'),null);assert(t.$('.shopping-check').textContent.includes('<img src=x>'));const item=t.db.payload.shoppingList[0];assert.equal(t.$('.shopping-item details'),null);assert.equal(t.$('.shopping-linked-meta'),null);assert.equal(t.$('.shopping-item .actions'),null);assert.equal(t.$('.shopping-quantity').textContent,'10 szt.');
 // A newly assigned invoice arrives while the investment is open.
 t.db.payload.purchases.push({id:'purchase',sourceKsefNumber:'KSEF',date:'2026-10-25',invoice:'FV/1',shop:'Leroy Merlin',amount:60,charge:60,invoiceItems:[{index:1,name:'Płyta OSB 22 mm',quantity:6,unit:'szt.',gross:60}]});t.db.revision++;await t.n.refreshLinkedInvestment();assert(t.$('.shopping-proposal'));const before=C.totals(t.db.payload);
 t.n.shoppingMatchDialog(item.id);assert(t.$('#shopping-source').value);assert.equal(t.$('#f-quantity').value,'6');await t.submit();assert.equal(t.db.payload.shoppingList[0].links[0].quantity,6);assert.equal(t.$('.shopping-check strong').textContent,'Płyta OSB 22 mm');assert.match(t.$('.shopping-linked-meta').textContent,/Częściowo/);assert.deepEqual(C.totals(t.db.payload),before);assert.equal(t.db.payload.purchases.length,1);
 // The existing undo path restores the shopping change without deleting the invoice.
 await t.n.undoChanges();assert.equal(t.db.payload.shoppingList[0].links.length,0);assert.equal(t.db.payload.purchases.length,1);
 }finally{await t.close()}
});
test('failed shopping saves retain a local recoverable draft and do not modify the database',async()=>{
 const t=await setup();try{t.fail();t.n.shoppingDialog();t.fill('name','Grunt');await t.submit();assert.equal(t.db.payload.shoppingList.length,0);assert.equal(t.n.data().payload.shoppingList.length,1);assert.match(t.$('#save-state').textContent,/Błąd zapisu/);assert(t.window.localStorage.getItem('robisie-autosave-drafts-v1:owner'));}finally{await t.close()}
});
test('rendered checkbox records and undoes a purchase through the normal save queue',async()=>{
 const t=await setup();try{
 t.n.shoppingDialog();t.fill('name','Grunt');await t.submit();
 t.$('[data-action="shopping-check"]').click();for(let i=0;i<20&&!t.db.payload.shoppingList[0].boughtQuantity;i++)await new Promise(r=>setImmediate(r));assert.equal(t.db.payload.shoppingList[0].boughtQuantity,1);assert.equal(t.db.payload.shoppingList[0].boughtDate,C.today());
 // Bought rows remain visible and grey in the default view.
 await new Promise(r=>setImmediate(r));assert(t.$('.shopping-item.shopping-bought'));assert.equal(t.$('#shopping-filter').value,'all');t.$('#shopping-filter').value='all';t.$('#shopping-filter').dispatchEvent(new t.window.Event('change',{bubbles:true}));assert(t.$('[data-action="shopping-check"]').checked);
 t.$('[data-action="shopping-check"]').click();for(let i=0;i<20&&t.db.payload.shoppingList[0].boughtQuantity;i++)await new Promise(r=>setImmediate(r));assert.equal(t.db.payload.shoppingList[0].boughtQuantity,0);assert.equal(t.db.payload.purchases.length,0);
 }finally{await t.close()}
});

test('shopping PDF is selected in the document chooser and its direct button prints remaining purchases',async()=>{
 const t=await setup();try{
 t.n.pdfDialog();const boxes=[...t.$('#modal-form').querySelectorAll('[name="pdfModule"]')];assert.deepEqual(boxes.filter(b=>b.checked).map(b=>b.value),['shopping']);t.$('#dialog').close();
 t.n.shoppingDialog();t.fill('name','Grunt do kupienia');t.fill('quantity',3);await t.submit();
 t.$('[data-action="shopping-print"]').click();for(let i=0;i<20&&!t.previews.length;i++)await new Promise(r=>setImmediate(r));assert.equal(t.previews.length,1);assert(t.previews[0].includes('data-module="shopping"'));assert(t.previews[0].includes('Grunt do kupienia'));assert(!t.previews[0].includes('data-module="contract"'));
 }finally{await t.close()}
});
test('shopping editor shows planned cost and product link in the app and the PDF',async()=>{
 const t=await setup();try{
  t.n.shoppingDialog();
  t.fill('name','Płyta OSB');t.fill('quantity',5);t.fill('unit','szt.');
  t.fill('unitPrice','25,50');t.fill('productUrl','https://sklep.example/produkt?a=1&b=2');t.fill('description','Wersja wodoodporna');
  await t.submit();
  assert.equal(t.db.payload.shoppingList[0].unitPrice,25.5);
  assert.equal(t.db.payload.shoppingList[0].description,'Wersja wodoodporna');
  assert.match(t.$('.shopping-plan-meta').textContent,/127,50/);
  assert.equal(t.$('.shopping-plan-meta a').href,'https://sklep.example/produkt?a=1&b=2');
  assert.match(t.$('.shopping-page .metrics').textContent,/127,50/);
  t.$('[data-action="shopping-print"]').click();for(let i=0;i<20&&!t.previews.length;i++)await new Promise(r=>setImmediate(r));
  assert.match(t.previews[0],/Wersja wodoodporna/);
  assert.match(t.previews[0],/sklep\.example\/produkt\?a=1&amp;b=2/);
  assert.match(t.previews[0],/127,50/);
 }finally{await t.close()}
});
test('To nie to dismisses the selected proposal, survives refresh and exposes mistaken-link removal outside details',async()=>{
 const t=await setup();try{
 t.db.payload.shoppingList=[{id:'need',name:'Płyta OSB',originalName:'Płyta OSB',shop:'Leroy',quantity:2,unit:'szt.',boughtQuantity:0,links:[]}];
 t.db.payload.purchases=['one','two'].map(id=>({id,sourceKsefNumber:'KSEF-'+id,date:'2026-10-25',invoice:'FV/'+id,shop:'Leroy Merlin',amount:20,charge:20,invoiceItems:[{index:1,name:'Płyta OSB '+id,quantity:2,unit:'szt.',gross:20}]}));t.n.configure(t.db);const before=C.totals(t.db.payload),lines=Shopping.purchaseLines(t.db.payload);
 t.n.shoppingMatchDialog('need',lines[0].key);t.$('#shopping-source').value=lines[1].key;t.$('#shopping-source').onchange();t.$('#shopping-reject-current').click();
 for(let i=0;i<30&&!t.db.payload.shoppingList[0].rejectedLinks?.length;i++)await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
 assert(!t.$('#dialog').open);assert.deepEqual(t.db.payload.shoppingList[0].rejectedLinks,[{purchaseId:'two',index:1}]);assert(![...t.$('.shopping-page').querySelectorAll('.shopping-proposal [data-source]')].some(b=>b.dataset.source===lines[1].key));
 t.n.configure(t.db);assert.equal(Shopping.suggestions(t.db.payload).length,1);assert.deepEqual(C.totals(t.db.payload),before);
 t.$('[data-action="shopping-restore"]').click();for(let i=0;i<30&&t.db.payload.shoppingList[0].rejectedLinks.length;i++)await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));assert.equal(Shopping.suggestions(t.db.payload).length,2);
 t.n.shoppingMatchDialog('need',lines[0].key);await t.submit();t.$('#shopping-filter').value='all';t.$('#shopping-filter').dispatchEvent(new t.window.Event('change',{bubbles:true}));
 const unlink=t.$('.shopping-unlink-actions [data-action="shopping-unlink"]');assert(unlink);assert.equal(unlink.closest('details'),null);assert.equal(unlink.textContent,'Usuń powiązanie');unlink.click();
 for(let i=0;i<30&&t.db.payload.shoppingList[0].links.length;i++)await new Promise(r=>setImmediate(r));assert.equal(t.db.payload.shoppingList[0].links.length,0);assert.equal(Shopping.rows(t.db.payload)[0].name,'Płyta OSB');assert.deepEqual(C.totals(t.db.payload),before);assert.equal(t.db.payload.purchases.length,2);assert(!Shopping.suggestions(t.db.payload).some(m=>m.line.purchaseId==='one'));
 }finally{await t.close()}
});

test('clicking the name, quantity and row space opens the same item editor and saves changes',async()=>{
 const t=await setup();try{
 t.n.shoppingDialog();t.fill('name','Panele winylowe');t.fill('quantity',8.91);t.fill('unit','m²');await t.submit();const id=t.db.payload.shoppingList[0].id;
 for(const selector of ['.shopping-name strong','.shopping-quantity','.shopping-edit-target']){
  t.$(selector).click();await new Promise(r=>setImmediate(r));
  assert(t.$('#dialog').open);assert.equal(t.$('#f-name').value,'Panele winylowe');assert.equal(t.$('#f-quantity').value,'8.91');t.$('#dialog').close();
 }
 t.$('.shopping-quantity').click();await new Promise(r=>setImmediate(r));t.fill('name','Panele do salonu');t.fill('quantity',10);t.fill('shop','Leroy');await t.submit();
 assert.equal(t.db.payload.shoppingList.length,1);assert.equal(t.db.payload.shoppingList[0].id,id);assert.equal(t.db.payload.shoppingList[0].name,'Panele do salonu');assert.equal(t.db.payload.shoppingList[0].quantity,10);assert.equal(t.db.payload.shoppingList[0].shop,'Leroy');
 t.n.configure(t.db);assert.equal(t.$('.shopping-quantity').textContent,'10 m²');
 t.$('[data-action="shopping-check"]').click();for(let i=0;i<20&&!t.db.payload.shoppingList[0].boughtQuantity;i++)await new Promise(r=>setImmediate(r));assert.equal(t.db.payload.shoppingList[0].boughtQuantity,10);assert(!t.$('#dialog').open);
 }finally{await t.close()}
});

