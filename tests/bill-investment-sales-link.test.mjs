import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
test('Bill routes its own KSeF sale through the atomic service endpoint and retains external and purchase paths',async()=>{
 const calls=[],source=await readFile(new URL('../bill/api.js',import.meta.url),'utf8'),session={access_token:'test',expires_at:4000000000,user:{id:'test-owner'}};
 const context=vm.createContext({console,AbortController,setTimeout,clearTimeout,localStorage:{getItem:()=>JSON.stringify(session),setItem(){},removeItem(){}},fetch:async(url,options)=>{calls.push({url,body:JSON.parse(options.body),authorization:options.headers.Authorization});return {ok:true,text:async()=>JSON.stringify({document:{id:'bill'},billInvoice:{id:'bill'}})};}});
 const module=new vm.SourceTextModule(source,{context});await module.link(()=>{});await module.evaluate();module.namespace.restoreSession();
 const result=await module.namespace.assignKsef({project:'p',number:'K1',kind:'sales',billId:'bill',xml:'client xml'});assert.equal(result.billInvoice.id,'bill');assert(calls[0].url.endsWith('/functions/v1/cleanfleet-bill'));assert.deepEqual(calls[0].body,{action:'robisie-sales-link',id:'bill',projectId:'p',number:'K1'});assert.equal(calls[0].authorization,'Bearer test');
 await module.namespace.assignKsef({project:'p',number:'K2',kind:'sales',xml:'external xml'});assert(calls[1].url.endsWith('/rs_assign_ksef'));assert.equal(calls[1].body.p_bill_id,null);
 await module.namespace.assignKsef({project:'p',number:'K3',kind:'purchases',xml:'purchase',entries:[],projectRevision:3});assert(calls[2].url.endsWith('/rs_allocate_ksef_purchase'));
});
