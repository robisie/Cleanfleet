import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceSettlement} from '../bill/invoice-settlement.js';
import {invoiceAmount} from '../bill/core.js';
import {receiptText} from '../supabase/functions/cleanfleet-bill/receipt.js';
import {bankProposals} from '../supabase/functions/_shared/bill-bank-match.js';

const payload=price=>({currency:'PLN',vatTreatment:'exempt',globalDiscount:'0',lines:[{name:'Usługa',qty:'1',unit:'szt.',price}]});
const original={id:'a',number:'A1/12/2026',status:'accepted',payload:payload('1000.00')};
const correction=(id,previous,before,after,status='accepted')=>({id,number:'K'+id+'/12/2026',status,payload:{...payload(after),correction:{originalId:previous, before:payload(before)}}});

test('multiple corrections form one debt; drafts and rejected corrections have no effect',()=>{
 const rows=[original,correction('b','a','1000.00','800.00'),correction('c','b','800.00','750.00'),correction('d','c','750.00','700.00','draft'),correction('e','c','750.00','650.00','rejected')];
 const balance=invoiceSettlement(original,rows,invoiceAmount);
 assert.equal(balance.total,75000);
 assert.deepEqual(balance.corrections.map(r=>r.id),['b','c']);
 const receipt=receiptText(original,{bank_cents:75000},undefined,balance);
 assert.equal(receipt.remaining,0);
 assert.match(receipt.text,/po korektach \(Kb\/12\/2026, Kc\/12\/2026\): 750,00\s*zł/);
 assert.doesNotMatch(receipt.text,/Do zapłaty pozostaje/);
 const proposal=bankProposals([{...original,totalCents:balance.total}],[{id:'payment',amount:75000,date:'2026-12-10',currency:'PLN',title:'A1/12/2026',sourceName:'bank'}]);
 assert.equal(proposal.matches.get('a').amountCents,75000);
});

test('partial payment mail reports corrected balance, including a custom template',()=>{
 const settlement=invoiceSettlement(original,[original,correction('b','a','1000.00','800.00')],invoiceAmount);
 const text=receiptText(original,{bank_cents:30000},{subject:'Zapłata {{numer}}',body:'Wpłynęło {{kwota}}.'},settlement);
 assert.equal(text.remaining,50000);
 assert.match(text.text,/Kwota należna po korektach.*800,00\s*zł/);
 assert.match(text.text,/Do zapłaty pozostaje 500,00\s*zł/);
});
