// Called only after cleanfleet-bill has authenticated the administrator.
// Bill's fiscal tables remain service-only; the browser receives fixed read projections.
export async function investmentBillList(db,userId,{kind,page=0}){
 if(!userId||!['parties','sales'].includes(kind)||!Number.isSafeInteger(page)||page<0||page>9999)throw Error('Nieprawidłowa lista lub strona Billa.');
 let query;
 if(kind==='parties')query=db.from('bill_parties').select('id,payload,revision').order('updated_at',{ascending:false});
 else query=db.from('bill_invoices').select('id,number,payload,investment_link,revision,status,ksef_number').eq('creator_id',userId).in('status',['issued','accepted']).order('created_at',{ascending:false});
 const result=await query.order('id',{ascending:true}).range(page*500,page*500+499);
 if(result.error)throw Error(result.error.message||'Nie udało się odczytać listy Billa.');
 return result.data;
}
