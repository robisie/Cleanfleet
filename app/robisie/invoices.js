import * as C from './core.js?v=1.0.127';
import {invoiceAmount} from '../../bill/core.js?v=1.0.15';
export const amount=row=>invoiceAmount(row.payload)/100;
export const linkedPaid=record=>C.round((record?.existingReceipts||[]).reduce((s,r)=>s+C.number(r.amount),0));
export const paid=record=>C.round((record?.allocations||[]).reduce((s,a)=>s+C.number(a.paid),0)+linkedPaid(record));
export const assigned=record=>C.round((record?.allocations||[]).reduce((s,a)=>s+C.number(a.amount),0)+linkedPaid(record));
export const isFullyPaid=(project,row)=>!!row&&amount(row)>0&&paid((project.invoiceSettlements||[]).find(r=>r.id===row.id))>=amount(row);
export function purchaseAssignments(project,invoiceId){
 const record=(project.invoiceSettlements||[]).find(r=>r.id===invoiceId),receiptIds=new Set((record?.existingReceipts||[]).map(r=>r.id));
 return (project.purchases||[]).flatMap(item=>{
  const direct=(record?.allocations||[]).filter(a=>a.kind==='purchase'&&a.id===item.id),linked=Object.entries(item.receiptPayments||{}).filter(([id,value])=>receiptIds.has(id)&&C.number(value)>0),cash=receiptIds.has('purchase-payment:'+item.id)?C.purchasePayment({...item,invoicePayments:{},receiptPayments:{}}).paid:0;
  if(!direct.some(a=>C.number(a.amount)>0||C.number(a.paid)>0)&&!linked.length&&!cash&&!C.number(item.invoicePayments?.[invoiceId]))return [];
  return [{id:item.id,shop:item.shop,invoice:item.invoice,description:item.description,amount:C.round(Math.max(C.number(item.invoicePayments?.[invoiceId]),direct.reduce((s,a)=>s+C.number(a.paid),0))+linked.reduce((s,[,value])=>s+C.number(value),0)+cash)}];
 });
}
// Detaching releases only this invoice's purchase allocations, retaining every inflow.
export function detachInvoicePurchases(project,invoiceId){
 const next=structuredClone(project),record=(next.invoiceSettlements||[]).find(r=>r.id===invoiceId);if(!record)return next;
 const receiptIds=new Set((record.existingReceipts||[]).map(r=>r.id));let released=0;
 for(const item of next.purchases||[]){
  const direct=(record.allocations||[]).filter(a=>a.kind==='purchase'&&a.id===item.id),received=C.round(direct.reduce((s,a)=>s+C.number(a.paid),0));
  if(C.round(item.invoicePayments?.[invoiceId])!==received)throw Error('Wpłaty zakupu nie zgadzają się z fakturą. Odśwież inwestycję.');
  released=C.round(released+direct.reduce((s,a)=>s+C.number(a.amount)-C.number(a.paid),0));
  for(const allocation of direct)if(C.number(allocation.paid)>0){
   const receipt={id:C.uid(),kind:'materials',stageId:'',amount:C.round(allocation.paid),date:allocation.date||record.date,note:'Wpłata z faktury '+record.number,invoicePaymentSource:invoiceId};next.receipts||=[];next.receipts.push(receipt);record.existingReceipts||=[];record.existingReceipts.push({id:receipt.id,kind:receipt.kind,amount:receipt.amount,date:receipt.date});
  }
  if(receiptIds.has('purchase-payment:'+item.id)){
   const amount=C.purchasePayment({...item,invoicePayments:{},receiptPayments:{}}).paid;
   if(amount>0){const receipt={id:C.uid(),kind:'materials',stageId:'',amount,date:item.paidDate||item.date,note:'Wpłata odłączona od zakupu: '+(item.shop||'')+' '+(item.invoice||'')};next.receipts||=[];next.receipts.push(receipt);record.existingReceipts=record.existingReceipts.map(r=>r.id==='purchase-payment:'+item.id?{id:receipt.id,kind:receipt.kind,amount,date:receipt.date}:r);item.paid=false;item.paidAmount=0;}
  }
  if(item.invoicePayments){delete item.invoicePayments[invoiceId];if(!Object.keys(item.invoicePayments).length)delete item.invoicePayments;}
  if(item.receiptPayments){for(const id of receiptIds)delete item.receiptPayments[id];if(!Object.keys(item.receiptPayments).length)delete item.receiptPayments;}
 }
 record.allocations=(record.allocations||[]).filter(a=>a.kind!=='purchase');
 if(released>0){const pool=record.allocations.find(a=>a.key==='materials:advance');if(pool)pool.amount=C.round(C.number(pool.amount)+released);else record.allocations.push({key:'materials:advance',kind:'materials',id:'advance',label:'Zaliczka na materiały',amount:released,paid:0});}
 return refreshReceiptLinks(next);
}
// A quick payment records actual money once. Planned allocations are replaced
// with dated receipts, so previous payment dates and purchase sources survive.
export function markPaid(project,row,{amount:received,date,kind='materials',receiptIds=[],method='transfer',stageId='',note='',purposeOnly=false}){
 if(!row?.number||row.status==='draft'||row.originKind==='purchases'||row.referenceOnly||row.payload?.correction||row.payload?.currency!=='PLN')throw Error('Wybierz wystawioną fakturę sprzedażową w PLN.');
 const value=Number(received),total=amount(row);if(!Number.isFinite(value)||value<0||!['materials','work'].includes(kind))throw Error('Podaj prawidłową kwotę i cel wpłaty.');
 if(value>0&&!/^\d{4}-\d{2}-\d{2}$/.test(date||''))throw Error('Podaj datę wpływu.');
 if(new Set(receiptIds).size!==receiptIds.length)throw Error('Zaliczka została wybrana więcej niż raz.');
 const next=structuredClone(project);next.receipts||=[];next.invoiceSettlements||=[];
 let record=next.invoiceSettlements.find(r=>r.id===row.id);
 if(!record){record={id:row.id,number:row.number,total,date,allocations:[],existingReceipts:[]};next.invoiceSettlements.push(record);}
 record.total=total;record.existingReceipts||=[];record.allocations||=[];
 const available=C.effectiveReceipts(next).filter(r=>!r.invoiceId),selected=receiptIds.map(id=>{const r=available.find(r=>r.id===id);if(!r)throw Error('Wpłata nie istnieje lub jest już powiązana z fakturą.');return r;});
 const incoming=C.round(value+selected.reduce((s,r)=>s+C.number(r.amount),0)),fullyPaidAfter=C.round(paid(record)+incoming)>=total;
 if(C.round(paid(record)+incoming)>total)throw Error('Wpłaty przekraczają kwotę faktury. Zmniejsz nową wpłatę lub wybór zaliczek.');
 if(!incoming){if(paid(record)>=total)return structuredClone(project);throw Error('Wpisz otrzymaną kwotę lub wybierz wcześniej zapisaną wpłatę.');}
 const makeRoom=n=>{let release=Math.max(0,C.round(assigned(record)+n-total));for(const a of record.allocations){const take=Math.min(release,Math.max(0,C.round(a.amount-a.paid)));a.amount=C.round(a.amount-take);release=C.round(release-take);}if(release>0)throw Error('Brak wolnej kwoty faktury.');};
 const link=r=>{makeRoom(r.amount);record.existingReceipts.push({id:r.id,amount:C.round(r.amount),date:r.date||'',kind:r.kind});};
 for(const receipt of selected)link(receipt);
 let left=C.round(value);
 const add=(n,purpose,targetStage='',purchase)=>{const receipt={id:C.uid(),date,kind:purpose,stageId:targetStage,amount:n,note:note||'Wpłata z faktury '+row.number,invoicePaymentSource:row.id,...(purposeOnly?{paymentMethod:method,paymentType:method==='cash'?'cash-invoice':'invoice-transfer'}:{})};next.receipts.push(receipt);link(receipt);if(purchase){if(purchase.paidAmount==null){purchase.paidAmount=0;purchase.paid=false;}purchase.receiptPayments={...purchase.receiptPayments,[receipt.id]:n};}};
 for(const a of purposeOnly?[]:record.allocations){
  if(!left)break;if(a.kind==='purchase'&&!fullyPaidAfter)continue;const purchase=a.kind==='purchase'?next.purchases?.find(p=>p.id===a.id):null;
  const room=a.kind==='purchase'?(purchase?C.purchasePayment(purchase).remaining:0):left;
  const take=C.round(Math.min(left,Math.max(0,C.round(a.amount-a.paid)),room));if(!take)continue;
  a.amount=C.round(a.amount-take);add(take,['purchase','materials'].includes(a.kind)?'materials':'work',a.kind==='stage'?a.id:'',purchase);left=C.round(left-take);
 }
 if(left)add(left,kind,kind==='work'?stageId:'');
 return refreshReceiptLinks(next);
}
export function paymentResetPreview(project,row){
 if(!row?.number||row.status==='draft'||row.originKind==='purchases'||row.referenceOnly||row.payload?.correction||row.payload?.currency!=='PLN')throw Error('Wybierz wystawioną fakturę sprzedażową w PLN.');
 const checked=refreshReceiptLinks(structuredClone(project)),record=(checked.invoiceSettlements||[]).find(item=>item.id===row.id),sources=C.effectiveReceipts(checked);
 const receipts=(record?.existingReceipts||[]).map(link=>{
  const source=sources.find(receipt=>receipt.id===link.id),stored=checked.receipts?.find(receipt=>receipt.id===link.id);
  if(!source)throw Error('Nie znaleziono wpłaty powiązanej z fakturą. Odśwież inwestycję.');
  const generated=!!stored&&(stored.invoicePaymentSource===row.id||['Wpłata z faktury '+row.number,'Wpłata na materiały z faktury '+row.number].includes(stored.note));
  return {...source,removable:!!stored,generated};
 });
 return {paid:paid(record),receipts,allocationPaid:C.round((record?.allocations||[]).reduce((sum,item)=>sum+C.number(item.paid),0))};
}
// Clear invoice payment attribution; remove only receipts explicitly selected in the form.
// Earlier advances stay recorded and become available to link again without another inflow.
export function clearPaid(project,row,{removeReceiptIds=[]}={}){
 if(purchaseAssignments(project,row.id).length)throw Error('Najpierw odepnij zakupy przypisane do tej faktury. Dopiero potem można cofnąć zapłatę.');
 if(!Array.isArray(removeReceiptIds))throw Error('Nieprawidłowy wybór wpłat do cofnięcia.');
 const preview=paymentResetPreview(project,row),selected=new Set(removeReceiptIds);
 if(selected.size!==removeReceiptIds.length||removeReceiptIds.some(id=>!preview.receipts.some(receipt=>receipt.id===id&&receipt.removable)))throw Error('Nieprawidłowy wybór wpłat do cofnięcia.');
 for(const id of selected)if((project.invoiceSettlements||[]).some(record=>record.id!==row.id&&(record.existingReceipts||[]).some(receipt=>receipt.id===id)))throw Error('Wpłata jest powiązana z inną fakturą. Najpierw sprawdź jej rozliczenia.');
 let next=structuredClone(project);const record=(next.invoiceSettlements||[]).find(item=>item.id===row.id);if(!record||!preview.paid)return next;
 record.allocations=(record.allocations||[]).map(item=>({...item,paid:0}));record.existingReceipts=[];
 for(const receipt of preview.receipts){
  const key=receipt.kind==='materials'?'materials:advance':receipt.stageId&&next.stages?.some(stage=>stage.id===receipt.stageId)?'stage:'+receipt.stageId:'work:all';
  const existing=record.allocations.find(item=>item.key===key),target=targets(next).find(item=>item.key===key);
  if(!target)throw Error('Nie znaleziono celu wpłaty. Sprawdź rozliczenie faktury.');
  if(existing)existing.amount=C.round(C.number(existing.amount)+C.number(receipt.amount));
  else record.allocations.push({...target,amount:C.round(receipt.amount),paid:0});
 }
 for(const purchase of next.purchases||[])if(purchase.invoicePayments){delete purchase.invoicePayments[row.id];if(!Object.keys(purchase.invoicePayments).length)delete purchase.invoicePayments;}
 for(const id of selected)next=changeReceipt(next,id,null,{detach:true});
 return refreshReceiptLinks(next);
}
export function withoutInvoice(project,id){
 const p=structuredClone(project);p.invoiceSettlements=(p.invoiceSettlements||[]).filter(r=>r.id!==id);
 for(const item of p.purchases||[]){if(item.invoicePayments){delete item.invoicePayments[id];if(!Object.keys(item.invoicePayments).length)delete item.invoicePayments;}}
 return p;
}
export const purchaseLinks=(project,id)=>(project.invoiceSettlements||[]).filter(r=>purchaseAssignments(project,r.id).some(item=>item.id===id));
// Release a cost allocation without erasing money already received from the investor.
export function detachPurchase(project,id){
 const p=structuredClone(project),item=p.purchases?.find(x=>x.id===id);
 if(!item)throw Error('Nie znaleziono zakupu.');
 const allocations=(p.invoiceSettlements||[]).flatMap(r=>(r.allocations||[]).filter(a=>a.kind==='purchase'&&a.id===id));
 if(C.round(allocations.reduce((s,a)=>s+C.number(a.paid),0))!==C.invoicePurchasePaid(item))throw Error('Wpłaty zakupu nie zgadzają się z rozliczeniami faktur. Odśwież inwestycję przed odłączeniem.');
 p.receipts||=[];
 const manual=C.effectiveReceipts(p).find(r=>r.id==='purchase-payment:'+id);
 const receipt=manual?{id:C.uid(),date:manual.date,kind:'materials',stageId:'',amount:manual.amount,note:'Zaliczka na materiały — odłączona od zakupu: '+(item.shop||'')+' '+(item.invoice||'')}:null;
 if(receipt)p.receipts.push(receipt);
 for(const record of p.invoiceSettlements||[]){
  const received=C.round((record.allocations||[]).filter(a=>a.kind==='purchase'&&a.id===id).reduce((s,a)=>s+C.number(a.paid),0));
  record.allocations=(record.allocations||[]).filter(a=>a.kind!=='purchase'||a.id!==id);
  record.existingReceipts=(record.existingReceipts||[]).map(link=>link.id==='purchase-payment:'+id&&receipt?{id:receipt.id,amount:receipt.amount,date:receipt.date,kind:'materials'}:link);
  if(received>0){
   const advance=record.allocations.find(a=>a.key==='materials:advance');
   if(advance){advance.amount=C.round(C.number(advance.amount)+received);advance.paid=C.round(C.number(advance.paid)+received);}
   else record.allocations.push({key:'materials:advance',kind:'materials',id:'advance',label:'Zaliczka na materiały — bez przypisania do zakupu',remaining:Number.MAX_SAFE_INTEGER,amount:received,paid:received});
  }
 }
 delete item.invoicePayments;delete item.receiptPayments;
 // Legacy imports use separate material receipts rather than paidAmount.
 if(item.paidAmount!=null||allocations.length){item.paid=false;item.paidAmount=0;}
 return refreshReceiptLinks(p);
}
export function targets(p){
 const t=C.totals(p),remaining=Math.max(0,C.round(C.finalWorkAmount(p)-t.paid));
 return [...(p.purchases||[]).map(x=>({key:'purchase:'+x.id,kind:'purchase',id:x.id,label:'Materiały: '+(x.shop||'')+' — '+x.description,remaining:C.purchasePayment(x).remaining})),
 {key:'materials:advance',kind:'materials',id:'advance',label:'Zaliczka na materiały — bez przypisania do zakupu',remaining:Number.MAX_SAFE_INTEGER},
 ...(p.stages||[]).map(x=>({key:'stage:'+x.id,kind:'stage',id:x.id,label:x.name,remaining:Math.max(0,C.round(Math.min(remaining,t.agreed*C.number(x.percent)/100-C.effectiveReceipts(p).filter(r=>r.kind==='work'&&r.stageId===x.id).reduce((s,r)=>s+C.number(r.amount),0))))})),
 {key:'work:all',kind:'work',id:'all',label:'Rozliczenie całości prac',remaining}];
}
export const availableReceipts=(project,invoiceId)=>C.effectiveReceipts(withoutInvoice(project,invoiceId)).filter(r=>!r.invoiceId&&C.number(r.amount)>0);
export function validateReceiptAllocations(project){
 const used=new Map();
 for(const item of project.purchases||[])for(const [id,value] of Object.entries(item.receiptPayments||{})){
  const receipt=(project.receipts||[]).find(r=>r.id===id),amount=Number(value);
  if(!receipt||receipt.kind!=='materials'&&!(project.mixedSettlement&&receipt.kind==='work')||!Number.isFinite(amount)||amount<0)throw Error('Nieprawidłowe rozliczenie wcześniejszej zaliczki.');
  used.set(id,C.round((used.get(id)||0)+amount));
  if(used.get(id)>C.number(receipt.amount)+.001)throw Error('Kwota rozliczeń zakupów przekracza wcześniejszą zaliczkę.');
 }
 return project;
}
export function refreshReceiptLinks(project){
 validateReceiptAllocations(project);
 const receipts=C.effectiveReceipts(project);
 for(const record of project.invoiceSettlements||[]){
  record.existingReceipts=(record.existingReceipts||[]).map(link=>{
   const receipt=receipts.find(r=>r.id===link.id);
   if(!receipt)throw Error('Najpierw odłącz wpłatę od faktury '+record.number+'.');
   return {id:receipt.id,amount:C.round(receipt.amount),date:receipt.date,kind:receipt.kind};
  });
  if(assigned(record)>record.total+.001)throw Error('Zmiana wpłaty przekracza kwotę faktury '+record.number+'. Najpierw zmień jej powiązania.');
 }
 return project;
}
// Editing a receipt must never leave purchase allocations referring to missing money.
// Detaching is an explicit UI choice; unrelated receipts and invoice allocations stay intact.
export function changeReceipt(project,id,replacement,{detach=false}={}){
 if(!(project.receipts||[]).some(r=>r.id===id))throw Error('Nie znaleziono wpłaty. Odśwież inwestycję.');
 if(replacement&&(!Number.isFinite(replacement.amount)||replacement.amount<=0||!['work','materials'].includes(replacement.kind)))throw Error('Podaj prawidłową kwotę i cel wpłaty.');
 const next=structuredClone(project);
 next.receipts=replacement?next.receipts.map(r=>r.id===id?{...replacement,id}:r):next.receipts.filter(r=>r.id!==id);
 if(detach){
  for(const item of next.purchases||[])if(item.receiptPayments){delete item.receiptPayments[id];if(!Object.keys(item.receiptPayments).length)delete item.receiptPayments;}
  for(const record of next.invoiceSettlements||[])record.existingReceipts=(record.existingReceipts||[]).filter(r=>r.id!==id);
 }
 for(const record of project.invoiceSettlements||[])if((record.existingReceipts||[]).some(r=>r.id===id)&&purchaseAssignments(project,record.id).length){
  const after=(next.invoiceSettlements||[]).find(r=>r.id===record.id),link=after?.existingReceipts?.find(r=>r.id===id),afterPaid=C.round(paid(after)-C.number(link?.amount)+(link?C.number(replacement?.amount):0));
  if(afterPaid<record.total&&afterPaid<paid(record)){const error=Error('Najpierw odepnij zakupy od faktury '+record.number+'. Nie można cofnąć jej zapłaty przez zmianę wpłaty.');error.code='RS_INVOICE_PURCHASES';throw error;}
 }
 try{return refreshReceiptLinks(next);}catch(error){error.code='RS_RECEIPT_LINKS';throw error;}
}
export function apply(project,row,allocations,date,existingIds=[]){
 if(row.originKind==='purchases'||row.referenceOnly)throw Error('Ten dokument nie jest fakturą sprzedażową do rozliczenia w PLN.');
 if(!row.number||row.status==='draft'||row.payload.correction)throw Error('Rozliczenie wymaga wystawionej faktury podstawowej.');
 if(row.payload.currency!=='PLN')throw Error('Rozliczenie inwestycji wymaga faktury w PLN.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Podaj datę wpływu.');
 const p=withoutInvoice(project,row.id),available=targets(p),seen=new Set();
 if(!Array.isArray(existingIds)||new Set(existingIds).size!==existingIds.length)throw Error('Nieprawidłowy wybór wcześniejszych wpłat.');
 const receipts=availableReceipts(p,row.id),existingReceipts=existingIds.map(id=>{
  const receipt=receipts.find(r=>r.id===id);
  if(!receipt)throw Error('Wybrana wpłata nie istnieje lub jest już powiązana z inną fakturą.');
  return {id:receipt.id,amount:C.round(receipt.amount),date:receipt.date,kind:receipt.kind};
 });
 const list=allocations.map(a=>{
  const target=available.find(t=>t.key===a.key),value=Number(a.amount),received=Number(a.paid);
  if(!target||seen.has(a.key)||!Number.isFinite(value)||!Number.isFinite(received)||value<0||received<0||received>value)throw Error('Sprawdź przypisane kwoty i wpłaty.');
  seen.add(a.key);
  if(C.round(received)>target.remaining+.001)throw Error('Wpłata przekracza pozostałą należność: '+target.label);
  const previous=(project.invoiceSettlements||[]).find(r=>r.id===row.id)?.allocations?.find(x=>x.key===a.key);return {...target,amount:C.round(value),paid:C.round(received),...(a.date||previous?.date?{date:a.date||previous.date}:{})};
 }).filter(a=>a.amount>0||a.paid>0);
 if(assigned({allocations:list,existingReceipts})>amount(row)+.001)throw Error('Suma przypisanych kwot przekracza kwotę faktury.');
 const workPaid=list.filter(a=>a.kind==='stage'||a.kind==='work').reduce((s,a)=>s+a.paid,0);
 if(workPaid>C.round(Math.max(0,C.finalWorkAmount(p)-C.totals(p).paid))+.001)throw Error('Łączna wpłata za etapy i całość przekracza pozostałą kwotę za prace.');
 for(const a of list.filter(a=>a.kind==='purchase'&&a.paid>0)){
  const item=p.purchases.find(x=>x.id===a.id);item.invoicePayments={...item.invoicePayments,[row.id]:a.paid};
 }
 p.invoiceSettlements.push({id:row.id,number:row.number,date,total:amount(row),allocations:list,existingReceipts});
 if(!isFullyPaid(p,row)&&(purchaseAssignments(project,row.id).length||purchaseAssignments(p,row.id).some(item=>item.amount>0)))throw Error('Zakupy można rozliczyć tylko fakturą oznaczoną jako zapłacona. Najpierw odepnij istniejące zakupy przed cofnięciem zapłaty.');
 return p;
}

