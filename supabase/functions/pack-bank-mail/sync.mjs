import {mergeStatement} from './import.mjs';

export function createStatementSaver({db,P,openAccount,seal,reconcile}){
 const check=result=>{if(result.error)throw result.error;return result.data;};
 return async function saveStatement(uid,batch){
  for(let attempt=0;attempt<3;attempt++){
   const row=check(await db.from('cf_payment_vaults').select('envelope,revision').eq('user_id',uid).maybeSingle());
   if(!row?.envelope?.accountKey)throw Error('Najpierw otwórz Moje finanse i przełącz dostęp na konto.');
   const {state,key}=await openAccount(row.envelope),next=mergeStatement(state,batch,P);
   const envelope={...await seal(next,key,row.envelope.salt),accountKey:row.envelope.accountKey};
   const saved=check(await db.from('cf_payment_vaults').update({envelope,revision:row.revision+1,updated_at:new Date().toISOString()}).eq('user_id',uid).eq('revision',row.revision).select('revision'));
   if(saved.length){
    // Bank data is already committed. A BILL failure must not pretend it was lost.
    let warning='';try{await reconcile(uid,next);}catch{warning='Finanse uzupełniono, ale nie odświeżono dopasowań w Bill. Ponów synchronizację wyciągu.';}
    return {ok:true,warning};
   }
  }
  throw Error('Finanse były równocześnie edytowane. Ponów import.');
 };
}

export function csvBatch(statement,name,hash){
 const map=operation=>({date:operation.booked,recipient:operation.party||operation.description,title:operation.title,account:operation.counterAccount.replace(/^PL/i,'').replace(/\s/g,''),amount:Number(operation.amount<0n?-operation.amount:operation.amount),currency:statement.currency,raw:[operation.description,operation.party,operation.title].join(' | ')});
 return {name,hash,format:'csv',period:statement.month,range:{from:statement.from,to:statement.to},currency:statement.currency,warnings:[],transactions:statement.operations.filter(o=>o.amount<0n).map(map),incomes:statement.operations.filter(o=>o.amount>0n).map(map)};
}
