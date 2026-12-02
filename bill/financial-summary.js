import {invoiceAmount,money,esc,today} from './core.js?v=1.0.84';
import {monthDates} from './ksef-data.js?v=1.0.46';

export function periodMonths({year,mode,month,quarter}){
 const y=Number(year);
 if(!Number.isInteger(y)||y<2000||y>2099)throw Error('Podaj poprawny rok.');
 const first=mode==='year'?1:mode==='quarter'?(Number(quarter)-1)*3+1:Number(month);
 const count=mode==='year'?12:mode==='quarter'?3:1;
 if(!Number.isInteger(first)||first<1||first+count-1>12)throw Error('Wybierz poprawny okres.');
 return Array.from({length:count},(_,i)=>String(y)+'-'+String(first+i).padStart(2,'0'));
}

export function summarizeFinancials(months,invoices,archive){
 const selected=new Set(months),sales=new Map(),purchases=new Map();
 let invalid=0;
 const add=(map,key,date,currency,amount,correction,pending=false)=>{
  if(!selected.has(String(date||'').slice(0,7)))return;
  if(!/^[A-Z]{3}$/.test(currency||'')||!Number.isSafeInteger(amount)){invalid++;return;}
  map.set(key,{month:date.slice(0,7),currency,amount,correction,pending});
 };
 const archivedNumbers=new Set(),archivedSalesIds=new Set();
 for(const entry of archive){
  const m=entry.metadata||{},key=String(m.ksefNumber||'').toUpperCase();
  if(!key||!['sales','purchases'].includes(entry.kind))continue;
  if(entry.kind==='sales'){archivedNumbers.add(key);if(m.billId)archivedSalesIds.add(m.billId);}
  const amount=m.grossAmount==null||m.grossAmount===''?NaN:Math.round(Number(m.grossAmount)*100);
  add(entry.kind==='sales'?sales:purchases,key,m.issueDate,m.currency,amount,/^kor/i.test(m.invoiceType||''));
 }
 for(const row of invoices){
  if(!row.number||row.status==='draft'||!selected.has(row.payload?.issueDate?.slice(0,7)))continue;
  const key=String(row.ksef_number||'').toUpperCase();
  if(archivedSalesIds.has(row.id)||(key&&archivedNumbers.has(key)))continue;
  try{
   add(sales,key||row.id,row.payload.issueDate,row.payload.currency,invoiceAmount(row.payload),!!row.payload.correction,row.status!=='accepted');
  }catch{invalid++;}
 }
 const currencies=[...new Set([...sales.values(),...purchases.values()].map(row=>row.currency))].sort((a,b)=>a==='PLN'?-1:b==='PLN'?1:a.localeCompare(b));
 if(!currencies.length)currencies.push('PLN');
 const aggregate=(rows,currency,month)=>[...rows.values()].filter(r=>r.currency===currency&&(!month||r.month===month)).reduce((sum,r)=>({
  count:sum.count+1,amount:sum.amount+r.amount,corrections:sum.corrections+Number(r.correction),pending:sum.pending+Number(r.pending)
 }),{count:0,amount:0,corrections:0,pending:0});
 const rowFor=(currency,month)=>{const sold=aggregate(sales,currency,month),bought=aggregate(purchases,currency,month);return {currency,month,sales:sold,purchases:bought,balance:sold.amount-bought.amount};};
 return {totals:currencies.map(c=>rowFor(c)),monthly:months.flatMap(month=>currencies.map(c=>rowFor(c,month))),invalid};
}

export function financialSummaryMarkup(result){
 const e=esc,fmt=(amount,currency)=>e(money(amount,currency));
 const tile=(label,kind,type)=>`<div class="metric metric-${kind}"><small>${label}</small>${result.totals.map(r=>`<div class="financial-value"><strong>${fmt(r[type].amount,r.currency)}</strong><span>${r[type].count} dok. ${r[type].corrections?'· korekty: '+r[type].corrections:''}</span>${r[type].pending?`<span>W BILL, bez potwierdzenia KSeF: ${r[type].pending}</span>`:''}</div>`).join('')}</div>`;
 return `<div class="metrics financial-metrics">${tile('Przychód z faktur','paid','sales')}${tile('Zakupy z faktur','unpaid','purchases')}<div class="metric"><small>Wynik na fakturach</small>${result.totals.map(r=>`<div class="financial-value"><strong class="${r.balance<0?'financial-negative':'financial-positive'}">${fmt(r.balance,r.currency)}</strong></div>`).join('')}</div></div>
 <div class="card"><h2>Rozbicie miesięczne</h2><div class="tablewrap financial-table"><table><thead><tr><th>Miesiąc</th><th>Waluta</th><th>Sprzedaż (liczba)</th><th>Przychód</th><th>Zakupy (liczba)</th><th>Koszty zakupów</th><th>Różnica</th></tr></thead><tbody>${result.monthly.map(r=>`<tr><td>${e(r.month)}</td><td>${e(r.currency)}</td><td>${r.sales.count}</td><td>${fmt(r.sales.amount,r.currency)}</td><td>${r.purchases.count}</td><td>${fmt(r.purchases.amount,r.currency)}</td><td class="${r.balance<0?'financial-negative':'financial-positive'}">${fmt(r.balance,r.currency)}</td></tr>`).join('')}</tbody></table></div></div>
 ${result.invalid?`<p class="notice">Pominięto ${result.invalid} dokumentów bez poprawnej kwoty lub waluty.</p>`:''}`;
}

export async function refreshFinancialArchive(api,months,progress,asOf=today()){
 const pastMonths=months.filter(month=>month<=asOf.slice(0,7));
 for(let offset=0;offset<pastMonths.length;offset+=3){
  const group=pastMonths.slice(offset,offset+3);
  const end=monthDates(group.at(-1)).to;
  const range={from:monthDates(group[0]).from,to:end<asOf?end:asOf};
  for(const kind of ['sales','purchases']){
   progress('KSeF: '+range.from+' – '+range.to+' · '+(kind==='sales'?'sprzedaż':'zakupy'));
   let ticket='';
   for(let page=0;page<40;page++){
    const result=await api.call({action:'ksef-list',kind,...range,dateType:'Issue',sort:'Asc',page,...(ticket?{ticket}:{})});
    if(result.invoices?.length)await api.storeKsefArchive(kind,result.invoices.map(metadata=>({metadata})));
    if(result.partial||result.isTruncated)throw Error('KSeF zwrócił niepełne dane dla okresu od '+range.from+'.');
    if(!result.hasMore)break;
    if(page===39)throw Error('Nie pobrano wszystkich stron od '+range.from+'.');
    ticket=result.ticket||'';
   }
  }
 }
}
