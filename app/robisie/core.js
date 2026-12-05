export const VERSION='1.0.127';
export const MODULES=[['overview','Panel inwestycji'],['ledger','Wspólne rozliczenie'],['data','Dane inwestycji'],['contract','Umowa'],['rooms','Pomieszczenia'],['offer','Oferta wstępna'],['works','Kalkulacja końcowa'],['payments','Etapy i płatności'],['journal','Dziennik prac'],['handover','Odbiór inwestycji'],['summary','Zestawienie prac'],['shopping','Do kupienia'],['purchases','Zakupy i materiały']];
export const uid=()=>crypto.randomUUID();
export const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw'}).format(new Date());
export function workDays(values){
 if(!Array.isArray(values))return [];
 return [...new Set(values.filter(value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value))].sort();
}
export function number(v){const n=Number(String(v??'').replace(',','.'));return Number.isFinite(n)?n:0;}
export const money=v=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(number(v));
export const quantity=v=>new Intl.NumberFormat('pl-PL',{maximumFractionDigits:3}).format(number(v));
export const round=v=>Math.round((number(v)+Number.EPSILON)*100)/100;
export const roundUp=v=>{const scaled=number(v)*100;return Math.ceil(scaled-Number.EPSILON*Math.max(1,Math.abs(scaled))*4)/100;};
export const measurement=v=>new Intl.NumberFormat('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2}).format(roundUp(v));
export const finalWorkAmount=p=>(p.works?.length?round(totals(p).works.after-number(p.workCredit)):totals(p).agreed);
export function sortSummary(rows,key='category',direction=1){return [...rows].sort((a,b)=>{const comparison=['qty','value'].includes(key)?number(a[key])-number(b[key]):String(a[key]??'').localeCompare(String(b[key]??''),'pl',{numeric:true});return direction*comparison||String(a.name??'').localeCompare(String(b.name??''),'pl');});}
export const COPY_SECTIONS=[['data','Dane inwestora i adresy'],['rooms','Pomieszczenia i pomiary'],['offer','Oferta wstępna'],['works','Zakres prac do realizacji'],['contract','Warunki umowy'],['stages','Etapy płatności (bez wpłat)'],['purchases','Lista materiałów i zakupów (nieopłacona)'],['journal','Treść dziennika (bez dat i potwierdzeń)'],['handover','Uwagi do odbioru (bez akceptacji)']];
export function copyProject(source,sections,name,investor,date=today()){
 const chosen=new Set(sections),result=newProject(name,investor,date),roomIds=new Map();
 if(chosen.has('data'))for(const key of ['address','investorAddress','phone','email','pesel'])result[key]=structuredClone(source[key]??'');
 if(['rooms','offer','works','journal'].some(key=>chosen.has(key)))result.rooms=(source.rooms||[]).map(room=>{const id=uid();roomIds.set(room.id,id);return {...structuredClone(room),id};});
 const lines=items=>(items||[]).map(line=>{const item={...structuredClone(line),id:uid(),roomId:roomIds.get(line.roomId)||'',done:false};if(item.quantityBasis)item.quantityBasis.roomId=item.roomId;return item;});
 if(chosen.has('offer')){result.offer=lines(source.offer);result.discount=number(source.discount);result.materialEstimate=number(source.materialEstimate);}
 if(chosen.has('works')){result.works=lines(source.works);result.workDiscount=number(source.workDiscount??source.discount);}
 if(source.calculationPrecision==='source'&&(chosen.has('offer')||chosen.has('works')))result.calculationPrecision='source';
 if(chosen.has('contract'))for(const key of ['paymentDays','materialAdvance','terminationPercent','contractPlace'])result[key]=structuredClone(source[key]??result[key]);
 if(chosen.has('stages'))result.stages=(source.stages||[]).map(stage=>({...structuredClone(stage),id:uid(),due:'',invoice:''}));
 if(chosen.has('purchases'))result.purchases=(source.purchases||[]).map(item=>({id:uid(),date:'',shop:item.shop||'',description:item.description||'',invoice:'',amount:number(item.amount),charge:number(item.charge),paid:false}));
 if(chosen.has('journal'))result.journal=(source.journal||[]).map(item=>({id:uid(),date:'',roomId:roomIds.get(item.roomId)||'',description:item.description||'',investorConfirmed:false,contractorConfirmed:false}));
 result.handover={date:'',receiver:chosen.has('handover')?source.handover?.receiver||'':'',notes:chosen.has('handover')?source.handover?.notes||'':'',accepted:false};
 return result;
}
export function attachment(project,prefix,version){return `${prefix}-${project.contract_number.replace('UUR-','')}${version?'/V'+version:''}`;}
const geometrySignature=(parts,shared,openings,height)=>JSON.stringify([parts.map(p=>[number(p.length),number(p.width),number(p.height??height)]),number(shared),number(openings)]);
export function roomArea(room){
 const parts=room.parts?.length?room.parts:[room];
 const floor=parts.reduce((s,p)=>s+number(p.length)*number(p.width),0);
 const wall=parts.reduce((s,p)=>s+2*(number(p.length)+number(p.width))*number(p.height??room.height),0);
 const snapshot=room.sourceAreas;let reference;try{reference=snapshot&&JSON.parse(snapshot.geometry);}catch{}if(reference&&geometrySignature(reference[0],reference[1],reference[2],room.height)===geometrySignature(parts,room.sharedWalls,room.openings,room.height))return {...snapshot.values,perimeter:parts.reduce((s,p)=>s+2*(number(p.length)+number(p.width)),0)};
 return {floor,ceiling:floor,walls:Math.max(0,wall-number(room.sharedWalls)-number(room.openings)),perimeter:parts.reduce((s,p)=>s+2*(number(p.length)+number(p.width)),0)};
}
export const lineValue=line=>line.included===false?0:round(number(line.qty)*number(line.price));
const calculationValue=line=>line.calculationPrecision==='source'?(line.included===false?0:number(line.qty)*number(line.price)):lineValue(line);
export const calculationBasis=(lines,discount)=>JSON.stringify([number(discount),lines.map(l=>[l.id,number(l.qty),number(l.price),l.included!==false]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
export function workTotals(lines,discount=0,settlement){const raw=lines.reduce((s,l)=>s+calculationValue(l),0),factor=1-number(discount)/100,doneRaw=lines.filter(l=>l.done).reduce((s,l)=>s+calculationValue(l),0),sourceAmountApplied=settlement&&Number.isFinite(settlement.amount)&&settlement.amount>=0&&settlement.basis===calculationBasis(lines,discount);return {before:round(raw),after:round(sourceAmountApplied?settlement.amount:(lines.some(l=>l.calculationPrecision==='source')?raw:round(raw))*factor),done:round(sourceAmountApplied?(raw?settlement.amount*doneRaw/raw:0):doneRaw*factor),hours:lines.reduce((s,l)=>s+number(l.hours),0),days:lines.reduce((s,l)=>s+number(l.days),0),...(sourceAmountApplied?{sourceAmountApplied:true}:{})};}

// Legacy imports already have material receipts; explicit paidAmount uses investor settlement semantics.
export const invoicePurchasePaid=item=>round(Object.values(item.invoicePayments||{}).reduce((s,n)=>s+number(n),0));
export const receiptPurchasePaid=item=>round(Object.values(item.receiptPayments||{}).reduce((s,n)=>s+number(n),0));
export function purchasePayment(item){
 const corrected=!!item.ksefCorrections?.length,explicit=item.paidAmount!=null||item.receiptPayments!=null,amount=Math.max(0,number(corrected?item.correctionPaidBaseline??item.amount:item.amount)),charge=Math.max(0,number(item.charge)),limit=explicit?charge:amount;
 const basePaid=item.paid?(explicit?(corrected?Math.max(0,number(item.paidAmount)):Math.min(limit,Math.max(0,number(item.paidAmount)))):amount):0;
 const actual=basePaid+invoicePurchasePaid(item)+receiptPurchasePaid(item),paid=corrected?actual:Math.min(limit,actual);
 const ratio=limit?paid/limit:(corrected||item.paid&&!explicit?1:0);
 return {paid,charged:explicit?charge:charge*Math.min(1,ratio),remaining:round(Math.max(0,(corrected?charge:limit)-paid)),state:ratio>=1?'full':paid>0?'partial':'unpaid',...(corrected?{overpaid:round(Math.max(0,paid-charge))}:{})};
}
// Display order only: settlement group, purchase date descending, newest addition for ties.
export function orderPurchases(items){
 return items.map((item,index)=>({item,index})).sort((a,b)=>Number(purchasePayment(a.item).state==='full')-Number(purchasePayment(b.item).state==='full')||String(b.item.date||'').localeCompare(String(a.item.date||''))||b.index-a.index).map(({item})=>item);
}
export function purchasePaymentLabel(item){
 const payment=purchasePayment(item);
 return `${payment.state==='full'?'Rozliczono z inwestorem w całości':payment.state==='partial'?'Częściowo rozliczono z inwestorem':'Nierozliczony z inwestorem'}: ${money(payment.paid)} · Pozostało: ${money(payment.remaining)}${payment.overpaid>0?' · Nadpłata po korekcie: '+money(payment.overpaid):''}`;
}
export function effectiveReceipts(p){
 const invoiceReceipts=(p.invoiceSettlements||[]).flatMap(r=>(r.allocations||[]).filter(a=>a.paid>0).map(a=>({id:'invoice:'+r.id+':'+a.key,invoiceId:r.id,date:a.date||r.date,kind:['purchase','materials'].includes(a.kind)?'materials':'work',stageId:a.kind==='stage'?a.id:'',amount:a.paid,note:'Wpłata z faktury '+r.number})));
 const receipts=[...(p.receipts||[]),...invoiceReceipts,...(p.purchases||[]).filter(item=>!p.mixedSettlement&&item.paidAmount!=null&&purchasePayment({...item,invoicePayments:{},receiptPayments:{}}).paid>0).map(item=>({id:'purchase-payment:'+item.id,purchaseId:item.id,date:item.paidDate||item.date,kind:'materials',stageId:'',amount:purchasePayment({...item,invoicePayments:{},receiptPayments:{}}).paid,note:`${p.mixedSettlement?'Wpłata inwestora na zakup':'Rozliczenie zakupu'}: ${item.shop||''} — ${item.description||''}`}))];
 return receipts.map(receipt=>{if(receipt.invoiceId)return receipt;const invoice=(p.invoiceSettlements||[]).find(r=>(r.existingReceipts||[]).some(x=>x.id===receipt.id));return invoice?{...receipt,invoiceId:invoice.id,note:`Wpłata z faktury ${invoice.number} — wcześniej odnotowana${receipt.note?': '+receipt.note:''}`}:receipt;});
}
// Presentation grouping keeps original receipts and allocation IDs intact.
export function displayedReceipts(receipts){
 const rows=[],groups=new Map();
 for(const receipt of receipts){
  if(!receipt.displayGroup||receipt.invoiceId||number(receipt.settlementWithheld)){rows.push({...receipt});continue;}
  const key=JSON.stringify([receipt.displayGroup,receipt.kind,receipt.settlementCategory]);let group=groups.get(key);
  if(!group){group={...receipt,amount:0,parts:[],grouped:true};groups.set(key,group);rows.push(group);}
  group.parts.push(receipt);group.amount=round(group.amount+number(receipt.amount));
  if(group.date!==(receipt.date||''))group.date='';
 }
 return rows;
}
// Presentation grouping only. Accounting keeps each allocation in effectiveReceipts.
export function receiptRows(p){
 const rows=[],groups=new Map();
 for(const receipt of displayedReceipts(effectiveReceipts(p))){
  if(!receipt.invoiceId){rows.push({...receipt});continue;}
  const key=JSON.stringify([receipt.invoiceId,receipt.date]);let group=groups.get(key);
  if(!group){group={...receipt,amount:0,parts:[]};groups.set(key,group);rows.push(group);}
  group.parts.push(receipt);group.amount=round(group.amount+receipt.amount);
 }
 return rows.map(r=>{
  const parts=r.parts||[r],kinds=new Set(parts.map(x=>x.kind));
  const labels=[...new Set(parts.map(x=>x.kind==='materials'?'Materiały':p.stages?.find(s=>s.id===x.stageId)?.name||'Rozliczenie końcowe'))];
  return {...r,kindLabel:p.mixedSettlement?'Wspólna pula':kinds.size>1?'Materiały i prace':r.kind==='materials'?'Zaliczka na materiały':'Za prace',stageLabel:p.mixedSettlement?'Wspólne rozliczenie':labels.join(', ')};
 });
}
export function purchaseTotals(p){
 const items=p.purchases||[],payments=items.map(purchasePayment);
 const spent=round(items.reduce((s,x)=>s+(p.mixedSettlement||x.paidAmount!=null||x.ksefCorrections?.length?number(x.amount):purchasePayment(x).paid),0));
 const charged=round(p.mixedSettlement?items.reduce((s,x)=>s+number(x.charge),0):payments.reduce((s,x)=>s+x.charged,0));
 const outstanding=round(payments.reduce((s,x)=>s+x.remaining,0));
 const advances=p.mixedSettlement?round(Math.min(charged,Math.max(0,effectiveReceipts(p).reduce((s,x)=>s+number(x.amount),0)))):round(effectiveReceipts(p).filter(x=>x.kind==='materials').reduce((s,x)=>s+number(x.amount),0));
 return {spent,charged,outstanding,advances,actualBalance:round(advances-spent),balance:round(advances-charged),difference:round(charged-spent)};
}
export const acceptedAmount=offer=>offer.agreedAmount!=null?round(offer.agreedAmount):workTotals(offer.lines,offer.discount).after;
export const activeOffer=p=>(p.acceptedOffers||[]).find(offer=>offer.version===p.activeOfferVersion)||p.acceptedOffers?.at(-1);
export function selectOfferVersion(project,version){
 const offer=(project.acceptedOffers||[]).find(item=>item.version===Number(version));
 if(!offer)throw new Error('Nie znaleziono tej wersji oferty.');
 const next=structuredClone(project);
 if(next.activeOfferVersion===offer.version)return next;
 next.offerCalculations=next.offerCalculations||{};
 if(next.works?.length||next.activeOfferVersion!=null)next.offerCalculations[next.activeOfferVersion??next.acceptedOffers[0]?.version??'legacy']={works:structuredClone(next.works||[]),discount:next.workDiscount,changes:structuredClone(next.changes||[])};
 const saved=next.offerCalculations[offer.version];
 const previous=new Map((next.works||[]).filter(line=>line.id).map(line=>[line.id,line]));
 const sameScope=(a,b)=>a&&['name','roomId','unit','qty','included'].every(key=>(a[key]??(key==='included'?true:''))===(b[key]??(key==='included'?true:'')));
 next.works=saved?structuredClone(saved.works):offer.lines.map(line=>({...structuredClone(line),done:!!(sameScope(previous.get(line.id),line)&&previous.get(line.id).done)}));
 next.workDiscount=saved?saved.discount:number(offer.discount);
 next.changes=saved?structuredClone(saved.changes||[]):[];
 next.activeOfferVersion=offer.version;
 return next;
}
export function acceptOfferVersion(project,date=today()){
 if(!(project.offer||[]).some(line=>line.included!==false&&number(line.qty)>0))throw new Error('Dodaj przynajmniej jedną pracę z ilością.');
 const next=structuredClone(project),version=Math.max(0,...(next.acceptedOffers||[]).map(item=>number(item.version)))+1;
 next.acceptedOffers=next.acceptedOffers||[];
 next.acceptedOffers.push({version,date,lines:structuredClone(next.offer),discount:next.discount,materialEstimate:next.materialEstimate});
 next.status='oferta';
 return selectOfferVersion(next,version);
}
export function totals(p){
 const offer=workTotals(p.offer||[],p.discount,p.sourceCalculation?.offer),works=workTotals(p.works||[],p.workDiscount??p.discount,p.sourceCalculation?.works),materials=purchaseTotals(p);
 const accepted=activeOffer(p);
 const agreed=accepted?acceptedAmount(accepted):offer.after,workCredit=round(p.workCredit);
 const paid=p.mixedSettlement?round(effectiveReceipts(p).reduce((s,x)=>s+number(x.amount),0)-materials.advances):round(effectiveReceipts(p).filter(x=>x.kind!=='materials').reduce((s,x)=>s+number(x.amount),0));
 const result={offer,works,materials,agreed,paid,workCredit,remaining:round(p.mixedSettlement?works.done+materials.charged-paid-materials.advances-workCredit:p.calculationPrecision==='source'?((works.sourceAmountApplied?works.done:(p.works||[]).filter(l=>l.done).reduce((s,l)=>s+calculationValue(l),0)*(1-number(p.workDiscount??p.discount)/100))+(p.purchases||[]).reduce((s,x)=>s+purchasePayment(x).charged,0)-effectiveReceipts(p).reduce((s,x)=>s+number(x.amount),0)-workCredit):works.done+materials.charged-paid-materials.advances-workCredit),workRemaining:round(works.done-paid-workCredit),change:round(works.after-agreed)};
 const closing=p.zeroSettlement?finalSettlement(p,result):null;
 if(closing?.zeroed){result.remaining=0;result.workRemaining=0;result.zeroSettlement=closing.adjustment;}
 return result;
}
// A closing adjustment is not a receipt. A subsequent financial change reopens the settlement.
export function finalSettlement(p,t=totals(p)){
 const cents=v=>Math.round(number(v)*100),items=p.purchases||[],pooled=p.mixedSettlement;
 const materialCost=items.reduce((sum,item)=>sum+cents(Math.max(0,number(item.charge))),0),receivedTotal=cents(t.materials.advances+t.paid);
 const materialReceived=pooled?Math.min(materialCost,receivedTotal):cents(t.materials.advances);
 const workCost=cents(Math.max(0,p.works?.length?round(t.works.done-t.workCredit):t.agreed)),workReceived=pooled?receivedTotal-materialReceived:cents(t.paid);
 const unallocated=pooled?0:items.reduce((sum,item)=>sum+cents(purchasePayment(item).remaining),0);
 const basis=[materialCost,materialReceived,workCost,workReceived,unallocated,!!pooled];
 const stored=p.zeroSettlement,zeroed=stored?.version===1&&Array.isArray(stored.basis)&&JSON.stringify(stored.basis)===JSON.stringify(basis);
 return {materialCost,materialReceived,workCost,workReceived,unallocated,basis,zeroed,adjustment:zeroed?stored:null};
}
export function aggregate(lines){const map=new Map();for(const l of lines){if(l.included===false)continue;const key=serviceKey(l);const row=map.get(key)||{name:l.name,category:l.category,unit:l.unit,qty:0,value:0};row.qty+=number(l.qty);row.value=round(row.value+lineValue(l));map.set(key,row);}return [...map.values()].sort((a,b)=>a.category.localeCompare(b.category,'pl')||a.name.localeCompare(b.name,'pl'));}
export function newProject(name,investor,date=today()){
 return {name,investor,address:'',investorAddress:'',phone:'',email:'',pesel:'',status:'przygotowanie',contractDate:date,contractPlace:'',startDate:'',endDate:'',discount:0,workDiscount:0,materialEstimate:0,rooms:[],offer:[],works:[],acceptedOffers:[],changes:[],shoppingList:[],purchases:[],receipts:[],journal:[],trips:[],stages:[{id:uid(),name:'Etap I',percent:40,description:'Prace demontażowe i przygotowawcze, pomiary i kalkulacja materiału',due:'',invoice:''},{id:uid(),name:'Etap II',percent:30,description:'Organizacja materiału, zabudowy i instalacje',due:'',invoice:''},{id:uid(),name:'Etap III',percent:30,description:'Prace wykończeniowe i końcowe rozliczenie',due:'',invoice:''}],paymentDays:7,materialAdvance:0,terminationPercent:0,contractText:'',handover:{date:'',receiver:'',notes:'',accepted:true}};
}
export function changeRecord(before,after){
 const a=new Map(before.map(x=>[x.id,x])),b=new Map(after.map(x=>[x.id,x]));const list=[];
 for(const [id,l] of b){const old=a.get(id);if(!old||JSON.stringify(old)!==JSON.stringify(l))list.push({id:uid(),date:today(),name:l.name,roomId:l.roomId,before:old||null,after:l,accepted:false});}
 for(const [id,l] of a)if(!b.has(id))list.push({id:uid(),date:today(),name:l.name,roomId:l.roomId,before:l,after:null,accepted:false});
 return list;
}
export function contractTemplate(project,settings){
 const p=project.payload,t=totals(p),company=settings.company||{};
 const stages=p.stages.map(s=>`${s.name}: ${quantity(s.percent)}% (${money(t.agreed*number(s.percent)/100)}), ${s.description}.`).join('\n');
 return `UMOWA O WYKONANIE PRAC REMONTOWYCH\nNumer: ${project.contract_number}\nZawarta dnia ${p.contractDate} w ${p.contractPlace||'……………………'}.\n\nZLECENIODAWCA\n${p.investor||'……………………'}, adres: ${p.investorAddress||'……………………'}, PESEL: ${p.pesel||'……………………'}.\n\nWYKONAWCA\n${company.name||'ROBISIĘ-FER sp. z o.o.'}, ${company.address||'……………………'}, NIP: ${company.nip||'6351861297'}, KRS: ${company.krs||'……………………'}, reprezentowany przez ${company.representative||'Michał Sobota – prezes zarządu'}.\n\n§1. Przedmiot umowy\nWykonawca zobowiązuje się wykonać prace remontowe w nieruchomości przy ${p.address||'……………………'}. Zakres i wynagrodzenie określa oferta ${attachment(project,'OFE',activeOffer(p)?.version||1)}. Wymiary pomieszczeń określa załącznik ${attachment(project,'WYM')}.\n\n§2. Termin\nRozpoczęcie: ${p.startDate||'do ustalenia'}. Zakończenie: ${p.endDate||'do ustalenia'}.\n\n§3. Przygotowanie lokalu\nZleceniodawca przygotuje lokal do prac, w szczególności opróżni remontowane pomieszczenia z mebli i dekoracji. Nieprzygotowanie lokalu, które bezpośrednio uniemożliwi lub wstrzyma prace, skutkuje karą umowną 600 zł brutto za każdy dzień roboczy przestoju.\n\n§4. Wynagrodzenie i materiały\nUzgodnione wynagrodzenie za prace wynosi ${money(t.agreed)}. Cena nie obejmuje materiałów. Zleceniodawca dostarcza je na bieżąco lub powierza Wykonawcy ich zakup w swoim imieniu. Uzgodniona zaliczka materiałowa wynosi ${money(p.materialAdvance)} i jest płatna przed rozpoczęciem prac. Zakupy zostaną szczegółowo rozliczone.\n\n§5. Dokumentacja\nZleceniodawca udzieli informacji i udostępni dokumenty potrzebne do prawidłowego wykonania prac. Prace wymagające zezwolenia nie zostaną wykonane bez odpowiedniej dokumentacji.\n\n§6. Rozliczenia\n${stages}\nZapłata nastąpi w ciągu ${p.paymentDays} dni od otrzymania faktury. Rachunek: ${company.account||'……………………'}. Zmiany zakresu i zakupy zostaną rozliczone końcowo zgodnie z kalkulacją ${attachment(project,'KAL-K')} i zestawieniem ${attachment(project,'ROZ')}.\n\n§7. Wykonanie i odbiór\nPrace będą wykonywane zgodnie ze sztuką budowlaną. Odbiór nastąpi zgodnie z ustaleniami stron oraz wymaganiami dotyczącymi wykonywanych prac.\n\n§8. Dostęp do lokalu\nZleceniodawca udostępni klucze na okres realizacji. Wprowadzanie dodatkowych ekip i wykonywanie prac mogących utrudnić realizację wymaga uzgodnienia z Wykonawcą.\n\n§9. Osoby trzecie\nZleceniodawca nie udostępni terenu prac osobom trzecim bez swojej obecności lub obecności Wykonawcy.\n\n§10. Zakończenie przed terminem\nRozliczenie nastąpi według szczegółowej kalkulacji wykonanych prac. Uzgodniona kara za nieuzasadnione rozwiązanie umowy lub niewywiązywanie się z niej wynosi ${quantity(p.terminationPercent)}% sumy końcowego rozliczenia.\n\n§11. Zmiany umowy\nZmiany wymagają formy pisemnej.\n\n§12. Pozostałe sprawy\nW sprawach nieuregulowanych mają zastosowanie przepisy kodeksu cywilnego.\n\n§13. Egzemplarze\nUmowę sporządzono w dwóch jednobrzmiących egzemplarzach, po jednym dla każdej strony.\n\nData i podpis Wykonawcy: ………………………\nData i podpis Inwestora: ………………………`;
}

// Catalog names and units are shared; each investment retains its price snapshot.
export const catalogMarkup=(settings,project)=>number(project?.markup??settings.markup??35);
export const serviceKey=service=>[service.category,service.name,service.unit].map(value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('pl')).join('|');
export function projectCatalog(settings,project){
 const snapshots=new Map((project?.catalog||[]).map(item=>[item.id,item]));
 return (settings.catalog||[]).map(item=>({...structuredClone(item),base:number(snapshots.get(item.id)?.base??item.base)}));
}
export function captureCatalog(settings,project){return {...project,catalog:projectCatalog(settings,project),markup:catalogMarkup(settings,project)};}
export function catalogCorrectionPreview(catalog,percent){
 const raw=String(percent??'').trim().replace(',','.');const value=Number(raw);
 if(!raw||!Number.isFinite(value)||value<=-100||value>1000||value===0)throw new Error('Wpisz korektę różną od zera, większą niż −100% i nie większą niż 1000%.');
 return catalog.map(item=>({id:item.id,name:item.name,category:item.category,before:round(item.base),after:round(number(item.base)*(1+value/100))}));
}
export function correctCatalog(settings,percent,reason='',date=new Date().toISOString()){
 const changes=catalogCorrectionPreview(settings.catalog||[],percent);
 if(!changes.length)throw new Error('Cennik jest pusty.');
 const next=structuredClone(settings),prices=new Map(changes.map(item=>[item.id,item.after]));
 next.catalog=next.catalog.map(item=>({...item,base:prices.get(item.id)}));
 next.catalogCorrections=[...(next.catalogCorrections||[]),{id:uid(),date,percent:number(percent),reason:String(reason).trim(),changes}];
 return next;
}
export function lastCatalogCorrection(settings){return (settings.catalogCorrections||[]).filter(item=>!item.undoneAt).at(-1);}
export function undoCatalogCorrection(settings,date=new Date().toISOString()){
 const last=lastCatalogCorrection(settings);if(!last)throw new Error('Brak korekty do cofnięcia.');
 const prices=new Map((settings.catalog||[]).map(item=>[item.id,item.base]));
 if(last.changes.some(item=>!prices.has(item.id)||round(prices.get(item.id))!==item.after))throw new Error('Po korekcie zmieniono ceny usług. Cofnięcie nadpisałoby te zmiany.');
 const next=structuredClone(settings),previous=new Map(last.changes.map(item=>[item.id,item.before]));
 next.catalog=next.catalog.map(item=>previous.has(item.id)?{...item,base:previous.get(item.id)}:item);
 next.catalogCorrections=next.catalogCorrections.map(item=>item.id===last.id?{...item,undoneAt:date}:item);
 return next;
}

// Parse arithmetic as numbers and operators only; never execute user-provided code.
export function calculateNumber(input){
 const source=String(input??'').trim().replaceAll(',','.').replaceAll('−','-').replaceAll('×','*').replaceAll('÷','/');
 if(!source||source.length>500)throw new Error('Wpisz liczbę lub działanie, np. 25+3+7-2.');
 let position=0,depth=0;
 const error=()=>{throw new Error('Nieprawidłowe działanie. Użyj liczb, +, −, *, / i nawiasów.');};
 const space=()=>{while(/\s/.test(source[position]||'')&&position<source.length)position++;};
 function primary(){space();if(++depth>40)error();let value;
  const token=source[position];
  if(token==='+'||token==='-'){position++;value=(token==='-'?-1:1)*primary();}
  else if(token==='('){position++;value=sum();space();if(source[position++]!==')')error();}
  else {const match=source.slice(position).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i);if(!match)error();position+=match[0].length;value=Number(match[0]);}
  depth--;return value;
 }
 function product(){let value=primary();space();while(source[position]==='*'||source[position]==='/'){const op=source[position++],right=primary();if(op==='/'&&right===0)throw new Error('Nie można dzielić przez zero.');value=op==='*'?value*right:value/right;space();}return value;}
 function sum(){let value=product();space();while(source[position]==='+'||source[position]==='-'){const op=source[position++],right=product();value=op==='+'?value+right:value-right;space();}return value;}
 const value=sum();space();if(position!==source.length)error();if(!Number.isFinite(value))throw new Error('Wynik działania jest zbyt duży.');
 return Object.is(value,-0)?0:Number.isInteger(value)||/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(source)?value:Number(value.toPrecision(15));
}

export function categoryNames(values){const names=new Map();for(const value of values){const name=String(value||'').trim().replace(/\s+/g,' '),key=name.toLocaleLowerCase('pl');if(name&&!names.has(key))names.set(key,name);}return [...names.values()].sort((a,b)=>a.localeCompare(b,'pl'));}
export function canonicalCategory(value,names){const name=String(value||'').trim().replace(/\s+/g,' ');if(!name)throw new Error('Wybierz lub wpisz kategorię pracy.');return names.find(x=>x.toLocaleLowerCase('pl')===name.toLocaleLowerCase('pl'))||name;}
export function roomWalls(room){if(!room)return [];const parts=room.parts?.length?room.parts:[room];return parts.flatMap((part,i)=>[part.length,part.width,part.length,part.width].map((length,j)=>({id:`${i}-${j}`,name:`${parts.length>1?`Część ${i+1} · `:''}Ściana ${j+1}`,length:number(length),height:number(part.height??room.height),area:roundUp(number(length)*number(part.height??room.height))})));}
export function selectedWallArea(walls){if(!walls.length)throw new Error('Zaznacz przynajmniej jedną ścianę.');return roundUp(walls.reduce((sum,wall)=>{const area=number(wall.area),deduction=calculateNumber(wall.deduction||0);if(area<=0)throw new Error('Uzupełnij dodatnie wymiary pomieszczenia.');if(deduction<0||deduction>area)throw new Error('Odliczenie musi mieścić się między zerem a powierzchnią ściany.');return sum+area-deduction;},0));}

export function selectedSurfaceArea(room,walls,surfaces={}){if(!room)throw new Error('Wybierz pomieszczenie.');if(!walls.length&&!surfaces.walls&&!surfaces.floor&&!surfaces.ceiling)throw new Error('Zaznacz ściany, sufit lub podłogę.');const areas=roomArea(room);return roundUp((surfaces.walls?areas.walls:walls.length?selectedWallArea(walls):0)+(surfaces.floor?areas.floor:0)+(surfaces.ceiling?areas.ceiling:0));}

// Saved routes belong to one Robisię project. Offer lines retain a priced snapshot.
export const isTravelService=name=>/^dojazd(?:y)?(?:\s|$|[—–-])/i.test(String(name||'').trim());
export function savedTrip(data,id=uid()){
 const name=String(data.name||'').trim(),points=data.points;
 if(!name||name.length>200)throw new Error('Podaj nazwę trasy (maksymalnie 200 znaków).');
 if(!Array.isArray(points)||points.length<2||!points.every(point=>point.label&&Array.isArray(point.coords)&&point.coords.length===2&&point.coords.every(Number.isFinite)&&Math.abs(point.coords[0])<=180&&Math.abs(point.coords[1])<=90))throw new Error('Potwierdź wszystkie adresy trasy.');
 const meters=Number(data.meters),consumption=Number(data.consumption),price=Number(data.price);
 if(![meters,consumption,price].every(Number.isFinite)||meters<0||consumption<=0||price<=0)throw new Error('Oblicz trasę z poprawną ceną paliwa i spalaniem.');
 const km=meters/1000,liters=km*consumption/100;
 return {...structuredClone(data),id,name,meters,consumption,price,km,liters,cost:round(liters*price)};
}
export function tripLineData(trip){
 return {name:'Dojazd — '+trip.name,unit:'szt.',price:round(trip.cost),travelBasis:structuredClone(trip)};
}

// The purchase document threshold is a workflow reminder, independent of settlement.
export const purchaseNeedsInvoice=item=>number(item.amount)>450&&item.documentType!=='settlement-expense'&&!item.sourceKsefNumber&&item.documentType!=='invoice';
export function roomLineAmount(project,kind,roomId){
 const type=kind==='works'?'works':'offer',all=project[type]||[];
 const rows=all.filter(l=>(l.roomId||'')===roomId);
 const discount=type==='works'?(project.workDiscount??project.discount):project.discount;
 const full=workTotals(all,discount,project.sourceCalculation?.[type]);
 if(full.sourceAmountApplied){
  const raw=all.reduce((s,l)=>s+calculationValue(l),0);
  return round(raw?full.after*rows.reduce((s,l)=>s+calculationValue(l),0)/raw:0);
 }
 return workTotals(rows,discount).after;
}
export const roomWorkAmount=(project,roomId)=>roomLineAmount(project,'works',roomId);

// Shared settlement reads the native project entries; it never stores a second copy.
export function settlementRows(project){
 const rows=[],t=totals(project),factor=1-number(project.workDiscount??project.discount)/100;
 const add=(item,kind,amount,category,description,id=item.id)=>rows.push({id:String(id??kind+':'+rows.length),kind,date:item.date||item.workDate||'',dateHint:item.dateHint||'',sequence:number(item.sourceSequence)||999999,category,description,plus:amount>0?round(amount):0,minus:amount<0?round(-amount):0,needsExplanation:!!item.needsExplanation});
 const done=(project.works||[]).filter(l=>l.done&&l.included!==false),weights=done.map(line=>Math.max(0,calculationValue(line)*factor)),weightTotal=weights.reduce((sum,n)=>sum+n,0);let workSum=0;
 done.forEach((line,index)=>{const amount=index===done.length-1?round(t.works.done-workSum):round(weightTotal?t.works.done*weights[index]/weightTotal:0);workSum=round(workSum+amount);add(line,'works',-amount,line.settlementCategory||line.category||'Robocizna',line.name);});
 for(const item of project.purchases||[])add(item,'purchases',-(project.mixedSettlement?number(item.charge):purchasePayment(item).charged),item.settlementCategory||'Materiały i zakupy',item.description);
 for(const item of displayedReceipts(effectiveReceipts(project))){
  // Earlier-receipt allocations add no inflow. Shared pools also include actual cash recorded at a purchase.
  if(String(item.id).startsWith('purchase-payment:'))continue;
  const withheld=Math.max(0,number(item.settlementWithheld));
  add(item,item.grouped?'grouped-receipts':item.invoiceId||item.purchaseId?'linked':'receipts',number(item.amount)+withheld,item.settlementCategory||(item.kind==='materials'?'Zaliczki materiałowe':'Wpłaty'),item.note||'Wpłata');
  if(withheld)add(item,'receipts',-withheld,'Potrącenia',`Potrącenie ${number(item.settlementRate)}% — ${item.note||'wpłata'}`,item.id+':withheld');
 }
 if(t.workCredit)add({id:'work-credit'},'credit',t.workCredit,'Obniżki','Uzgodniona obniżka za prace');
 rows.sort((a,b)=>a.date&&b.date?a.date.localeCompare(b.date)||a.sequence-b.sequence:a.date?-1:b.date?1:a.sequence-b.sequence||a.id.localeCompare(b.id));
 let balance=0;return rows.map(row=>({...row,balance:balance=round(balance+row.plus-row.minus)}));
}
export function settlementTotals(project){
 const rows=settlementRows(project),groups=new Map();let plus=0,minus=0,withheld=0;
 for(const row of rows){plus=round(plus+row.plus);minus=round(minus+row.minus);if(row.id.endsWith(':withheld'))withheld=round(withheld+row.minus);const group=groups.get(row.category)||{category:row.category,plus:0,minus:0,count:0};group.plus=round(group.plus+row.plus);group.minus=round(group.minus+row.minus);group.count++;groups.set(row.category,group);}
 return {rows,groups:[...groups.values()],plus,minus,withheld,expenses:round(minus-withheld),balance:round(plus-minus),undated:rows.filter(r=>!r.date).length,unexplained:rows.filter(r=>r.needsExplanation).length};
}
export function settlementSelection(rows,{category='',search='',dateFilter='all'}={}){
 const query=String(search).trim().toLocaleLowerCase('pl');
 const filtered=rows.filter(row=>(!category||row.category===category)&&(!query||[row.description,row.category].join(' ').toLocaleLowerCase('pl').includes(query))&&(dateFilter!=='undated'||!row.date));
 const incomeCents=filtered.reduce((sum,row)=>sum+Math.round(number(row.plus)*100),0),expenseCents=filtered.reduce((sum,row)=>sum+Math.round(number(row.minus)*100),0);
 return {rows:filtered,count:filtered.length,income:incomeCents/100,expense:expenseCents/100,balance:(incomeCents-expenseCents)/100};
}
export function settlementReceipt(data,previous={}){
 const gross=round(number(data.gross)),rate=number(data.rate||0);if(gross<=0||rate<0||rate>=100)throw Error('Podaj dodatnią wpłatę i potrącenie od 0 do mniej niż 100%.');
 const withheld=round(gross*rate/100);return {...previous,id:previous.id||uid(),date:data.date||'',kind:data.kind==='materials'?'materials':'work',stageId:previous.stageId||'',amount:round(gross-withheld),settlementWithheld:withheld,settlementRate:rate,settlementCategory:String(data.category||'Wpłaty').trim(),note:String(data.description||'Wpłata').trim(),dateHint:data.date?'':previous.dateHint||'',needsExplanation:!!data.needsExplanation};
}
