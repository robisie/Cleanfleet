import * as Groups from '../bill/invoice-groups.js';
import * as Payment from '../bill/payment-status.js';
import * as Settlement from '../bill/invoice-settlement.js';
import * as Demand from '../bill/payment-demand.js';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';import * as C from '../bill/core.js';
test('billing gates access, escapes contractor text, and shares monthly numbering between logos',async()=>{
 const nodes=new Map(),node=s=>{if(!nodes.has(s))nodes.set(s,{innerHTML:'',textContent:'',style:{},classList:{add(){},remove(){}},focus(){}});return nodes.get(s);};
 const context=vm.createContext({console,crypto,URL,URLSearchParams,structuredClone,location:{search:'?brand=robisie'},setTimeout:()=>0,clearTimeout(){},window:{addEventListener(){},confirm:()=>false},document:{querySelector:node,querySelectorAll:()=>[],addEventListener(){},body:{style:{}}}});
 const source=await readFile(new URL('../bill/app.js',import.meta.url),'utf8');
 const m=new vm.SourceTextModule(source+`\nexport function testView(v,row,payments=[],evidence=null){paymentEvidence=evidence;data={payments,invoices:row?[row]:[],parties:[],settings:{},counters:[{period:'2026-10',last_number:2}],sources:{projects:[],companies:[],billing:[]},ksefConfigured:true};view=v;selected=row;editor=row;render();} export {nextNumber,partyFromValues};`,{context});
 await m.link(async spec=>{const values=spec.includes('invoice-groups')?Groups:spec.includes('invoice-settlement')?Settlement:spec.includes('payment-status')?Payment:spec.includes('payment-demand')?Demand:spec.startsWith('./core')?C:spec.startsWith('./api')?{restoreSession:()=>null}: {preview:()=>{},previewHtml:()=>{}};return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context});});await m.evaluate();
 assert.match(node('#app').innerHTML,/Zaloguj się/);
 const p=C.newInvoice('robisie');p.issueDate='2026-10-15';p.payment='cash';p.buyer.name='<img src=x onerror=alert(1)>';p.lines[0].price='2900';const row={id:'10000000-0000-4000-8000-000000000001',number:null,revision:0,payload:p,status:'draft'};
 m.namespace.testView('invoices',row);assert.ok(!node('#app').innerHTML.includes('<img src=x'));assert.match(node('#app').innerHTML,/&lt;img src=x/);
 m.namespace.testView('edit',row);assert.match(node('#app').innerHTML,/A3\/10\/2026/);assert.match(node('#app').innerHTML,/value="robisie" selected/);assert.equal(m.namespace.nextNumber('2026-11-01'),'A1/11/2026');assert.equal(m.namespace.nextNumber('2026-11-01',true),'KA1/11/2026');assert.equal(m.namespace.nextNumber('2026-10-01',true),'KA3/10/2026');
 for(const name of ['documentType','globalDiscount','vatRate','paidAmount','paidMethod','paidDate','orderNumber','contractNumber'])assert.match(node('#app').innerHTML,new RegExp('name="'+name+'"'));
 assert.match(node('#app').innerHTML,/Faktura zaliczkowa/);assert.match(node('#app').innerHTML,/Faktura końcowa/);assert.match(node('#app').innerHTML,/0% — WDT/);assert.match(node('#app').innerHTML,/NP — usługi UE/);
 assert.equal(m.namespace.partyFromValues(new Map([['buyerKind','person'],['buyerName','Jan'],['buyerNip','5260250995']]),'buyer').nip,'');assert.match(node('#app').innerHTML,/Osoba prywatna/);assert.match(node('#app').innerHTML,/data-company-only style="display:contents" hidden/);row.payload.buyer.kind='company';row.payload.buyer.nip='5260250995';
 row.payload.brand='cleanfleet';m.namespace.testView('edit',row);assert.match(node('#app').innerHTML,/A3\/10\/2026/);assert.match(node('#app').innerHTML,/value="cleanfleet" selected/);
 assert.ok(!node('#app').innerHTML.includes('Wystaw i wyślij'));assert.match(node('#app').innerHTML,/Wystaw fakturę/);
 m.namespace.testView('detail',row);assert.ok(!node('#app').innerHTML.includes('data-action="send"'));row.status='issued';row.number='A3/10/2026';m.namespace.testView('detail',row);assert.match(node('#app').innerHTML,/data-action="send"/);assert.ok(!node('#app').innerHTML.includes('data-action="issue"'));assert.match(node('#app').innerHTML,/PDF \/ drukuj/);m.namespace.testView('edit',{...row,status:'draft'});
 assert.match(node('#app').innerHTML,/Pełna nazwa firmy/);assert.match(node('#app').innerHTML,/Pobierz dane po NIP/);
 row.payload.source={app:'cleanfleet',id:'company',fleetId:row.id,fleetLayout:'vehicle-lines'};m.namespace.testView('edit',{...row,status:'draft'});assert.match(node('#app').innerHTML,/Każde auto to osobna pozycja/);assert.doesNotMatch(node('#app').innerHTML,/name="(?:globalDiscount|documentType)"/);assert.ok(!node('#app').innerHTML.includes('data-action="fleet-pdf"'));m.namespace.testView('detail',{...row,status:'issued'});assert.ok(!node('#app').innerHTML.includes('data-action="fleet-pdf"'));assert.match(node('#app').innerHTML,/Cały wykaz trafi do KSeF/);row.payload.source=null;
 row.status='accepted';row.number='A3/10/2026';row.ksef_session='test-session';row.ksef_number='6351861297-20261016-123456789ABC-AB';m.namespace.testView('detail',row);assert.ok(!node('#app').innerHTML.includes('data-action="edit"'));assert.ok(!node('#app').innerHTML.includes('data-action="issue"'));assert.match(node('#app').innerHTML,/Pobierz UPO/);assert.match(node('#app').innerHTML,/Wystaw korektę/);const correction=C.correctionSeed({...row,ksef_number:'6351861297-20261016-123456789ABC-AB'});correction.issueDate='2026-10-15';correction.buyer.name='Poprawiona nazwa';m.namespace.testView('edit',{...row,status:'draft',number:null,payload:correction});assert.match(node('#app').innerHTML,/Faktura korygująca/);assert.match(node('#app').innerHTML,/Nabywca przed korektą/);assert.match(node('#app').innerHTML,/Zmiana należności/);assert.match(node('#app').innerHTML,/correctionReason/);assert.match(node('#app').innerHTML,/KA3\/10\/2026/);
 row.investment_link={app:'robisie',id:'new-project'};
 const originalPayload=structuredClone(row.payload);
 m.namespace.testView('detail',row);assert.match(node('#app').innerHTML,/Przypisz \/ zmień inwestycję/);assert.match(node('#app').innerHTML,/Robisię · new-project/);
 m.namespace.testView('invoices',row);assert.match(node('#app').innerHTML,/Zapisz wpływ/);assert.match(node('#app').innerHTML,/Robisię · new-project/);
 row.investment_link={};m.namespace.testView('invoices',row);assert.match(node('#app').innerHTML,/Brak powiązania/);assert.doesNotMatch(node('#app').innerHTML,/Zapisz wpływ/);
 assert.deepEqual(row.payload,originalPayload);delete row.investment_link;
 const ksefNumber=row.ksef_number,projectId='investment';
 row.payload.source={app:'external'};
 const paymentMark={invoice_id:row.id,manual_paid:true};
 const linked={project_id:projectId,document:{id:'different-imported-id',number:row.number,grossAmount:2900,payload:{currency:'PLN'}}};
 const linkedPayment={id:linked.document.id,number:row.number,total:2900,allocations:[{paid:2400}],existingReceipts:[{amount:500}]};
 const sources={projects:new Map([[projectId,{invoiceSettlements:[linkedPayment]}]]),fleet:new Map(),salesLinks:new Map([[ksefNumber,linked]])};
 m.namespace.testView('invoices',row,[paymentMark],sources);
 assert.match(node('#app').innerHTML,/Wpłata w ROBISIĘ: 2[\s\u00a0]?900,00/);
 assert.doesNotMatch(node('#app').innerHTML,/Wpłata: Zapłacona ręcznie/);
 m.namespace.testView('invoices',row,[{...paymentMark,bank_cents:290000}],sources);
 assert.match(node('#app').innerHTML,/Potwierdzono wyciągiem/);
 assert.match(node('#app').innerHTML,/Wpłata w ROBISIĘ/);
 assert.match(node('#app').innerHTML,/Pozostało 0,00/);
 linked.document.grossAmount=2800;
 m.namespace.testView('invoices',row,[paymentMark],sources);
 assert.doesNotMatch(node('#app').innerHTML,/Wpłata w ROBISIĘ/);
 assert.match(node('#app').innerHTML,/Wpłata: Zapłacona ręcznie/);
 m.namespace.testView('invoices',row,[paymentMark],{...sources,legacyFleet:new Map([[row.id,true]])});
 assert.match(node('#app').innerHTML,/Potwierdzono w CleanFleet/);
 assert.match(node('#app').innerHTML,/Pozostało 0,00/);
 row.payload.source=null;
 const proposal={incomeId:'income-1',amountCents:290000,date:'2026-10-19',sender:'Dawid <img src=x>',title:'Usługi remontowe',statement:'mBiznes.pdf',reason:'Zgodne dane płatnika',otherInvoices:1};
 m.namespace.testView('invoices',row,[{invoice_id:row.id,manual_paid:true,bank_candidates:[proposal]}]);
 assert.match(node('#app').innerHTML,/Proponowane powiązania płatności \(1\)/);assert.match(node('#app').innerHTML,/Sprawdź i powiąż/);assert.match(node('#app').innerHTML,/19/);assert.match(node('#app').innerHTML,/Dawid &lt;img/);assert.ok(!node('#app').innerHTML.includes('Dawid <img'));
 assert.match(node('#app').innerHTML,/Wpłata: Zapłacona ręcznie/);assert.doesNotMatch(node('#app').innerHTML,/Powiązanie przelewu zatwierdzone/);
 m.namespace.testView('invoices',row,[{invoice_id:row.id,bank_cents:290000,bank_payments:[{...proposal,confirmed:true}]}]);
 assert.match(node('#app').innerHTML,/Cofnij powiązanie/);assert.doesNotMatch(node('#app').innerHTML,/Sprawdź i powiąż/);
 // An overdue invoice stays red until its full payment is confirmed, including partial payments.
 row.payload=p;delete row.payload.correction;row.payload.source=null;row.payload.dueDate='2000-01-01';row.payload.lines[0].price='100';row.status='issued';
 m.namespace.testView('invoices',row);assert.match(node('#app').innerHTML,/invoice-overdue/);assert.match(node('#app').innerHTML,/Po terminie · termin płatności: 01.01.2000/);
 m.namespace.testView('invoices',row,[{invoice_id:row.id,manual_paid:true}]);assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);
 m.namespace.testView('invoices',row,[{invoice_id:row.id,bank_cents:5000}]);assert.match(node('#app').innerHTML,/invoice-overdue/);assert.match(node('#app').innerHTML,/Zapłacona częściowo/);
 assert.match(node('#app').innerHTML,/<small>Niezapłacone<\/small><strong>1<\/strong><div class="metric-amounts"><span>50,00\s*zł/);
 assert.match(node('#app').innerHTML,/<small>Zapłacone<\/small><strong>0<\/strong>/);
 m.namespace.testView('invoices',row,[{invoice_id:row.id,bank_cents:10000}]);assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);
 assert.match(node('#app').innerHTML,/<small>Zapłacone<\/small><strong>1<\/strong><div class="metric-amounts"><span>100,00\s*zł/);
 assert.match(node('#app').innerHTML,/<small>Niezapłacone<\/small><strong>0<\/strong>/);
 for(const dueDate of [C.today(),'2099-01-01','']){row.payload.dueDate=dueDate;m.namespace.testView('invoices',row);assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);}
 row.payload.dueDate='2000-01-01';row.status='draft';m.namespace.testView('invoices',row);assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);
 row.status='issued';row.payload.source={app:'cleanfleet',fleetId:row.id};
 m.namespace.testView('invoices',row,[],{projects:new Map(),fleet:new Map([[row.id,false]])});assert.match(node('#app').innerHTML,/invoice-overdue/);
 m.namespace.testView('invoices',row,[{invoice_id:row.id,bank_cents:5000}],{projects:new Map(),fleet:new Map([[row.id,true]])});assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);assert.match(node('#app').innerHTML,/Wpłata: Zapłacona</);assert.doesNotMatch(node('#app').innerHTML,/Zapłacona częściowo/);
 row.status='accepted';row.payload.correction=correction.correction;m.namespace.testView('invoices',row);assert.doesNotMatch(node('#app').innerHTML,/invoice-overdue/);

});

test('position imports preserve the buyer and use the selected source',async()=>{
 const nodes=new Map([['#app',{innerHTML:''}]]);
 const payload=C.newInvoice();
 payload.buyer={name:'Nabywca faktury'};
 const requests=[];
 const api={restoreSession:()=>null,call:async request=>{
  requests.push(request);
  return {id:request.id,status:'draft',payload:{...request.editorDraft,source:{app:'cleanfleet',fleetId:request.id},lines:[{name:'Pranie — TAB123',price:'75.50'}]}};
 }};
 const context=vm.createContext({console,crypto,URL,URLSearchParams,structuredClone,location:{search:''},
  FormData:class{constructor(form){this.form=form;}getAll(){return this.form.checked;}},
  window:{addEventListener(){},confirm:()=>true},
  document:{querySelector:selector=>nodes.get(selector)??null,querySelectorAll:()=>[],addEventListener(){}}});
 const src=await readFile(new URL('../bill/app.js',import.meta.url),'utf8');
 const module=new vm.SourceTextModule(src+`
 readEditor=()=>{};showImportedPositions=()=>{};toast=()=>{};
 export function init(p){editor={id:'draft',revision:0,payload:p};}
 export function current(){return editor;}
 export {applyRobisiePositions,applyFleetPositions,positionSources};
 `,{context});
 await module.link(spec=>{
  const values=spec.startsWith('./core')?C:spec.startsWith('./api')?api:spec.includes('invoice-groups')?Groups:
   spec.includes('invoice-settlement')?Settlement:spec.includes('payment-status')?Payment:spec.includes('payment-demand')?Demand:
   {preview(){},previewHtml(){}};
  return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context});
 });
 await module.evaluate();
 const ui=module.namespace;
 ui.init(payload);
 assert.match(ui.positionSources(payload),/Wczytaj z CleanFleet/);
 assert.match(ui.positionSources(payload),/Wczytaj z Robisię/);
 const seed={buyer:{name:'Inwestor'},source:{app:'robisie',id:'project',invoiceMode:'simple'},currency:'PLN',
  amountOptions:[{id:'remaining',description:'Usługi remontowe',amount:'1250.50'}]};
 nodes.set('#robisie-positions-form',{isConnected:true,positionSeed:seed,elements:{project:{value:'project'},choice:{value:'remaining'}}});
 await ui.applyRobisiePositions();
 assert.equal(ui.current().payload.buyer.name,'Nabywca faktury');
 assert.equal(ui.current().payload.source.id,'project');
 assert.equal(ui.current().payload.lines[0].price,'1250.50');
 const selection={company:'company:',companyId:'company',period:'2026-12',rows:[{id:'wash1',cost:75.5,currency:'PLN'},{id:'wash2',cost:30,currency:'EUR'}]};
 const form={washSelection:selection,checked:['wash1','wash2'],elements:{company:{value:'company:'},period:{value:'2026-12'}}};
 nodes.set('#fleet-positions-form',form);
 await assert.rejects(ui.applyFleetPositions(),/jednej walucie/);
 assert.equal(requests.length,0);
 form.checked=['wash1'];
 await ui.applyFleetPositions();
 assert.equal(requests[0].action,'fleet-create');
 assert.equal(requests[0].recordIds.join(','),'wash1');
 assert.equal(requests[0].expectedCents,7550);
 assert.equal(requests[0].editorDraft.buyer.name,'Nabywca faktury');
 assert.equal(ui.current().payload.source.fleetId,'draft');
 assert.equal(ui.current().payload.lines[0].price,'75.50');
 assert.equal(ui.positionSources(ui.current().payload),'');
});
