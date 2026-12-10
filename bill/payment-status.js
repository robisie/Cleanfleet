// Payment evidence lives with the operation that received the money, not in Bill's KSeF status.
export function paymentStatus(invoice,source,mark=null){
 const total=Math.max(0,Math.round(Number(source?.total ?? 0)*100));
 if(invoice.status==='draft'||invoice.payload?.correction)return {state:'unknown',received:0,remaining:0};
 if(source?.kind==='cleanfleet'&&source.paid&&Number.isFinite(total))return {state:'paid',received:total/100,remaining:0};
 const invoiceTotal=source?.total??mark?.total;
 const due=Math.max(0,Math.round(Number(invoiceTotal)*100));
 const bankCents=Number(mark?.bank_cents);
 if(mark?.bank_cents!=null&&Number.isSafeInteger(bankCents)&&Number.isFinite(due)){
  const received=Math.max(0,Math.min(due,Math.max(bankCents,Math.round(Number(invoice.payload?.paid?.amount||0)*100))));
  return {state:received>=due?'paid':'partial',received:received/100,remaining:(due-received)/100,evidence:'bank',payments:mark.bank_payments||[]};
 }
 if(mark?.manual_paid)return {state:'manual_paid',received:null,remaining:null,evidence:'manual'};
 const upfront=invoice.payload?.paid;
 if(upfront&&Number.isFinite(due)&&!source){const received=Math.max(0,Math.min(due,Math.round(Number(upfront.amount)*100)));return {state:received>=due?'paid':'partial',received:received/100,remaining:(due-received)/100,evidence:'invoice'};}
 if(!source||!Number.isFinite(total))return {state:'unknown',received:0,remaining:0};
 let received=0;
 if(source.kind==='robisie'){
  const record=(source.project?.invoiceSettlements||[]).find(r=>r.id===(source.settlementId??invoice.id));
  received=(record?.allocations||[]).reduce((sum,item)=>sum+Math.round(Number(item.paid||0)*100),0)
   +(record?.existingReceipts||[]).reduce((sum,item)=>sum+Math.round(Number(item.amount||0)*100),0);
 }else if(source.kind==='cleanfleet')received=source.paid?total:0;
 else return {state:'unknown',received:0,remaining:0};
 received=Math.max(0,Math.min(total,Math.max(received,Math.round(Number(upfront?.amount||0)*100))));
 return {state:total&&received>=total?'paid':received?'partial':'unpaid',received:received/100,remaining:(total-received)/100};
}


export function invoicePaymentSummary(rows,amountCents,statusFor,settledTotal=null){
 const paid={count:0,amounts:new Map()},unpaid={count:0,amounts:new Map()};
 for(const row of rows){
  if(!row.number||row.status==='draft'||row.payload?.correction)continue;
  const currency=row.payload?.currency;
  if(!['PLN','EUR'].includes(currency))continue;
  try{
   const total=settledTotal?settledTotal(row):amountCents(row.payload);
   if(!Number.isSafeInteger(total)||total<=0)continue;
   const status=statusFor(row);
   const settled=['paid','manual_paid'].includes(status.state);
   const remaining=Math.round(Number(status.remaining)*100);
   const amount=!settled&&status.state==='partial'&&Number.isFinite(remaining)
    ? Math.max(0,Math.min(total,remaining))
    : total;
   const bucket=settled?paid:unpaid;
   bucket.count++;
   bucket.amounts.set(currency,(bucket.amounts.get(currency)||0)+amount);
  }catch{
   // Incomplete historical documents remain visible in the list.
  }
 }
 return {paid,unpaid};
}
