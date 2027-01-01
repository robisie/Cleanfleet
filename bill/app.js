import * as FleetBatch from './fleet-batch.js?v=1.0.96';
import * as Finance from './financial-summary.js?v=1.0.86';
import {invoiceGroups} from './invoice-groups.js?v=1.0.38';
import * as KSEF from './ksef.js?v=1.0.67';
import * as C from './core.js?v=1.0.84';
import * as API from './api.js?v=1.0.94';
import {preview,previewHtml} from './pdf.js?v=1.0.84';
import * as Demand from './payment-demand.js?v=1.0.38';
import {paymentStatus,invoicePaymentSummary} from './payment-status.js?v=1.0.85';
import {invoiceSettlement} from './invoice-settlement.js?v=1.0.89';
async function fleetPreview(row){const a=await API.call({action:'fleet-attachment',id:row.id});const {previewFleet}=await import('./fleet-pdf.js?v=1.0.58');await previewFleet(a);}
const isFleetLines=r=>isFleet(r)&&r.payload.source.fleetLayout==='vehicle-lines';
const canEditIssued=r=>r?.status==='issued'&&!!r.number&&!r.ksef_number&&!r.ksef_session&&!r.ksef_reference&&(r.payload.source?.app!=='external'||!!r.payload.correction);
const isFleet=r=>r?.payload?.source?.fleetId===r?.id&&!r?.payload?.correction;
const canDeleteFleetIssued=r=>isFleet(r)&&canEditIssued(r)&&!r.send_attempt;
const fleetPricesLocked=()=>isFleet(editor)&&!(editor.number&&isFleetLines(editor));
const $=s=>document.querySelector(s),e=C.esc;
let fleetBatch=null;
let searchTimer,searchGeneration=0,demandCompensation=null,reminderDraft=null,receiptDraft=null,receiptTemplate=null,bankReceiptPromptShown=false,receiptQueue=null,overduePromptShown=false,overdueQueue=null,smtpConfig={configured:false,host:'',port:465,username:'kontakt@cleanfleet.pl'},reminderTemplate=null,smsConfig={configured:false};
let investmentAmounts={id:null,options:[],detailed:null};
let data={invoices:[],payments:[],receipts:[],reminderDecisions:[],reminderSends:[],parties:[],settings:{},counters:[]},view='invoices',selected=null,editor=null,dirty=false,busy=false,filters={q:'',month:'',brand:'',status:'',investment:''},paymentEvidence=null;
const currentMonth=C.today();
let financePeriod={mode:'month',year:currentMonth.slice(0,4),month:currentMonth.slice(5,7),quarter:String(Math.ceil(Number(currentMonth.slice(5,7))/3))};
let financeResult=null,financeMessage='';
function financeView(){
 const p=financePeriod;
 return `<div class="card"><div class="grid">
  ${select('financial-mode','Okres',[['month','Miesiąc'],['quarter','Kwartał'],['year','Rok']],p.mode)}
  ${field('financial-year','Rok',p.year,'number','min="2000" max="2099"')}
  ${p.mode==='month'?select('financial-month','Miesiąc',Array.from({length:12},(_,i)=>[String(i+1).padStart(2,'0'),new Date(2000,i,1).toLocaleDateString('pl-PL',{month:'long'})]),p.month):p.mode==='quarter'?select('financial-quarter','Kwartał',[['1','I'],['2','II'],['3','III'],['4','IV']],p.quarter):''}
 </div><div class="actions">${button('financial-load','Przelicz')}${button('financial-sync','Odśwież z KSeF','primary',data.ksefConfigured?'':'disabled')}</div>
 <p id="financial-status" class="muted" role="status">${e(financeMessage||'Wczytywanie danych…')}</p></div>
 ${financeResult?Finance.financialSummaryMarkup(financeResult):''}
 <p class="muted">Kwoty brutto według daty wystawienia. Uwzględniamy faktury z BILL i zapisane dokumenty KSeF, w tym korekty. Szkice są pomijane. Wynik to różnica wartości sprzedaży i zakupów z faktur, z podziałem na waluty. Pozostałe koszty (np. wynagrodzenia, ZUS) nie są tutaj ujęte.</p>`;
}
async function loadFinance(sync=false){
 const months=Finance.periodMonths(financePeriod);
 financeMessage='Wczytywanie dokumentów…';financeResult=null;render();
 const controls=[...document.querySelectorAll('[name^=financial-]')];controls.forEach(node=>node.disabled=true);
 let financeComplete=false;
 try{
  if(sync)await Finance.refreshFinancialArchive(API,months,text=>{financeMessage=text;const node=$('#financial-status');if(node)node.textContent=text;});
  financeComplete=sync;
 }catch(error){financeMessage='Nie udało się odświeżyć całego okresu: '+error.message;}
 try{
  const [archive,...lists]=await Promise.all([API.ksefArchiveIndex(),...months.map(month=>API.call({action:'search',month}))]);
  const rows=lists.flat();
  financeResult=Finance.summarizeFinancials(months,rows,archive);
  if(financeComplete)financeMessage='Odświeżono dokumenty KSeF dla wybranego okresu.';
  else if(!financeMessage.startsWith('Nie udało'))financeMessage='Dane zapisane w BILL i archiwum KSeF. Odśwież z KSeF, aby sprawdzić kompletność.';
  if(lists.some(list=>list.length>=1000))financeMessage+=' Lista BILL może być niepełna (limit dokumentów).';
 }catch(error){financeMessage='Nie udało się wczytać danych: '+error.message;}
 render();
}
const brandFromUrl=()=>new URLSearchParams(location.search).get('brand')==='robisie'?'robisie':'cleanfleet';
const brandName=v=>v==='robisie'?'Robisię':'CleanFleet';
const field=(name,label,value='',type='text',extra='')=>`<label class="field">${e(label)}<input name="${e(name)}" type="${type}" value="${e(value)}" ${extra}></label>`;
const select=(name,label,items,value)=>`<label class="field">${e(label)}<select name="${e(name)}">${items.map(([v,l])=>`<option value="${e(v)}" ${v===value?'selected':''}>${e(l)}</option>`).join('')}</select></label>`;
const button=(action,label,cls='',extra='')=>`<button type="button" data-action="${action}" class="${cls}" ${extra}>${label}</button>`;
function toast(text){$('#toast').textContent=text;$('#toast').classList.add('show');setTimeout(()=>$('#toast').classList.remove('show'),4000);}
async function work(fn){if(busy)return;busy=true;document.body.insertAdjacentHTML('beforeend','<div class="busy-indicator" role="status">Zapisuję / sprawdzam dane…</div>');const disabledButtons=[...document.querySelectorAll('button')].map(b=>[b,b.disabled]);disabledButtons.forEach(([b])=>b.disabled=true);try{await fn();}catch(err){toast(err.message);const target=$('#page-error');if(target)target.textContent=err.message;}finally{busy=false;$('.busy-indicator')?.remove();disabledButtons.forEach(([b,wasDisabled])=>{if(b.isConnected)b.disabled=wasDisabled;});}}
async function refresh(){data=await API.call({action:'bootstrap'});if(API.invoiceFamilies)try{data.invoices=await API.invoiceFamilies(data.invoices);}catch{data.familyWarning='Nie udało się wczytać wszystkich powiązań korekt. Odśwież listę.';}try{paymentEvidence=await API.paymentEvidence(data.invoices);}catch{paymentEvidence=null;}}
function login(error=''){$('#app').innerHTML=`<div class="login"><div class="brand">Bill<span>.</span></div><p class="muted">Faktury · Robisię-Fer</p><div class="card"><h1>Zaloguj się</h1><p class="muted">Użyj konta administratora CleanFleet.</p><form id="login">${field('email','E-mail','','email','required autocomplete="username"')}${field('password','Hasło','','password','required autocomplete="current-password"')}<p class="error" role="alert">${e(error)}</p><button class="primary" type="submit">Otwórz faktury</button></form></div></div>`;}
function render(){
 const form=$('#invoice-form'),buyerExpanded=form?.dataset?.editorId===editor?.id?{choice:!!$('#buyer-choice')?.open,fields:!!$('#buyer-details')?.open}:null;
 const title=view==='fleet-batch'?'Faktury z CleanFleet':view==='edit'?(editor.number?'Edytuj '+editor.number:editor?.payload?.correction?'Nowa korekta':'Nowa faktura'):view==='detail'?(selected.number||'Szkic faktury'):view==='parties'?'Kontrahenci':view==='financial'?'Podsumowanie finansowe':view==='ksef'?'KSeF':view==='settings'?'Ustawienia':'Faktury';
 $('#app').innerHTML=`<header class="topbar"><div><div class="brand">Bill<span>.</span></div><small>Robisię-Fer · CleanFleet & Robisię</small></div><div class="row"><span class="muted small">1.0.96</span>${button('logout','Wyloguj')}</div></header><div class="shell"><nav>${[['invoices','Faktury'],['financial','Podsumowanie'],['parties','Kontrahenci'],['ksef','KSeF'],['settings','Ustawienia']].map(([v,l])=>button('nav',l,view===v?'active':'',`data-view="${v}"`)).join('')}<div class="links"><a href="/app/">CleanFleet ↗</a><a href="/app/robisie/">Robisię ↗</a></div></nav><main><div class="toolbar"><div><h1>${e(title)}</h1><p class="muted">${view==='edit'?'Wspólne dane i numeracja. Logo wybierasz osobno.':view==='invoices'?'Sprzedaż obu marek w jednym miejscu.':view==='detail'?e(brandName(selected.payload.brand)):''}</p></div><div class="actions">${view==='invoices'?button('new','+ Wystaw fakturę','primary'):view==='parties'?button('new-party','+ Dodaj kontrahenta','primary'):['edit','detail'].includes(view)?button('back','← Wróć do faktur'):''}</div></div><p id="page-error" class="error" role="alert"></p>${fleetBatchBanner()}${view==='fleet-batch'?FleetBatch.queueHtml(fleetBatch):view==='invoices'?list():view==='financial'?financeView():view==='parties'?parties():view==='ksef'?KSEF.view():view==='settings'?settings()+smtpSettings()+smsSettings()+reminderTemplateSettings()+receiptTemplateSettings():view==='edit'?edit(buyerExpanded):detail()}</main></div>`;
 if(view==='edit'){syncCorrectionControls();if(editor.number){for(const node of document.querySelectorAll('#source-select,[name=documentType],#robisie-invoice-mode'))node.disabled=true;}if(editor.payload.source?.invoiceMode==='detailed'){const cur=document.querySelector('[name=currency]');if(cur)cur.disabled=true;}if(isFleet(editor)){for(const node of document.querySelectorAll('[name=currency],#source-select'))node.disabled=true;}}
 if(view==='ksef')KSEF.mount($('#ksef-panel'),API.call,{projects:data.sources?.projects||[],assign:assignInvestmentInvoice,preview:API.previewKsefPurchase,loadLinks:API.ksefAssignments,findPurchases:API.investmentPurchases,allocationContext:API.ksefAllocationContext,unassign:API.unassignKsef,historyState:API.ksefHistoryState,markHistory:API.markKsefHistory,archiveIndex:API.ksefArchiveIndex,storeArchive:API.storeKsefArchive,archiveContent:API.ksefArchiveContent,index:API.ksefDocumentIndex,storeMetadata:API.storeKsefMetadata,storeXml:API.storeKsefXml,stock:API.ksefStock,correctCostContext:API.correctCostContext,applyCostCorrection:API.applyCostCorrection,setReturn:API.setKsefReturn,cfContext:API.cleanfleetCostContext,cfCompanies:API.cleanfleetCompanies,cfLinks:API.cleanfleetCostLinks,cfSave:API.saveCleanfleetCosts,bank:data.settings.bank||'',userId:API.getSession()?.user?.id});
}
function fleetBatchBanner(){
 if(!fleetBatch||!['edit','detail'].includes(view))return '';
 const row=view==='edit'?editor:selected,groups=FleetBatch.includedGroups(fleetBatch),index=groups.findIndex(g=>g.invoiceId===row?.id);
 if(index<0)return '';
 return `<div class="notice"><strong>Faktura ${index+1} z ${groups.length} · ${e(groups[index].name)}</strong><div class="row">${button('batch-queue','Lista spółek w paczce')}${row.number?button('batch-next','Następna spółka →','primary'):''}${button('batch-return','Wróć do CleanFleet')}</div></div>`;
}
async function openFleetBatch(){
 const id=new URLSearchParams(location.search).get('batch');if(!id)return;
 fleetBatch=await API.call({action:'fleet-batch-get',id});
}
async function showFleetBatch(){
 if(!await abandon())return;dirty=false;await openFleetBatch();view='fleet-batch';render();
}
async function openFleetBatchGroup(id){
 if(!await abandon())return;
 const group=fleetBatch.payload.groups.find(g=>g.id===id);if(!group)throw Error('Nie znaleziono spółki w paczce.');
 const known=FleetBatch.groupInvoice(fleetBatch,group);
 const row=known?.number?await API.call({action:'document',id:known.id}):await API.call({action:'fleet-batch-draft',id:fleetBatch.id,groupId:group.id});
 const params=new URLSearchParams({batch:fleetBatch.id,invoice:row.id});
 selected=row;dirty=false;investmentAmounts={id:null,options:[]};
 if(row.status==='draft'){editor=structuredClone(row);view='edit';params.set('edit','1');}else view='detail';
 history.replaceState(null,'','?'+params);render();
}
async function handleFleetBatchAction(action,buttonNode){
 if(action==='batch-queue'){await showFleetBatch();return;}
 if(action==='batch-open'){await openFleetBatchGroup(buttonNode.dataset.id);return;}
 if(action==='batch-next'){
  const current=(view==='edit'?editor:selected)?.id;
  if(!await abandon())return;
  await openFleetBatch();
  const groups=FleetBatch.pendingGroups(fleetBatch).filter(g=>g.invoiceId!==current);
  if(groups.length)await openFleetBatchGroup(groups[0].id);else await showFleetBatch();return;
 }
 if(action==='batch-skip'){
  fleetBatch=await API.call({action:'fleet-batch-skip',id:fleetBatch.id,revision:fleetBatch.revision,groupId:buttonNode.dataset.id,skip:buttonNode.dataset.skip!=='false'});render();return;
 }
 if(action==='batch-close'){
  if(FleetBatch.pendingGroups(fleetBatch).length)throw Error('Najpierw wystaw lub pomiń pozostałe spółki.');
  fleetBatch=await API.call({action:'fleet-batch-close',id:fleetBatch.id,revision:fleetBatch.revision});
  history.replaceState(null,'','/bill/');fleetBatch=null;view='invoices';render();return;
 }
 if(action==='batch-return'){
  if(!await abandon())return;dirty=false;
  const url=new URL('/app/?invoiceBatch=1',location.href);
  if(window.parent!==window&&window.frameElement?.id==='pack-frame-app-bill')window.parent.postMessage({type:'robisie-pack-open-url',url:url.href},location.origin);
  else location.href=url.href;
 }
}
function scheduleSearch(){clearTimeout(searchTimer);const generation=++searchGeneration;searchTimer=setTimeout(async()=>{try{const rows=await API.call({action:'search',...filters}),evidence=await API.paymentEvidence(rows).catch(()=>null);if(generation===searchGeneration&&view==='invoices'){paymentEvidence=evidence;for(const r of rows){const i=data.invoices.findIndex(x=>x.id===r.id);if(i<0)data.invoices.push(r);else data.invoices[i]=r;}renderInvoiceResults(filtered());}}catch(err){toast(err.message);}},350);}
function investmentLink(r){const s=r.investment_link??r.payload?.source;return ['robisie','cleanfleet','billing'].includes(s?.app)?s:null;}
function investmentLabel(r){const s=investmentLink(r);if(!s)return 'Brak powiązania';const group=s.app==='robisie'?'projects':s.app==='billing'?'billing':'companies',item=(data.sources?.[group]||[]).find(x=>x.id===s.id);return (s.app==='robisie'?'Robisię':'CleanFleet')+' · '+(item?.name||s.id);}
async function assignInvestmentInvoice(options){const result=await API.assignKsef(options);if(result.billInvoice){data.invoices=data.invoices.map(row=>row.id===result.billInvoice.id?result.billInvoice:row);if(selected?.id===result.billInvoice.id)selected=result.billInvoice;}return result;}
function investmentPanel(r){if(!r.number)return '';return `<div class="card"><h2>Powiązanie wewnętrzne</h2><p>${e(investmentLabel(r))}</p>${button('investment-link','Przypisz / zmień inwestycję')}<p class="muted">Nie zmienia PDF ani KSeF.</p></div>`;}
function filtered(){return data.invoices.filter(r=>{const p=r.payload,q=filters.q.toLocaleLowerCase('pl');return(!filters.investment||(filters.investment==='none'?!investmentLink(r):investmentLink(r)?.app===filters.investment))&&(!filters.month||p.issueDate?.startsWith(filters.month))&&(!filters.brand||p.brand===filters.brand)&&(!filters.status||r.status===filters.status)&&(!q||[r.number,r.ksef_number,p.buyer?.name,p.buyer?.nip,p.recipient?.name,...(p.lines||[]).map(l=>l.name)].join(' ').toLocaleLowerCase('pl').includes(q));});}
function invoiceMetrics(rows){
 const {paid,unpaid}=invoicePaymentSummary(rows,C.invoiceAmount,paymentFor,row=>settled(row).total);
 const paymentTile=(label,kind,summary)=>{
  const amounts=['PLN','EUR'].filter(currency=>summary.amounts.has(currency));
  const values=amounts.length?amounts.map(currency=>C.money(summary.amounts.get(currency),currency)):[C.money(0)];
  return `<div class="metric metric-${kind}"><small>${label}</small><strong>${summary.count}</strong><div class="metric-amounts">${values.map(value=>`<span>${e(value)}</span>`).join('')}</div></div>`;
 };
 return `<div class="metric"><small>Wystawione</small><strong>${rows.filter(r=>r.number).length}</strong></div>
  ${paymentTile('Zapłacone','paid',paid)}${paymentTile('Niezapłacone','unpaid',unpaid)}
  <div class="metric"><small>Szkice</small><strong>${rows.filter(r=>r.status==='draft').length}</strong></div>
  <div class="metric"><small>Do sprawdzenia</small><strong>${rows.filter(r=>['issued','pending','sending','uncertain'].includes(r.status)).length}</strong></div>`;
}
function renderInvoiceResults(rows){
 $('#invoice-metrics').innerHTML=invoiceMetrics(rows);
 $('#invoice-results').innerHTML=invoiceRows(rows);
}
function list(){const rows=filtered();return `${data.familyWarning?'<p class="notice">'+e(data.familyWarning)+'</p>':''}<div class="metrics" id="invoice-metrics" aria-label="Podsumowanie listy faktur">${invoiceMetrics(rows)}</div>${!data.ksefConfigured?'<div class="notice">Brak konfiguracji KSeF dla tego konta. Zapisz token w CleanFleet → Dokumenty księgowe → KSeF.</div>':''}<div class="filters"><input id="search" type="search" aria-label="Szukaj faktury" placeholder="Numer, KSeF, kontrahent, NIP…" value="${e(filters.q)}"><input id="month" type="month" aria-label="Miesiąc wystawienia" value="${e(filters.month)}"><select id="brand-filter" aria-label="Marka"><option value="">Obie marki</option>${Object.keys(C.logos).map(v=>`<option value="${v}" ${filters.brand===v?'selected':''}>${brandName(v)}</option>`).join('')}</select><select id="status-filter" aria-label="Status"><option value="">Wszystkie statusy</option>${Object.entries(C.labels).map(([v,l])=>`<option value="${v}" ${filters.status===v?'selected':''}>${l}</option>`).join('')}</select><select id="investment-filter" aria-label="Powiązanie"><option value="">Wszystkie powiązania</option>${[['none','Nieprzypisane'],['robisie','Robisię'],['cleanfleet','CleanFleet — firmy'],['billing','CleanFleet — spółki rozliczeniowe']].map(([v,l])=>`<option value="${v}" ${filters.investment===v?'selected':''}>${l}</option>`).join('')}</select></div><div id="invoice-results">${invoiceRows(rows)}</div>`;}
function safeTotal(p){try{return C.money(C.invoiceAmount(p),p.currency);}catch{return 'Do uzupełnienia';}}
function settled(row){return invoiceSettlement(row,data.invoices,C.invoiceAmount);}
function paymentFor(row){
 const source=row.investment_link??row.payload?.source??{},total=settled(row).total/100;
 const mark={...(data.payments||[]).find(p=>p.invoice_id===row.id),total};
 if(!paymentEvidence)return paymentStatus(row,null,mark);
 const project=source.app==='robisie'?paymentEvidence.projects.get(source.id):null;
 const direct=project?.invoiceSettlements?.find(r=>r.id===row.id);
 if(source.fleetId&&paymentEvidence.fleet.has(source.fleetId))return paymentStatus(row,{kind:'cleanfleet',total,paid:paymentEvidence.fleet.get(source.fleetId)},mark);
 const link=paymentEvidence.salesLinks?.get(row.ksef_number);
 const document=link?.document;
 const linkedProject=link&&(source.app!=='robisie'||source.id===link.project_id)?paymentEvidence.projects.get(link.project_id):null;
 const linked=linkedProject?.invoiceSettlements?.find(r=>r.id===document?.id&&r.number===row.number&&Number(r.total)===total);
 if(!direct&&linked&&row.status==='accepted'&&row.payload.currency==='PLN'&&document.payload?.currency==='PLN'&&
    !document.referenceOnly&&document.number===row.number&&Number(document.grossAmount)===total){
  const linkedSource={kind:'robisie',total,project:linkedProject,settlementId:linked.id};
  const recorded=paymentStatus({...row,payload:{...row.payload,paid:null}},linkedSource,null);
  const current=paymentStatus(row,linkedSource,recorded.state==='paid'?{...mark,manual_paid:false}:mark);
  return recorded.received>0?{...current,robisieReceived:recorded.received}:current;
 }
 if(paymentEvidence.legacyFleet?.get(row.id)===true){
  return {...paymentStatus(row,{kind:'cleanfleet',total,paid:true},mark),legacyFleetPaid:true};
 }
 return paymentStatus(row,project?{kind:'robisie',total,project}:null,mark);
}
function paymentMarkup(row){
 let status;try{status=paymentFor(row);}catch{return '';}
 if(row.status==='draft'||row.payload?.correction)return '';
 const labels={paid:'Zapłacona',partial:'Zapłacona częściowo',unpaid:'Nieopłacona',unknown:'Brak danych o wpłacie',manual_paid:'Zapłacona ręcznie'};
 const amount=['unknown','manual_paid'].includes(status.state)?'':` · Otrzymano ${C.money(Math.round(status.received*100),row.payload.currency)} · Pozostało ${C.money(Math.round(status.remaining*100),row.payload.currency)}`;
 const correctionAmount=settled(row).corrections.length?` · Należność po korektach ${C.money(settled(row).total,row.payload.currency)}`:'';
 const evidence=status.evidence==='bank'?` · Potwierdzono wyciągiem${status.payments?.length?' · '+e(status.payments.at(-1).date):''}`:status.evidence==='manual'?' · bez daty i kwoty wpłaty':'';
 const robisie=status.robisieReceived==null?'':` · Wpłata w ROBISIĘ: ${C.money(Math.round(status.robisieReceived*100),row.payload.currency)}`;
 const cleanfleet=status.legacyFleetPaid?' · Potwierdzono w CleanFleet':'';
 const bank=status.evidence==='bank'&&status.payments?.length?`<details class="bill-bank-payments"><summary>Wpłaty z wyciągu (${status.payments.length})</summary>${status.payments.map(p=>`<div>${e(p.date)} · ${e(C.money(p.amountCents,row.payload.currency))} · ${e(p.statement)}</div>`).join('')}</details>`:'';
 const source=investmentLink(row);
 const action=source?.app==='robisie'&&source.id&&!['paid'].includes(status.state)&&row.payload.currency==='PLN'?`<button type="button" data-action="record-payment" data-id="${e(row.id)}">Zapisz wpływ</button>`:'';
 const mark=(data.payments||[]).find(p=>p.invoice_id===row.id);
 const manual=status.evidence==='bank'?'':mark?.manual_paid?button('payment-mark','Cofnij oznaczenie','',`data-id="${e(row.id)}" data-paid="false"`):button('payment-mark','Zapłacona','',`data-id="${e(row.id)}" data-paid="true"`);
 const proposals=bankProposalMarkup(row,mark);
 const receipt=(data.receipts||[]).find(r=>r.invoice_id===row.id);
 const hasPayment=mark?.manual_paid||Number(mark?.bank_cents)>0;
 const receiptAction=hasPayment&&receipt?.state!=='sent'&&receipt?.state!=='sending'&&receipt?.state!=='uncertain'?button('receipt-preview','Wyślij potwierdzenie wpłaty','',`data-id="${e(row.id)}"`):receipt?.state==='sent'?`<small>Potwierdzenie wpłaty wysłano ${e(receipt.sent_at?.slice(0,10)||'')}</small>`:'';
 return `<div class="bill-payment-state ${status.state}"><span><strong>Wpłata: ${labels[status.state]}</strong>${e(correctionAmount)}${e(amount)}${e(evidence)}${e(robisie)}${e(cleanfleet)}${bank}</span>${action}${isOverdue(row)?button('reminder-preview','Wyślij przypomnienie','',`data-id="${e(row.id)}"`):''}${receiptAction}${manual}</div>${proposals}`;
}
function bankProposalMarkup(row,mark){
 const confirmed=(mark?.bank_payments||[]).filter(p=>p.confirmed&&p.incomeId);
 const choices=mark?.bank_candidates||[];
 return `${confirmed.map(p=>`<div class="bank-link-confirmed">Powiązanie przelewu zatwierdzone przez Ciebie. ${button('bank-unlink','Cofnij powiązanie','',`data-id="${e(row.id)}" data-income="${e(p.incomeId)}"`)}</div>`).join('')}${choices.length?`<details class="bank-proposals"><summary>Proponowane powiązania płatności (${choices.length})</summary><p>Zgodna kwota i podobne dane płatnika. Sprawdź przelew i zatwierdź właściwe powiązanie.</p>${choices.map(p=>`<div class="bank-proposal"><strong>${e(p.date)} · ${e(C.money(p.amountCents,row.payload.currency))}</strong><span>${e(p.sender)}</span><span>${e(p.title)}</span><small>${e(p.statement)}</small><small>${e(p.reason)}</small>${p.otherInvoices?`<p class="notice">Ten przelew pasuje też do innych faktur (${e(p.otherInvoices)}). Wybierz właściwą — przelew można powiązać tylko raz.</p>`:''}${button('bank-link-review','Sprawdź i powiąż','',`data-id="${e(row.id)}" data-income="${e(p.incomeId)}"`)}</div>`).join('')}</details>`:''}`;
}
function isOverdue(row){try{const due=row.payload?.dueDate;if(!row.number||row.status==='draft'||row.payload?.correction||!/^\d{4}-\d{2}-\d{2}$/.test(due||'')||due>=C.today()||settled(row).total<=0)return false;return !['paid','manual_paid'].includes(paymentFor(row).state);}catch{return false;}}
function invoiceRows(rows){return `<p class="muted">${rows.length} dokumentów ${filters.month?button('clear-month','Wyczyść miesiąc'):''}</p><div class="invoice-list">${invoiceGroups(rows,data.invoices).map(r=>{const overdue=isOverdue(r);return `<div class="invoice-entry ${r.related?'invoice-related':''} ${overdue?'invoice-overdue':''}"><button class="invoice-row" data-action="open" data-id="${e(r.id)}"><span><strong>${e(r.number||'Szkic · bez numeru')}</strong><small>${e(r.payload.buyer?.name||'Kontrahent do uzupełnienia')} · ${e(brandName(r.payload.brand))}</small>${r.number?`<small>${e(investmentLabel(r))}</small>`:''}<small>${e(r.payload.issueDate)}${r.outsideFilter?' · Dokument powiązany spoza filtra':''}${r.payload.correction?' · Korekta do '+e(r.payload.correction.references[0].number):''}${r.ksef_number?' · '+e(r.ksef_number):''}</small>${overdue?`<small class="overdue-label">Po terminie · termin płatności: ${e(r.payload.dueDate.split('-').reverse().join('.'))}</small>`:''}</span><span class="invoice-amount"><strong>${e(safeTotal(r.payload))}</strong>${!r.payload.correction&&r.number&&settled(r).corrections.length?`<small>Po korektach: ${e(C.money(settled(r).total,r.payload.currency))}</small>`:''}<small><span class="tag ${e(r.status)}">${e(C.labels[r.status])}</span></small></span></button>${paymentMarkup(r)}</div>`;}).join('')||'<div class="card empty">Nie znaleziono faktur. Dodaj pierwszą albo zmień filtry.</div>'}</div>`;}
function partyFields(p={},prefix='buyer'){
 const company=C.partyKind(p)==='company',required=prefix==='recipient'?'':'required ';
 return `<div class="party-fields" data-party-prefix="${prefix}" style="display:contents">${select(prefix+'Kind','Typ kontrahenta',[['person','Osoba prywatna'],['company','Firma']],company?'company':'person').replace('class="field"','class="field wide"')}<label class="field wide"><span data-party-name-label>${company?'Pełna nazwa firmy':'Imię i nazwisko'}</span><input name="${prefix}Name" value="${e(p.name||'')}" maxlength="512" ${required}></label><div data-company-only style="display:contents" ${company?'':'hidden'}>${select(prefix+'Country','Kraj',C.EU_COUNTRIES,C.partyCountry(p))}${field(prefix+'Nip','NIP / numer VAT firmy',p.nip||'','text',`inputmode="text" maxlength="15" ${company?'required':'disabled'}`)}<div class="field registry-action"><span>Dane firmy z rejestru</span>${button('lookup-nip','Pobierz dane po NIP','',`data-prefix="${prefix}"`)}</div>${field(prefix+'Regon','REGON (opcjonalnie)',p.regon||'','text',`inputmode="numeric" maxlength="14" ${company?'':'disabled'}`)}${field(prefix+'Krs','KRS (opcjonalnie)',p.krs||'','text',`inputmode="numeric" maxlength="10" ${company?'':'disabled'}`)}<p class="muted wide" data-registry-note role="status">${data.settings.gusConfigured?'Źródło: GUS / REGON (MF jako źródło dodatkowe).':'Źródło: wykaz MF. GUS nieaktywny — brak klucza w Ustawieniach.'} Sprawdź pełną nazwę działalności; możesz ją uzupełnić ręcznie.</p></div>${field(prefix+'Address','Ulica, numer budynku i lokalu',p.address||'','text',required+'maxlength="512"')}${field(prefix+'City','Kod pocztowy i miejscowość',p.city||'','text',required+'maxlength="512"')}${field(prefix+'Email','E-mail (opcjonalnie)',p.email||'','email','maxlength="254"')}${field(prefix+'Phone','Telefon (opcjonalnie)',p.phone||'','tel','maxlength="30"')}</div>`;
}
function partyFromValues(values,prefix){const kind=values.get(prefix+'Kind')||C.partyKind({nip:values.get(prefix+'Nip')});return {kind,name:values.get(prefix+'Name')||'',nip:kind==='company'?values.get(prefix+'Nip')||'':'',address:values.get(prefix+'Address')||'',city:values.get(prefix+'City')||'',country:values.get(prefix+'Country')||'PL',email:values.get(prefix+'Email')||'',phone:values.get(prefix+'Phone')||'',regon:kind==='company'?values.get(prefix+'Regon')||'':'',krs:kind==='company'?values.get(prefix+'Krs')||'':''};}
function syncPartyType(root){const prefix=root.dataset.partyPrefix,company=root.querySelector(`[name="${prefix}Kind"]`).value==='company';root.querySelector('[data-company-only]').hidden=!company;root.querySelector('[data-party-name-label]').textContent=company?'Pełna nazwa firmy':'Imię i nazwisko';for(const suffix of ['Nip','Regon','Krs']){const input=root.querySelector(`[name="${prefix}${suffix}"]`);input.disabled=!company;input.required=company&&suffix==='Nip';}root.querySelector('[data-registry-note]').textContent=`${data.settings.gusConfigured?'Źródło: GUS / REGON (MF jako źródło dodatkowe).':'Źródło: wykaz MF. GUS nieaktywny — brak klucza w Ustawieniach.'} Sprawdź pełną nazwę działalności; możesz ją uzupełnić ręcznie.`;}
async function lookupParty(prefix){
 if(!['buyer','recipient'].includes(prefix))return;const root=document.querySelector(`[data-party-prefix="${prefix}"]`);if(!root||root.querySelector(`[name="${prefix}Kind"]`).value!=='company')return;if(root.querySelector(`[name="${prefix}Country"]`).value!=='PL')throw Error('GUS i MF wyszukują polskie NIP-y. Dane niemieckiej firmy wpisz ręcznie lub wybierz z bazy.');
 const keys=['Kind','Country','Name','Nip','Address','City','Regon','Krs'],snapshot=()=>JSON.stringify(keys.map(k=>root.querySelector(`[name="${prefix}${k}"]`).value)),before=snapshot(),nip=root.querySelector(`[name="${prefix}Nip"]`).value,note=root.querySelector('[data-registry-note]');
 note.textContent='Pobieranie danych z rejestru…';
 try{const result=await API.call({action:'lookup-nip',nip});if(!root.isConnected)return;if(snapshot()!==before){note.textContent='Dane zmieniły się podczas pobierania. Kliknij ponownie, aby je uzupełnić.';return;}for(const [suffix,key] of [['Name','name'],['Nip','nip'],['Address','address'],['City','city'],['Regon','regon'],['Krs','krs']])root.querySelector(`[name="${prefix}${suffix}"]`).value=result.buyer[key]||'';note.textContent=`Źródło: ${result.source}, stan na ${result.date}. ${result.warning||'Sprawdź dane przed zapisaniem.'}`;if(view==='edit'){readEditor();updateBuyerSummary();dirty=true;const state=$('#draft-state');if(state)state.textContent='Niezapisane zmiany';}}
 catch(err){if(root.isConnected)note.textContent=err.message;throw err;}
}
function correctionPanel(p,editable=false){const c=p.correction;if(!c)return '';return `<div class="card"><h2>Faktura korygująca</h2><p>Do faktury <strong>${e(c.references[0].number)}</strong> z ${e(c.references[0].issueDate)}<br><span class="status-number">${c.references[0].ksefNumber?'KSeF: '+e(c.references[0].ksefNumber):'Faktura zewnętrzna — brak numeru KSeF'}</span></p><p><strong>Nabywca przed korektą:</strong><br>${e(c.before.buyer.name)}<br>${e(c.before.buyer.address)}, ${e(c.before.buyer.city)}</p>${editable?`<div class="grid">${select('correctionMode','Rodzaj korekty',[['data','Nazwa / adres nabywcy — bez zmiany kwot'],['amount','Kwoty / pozycje (także do zera)'],['tax','VAT / odwrotne obciążenie — bez zmiany kwot']],c.mode)}${field('correctionReason','Przyczyna korekty',c.reason,'text','required maxlength="256"')}</div>${c.mode==='amount'?button('zero-correction','Skoryguj wszystkie pozycje do zera','danger'):''}`:`<p>Przyczyna: ${e(c.reason)}</p>`}<p>VAT przed korektą: ${e(C.vatLabel(c.before))} → po korekcie: ${e(C.vatLabel({...p,vatTreatment:p.vatTreatment||C.defaultVat(p.buyer)}))}</p><p class="notice">Przed korektą: <strong>${e(C.money(C.total(c.before),p.currency))}</strong><br>Po korekcie: <strong>${e(C.money(C.total(p),p.currency))}</strong><br>Zmiana należności: <strong>${e(safeTotal(p))}</strong></p><p class="muted">Oryginał pozostaje bez zmian. Korekta zachowuje NIP nabywcy i walutę. Pełną nazwę możesz wpisać ręcznie w polu nabywcy.</p></div>`;}
function syncCorrectionControls(){if(!editor?.payload?.correction)return;const p=editor.payload,c=p.correction;let selectors=['[name="currency"]','[name="saleDate"]','[name="buyerNip"]','[name="buyerCountry"]','[name="buyerKind"]','#recipient-enabled','#recipient-fields input','#recipient-fields select','#source-select','#party-select'];if(['data','tax'].includes(c.mode))selectors.push('[data-line] input','[data-action="add-line"]','[data-action="remove-line"]','[name="payment"]','[name="bank"]');if(fleetCorrectionHasWashChanges(c))selectors.push('[name=correctionMode]','[data-action=add-line]','[data-action=remove-line]');
 if(editor.number&&c.fleetAddedWashIds?.length)selectors.push('[data-line] input','[data-line] select','[name=globalDiscount]');for(const node of document.querySelectorAll(selectors.join(',')))node.disabled=true;}
function buyerReady(buyer){try{C.party(buyer);return true;}catch{return false;}}
function buyerSummary(buyer={}){
 const ready=buyerReady(buyer),country=C.EU_COUNTRIES.find(([code])=>code===C.partyCountry(buyer))?.[1]||C.partyCountry(buyer);
 return `<div class="buyer-summary-copy"><span class="buyer-status ${ready?'complete':''}">${ready?'✓ Nabywca faktury':buyer.name?'Dane nabywcy do uzupełnienia':'Wybierz nabywcę faktury'}</span><strong>${e(buyer.name||'Nie wybrano nabywcy')}</strong>${buyer.name?`<span>${e([C.partyKind(buyer)==='company'?'NIP / VAT: '+(buyer.nip||'do uzupełnienia'):'Osoba prywatna',country].filter(Boolean).join(' · '))}</span><span>${e([buyer.address,buyer.city].filter(Boolean).join(', '))}</span>`:'<span>Wczytaj dane z aplikacji, wybierz kontrahenta albo wpisz je ręcznie.</span>'}</div>`;
}
function buyerPanel(p,expanded){
 const ready=buyerReady(p.buyer),hasName=!!String(p.buyer?.name||'').trim();
 return `<div class="buyer-summary"><div id="buyer-summary" aria-live="polite">${buyerSummary(p.buyer)}</div><div class="buyer-summary-actions">${button('buyer-change',hasName?'Zmień nabywcę':'Wybierz nabywcę','','aria-controls="buyer-choice"')}${button('buyer-edit','Edytuj dane','','aria-controls="buyer-details"')}</div></div><details id="buyer-choice" class="buyer-section" ${(expanded?.choice??!hasName)?'open':''}><summary>Wczytaj lub zmień nabywcę</summary><div class="buyer-section-body"><label class="field" style="margin-bottom:18px">Z CleanFleet / Robisię<select id="source-select"><option value="">Wybierz inne dane z aplikacji…</option><optgroup label="CleanFleet — firmy">${(data.sources?.companies||[]).map(r=>`<option value="cleanfleet:${r.id}" ${p.source?.app==='cleanfleet'&&p.source.id===r.id?'selected':''}>${e(r.name)}</option>`).join('')}</optgroup><optgroup label="CleanFleet — spółki rozliczeniowe">${(data.sources?.billing||[]).map(r=>`<option value="billing:${r.id}" ${p.source?.app==='billing'&&p.source.id===r.id?'selected':''}>${e(r.name)}</option>`).join('')}</optgroup><optgroup label="Robisię — inwestycje">${(data.sources?.projects||[]).map(r=>`<option value="robisie:${r.id}" ${p.source?.app==='robisie'&&p.source.id===r.id?'selected':''}>${e(r.name)} · ${e(r.number)}</option>`).join('')}</optgroup></select></label><p class="muted">To opcjonalny sposób wczytania danych. Dla inwestycji możesz też wybrać kwotę przy pozycji faktury.</p><div class="grid"><label class="field wide">Z kontrahentów<select id="party-select"><option value="">Wybierz kontrahenta…</option>${data.parties.map(r=>`<option value="${r.id}">${e(r.payload.name)}${r.payload.nip?' · '+e(r.payload.nip):''}</option>`).join('')}</select></label></div>${button('buyer-manual','Wpisz ręcznie')}</div></details><details id="buyer-details" class="buyer-section" ${(!ready&&(hasName||expanded?.fields)||expanded?.fields)?'open':''}><summary>Pełne dane nabywcy</summary><div class="buyer-section-body"><div class="grid">${partyFields(p.buyer)}</div><div class="row" style="margin-top:16px">${button('save-buyer','Zapisz nabywcę w bazie kontrahentów')}</div></div></details>`;
}
function updateBuyerSummary(){const form=$('#invoice-form'),summary=$('#buyer-summary');if(form&&summary)summary.innerHTML=buyerSummary(partyFromValues(new FormData(form),'buyer'));}
function resetBuyerPanels(){const choice=$('#buyer-choice'),fields=$('#buyer-details');if(choice)choice.open=!editor.payload.buyer?.name;if(fields)fields.open=!buyerReady(editor.payload.buyer);}
function positionSources(p){
 if(editor.number||p.correction||isFleet(editor)||['advance','final'].includes(p.documentType))return '';
 return `<div class="row">${button('positions-robisie','Wczytaj z Robisię')}${editor.status==='draft'?'':button('positions-fleet','Wczytaj z CleanFleet')}</div>`;
}
function showImportedPositions(){
 closeModal();render();
 $('#invoice-positions')?.scrollIntoView({block:'start'});
 $('#invoice-positions')?.focus({preventScroll:true});
}
function confirmReplacingPositions(){
 const p=editor.payload,initial=C.newInvoice(p.brand).lines[0],line=p.lines[0];
 const untouched=p.lines.length===1&&line.name===initial.name&&line.unit===initial.unit&&Number(line.qty)===1&&Number(line.price)===0&&!Number(line.discount);
 return (untouched&&!Number(p.globalDiscount))||window.confirm('Zastąpić bieżące pozycje i rabat danymi z aplikacji?');
}
function robisiePositions(){
 const projects=data.sources?.projects||[];
 const current=editor.payload.source?.app==='robisie'?editor.payload.source.id:'';
 modal('Pozycje z Robisię',`<form id="robisie-positions-form"><label class="field">Inwestycja<select name="project" required><option value="">Wybierz inwestycję…</option>${projects.map(row=>`<option value="${e(row.id)}" ${row.id===current?'selected':''}>${e(row.name)} · ${e(row.number)}</option>`).join('')}</select></label><div id="robisie-position-options" aria-live="polite"></div><footer>${button('close-modal','Anuluj')}${button('positions-load-robisie','Pokaż kwoty','primary')}</footer></form>`);
}
async function loadRobisiePositions(){
 const form=$('#robisie-positions-form'),project=form.elements.project.value;
 if(!project){form.elements.project.reportValidity();return;}
 const seed=await API.call({action:'source',app:'robisie',id:project});
 if(!form.isConnected||form.elements.project.value!==project)return;
 const options=seed.amountOptions.filter(option=>!option.redundant&&Number(option.amount)>0);
 const choices=options.map(option=>`<option value="${e(option.id)}">${e(option.label)} · ${e(C.money(Math.round(Number(option.amount)*100),'PLN'))}</option>`).join('');
 const detailed=seed.detailed?.lines?.length?`<option value="detailed">Kalkulacja końcowa — pozycje robocizny · ${e(C.money(Math.round(Number(seed.detailed.total)*100),'PLN'))}</option>`:'';
 if(!choices&&!detailed){$('#robisie-position-options').textContent=seed.detailed?.error||'Brak kwot do wczytania.';return;}
 const materialAmounts=seed.materialAmounts;
 const materials=materialAmounts?.charged>0?`<p class="muted small">Wartość materiałów: ${e(C.money(Math.round(materialAmounts.charged*100),'PLN'))} · wpłaty na materiały: ${e(C.money(Math.round(materialAmounts.advances*100),'PLN'))}</p>`:'';
 $('#robisie-position-options').innerHTML=`<label class="field">Co wczytać<select name="choice" required><option value="">Wybierz należność lub kalkulację…</option>${choices}${detailed}</select></label>${materials}${detailed?`<p class="muted small">${e(seed.detailed.notice)}</p>`:''}<div class="row">${button('positions-apply-robisie','Wczytaj pozycje','primary')}</div>`;
 form.positionSeed=seed;
}
async function applyRobisiePositions(){
 const form=$('#robisie-positions-form'),seed=form.positionSeed,choice=form.elements.choice.value;
 if(!choice){form.elements.choice.reportValidity();return;}
 if(!seed||seed.source.id!==form.elements.project.value)return;
 const detailed=choice==='detailed',option=seed.amountOptions.find(item=>item.id===choice);
 if(!detailed&&!option)return;
 if(option?.stageId){
  const rows=await API.call({action:'search',sourceApp:'robisie',sourceId:seed.source.id,stageId:option.stageId});
  if(rows.some(row=>row.id!==editor.id))throw Error('Ten etap ma już fakturę lub szkic w Bill.');
 }
 if(!form.isConnected||form.elements.project.value!==seed.source.id||form.elements.choice.value!==choice)return;
 readEditor();
 if(!confirmReplacingPositions())return;
 const p=editor.payload;
 p.source={...seed.source,invoiceMode:detailed?'detailed':'simple',...(option?.stageId?{stageId:option.stageId}:{})};
 p.currency=seed.currency;
 p.globalDiscount='0';
 p.lines=detailed?structuredClone(seed.detailed.lines):[{name:option.description,unit:'szt.',qty:'1',price:option.amount}];
 investmentAmounts={id:seed.source.id,options:seed.amountOptions,detailed:seed.detailed};
 dirty=true;showImportedPositions();
}
function fleetPositions(){
 const companies=(data.sources?.companies||[]).map(row=>[row.id+':',row.name]);
 const billing=(data.sources?.billing||[]).map(row=>[row.company_id+':'+row.id,row.name+' ('+row.currency+')']);
 modal('Pozycje z CleanFleet',`<form id="fleet-positions-form"><div class="grid"><label class="field">Firma lub spółka rozliczeniowa<select name="company" required><option value="">Wybierz firmę lub spółkę…</option><optgroup label="Firmy">${companies.map(([value,name])=>`<option value="${e(value)}">${e(name)}</option>`).join('')}</optgroup><optgroup label="Spółki rozliczeniowe">${billing.map(([value,name])=>`<option value="${e(value)}">${e(name)}</option>`).join('')}</optgroup></select></label>${field('period','Miesiąc prania',editor.payload.saleDate.slice(0,7),'month','required')}</div><div id="fleet-position-options" aria-live="polite"></div><footer>${button('close-modal','Anuluj')}${button('positions-load-fleet','Pokaż prania','primary')}</footer></form>`);
}
async function loadFleetPositions(){
 const form=$('#fleet-positions-form'),company=form.elements.company.value,period=form.elements.period.value;
 if(!form.reportValidity())return;
 const [companyId,billingCompanyId]=company.split(':');
 const rows=await API.call({action:'fleet-source-washes',companyId,billingCompanyId,period});
 if(!form.isConnected||form.elements.company.value!==company||form.elements.period.value!==period)return;
 const host=$('#fleet-position-options');
 if(!rows.length){host.textContent='Brak zatwierdzonych prań do zafakturowania dla wybranego miesiąca.';return;}
 form.washSelection={company,companyId,billingCompanyId,period,rows};
 const currencies=[...new Set(rows.map(row=>row.currency))];
 host.innerHTML=`<fieldset><legend>Prania do wczytania</legend><div class="row">${currencies.map(currency=>button('positions-select-fleet','Zaznacz wszystkie w '+e(currency),'',`data-currency="${e(currency)}"`)).join('')}</div>${rows.map(row=>`<label class="row"><input type="checkbox" name="wash" value="${e(row.id)}"> ${e(row.plate)} · ${e(row.wash_date)} · ${e(C.money(Math.round(Number(row.cost)*100),row.currency))}</label>`).join('')}</fieldset><p role="status" id="fleet-position-total">Wybierz prania.</p><div class="row">${button('positions-apply-fleet','Wczytaj wybrane i zapisz szkic','primary')}</div>`;
}
function selectedSourceWashes(form){
 const values=new Set(new FormData(form).getAll('wash'));
 return (form.washSelection?.rows||[]).filter(row=>values.has(row.id));
}
function showFleetSelection(form){
 const totals=new Map();
 for(const row of selectedSourceWashes(form))totals.set(row.currency,(totals.get(row.currency)||0)+Math.round(Number(row.cost)*100));
 $('#fleet-position-total').textContent=[...totals].map(([currency,cents])=>C.money(cents,currency)).join(' + ')||'Wybierz prania.';
}
async function applyFleetPositions(){
 const form=$('#fleet-positions-form'),selection=form.washSelection;
 if(!selection||form.elements.company.value!==selection.company||form.elements.period.value!==selection.period)return;
 const rows=selectedSourceWashes(form);
 if(rows.length<1||rows.length>200)throw Error('Wybierz od 1 do 200 prań.');
 if(new Set(rows.map(row=>row.currency)).size!==1)throw Error('Wybierz prania w jednej walucie.');
 const expectedCents=rows.reduce((sum,row)=>sum+Math.round(Number(row.cost)*100),0);
 if(expectedCents<=0)throw Error('Suma wybranych prań musi być większa od zera.');
 readEditor();
 if(!confirmReplacingPositions())return;
 const p=editor.payload;
 const row=await API.call({action:'fleet-create',id:editor.id,companyId:selection.companyId,billingCompanyId:selection.billingCompanyId,period:selection.period,recordIds:rows.map(wash=>wash.id),expectedCents,description:'Czyszczenie wnętrza pojazdu',editorDraft:p});
 if(!row||row.status!=='draft')throw Error('Ten szkic został już wystawiony. Otwórz fakturę z listy.');
 editor=structuredClone(row);
 data.invoices=[row,...data.invoices.filter(invoice=>invoice.id!==row.id)];
 investmentAmounts={id:null,options:[]};
 dirty=false;showImportedPositions();
 toast('Wczytano prania i zapisano szkic powiązany z CleanFleet.');
}
function edit(buyerExpanded=null){const p=editor.payload;if(!p.correction&&!editor.number)p.vatTreatment=C.defaultVat(p.buyer);const fleet=isFleet(editor),fleetStandard=fleet&&(!p.documentType||p.documentType==='standard'),fleetWithoutDiscount=fleet&&/^0+(?:[.,]0+)?$/.test(String(p.globalDiscount||'0').trim());return `${isFleet(editor)?`<div class="notice">${isFleetLines(editor)?'Każde auto to osobna pozycja z tablicą i ceną prania. Zachowaj tablice w nazwach. Bez osobnego załącznika.':'Jedna pozycja i suma wybranych aut.'} Możesz zmienić opis i dane faktury. ${editor.number?'Zapis zmian aktualizuje rozliczenie w CleanFleet.':'Aby zmienić auta lub kwotę, usuń szkic i wybierz je ponownie w CleanFleet.'}</div>`:''}<form id="invoice-form" data-editor-id="${e(editor.id||'')}">${correctionPanel(p,true)}<div class="card"><div class="row" style="justify-content:space-between;margin-bottom:16px"><h2>Dokument</h2><img id="brand-logo" class="preview-logo" src="${C.logos[p.brand]}" alt="${brandName(p.brand)}"></div><div class="grid">${fleetStandard?'<div class="field">Rodzaj dokumentu<p>Faktura</p></div>':p.correction?'':select('documentType','Rodzaj dokumentu',[['standard','Faktura'],['advance','Faktura zaliczkowa'],['final','Faktura końcowa']],p.documentType||'standard')}${select('brand','Logo na fakturze',[['cleanfleet','CleanFleet'],['robisie','Robisię']],p.brand)}<div class="field">Numer<p class="notice">${editor.number?e(editor.number):nextNumber(p.issueDate,!!p.correction)+' <span class="small">(nadany dopiero przy wystawieniu)</span>'}</p></div>${field('issueDate','Data wystawienia',p.issueDate,'date','required')}${editor.number?'<p class="muted">Data wystawienia musi pozostać w miesiącu nadanego numeru.</p>':''}${p.documentType==='advance'?'':field('saleDate','Data wykonania usługi',p.saleDate,'date','required')}${field('dueDate','Termin płatności',p.dueDate,'date','required')}${select('currency','Waluta',[['PLN','PLN'],['EUR','EUR']],p.currency)}</div><div class="grid">${field('orderNumber','Numer zamówienia (opcjonalnie)',p.orderNumber||'','text','maxlength="100"')}${field('contractNumber','Numer umowy (opcjonalnie)',p.contractNumber||'','text','maxlength="100"')}</div></div><div class="card"><h2>Nabywca</h2>${buyerPanel(p,buyerExpanded)}<details style="margin-top:20px" ${p.recipient?'open':''}><summary>Odbiorca inny niż nabywca</summary><label class="row" style="margin:16px 0"><input type="checkbox" id="recipient-enabled" ${p.recipient?'checked':''}> Osobny odbiorca</label><div id="recipient-fields" class="grid" ${p.recipient?'':'hidden'}>${partyFields(p.recipient||{},'recipient')}</div></details></div><div class="card"><h2 id="invoice-positions" tabindex="-1">Pozycje faktury</h2>${positionSources(p)}<p class="muted">VAT: ${e(C.vatLabel({...p,vatTreatment:p.vatTreatment||C.defaultVat(p.buyer)}))}. ${e(C.vatNotice({...p,vatTreatment:p.vatTreatment||C.defaultVat(p.buyer)}))} Wybierz stawki zgodne z rozliczeniem tej sprzedaży.</p>${p.source?.app==='robisie'?`<p class="muted">Kwoty pochodzą z wybranej inwestycji. Wybór zastąpi opis, ilość i cenę tylko tej pozycji. Wartości zerowe i nadpłaty są niedostępne.</p>${button('refresh-amounts','Odśwież kwoty z inwestycji')}`:''}${p.documentType==='final'?`<label class="field">Wybierz przyjęte w KSeF faktury zaliczkowe<select id="advance-refs" multiple size="4">${data.invoices.filter(r=>r.status==='accepted'&&r.ksef_number&&r.payload.documentType==='advance').map(r=>`<option value="${e(r.id)}" ${(p.advances||[]).some(a=>a.id===r.id)?'selected':''}>${e(r.number)} · ${e(r.payload.buyer?.name)} · ${e(C.money(C.decimal(r.payload.advanceAmount),r.payload.currency))}</option>`).join('')}</select></label>`:''}${invoiceModePicker()}${p.correction||fleetWithoutDiscount?'':field('globalDiscount','Rabat na wszystkie pozycje (%)',p.globalDiscount||'0','text','inputmode="decimal"')}${fleetCorrectionPicker()}<div id="lines">${p.lines.map(lineMarkup).join('')}</div>${isFleet(editor)||editor.fleetWashGroups||(p.source?.app==='robisie'&&p.source.invoiceMode)?'':button('add-line','+ Dodaj pozycję')}${p.documentType==='advance'?field('advanceAmount','Otrzymana zaliczka (brutto)',p.advanceAmount||'','text','inputmode="decimal" required')+`<p class="muted">Pozycje opisują całe zamówienie. Na tej fakturze należna jest wyłącznie otrzymana zaliczka.</p>`:''}<p class="summary" id="total">${e(safeTotal(p))}</p></div><div class="card"><h2>Płatność i uwagi</h2><div class="grid">${field('paidAmount','Kwota już zapłacona (opcjonalnie)',p.paid?.amount||'','text','inputmode="decimal"')}${select('paidMethod','Zapłacono',[['','Wybierz, jeśli wpisano kwotę'],['cash','Gotówką'],['transfer','Przelewem']],p.paid?.method||'')}${field('paidDate','Data otrzymania wpłaty',p.paid?.date||'','date','')}${select('payment','Sposób pozostałej zapłaty',[['transfer','Przelew'],['cash','Gotówka'],['card','Karta'],...(p.source?.app==='external'?[['unspecified','Nie podano w oryginale']]:[])],p.payment)}${field('bank','Rachunek bankowy',p.bank||'','text','inputmode="numeric" autocomplete="off"')}<label class="field wide">Uwagi<textarea name="notes" maxlength="512">${e(p.notes)}</textarea></label></div><p class="muted" style="margin-top:16px">${e(C.vatNotice({...p,vatTreatment:p.vatTreatment||C.defaultVat(p.buyer)}))}</p></div><div class="savebar"><span class="muted" id="draft-state">${!editor.number&&fleetCorrectionHasWashChanges(p.correction)?'Przypisania prań zapiszą się po wystawieniu korekty.':dirty?'Niezapisane zmiany':editor.number?'Faktura do wysłania':'Szkic nie zużywa numeru faktury'}</span><div class="actions">${button('save',editor.number?'Zapisz zmiany':'Zapisz szkic',editor.number?'primary':'')}${button('preview','Podgląd')}${isFleet(editor)&&!isFleetLines(editor)?button('fleet-pdf','Załącznik PDF'):''}${editor.number?'':button('issue',p.correction?'Wystaw korektę':'Wystaw fakturę','primary')}</div></div></form>`;}
function nextNumber(date,correction=false){if(!/^\d{4}-\d{2}/.test(date||''))return 'Numer po wybraniu daty';const period=date.slice(0,7),n=(data.counters.find(c=>c.period===period)?.last_number||0)+1;return `${correction?'K':''}A${n}/${period.slice(5)}/${period.slice(0,4)}`;}
function amountPicker(i){if(editor.number||editor.payload.source?.invoiceMode==='detailed')return '';if(editor.payload.correction||editor.payload.source?.app!=='robisie'||investmentAmounts.id!==editor.payload.source.id)return '';return `<label class="field" style="margin-bottom:16px">Wstaw kwotę z inwestycji<select data-amount-line="${i}"><option value="">Wybierz należność…</option>${investmentAmounts.options.filter(o=>!o.redundant).map(o=>`<option value="${e(o.id)}" ${Number(o.amount)>0&&editor.payload.currency==='PLN'?'':'disabled'}>${e(o.label)} — ${e(C.money(Math.round(Number(o.amount)*100),'PLN'))}${Number(o.amount)<0?' (nadpłata)':Number(o.amount)===0?' (brak należności)':''}</option>`).join('')}</select></label>${editor.payload.currency!=='PLN'?'<p class="muted">Kwoty inwestycji są w PLN. Wybierz PLN, aby ich użyć.</p>':''}`;}
async function loadInvestmentAmounts(){investmentAmounts={id:null,options:[]};const source=editor?.payload.source;if(editor?.payload?.correction||source?.app!=='robisie')return;const result=await API.call({action:'source',app:'robisie',id:source.id});if(editor?.payload.source?.app==='robisie'&&editor.payload.source.id===source.id)investmentAmounts={id:source.id,options:result.amountOptions||[],detailed:result.detailed||null};}
function applyInvestmentAmount(index,id){readEditor();const p=editor.payload;if(p.source?.invoiceMode==='detailed'||p.source?.app!=='robisie'||p.source.id!==investmentAmounts.id||p.currency!=='PLN')return;const option=investmentAmounts.options.find(o=>o.id===id);if(!option||!(Number(option.amount)>0)||!p.lines[index])return;p.lines[index]={name:option.description,unit:'szt.',qty:'1',price:option.amount};p.source.invoiceMode='simple';if(option.stageId&&p.lines.length===1)p.source.stageId=option.stageId;else delete p.source.stageId;dirty=true;render();}
function invoiceModePicker(){const p=editor.payload;if(p.correction||p.source?.app!=='robisie')return '';const d=investmentAmounts.id===p.source.id?investmentAmounts.detailed:null,stage=!!p.source.stageId;return `<div class="grid" style="margin-bottom:18px"><label class="field wide">Rodzaj faktury<select id="robisie-invoice-mode"><option value="simple" ${p.source.invoiceMode!=='detailed'?'selected':''}>Prosta — jedna pozycja</option><option value="detailed" ${p.source.invoiceMode==='detailed'?'selected':''} ${stage||!d?.lines?'disabled':''}>Rozbudowana — cała kalkulacja końcowa${d?.total?' · '+e(C.money(Math.round(Number(d.total)*100),'PLN')):''}</option></select></label><p class="muted wide">${stage?'Etap rozliczamy fakturą prostą. Aby wystawić całą kalkulację, wybierz „Cała robocizna — jedna pozycja” w polu kwoty.':d?.error?e(d.error):e(d?.notice||'Odśwież kwoty, aby pobrać kalkulację końcową.')} Domyślnie: faktura prosta.</p></div>`;}
function setInvoiceMode(mode){readEditor();const p=editor.payload;if(p.correction||p.source?.app!=='robisie'||!['simple','detailed'].includes(mode))return;const d=investmentAmounts.id===p.source.id?investmentAmounts.detailed:null;if(mode==='detailed'){if(p.source.stageId)throw Error('Dla etapu wybierz fakturę prostą.');if(!d?.lines)throw Error(d?.error||'Najpierw odśwież kwoty z inwestycji.');if(p.currency!=='PLN')throw Error('Kalkulacja Robisię jest w PLN.');p.lines=structuredClone(d.lines);}else{let amount;try{amount=(C.total(p)/100).toFixed(2);}catch{amount='0.00';}const option=investmentAmounts.options.find(o=>o.stageId&&o.stageId===p.source.stageId);p.lines=[{name:option?.description||'Usługi remontowe',unit:'szt.',qty:'1',price:amount}];}p.source.invoiceMode=mode;dirty=true;render();}
function fleetCorrectionHasWashChanges(c){return !!(c?.fleetRemovedWashIds?.length||c?.fleetAddedWashIds?.length);}
function fleetCorrectionPicker(){
 if(!editor.canAddFleetWashes)return '';
 return `<div class="card"><h3>Dopisz pranie z CleanFleet</h3><div class="row"><label class="field">Numer rejestracyjny<input id="fleet-wash-plate" type="search" maxlength="24" autocomplete="off"></label>${button('fleet-wash-search','Szukaj prania')}</div><div id="fleet-wash-results" aria-live="polite"></div></div>`;
}
async function loadFleetCorrectionGroups(){
 if(editor.number||editor.payload.source?.fleetLayout!=='vehicle-lines'||!editor.payload.correction)return;
 const {groups,canAdd}=await API.call({action:'fleet-correction-washes',id:editor.id,revision:editor.revision});
 if(canAdd||groups.length||fleetCorrectionHasWashChanges(editor.payload.correction))editor.fleetWashGroups=groups;
 editor.canAddFleetWashes=canAdd===true;
}
function enableFleetAmountCorrection(c){
 if(c.mode==='amount')return;
 c.mode='amount';
 c.reason='Zmiana wykazu prań na fakturze';
}
function fleetWashRemoveButton(i){
 const group=editor.fleetWashGroups?.find(wash=>wash.start===i);
 if(!group)return '';
 const label=group.count>1?'Usuń pranie z usługami':'Usuń pranie';
 return button('remove-fleet-wash',label,'danger',`data-id="${e(group.id)}" aria-label="${label} ${e(group.plate)}, pozycja ${i+1}"`);
}
function fleetAddedAt(i){
 return editor.fleetWashGroups?.some(w=>i>=w.start&&i<w.start+w.count&&editor.payload.correction?.fleetAddedWashIds?.includes(w.id));
}
function lineMarkup(l,i){return `<div class="line" data-line="${i}">${amountPicker(i)}<div class="line-grid">${field('name','Nazwa usługi / towaru',l.name,'text','maxlength="512"')}${field('unit','Jednostka',l.unit,'text','maxlength="30"')}${field('qty','Ilość',l.qty,'text','inputmode="decimal"'+(fleetPricesLocked()||fleetAddedAt(i)?' readonly':''))}${field('price','Cena jednostkowa brutto',l.price,'text','inputmode="decimal"'+(fleetPricesLocked()||fleetAddedAt(i)?' readonly':''))}${select('vatRate','VAT',C.VAT_RATES,C.lineRate(l,editor.payload))}${isFleet(editor)||editor.fleetWashGroups||editor.payload.correction?.fleetRemovedWashIds?.length||editor.payload.source?.invoiceMode==='detailed'?'':button('remove-line','×','danger',`data-index="${i}" aria-label="Usuń pozycję ${i+1}"`)}</div>${l.discount!=null?field('discount','Rabat / wyrównanie pozycji (kwota; minus zwiększa wartość)',l.discount,'text','inputmode="decimal"'):''}<p class="subtotal">${fleetWashRemoveButton(i)} Wartość: <span>${e((()=>{try{return C.money(C.lineTotal(l),editor.payload.currency);}catch{return '—';}})())}</span></p></div>`;}
function readEditor(){if(!editor||!$('#invoice-form'))return;const f=new FormData($('#invoice-form')),p=editor.payload;for(const key of ['brand','documentType','issueDate','saleDate','dueDate','currency','payment','bank','notes','orderNumber','contractNumber','globalDiscount','advanceAmount'])if(f.has(key))p[key]=f.get(key);const readParty=prefix=>partyFromValues(f,prefix);const previousVat=C.defaultVat(p.buyer);p.buyer=readParty('buyer');const buyerVat=C.defaultVat(p.buyer);if(!p.correction&&(!editor.number||previousVat!==buyerVat))p.vatTreatment=buyerVat;if(p.correction){const before=p.correction.before.buyer;p.buyer={...p.buyer,kind:before.kind,nip:before.nip,country:before.country};p.correction.mode=f.get('correctionMode')||p.correction.mode;p.vatTreatment=C.defaultVat(p.buyer);p.correction.reason=f.get('correctionReason')||'';}p.recipient=p.correction?p.correction.before.recipient:$('#recipient-enabled').checked?readParty('recipient'):null;p.lines=[...document.querySelectorAll('[data-line]')].map(node=>Object.fromEntries(['name','unit','qty','price','vatRate',...(node.querySelector('[name="discount"]')?['discount']:[])].map(k=>[k,node.querySelector('[name="'+k+'"]').value])));if(p.correction&&p.correction.mode==='data')p.lines=p.lines.map((l,i)=>({...l,...(p.correction.before.lines[i]?.vatRate?{vatRate:p.correction.before.lines[i].vatRate}:{}),...(p.correction.before.lines[i]?.vatRate?{}:{vatRate:undefined})}));p.paid=f.get('paidAmount')||f.get('paidMethod')||f.get('paidDate')?{amount:f.get('paidAmount')||'',method:f.get('paidMethod')||'',date:f.get('paidDate')||''}:null;if(!buyerReady(p.buyer)){const fields=$('#buyer-details');if(fields)fields.open=true;}}
function editTotals(){readEditor();$('#total').textContent=safeTotal(editor.payload);document.querySelectorAll('[data-line]').forEach((node,i)=>{try{node.querySelector('.subtotal span').textContent=C.money(C.lineTotal(editor.payload.lines[i],editor.payload),editor.payload.currency);}catch{node.querySelector('.subtotal span').textContent='—';}});}
function parties(){return `<div class="card"><input id="party-search" type="search" placeholder="Szukaj nazwy lub NIP…" aria-label="Szukaj kontrahenta" style="width:100%;font-size:16px;padding:12px;border:1px solid #ccd4dd;border-radius:9px;margin-bottom:14px"><div id="party-results">${partyRows('')}</div></div>`;}
function partyRows(q){return data.parties.filter(r=>(r.payload.name+' '+r.payload.nip).toLocaleLowerCase('pl').includes(q.toLocaleLowerCase('pl'))).map(r=>`<div class="party-row"><div><strong>${e(r.payload.name)}</strong><small>${e(C.partyKind(r.payload)==='company'?'Firma · NIP: '+(r.payload.nip||'do uzupełnienia'):'Osoba prywatna')}</small><small>${e(r.payload.address)}, ${e(r.payload.city)}</small></div>${button('edit-party','Edytuj','',`data-id="${r.id}"`)}</div>`).join('')||'<p class="empty">Brak kontrahentów.</p>';}
function matchingBuyerParty(buyer){
 if(!buyer?.name)return null;
 const nip=String(buyer.nip||'').replace(/[\s-]/g,'').replace(/^PL/i,'').toUpperCase();
 if(!nip&&(!buyer.address||!buyer.city))return null;
 const country=C.partyCountry(buyer);
 return data.parties.find(row=>{
  const p=row.payload;
  if(C.partyCountry(p)!==country)return false;
  if(nip)return String(p.nip||'').replace(/[\s-]/g,'').replace(/^PL/i,'').toUpperCase()===nip;
  return !p.nip&&p.name?.trim().toLocaleLowerCase('pl')===buyer.name.trim().toLocaleLowerCase('pl')&&
   p.address?.trim().toLocaleLowerCase('pl')===String(buyer.address||'').trim().toLocaleLowerCase('pl')&&
   p.city?.trim().toLocaleLowerCase('pl')===String(buyer.city||'').trim().toLocaleLowerCase('pl');
 })||null;
}
function addInvoiceBuyerButton(row){return row?.payload?.buyer?.name&&!matchingBuyerParty(row.payload.buyer)?button('add-invoice-party','Dodaj kontrahenta','',`data-id="${e(row.id)}"`):'';}
function settings(){return `<div class="card"><h2>Wspólny wystawca</h2><p>${e(C.SELLER.name)}<br>${e(C.SELLER.address)}<br>${e(C.SELLER.city)}<br>NIP: ${C.SELLER.nip}</p><p class="muted">Dane i numeracja są wspólne dla obu marek. Logo nie zmienia wystawcy.</p></div><div class="card"><h2>Numeracja</h2><p>Kolejny numer w bieżącym miesiącu: <strong>${nextNumber(C.today())}</strong></p><p class="muted">Format A[numer]/[miesiąc]/[rok]; korekty: KA[numer]/[miesiąc]/[rok]. Wspólny licznik dla obu rodzajów dokumentów. Każdy nowy miesiąc zaczyna się od A1. Październik 2026 kontynuuje numerację po A2 z mBanku.</p></div><div class="card"><h2>Rachunek do przelewu</h2><form id="settings-form">${field('bank','Domyślny rachunek bankowy',data.settings.bank||'','text','inputmode="numeric"')}<p class="muted" style="margin-top:12px">Będzie uzupełniany w nowych szkicach. Możesz zmienić go na pojedynczej fakturze.</p><button class="primary">Zapisz rachunek</button></form></div><div class="card"><h2>GUS / REGON</h2><p>${data.settings.gusConfigured?'Klucz produkcyjny zapisany na serwerze.':'Dodaj klucz, aby wyszukiwać również firmy spoza wykazu MF.'}</p><form id="gus-form">${field('gusKey','Klucz produkcyjny GUS','','password','required minlength="20" maxlength="20" autocomplete="off" spellcheck="false"')}<button class="primary">Zapisz i sprawdź klucz</button></form>${data.settings.gusConfigured?button('gus-check','Sprawdź połączenie')+button('gus-remove-key','Usuń klucz','danger'):''}<p class="muted">Dostęp jest bezpłatny, wymaga własnego klucza API REGON (BIR1). <a href="https://api.stat.gov.pl/Home/RegonApi?lang=pl" target="_blank" rel="noopener">Jak uzyskać klucz GUS ↗</a>. Klucz KSeF jest osobnym dostępem.</p></div><div class="card"><h2>KSeF</h2><p>${data.ksefConfigured?'Zapisana konfiguracja produkcyjna dla Robisię-Fer.':'Brak konfiguracji dla tego konta.'}</p><p class="muted">Dane dostępowe pozostają na serwerze. Połączenie korzysta z konfiguracji zapisanej w CleanFleet.</p>${button('check-ksef','Sprawdź połączenie')}<a class="button" href="https://ap.ksef.mf.gov.pl/" target="_blank" rel="noopener">Otwórz KSeF ↗</a><p class="muted" style="margin-top:16px">Faktury sprzedażowe i zakupowe z KSeF znajdziesz w zakładce KSeF.</p></div>`;}
function smtpSettings(){
 const test=smtpConfig.configured?`<form id="smtp-test-form"><h3>Wiadomość testowa</h3>${field('testRecipient','Wyślij test na adres e-mail',smtpConfig.username?.includes('@')?smtpConfig.username:'kontakt@cleanfleet.pl','email','required autocomplete="email"')}<button>Wyślij test</button></form>${button('smtp-remove','Usuń połączenie','danger')}`:'';
 return `<div class="card"><h2>Poczta do przypomnień</h2><p>Nadawca: <strong>kontakt@cleanfleet.pl</strong>. ${smtpConfig.configured?'Połączenie SMTP jest zapisane.':'Połącz skrzynkę, aby wysyłać przypomnienia o fakturach.'}</p><form id="smtp-form">${field('host','Serwer poczty wychodzącej (SMTP)',smtpConfig.host||'','text','required autocomplete="off" placeholder="np. mail.twojadomena.pl"')}${field('username','Login do skrzynki',smtpConfig.username||'kontakt@cleanfleet.pl','text','required autocomplete="username"')}${field('password','Hasło do poczty / hasło aplikacji','','password','required autocomplete="new-password"')}<p class="muted">Połączenie SSL, port 465. Hasło jest szyfrowane na serwerze. Zapis sprawdzi logowanie bez wysyłania wiadomości.</p><button class="primary">Sprawdź i zapisz pocztę</button></form>${test}</div>`;
}
function smsSettings(){
 const status=smsConfig.error?`Nie udało się sprawdzić konfiguracji SMS: ${e(smsConfig.error)}`:smsConfig.configured?(smsConfig.mode==='test'?`Połączono konto testowe. Pozostałe próby: <strong>${e(smsConfig.credits??'—')}</strong>. Test działa wyłącznie na numerach zweryfikowanych u operatora.`:`Połączono konto produkcyjne. Saldo: <strong>${e(smsConfig.balance==null?'—':(smsConfig.balance/100).toFixed(2)+' zł')}</strong>. Nadawca: <strong>${e(smsConfig.sender||'domyślny')}</strong>.`):'Zapisz klucz API z uprawnieniami send i read.';
 const test=smsConfig.mode==='test'?`<form id="sms-test-form"><h3>Wyślij wiadomość testową</h3>${field('testNumber','Zweryfikowany numer telefonu','+48','tel','required pattern="\\+48[1-9][0-9]{8}" inputmode="tel" autocomplete="tel"')}<p class="muted">Treść: „Test SMS z aplikacji Bill (cleanfleet.pl). Polaczenie dziala.”. SMS zostanie wysłany dopiero po potwierdzeniu.</p><button>Wyślij test SMS</button></form>`:'';
 return `<div class="card"><h2>SMS · Przypominamy.com</h2><p>${status}</p><form id="sms-form">${field('smsKey','Klucz API SMS','','password','required autocomplete="new-password" placeholder="pk_test_… lub pk_live_…"')}<p class="muted">Klucz jest szyfrowany na serwerze i nie wraca do przeglądarki. Zapis sprawdza konto bez wysyłania SMS.</p><button class="primary">Sprawdź i zapisz klucz</button></form>${test}${smsConfig.configured?button('sms-refresh','Sprawdź konto')+button('sms-remove','Usuń klucz SMS','danger'):''}<p class="muted">Na koncie testowym można wysyłać tylko na własne zweryfikowane numery. Nazwy CleanFleet i RobisieFer wymagają zatwierdzenia u operatora przed wysyłką do klientów.</p></div>`;
}
function reminderTemplateSettings(){return `<div class="card"><h2>Treść przypomnienia</h2><p class="muted">Wstaw pola: <strong>{{numer}}</strong>, <strong>{{termin}}</strong>, <strong>{{kwota}}</strong>, <strong>{{rachunek}}</strong>. Bill uzupełni je danymi faktury i pokaże gotową wiadomość przed wysyłką.</p><form id="reminder-template-form">${field('reminderSubject','Temat',reminderTemplate?.subject||'','text','required maxlength="180"')}<label class="field">Treść<textarea name="reminderBody" rows="11" maxlength="4000" required>${e(reminderTemplate?.body||'')}</textarea></label><button class="primary">Zapisz treść</button></form></div>`;}
function receiptTemplateSettings(){return `<div class="card"><h2>Potwierdzenie wpłaty</h2><p class="muted">Wstaw pola: <strong>{{numer}}</strong>, <strong>{{kwota}}</strong>, <strong>{{saldo}}</strong>. Saldo pojawi się tylko przy częściowej wpłacie.</p><form id="receipt-template-form">${field('receiptSubject','Temat',receiptTemplate?.subject||'','text','required maxlength="180"')}<label class="field">Treść<textarea name="receiptBody" rows="11" maxlength="4000" required>${e(receiptTemplate?.body||'')}</textarea></label><button class="primary">Zapisz treść</button></form></div>`;}
function externalReferenceForm(r){if(r.status!=='issued'||r.payload.source?.app!=='external'||r.payload.correction)return '';return `<form id="external-reference-form" class="card"><h2>Status KSeF faktury źródłowej</h2><p>Sam napis OFFLINE w PDF nie potwierdza, czy dokument został później przesłany. Sprawdź w systemie, w którym wystawiono fakturę. Te dane określają odwołanie na korekcie.</p><div class="grid">${select('externalKsefStatus','Status',[['unknown','Do sprawdzenia'],['ksef','Faktura ma numer KSeF'],['outside','Potwierdzam: faktura wystawiona poza KSeF']],r.ksef_number?'ksef':r.payload.source.externalKsefStatus||'unknown')}${field('externalKsefNumber','Numer KSeF oryginału (jeżeli wysłano)',r.ksef_number||'','text','maxlength="35"')}</div><button type="submit">Zapisz status KSeF oryginału</button></form>`;}
function detail(){const r=selected,p=C.storedPayload(r);return `${r.status==='issued'&&(p.source?.app!=='external'||p.correction)?'<div class="notice">Faktura wystawiona i niewysłana do KSeF. Pobierz PDF, sprawdź dane, a następnie wybierz „Wyślij do KSeF”.</div>':''}${p.source?.app==='external'&&!p.correction?'<div class="notice">Faktura zaimportowana z zewnętrznego systemu. Zachowuje pierwotny numer, daty i VAT. Dostępna jest korekta.</div>':''}${isFleet(r)?`<div class="notice">${isFleetLines(r)?'Każde auto jest osobną pozycją faktury. Cały wykaz trafi do KSeF. Bez osobnego załącznika.':'Faktura z aut CleanFleet. Załącznik jest dostępny w obu aplikacjach. Do KSeF trafia wyłącznie faktura.'}</div>`:''}${correctionPanel(p)}${addInvoiceBuyerButton(r)?`<div class="card"><p>Ten nabywca nie jest zapisany w Kontrahentach.</p>${addInvoiceBuyerButton(r)}</div>`:''}<div class="card"><div class="toolbar"><img class="preview-logo" src="${C.logos[p.brand]||C.logos.cleanfleet}" alt="${e(brandName(p.brand))}"><span class="tag ${r.status}">${e(C.labels[r.status])}</span></div>${r.ksef_message?`<div class="notice">${e(r.ksef_message)}</div>`:''}${r.ksef_number?`<p>Numer KSeF:<br><strong class="status-number">${e(r.ksef_number)}</strong></p>`:''}<div class="details-grid"><p><strong>${e(p.documentType==='advance'?'Faktura zaliczkowa':p.documentType==='final'?'Faktura końcowa':'Nabywca')}</strong>${e(p.buyer?.name)}<br>${e(p.buyer?.address)}<br>${e(p.buyer?.city)}<br>${e(p.buyer?.nip)}</p><p><strong>Daty</strong>Wystawienie: ${e(p.issueDate)}<br>Wykonanie usługi: ${e(p.saleDate)}<br>Termin płatności: ${e(p.dueDate)}</p><p><strong>${p.correction?'Zmiana należności':settled(r).corrections.length?'Kwota przed korektami':'Do zapłaty'}</strong>${e(safeTotal(p))}${!p.correction&&settled(r).corrections.length?`<br>Po korektach: ${e(C.money(settled(r).total,p.currency))}`:''}${p.paid?`<br>Otrzymano: ${e(C.money(C.decimal(p.paid.amount),p.currency))} · ${p.paid.method==='cash'?'gotówką':'przelewem'} · ${e(p.paid.date)}`:''}<br>${e({transfer:'Przelew',cash:'Gotówka',card:'Karta',unspecified:'Nie podano w oryginale'}[p.payment])}</p></div></div>${p.orderNumber||p.contractNumber||p.documentType==='final'?`<div class="card">${p.orderNumber?`<p>Numer zamówienia: ${e(p.orderNumber)}</p>`:''}${p.contractNumber?`<p>Numer umowy: ${e(p.contractNumber)}</p>`:''}${p.documentType==='final'?`<p>Odliczone zaliczki: ${(p.advances||[]).map(a=>e(a.number)+' ('+e(C.money(C.decimal(a.amount),p.currency))+')').join(', ')}</p>`:''}</div>`:''}<div class="card"><div class="tablewrap"><table><thead><tr><th>Pozycja</th><th>Ilość</th><th>Cena</th><th>Wartość</th></tr></thead><tbody>${(p.lines||[]).map(l=>`<tr><td>${e(l.name)}${l.discount!=null&&C.lineDiscount(l)?`<small>Rabat / wyrównanie: ${e(C.money(C.lineDiscount(l),p.currency))}</small>`:''}</td><td>${e(l.qty)} ${e(l.unit)}</td><td class="amount">${e(l.price)}</td><td class="amount">${e((()=>{try{return C.money(C.lineTotal(l),p.currency);}catch{return '—';}})())}</td></tr>`).join('')}</tbody></table></div></div><div class="card"><strong>VAT: ${e(C.vatLabel(p))}</strong>${C.vatNotice(p)?`<p>${e(C.vatNotice(p))}</p>`:''}</div>${externalReferenceForm(r)}${investmentPanel(r)}${paymentMarkup(r)}<div class="card actions">${r.status==='draft'?button('edit','Edytuj szkic')+button('delete','Usuń szkic','danger'):canEditIssued(r)?button('edit','Edytuj fakturę')+(canDeleteFleetIssued(r)?button('delete-fleet-issued','Usuń fakturę','danger'):''):''}${button('preview','PDF / drukuj')}${Demand.canDemand(r)&&!['paid','manual_paid'].includes(paymentFor(r).state)?button('payment-demand','Wezwanie do zapłaty'):''}${isFleet(r)&&!isFleetLines(r)?button('fleet-pdf','Załącznik CleanFleet · PDF'):''}${r.status==='draft'?button('issue',p.correction?'Wystaw korektę':'Wystaw fakturę','primary'):r.status==='issued'&&(p.source?.app!=='external'||p.correction)?button('send','Wyślij do KSeF','primary'):''}${['pending','sending','uncertain'].includes(r.status)?button('status','Sprawdź status w KSeF','primary'):''}${C.canCorrect(r)?button('correct','Wystaw korektę','primary'):''}${r.status==='accepted'?(r.ksef_session?button('upo','Pobierz UPO'):'')+button('xml','Pobierz XML')+button('verify','Sprawdź dokument w KSeF'):''}${p.correction?button('original','Otwórz fakturę korygowaną'):''}</div>`;}
async function importSource(app,id,stageId){readEditor();const source=await API.call({action:'source',app,id,...(stageId?{stageId}:{})});investmentAmounts=app==='robisie'?{id,options:source.amountOptions||[],detailed:source.detailed||null}:{id:null,options:[]};editor.payload.buyer=source.buyer;resetBuyerPanels();editor.payload.source=source.source;editor.payload.brand=app==='robisie'?'robisie':'cleanfleet';editor.payload.currency=source.currency;if(app==='robisie'&&!source.lines)editor.payload.lines=[{name:source.description,unit:'szt.',qty:'1',price:'0.00'}];if(source.lines){editor.payload.lines=source.lines;if(source.dueDate)editor.payload.dueDate=source.dueDate;}if(editor.payload.lines.length===1&&!Number(editor.payload.lines[0].price))editor.payload.lines[0].name=source.description;if(app==='robisie'&&editor.payload.lines.length===1)editor.payload.lines[0].name=source.description;dirty=true;render();}
async function beginNew(){investmentAmounts={id:null,options:[]};editor={id:crypto.randomUUID(),revision:0,payload:C.newInvoice(brandFromUrl())};editor.payload.bank=data.settings.bank||'';view='edit';dirty=false;render();const sourceId=new URLSearchParams(location.search).get('source');if(sourceId){const stageId=new URLSearchParams(location.search).get('stage');if(stageId){const rows=await API.call({action:'search',sourceApp:'robisie',sourceId,stageId});if(rows.length){selected=rows.find(row=>row.number)||rows[0];view='detail';dirty=false;editor=null;render();return;}}await importSource(brandFromUrl(),sourceId,stageId);}}
async function save(){readEditor();const groups=editor.fleetWashGroups,canAdd=editor.canAddFleetWashes;editor=await API.call({action:editor.number?'save-issued':'save-draft',id:editor.id,revision:editor.revision,payload:editor.payload,...(editor.removedWashIds?.length?{removedWashIds:editor.removedWashIds}:{})});if(editor.status==='draft'&&groups){editor.fleetWashGroups=groups;editor.canAddFleetWashes=canAdd;}dirty=false;const index=data.invoices.findIndex(row=>row.id===editor.id);if(index<0)data.invoices.unshift(structuredClone(editor));else data.invoices[index]=structuredClone(editor);const state=$('#draft-state');if(state)state.textContent=editor.number?'Zmiany zapisane':'Szkic zapisany w bazie';return editor;}
async function saveEditor(){const row=await save();if(row.number){selected=row;view='detail';render();}toast(row.number?'Zmiany faktury zapisane':'Szkic zapisany');}
function closeModal(){$('#modal').close();$('#modal').innerHTML='';}
function modal(title,body){$('#modal').innerHTML=`<header><h2>${e(title)}</h2>${button('close-modal','×','','aria-label="Zamknij"')}</header>${body}`;$('#modal').showModal();}
function confirmIssue(){if((view==='edit'?editor:selected)?.status&& (view==='edit'?editor:selected).status!=='draft')throw Error('Faktura jest już wystawiona.');if(view==='edit'){readEditor();C.normalize(editor.payload);}else C.normalize(selected.payload);const r=view==='edit'?editor:selected;modal('Wystawienie faktury',`<div class="modal-body"><p>Wystawisz ${r.payload.correction?'korektę do '+e(r.payload.correction.references[0].number):'fakturę'} dla <strong>${e(r.payload.buyer.name)}</strong> · ${r.payload.correction?'zmiana należności':'kwota'} <strong>${e(safeTotal(r.payload))}</strong>.</p><p>Dokument otrzyma numer <strong>${e(r.number||nextNumber(r.payload.issueDate,!!r.payload.correction))}</strong>. Wystawienie nie wysyła dokumentu do KSeF.${fleetCorrectionHasWashChanges(r.payload.correction)?' Przypisania prań w CleanFleet zmienią się od razu po wystawieniu.':''} Najpierw możesz pobrać PDF i sprawdzić fakturę.</p><p class="muted">Wystawioną fakturę możesz edytować przed wysłaniem do KSeF.</p><footer>${button('close-modal','Wróć')}${button('confirm-issue',r.payload.correction?'Wystaw korektę':'Wystaw fakturę','primary')}</footer></div>`);}
async function issueSavedInvoice(){const row=view==='edit'?await save():selected;selected=await API.call({action:'issue-only',id:row.id,revision:row.revision});dirty=false;await refresh();view='detail';render();toast(fleetCorrectionHasWashChanges(selected.payload?.correction)?'Korekta wystawiona. Zaktualizowano przypisania prań w CleanFleet.':'Dokument wystawiony. Sprawdź PDF przed wysłaniem do KSeF.');}
async function sendSavedInvoice(){if(selected?.status!=='issued')throw Error('Najpierw wystaw fakturę.');const row=selected;try{selected=await API.call({action:'send',id:row.id,revision:row.revision});}catch(err){await refresh();selected=data.invoices.find(r=>r.id===row.id);if(selected){view='detail';render();}throw err;}await refresh();view='detail';render();}
function download(text,name,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
async function backToInvoices(){if(!await abandon())return false;dirty=false;view='invoices';render();return true;}
async function abandon(){if(!dirty)return true;return window.confirm('Szkic ma niezapisane zmiany. Opuścić formularz?');}
async function prepareReminderPdf(draft){
 const controller=new AbortController();
 let timer;
 try{
  return await Promise.race([
   new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(null);},30000);}),
   (async()=>{
    const row=await API.call({action:'document',id:draft.id},{signal:controller.signal,timeoutMs:15000});
    if(row?.id!==draft.id||!row.number||!row.updated_at||!row.payload?.lines?.length)return null;
    const [{documentHtml},{createInvoicePdf},{MAX_REMINDER_PDF_BYTES}]=await Promise.all([
     import('./pdf.js?v=1.0.84'),
     import('./invoice-download.js?v=1.0.64'),
     import('./reminder-attachment.js?v=1.0.71')
    ]);
    const html=await documentHtml(row);
    const file=await createInvoicePdf(html,draft.attachmentName.slice(0,-4),controller.signal);
    if(!file.size||file.size>MAX_REMINDER_PDF_BYTES)return null;
    const pdf=await new Promise((resolve,reject)=>{
     const reader=new FileReader();
     reader.onload=()=>resolve(String(reader.result).split(',')[1]);
     reader.onerror=()=>reject(reader.error);
     reader.readAsDataURL(file);
    });
    return {invoiceId:row.id,version:row.updated_at,pdf};
   })()
  ]);
 }catch{
  return null;
 }finally{
  clearTimeout(timer);
 }
}
function overdueCandidates(){
 const cutoff=new Date(C.today()+'T12:00:00Z');cutoff.setUTCDate(cutoff.getUTCDate()-3);
 const limit=cutoff.toISOString().slice(0,10);
 const dismissed=new Set((data.reminderDecisions||[]).map(d=>d.invoice_id));
 const sent=new Set((data.reminderSends||[]).filter(d=>d.state==='sent').map(d=>d.invoice_id));
 return (data.invoices||[]).filter(row=>isOverdue(row)&&row.payload.dueDate<=limit&&!dismissed.has(row.id)&&!sent.has(row.id))
  .sort((a,b)=>a.payload.dueDate.localeCompare(b.payload.dueDate)||a.number.localeCompare(b.number));
}
function overdueCurrent(){if(!overdueQueue)return null;return data.invoices.find(row=>row.id===overdueQueue.ids[overdueQueue.index])||null;}
function overdueProgress(){
 const q=overdueQueue;if(!q)return '';
 const step=q.index+1;
 return `<div class="receipt-progress"><span>Faktura ${step} z ${q.ids.length}</span><span class="receipt-progress-bar" aria-label="Postęp: ${step} z ${q.ids.length}">${q.ids.map((_,i)=>`<i class="${i<=q.index?'active':''}"></i>`).join('')}</span></div>`;
}
function overdueFinish(){
 const q=overdueQueue;if(!q)return;
 overdueQueue=null;
 modal('Podsumowanie przypomnień',`<div class="modal-body receipt-queue"><p>Obsłużono <strong>${q.ids.length}</strong> zaległych faktur.</p><div class="receipt-stats"><span>Wysłano <strong>${q.sent}</strong></span><span>Nie wysyłaj <strong>${q.dismissed}</strong></span><span>Przypomnij później <strong>${q.later}</strong></span></div><p class="muted">Odłożone przypomnienia pojawią się ponownie przy kolejnym uruchomieniu BILL. Nic nie zostanie wysłane bez Twojej zgody.</p><footer>${button('close-modal','Zamknij','primary')}</footer></div>`);
}
function overdueAdvance(outcome){
 if(!overdueQueue)return;
 if(outcome==='sent')overdueQueue.sent++;
 else if(outcome==='dismissed')overdueQueue.dismissed++;
 else overdueQueue.later++;
 overdueQueue.index++;reminderDraft=null;closeModal();
 if(overdueQueue.index>=overdueQueue.ids.length)overdueFinish();else overdueShow();
}
function overdueShow(){
 const row=overdueCurrent();if(!row){overdueFinish();return;}
 const mark=data.payments.find(p=>p.invoice_id===row.id);
 const outstanding=Math.max(0,C.invoiceAmount(row.payload)-Math.max(0,Number(mark?.bank_cents||0)));
 modal('Przypomnienia o zaległych płatnościach',`<div class="modal-body receipt-queue">
 ${overdueProgress()}
 <div class="receipt-invoice"><div class="receipt-invoice-heading"><strong>Faktura ${e(row.number)}</strong><span class="receipt-overdue-symbol" aria-label="Po terminie">!</span></div>
 <p>Kontrahent: ${e(row.payload?.buyer?.name||'Nieznany kontrahent')}</p><strong class="receipt-amount">${e(C.money(outstanding,row.payload.currency))}</strong>
 <small>Po terminie · płatność do ${e(row.payload.dueDate.split('-').reverse().join('.'))}</small></div>
 <p>Czy wysłać kontrahentowi przypomnienie o niezapłaconej fakturze?</p>
 <div class="receipt-actions">${button('reminder-preview','✉ Zobacz i wyślij','primary',`data-id="${e(row.id)}"`)}${button('reminder-dismiss','Nie wysyłaj','',`data-id="${e(row.id)}"`)}</div>
 <footer>${button('reminder-later','Przypomnij później')}</footer></div>`);
}
function promptOverdueReminders(){
 if(overduePromptShown||view!=='invoices'||$('#modal').open||receiptQueue)return;
 const rows=overdueCandidates();if(!rows.length)return;
 overduePromptShown=true;
 overdueQueue={ids:rows.map(row=>row.id),index:0,sent:0,dismissed:0,later:0};
 overdueShow();
}
async function openReminderPreview(id){
  reminderDraft={id,requestId:crypto.randomUUID(),...(await API.call({action:'reminder-preview',id}))};
  const d=reminderDraft,history=d.history.length?`<details><summary>Historia przypomnień (${d.history.length})</summary>${d.history.map(h=>`<p>${e(h.created_at.slice(0,16).replace('T',' '))} · ${e(h.recipient)} · ${e({sent:'Wysłano',sending:'Wysyłanie',uncertain:'Sprawdź wynik',failed:'Nie wysłano'}[h.state]||h.state)}</p>`).join('')}</details>`:'';
  const canSend=d.configured&&Boolean(d.recipient);
  const recipientLabel=d.recipientSource==='party'?'Do (adres z Kontrahentów)':d.recipientSource==='invoice'?'Do (adres z faktury)':'Do';
  modal('Przypomnienie o płatności',`<div class="modal-body">
   ${field('reminderTo',recipientLabel,d.recipient,'email','readonly')}
   ${d.recipientIssue?`<p class="notice">${e(d.recipientIssue)}</p>`:''}
   ${field('reminderPreviewSubject','Temat',d.subject,'text','readonly')}
   <label class="field">Treść<textarea rows="10" readonly>${e(d.text)}</textarea></label>
   <p>Kwota pozostała: <strong>${e(C.money(d.amount,d.currency))}</strong></p>
   <label class="row"><input id="reminder-attach-pdf" type="checkbox" checked> Dołącz fakturę PDF</label>
   <p class="muted small">${d.attachmentName?e(d.attachmentName)+' · ':''}Jeśli PDF nie będzie dostępny, wyślemy samą wiadomość.</p>
   ${history}
   ${d.configured?'':'<p class="notice">Połącz skrzynkę kontakt@cleanfleet.pl w Ustawieniach Bill.</p>'}
   ${canSend?'<p class="muted">Klikając „Wyślij”, potwierdzasz saldo i wysyłasz wiadomość na wskazany adres.</p>':''}
   <footer>${overdueCurrent()?.id===id?button('reminder-back','Wróć do faktury'):button('close-modal','Anuluj')}${button('reminder-send','Wyślij','primary',canSend?'':'disabled')}</footer>
  </div>`);

}
function pendingBankReceipts(){
 const payments=new Map((data.payments||[]).map(p=>[p.invoice_id,p]));
 const decided=new Set((data.receipts||[]).map(r=>r.invoice_id));
 return (data.invoices||[]).filter(row=>{
  const mark=payments.get(row.id);
  return row.number&&row.status!=='draft'&&!row.payload?.correction&&
   (mark?.manual_paid===true||Number(mark?.bank_cents)>0)&&!decided.has(row.id);
 });
}
function receiptQueueCurrent(){
 if(!receiptQueue)return null;
 const id=receiptQueue.ids[receiptQueue.index];
 return id?data.invoices.find(row=>row.id===id)||null:null;
}
function receiptQueueProgress(){
 const q=receiptQueue;if(!q)return '';
 const step=q.index+1,total=q.ids.length;
 return `<div class="receipt-progress"><span>Faktura ${step} z ${total}</span><span class="receipt-progress-bar" aria-label="Postęp: ${step} z ${total}">${q.ids.map((_,i)=>`<i class="${i<=q.index?'active':''}"></i>`).join('')}</span></div>`;
}
function finishReceiptQueue(){
 const q=receiptQueue;if(!q)return;
 receiptQueue=null;
 modal('Podsumowanie powiadomień',`<div class="modal-body receipt-queue"><p>Obsłużono <strong>${q.ids.length}</strong> faktur w tej sesji.</p><div class="receipt-stats"><span>Wysłano <strong>${q.sent}</strong></span><span>Nie wysyłaj <strong>${q.dismissed}</strong></span><span>Przypomnij później <strong>${q.later}</strong></span></div><p class="muted">Odłożone decyzje pojawią się przy następnym uruchomieniu BILL. Nieudane lub niepotwierdzone wysyłki należy sprawdzić przed ponowną próbą.</p><footer>${button('close-modal','Zamknij','primary')}</footer></div>`);
}
function advanceReceiptQueue(outcome){
 if(!receiptQueue)return;
 if(outcome==='sent')receiptQueue.sent++;
 else if(outcome==='dismissed')receiptQueue.dismissed++;
 else receiptQueue.later++;
 receiptQueue.index++;
 receiptDraft=null;
 closeModal();
 if(receiptQueue.index>=receiptQueue.ids.length)finishReceiptQueue();
 else showReceiptQueue();
}
function showReceiptQueue(){
 const row=receiptQueueCurrent();
 if(!row){if(receiptQueue)finishReceiptQueue();return;}
 const mark=data.payments.find(p=>p.invoice_id===row.id);
 const amount=mark?.bank_cents>0?Math.min(Number(mark.bank_cents),C.invoiceAmount(row.payload)):C.invoiceAmount(row.payload);
 modal('Powiadomienia o płatnościach',`<div class="modal-body receipt-queue">
 ${receiptQueueProgress()}
 <div class="receipt-invoice"><div class="receipt-invoice-heading"><strong>Faktura ${e(row.number)}</strong><span aria-label="Płatność potwierdzona">✓</span></div><p>Kontrahent: ${e(row.payload?.buyer?.name||'Nieznany kontrahent')}</p><strong class="receipt-amount">${e(C.money(amount,row.payload.currency))}</strong><small>Płatność potwierdzona</small></div>
 <p>Czy wysłać kontrahentowi wiadomość z podziękowaniem za otrzymanie płatności?</p>
 <div class="receipt-actions">${button('receipt-preview','✉ Zobacz i wyślij','primary',`data-id="${e(row.id)}"`)}${button('receipt-dismiss','Nie wysyłaj','',`data-id="${e(row.id)}"`)}</div>
 <footer>${button('receipt-later','Przypomnij później')}</footer></div>`);
}
function promptBankReceipt(){
 if(bankReceiptPromptShown||view!=='invoices'||$('#modal').open)return;
 const rows=pendingBankReceipts();
 if(!rows.length)return;
 bankReceiptPromptShown=true;
 receiptQueue={ids:rows.map(row=>row.id),index:0,sent:0,dismissed:0,later:0};
 showReceiptQueue();
}
async function openReceiptPreview(id){
 const d=await API.call({action:'receipt-preview',id});
 if(['sent','sending','uncertain'].includes(d.state))throw Error(d.state==='sent'?'Potwierdzenie zostało już wysłane.':'Wysyłka wymaga sprawdzenia w folderze Wysłane.');
 receiptDraft={id,requestId:crypto.randomUUID(),...d};
 modal('Potwierdzenie wpłaty',`<div class="modal-body">${field('receiptTo','Do (adres e-mail odbiorcy)',d.recipient,'email','required maxlength="254" autocomplete="email"')}${d.recipient?'<p class="muted">Możesz zmienić adres tylko dla tej wiadomości. Karta kontrahenta pozostanie bez zmian.</p>':''}${d.recipientIssue?`<p class="notice" id="receipt-recipient-issue">${e(d.recipientIssue)}</p>`:''}${field('receiptPreviewSubject','Temat',d.subject,'text','readonly')}<label class="field">Treść<textarea rows="10" readonly>${e(d.text)}</textarea></label><p>Zaksięgowano: <strong>${e(C.money(d.amount,d.currency))}</strong>${d.remaining?` · Pozostaje: <strong>${e(C.money(d.remaining,d.currency))}</strong>`:''}</p>${d.configured?'':'<p class="notice">Połącz pocztę SMTP w Ustawieniach Bill.</p>'}<p class="muted">Wiadomość wyśle się dopiero po kliknięciu „Wyślij”.</p><footer>${receiptQueueCurrent()?.id===id?button('receipt-back','Wróć do faktury'):button('close-modal','Anuluj')}${button('receipt-send','Wyślij','primary',d.recipient&&d.configured?'':'disabled')}</footer></div>`);
}
document.addEventListener('click',event=>{const b=event.target.closest('[data-action]');if(!b||busy)return;const action=b.dataset.action;void (async()=>{try{
 if(action.startsWith('batch-')){await work(()=>handleFleetBatchAction(action,b));return;}
 if(action==='positions-robisie'){readEditor();robisiePositions();return;}
 if(action==='positions-fleet'){readEditor();fleetPositions();return;}
 if(action==='positions-load-robisie'){await work(loadRobisiePositions);return;}
 if(action==='positions-apply-robisie'){await work(applyRobisiePositions);return;}
 if(action==='positions-load-fleet'){await work(loadFleetPositions);return;}
 if(action==='positions-select-fleet'){
  const form=$('#fleet-positions-form'),ids=new Set(form.washSelection.rows.filter(row=>row.currency===b.dataset.currency).map(row=>row.id));
  for(const field of form.querySelectorAll('[name="wash"]'))field.checked=ids.has(field.value);
  showFleetSelection(form);return;
 }
 if(action==='positions-apply-fleet'){await work(applyFleetPositions);return;}
 if(action==='close-modal'){const wasReceiptSummary=$('#modal')?.querySelector('h2')?.textContent==='Podsumowanie powiadomień';closeModal();if(wasReceiptSummary)promptOverdueReminders();return;}
 if(action==='nav'){if(b.dataset.view==='invoices'&&['detail','edit'].includes(view)){await backToInvoices();return;}if(!await abandon())return;dirty=false;if(view==='ksef')KSEF.unmount();view=b.dataset.view;if(view==='invoices'){await work(async()=>{await refresh();render();promptBankReceipt();promptOverdueReminders();});}else if(view==='financial'){await work(()=>loadFinance());}else if(view==='settings'){await work(async()=>{[smtpConfig,reminderTemplate,receiptTemplate,smsConfig]=await Promise.all([API.call({action:'smtp-config'}),API.call({action:'reminder-template'}),API.call({action:'receipt-template'}),API.smsCall({action:'sms-config'}).catch(err=>({configured:false,error:err.message}))]);render();});}else render();return;}
 if(action==='financial-load'||action==='financial-sync'){await work(()=>loadFinance(action==='financial-sync'));return;}
 if(action==='sms-refresh'){await work(async()=>{smsConfig=await API.smsCall({action:'sms-config'});render();toast('Połączenie SMS działa.');});return;}
 if(action==='sms-remove'){await work(async()=>{await API.smsCall({action:'sms-remove'});smsConfig={configured:false};render();toast('Usunięto klucz SMS.');});return;}
 if(action==='smtp-remove'){await work(async()=>{await API.call({action:'smtp-remove'});smtpConfig={configured:false,host:'',port:465,username:'kontakt@cleanfleet.pl'};render();toast('Usunięto połączenie poczty.');});return;}
 if(action==='back'){await backToInvoices();return;}
 if(action==='new'){if(!await abandon())return;await work(beginNew);return;}
 if(action==='open'){selected=data.invoices.find(r=>r.id===b.dataset.id);view='detail';render();return;}
 if(action==='reminder-preview'){const id=b.dataset.id||selected?.id;if(overdueCurrent()?.id===id)closeModal();await work(async()=>{try{await openReminderPreview(id);}catch(err){if(overdueCurrent()?.id===id)overdueShow();throw err;}});return;}
 if(action==='reminder-back'){closeModal();overdueShow();return;}
 if(action==='reminder-later'){overdueAdvance('later');return;}
 if(action==='reminder-dismiss'){await work(async()=>{const result=await API.call({action:'reminder-dismiss',id:b.dataset.id});if(result.state!=='dismissed')throw Error('Nie zapisano decyzji.');await refresh();render();if(overdueCurrent()?.id===b.dataset.id)overdueAdvance('dismissed');else closeModal();toast('Zapisano: nie wysyłaj przypomnienia.');});return;}
 if(action==='receipt-preview'){if($('#modal').open)closeModal();await work(async()=>{try{await openReceiptPreview(b.dataset.id||selected?.id);}catch(err){if(receiptQueueCurrent()?.id===b.dataset.id)showReceiptQueue();throw err;}});return;}
 if(action==='receipt-back'){closeModal();showReceiptQueue();return;}
 if(action==='receipt-later'){advanceReceiptQueue('later');return;}
 if(action==='receipt-dismiss'){await work(async()=>{const result=await API.call({action:'receipt-dismiss',id:b.dataset.id});if(result.state!=='dismissed')throw Error('Nie udało się zapisać decyzji. Sprawdź status wiadomości.');await refresh();render();if(receiptQueueCurrent()?.id===b.dataset.id)advanceReceiptQueue('dismissed');else closeModal();toast('Zapisano decyzję: nie wysyłaj.');});return;}
 if(action==='receipt-send'){const input=$('#modal [name=receiptTo]'),recipient=input?.value.trim();if(!input?.checkValidity()||!recipient){input?.reportValidity();return;}if(!receiptDraft?.configured)throw Error('Połącz pocztę SMTP w Ustawieniach Bill.');await work(async()=>{
  const d=receiptDraft,result=await API.call({action:'receipt-send',id:d.id,recipient,subject:d.subject,text:d.text,amount:d.amount,requestId:d.requestId,acknowledged:true});
  if(result.state!=='sent')throw Error('Wysyłka jest już w toku lub wymaga sprawdzenia.');
  receiptDraft=null;await refresh();render();if(receiptQueueCurrent()?.id===d.id)advanceReceiptQueue('sent');else closeModal();toast('Potwierdzenie wpłaty wysłane.');
 });return;}
 if(action==='reminder-send'){if(!reminderDraft?.recipient||!reminderDraft.configured)throw Error('Otwórz podgląd przypomnienia z poprawnym adresem odbiorcy.');await work(async()=>{
  const d=reminderDraft,includePdf=$('#reminder-attach-pdf').checked;
  const attachment=includePdf&&d.attachmentName?await prepareReminderPdf(d):null;
  const result=await API.call({action:'reminder-send',id:d.id,recipient:d.recipient,amount:d.amount,subject:d.subject,text:d.text,requestId:d.requestId,acknowledged:true,attachment});
  if(result.state!=='sent')throw Error('Wysyłka jest już w toku lub wymaga sprawdzenia w historii.');
  reminderDraft=null;await refresh();render();if(overdueCurrent()?.id===d.id)overdueAdvance('sent');else closeModal();
  toast(result.attached?'Przypomnienie wysłane z fakturą PDF.':includePdf&&result.attached===false?'Przypomnienie wysłane bez faktury. Nie udało się dołączyć PDF.':'Przypomnienie wysłane.');
 });return;}
 if(action==='bank-link-review'){
  const row=data.invoices.find(r=>r.id===b.dataset.id),choice=(data.payments.find(p=>p.invoice_id===row?.id)?.bank_candidates||[]).find(p=>p.incomeId===b.dataset.income);
  if(!row||!choice)throw Error('Propozycja jest nieaktualna. Odśwież faktury.');
  modal('Powiąż przelew z fakturą',`<div class="modal-body"><p>Faktura <strong>${e(row.number)}</strong> · ${e(row.payload.buyer.name)} · <strong>${e(safeTotal(row.payload))}</strong></p><div class="bank-proposal"><strong>${e(choice.date)} · ${e(C.money(choice.amountCents,row.payload.currency))}</strong><span>${e(choice.sender)}</span><span>${e(choice.title)}</span><small>${e(choice.statement)}</small><small>${e(choice.reason)}</small></div><p>Potwierdź, że ten wpływ dotyczy wskazanej faktury. Bill zapisze datę, kwotę i wyciąg jako potwierdzenie zapłaty. Powiązanie można później cofnąć.</p><footer>${button('close-modal','Anuluj')}${button('bank-link-confirm','Potwierdź powiązanie','primary',`data-id="${e(row.id)}" data-income="${e(choice.incomeId)}"`)}</footer></div>`);return;
 }
 if(['bank-link-confirm','bank-unlink'].includes(action)){
  await work(async()=>{await API.call({action:action==='bank-unlink'?'bank-unlink':'bank-link',id:b.dataset.id,incomeId:b.dataset.income});if($('#modal').open)$('#modal').close();await refresh();render();toast(action==='bank-unlink'?'Cofnięto powiązanie przelewu.':'Powiązano przelew z fakturą.');if(action==='bank-link-confirm'&&Number(data.payments.find(p=>p.invoice_id===b.dataset.id)?.bank_cents)>0&&!data.receipts.some(r=>r.invoice_id===b.dataset.id))promptBankReceipt();});return;
 }
 if(action==='payment-mark'){
  const id=b.dataset.id,paid=b.dataset.paid==='true',row=data.invoices.find(r=>r.id===id);
  if(paid){modal('Potwierdź płatność',`<div class="modal-body"><p>Czy na pewno oznaczyć fakturę <strong>${e(row?.number||'')}</strong> jako zapłaconą?</p><p class="muted">Po zapisaniu zdecydujesz, czy wysłać kontrahentowi potwierdzenie e-mailem.</p><footer>${button('close-modal','Anuluj')}${button('payment-mark-confirm','Tak, zapłacona','primary',`data-id="${e(id)}"`)}</footer></div>`);return;}
  await work(async()=>{const saved=await API.call({action:'payment-mark',id,paid:false});data.payments=(data.payments||[]).filter(p=>p.invoice_id!==saved.invoice_id).concat(saved);render();toast('Cofnięto ręczne oznaczenie.');});return;
 }
 if(action==='payment-mark-confirm'){await work(async()=>{const id=b.dataset.id,saved=await API.call({action:'payment-mark',id,paid:true});closeModal();data.payments=(data.payments||[]).filter(p=>p.invoice_id!==saved.invoice_id).concat(saved);render();toast('Oznaczono jako zapłaconą.');if(!data.receipts?.some(r=>r.invoice_id===id&&['sent','sending','uncertain'].includes(r.state)))await openReceiptPreview(id);});return;}
 if(action==='record-payment'){
  const row=data.invoices.find(r=>r.id===b.dataset.id),source=investmentLink(row),project=source?.id;
  if(source?.app!=='robisie'||!project)throw Error('Ta faktura nie jest powiązana z inwestycją Robisię.');
  const url=new URL('/app/robisie/?project='+encodeURIComponent(project)+'&invoice='+encodeURIComponent(row.id),location.href);
  if(window.parent!==window&&window.frameElement?.id==='pack-frame-app-bill')window.parent.postMessage({type:'robisie-pack-open-url',url:url.href},location.origin);
  else location.href=url.href;
  return;
 }
 if(action==='investment-link'){const s=investmentLink(selected),value=s?s.app+':'+s.id:'';const groups=[['robisie','projects','Robisię — inwestycje'],['cleanfleet','companies','CleanFleet — firmy'],['billing','billing','CleanFleet — spółki rozliczeniowe']];modal('Powiązanie z inwestycją',`<form id="investment-link-form"><p>Zmiana wyłącznie wewnętrzna. Nie zmienia danych nabywcy, kwoty ani KSeF.</p><label class="field">Powiązanie<select name="link"><option value="">Bez powiązania</option>${groups.map(([app,key,label])=>`<optgroup label="${e(label)}">${(data.sources?.[key]||[]).map(x=>`<option value="${e(app+':'+x.id)}" ${value===app+':'+x.id?'selected':''}>${e(x.name)}${x.number?' · '+e(x.number):''}</option>`).join('')}</optgroup>`).join('')}</select></label><footer>${button('close-modal','Anuluj')}<button class="primary">Zapisz powiązanie</button></footer></form>`);return;}
 if(action==='edit'){if(selected?.status!=='draft'&&!canEditIssued(selected))throw Error('Ta faktura jest zablokowana do edycji.');editor=structuredClone(selected);editor.payload=C.storedPayload(editor);investmentAmounts={id:null,options:[]};view='edit';dirty=false;render();await work(async()=>{if(editor.number&&isFleetLines(editor)){
   const {groups}=await API.call({action:'fleet-edit-washes',id:editor.id,revision:editor.revision});
   if(groups.reduce((sum,wash)=>sum+wash.count,0)===editor.payload.lines.length)editor.fleetWashGroups=groups;
  }
  await loadFleetCorrectionGroups();await loadInvestmentAmounts();readEditor();render();});return;}
 if(action==='refresh-amounts'){readEditor();await work(async()=>{await loadInvestmentAmounts();readEditor();render();});return;}
 if(action==='add-line'){readEditor();editor.payload.lines.push({name:'',unit:'szt.',qty:'1',price:'0.00'});dirty=true;$('#lines').innerHTML=editor.payload.lines.map(lineMarkup).join('');return;}
 if(action==='fleet-wash-search'){
  if(!editor?.canAddFleetWashes)throw Error('Otwórz ponownie korektę.');
  const plate=$('#fleet-wash-plate').value.trim();
  await work(async()=>{
   const rows=await API.call({action:'fleet-correction-search',id:editor.id,revision:editor.revision,plate});
   const selectedIds=new Set(editor.fleetWashGroups.map(wash=>wash.id));
   editor.fleetSearchRows=rows.filter(wash=>!selectedIds.has(wash.id));
   $('#fleet-wash-results').innerHTML=editor.fleetSearchRows.length
    ?editor.fleetSearchRows.map(wash=>`<div class="row"><span>${e(wash.plate)} · ${e(wash.wash_date)} · ${e(C.money(Math.round(Number(wash.cost)*100),editor.payload.currency))}</span>${button('fleet-wash-add','Dopisz','','data-id="'+e(wash.id)+'"')}</div>`).join('')
    :'<p class="muted">Brak dostępnych prań dla tej tablicy, spółki i waluty.</p>';
  });
  return;
 }
 if(action==='fleet-wash-add'){
  const wash=editor?.fleetSearchRows?.find(row=>row.id===b.dataset.id);
  if(!editor?.canAddFleetWashes||!wash||editor.fleetWashGroups.some(group=>group.id===wash.id))throw Error('Wyszukaj pranie ponownie.');
  readEditor();
  if(editor.payload.lines.length+wash.lines.length>200)throw Error('Korekta może zawierać do 200 pozycji.');
  const c=editor.payload.correction;
  enableFleetAmountCorrection(c);
  editor.fleetWashGroups.push({id:wash.id,plate:wash.plate,start:editor.payload.lines.length,count:wash.lines.length});
  editor.payload.lines.push(...wash.lines);
  c.fleetAddedWashIds=[...(c.fleetAddedWashIds||[]),wash.id];
  editor.fleetSearchRows=[];
  dirty=true;render();return;
 }
 if(action==='remove-fleet-wash'){
  const groups=editor.fleetWashGroups,group=groups?.find(wash=>wash.id===b.dataset.id);
  if(!group)throw Error('Otwórz ponownie edycję faktury.');
  if(groups.length===1&&!editor.payload.correction){toast('Zostaw przynajmniej jedno pranie albo usuń całą fakturę.');return;}
  readEditor();
  editor.payload.lines.splice(group.start,group.count);
  editor.fleetWashGroups=groups.filter(wash=>wash.id!==group.id).map(wash=>({...wash,start:wash.start>group.start?wash.start-group.count:wash.start}));
  const correction=editor.payload.correction;
  if(correction){
   if(correction.fleetAddedWashIds?.includes(group.id)){
    correction.fleetAddedWashIds=correction.fleetAddedWashIds.filter(id=>id!==group.id);
   }else{
    correction.fleetRemovedWashIds=[...(correction.fleetRemovedWashIds||[]),group.id];
   }
   enableFleetAmountCorrection(correction);
   dirty=true;render();return;
  }
  editor.removedWashIds=[...(editor.removedWashIds||[]),group.id];
  dirty=true;
  $('#lines').innerHTML=editor.payload.lines.map(lineMarkup).join('');
  editTotals();
  $('#draft-state').textContent='Po zapisaniu usunięte prania wrócą do zafakturowania w CleanFleet.';
  return;
 }
 if(action==='remove-line'){readEditor();if(editor.payload.lines.length===1){toast('Faktura musi mieć przynajmniej jedną pozycję.');return;}editor.payload.lines.splice(Number(b.dataset.index),1);dirty=true;$('#lines').innerHTML=editor.payload.lines.map(lineMarkup).join('');editTotals();return;}
 if(action==='save'){await work(saveEditor);return;}
 if(action==='lookup-nip'){await work(()=>lookupParty(b.dataset.prefix));return;}
 if(action==='buyer-change'){const choice=$('#buyer-choice');choice.open=!choice.open;if(choice.open)choice.querySelector('select:not(:disabled),button:not(:disabled)')?.focus();return;}
 if(action==='buyer-edit'||action==='buyer-manual'){const fields=$('#buyer-details');fields.open=true;if(action==='buyer-manual')$('#buyer-choice').open=false;fields.querySelector('input:not(:disabled)')?.focus();return;}
 if(action==='save-buyer'){readEditor();const p=C.party(editor.payload.buyer),existing=data.parties.find(r=>p.nip&&r.payload.nip===p.nip);await work(async()=>{await API.call({action:'save-party',id:existing?.id,revision:existing?.revision,payload:p});await refresh();toast('Kontrahent zapisany');});return;}
 if(action==='fleet-pdf'){await work(()=>fleetPreview(view==='edit'?editor:selected));return;}
 if(action==='payment-demand'){await work(async()=>{
  const row=await API.call({action:'document',id:selected.id});if(!Demand.canDemand(row))throw Error('Wezwanie wymaga wystawionej faktury z dodatnią kwotą.');
  const source=investmentLink(row),project=source?.app==='robisie'?(await API.investmentPurchases(source.id)).payload:null,payment=paymentFor(row),remaining=payment.evidence==='bank'?Math.min(Demand.outstanding(row,project),Math.round(payment.remaining*100)):Demand.outstanding(row,project);
  if(['paid','manual_paid'].includes(paymentFor(row).state))throw Error('Faktura jest oznaczona jako zapłacona. Cofnij oznaczenie, jeśli chcesz wystawić wezwanie.');
  if(!remaining)throw Error('Ta faktura jest już rozliczona w całości.');selected=row;
  const next=new Date(C.today()+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+7);const proposed=next.toISOString().slice(0,10),due=row.payload.dueDate,deadline=due>proposed?due:proposed;
  modal('Wezwanie do zapłaty',`<form id="demand-form"><p>Faktura <strong>${e(row.number)}</strong> · termin: ${e(row.payload.dueDate)}.</p><p class="muted">Potwierdź faktycznie niezapłaconą kwotę. Uwzględnij wpłaty zapisane poza aplikacją.</p>${Demand.languageSelect()}${field('demandAmount','Kwota do zapłaty ('+row.payload.currency+')',(remaining/100).toFixed(2),'number','min="0.01" max="'+(remaining/100).toFixed(2)+'" step="0.01" required')}${field('demandDeadline','Zapłać do',deadline,'date','min="'+(due>C.today()?due:C.today())+'" required')}${Demand.compensationControls(row)}<footer>${button('close-modal','Anuluj')}<button class="primary">Generuj PDF / drukuj</button></footer></form>`);
  demandCompensation=Demand.mountCompensation($('#modal'),()=>row);
 });return;}
 if(action==='preview'){await work(async()=>{let row;if(view==='edit'){readEditor();row={...structuredClone(editor),xml:null};}else row=await API.call({action:'document',id:selected.id});await preview(row);});return;}
 if(action==='zero-correction'){readEditor();for(const line of editor.payload.lines){line.price='0.00';if(line.discount!=null)line.discount='0.00';}dirty=true;render();return;}
 if(action==='correct'){await work(async()=>{const row=await API.call({action:'start-correction',id:selected.id});await refresh();if(row.status==='draft'){editor=row;selected=null;investmentAmounts={id:null,options:[]};dirty=false;view='edit';await loadFleetCorrectionGroups();}else{selected=row;view='detail';toast('Ta faktura ma już korektę. Kolejną utwórz z jej widoku.');}render();});return;}
 if(action==='original'){await work(async()=>{selected=await API.call({action:'document',id:selected.payload.correction.originalId});view='detail';render();});return;}
 if(action==='issue'){confirmIssue();return;}
 if(action==='confirm-issue'){closeModal();await work(issueSavedInvoice);return;}
 if(action==='send'){if(selected?.status!=='issued')throw Error('Najpierw wystaw fakturę.');modal('Wysyłka do KSeF',`<div class="modal-body"><p>Wyślesz wystawioną fakturę <strong>${e(selected.number)}</strong> dla <strong>${e(selected.payload.buyer.name)}</strong> do produkcyjnego KSeF.</p><p>PDF jest dostępny w szczegółach faktury. ${isFleetLines(selected)?'Wszystkie pozycje z autami znajdą się w fakturze przekazywanej do KSeF.':'Ewentualny załącznik CleanFleet pozostaje poza KSeF.'}</p><footer>${button('close-modal','Wróć')}${button('confirm-send','Wyślij do KSeF','primary')}</footer></div>`);return;}
 if(action==='confirm-send'){closeModal();await work(sendSavedInvoice);return;}
 if(action==='status'){await work(async()=>{selected=await API.call({action:'status',id:selected.id});await refresh();render();toast(C.labels[selected.status]);});return;}
 if(action==='delete-fleet-issued'){
  if(!canDeleteFleetIssued(selected))throw Error('Ta faktura jest zablokowana do usunięcia.');
  modal('Usunąć fakturę?',`<div class="modal-body"><p>Faktura <strong>${e(selected.number)}</strong> zniknie z BILL i CleanFleet. Prania wrócą do ponownego zafakturowania. Numer faktury nie zostanie użyty ponownie.</p><p>Potwierdź, że faktura nie została przekazana kontrahentowi.</p><footer>${button('close-modal','Anuluj')}${button('confirm-delete-fleet-issued','Potwierdzam i usuwam','danger')}</footer></div>`);
  return;
 }
 if(action==='confirm-delete-fleet-issued'){
  const row=selected;
  await work(async()=>{
   await API.call({action:'delete-fleet-issued',id:row.id,revision:row.revision,confirmUndelivered:true});
   closeModal();selected=null;view='invoices';data.invoices=data.invoices.filter(r=>r.id!==row.id);render();
   toast('Faktura usunięta z BILL i CleanFleet');await refresh();render();
  });
  return;
 }
 if(action==='delete'){if(!window.confirm('Usunąć ten szkic? Numer nie został nadany.'))return;await work(async()=>{await API.call({action:'delete-draft',id:selected.id});await refresh();view='invoices';render();});return;}
 if(action==='xml'||action==='upo'){await work(async()=>{const r=await API.call({action:action==='xml'?'document':'upo',id:selected.id});download(r.xml,(action==='upo'?'UPO-':'')+selected.number.replaceAll('/','_')+'.xml','application/xml');});return;}
 if(action==='verify'){const tab=window.open('about:blank','_blank');if(tab)tab.opener=null;try{const row=await API.call({action:'document',id:selected.id});const url=await verificationUrl(row);if(tab)tab.location.href=url;else location.href=url;}catch(err){tab?.close();throw err;}return;}
 if(action==='gus-check'||action==='gus-remove-key'){await work(async()=>{const result=await API.call({action});await refresh();render();toast(result.message||'Usunięto klucz GUS');});return;}
 if(action==='check-ksef'){await work(async()=>{const result=await API.call({action:'check-ksef'});modal('Połączenie KSeF',`<div class="modal-body"><p>${e(result.message)}</p>${button('close-modal','Zamknij','primary')}</div>`);});return;}
 if(action==='new-party'||action==='edit-party'||action==='add-invoice-party'){const r=data.parties.find(r=>r.id===b.dataset.id),invoiceRow=action==='add-invoice-party'?data.invoices.find(row=>row.id===b.dataset.id):null;modal(r?'Edytuj kontrahenta':'Dodaj kontrahenta',`<form id="party-form" data-id="${r?.id||''}"><div class="grid">${partyFields(r?.payload||invoiceRow?.payload?.buyer||{})}</div><footer>${button('close-modal','Anuluj')}<button class="primary">Zapisz</button></footer></form>`);return;}
 if(action==='clear-month'){filters.month='';render();return;}
 if(action==='logout'){financeResult=null;financeMessage='';if(!await abandon())return;KSEF.reset();API.logout();data={invoices:[],parties:[],settings:{},counters:[]};editor=selected=null;dirty=false;login();}
 }catch(err){toast(err.message);const target=$('#page-error');if(target)target.textContent=err.message;}})();});
document.addEventListener('submit',event=>{event.preventDefault();if(busy)return;const f=event.target,values=new FormData(f);void work(async()=>{
 if(f.id==='robisie-positions-form'){await loadRobisiePositions();return;}
 if(f.id==='fleet-positions-form'){await loadFleetPositions();return;}
 if(f.id==='investment-link-form'){const [app,id]=String(values.get('link')||'').split(':');selected=await API.call({action:'investment-link',id:selected.id,revision:selected.revision,link:app?{app,id}:{}});closeModal();await refresh();render();toast('Zapisano powiązanie wewnętrzne.');return;}
 if(f.id==='demand-form'){const row=await API.call({action:'document',id:selected.id}),source=investmentLink(row),project=source?.app==='robisie'?(await API.investmentPurchases(source.id)).payload:null,amount=C.decimal(values.get('demandAmount')),payment=paymentFor(row),remaining=payment.evidence==='bank'?Math.min(Demand.outstanding(row,project),Math.round(payment.remaining*100)):Demand.outstanding(row,project);if(['paid','manual_paid'].includes(payment.state)||amount>remaining)throw Error('Saldo faktury zmieniło się. Otwórz wezwanie ponownie.');const compensation=await demandCompensation?.read(row);const html=Demand.demandHtml(row,{amount,deadline:values.get('demandDeadline'),language:values.get('demandLanguage')||'pl',compensation});closeModal();await previewHtml(html);return;}
 if(f.id==='login'){try{await API.login(values.get('email'),values.get('password'));await refresh();await openRequested();}catch(err){login(err.message);}return;}
 if(f.id==='sms-form'){smsConfig=await API.smsCall({action:'sms-save',key:values.get('smsKey')});f.reset();render();toast('Klucz SMS zapisany i sprawdzony.');return;}
 if(f.id==='sms-test-form'){const number=String(values.get('testNumber')||'');if(!window.confirm('Wysłać testową wiadomość SMS na '+number+'?'))return;const result=await API.smsCall({action:'sms-test',number,requestId:crypto.randomUUID()});toast('SMS przekazany operatorowi: '+result.status+'.');return;}
 if(f.id==='smtp-test-form'){const result=await API.call({action:'smtp-test',recipient:values.get('testRecipient')});toast('Wiadomość testowa wysłana na '+result.recipient);return;}
 if(f.id==='reminder-template-form'){reminderTemplate=await API.call({action:'reminder-template-save',subject:values.get('reminderSubject'),body:values.get('reminderBody')});render();toast('Zapisano treść przypomnienia.');return;}
 if(f.id==='receipt-template-form'){receiptTemplate=await API.call({action:'receipt-template-save',subject:values.get('receiptSubject'),body:values.get('receiptBody')});render();toast('Zapisano treść potwierdzenia.');return;}
 if(f.id==='smtp-form'){await API.call({action:'smtp-save',host:values.get('host'),port:465,username:values.get('username'),password:values.get('password')});smtpConfig=await API.call({action:'smtp-config'});render();toast('Połączenie SMTP działa. Możesz wysyłać przypomnienia.');return;}
 if(f.id==='gus-form'){await API.call({action:'gus-save-key',key:values.get('gusKey')});f.reset();await refresh();render();toast('Klucz zapisany. Połączenie z GUS działa.');return;}
 if(f.id==='settings-form'){await API.call({action:'save-settings',bank:values.get('bank')});await refresh();render();toast('Zapisano rachunek');return;}
 if(f.id==='party-form'){const old=data.parties.find(r=>r.id===f.dataset.id);await API.call({action:'save-party',id:old?.id,revision:old?.revision,payload:partyFromValues(values,'buyer')});closeModal();await refresh();render();toast('Kontrahent zapisany');return;}
 if(f.id==='external-reference-form'){if(values.get('externalKsefStatus')==='unknown')throw Error('Wybierz potwierdzony status oryginału.');selected=await API.call({action:'external-ksef-reference',id:selected.id,revision:selected.revision,ksefNumber:values.get('externalKsefNumber'),outsideKsef:values.get('externalKsefStatus')==='outside'});await refresh();render();toast('Zapisano status KSeF faktury źródłowej');return;}
 if(f.id==='invoice-form')await saveEditor();
});});
document.addEventListener('keydown',event=>{
 if(event.key==='Enter'&&event.target.id==='fleet-wash-plate'){
  event.preventDefault();
  $('[data-action="fleet-wash-search"]')?.click();
 }
});
document.addEventListener('invalid',event=>{if(event.target.closest('#buyer-details'))$('#buyer-details').open=true;},true);
document.addEventListener('input',event=>{if(event.target.name==='receiptTo'){const send=$('#modal [data-action="receipt-send"]');if(send)send.disabled=!receiptDraft?.configured||!event.target.value.trim()||!event.target.checkValidity();const notice=$('#receipt-recipient-issue');if(notice&&event.target.value.trim())notice.hidden=true;}const partyRoot=event.target.closest('[data-party-prefix]');if(partyRoot?.dataset.partyPrefix==='buyer'&&event.target.closest('#invoice-form'))updateBuyerSummary();if(partyRoot&&/(Nip|Name|Address|City|Regon|Krs)$/.test(event.target.name||'')){const note=partyRoot.querySelector('[data-registry-note]');if(note?.textContent.startsWith('Źródło:'))note.textContent='Dane zmienione ręcznie. Możesz pobrać je ponownie po NIP-ie.';}if(event.target.id==='search'){filters.q=event.target.value;renderInvoiceResults(filtered());scheduleSearch();}else if(event.target.id==='party-search'){$('#party-results').innerHTML=partyRows(event.target.value);}else if(event.target.id!=='fleet-wash-plate'&&event.target.closest('#invoice-form')){dirty=true;$('#draft-state').textContent='Niezapisane zmiany';if(event.target.closest('[data-line]')||['globalDiscount','advanceAmount'].includes(event.target.name))editTotals();}});
document.addEventListener('change',event=>{const target=event.target;
 if(view==='financial'&&target.name?.startsWith('financial-')){
  if(busy)return;
  financePeriod={...financePeriod,[target.name.slice(10)]:target.value};
  void work(()=>loadFinance());return;
 }
 if(target.id==='advance-refs'){readEditor();const refs=[...target.selectedOptions].map(o=>data.invoices.find(r=>r.id===o.value));if(refs.length){const first=refs[0].payload;editor.payload={...editor.payload,buyer:structuredClone(first.buyer),recipient:structuredClone(first.recipient),currency:first.currency,lines:structuredClone(first.lines),globalDiscount:first.globalDiscount||'0',orderNumber:first.orderNumber||'',contractNumber:first.contractNumber||'',advances:refs.map(r=>({id:r.id,number:r.number,ksefNumber:r.ksef_number,amount:r.payload.advanceAmount,lines:C.advanceAllocation(r.payload)}))};}else editor.payload.advances=[];resetBuyerPanels();dirty=true;render();return;}if(target.name==='documentType'){readEditor();editor.payload.documentType=target.value;editor.payload.paid=null;editor.payload.advances=[];dirty=true;render();return;}if(target.id==='robisie-invoice-mode'){try{setInvoiceMode(target.value);}catch(error){toast(error.message);render();}return;}if(target.name==='correctionMode'){readEditor();if(['data','tax'].includes(editor.payload.correction.mode)){const before=editor.payload.correction.before;editor.payload.lines=structuredClone(before.lines);editor.payload.payment=before.payment;editor.payload.bank=before.bank;}dirty=true;render();return;}if(target.matches('[name$=\"Kind\"]')){syncPartyType(target.closest('[data-party-prefix]'));if(target.closest('#invoice-form')){readEditor();dirty=true;}}if(target.dataset.amountLine!==undefined){applyInvestmentAmount(Number(target.dataset.amountLine),target.value);return;}if(['month','brand-filter','status-filter'].includes(target.id)){filters[{month:'month','brand-filter':'brand','status-filter':'status'}[target.id]]=target.value;renderInvoiceResults(filtered());scheduleSearch();}
 if(target.closest('#robisie-positions-form')&&target.name==='project'){
  $('#robisie-position-options').replaceChildren();return;
 }
 if(target.closest('#fleet-positions-form')){
  if(target.name==='company'||target.name==='period')$('#fleet-position-options').replaceChildren();
  if(target.name==='wash')showFleetSelection(target.form);
  return;
 }
 if(target.id==='investment-filter'){filters.investment=target.value;renderInvoiceResults(filtered());return;}
 if(target.id==='source-select'&&target.value){const [app,id]=target.value.split(':');void work(()=>importSource(app,id));}
 if(target.id==='party-select'&&target.value){readEditor();const p=data.parties.find(r=>r.id===target.value);editor.payload.buyer=structuredClone(p.payload);resetBuyerPanels();dirty=true;render();}
 if(target.id==='recipient-enabled'){$('#recipient-fields').hidden=!target.checked;document.querySelectorAll('#recipient-fields input').forEach(input=>{input.required=target.checked&&['recipientName','recipientAddress','recipientCity'].includes(input.name);});if(target.checked)syncPartyType($('#recipient-fields [data-party-prefix]'));}
 if(target.closest('#invoice-form')&&['buyerCountry','buyerKind'].includes(target.name)){readEditor();dirty=true;render();return;}
 if(target.name==='brand'){$('#brand-logo').src=C.logos[target.value];$('#brand-logo').alt=brandName(target.value);}
 if(target.name==='currency'||target.name==='vatRate'){editTotals();render();}
});
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
export async function verificationUrl(row){const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(row.xml))),hash=btoa(Array.from(digest,b=>String.fromCharCode(b)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');return 'https://qr.ksef.mf.gov.pl/invoice/'+C.SELLER.nip+'/'+row.payload.issueDate.split('-').reverse().join('-')+'/'+hash;}
async function openRequested(){const params=new URLSearchParams(location.search);fleetBatch=null;if(params.get('batch')){await openFleetBatch();if(!params.get('invoice')){view='fleet-batch';render();return;}}if(params.get('ksef')){KSEF.focusInvoice(params.get('ksef'),params.get('month'),params.get('kind')||(params.get('ksef')==='1'?'purchases':'sales'));view='ksef';render();return;}const id=new URLSearchParams(location.search).get('invoice');if(id){selected=await API.call({action:'document',id});if(selected.status==='draft'&&new URLSearchParams(location.search).get('edit')==='1'){editor=structuredClone(selected);view='edit';dirty=false;}else view='detail';render();if(view==='detail'&&params.get('reminder')==='1'){try{await openReminderPreview(id);}catch(err){toast(err.message);const target=$('#page-error');if(target)target.textContent=err.message;}}}else if(new URLSearchParams(location.search).get('new')==='1')await beginNew();else{view='invoices';render();}}
async function start(){if(!API.restoreSession()){login();return;}await work(async()=>{try{await refresh();await openRequested();}catch(err){login(err.message);}});promptBankReceipt();promptOverdueReminders();}
void start();

window.addEventListener('message',event=>{
 if(event.origin===location.origin&&event.source===window.parent&&event.data?.type==='robisie-pack-activated'&&!busy&&['invoices','detail','fleet-batch'].includes(view)){
  void refresh().then(async()=>{if(fleetBatch)await openFleetBatch();if(['invoices','detail','fleet-batch'].includes(view))render();}).catch(err=>toast(err.message));
  return;
 }
 if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='robisie-pack-navigate'||busy)return;
 let url;try{url=new URL(event.data.url);}catch{return;}if(url.origin!==location.origin||!['/bill/','/bill/index.html'].includes(url.pathname))return;
 void work(async()=>{if(!await abandon())return;KSEF.unmount();dirty=false;history.replaceState(null,'',url.pathname+url.search+url.hash);if(!API.getSession()){login();return;}await refresh();await openRequested();});
});

