// Administrator-only service, called after the parent function verifies the user.
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const checked = result => { if (result.error) throw Error(result.error.message); return result.data; };
export function validIds(ids, limit = 5000) {
 if (!Array.isArray(ids) || !ids.length || ids.length > limit || ids.some(id => !uuid(id)) || new Set(ids).size !== ids.length) throw Error('Nieprawidłowy wybór wpisów.');
 return ids;
}
export function classifyWashes(washes, vehicles, billing, links) {
 const byPlate = new Map(vehicles.map(v => [v.plate, v])), payers = new Map(billing.map(b => [b.id, b]));
 return washes.map(w => {
  const payer = payers.get(byPlate.get(w.plate)?.billing_company_id), link = links.get(w.id);
  let reason = link ? (link.number ? 'invoiced' : 'draft') : null;
  if (!reason && (!w.approved || !w.wash_date || w.paid)) reason = 'ineligible';
  if (!reason && (!payer || !payer.active)) reason = 'missing-company';
  if (!reason && (w.billing_company_id !== payer.id || w.currency !== payer.currency || !['PLN','EUR'].includes(w.currency) || !Number.isFinite(Number(w.cost)) || Number(w.cost) < 0)) reason = 'changed';
  return {...w, billing_company_id:payer?.id || null, payerName:payer?.name || '', payerTaxId:payer?.tax_id||'', payerAddress:payer?.address||'', reason, invoice:link || null};
 });
}
export function batchPayload(rows, makeId = () => crypto.randomUUID()) {
 const groups = [];
 for (const row of rows.filter(r => !r.reason)) {
  let group = groups.find(g => g.billingCompanyId === row.billing_company_id && g.currency === row.currency);
  if (!group) { group = {id:makeId(), invoiceId:makeId(), billingCompanyId:row.billing_company_id, name:row.payerName, taxId:row.payerTaxId, address:row.payerAddress, currency:row.currency, rows:[], selected:[], decision:'pending', billSkipped:false}; groups.push(group); }
  group.rows.push(row); group.selected.push(row.id);
 }
 for (const group of groups) group.rows.sort((a,b) => a.wash_date.localeCompare(b.wash_date) || a.id.localeCompare(b.id));
 return {phase:'review', cursor:0, summary:{companies:groups.length,entries:rows.length}, groups, excluded:rows.filter(r => r.reason)};
}
export function reviewUpdate(payload, input) {
 if (payload.phase !== 'review') throw Error('Paczka została już przekazana do BILL.');
 if (!Array.isArray(input.groups) || input.groups.length !== payload.groups.length) throw Error('Nieprawidłowa paczka.');
 const groups = payload.groups.map((group,index) => {
  const edit = input.groups[index], ids = new Set(group.rows.map(r => r.id));
  if (edit?.id !== group.id || !Array.isArray(edit.selected) || new Set(edit.selected).size !== edit.selected.length || edit.selected.some(id => !ids.has(id)) || !['pending','included','skipped'].includes(edit.decision)) throw Error('Nieprawidłowy wybór prań.');
  const selected = group.rows.filter(r => edit.selected.includes(r.id));
  if (edit.decision === 'included' && (!selected.length || selected.reduce((sum,r) => sum + Math.round(Number(r.cost)*100),0) <= 0 || selected.reduce((sum,r) => sum+1+(r.additional_services||[]).length,0)>200)) throw Error('Wybierz prania o dodatniej sumie, maksymalnie 200 pozycji wraz z usługami dodatkowymi.');
  return {...group, selected:edit.selected, decision:edit.decision};
 });
 const ready = input.phase === 'ready';
 if (ready && groups.some(g => g.decision === 'pending')) throw Error('Najpierw sprawdź lub pomiń każdą spółkę.');
 return {...payload, groups, cursor:Math.max(0,Math.min(groups.length,Number.isInteger(input.cursor)?input.cursor:0)), phase:ready?'ready':'review'};
}
export function createFleetBatchService({db,newInvoice,fleetParty}) {
 async function load(id,userId) {
  if (!uuid(id)) throw Error('Nieprawidłowa paczka.');
  const row=checked(await db.from('bill_fleet_batches').select('*').eq('id',id).eq('creator_id',userId).single());
  if (!row) throw Error('Nie znaleziono paczki.'); return row;
 }
 async function withInvoices(row) {
  const ids=row.payload.groups.map(g=>g.invoiceId), invoices=[];
  for(let offset=0;offset<ids.length;offset+=100) invoices.push(...checked(await db.from('bill_invoices').select('id,number,status,payload').in('id',ids.slice(offset,offset+100))));
  return {...row,invoices};
 }
 async function update(row,payload,revision) {
  if (row.revision !== revision) throw Error('Paczka zmieniła się na innym urządzeniu. Otwórz ją ponownie.');
  const next=checked(await db.from('bill_fleet_batches').update({payload,revision:row.revision+1,updated_at:new Date().toISOString()}).eq('id',row.id).eq('revision',revision).select().maybeSingle());
  if(!next) throw Error('Paczka zmieniła się na innym urządzeniu. Otwórz ją ponownie.');
  return withInvoices(next);
 }
 return async function fleetBatch(body,userId) {
  if(body.action==='fleet-batch-list') return checked(await db.from('bill_fleet_batches').select('id,company_id,updated_at,phase:payload->>phase,summary:payload->summary').eq('creator_id',userId).eq('company_id',body.companyId).in('payload->>phase',['review','ready']).order('updated_at',{ascending:false}).limit(20));
  if(body.action==='fleet-batch-create') {
   validIds(body.recordIds); if(!uuid(body.id)) throw Error('Nieprawidłowa paczka.');
   const existing=checked(await db.from('bill_fleet_batches').select('*').eq('id',body.id).eq('creator_id',userId).maybeSingle());
   if(existing)return withInvoices(existing);
   checked(await db.from('companies').select('id').eq('id',body.companyId).eq('active',true).single());
   const washes=[],vehicles=[],links=new Map(),billing=checked(await db.from('billing_companies').select('*').eq('company_id',body.companyId));
   for(let offset=0;offset<body.recordIds.length;offset+=100) {
    const ids=body.recordIds.slice(offset,offset+100), part=checked(await db.from('wash_records').select('id,plate,company_id,billing_company_id,approved,paid,wash_date,cost,currency,performed_by,wash_base_cost,additional_services').eq('company_id',body.companyId).in('id',ids));
    washes.push(...part);
    const plates=[...new Set(part.map(w=>w.plate))];
    if(plates.length)vehicles.push(...checked(await db.from('vehicles').select('plate,billing_company_id').eq('company_id',body.companyId).in('plate',plates)));
    const old=checked(await db.from('invoice_items').select('wash_record_id,invoices!inner(id,invoice_number)').in('wash_record_id',ids));
    for(const item of old)links.set(item.wash_record_id,{id:item.invoices.id,number:item.invoices.invoice_number});
    const reserved=checked(await db.from('bill_fleet_items').select('wash_record_id,invoice_id').in('wash_record_id',ids));
    if(reserved.length) {
     const invoices=checked(await db.from('bill_invoices').select('id,number,status').in('id',[...new Set(reserved.map(r=>r.invoice_id))]));
     const byId=new Map(invoices.map(r=>[r.id,r]));
     for(const item of reserved)if(!links.has(item.wash_record_id))links.set(item.wash_record_id,byId.get(item.invoice_id)||{id:item.invoice_id,number:null});
    }
   }
   if(washes.length!==body.recordIds.length)throw Error('Lista wpisów zmieniła się. Odśwież CleanFleet.');
   const payload=batchPayload(classifyWashes(washes,vehicles,billing,links));
   const result=await db.from('bill_fleet_batches').insert({id:body.id,creator_id:userId,company_id:body.companyId,payload}).select().single();
   if(result.error?.code==='23505')return withInvoices(await load(body.id,userId));
   return withInvoices(checked(result));
  }
  const row=await load(body.id,userId);
  if(body.action==='fleet-batch-get')return withInvoices(row);
  if(body.action==='fleet-batch-save')return update(row,reviewUpdate(row.payload,body.payload),body.revision);
  if(body.action==='fleet-batch-skip') {
   if(row.payload.phase!=='ready'||!row.payload.groups.some(g=>g.id===body.groupId))throw Error('Nieprawidłowy etap paczki.');
   return update(row,{...row.payload,groups:row.payload.groups.map(g=>g.id===body.groupId?{...g,billSkipped:body.skip!==false}:g)},body.revision);
  }
  if(body.action==='fleet-batch-close')return update(row,{...row.payload,phase:'completed'},body.revision);
  if(body.action==='fleet-batch-draft') {
   const group=row.payload.groups.find(g=>g.id===body.groupId);
   if(row.payload.phase!=='ready'||!group||group.decision!=='included'||group.billSkipped)throw Error('Nieprawidłowy etap paczki.');
   const company=checked(await db.from('companies').select('*').eq('id',row.company_id).eq('active',true).single());
   const billing=checked(await db.from('billing_companies').select('*').eq('id',group.billingCompanyId).eq('company_id',row.company_id).eq('active',true).single());
   const settings=checked(await db.from('bill_settings').select('payload').single());
   const payload={...newInvoice('cleanfleet'),buyer:fleetParty(company,billing),bank:settings?.payload?.bank||'',lines:[{name:'Pranie pojazdu',unit:'szt.',qty:'1',price:'0.00'}]};
   return checked(await db.rpc('bill_batch_draft',{p_batch:row.id,p_user:userId,p_group:group.id,p_payload:payload}));
  }
  throw Error('Nieznana operacja paczki.');
 };
}
