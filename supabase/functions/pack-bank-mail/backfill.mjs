// Replay stored originals through the normal importer. Each source commits
// independently, and uncertain parses retain their original needs-attention state.
export async function replayStatements(files,{read,parse,save,mark,validate,dryRun=true}){
 const results=[];
 for(const file of files){
  const result={id:file.id,name:file.filename,period:file.period};
  try{
   const bytes=await read(file),parsed=await parse(bytes);
   Object.assign(result,{transactions:parsed.transactions.length,incomes:(parsed.incomes||[]).length,range:parsed.range,warnings:parsed.warnings||[],unread:[...(parsed.unread||[]),...(parsed.unreadIncomes||[])].map(t=>({date:t.date,reason:t.reason,raw:String(t.raw||'').slice(0,800)}))});
   const batch={...parsed,name:file.filename,hash:file.sha256,period:file.period};
   if(validate)await validate(batch);
   if(dryRun){result.invalid=[...parsed.transactions,...(parsed.incomes||[])].filter(t=>t.date<parsed.range?.from||t.date>parsed.range?.to||!Number.isSafeInteger(t.amount)||t.amount<=0).map(t=>({date:t.date,amount:t.amount,raw:String(t.raw||'').slice(0,800)}));result.status='inspected';result.bankSummary=parsed.bankSummary;result.debitTotal=parsed.transactions.reduce((sum,t)=>sum+t.amount,0);result.creditTotal=(parsed.incomes||[]).reduce((sum,t)=>sum+t.amount,0);}
   else{
    const saved=await save(batch);
    if(saved.warning)throw Error(saved.warning);
    await mark(file,'imported',null);result.status='imported';
   }
  }catch(error){
   result.status='needs_attention';result.error=String(error.message||error).slice(0,500);
   if(!dryRun)await mark(file,'needs_attention',result.error);
  }
  results.push(result);
 }
 return {dry_run:dryRun,imported:results.filter(r=>r.status==='imported').length,errors:results.filter(r=>r.status==='needs_attention').length,files:results};
}
