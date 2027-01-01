export const escape = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const money = (cents,currency) => new Intl.NumberFormat('pl-PL',{style:'currency',currency}).format(cents/100);
export const chosenRows = group => group.rows.filter(r=>group.selected.includes(r.id));
export const groupTotal = group => chosenRows(group).reduce((sum,r)=>sum+Math.round(Number(r.cost)*100),0);
export const groupLines = group => chosenRows(group).reduce((sum,r)=>sum+1+(r.additional_services||[]).length,0);
export const reviewInput = payload => ({phase:payload.phase,cursor:payload.cursor,groups:payload.groups.map(g=>({id:g.id,selected:g.selected,decision:g.decision}))});
export const includedGroups = batch => batch.payload.groups.filter(g=>g.decision==='included');
export const groupInvoice = (batch,group) => (batch.invoices||[]).find(r=>r.id===group.invoiceId);
export const pendingGroups = batch => includedGroups(batch).filter(g=>!g.billSkipped&&!groupInvoice(batch,g)?.number);
const reasons = {'invoiced':'Ma już fakturę','draft':'Ma już szkic w BILL','missing-company':'Brak przypisanej spółki','changed':'Sprawdź przypisanie spółki, kwotę lub walutę','ineligible':'Niewykonane lub już zapłacone'};
const btn = (action,label,extra='') => `<button type="button" data-fb-action="${action}" ${extra}>${label}</button>`;
let dialog;
function shell(title,html) {
 if(!document.getElementById('fleet-batch-style')) {
  const style=document.createElement('style');style.id='fleet-batch-style';style.textContent=`
  .fleet-batch-dialog{position:fixed;inset:0;margin:auto;height:fit-content;box-sizing:border-box;width:min(820px,calc(100vw - 24px));max-height:calc(100dvh - 32px);padding:0;border:1px solid #d5dacd;border-radius:16px;background:#fff;color:#20291e;font:15px/1.5 system-ui;overflow:auto;overscroll-behavior:contain}.fleet-batch-dialog::backdrop{background:#10201588}.fleet-batch-dialog *{box-sizing:border-box}.fleet-batch-dialog header{position:sticky;top:0;background:#fff;z-index:1;border-bottom:1px solid #e1e5da;padding:16px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}.fleet-batch-dialog h2{font-size:20px;margin:0}.fleet-batch-body{padding:20px}.fleet-batch-dialog button,.fleet-batch-dialog input{font:inherit;min-height:44px}.fleet-batch-dialog button{padding:9px 14px;border:1px solid #c8d0bc;border-radius:9px;background:#f2f5e9;color:#243516;cursor:pointer;white-space:normal}.fleet-batch-dialog button:disabled{opacity:.5;cursor:default}.fleet-batch-dialog button.primary{background:#b4c42c;border-color:#a1b321}.fleet-batch-row{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-bottom:1px solid #e5e9e1}.fleet-batch-row input{width:22px;min-width:22px;accent-color:#7c9622}.fleet-batch-row span{flex:1;overflow-wrap:anywhere}.fleet-batch-dialog small{display:block;color:#59644e}.fleet-batch-dialog footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;padding-top:20px}.fleet-batch-dialog .fb-notice{padding:12px;border-radius:8px;background:#f2f5e9}.fleet-batch-dialog .fb-error{color:#a12720;white-space:pre-wrap}.fleet-batch-dialog summary{cursor:pointer;padding:12px 0}.fleet-batch-dialog .fb-total{font-weight:700;font-size:18px}.fleet-batch-card{border:1px solid #d5dacd;border-radius:10px;padding:14px;margin:12px 0}.fleet-batch-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}`;document.head.append(style);
 }
 if(!dialog){dialog=document.createElement('dialog');dialog.className='fleet-batch-dialog';document.body.append(dialog);}
 dialog.innerHTML=`<header><h2>${escape(title)}</h2>${btn('close','Zapisz i zamknij','aria-label="Zapisz postęp i zamknij"')}</header><div class="fleet-batch-body"><p class="fb-error" role="alert"></p>${html}</div>`;
 if(!dialog.open)dialog.showModal();return dialog;
}
function exclusions(rows) {
 if(!rows.length)return '';
 return `<details><summary>Pominięte wpisy: ${rows.length} — pokaż przyczyny</summary>${rows.map(r=>`<div class="fleet-batch-row"><span><strong>${escape(r.plate)}</strong> · ${escape(r.wash_date||'—')}<small>${escape(reasons[r.reason]||r.reason)}${r.invoice?.number?' · '+escape(r.invoice.number):''}</small></span>${r.reason==='missing-company'?btn('vehicle','Uzupełnij spółkę',`data-plate="${escape(r.plate)}"`):''}</div>`).join('')}</details>`;
}
export function reviewHtml(batch) {
 const p=batch.payload,g=p.groups[p.cursor];
 const counts={};for(const r of p.excluded)counts[r.reason]=(counts[r.reason]||0)+1;
 const notice=`<p class="fb-notice">Sprawdzono faktury i szkice dla konkretnych prań. ${Object.entries(counts).map(([k,n])=>escape(reasons[k])+': <strong>'+n+'</strong>').join(' · ')||'Wszystkie wpisy są dostępne do wyboru.'}</p>`;
 if(!g)return `${notice}<h3>Podsumowanie paczki</h3>${p.groups.map((group,i)=>`<div class="fleet-batch-row"><span><strong>${escape(group.name)}</strong><small>${group.decision==='included'?`${group.selected.length} prań · ${escape(money(groupTotal(group),group.currency))}`:'Spółka pominięta'}</small></span>${btn('edit','Zmień wybór',`data-index="${i}"`)}</div>`).join('')||'<p>Brak prań do zafakturowania.</p>'}${exclusions(p.excluded)}<p>Faktury wystawisz kolejno w BILL. Prania pozostaną niezapłacone.</p><footer>${btn('finish','Zakończ bez faktur')}${includedGroups(batch).length?btn('ready','Przejdź do BILL','class="primary"'):''}</footer>`;
 return `${notice}<p>Spółka ${p.cursor+1} z ${p.groups.length}</p><h3>${escape(g.name)}</h3><p>${escape(g.address||'Adres do uzupełnienia w BILL')}<br>NIP: ${escape(g.taxId||'do uzupełnienia w BILL')}</p><p>Waluta: ${escape(g.currency)}. Zaznacz prania, które mają wejść na fakturę.</p><div>${g.rows.map(r=>`<label class="fleet-batch-row"><input type="checkbox" name="fleet-batch-wash" value="${escape(r.id)}" ${g.selected.includes(r.id)?'checked':''}><span><strong>${escape(r.plate)}</strong> · ${escape(r.wash_date)}<small>Wykonał: ${escape(r.performed_by||'—')}${(r.additional_services||[]).map(s=>' · '+escape(s.name)+': '+escape(money(Math.round(Number(s.price)*100),g.currency))).join('')}</small></span><strong>${escape(money(Math.round(Number(r.cost)*100),g.currency))}</strong></label>`).join('')}</div><p class="fb-total" id="fleet-batch-total"></p>${exclusions(p.excluded)}<footer>${p.cursor?btn('previous','← Poprzednia spółka'):''}${btn('skip','Pomiń spółkę')}${btn('include','Dodaj do paczki →','class="primary"')}</footer>`;
}
export async function openReview(bridge) {
 if(!bridge.isAdmin())throw Error('Dostęp tylko dla administratora.');
 const companyId=bridge.companyId(), ownerId=bridge.userId();let batch=null,working=false;
 const allowed=()=>bridge.isAdmin()&&bridge.companyId()===companyId&&bridge.userId()===ownerId;
 const call=async body=>{if(!allowed())throw Error('Zmieniono konto lub firmę. Otwórz paczkę ponownie.');const result=await bridge.call(body);if(!allowed())throw Error('Zmieniono konto lub firmę.');return result;};
 const setError=error=>{const el=dialog?.querySelector('.fb-error');if(el)el.textContent=error.message||String(error);};
 const read=()=>{const group=batch?.payload.groups[batch.payload.cursor];if(group&&dialog?.querySelector('[name="fleet-batch-wash"]'))group.selected=[...dialog.querySelectorAll('[name="fleet-batch-wash"]:checked')].map(n=>n.value);};
 const save=async(collect=true)=>{if(batch?.payload.phase==='review'){if(collect)read();batch=await call({action:'fleet-batch-save',id:batch.id,revision:batch.revision,payload:reviewInput(batch.payload)});}};
 const totals=()=>{const el=dialog.querySelector('#fleet-batch-total'),g=batch?.payload.groups[batch.payload.cursor];if(el&&g){read();el.textContent=`Wybrano ${g.selected.length} prań · ${groupLines(g)} pozycji · ${money(groupTotal(g),g.currency)}`;}};
 const goBill=()=>{dialog.close();bridge.openBill('/bill/?batch='+encodeURIComponent(batch.id));};
 function draw(){shell('Przygotuj faktury',batch?.payload.phase==='ready'?`<p>Paczka jest gotowa. Dokończ wystawianie faktur w BILL.</p><footer>${btn('bill','Kontynuuj w BILL','class="primary"')}</footer>`:reviewHtml(batch));bind();totals();}
 function bind(){
  dialog.oncancel=event=>{event.preventDefault();dialog.querySelector('[data-fb-action="close"]').click();};
  dialog.onchange=event=>{if(event.target.name==='fleet-batch-wash')totals();};
  dialog.onclick=async event=>{
   const button=event.target.closest('[data-fb-action]');if(!button||working)return;working=true;
   dialog.querySelectorAll('button,input').forEach(n=>n.disabled=true);
   try {
    const action=button.dataset.fbAction;read();
    if(action==='close'){await save();dialog.close();return;}
    if(action==='new'){
     const ids=bridge.visibleIds();if(!ids.length)throw Error('Brak wpisów na wybranej liście.');
     batch=await call({action:'fleet-batch-create',id:crypto.randomUUID(),companyId,recordIds:ids});draw();return;
    }
    if(action==='resume'){batch=await call({action:'fleet-batch-get',id:button.dataset.id});draw();return;}
    if(action==='bill'){goBill();return;}
    if(action==='vehicle'){await save();dialog.close();bridge.editVehicle(button.dataset.plate);return;}
    if(action==='finish'){batch=await call({action:'fleet-batch-close',id:batch.id,revision:batch.revision});dialog.close();return;}
    if(action==='ready'){batch=await call({action:'fleet-batch-save',id:batch.id,revision:batch.revision,payload:reviewInput({...batch.payload,phase:'ready'})});goBill();return;}
    const p=batch.payload,g=p.groups[p.cursor];
    if(action==='include'){
     if(!g.selected.length||groupTotal(g)<=0||groupLines(g)>200)throw Error('Wybierz prania o dodatniej sumie, maksymalnie 200 pozycji z usługami dodatkowymi.');
     g.decision='included';p.cursor++;
    }else if(action==='skip'){g.decision='skipped';p.cursor++;}
    else if(action==='previous')p.cursor=Math.max(0,p.cursor-1);
    else if(action==='edit')p.cursor=Number(button.dataset.index);
    await save(false);draw();
   }catch(error){setError(error);}finally{working=false;dialog.querySelectorAll('button,input').forEach(n=>n.disabled=false);}
  };
 }
 window.cfCloseFleetBatch=()=>{dialog?.close();batch=null;};
 const old=await call({action:'fleet-batch-list',companyId});
 shell('Przygotuj faktury',`<p>Najpierw sprawdzimy istniejące faktury i szkice. Następnie wybierzesz prania osobno dla każdej spółki.</p>${old.length?'<h3>Zapisane paczki</h3>'+old.map(b=>`<div class="fleet-batch-row"><span>${escape(new Date(b.updated_at).toLocaleString('pl-PL'))}<small>${(b.phase||b.payload?.phase)==='ready'?'Gotowa do wystawiania w BILL':'W trakcie przygotowania'} · ${b.summary?.companies??b.payload?.groups.length??0} spółek</small></span>${btn('resume','Kontynuuj',`data-id="${escape(b.id)}"`)}</div>`).join(''):''}<footer>${btn('new',`Nowa paczka z listy (${bridge.visibleIds().length} wpisów)`,'class="primary"')}</footer>`);bind();
}

export function queueHtml(batch) {
 const groups=includedGroups(batch),pending=pendingGroups(batch);
 return `<div class="card"><h2>Paczka z CleanFleet</h2><p>Wystawiono ${groups.filter(g=>groupInvoice(batch,g)?.number).length} z ${groups.length} faktur. Postęp jest zapisany na koncie.</p>${groups.map((g,i)=>{const invoice=groupInvoice(batch,g);return `<div class="card fleet-batch-card"><strong>${i+1}. ${escape(g.name)}</strong><p>${g.selected.length} prań · ${escape(money(groupTotal(g),g.currency))}</p><p>${invoice?.number?'Wystawiona: '+escape(invoice.number):g.billSkipped?'Spółka pominięta':invoice?'Szkic — jeszcze bez numeru':'Gotowa do przygotowania'}</p><div class="row fleet-batch-actions">${!g.billSkipped?`<button data-action="batch-open" data-id="${escape(g.id)}">${invoice?.number?'Otwórz fakturę':invoice?'Kontynuuj fakturę':'Przygotuj fakturę'}</button>`:''}${!invoice?.number?`<button data-action="batch-skip" data-id="${escape(g.id)}" data-skip="${g.billSkipped?'false':'true'}">${g.billSkipped?'Przywróć spółkę':'Pomiń spółkę'}</button>`:''}</div></div>`;}).join('')||'<p>Brak wybranych spółek.</p>'}<div class="row"><button data-action="batch-return">Wróć do CleanFleet</button>${!pending.length?'<button data-action="batch-close">Zakończ paczkę</button>':''}</div></div>`;
}
