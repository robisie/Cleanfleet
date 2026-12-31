(function(){
'use strict';
// Every document workflow writes through the same owner-scoped bank importer.
async function sync(blob,name,{signal,period='',sourceHash=''}={}){
 if(!window.cfBackupBridge?.isAdmin())throw Error('Moduł dostępny dla administratora.');
 const client=window.cfBackupBridge.getClient(),auth=await client.auth.getSession();
 if(!auth.data.session)throw Error('Zaloguj się ponownie.');
 if(blob.size>20*1024*1024)throw Error('Wyciąg przekracza limit 20 MB.');
 const format=/\.csv$/i.test(name)?'csv':'pdf';
 const query=new URLSearchParams({action:'import-statement',name,format,period,sourceHash});
 const response=await fetch(CF_SUPABASE_URL+'/functions/v1/pack-bank-mail?'+query,{method:'POST',headers:{Authorization:'Bearer '+auth.data.session.access_token,apikey:CF_SUPABASE_KEY,'Content-Type':'application/octet-stream'},body:blob,signal,cache:'no-store'});
 const result=await response.json();
 if(!response.ok||!result.ok)throw Error(result.error||'Nie udało się uzupełnić finansów z wyciągu.');
 if(typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel('cf-bank-finance-sync');channel.postMessage({type:'updated'});channel.close();}
 return result;
}
async function hash(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');}
window.CFBankFinanceSync={sync,hash};
})();
