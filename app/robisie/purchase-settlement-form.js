import * as C from './core.js?v=1.0.127';
import * as B from './purchase-settlement.js?v=1.0.133';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function markup(project,documents){
 const sources=B.sources(project,documents);
 return `<p>Do rozliczenia zakupów można użyć wyłącznie faktur sprzedażowych oznaczonych jako zapłacone oraz niezależnych zaliczek. Zapłatę faktury potwierdź najpierw w „Etapach i płatnościach”.</p><p>Pula dostępnych pieniędzy: <strong>${C.money(sources.reduce((sum,s)=>sum+s.available,0))}</strong>. Zakupy rozliczymy od najstarszych.</p><button type="button" id="bulk-select-available">Zaznacz dostępne zaliczki i wpływy</button><div class="bulk-sources">${sources.map((s,i)=>`<section class="bulk-source"><label class="inline-check"><input type="checkbox" id="bulk-source-${i}"><strong>${s.type==='invoice'?'Faktura '+esc(s.label)+' · Zapłacona ✓':'Zaliczka · '+esc(s.date||'bez daty')}</strong></label>${s.type==='advance'?`<p class="muted">${esc(s.label)}</p>`:''}<p>Dostępne, już otrzymane: <strong>${C.money(s.available)}</strong></p><label class="field">Wykorzystaj z zapisanych pieniędzy (zł)<input id="bulk-existing-${i}" type="text" inputmode="decimal" value="${s.available}" ${s.available?'':'readonly'}></label></section>`).join('')||'<p>Brak dostępnych zaliczek i zapłaconych faktur. Potwierdź wpłatę w „Etapach i płatnościach”.</p>'}</div><h3>Podgląd rozliczenia</h3><div id="bulk-preview" aria-live="polite"></div><p id="bulk-error" class="error" role="alert"></p>`;
}
export function mount(root,project,documents){
 const $=s=>root.querySelector(s),sources=B.sources(project,documents);
 const read=()=>sources.flatMap((s,i)=>$('#bulk-source-'+i).checked?[{key:s.key,amount:String($('#bulk-existing-'+i)?.value??0).trim().replace(',','.'),newAmount:0}]:[]);
 const update=()=>{
  $('#bulk-error').textContent='';const choices=read();
  if(!choices.length){$('#bulk-preview').innerHTML='<p class="muted">Zaznacz źródła pieniędzy powyżej, aby zobaczyć podział na zakupy.</p>';return;}
  try{
   const result=B.plan(project,documents,choices);
   $('#bulk-preview').innerHTML=`<p>Wybrano: <strong>${C.money(result.selected)}</strong> · Na zakupy: <strong>${C.money(result.allocated)}</strong> · Pozostanie do wykorzystania: <strong>${C.money(result.unallocated)}</strong></p><p>Rozliczenie korzysta wyłącznie z wcześniej zapisanych wpłat.</p><div class="tablewrap"><table><thead><tr><th>Zakup</th><th>Rozliczane teraz</th><th>Pozostanie</th></tr></thead><tbody>${result.purchases.map(p=>`<tr><td><strong>${esc(p.shop||'Zakup')}</strong><br>${esc(p.invoice||'')} · ${esc(p.description||'')}<p class="muted">${result.allocations.filter(a=>a.purchaseId===p.id).map(a=>esc(a.sourceLabel)+': '+C.money(a.amount)).join('<br>')}</p></td><td class="num">${C.money(p.allocated)}</td><td class="num">${C.money(p.remaining)}<br>${p.state==='full'?'Rozliczony w całości':'Rozliczony częściowo'}</td></tr>`).join('')}</tbody></table></div>`;
  }catch(error){$('#bulk-preview').innerHTML='';$('#bulk-error').textContent=error.message;}
 };
 sources.forEach((s,i)=>{$('#bulk-source-'+i).onchange=update;$('#bulk-existing-'+i).oninput=update;});
 $('#bulk-select-available').onclick=()=>{sources.forEach((s,i)=>{$('#bulk-source-'+i).checked=s.available>0;});update();};update();
 return {read:()=>B.plan(project,documents,read()),update};
}
