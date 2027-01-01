import {fleetParty,fleetOptions,guardFleetPayload,fleetView,fleetPaymentEvidence,fleetWashGroups,fleetWithoutWashes} from './fleet.js';
import {createArchiveService,acceptedBillMetadata} from './archive.js';
import {gus,lookupWithFallback} from './gus.js';
import {lookupCompany} from './registry.js';
import {stageInvoiceSeed,investmentInvoiceSeed} from '../../../app/robisie/billing.js';
import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {openAccount} from '../pack-bank-mail/vault.js';
import '../pack-bank-mail/engine.js';
import {reconcileBillPayments} from '../_shared/bill-bank-match.js';
import {invoiceSettlement} from '../../../bill/invoice-settlement.js';
import {createStateCodec,hash} from '../cleanfleet-ksef/core.js';
import {normalize,newInvoice,party,partyCountry,invoiceXml,invoiceAmount,advanceAllocation,SELLER,today,validBank,correctionSeed,storedPayload,externalReference} from './invoice.js';
import {ksefApi,authenticate,openSession,invoiceStatus,KsefError} from './ksef.js';
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const db=createClient(Deno.env.get('SUPABASE_URL')!,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const credentials=createStateCodec(secret,'saved-credentials-v1'),codec=createStateCodec(secret,'bill-ksef-v1'),api=ksefApi();
const gusCodec=createStateCodec(secret,'bill-gus-config-v1');
const smtpCodec=createStateCodec(secret,'bill-smtp-config-v1');
const validRecipientEmail=/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
async function savedGusKey(){const row=checked(await db.from('bill_settings').select('payload').single());return row?.payload?.gusKeyCiphertext?(await gusCodec.open(row.payload.gusKeyCiphertext,SELLER.nip,'gus-config')).key:'';}
async function acceptedSales(range:any){const rows=checked(await db.from('bill_invoices').select('id,number,status,ksef_number,payload,xml').eq('status','accepted').gte('payload->>issueDate',range.from).lte('payload->>issueDate',range.to).order('created_at',{ascending:false}).limit(1000));return (await Promise.all(rows.map(acceptedBillMetadata))).filter(Boolean);}
const archive=createArchiveService({authorizeKsef:authKsef,secret,api,localSales:acceptedSales});
const origins=['https://cleanfleet.pl','https://www.cleanfleet.pl'];
function checked(r:any){if(r.error)throw Error(r.error.code==='23505'?'Ten NIP lub numer już istnieje.':r.error.message);return r.data;}
async function invoice(id:string){if(!/^[0-9a-f-]{36}$/i.test(id||''))throw Error('Nieprawidłowy identyfikator.');const row=checked(await db.from('bill_invoices').select('*').eq('id',id).single());if(!row)throw Error('Nie znaleziono faktury.');return row;}
async function reconcileVault(userId:string){
 const vault=checked(await db.from('cf_payment_vaults').select('envelope').eq('user_id',userId).maybeSingle());
 if(!vault?.envelope?.accountKey)return false;
 const {state}=await openAccount(vault.envelope);
 await reconcileBillPayments(db,userId,state,(globalThis as any).Payments,invoiceAmount);
 return true;
}
async function fleetAttachment(id:string){return checked(await db.from('bill_fleet_attachments').select('*').eq('invoice_id',id).maybeSingle());}
async function savedSmtp(userId:string){
 const row=checked(await db.from('bill_smtp_credentials').select('ciphertext').eq('user_id',userId).maybeSingle());
 return row?await smtpCodec.open(row.ciphertext,userId,'smtp-config'):null;
}
async function savedReminderTemplate(userId:string){
 const {upgradeReminderTemplate}=await import('./reminder.js');
 const template=checked(await db.from('bill_reminder_templates').select('subject,body').eq('user_id',userId).maybeSingle());
 return upgradeReminderTemplate(template);
}
async function savedReceiptTemplate(userId:string){
 const {DEFAULT_RECEIPT_TEMPLATE}=await import('./receipt.js');
 return checked(await db.from('bill_payment_receipt_templates').select('subject,body').eq('user_id',userId).maybeSingle())||DEFAULT_RECEIPT_TEMPLATE;
}
async function reminderRecipient(buyer:any){
 const country=partyCountry(buyer);
 const nip=String(buyer.nip||'').replace(/[\s-]/g,'').toUpperCase();
 const parties=db.from('bill_parties').select('payload');
 let matches=[];
 if(nip){
  const identifiers=country==='PL'?[nip.replace(/^PL/,''),'PL'+nip.replace(/^PL/,'')]:[nip];
  matches=checked(await parties.in('payload->>nip',identifiers));
 }else if(buyer.name&&buyer.address&&buyer.city){
  const rows=checked(await parties.eq('payload->>name',buyer.name).eq('payload->>address',buyer.address).eq('payload->>city',buyer.city));
  matches=rows.filter((row:any)=>!row.payload.nip&&partyCountry(row.payload)===country);
 }
 if(matches.length>1)return {recipient:'',recipientSource:null,recipientIssue:'W kartotece jest kilka pasujących wpisów. Uporządkuj je w zakładce Kontrahenci.'};
 const contact=matches[0]?.payload;
 const recipient=String((contact||buyer).email||'').trim();
 if(recipient.length>254||!validRecipientEmail.test(recipient)){
  return {recipient:'',recipientSource:null,recipientIssue:'Uzupełnij adres e-mail nabywcy w zakładce Kontrahenci i otwórz podgląd ponownie.'};
 }
 return {recipient,recipientSource:contact?'party':'invoice',recipientIssue:''};
}
async function reminderContext(id:string,userId:string){
 const {reminderAmount,reminderText}=await import('./reminder.js');
 const row=await invoice(id);if(row.creator_id!==userId)throw Error('Nie znaleziono faktury.');
 await reconcileVault(userId);
 const p=row.payload,source=row.investment_link??p.source??{};
 const [evidence,project,fleet,legacy]=await Promise.all([
  db.from('bill_payment_evidence').select('manual_paid,bank_cents').eq('invoice_id',row.id).maybeSingle(),
  source.app==='robisie'?db.from('rs_projects').select('payload').eq('id',source.id).eq('owner_id',userId).maybeSingle():Promise.resolve({data:null,error:null}),
  source.fleetId?fleetPaymentEvidence(db,[row.id]):Promise.resolve([]),
  fleetPaymentEvidence(db,[row.id],{legacy:true,userId})
 ]);
 let linkedProject=checked(project)?.payload,settlementId=row.id;
 if(!linkedProject&&row.status==='accepted'&&row.ksef_number&&p.currency==='PLN'){
  const link=checked(await db.from('rs_ksef_links').select('project_id,document').eq('kind','sales').eq('owner_id',userId).eq('ksef_number',row.ksef_number).maybeSingle());
  const doc=link?.document,total=invoiceAmount(p)/100;
  if(link&&(source.app!=='robisie'||source.id===link.project_id)&&!doc?.referenceOnly&&doc?.id&&doc.number===row.number&&doc.payload?.currency==='PLN'&&Number(doc.grossAmount)===total){
   const linked=checked(await db.from('rs_projects').select('payload').eq('id',link.project_id).eq('owner_id',userId).maybeSingle());
   if(linked?.payload?.invoiceSettlements?.some((x:any)=>x.id===doc.id&&x.number===row.number&&Number(x.total)===total)){linkedProject=linked.payload;settlementId=doc.id;}
  }
 }
 const amount=reminderAmount(row,{evidence:checked(evidence),project:linkedProject,settlementId,fleetPaid:fleet.some((x:any)=>x.paid)||legacy.some((x:any)=>x.paid)});
 const [template,smtp,recipient]=await Promise.all([savedReminderTemplate(userId),savedSmtp(userId),reminderRecipient(p.buyer||{})]);
 return {row,amount,...recipient,...reminderText(row,amount,template),configured:Boolean(smtp)};
}
async function canonicalFleet(id:string,payload:any,issued=false){
 const a=await fleetAttachment(id);
 return payload.correction&&a?.options?.correctionAdditions?payload:guardFleetPayload(payload,a,{issued});
}
function matchesFleetGroups(lines:any[],groups:any[]){
 return Array.isArray(lines)&&lines.length===groups.reduce((sum,g)=>sum+g.count,0)&&groups.every(g=>
  String(lines[g.start]?.name||'').trim().endsWith(' — '+g.plate)&&
  lines.slice(g.start+1,g.start+g.count).every(l=>String(l.name||'').trim().startsWith('Usługa dodatkowa — ')));
}
async function correctionFleet(parent:any){
 const source=parent.payload.source;
 if(source?.app!=='cleanfleet'||source.fleetLayout!=='vehicle-lines'||!source.fleetId)return null;
 const a=await fleetAttachment(source.fleetId);
 if(!a?.cf_invoice_id||a.options?.layout!=='vehicle-lines')return null;
 const chain=[],seen=new Set();
 let current=parent;
 while(current.id!==a.invoice_id){
  const correction=current.payload.correction;
  if(seen.has(current.id)||!correction||current.payload.source?.fleetId!==a.invoice_id)return null;
  seen.add(current.id);
  chain.push(current);
  current=await invoice(correction.originalId);
 }
 let snapshot=a.snapshot;
 for(const row of chain.reverse()){
  const c=row.payload.correction,removed=new Set(c.fleetRemovedWashIds||[]);
  snapshot=snapshot.filter((wash:any)=>!removed.has(wash.id));
  if(c.fleetAddedWashIds?.length){
   const additions=await fleetAttachment(row.id);
   if(!additions?.options?.correctionAdditions)return null;
   snapshot=[...snapshot,...additions.snapshot];
  }
 }
 return matchesFleetGroups(parent.payload.lines,fleetWashGroups(snapshot))?{root:a,snapshot}:null;
}
const washId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function correctionWashIds(c:any){
 const removed=c.fleetRemovedWashIds??[],added=c.fleetAddedWashIds??[];
 const valid=(ids:any)=>Array.isArray(ids)&&ids.length<=200&&new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&washId.test(id));
 if(!valid(removed)||!valid(added)||added.some((id:string)=>removed.includes(id)))throw Error('Nieprawidłowy wybór prań.');
 return {removed,added};
}
async function correctionGroups(fleet:any,c:any,issuedId?:string){
 const {removed,added}=correctionWashIds(c);
 if(removed.some((id:string)=>!fleet.snapshot.some((w:any)=>w.id===id))||
   added.some((id:string)=>fleet.snapshot.some((w:any)=>w.id===id)))throw Error('Wybór prań zmienił się. Otwórz ponownie korektę.');
 const kept=fleet.snapshot.filter((w:any)=>!removed.includes(w.id));
 if(!added.length)return fleetWashGroups(kept);
 const details=issuedId?
  (await fleetAttachment(issuedId))?.snapshot||[]:
  checked(await db.from('wash_records').select('id,plate,additional_services').eq('company_id',fleet.root.company_id).in('id',added));
 const byId=new Map(details.map((w:any)=>[w.id,w]));
 if(added.some((id:string)=>!byId.has(id)))throw Error('Nie znaleziono jednego z dopisanych prań.');
 return fleetWashGroups([...kept,...added.map((id:string)=>byId.get(id))]);
}
async function canonicalCorrection(payload:any,issuedId?:string){
 if(!payload?.correction)return payload;
 const c=payload.correction,parent=await invoice(c.originalId),seed=correctionSeed(parent);
 const {removed,added}=correctionWashIds(c);
 if(removed.length||added.length){
  const fleet=await correctionFleet(parent);
  if(!fleet||c.mode!=='amount'||!matchesFleetGroups(payload.lines,await correctionGroups(fleet,c,issuedId))){
   throw Error('Pozycje korekty nie odpowiadają praniom. Użyj wyboru prań z CleanFleet.');
  }
 }
 return {...payload,source:seed.source,correction:{...seed.correction,mode:c.mode,reason:c.reason,
  ...(removed.length?{fleetRemovedWashIds:removed}:{}),...(added.length?{fleetAddedWashIds:added}:{})}};
}

async function canonicalFinal(payload:any,userId:string,currentId?:string){
 if(payload?.documentType!=='final')return payload;
 if(!Array.isArray(payload.advances)||!payload.advances.length||payload.advances.length>30)throw Error('Wybierz wcześniejsze faktury zaliczkowe.');
 const ids=payload.advances.map((a:any)=>a.id);
 if(new Set(ids).size!==ids.length)throw Error('Zaliczka została wybrana więcej niż raz.');
 const advances=[];
 for(const id of ids){const row=await invoice(id);if(row.creator_id!==userId||row.status!=='accepted'||!row.ksef_number||row.payload.documentType!=='advance')throw Error('Faktura zaliczkowa musi być wcześniej przyjęta w KSeF.');advances.push({id:row.id,number:row.number,ksefNumber:row.ksef_number,amount:row.payload.advanceAmount,lines:advanceAllocation(row.payload)});}
 const first=(await invoice(ids[0])).payload;
 if(payload.currency!==first.currency||JSON.stringify(payload.buyer)!==JSON.stringify(first.buyer)||JSON.stringify(payload.lines)!==JSON.stringify(first.lines)||String(payload.globalDiscount||'0')!==String(first.globalDiscount||'0')||payload.orderNumber!==first.orderNumber||payload.contractNumber!==first.contractNumber)throw Error('Faktura końcowa musi zachować nabywcę, pozycje, rabat i zamówienie z zaliczki.');
 for(const id of ids.slice(1)){const other=(await invoice(id)).payload;if(other.currency!==first.currency||JSON.stringify(other.buyer)!==JSON.stringify(first.buyer)||JSON.stringify(other.lines)!==JSON.stringify(first.lines)||String(other.globalDiscount||'0')!==String(first.globalDiscount||'0')||other.orderNumber!==first.orderNumber||other.contractNumber!==first.contractNumber)throw Error('Wybrane zaliczki dotyczą różnych zamówień.');}
 const existing=checked(await db.from('bill_invoices').select('id,payload').eq('creator_id',userId).eq('payload->>documentType','final').in('status',['issued','pending','sending','uncertain','accepted']).limit(1000));
 if(existing.some((r:any)=>r.id!==currentId&&r.payload.advances?.some((a:any)=>ids.includes(a.id))))throw Error('Ta zaliczka jest już rozliczona na innej fakturze końcowej.');
 return {...payload,advances};
}
async function authKsef(userId:string){
 const saved=checked(await db.from('cf_ksef_credentials').select('nip,ciphertext').eq('user_id',userId).eq('environment','production').maybeSingle());
 if(!saved||saved.nip!==SELLER.nip)throw Error('Brak zapisanej konfiguracji KSeF dla Twojego konta. Zapisz token w CleanFleet → Dokumenty księgowe → KSeF.');
 const state=await credentials.open(saved.ciphertext,userId,'credential');
 if(state.environment!=='production'||state.nip!==SELLER.nip)throw Error('Konfiguracja KSeF nie pasuje do wystawcy.');
 return authenticate(state.token,SELLER.nip,api);
}
async function patch(id:string,values:any,attempt?:string){let query=db.from('bill_invoices').update({...values,updated_at:new Date().toISOString()}).eq('id',id);if(attempt)query=query.eq('send_attempt',attempt);const row=checked(await query.select().maybeSingle());if(!row)throw Error('Operację przejęło inne urządzenie. Odśwież fakturę.');return row;}
Deno.serve(async req=>{
 const origin=req.headers.get('Origin')||'',headers={'Access-Control-Allow-Origin':origins.includes(origin)?origin:origins[0],'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
 const json=(value:any,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,'Content-Type':'application/json'}});
 try{
  if(origin&&!origins.includes(origin))return json({error:'Niedozwolone źródło.'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return json({error:'Niedozwolona metoda.'},405);
  const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return json({error:'Zaloguj się.'},401);
  const {data,error}=await db.auth.getUser(token);
  if(error||!data.user)return json({error:'Zaloguj się ponownie.'},401);
  const userId=data.user.id,role=await db.from('user_roles').select('role').eq('user_id',userId).single();
  if(role.error||role.data?.role!=='admin')return json({error:'Dostęp tylko dla administratora.'},403);
  // A 4 MiB reminder attachment takes up to 5.6 MB after base64 encoding.
  const raw=await req.text();if(raw.length>6000000)return json({error:'Żądanie jest za duże.'},413);
  const body=JSON.parse(raw);
  if(body.action!=='reminder-send'&&raw.length>300000)return json({error:'Żądanie jest za duże.'},413);
  if(String(body.action||'').startsWith('fleet-batch-')){const {createFleetBatchService}=await import('./fleet-batch.js');return json(await createFleetBatchService({db,newInvoice,fleetParty})(body,userId));}
  if(body.action==='smtp-config'){
   const config=await savedSmtp(userId);return json({configured:Boolean(config),host:config?.host||'',port:465,username:config?.username||''});
  }
  if(body.action==='smtp-save'){
   const {smtpInput,smtpTransport}=await import('./smtp.js');const config=smtpInput(body);
   const transport=await smtpTransport(config);
   try{await transport.verify();}catch(_){throw Error('Nie udało się zalogować do SMTP. Sprawdź serwer, port 465, login i hasło do aplikacji pocztowej.');}
   finally{transport.close();}
   const ciphertext=await smtpCodec.seal({...config,userId,scope:'smtp-config',expires:Number.MAX_SAFE_INTEGER});
   checked(await db.from('bill_smtp_credentials').upsert({user_id:userId,ciphertext,updated_at:new Date().toISOString()},{onConflict:'user_id'}));
   return json({configured:true});
  }
  if(body.action==='smtp-remove'){
   checked(await db.from('bill_smtp_credentials').delete().eq('user_id',userId));return json({configured:false});
  }
  if(body.action==='smtp-test'){
   const config=await savedSmtp(userId);if(!config)throw Error('Najpierw połącz pocztę w Ustawieniach Bill.');
   const recipient=String(body.recipient||'').trim().toLowerCase();
   if(recipient.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))throw Error('Podaj poprawny adres testowy.');
   const {smtpTransport}=await import('./smtp.js'),transport=await smtpTransport(config);
   try{
    const result=await transport.sendMail({from:'Robisię-Fer <kontakt@cleanfleet.pl>',to:recipient,subject:'Bill — test poczty',text:'To jest wiadomość testowa z aplikacji Bill. Połączenie skrzynki kontakt@cleanfleet.pl działa. Ta wiadomość nie dotyczy żadnej faktury.'});
    if(!result.accepted?.some((address:string)=>address.toLowerCase()===recipient))throw Error('Serwer poczty nie potwierdził przyjęcia adresu.');
    return json({ok:true,recipient});
   }catch(_){throw Error('Nie udało się potwierdzić wysyłki testowej. Sprawdź folder Wysłane i odbiorczą skrzynkę przed ponowieniem.');}
   finally{transport.close();}
  }
  if(body.action==='reminder-template')return json(await savedReminderTemplate(userId));
  if(body.action==='reminder-template-save'){
   const {validReminderTemplate}=await import('./reminder.js'),template=validReminderTemplate(body);
   checked(await db.from('bill_reminder_templates').upsert({user_id:userId,...template,updated_at:new Date().toISOString()},{onConflict:'user_id'}));
   return json(template);
  }
  if(body.action==='receipt-template')return json(await savedReceiptTemplate(userId));
  if(body.action==='receipt-template-save'){
   const {validReceiptTemplate}=await import('./receipt.js'),template=validReceiptTemplate(body);
   checked(await db.from('bill_payment_receipt_templates').upsert({user_id:userId,...template,updated_at:new Date().toISOString()},{onConflict:'user_id'}));
   return json(template);
  }
  if(body.action==='reminder-dismiss'){
   const row=await invoice(String(body.id||''));
   if(row.creator_id!==userId)throw Error('Nie znaleziono faktury.');
   if(row.status==='draft'||row.payload?.correction)throw Error('Nieprawidłowa faktura.');
   checked(await db.from('bill_reminder_queue_decisions').upsert({invoice_id:row.id,actor_id:userId,decision:'dismissed'},{onConflict:'invoice_id'}));
   return json({state:'dismissed'});
  }
  if(['receipt-preview','receipt-send','receipt-dismiss'].includes(body.action)){
   const row=await invoice(String(body.id||''));if(row.creator_id!==userId)throw Error('Nie znaleziono faktury.');
   await reconcileVault(userId);
   const evidence=checked(await db.from('bill_payment_evidence').select('manual_paid,bank_cents').eq('invoice_id',row.id).maybeSingle());
   const {receiptText}=await import('./receipt.js');
   const family=checked(await db.from('bill_invoices').select('id,number,status,payload').eq('creator_id',userId).not('payload->correction','is',null).limit(1000));
   if(family.length===1000)throw Error('Historia korekt jest zbyt długa. Nie można potwierdzić salda.');
   const content=receiptText(row,evidence,await savedReceiptTemplate(userId),invoiceSettlement(row,[row,...family],invoiceAmount));
   const prior=checked(await db.from('bill_payment_receipt_emails').select('state,recipient,sent_at,request_id').eq('invoice_id',row.id).maybeSingle());
   if(body.action==='receipt-preview'){
    const recipient=await reminderRecipient(row.payload.buyer||{});
    return json({...content,...recipient,recipientIssue:recipient.recipient?'':'Wpisz adres e-mail odbiorcy, aby wysłać potwierdzenie.',configured:Boolean(await savedSmtp(userId)),state:prior?.state||null,sentAt:prior?.sent_at||null});
   }
   if(body.action==='receipt-dismiss'){
    if(prior)return json({state:prior.state});
    const saved=await db.from('bill_payment_receipt_emails').insert({invoice_id:row.id,actor_id:userId,request_id:crypto.randomUUID(),state:'dismissed'});
    if(saved.error?.code==='23505')return json({state:'dismissed'});
    checked(saved);return json({state:'dismissed'});
   }
   if(body.acknowledged!==true||!/^[0-9a-f-]{36}$/i.test(String(body.requestId||'')))throw Error('Potwierdź wysyłkę w podglądzie.');
   if(prior&&prior.state!=='dismissed')return json({state:prior.state});
   const recipient=typeof body.recipient==='string'?body.recipient.trim():'';
   if(recipient.length>254||!validRecipientEmail.test(recipient))throw Error('Podaj poprawny adres e-mail odbiorcy.');
   if(body.subject!==content.subject||body.text!==content.text||body.amount!==content.amount)throw Error('Dane płatności lub wiadomości zmieniły się. Otwórz podgląd ponownie.');
   const config=await savedSmtp(userId);if(!config)throw Error('Połącz skrzynkę kontakt@cleanfleet.pl w Ustawieniach Bill.');
   const record={actor_id:userId,request_id:body.requestId,recipient,subject:content.subject,body:content.text,amount_cents:content.amount,currency:content.currency,state:'sending'};
   const claim=prior?await db.from('bill_payment_receipt_emails').update(record).eq('invoice_id',row.id).eq('state','dismissed').select('invoice_id').maybeSingle():await db.from('bill_payment_receipt_emails').insert({invoice_id:row.id,...record}).select('invoice_id').maybeSingle();
   if(claim.error?.code==='23505'||!claim.data)return json({state:'sending'});
   checked(claim);
   let transport,result;
   try{
    const {smtpTransport}=await import('./smtp.js');transport=await smtpTransport(config);
    result=await transport.sendMail({from:'Robisię-Fer <kontakt@cleanfleet.pl>',to:recipient,subject:content.subject,text:content.text});
    if(!result.accepted?.some((address:string)=>address.toLowerCase()===recipient.toLowerCase()))throw Error('Serwer nie potwierdził odbiorcy.');
   }catch(_){checked(await db.from('bill_payment_receipt_emails').update({state:'uncertain'}).eq('invoice_id',row.id).eq('request_id',body.requestId));throw Error('Nie udało się potwierdzić wysyłki. Sprawdź folder Wysłane przed ponowną próbą.');}
   finally{transport?.close();}
   checked(await db.from('bill_payment_receipt_emails').update({state:'sent',provider_id:String(result.messageId||''),sent_at:new Date().toISOString()}).eq('invoice_id',row.id).eq('request_id',body.requestId));
   return json({state:'sent'});
  }
  if(body.action==='reminder-preview'||body.action==='reminder-send'){
   const {invoiceMailAttachment,reminderPdfName}=await import('../../../bill/reminder-attachment.js');
   const context=await reminderContext(String(body.id||''),userId);
   const history=checked(await db.from('bill_reminder_emails').select('id,recipient,amount_cents,currency,state,created_at,sent_at').eq('invoice_id',context.row.id).order('created_at',{ascending:false}).limit(10));
   if(body.action==='reminder-preview')return json({recipient:context.recipient,recipientSource:context.recipientSource,recipientIssue:context.recipientIssue,subject:context.subject,text:context.text,amount:context.amount,currency:context.row.payload.currency,configured:context.configured,attachmentName:reminderPdfName(context.row.number),history});
   if(!context.configured)throw Error('Połącz skrzynkę kontakt@cleanfleet.pl w Ustawieniach Bill.');
   if(body.acknowledged!==true)throw Error('Potwierdź rzeczywiste saldo faktury przed wysyłką.');
   if(!/^[0-9a-f-]{36}$/i.test(String(body.requestId||'')))throw Error('Nieprawidłowa próba wysyłki.');
   const existing=checked(await db.from('bill_reminder_emails').select('state').eq('id',body.requestId).maybeSingle());
   if(existing)return json({state:existing.state});
   if(!context.recipient)throw Error(context.recipientIssue);
   if(body.recipient!==context.recipient||body.amount!==context.amount)throw Error('Adres lub saldo faktury zmieniły się. Otwórz podgląd ponownie.');
   if(body.subject!==context.subject||body.text!==context.text)throw Error('Treść przypomnienia zmieniła się. Otwórz podgląd ponownie.');
   const record={id:body.requestId,invoice_id:context.row.id,actor_id:userId,recipient:context.recipient,subject:context.subject,body:context.text,amount_cents:context.amount,currency:context.row.payload.currency,state:'sending'};
   const inserted=await db.from('bill_reminder_emails').insert(record);
   if(inserted.error?.code==='23505')return json({state:'sending'});
   checked(inserted);
   const config=await savedSmtp(userId),{smtpTransport,sendReminderMail}=await import('./smtp.js');
   const transport=await smtpTransport(config);
   const attachment=invoiceMailAttachment(body.attachment,context.row);
   let delivery;
   try{delivery=await sendReminderMail(transport,{from:'Robisię-Fer <kontakt@cleanfleet.pl>',to:context.recipient,subject:context.subject,text:context.text},attachment);}
   catch(error){checked(await db.from('bill_reminder_emails').update({state:'uncertain'}).eq('id',body.requestId));throw Error('Nie udało się potwierdzić wysyłki. Sprawdź folder Wysłane i historię przed ponowną próbą.');}
   finally{transport.close();}
   checked(await db.from('bill_reminder_emails').update({state:'sent',provider_id:String(delivery.result.messageId||''),sent_at:new Date().toISOString()}).eq('id',body.requestId));
   return json({state:'sent',attached:delivery.attached});
  }
  if(String(body.action||'').startsWith('ksef-')){const result=await archive(body,userId);return result instanceof Uint8Array?new Response(result,{headers:{...headers,'Content-Type':'application/octet-stream'}}):json(result);}
  if(body.action==='fleet-source-washes'){
   const {companyId,billingCompanyId,period}=body;
   if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period||''))throw Error('Wybierz miesiąc prania.');
   checked(await db.from('companies').select('id').eq('id',companyId).eq('active',true).single());
   const billing=billingCompanyId?checked(await db.from('billing_companies').select('currency').eq('id',billingCompanyId).eq('company_id',companyId).eq('active',true).single()):null;
   const [year,month]=period.split('-').map(Number);
   const end=new Date(Date.UTC(year,month,1)).toISOString().slice(0,10);
   const size=120,available=[];
   for(let offset=0;;offset+=size){
    let query=db.from('wash_records').select('id,plate,wash_date,cost,currency,performed_by')
     .eq('company_id',companyId).eq('approved',true).gte('wash_date',period+'-01').lt('wash_date',end)
     .gte('cost',0).in('currency',['PLN','EUR']).order('wash_date').order('id').range(offset,offset+size-1);
    query=billing?query.eq('billing_company_id',billingCompanyId).eq('currency',billing.currency):query.is('billing_company_id',null);
    const rows=checked(await query);
    const eligible=rows.filter((row:any)=>String(row.performed_by||'').trim().toLowerCase()==='michał');
    if(eligible.length){
     const ids=eligible.map((row:any)=>row.id);
     const used=await Promise.all(['invoice_items','bill_fleet_items'].map(table=>db.from(table).select('wash_record_id').in('wash_record_id',ids)));
     const blocked=new Set(used.flatMap(result=>checked(result).map((row:any)=>row.wash_record_id)));
     available.push(...eligible.filter((row:any)=>!blocked.has(row.id)).map(({id,plate,wash_date,cost,currency}:any)=>({id,plate,wash_date,cost,currency})));
    }
    if(rows.length<size)break;
   }
   return json(available);
  }
  if(body.action==='fleet-create'){
   if(!/^[0-9a-f-]{36}$/i.test(body.id||'')||!Array.isArray(body.recordIds)||body.recordIds.length>200||!Number.isSafeInteger(body.expectedCents)||body.expectedCents<=0)throw Error('Nieprawidłowy wybór aut.');
   const description=String(body.description||'').trim();if(!description||description.length>400)throw Error('Wpisz nazwę usługi (do 400 znaków).');
   const company=checked(await db.from('companies').select('*').eq('id',body.companyId).eq('active',true).single());
   const billing=body.billingCompanyId?checked(await db.from('billing_companies').select('*').eq('id',body.billingCompanyId).eq('company_id',body.companyId).eq('active',true).single()):null;
   const settings=checked(await db.from('bill_settings').select('payload').single());
   const payload={...newInvoice('cleanfleet'),buyer:fleetParty(company,billing),bank:settings?.payload?.bank||'',lines:[{name:description,unit:'szt.',qty:'1',price:'0.00'}]};
   if(body.editorDraft&&typeof body.editorDraft==='object'&&!Array.isArray(body.editorDraft)){
    const draft=body.editorDraft;
    for(const key of ['issueDate','dueDate','payment','bank','notes','orderNumber','contractNumber'] as const)
     if(typeof draft[key]==='string')payload[key]=draft[key];
    // Keep an incomplete buyer editable, as for a manually saved draft.
    const draftParty=(value:any)=>Object.fromEntries(['kind','name','nip','address','city','country','email','phone','regon','krs']
     .map(key=>[key,typeof value?.[key]==='string'?value[key]:'']));
    if(typeof draft.buyer?.name==='string'&&draft.buyer.name.trim())Object.assign(payload,{buyer:draftParty(draft.buyer)});
    if(draft.recipient)Object.assign(payload,{recipient:draftParty(draft.recipient)});
    if(draft.paid)Object.assign(payload,{paid:Object.fromEntries(['amount','method','date']
     .map(key=>[key,typeof draft.paid[key]==='string'?draft.paid[key]:'']))});
   }
   return json(checked(await db.rpc('bill_create_fleet_draft',{p_id:body.id,p_user:userId,p_company:body.companyId,p_billing:body.billingCompanyId||null,p_period:body.period,p_ids:body.recordIds,p_payload:payload,p_options:fleetOptions(body.options),p_expected:body.expectedCents})));
  }
  if(body.action==='fleet-payments')return json(await fleetPaymentEvidence(db,body.ids));
  if(body.action==='legacy-fleet-payments')return json(await fleetPaymentEvidence(db,body.ids,{legacy:true,userId}));
  if(body.action==='fleet-list'){
   const rows=checked(await db.from('bill_invoices').select('id,number,status,payload,created_at').eq('payload->source->>app','cleanfleet').eq('payload->source->>id',body.companyId).order('created_at',{ascending:false}).limit(100));
   return json(rows.filter((r:any)=>r.payload.source?.fleetId===r.id).map((r:any)=>({id:r.id,number:r.number,status:r.status,description:r.payload.source?.fleetLayout==='vehicle-lines'?String(r.payload.lines?.[0]?.name||'').replace(/ — [^—]+$/,''):r.payload.lines?.[0]?.name})));
  }
  if(body.action==='fleet-correction-washes'){
   const row=await invoice(body.id),c=row.payload.correction;
   if(row.revision!==body.revision)throw Error('Korekta zmieniła się na innym urządzeniu. Odśwież dane.');
   if(row.status!=='draft'||!c)return json({groups:[]});
   const snapshot=await correctionFleet(await invoice(c.originalId));
   if(!snapshot)return json({groups:[]});
   const groups=await correctionGroups(snapshot,c);
   const mapped=matchesFleetGroups(row.payload.lines,groups);
   return json({groups:mapped?groups:[],canAdd:mapped});
  }
  if(body.action==='fleet-correction-search'){
   const row=await invoice(body.id),c=row.payload.correction;
   if(row.status!=='draft'||!c||row.revision!==body.revision)throw Error('Otwórz ponownie szkic korekty.');
   const fleet=await correctionFleet(await invoice(c.originalId));
   if(!fleet||!matchesFleetGroups(row.payload.lines,await correctionGroups(fleet,c)))throw Error('Brak powiązania pozycji z praniami CleanFleet.');
   const plate=String(body.plate||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,20);
   if(plate.length<3)throw Error('Wpisz co najmniej trzy znaki tablicy.');
   return json(checked(await db.rpc('bill_search_fleet_correction_washes',{
    p_root:fleet.root.invoice_id,p_currency:row.payload.currency,p_plate:plate
   })));
  }
  if(body.action==='fleet-edit-washes'){
   const row=await invoice(body.id),a=await fleetAttachment(row.id);
   if(row.revision!==body.revision)throw Error('Faktura zmieniła się na innym urządzeniu. Odśwież dane.');
   if(row.status!=='issued'||row.send_attempt||row.ksef_session||row.ksef_reference||row.ksef_number||
      !a?.cf_invoice_id||a.options?.layout!=='vehicle-lines')return json({groups:[]});
   return json({groups:fleetWashGroups(a.snapshot)});
  }
  if(body.action==='fleet-attachment'){
   const a=body.cfInvoiceId?checked(await db.from('bill_fleet_attachments').select('*').eq('cf_invoice_id',body.cfInvoiceId).maybeSingle()):await fleetAttachment(body.id);
   if(!a)return json(null);return json(fleetView(a,await invoice(a.invoice_id)));
  }
  if(body.action==='issue-only'){
   let row=await invoice(body.id);if(row.status!=='draft')return json(row);
   const payload=normalize(await canonicalFinal(await canonicalFleet(row.id,await canonicalCorrection(row.payload)),userId,row.id));
   const issue=(payload.correction?.fleetRemovedWashIds?.length||payload.correction?.fleetAddedWashIds?.length)?'bill_issue_fleet_correction':'bill_issue_prepared';
   row=checked(await db.rpc(issue,{p_id:row.id,p_revision:body.revision,p_payload:payload}));
   return json(row);
  }
  if(body.action==='lookup-nip')return json(await lookupWithFallback(body.nip,await savedGusKey(),{mfLookup:lookupCompany}));
  if(body.action==='gus-save-key'){
   const key=String(body.key||'').trim();if(!/^[a-zA-Z0-9]{20}$/.test(key)||key==='abcde12345abcde12345')throw Error('Podaj własny 20-znakowy klucz produkcyjny GUS.');
   await gus.check(key);const gusKeyCiphertext=await gusCodec.seal({key,userId:SELLER.nip,scope:'gus-config',expires:Number.MAX_SAFE_INTEGER});
   checked(await db.rpc('bill_update_settings',{p_fields:{gusKeyCiphertext}}));return json({ok:true});
  }
  if(body.action==='gus-check'){const key=await savedGusKey();if(!key)throw Error('Najpierw zapisz klucz produkcyjny GUS.');await gus.check(key);return json({message:'Połączenie z GUS działa. Klucz produkcyjny został zaakceptowany.'});}
  if(body.action==='gus-remove-key'){checked(await db.rpc('bill_update_settings',{p_fields:{gusKeyCiphertext:null}}));return json({ok:true});}
  if(['bank-link','bank-unlink'].includes(body.action)){
   const row=await invoice(String(body.id||''));
   if(row.creator_id!==userId)throw Error('To powiązanie należy do innego konta.');
   const incomeId=String(body.incomeId||'');if(!incomeId||incomeId.length>160)throw Error('Wybierz przelew z propozycji.');
   const available=await reconcileVault(userId);
   if(!available&&body.action==='bank-link')throw Error('Otwórz Moje finanse, aby odświeżyć dane wyciągów.');
   checked(await db.rpc('bill_bank_payment_choice',{p_owner:userId,p_invoice:row.id,p_income:incomeId,p_remove:body.action==='bank-unlink'}));
   await reconcileVault(userId);
   return json({ok:true});
  }
  if(body.action==='payment-mark'){
   const row=await invoice(String(body.id||''));
   if(row.status==='draft'||row.payload?.correction||!row.number)throw Error('Oznaczenie płatności jest dostępne tylko dla wystawionej faktury.');
   if(typeof body.paid!=='boolean')throw Error('Nieprawidłowy status płatności.');
   const current=checked(await db.from('bill_payment_evidence').select('invoice_id').eq('invoice_id',row.id).maybeSingle());
   const values={manual_paid:body.paid,updated_at:new Date().toISOString()};
   let saved=current?await db.from('bill_payment_evidence').update(values).eq('invoice_id',row.id).select('*').single():await db.from('bill_payment_evidence').insert({invoice_id:row.id,...values}).select('*').single();
   if(saved.error?.code==='23505')saved=await db.from('bill_payment_evidence').update(values).eq('invoice_id',row.id).select('*').single();
   return json(checked(saved));
  }
  if(body.action==='robisie-bill-list'){const {investmentBillList}=await import('./investment-lists.js');return json(await investmentBillList(db,userId,body));}
  if(body.action==='robisie-sales-link'){const {investmentSalesLink}=await import('./investment-sales-link.js');return json(await investmentSalesLink(db,userId,body));}
  if(body.action==='bootstrap'){
   await reconcileVault(userId);
   const [invoices,parties,settings,counters,config,projects,companies,billing,payments,receipts,reminderDecisions,reminderSends]=await Promise.all([
    db.from('bill_invoices').select('id,number,payload,investment_link,revision,status,ksef_number,ksef_session,ksef_reference,ksef_message,send_attempt,created_at,updated_at').order('created_at',{ascending:false}).limit(1000),
    db.from('bill_parties').select('*').order('updated_at',{ascending:false}).limit(1000),db.from('bill_settings').select('payload').single(),db.from('bill_counters').select('*'),
    db.from('cf_ksef_credentials').select('nip').eq('user_id',userId).eq('environment','production').maybeSingle(),
    db.from('rs_projects').select('id,contract_number,name:payload->>name').eq('owner_id',userId).order('created_at',{ascending:false}).limit(250),
    db.from('companies').select('id,name,nip,address').eq('active',true),db.from('billing_companies').select('id,company_id,name,tax_id,address,currency').eq('active',true),db.from('bill_payment_evidence').select('invoice_id,manual_paid,bank_cents,bank_payments,bank_candidates,bill_invoices!inner(creator_id)').eq('bill_invoices.creator_id',userId).limit(1000),db.from('bill_payment_receipt_emails').select('invoice_id,state,recipient,sent_at,bill_invoices!inner(creator_id)').eq('bill_invoices.creator_id',userId).limit(1000),
    db.from('bill_reminder_queue_decisions').select('invoice_id,decision').eq('actor_id',userId).limit(1000),
    db.from('bill_reminder_emails').select('invoice_id,state,bill_invoices!inner(creator_id)').eq('bill_invoices.creator_id',userId).eq('state','sent').limit(1000)]);
   return json({invoices:checked(invoices),payments:checked(payments),receipts:checked(receipts),reminderDecisions:checked(reminderDecisions),reminderSends:checked(reminderSends),parties:checked(parties),settings:{bank:checked(settings)?.payload?.bank||'',gusConfigured:!!checked(settings)?.payload?.gusKeyCiphertext},counters:checked(counters),ksefConfigured:checked(config)?.nip===SELLER.nip,sources:{projects:checked(projects).map((r:any)=>({id:r.id,name:r.name,number:r.contract_number})),companies:checked(companies),billing:checked(billing)}});
  }
  if(body.action==='correction-history'){
   const page=body.page;
   if(!Number.isSafeInteger(page)||page<0||page>=100)throw Error('Nieprawidłowa strona historii korekt.');
   return json(checked(await db.from('bill_invoices')
    .select('id,number,payload,investment_link,revision,status,ksef_number,ksef_session,ksef_reference,ksef_message,send_attempt,created_at,updated_at')
    .not('payload->correction','is',null)
    .order('created_at',{ascending:false}).range(page*1000,page*1000+999)));
  }
  if(body.action==='investment-link'){
   const row=await invoice(body.id);
   if(row.creator_id!==userId||!row.number||row.status==='draft')throw Error('Nie znaleziono wystawionej faktury.');
   const link=body.link;
   if(!link||typeof link!=='object'||Array.isArray(link)||Object.keys(link).some(k=>!['app','id'].includes(k)))throw Error('Nieprawidłowe powiązanie.');
   if(Object.keys(link).length){
    if(!['robisie','cleanfleet','billing'].includes(link.app)||typeof link.id!=='string'||! /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(link.id))throw Error('Nieprawidłowe powiązanie.');
    let target=db.from(link.app==='robisie'?'rs_projects':link.app==='billing'?'billing_companies':'companies').select('id').eq('id',link.id);
    if(link.app==='robisie')target=target.eq('owner_id',userId);
    checked(await target.single());
   }
   const saved=checked(await db.rpc('bill_set_investment_link',{p_invoice:row.id,p_owner:userId,p_revision:body.revision,p_link:link}));
   return json(saved);
  }
  if(body.action==='source'){
   let buyer:any={},description='',source={app:body.app,id:body.id},currency='PLN';
   if(body.app==='robisie'){
    const project=checked(await db.from('rs_projects').select('id,contract_number,payload').eq('id',body.id).eq('owner_id',userId).single());
    return json(body.stageId?stageInvoiceSeed(project,String(body.stageId)):investmentInvoiceSeed(project));
   }else if(body.app==='cleanfleet'||body.app==='billing'){
    const billing=body.app==='billing',company=checked(await db.from(billing?'billing_companies':'companies').select('*').eq('id',body.id).single());
    buyer={kind:'company',name:company.name,nip:(billing?company.tax_id:company.nip)||'',address:company.address||'',city:'',country:/^DE/i.test((billing?company.tax_id:company.nip)||'')?'DE':'PL'};description='Czyszczenie wnętrz pojazdów';currency=billing&&company.currency==='EUR'?'EUR':'PLN';
   }else throw Error('Nieprawidłowe źródło danych.');
   const match=buyer.country==='DE'?buyer.address.replace(/,?\s*Niemcy\s*$/i,'').match(/^(.*?)[,\n ]+(\d{5}\s+.+)$/s):buyer.address.match(/^(.*?)[,\n ]+(\d{2}-\d{3}\s+.+)$/s);if(match){buyer.address=match[1].trim();buyer.city=match[2].trim();}
   return json({buyer,description,currency,source});
  }
  if(body.action==='search'){
   const q=String(body.q||'').replace(/[^\p{L}\p{N} /_.-]/gu,'').slice(0,100);
   let query=db.from('bill_invoices').select('id,number,payload,investment_link,revision,status,ksef_number,ksef_session,ksef_reference,ksef_message,send_attempt,created_at,updated_at').order('created_at',{ascending:false}).limit(1000);
   if(body.sourceApp==='robisie'&&body.sourceId){checked(await db.from('rs_projects').select('id').eq('id',body.sourceId).eq('owner_id',userId).single());if(body.stageId)query=query.eq('payload->source->>app','robisie').eq('payload->source->>id',body.sourceId).eq('payload->source->>stageId',body.stageId);else query=query.or('and(investment_link.is.null,payload->source->>app.eq.robisie,payload->source->>id.eq.'+body.sourceId+'),and(investment_link->>app.eq.robisie,investment_link->>id.eq.'+body.sourceId+')');}
   if(q)query=query.or('number.ilike.%'+q+'%,ksef_number.ilike.%'+q+'%,payload->buyer->>name.ilike.%'+q+'%,payload->buyer->>nip.ilike.%'+q+'%');
   if(/^20\d{2}-(0[1-9]|1[0-2])$/.test(body.month||''))query=query.like('payload->>issueDate',body.month+'%');
   if(['cleanfleet','robisie'].includes(body.brand))query=query.eq('payload->>brand',body.brand);
   if(['draft','issued','sending','pending','accepted','rejected','uncertain'].includes(body.status))query=query.eq('status',body.status);
   return json(checked(await query));
  }
  if(body.action==='save-settings'){
   const bank=String(body.bank||'').replace(/\s/g,'');if(bank&&!validBank(bank))throw Error('Podaj poprawny numer rachunku (26 cyfr z sumą kontrolną).');checked(await db.rpc('bill_update_settings',{p_fields:{bank}}));return json({ok:true});
  }
  if(body.action==='save-party'){
   const payload=party(body.payload);let result;
   if(body.id)result=await db.from('bill_parties').update({payload,revision:body.revision+1,updated_at:new Date().toISOString()}).eq('id',body.id).eq('revision',body.revision).select().maybeSingle();
   else result=await db.from('bill_parties').insert({payload}).select().single();
   const row=checked(result);if(!row)throw Error('Kontrahent został zmieniony. Odśwież listę.');return json(row);
  }
  if(body.action==='external-ksef-reference'){
   const row=await invoice(body.id);
   if(row.status!=='issued'||row.payload.source?.app!=='external'||row.payload.correction)throw Error('Ta operacja dotyczy wyłącznie oryginału faktury zewnętrznej.');
   const children=checked(await db.from('bill_invoices').select('id,status').eq('payload->correction->>originalId',row.id));
   if(children.some((r:any)=>!['draft','issued','rejected'].includes(r.status)))throw Error('Korekta była już wysyłana. Nie można zmienić jej odwołania.');
   const ref=externalReference(body),payload={...row.payload,source:{...row.payload.source,externalKsefStatus:ref.status}};
   const saved=checked(await db.from('bill_invoices').update({payload,ksef_number:ref.ksefNumber,revision:row.revision+1,updated_at:new Date().toISOString()}).eq('id',row.id).eq('revision',body.revision).select().maybeSingle());
   if(!saved)throw Error('Faktura zmieniła się na innym urządzeniu. Odśwież dane.');return json(saved);
  }
  if(body.action==='start-correction'){
   const parent=await invoice(body.id),payload=correctionSeed(parent);
   const find=()=>db.from('bill_invoices').select('*').eq('payload->correction->>originalId',parent.id).neq('status','rejected').maybeSingle();
   const existing=checked(await find());if(existing)return json(existing);
   const created=await db.from('bill_invoices').insert({id:crypto.randomUUID(),creator_id:userId,payload}).select().single();
   if(created.error?.code==='23505'){const concurrent=checked(await find());if(concurrent)return json(concurrent);}return json(checked(created));
  }
  if(body.action==='save-issued'){
   const row=await invoice(body.id);
   if(row.status!=='issued'||!row.number||row.ksef_number||row.ksef_session||row.ksef_reference||
      (row.payload.source?.app==='external'&&!row.payload.correction)){
    throw Error('Edycja jest dostępna dla faktur wystawionych w Bill przed wysłaniem do KSeF.');
   }
   if(row.revision!==body.revision)throw Error('Faktura zmieniła się na innym urządzeniu. Odśwież dane.');
   if(!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))throw Error('Nieprawidłowe dane faktury.');
   const input={...body.payload,source:row.payload.source,documentType:row.payload.documentType||'standard',
    correction:row.payload.correction?{...row.payload.correction,mode:body.payload.correction?.mode,reason:body.payload.correction?.reason}:undefined};
   const removed=body.removedWashIds??[];
   if(!Array.isArray(removed)||removed.length>200||removed.some(id=>typeof id!=='string'))throw Error('Nieprawidłowy wybór prań do usunięcia.');
   const corrected=await canonicalCorrection(input,row.id);
   const fleet=removed.length
    ? guardFleetPayload(corrected,fleetWithoutWashes(await fleetAttachment(row.id),removed),{issued:true})
    : await canonicalFleet(row.id,corrected,true);
   const payload=normalize(await canonicalFinal(fleet,userId,row.id));
   if(row.payload.correction?.fleetAddedWashIds?.length&&(
    JSON.stringify(payload.lines)!==JSON.stringify(normalize(storedPayload(row)).lines)||
    String(payload.globalDiscount||'0')!==String(row.payload.globalDiscount||'0')
   ))throw Error('Kwotę i pozycje wystawionej korekty z dopisanymi praniami zmień kolejną korektą.');
   const [month,year]=row.number.split('/').slice(-2);
   if(payload.issueDate.slice(0,7)!==year+'-'+month)throw Error('Data wystawienia musi pozostać w miesiącu nadanego numeru.');
   if(removed.length){
    const saved=checked(await db.rpc('bill_remove_fleet_washes',{p_id:row.id,p_revision:row.revision,p_wash_ids:removed,p_payload:payload}));
    return json(saved);
   }
   const saved=checked(await db.from('bill_invoices')
    .update({payload,revision:row.revision+1,xml:null,ksef_message:null,send_attempt:null,updated_at:new Date().toISOString()})
    .eq('id',row.id).eq('status','issued').eq('revision',row.revision)
    .is('ksef_number',null).is('ksef_session',null).is('ksef_reference',null).select().maybeSingle());
   if(!saved)throw Error('Faktura została zmieniona lub rozpoczęto wysyłkę. Odśwież dane.');
   return json(saved);
  }
  if(body.action==='save-draft'){
   // Partial drafts are allowed. Full validation happens before any number is allocated.
   if(!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))throw Error('Nieprawidłowy szkic.');
   if(!/^[0-9a-f-]{36}$/i.test(body.id||''))throw Error('Nieprawidłowy identyfikator szkicu.');
   if(body.payload.source?.app==='robisie'&&body.payload.source?.stageId){const origin=checked(await db.from('rs_projects').select('id,payload,contract_number').eq('id',body.payload.source.id).eq('owner_id',userId).single());stageInvoiceSeed(origin,body.payload.source.stageId);}
   body.payload=await canonicalFleet(body.id,await canonicalCorrection(body.payload));
   const existing=checked(await db.from('bill_invoices').select('id,status,revision,payload').eq('id',body.id).maybeSingle());
   if(existing?.payload?.correction&&existing.payload.correction.originalId!==body.payload.correction?.originalId)throw Error('Nie można zmienić powiązania zapisanej korekty.');
   if(existing){if(existing.status!=='draft')throw Error('Wystawiona faktura jest zablokowana.');const row=checked(await db.from('bill_invoices').update({payload:body.payload,revision:body.revision+1,updated_at:new Date().toISOString()}).eq('id',body.id).eq('status','draft').eq('revision',body.revision).select().maybeSingle());if(!row)throw Error('Szkic zmienił się na innym urządzeniu. Odśwież przed zapisem.');return json(row);}
   if(body.revision!==0)throw Error('Nie znaleziono pierwotnego szkicu. Odśwież dane.');
   return json(checked(await db.from('bill_invoices').insert({id:body.id,creator_id:userId,payload:body.payload}).select().single()));
  }
  if(body.action==='delete-draft'){checked(await db.from('bill_invoices').delete().eq('id',body.id).eq('status','draft'));return json({ok:true});}
  if(body.action==='delete-fleet-issued'){
   if(body.confirmUndelivered!==true||!Number.isInteger(body.revision))throw Error('Potwierdź, że faktura nie została przekazana kontrahentowi.');
   checked(await db.rpc('bill_delete_fleet_issued',{p_id:body.id,p_revision:body.revision}));
   return json({ok:true});
  }
  if(body.action==='check-ksef'){await authKsef(userId);return json({ok:true,message:'Połączenie z produkcyjnym KSeF działa. Uprawnienie do wysyłki zostanie również sprawdzone przez KSeF podczas wysyłania dokumentu.'});}
  if(body.action==='send'){
   let row=await invoice(body.id);
   if(row.status==='draft')throw Error('Najpierw wystaw fakturę i sprawdź PDF. Wysyłka do KSeF jest osobną operacją.');
   if(row.status!=='issued')return json(row);
   if(body.revision!=null&&body.revision!==row.revision)throw Error('Faktura została zmieniona. Odśwież dane i sprawdź ją przed wysłaniem.');
   if(row.payload.source?.app==='external'&&!row.payload.correction)throw Error('Zaimportowana faktura zachowuje oryginał. Z tego miejsca można wysłać wyłącznie jej korektę.');
   const payload=normalize(await canonicalFinal(await canonicalFleet(row.id,await canonicalCorrection(storedPayload(row),row.id),true),userId,row.id));
   if(payload.issueDate!==today())throw Error('Dla wysyłki online ustaw dzisiejszą datę wystawienia.');
   if(payload.correction){const parent=await invoice(payload.correction.originalId);if(parent.payload.source?.app==='external'&&!parent.payload.correction&&!parent.ksef_number&&parent.payload.source.externalKsefStatus!=='outside')throw Error('Uzupełnij status KSeF faktury źródłowej: wpisz jej numer KSeF albo potwierdź wystawienie poza KSeF w szczegółach oryginału.');}
   const auth=await authKsef(userId);
   const attempt=crypto.randomUUID();
   const lock=checked(await db.from('bill_invoices').update({payload,status:'sending',send_attempt:attempt,ksef_session:null,ksef_reference:null,updated_at:new Date().toISOString()}).eq('id',row.id).eq('status','issued').eq('revision',row.revision).select().maybeSingle());
   if(!lock)throw Error('Faktura została zmieniona lub rozpoczęto wysyłkę. Odśwież dane.');
   row=lock;let postStarted=false,session:string|null=null;
   try{
    const xml=row.xml||invoiceXml(row,row.updated_at);
    row=await patch(row.id,{xml},attempt);
    const prepared=await openSession(auth,xml,api);session=prepared.session;
    const encrypted_state=await codec.seal({scope:'bill',userId,invoiceHash:prepared.body.invoiceHash,expires:Date.now()+3650*86400000});
    checked(await db.from('bill_ksef_state').upsert({invoice_id:row.id,encrypted_state}));
    row=await patch(row.id,{ksef_session:session,ksef_message:'Wysyłanie do KSeF…'},attempt);
    postStarted=true;
    const sent=await api('/sessions/online/'+encodeURIComponent(session)+'/invoices',auth.token,prepared.body);
    row=await patch(row.id,{status:'pending',ksef_reference:sent.referenceNumber,ksef_message:'KSeF przetwarza fakturę.'},attempt);
    try{await api('/sessions/online/'+encodeURIComponent(session)+'/close',auth.token,{});}catch{/* Status polling can continue even when close response is lost. */}
    return json(row);
   }catch(error){
    const current=await invoice(row.id);if(current.send_attempt!==attempt)return json(current);
    row=await patch(row.id,{status:postStarted&&!(error instanceof KsefError&&!error.uncertain)?'uncertain':'issued',ksef_message:postStarted&&!(error instanceof KsefError&&!error.uncertain)?'Nie potwierdzono wyniku wysyłki. Sprawdź status; program nie wyśle jej ponownie automatycznie.':String(error.message).slice(0,1000)},attempt);
    return json({invoice:row,error:row.ksef_message},postStarted?409:502);
   }
  }
  if(body.action==='status'){
   const row=await invoice(body.id);if(row.status==='accepted')return json(row);
   if(!row.ksef_session){
    if(row.status==='sending'&&Date.parse(row.updated_at)<Date.now()-90000){
     const recovered=checked(await db.from('bill_invoices').update({status:'issued',send_attempt:null,ksef_message:'Przerwano przygotowanie wysyłki. Dokument nie został wysłany; możesz ponowić.',updated_at:new Date().toISOString()}).eq('id',row.id).eq('status','sending').is('ksef_session',null).eq('send_attempt',row.send_attempt).select().maybeSingle());
     return json(recovered||await invoice(row.id));
    }
    return json(row);
   }
   const auth=await authKsef(userId),saved=checked(await db.from('bill_ksef_state').select('encrypted_state').eq('invoice_id',row.id).single());
   const state=await codec.open(saved.encrypted_state,userId,'bill');
   const result=await invoiceStatus({...row,invoiceHash:state.invoiceHash},auth.token,api);
   return json(await patch(row.id,{status:result.status,ksef_message:result.message,...(result.number?{ksef_number:result.number}:{}),...(result.reference?{ksef_reference:result.reference}:{})}));
  }
  if(body.action==='document'){
   const row=await invoice(body.id);return json({...row,xml:row.xml|| (row.number?invoiceXml(row,row.updated_at):null)});
  }
  if(body.action==='upo'){
   const row=await invoice(body.id);if(row.status!=='accepted'||!row.ksef_number||!row.ksef_session)throw Error('UPO będzie dostępne po przyjęciu faktury.');
   const auth=await authKsef(userId),xml=await api('/sessions/'+encodeURIComponent(row.ksef_session)+'/invoices/ksef/'+encodeURIComponent(row.ksef_number)+'/upo',auth.token,undefined,true);
   return json({xml});
  }
  return json({error:'Nieznana operacja.'},400);
 }catch(e){return json({error:String(e.message||'Nie udało się wykonać operacji.').slice(0,2000),retryable:e.retryable===true,retryAfter:e.retryAfter||0},[429,500,502,503,504].includes(e.status)?e.status:400);}
});

