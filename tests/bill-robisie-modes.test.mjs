import * as Settlement from '../bill/invoice-settlement.js';
import * as Groups from '../bill/invoice-groups.js';
import * as Payment from '../bill/payment-status.js';
import * as Demand from '../bill/payment-demand.js';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile,writeFile} from 'node:fs/promises';
import * as R from '../app/robisie/core.js';import * as Bridge from '../app/robisie/billing.js';import * as B from '../bill/core.js';import {documentHtml} from '../bill/pdf.js';
function project(){const p=R.newProject('Tajna nazwa inwestycji','Jan Testowy');p.investorAddress='Testowa 1, 00-001 Warszawa';p.offer=[{qty:1,price:1000}];p.works=[{id:'a',name:'Malowanie',unit:'m²',qty:2.345,price:10.05,done:true},{id:'b',name:'Montaż',unit:'szt.',qty:3,price:50.12,done:false},{id:'skip',name:'Wyłączone',unit:'szt.',qty:10,price:20,included:false}];p.workDiscount=10;p.stages=[{id:'first',name:'Przygotowanie',percent:40},{id:'second',name:'Dowolna nazwa',percent:60}];return {id:'project',contract_number:'UUR-RS/2026/10/001',payload:p};}
function invoice(p,seed){return {...B.newInvoice('robisie'),buyer:{kind:'person',name:'Jan Testowy',address:'Testowa 1',city:'00-001 Warszawa',country:'PL'},payment:'cash',lines:seed.lines,source:{app:'robisie',id:p.id,invoiceMode:'detailed'}};}
test('simple is default, all full/balance options use generic name and stages use ordinal numbers',()=>{
 const p=project(),seed=Bridge.investmentInvoiceSeed(p);assert.equal(seed.description,'Usługi remontowe');assert.equal(seed.source.invoiceMode,'simple');
 for(const o of seed.amountOptions.filter(o=>!o.stageId&&o.id!=='remaining'))assert.equal(o.description,'Usługi remontowe');
 assert.equal(Bridge.stageInvoiceSeed(p,'second').description,'Usługi remontowe — rozliczenie etapu 2');assert.equal(Bridge.stageInvoiceSeed(p,'second').source.invoiceMode,'simple');
 assert.ok(!JSON.stringify(seed.amountOptions).includes('UUR-RS'));assert.equal(seed.detailed.lines.length,2);assert.ok(!seed.detailed.lines.some(l=>l.name==='Wyłączone'));
});
test('material charges and material balances can be invoiced independently of work',()=>{
 const p=project();
 p.payload.purchases=[{id:'materials',amount:750,charge:800,paid:false,paidAmount:0}];
 p.payload.receipts=[{id:'advance',kind:'materials',amount:312.34}];
 const seed=Bridge.investmentInvoiceSeed(p),choices=Object.fromEntries(seed.amountOptions.map(o=>[o.id,o]));
 assert.deepEqual(seed.materialAmounts,{charged:800,advances:312.34});
 assert.equal(choices['materials-remaining'].amount,'487.66');
 assert.equal(choices['materials-total'].amount,'800.00');
 assert.equal(choices['materials-remaining'].description,'Materiały do prac remontowych');
 assert.equal(choices['remaining'].description,'Rozliczenie robocizny i materiałów');
 assert.equal(Math.round((Number(choices['remaining'].amount)-Number(choices['work-remaining'].amount))*100),48766);
 assert.equal(choices.completed.redundant,true);
 p.payload.receipts=[];
 assert.equal(Bridge.investmentInvoiceSeed(p).amountOptions.some(o=>o.id==='materials-total'),false);
 p.payload.mixedSettlement=true;
 p.payload.receipts=[{id:'shared',kind:'work',amount:312.34}];
 assert.equal(Bridge.investmentInvoiceSeed(p).amountOptions.find(o=>o.id==='materials-remaining').amount,'487.66');
 const closing=R.finalSettlement(p.payload,R.totals(p.payload));
 p.payload.zeroSettlement={version:1,basis:closing.basis};
 assert.equal(Bridge.investmentInvoiceSeed(p).amountOptions.find(o=>o.id==='materials-remaining').amount,'0.00');
});
test('detailed preserves all included calculation rows and displayed units/prices; discount and source rounding settle exact cents',async()=>{
 const p=project(),before=structuredClone(p),seed=Bridge.detailedInvoiceSeed(p),normalized=B.normalize(invoice(p,seed));assert.equal(B.total(normalized),Math.round(R.totals(p.payload).works.after*100));assert.equal(seed.lines[0].name,'Malowanie');assert.equal(seed.lines[0].qty,'2.345');assert.equal(seed.lines[0].price,'10.05');assert.equal(seed.lines[1].name,'Montaż');assert.deepEqual(p,before);
 const xml=B.invoiceXml({number:'A9/10/2026',payload:normalized});assert.equal((xml.match(/<FaWiersz>/g)||[]).length,2);assert.ok(xml.includes('<P_10>'));assert.ok(xml.includes('<P_11>'));const previous=globalThis.location;globalThis.location={origin:'https://example.test'};try{const html=await documentHtml({number:'A9/10/2026',status:'issued',payload:normalized});assert.ok(html.includes('Malowanie'));assert.ok(html.includes('Montaż'));assert.ok(html.includes('Rabat / wyrównanie'));}finally{globalThis.location=previous;}
 if(process.env.BILL_SCHEMA_QA)await writeFile('/tmp/robisie-detailed.xml',xml);
 const q=project();q.payload.workDiscount=0;q.payload.works=[{id:'one',name:'Praca A',unit:'m²',qty:.333,price:.01,calculationPrecision:'source'},{id:'two',name:'Praca B',unit:'m²',qty:.333,price:.01,calculationPrecision:'source'}];const rounded=B.normalize(invoice(q,Bridge.detailedInvoiceSeed(q)));assert.equal(B.total(rounded),1);assert.ok(rounded.lines.some(l=>B.lineDiscount(l)<0));if(process.env.BILL_SCHEMA_QA)await writeFile('/tmp/robisie-rounding.xml',B.invoiceXml({number:'A10/10/2026',payload:rounded}));
 q.payload.works=[{id:'one',name:'Praca A',unit:'szt.',qty:1,price:10},{id:'two',name:'Praca B',unit:'szt.',qty:1,price:10}];q.payload.sourceCalculation={works:{amount:19.99,basis:R.calculationBasis(q.payload.works,0)}};assert.equal(B.total(invoice(q,Bridge.detailedInvoiceSeed(q))),1999);
});
test('empty/negative calculations keep simple available; discounts validate and corrections retain their original amount',()=>{
 const p=project();p.payload.works=[];const s=Bridge.investmentInvoiceSeed(p);assert.ok(s.detailed.error);assert.equal(s.description,'Usługi remontowe');p.payload.works=[{name:'Ujemna',unit:'szt.',qty:-1,price:20}];assert.match(Bridge.investmentInvoiceSeed(p).detailed.error,/ujemne/);
 const row=invoice(project(),Bridge.detailedInvoiceSeed(project()));row.lines[0].discount='10000';assert.throws(()=>B.normalize(row),/Rabat/);
 const good=B.normalize(invoice(project(),Bridge.detailedInvoiceSeed(project()))),original={id:'10000000-0000-4000-8000-000000000001',number:'A9/10/2026',status:'accepted',ksef_number:'6351861297-20261018-123456789ABC-AB',payload:good};const correction=B.correctionSeed(original);correction.buyer.address='Inna 2';assert.equal(B.invoiceAmount(B.normalize(correction)),0);
});
test('switching mode copies detailed calculation only on explicit choice; stage cannot become detailed accidentally',async()=>{
 const nodes=new Map(),node=s=>{if(s==='#invoice-form')return null;if(!nodes.has(s))nodes.set(s,{innerHTML:'',textContent:'',style:{},classList:{add(){},remove(){}}});return nodes.get(s);};const p=project(),seed=Bridge.investmentInvoiceSeed(p),context=vm.createContext({console,crypto,URL,URLSearchParams,structuredClone,location:{search:''},setTimeout:()=>0,clearTimeout(){},window:{addEventListener(){}},document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){},body:{}}});
 const source=await readFile(new URL('../bill/app.js',import.meta.url),'utf8');const m=new vm.SourceTextModule(source+`\nrender=()=>{};export function setup(p,seed){editor={payload:p};investmentAmounts={id:p.source.id,options:seed.amountOptions,detailed:seed.detailed};dirty=false;}export function state(){return editor.payload;}export {setInvoiceMode};`,{context});await m.link(spec=>{const values=spec.includes('invoice-groups')?Groups:spec.includes('invoice-settlement')?Settlement:spec.includes('payment-status')?Payment:spec.includes('payment-demand')?Demand:spec.includes('./core')?B:spec.includes('./api')?{restoreSession:()=>null}:{preview(){},previewHtml(){}};return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context});});await m.evaluate();
 const simple={...B.newInvoice('robisie'),source:seed.source};m.namespace.setup(simple,seed);assert.equal(simple.lines.length,1);m.namespace.setInvoiceMode('detailed');assert.equal(simple.lines.length,2);assert.equal(simple.source.invoiceMode,'detailed');m.namespace.setInvoiceMode('simple');assert.equal(simple.lines.length,1);assert.equal(simple.lines[0].name,'Usługi remontowe');assert.equal(simple.lines[0].price,seed.detailed.total);
 simple.source.stageId='second';assert.throws(()=>m.namespace.setInvoiceMode('detailed'),/etapu/);m.namespace.setInvoiceMode('simple');assert.equal(simple.lines[0].name,'Usługi remontowe — rozliczenie etapu 2');
});
