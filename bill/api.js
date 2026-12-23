const URL='https://nxmrobbhfqijmbjjzbof.supabase.co';
const KEY='sb_publishable_9lz7NUv2-MloX7MEcH2-vQ_AZS8IIHz';
const SESSION_KEY='bill-auth-session-v1';
let session=null,refreshing=null;
export const getSession=()=>session;
export function restoreSession(){try{session=JSON.parse(localStorage.getItem(SESSION_KEY));}catch{session=null;}return session;}
function setSession(s){if(!s.expires_at&&s.expires_in)s.expires_at=Math.floor(Date.now()/1000)+s.expires_in;session=s;localStorage.setItem(SESSION_KEY,JSON.stringify(s));}
async function request(path,options={},auth=true){
 if(auth&&session?.expires_at&&session.expires_at*1000<Date.now()+30000){
  if(!refreshing)refreshing=request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})},false).then(setSession).finally(()=>{refreshing=null;});
  await refreshing;
 }
 const {timeoutMs=15000,binary=false,signal:externalSignal,...init}=options,controller=new AbortController();let timer;const abort=()=>controller.abort();if(externalSignal?.aborted)controller.abort();externalSignal?.addEventListener('abort',abort,{once:true});
 try{return await Promise.race([(async()=>{
  const res=await fetch(URL+path,{...init,signal:controller.signal,headers:{apikey:KEY,'Content-Type':'application/json',...(auth&&session?.access_token?{Authorization:'Bearer '+session.access_token}:{}),...init.headers}});
  if(binary&&res.ok)return new Uint8Array(await res.arrayBuffer());
  const raw=await res.text();let data;try{data=raw?JSON.parse(raw):null;}catch{throw new Error('Nieprawidłowa odpowiedź serwera.');}
  if(!res.ok){const error=new Error(data?.error||data?.message||data?.error_description||'Nie udało się zapisać danych.');error.code=data?.code;error.retryable=data?.retryable===true;error.retryAfter=data?.retryAfter||0;throw error;}
  return data;
 })(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();const error=new Error('Połączenie trwa zbyt długo. Odśwież listę, aby sprawdzić wynik operacji.');error.code='RS_NETWORK_TIMEOUT';reject(error);},timeoutMs);})]);}finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
}
export async function login(email,password){const s=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},false);setSession(s);return s;}
export function logout(){session=null;localStorage.removeItem(SESSION_KEY);}

export const call=(body,options={})=>request("/functions/v1/cleanfleet-bill",{method:"POST",body:JSON.stringify(body),timeoutMs:90000,...options});
export const smsCall=(body,options={})=>request("/functions/v1/bill-sms",{method:"POST",body:JSON.stringify(body),timeoutMs:30000,...options});

export const ksefAssignments=()=>request('/rest/v1/rs_ksef_links?select=*');
const stockRpc=(name,args={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(args),timeoutMs:90000});
export const ksefDocumentIndex=()=>stockRpc('rs_ksef_document_index');
export const ksefArchiveIndex=()=>stockRpc('bill_ksef_archive_index');
export const storeKsefArchive=(kind,rows)=>stockRpc('bill_ksef_archive_store',{p_kind:kind,p_rows:rows});
export const ksefArchiveContent=(number,hash)=>request('/rest/v1/bill_ksef_archive?select=content,metadata&ksef_number=eq.'+encodeURIComponent(number)+'&content=not.is.null').then(rows=>rows.find(r=>r.metadata.invoiceHash===hash)?.content||null);

export const ksefHistoryState=()=>stockRpc('rs_ksef_history_state');
export const markKsefHistory=to=>stockRpc('rs_ksef_mark_history',{p_to:to});
export const storeKsefMetadata=rows=>stockRpc('rs_ksef_store_metadata',{p_rows:rows});
export const storeKsefXml=(number,xml)=>stockRpc('rs_ksef_store_xml',{p_number:number,p_xml:xml});
export const ksefStock=()=>stockRpc('rs_ksef_stock');
export const setKsefReturn=({number,index,quantity,revision})=>stockRpc('rs_ksef_set_return',{p_number:number,p_index:index,p_quantity:quantity,p_revision:revision});
export const previewKsefPurchase=({xml})=>request('/rest/v1/rpc/rs_ksef_purchase_preview',{method:'POST',body:JSON.stringify({p_xml:xml}),timeoutMs:30000});
export const ksefAllocationContext=number=>request('/rest/v1/rpc/rs_ksef_allocation_context',{method:'POST',body:JSON.stringify({p_number:number})});
export const unassignKsef=({project,number,revision})=>request('/rest/v1/rpc/rs_unassign_ksef_purchase',{method:'POST',body:JSON.stringify({p_project:project,p_number:number,p_revision:revision}),timeoutMs:30000});
export const assignKsef=({project,number,kind,xml,billId,entries,previous,replacement,projectRevision,indices,referenceOnly})=>{
 if(kind==='sales'&&billId)return call({action:'robisie-sales-link',id:billId,projectId:project,number});
 if(kind==='purchases'&&!referenceOnly)return request('/rest/v1/rpc/rs_allocate_ksef_purchase',{method:'POST',body:JSON.stringify({p_project:project,p_number:number,p_xml:xml,p_entries:entries,p_revision:projectRevision,p_expected_document:previous?.document??null,p_replace_purchase:replacement||null,p_bill_id:billId||null}),timeoutMs:30000}).then(result=>result.link);
 return request('/rest/v1/rpc/rs_assign_ksef',{method:'POST',body:JSON.stringify({p_project:project,p_number:number,p_kind:kind,p_xml:xml,p_bill_id:billId||null}),timeoutMs:30000});
};

export const investmentPurchases=async id=>{const rows=await request('/rest/v1/rs_projects?id=eq.'+encodeURIComponent(id)+'&select=id,revision,payload');if(!rows?.[0])throw Error('Nie znaleziono inwestycji.');return rows[0];};

export const cleanfleetCostContext=number=>request('/rest/v1/rpc/cf_ksef_cost_context',{method:'POST',body:JSON.stringify({p_number:number})});
export const cleanfleetCompanies=()=>request('/rest/v1/rpc/cf_admin_companies_list',{method:'POST',body:'{}'});
export const cleanfleetCostLinks=()=>request('/rest/v1/cf_purchases?source_ksef_number=not.is.null&select=source_ksef_number,source_ksef_index');
export const saveCleanfleetCosts=({number,xml,entries,revision})=>request('/rest/v1/rpc/cf_save_ksef_costs',{method:'POST',body:JSON.stringify({p_number:number,p_xml:xml,p_entries:entries,p_revision:revision}),timeoutMs:30000});

// Read-only, source-specific payment evidence. An invoice without a ledger stays unknown.
export async function paymentEvidence(invoices){
 const issued=invoices.filter(r=>r?.status!=='draft'&&!r.payload?.correction);
 const validId=id=>typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id);
 const pages=(ids,load)=>Promise.all(Array.from({length:Math.ceil(ids.length/50)},(_,page)=>load(ids.slice(page*50,page*50+50)))).then(rows=>rows.flat());
 const projects=issued.map(r=>r.investment_link??r.payload?.source).filter(s=>s?.app==='robisie').map(s=>s.id);
 const fleet=[...new Set(issued.map(r=>r.payload?.source?.fleetId).filter(validId))];
 const numbers=[...new Set(issued.filter(r=>r.status==='accepted'&&r.payload?.currency==='PLN').map(r=>r.ksef_number)
  .filter(number=>typeof number==='string'&&/^\d{10}-\d{8}-[0-9a-f]{12}-[0-9a-f]{2}$/i.test(number)))];
 const fleetLookup=pages(fleet,ids=>call({action:'fleet-payments',ids}));
 const legacyIds=[...new Set(issued.filter(r=>r.status==='accepted'&&r.payload?.source?.app==='external').map(r=>r.id).filter(validId))];
 const legacyLookup=pages(legacyIds,ids=>call({action:'legacy-fleet-payments',ids}));
 const linksLookup=pages(numbers,ids=>request('/rest/v1/rs_ksef_links?select=ksef_number,project_id,document&kind=eq.sales&ksef_number=in.('+ids.join(',')+')'));
 const [links,fleetRows,legacyRows]=await Promise.all([linksLookup,fleetLookup,legacyLookup]);
 const projectIds=[...new Set([...projects,...links.map(r=>r.project_id)].filter(validId))];
 const projectRows=await pages(projectIds,ids=>request('/rest/v1/rs_projects?select=id,payload&id=in.('+ids.join(',')+')'));
 return {projects:new Map(projectRows.map(r=>[r.id,r.payload])),fleet:new Map(fleetRows.map(r=>[r.invoice_id,r.paid===true])),
  salesLinks:new Map(links.map(r=>[r.ksef_number,r])),legacyFleet:new Map(legacyRows.map(r=>[r.invoice_id,r.paid===true]))};
}

export const correctCostContext=number=>stockRpc('rs_ksef_cost_correction_context',{p_number:number});
export const applyCostCorrection=({project,number,amount,revision})=>stockRpc('rs_apply_ksef_cost_correction',{p_project:project,p_number:number,p_amount:amount,p_revision:revision});
export async function invoiceFamilies(rows){
 const all=new Map(rows.map(row=>[row.id,row]));
 for(let page=0;page<100;page++){
  const corrections=await call({action:'correction-history',page});
  for(const row of corrections)all.set(row.id,row);if(corrections.length<1000)break;
  if(page===99)throw Error('Nie pobrano pełnej historii korekt.');
 }
 for(let round=0;round<100;round++){
  const missing=[...new Set([...all.values()].map(r=>r.payload?.correction?.originalId).filter(id=>id&&!all.has(id)))];
  if(!missing.length)return [...all.values()];
  for(const id of missing){if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Nieprawidłowe powiązanie korekty.');all.set(id,await call({action:'document',id}));}
 }
 throw Error('Nie udało się odtworzyć powiązań korekt.');
}

