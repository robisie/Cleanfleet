// Corrections carry a delta from their immediate predecessor. Settle the whole chain
// against the original invoice, without treating drafts or rejected documents as debts.
export function invoiceSettlement(row,rows,amountCents){
 const byId=new Map(rows.map(item=>[item.id,item]));
 const root=item=>{
  const seen=new Set();
  while(item?.payload?.correction?.originalId&&byId.has(item.payload.correction.originalId)){
   if(seen.has(item.id))break;
   seen.add(item.id);item=byId.get(item.payload.correction.originalId);
  }
  return item?.id;
 };
 const changes=rows.filter(item=>item.payload?.correction&&item.number&&!['draft','rejected'].includes(item.status)&&root(item)===row.id);
 const original=amountCents(row.payload);
 const total=original+changes.reduce((sum,item)=>sum+amountCents(item.payload),0);
 if(!Number.isSafeInteger(total))throw Error('Nieprawidłowa kwota po korektach.');
 return {original,total:Math.max(0,total),corrections:changes};
}
