const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function investmentSalesLink(db,owner,body){
 if(!uuid.test(owner||'')||!uuid.test(body.id||'')||!uuid.test(body.projectId||'')||body.revision!=null&&(!Number.isSafeInteger(body.revision)||body.revision<1))throw Error('Nieprawidłowe przypisanie faktury.');
 const {data:invoice,error}=await db.from('bill_invoices').select('id,number,status,revision,ksef_number').eq('id',body.id).eq('creator_id',owner).single();
 if(error||!invoice?.number||invoice.status!=='accepted'||!invoice.ksef_number||body.number&&body.number!==invoice.ksef_number)throw Error('Nie znaleziono własnej faktury przyjętej w KSeF.');
 const saved=await db.rpc('bill_assign_robisie_sale',{p_owner:owner,p_invoice:invoice.id,p_revision:body.revision??invoice.revision,p_project:body.projectId});
 if(saved.error)throw Error(saved.error.message);
 if(!saved.data?.link||!saved.data?.invoice)throw Error('Nie potwierdzono przypisania faktury. Odśwież dane.');
 return {...saved.data.link,billInvoice:saved.data.invoice};
}
