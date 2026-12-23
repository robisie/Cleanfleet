const URL='https://nxmrobbhfqijmbjjzbof.supabase.co';
const KEY='sb_publishable_9lz7NUv2-MloX7MEcH2-vQ_AZS8IIHz';
const SESSION_KEY='robisie-auth-session-v1';
let session=null,refreshing=null;
export const getSession=()=>session;
export function restoreSession(){try{session=JSON.parse(localStorage.getItem(SESSION_KEY));}catch{session=null;}return session;}
function setSession(s){if(!s.expires_at&&s.expires_in)s.expires_at=Math.floor(Date.now()/1000)+s.expires_in;session=s;localStorage.setItem(SESSION_KEY,JSON.stringify(s));}
// One delayed modal covers concurrent slow requests; fast autosaves do not flash.
const pendingRequests=new Map();let requestProgressTimer=null,requestProgressDialog=null,requestOverflow=null;
function requestProgress(path){
 if(typeof document==='undefined'||!document.body)return ()=>{};
 const token=Symbol(),label=path.includes('receipt-scan')?'Odczytywanie paragonów…':path.includes('ksef')||path.includes('cleanfleet-bill')?'Wczytywanie faktur i przypisań…':/save|allocate|assign|set_|create|delete|import/.test(path)?'Zapisywanie danych…':'Wczytywanie danych Robisię…';pendingRequests.set(token,label);
 if(!requestProgressTimer&&!requestProgressDialog)requestProgressTimer=setTimeout(()=>{requestProgressTimer=null;if(!pendingRequests.size||document.querySelector('.kf-progress-dialog[open]'))return;
  requestProgressDialog=document.createElement('dialog');requestProgressDialog.className='kf-progress-dialog rs-request-progress';requestProgressDialog.setAttribute('aria-label','Przetwarzanie danych');requestProgressDialog.innerHTML='<div class="kf-progress-content"><span class="kf-progress-spinner" aria-hidden="true"></span><h2>Proszę czekać</h2><p role="status" aria-live="polite"></p></div>';requestProgressDialog.querySelector('p').textContent=[...new Set(pendingRequests.values())].join('\n');requestProgressDialog.oncancel=e=>e.preventDefault();requestOverflow=document.body.style.overflow;document.body.style.overflow='hidden';document.body.append(requestProgressDialog);requestProgressDialog.showModal();
 },700);
 return ()=>{pendingRequests.delete(token);if(pendingRequests.size){if(requestProgressDialog)requestProgressDialog.querySelector('p').textContent=[...new Set(pendingRequests.values())].join('\n');return;}clearTimeout(requestProgressTimer);requestProgressTimer=null;if(requestProgressDialog){requestProgressDialog.close();requestProgressDialog.remove();requestProgressDialog=null;document.body.style.overflow=requestOverflow;requestOverflow=null;}};
}
async function request(path,options={},auth=true){
 if(auth&&session?.expires_at&&session.expires_at*1000<Date.now()+30000){
  if(!refreshing)refreshing=request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})},false).then(setSession).finally(()=>{refreshing=null;});
  await refreshing;
 }
 const {timeoutMs=15000,signal:externalSignal,...init}=options,controller=new AbortController();let timer;const abort=()=>controller.abort();if(externalSignal?.aborted)controller.abort();externalSignal?.addEventListener('abort',abort,{once:true});
 const finishProgress=requestProgress(path);
 try{return await Promise.race([(async()=>{
  const res=await fetch(URL+path,{...init,signal:controller.signal,headers:{apikey:KEY,'Content-Type':'application/json',...(auth&&session?.access_token?{Authorization:'Bearer '+session.access_token}:{}),...init.headers}});
  const raw=await res.text();let data;try{data=raw?JSON.parse(raw):null;}catch{throw new Error('Nieprawidłowa odpowiedź serwera.');}
  if(!res.ok){const error=new Error(data?.message||data?.error_description||data?.error||'Nie udało się zapisać danych.');error.code=data?.code;error.status=res.status;error.retryable=data?.retryable===true;error.retryAfter=Number(data?.retryAfter)||0;throw error;}
  return data;
 })(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();const error=new Error('Połączenie trwa zbyt długo. Zmiany zachowano na urządzeniu.');error.code='RS_NETWORK_TIMEOUT';reject(error);},timeoutMs);})]);}finally{finishProgress();clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
}
export async function login(email,password){const s=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},false);setSession(s);return s;}
export function logout(){session=null;localStorage.removeItem(SESSION_KEY);}
export const rpc=(name,args={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(args)});
// Magazyn uses Robisię's authenticated session, including KSeF reads and quantity writes.
export const ksefCall=(body,options={})=>request('/functions/v1/cleanfleet-bill',{method:'POST',body:JSON.stringify(body),timeoutMs:90000,...options});
async function billPages(kind){
 const owner=getSession()?.user?.id,rows=[];
 for(let page=0;;page++){if(!owner||getSession()?.user?.id!==owner)throw Error('Sesja zmieniła się.');const batch=await ksefCall({action:'robisie-bill-list',kind,page});if(getSession()?.user?.id!==owner)throw Error('Sesja zmieniła się.');rows.push(...batch);if(batch.length<500)return rows;}
}
export const billParties=()=>billPages('parties');
export const saveBillParty=(payload,row)=>ksefCall({action:'save-party',payload,...(row?{id:row.id,revision:row.revision}:{})});
export const salesInvoices=()=>billPages('sales');
export const salesInvoice=id=>ksefCall({action:'document',id});
export const linkSalesInvoice=(row,projectId)=>{
 if(row.status==='issued')return ksefCall({action:'investment-link',id:row.id,revision:row.revision,link:{app:'robisie',id:projectId}});
 if(!row.xml||row.status!=='accepted'||!row.ksef_number)throw Error('Brak potwierdzonego dokumentu XML z Billa. Odśwież fakturę.');
 return rpc('rs_assign_ksef',{p_project:projectId,p_number:row.ksef_number,p_kind:'sales',p_xml:row.xml,p_bill_id:row.id});
};
export async function purchaseDocuments(){
 const [archive,documents]=await Promise.all([stockRpc('bill_ksef_archive_index'),stockRpc('rs_ksef_document_index')]);
 const rows=new Map(documents.filter(d=>d.metadata?.source!=='nip-receipt').map(d=>[d.metadata.ksefNumber,d.metadata]));
 for(const d of archive)if(d.kind==='purchases')rows.set(d.metadata.ksefNumber,d.metadata);
 return [...rows.values()].filter(r=>r.currency==='PLN'&&Number(r.grossAmount)>=0&&!/^Kor/i.test(r.invoiceType||'')).sort((a,b)=>String(b.issueDate).localeCompare(String(a.issueDate)));
}
export async function refreshPurchaseDocuments(from,to){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)throw Error('Podaj poprawny zakres dat.');
 const owner=getSession()?.user?.id;let ticket='';
 for(let page=0;page<40;page++){
  if(!owner||getSession()?.user?.id!==owner)throw Error('Sesja zmieniła się.');
  const result=await ksefCall({action:'ksef-list',kind:'purchases',from,to,dateType:'Issue',sort:'Desc',page,...(ticket?{ticket}:{})});
  if(getSession()?.user?.id!==owner)throw Error('Sesja zmieniła się.');
  await stockRpc('bill_ksef_archive_store',{p_kind:'purchases',p_rows:result.invoices.map(metadata=>({metadata}))});
  await stockRpc('rs_ksef_store_metadata',{p_rows:result.invoices});ticket=result.ticket||'';
  if(result.isTruncated)throw Error('KSeF ograniczył wyniki. Zawęź zakres dat. Pobrane faktury zostały zapisane.');
  if(!result.hasMore)return purchaseDocuments();
  if(result.partial)throw Error('Nie pobrano wszystkich faktur. Odśwież ponownie, aby uzupełnić zapisane dokumenty.');
 }
 throw Error('Zakres obejmuje zbyt wiele faktur. Zawęź daty.');
}
const stockRpc=(name,args={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(args),timeoutMs:90000});
export const stockUnitAliases=()=>request('/rest/v1/rs_stock_unit_aliases?select=source_key,canonical_unit&order=source_key.asc');
export const saveStockUnitAlias=({key,canonical})=>request('/rest/v1/rs_stock_unit_aliases?on_conflict=user_id,source_key',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({user_id:getSession().user.id,source_key:key,canonical_unit:canonical})});
export const deleteStockUnitAlias=key=>request('/rest/v1/rs_stock_unit_aliases?source_key=eq.'+encodeURIComponent(key),{method:'DELETE',headers:{Prefer:'return=representation'}});
export function stockIntegration(rows,onChange=()=>{}){return {
 userId:getSession()?.user?.id,
 projects:rows.map(r=>({id:r.id,name:r.payload.name,number:r.contract_number})),
 unitAliases:stockUnitAliases,
 unitSave:saveStockUnitAlias,
 unitDelete:deleteStockUnitAlias,
 archiveIndex:()=>stockRpc('bill_ksef_archive_index'),
 storeArchive:(kind,rows)=>stockRpc('bill_ksef_archive_store',{p_kind:kind,p_rows:rows}),
 archiveContent:(number,hash)=>request('/rest/v1/bill_ksef_archive?select=content,metadata&ksef_number=eq.'+encodeURIComponent(number)+'&content=not.is.null').then(rows=>rows.find(r=>r.metadata.invoiceHash===hash)?.content||null),
 index:()=>stockRpc('rs_ksef_document_index'),
 historyState:()=>stockRpc('rs_ksef_history_state'),
 markHistory:to=>stockRpc('rs_ksef_mark_history',{p_to:to}),
 storeMetadata:rows=>stockRpc('rs_ksef_store_metadata',{p_rows:rows}),
 storeXml:(number,xml)=>stockRpc('rs_ksef_store_xml',{p_number:number,p_xml:xml}),
 stock:async()=>{const [rows,hidden]=await Promise.all([stockRpc('rs_ksef_stock'),request('/rest/v1/rs_stock_hidden?select=ksef_number,item_index')]);const keys=new Set(hidden.map(r=>JSON.stringify([r.ksef_number,r.item_index])));return rows.map(r=>({...r,hidden:keys.has(JSON.stringify([r.metadata.ksefNumber,r.item.index]))}));},
 setHidden:({number,index,hidden})=>stockRpc('rs_ksef_set_hidden',{p_number:number,p_index:index,p_hidden:hidden}),
 receiptDocument:number=>request('/rest/v1/rs_ksef_documents?select=metadata,preview&ksef_number=eq.'+encodeURIComponent(number)+'&limit=1').then(rows=>{if(rows[0]?.metadata?.source!=='nip-receipt')throw Error('Nie znaleziono zapisanych danych paragonu.');return rows[0];}),
 scanReceipt:({file,signal})=>request('/functions/v1/robisie-receipt-scan',{method:'POST',body:JSON.stringify(file),timeoutMs:120000,signal}),
 saveReceipt:({hash,data})=>stockRpc('rs_receipt_save',{p_hash:hash,p_data:data}),
 assignReceipt:async({number,project,entries,revision})=>{const result=await stockRpc('rs_receipt_assign_project',{p_number:number,p_project:project,p_entries:entries,p_revision:revision});await onChange(result.project);return result;},
 assignReceiptRemaining:({number,category,entries})=>stockRpc('rs_receipt_assign_remaining',{p_number:number,p_category:category,p_entries:entries}),
 assignReceiptCleanfleet:({number,indices})=>stockRpc('rs_receipt_assign_cleanfleet',{p_number:number,p_indices:indices}),
 correctCostContext:number=>stockRpc('rs_ksef_cost_correction_context',{p_number:number}),
 applyCostCorrection:async({project,number,amount,revision})=>{const result=await stockRpc('rs_apply_ksef_cost_correction',{p_project:project,p_number:number,p_amount:amount,p_revision:revision});await onChange(result.project);return result;},
 setReturn:({number,index,quantity,revision})=>stockRpc('rs_ksef_set_return',{p_number:number,p_index:index,p_quantity:quantity,p_revision:revision}),
 setUse:({number,index,category,quantity,revision})=>stockRpc('rs_ksef_set_use',{p_number:number,p_index:index,p_category:category,p_quantity:quantity,p_revision:revision}),
 setInvoiceUse:({number,category,indices})=>stockRpc('rs_ksef_set_invoice_use',{p_number:number,p_category:category,p_expected_indices:indices}),
 loadLinks:()=>request('/rest/v1/rs_ksef_links?select=*'),
 cfLinks:()=>request('/rest/v1/cf_purchases?source_ksef_number=not.is.null&select=source_ksef_number,source_ksef_index'),
 cfContext:number=>stockRpc('cf_ksef_cost_context',{p_number:number}),
 cfCompanies:()=>stockRpc('cf_admin_companies_list'),
 cfSave:({number,xml,entries,revision})=>stockRpc('cf_save_ksef_costs',{p_number:number,p_xml:xml,p_entries:entries,p_revision:revision}),
 preview:({xml})=>stockRpc('rs_ksef_purchase_preview',{p_xml:xml}),
 allocationContext:number=>stockRpc('rs_ksef_allocation_context',{p_number:number}),
 findPurchases:project,
 assign:async({project:projectId,number,xml,entries,previous,replacement,projectRevision})=>{const result=await stockRpc('rs_allocate_ksef_purchase',{p_project:projectId,p_number:number,p_xml:xml,p_entries:entries,p_revision:projectRevision,p_expected_document:previous?.document??null,p_replace_purchase:replacement||null});await onChange(result.project);return result.link;},
 unassign:async({project:projectId,number,revision})=>{const result=await stockRpc('rs_unassign_ksef_purchase',{p_project:projectId,p_number:number,p_revision:revision});await onChange(result);return result;}
};}
export async function projects(){
 const owner=session?.user?.id;if(!owner)throw Error('Zaloguj się ponownie.');
 const rows=[];let cursor='';
 for(;;){
  if(session?.user?.id!==owner)throw Error('Sesja zmieniła się.');
  const page=await request('/rest/v1/rs_projects?select=*&owner_id=eq.'+encodeURIComponent(owner)+'&order=created_at.desc,id.desc&limit=500'+(cursor?'&or='+encodeURIComponent(cursor):''));
  if(session?.user?.id!==owner)throw Error('Sesja zmieniła się.');
  if(!Array.isArray(page))throw Error('Nieprawidłowa lista inwestycji.');
  rows.push(...page);if(page.length<500)return rows;
  const last=page.at(-1);
  if(!/^[0-9a-f-]{36}$/i.test(last.id||'')||!Number.isFinite(Date.parse(last.created_at)))throw Error('Nie można pobrać dalszej części listy inwestycji.');
  const next=`(created_at.lt.${last.created_at},and(created_at.eq.${last.created_at},id.lt.${last.id}))`;
  if(next===cursor)throw Error('Serwer nie zwrócił dalszej części listy inwestycji.');
  cursor=next;
 }
}
export const settings=()=>request('/rest/v1/rs_settings?select=*');
export const createProject=(payload,date)=>rpc('rs_create_project',{p_payload:payload,p_date:date});
function clean(value){const {_undo,...data}=value||{};return data;}
function sameData(a,b){if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameData(a[key],b[key]));}
export function changedFields(before,after){const a=clean(before),b=clean(after);return {p_fields:Object.fromEntries(Object.keys(b).filter(key=>!sameData(a[key],b[key])).map(key=>[key,b[key]])),p_remove_keys:Object.keys(a).filter(key=>!Object.hasOwn(b,key))};}
async function fastSave(name,args,payload,baseline,path){
 const submitted=structuredClone(payload);
 try{const metadata=await rpc(name,args),row=Array.isArray(metadata)?metadata[0]:metadata;if(!row||!Number.isFinite(row.revision))throw new Error('Serwer nie potwierdził zapisu.');return {...baseline,...row,payload:submitted};}
 catch(error){
  // A dropped response does not mean the write failed. Confirm once; never repeat a write blindly.
  if(error.code==='RS_NETWORK_TIMEOUT'||error.name==='AbortError'||error.name==='TypeError'||error.code==='RS_CONFLICT'||/RS_CONFLICT/.test(error.message)){
   try{const rows=await request(path,{timeoutMs:5000});const row=Array.isArray(rows)?rows[0]:rows;if(row&&row.revision===args.p_revision+1&&sameData(clean(row.payload),clean(submitted)))return row;}catch{}
  }
  throw error;
 }
}
export const saveProject=(project,payload)=>fastSave('rs_save_project_fast',{p_id:project.id,...changedFields(project.payload,payload),p_revision:project.revision,p_undo_saved_at:payload._undo?.savedAt||null},payload,project,'/rest/v1/rs_projects?select=*&id=eq.'+encodeURIComponent(project.id));
export const saveSettings=(payload,revision,previous)=>fastSave('rs_save_settings_fast',{...changedFields(previous,payload),p_revision:revision,p_undo_saved_at:payload._undo?.savedAt||null},payload,{revision},'/rest/v1/rs_settings?select=*');

export const deleteProject=project=>rpc('rs_delete_project',{p_id:project.id,p_revision:project.revision});

// Completion never writes earnings. Adding earnings is a separate, idempotent RPC.
export const finishProject=project=>rpc('rs_finish_project',{p_id:project.id,p_revision:project.revision});
export const addProjectEarnings=(project,amount,month)=>rpc('rs_add_project_earnings_for_month',{p_id:project.id,p_revision:project.revision,p_amount:amount,p_month:month+'-01'});
export async function moveProjectEarnings(project,entry,month){
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)||!entry?.id||!entry.work_date||!getSession()?.user?.id)throw Error('Nieprawidłowy miesiąc lub zapis zarobku.');
 const filters=new URLSearchParams({id:'eq.'+entry.id,source_robisie_project_id:'eq.'+project.id,created_by:'eq.'+getSession().user.id,work_date:'eq.'+entry.work_date,select:'id,my_amount,work_date,source_robisie_project_id'});
 const rows=await request('/rest/v1/cf_earnings?'+filters,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({work_date:month+'-01'})});
 if(!Array.isArray(rows)||rows.length!==1)throw Error('Zarobek zmienił się lub został usunięty. Odśwież inwestycję.');
 return rows[0];
}
export const projectEarnings=id=>request('/rest/v1/cf_earnings?select=id,my_amount,work_date,source_robisie_project_id&source_robisie_project_id=eq.'+encodeURIComponent(id)).then(rows=>rows[0]||null);
export const projectEarningsHistory=id=>request('/rest/v1/rs_reopened_earnings_history?select=work_date,my_amount,reopened_at&project_id=eq.'+encodeURIComponent(id)+'&order=reopened_at.desc,earning_id.asc');

export async function stageInvoices(id){
 const owner=getSession()?.user?.id;
 const [bill,linked]=await Promise.all([request('/functions/v1/cleanfleet-bill',{method:'POST',body:JSON.stringify({action:'search',sourceApp:'robisie',sourceId:id})}),request('/rest/v1/rs_ksef_links?select=document&project_id=eq.'+encodeURIComponent(id))]);
 const current=()=>{if(getSession()?.user?.id!==owner)throw Error('Sesja zmieniła się.');};current();
 const rows=[...bill],verified=new Map(),contains=row=>rows.some(x=>x.id===row.id||(x.ksef_number&&x.ksef_number===row.ksef_number));
 for(const entry of linked){
  const row=entry.document;if(row.sourceReceipt||contains(row))continue;
  if(row.originKind==='sales'&&row.sourceBillId){
   if(!verified.has(row.sourceBillId))verified.set(row.sourceBillId,await salesInvoice(row.sourceBillId));current();
   const original=verified.get(row.sourceBillId),source=original.investment_link??original.payload?.source;
   if(original.id!==row.sourceBillId||original.status!=='accepted'||original.ksef_number!==row.ksef_number)throw Error('Powiązanie faktury KSeF nie zgadza się z dokumentem w Billu. Odśwież przypisanie.');
   // A historical KSeF link cannot override the current investment selected in Bill.
   if(source?.app&&(source.app!=='robisie'||source.id!==id))continue;
   const canonical={...original,originKind:'sales',externalKsef:true,sourceBillId:original.id,referenceOnly:row.referenceOnly===true};
   if(!contains(canonical))rows.push(canonical);
  }else rows.push(row);
 }
 return rows;
}

export const project=id=>request('/rest/v1/rs_projects?select=*&id=eq.'+encodeURIComponent(id)).then(rows=>rows[0]);

export const purchaseKsefLink=(number,id)=>request('/rest/v1/rs_ksef_links?select=*&ksef_number=eq.'+encodeURIComponent(number)+'&project_id=eq.'+encodeURIComponent(id)).then(rows=>{if(!rows[0])throw Error('Nie znaleziono przypisanej faktury. Odśwież inwestycję.');return rows[0];});
export const purchaseKsefAllocationContext=number=>rpc('rs_ksef_allocation_context',{p_number:number});
export const purchaseKsefLinks=id=>request('/rest/v1/rs_ksef_links?select=*&kind=eq.purchases&project_id=eq.'+encodeURIComponent(id));
export async function purchaseKsefXml(number){
 const result=await request('/functions/v1/cleanfleet-bill',{method:'POST',body:JSON.stringify({action:'ksef-document',number}),timeoutMs:90000});
 const bytes=Uint8Array.from(atob(result.content),c=>c.charCodeAt(0));
 return new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8',{fatal:true}).decode(bytes);
}
export const purchaseKsefPreview=xml=>rpc('rs_ksef_purchase_preview',{p_xml:xml});
export async function savePurchaseSettlement(project,payload,link,indices,xml){return savePurchaseKsef(project,payload,link,indices,xml,'rs_save_purchase_ksef_settlement');}
export async function savePurchaseKsef(project,payload,link,indices,xml,endpoint='rs_save_purchase_ksef_form'){
 const args={p_project:project.id,p_revision:project.revision,p_number:link.ksef_number,p_xml:xml,p_indices:indices,p_expected_indices:link.document.selectedIndices??null,p_payload:payload};
 try{return await request('/rest/v1/rpc/'+endpoint,{method:'POST',body:JSON.stringify(args),timeoutMs:30000});}
 catch(error){
  if(error.code==='RS_NETWORK_TIMEOUT'||error.name==='AbortError'||error.name==='TypeError'||/RS_CONFLICT/.test(error.message)){
   try{const rows=await request('/rest/v1/rs_projects?select=*&id=eq.'+encodeURIComponent(project.id));const row=rows[0],expected=structuredClone(payload);if(row){const actual=row.payload.purchases?.find(x=>x.sourceKsefNumber===link.ksef_number),submitted=expected.purchases?.find(x=>x.sourceKsefNumber===link.ksef_number);if(actual&&submitted&&sameData(actual.selectedKsefRows,indices))submitted.description=actual.description;}if(row&&row.revision>project.revision&&sameData(clean(row.payload),clean(expected)))return row;}catch{}
  }
  throw error;
 }
}

export async function savePurchaseAllocation(project,payload,link,entries,xml){
 if(link.document.sourceReceipt)return stockRpc('rs_receipt_update_allocation',{p_project:project.id,p_number:link.ksef_number,p_entries:entries,p_revision:project.revision,p_expected_document:link.document,p_payload:payload});
 const args={p_project:project.id,p_number:link.ksef_number,p_xml:xml,p_entries:entries,p_revision:project.revision,p_expected_document:link.document,p_payload:payload};
 try{const result=await request('/rest/v1/rpc/rs_allocate_ksef_purchase',{method:'POST',body:JSON.stringify(args),timeoutMs:30000});return result.project;}
 catch(error){
  if(error.code==='RS_NETWORK_TIMEOUT'||error.name==='AbortError'||error.name==='TypeError'||/RS_CONFLICT/.test(error.message)){
   try{const rows=await request('/rest/v1/rs_projects?select=*&id=eq.'+encodeURIComponent(project.id));const row=rows[0],expected=structuredClone(payload);const actual=row?.payload.purchases?.find(x=>x.sourceKsefNumber===link.ksef_number),submitted=expected.purchases?.find(x=>x.sourceKsefNumber===link.ksef_number);if(actual&&submitted&&sameData(actual.selectedKsefQuantities,entries))submitted.description=actual.description;if(row&&row.revision>project.revision&&sameData(clean(row.payload),clean(expected)))return row;}catch{}
  }
  throw error;
 }
}

// Read-only owner-scoped summary; paginate both sources instead of truncating a year.
export async function earningsSummaryData(){
 const owner=session?.user?.id;if(!owner)throw Error('Zaloguj się ponownie.');
 async function pages(path){const rows=[];for(let offset=0;;offset+=500){if(session?.user?.id!==owner)throw Error('Sesja zmieniła się.');const page=await request(path+'&limit=500&offset='+offset);if(session?.user?.id!==owner)throw Error('Sesja zmieniła się.');rows.push(...page);if(page.length<500)return rows;}}
 const own=encodeURIComponent(owner),[projects,earnings]=await Promise.all([
  pages('/rest/v1/rs_projects?select=id,contract_number,payload&owner_id=eq.'+own+'&order=id.asc'),
  pages('/rest/v1/cf_earnings?select=id,source_robisie_project_id,work_date,total_amount,my_amount,employee_amount,employee_paid&created_by=eq.'+own+'&source_robisie_project_id=not.is.null&order=id.asc')
 ]);return {projects,earnings};
}

export const importProjectReceipt=({hash,data,entries,project,revision})=>stockRpc('rs_receipt_import_selected',{p_hash:hash,p_data:data,p_project:project,p_entries:entries,p_revision:revision});

