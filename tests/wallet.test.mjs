import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import * as C from '../app/robisie/core.js';import * as W from '../app/priv/wallet-core.js';import {seal,open,newSalt,keyFor} from '../app/priv/vault.js';
const require=createRequire(import.meta.url),P=require('../app/priv/engine.js'),today='2026-10-25';
function state(){return {version:1,rules:[],transactions:[],imports:[],cash:[{id:'cash',type:'income',amount:20000,description:'Gotówka',createdAt:'2026-10-01T10:00:00Z'}],wallet:{...W.defaults(),bank:100000,bankDate:today,robisieSelection:{'2026-10':['p']}},incomes:[]};}
function project(id='p',status='prace',endDate=''){const payload=C.newProject('Remont '+id,'Klient');payload.status=status;payload.endDate=endDate;payload.works=[{id:'w',qty:1,price:1000,included:true,done:true}];payload.receipts=[{id:'r',kind:'work',amount:300},{id:'materials',kind:'materials',amount:9999}];payload.purchases=[{id:'mat',amount:9999,charge:9999,paid:true}];return {id,payload};}
function data(){return {projects:[project()],earnings:[{id:'e',work_date:today,my_amount:500,total_amount:600,employee_amount:100,employee_paid:false}],washes:[{id:'wash',plate:'TEST',company_id:'c',order_due_date:'2026-10-28',cost:200,currency:'PLN'}],companies:[{id:'c',short_name:'TVM'}],rules:[{contractor:'TVM',employee_percent:30}]};}
test('completed monthly earnings plus cash form the base; employee shares are subtracted once',()=>{const s=state();s.wallet.plans['project:p']={employee:20000};s.wallet.expenses=[{id:'expense',date:today,name:'Opłata',amount:15000,paid:false}];const a=W.summary(data(),s,P,today);assert.equal(a.cash,20000);assert.equal(a.gross,70000);assert.equal(a.available,70000);assert.equal(a.base,55000);assert.equal(a.robisie.net,70000);assert.equal(a.cleanfleet.net,14000);assert.equal(a.withCF,69000);assert.equal(a.withAll,139000);assert(a.allKnown);});
test('only in-progress projects enter forecast: missing finish dates use current month, explicit months are respected',()=>{const d=data();d.projects=[project('now'),project('oct','prace','2026-10-31'),project('nov','prace','2026-11-01'),project('old','prace','2026-09-30'),...['zakonczona','oferta','przygotowanie','odbior'].map(status=>project(status,status))];assert.deepEqual(W.forecast(d,state(),today).robisie.rows.map(r=>r.id),['now','oct']);});
test('material purchases and advances never change labour forecast or available cash',()=>{const d=data(),s=state();s.wallet.plans['project:p']={employee:0};const a=W.summary(d,s,P,today);d.projects[0].payload.purchases=[];d.projects[0].payload.receipts=d.projects[0].payload.receipts.filter(r=>r.kind==='work');const b=W.summary(d,s,P,today);assert.equal(a.robisie.net,b.robisie.net);assert.equal(a.available,b.available);});
test('account snapshot is optional and selected Robisie does not require employee estimates',()=>{const s=state();s.wallet.bank=null;const a=W.summary(data(),s,P,today);assert.equal(a.available,70000);assert(a.baseKnown);assert(a.allKnown);assert.equal(a.robisie.unknown,0);assert.equal(a.robisie.net,70000);});
test('recorded worker costs are deducted in employees rather than in the selected Robisie proposal',()=>{const d=data(),s=state();d.earnings[0].source_robisie_project_id='p';s.wallet.plans['project:p']={employee:20000};const a=W.summary(d,s,P,today);assert.equal(a.workerDue,10000);assert.equal(a.employeeTotal,10000);assert.equal(a.robisie.net,70000);assert.equal(a.available+a.robisie.net,80000);});
test('prepaid Robisie has no remaining labour; CleanFleet retains its own employee split',()=>{const d=data(),s=state();d.projects[0].payload.receipts[0].amount=1000;s.wallet.plans['project:p']={employee:10000};d.washes[0].paid=true;const f=W.forecast(d,s,today);assert.equal(f.robisie.net,0);assert.equal(f.cleanfleet.net,-6000);});
test('planned washes exclude completed, undated, other-month, and already-linked earnings',()=>{const d=data();d.washes=[...d.washes,{...d.washes[0],id:'done',wash_date:today},{...d.washes[0],id:'approved',approved:true},{...d.washes[0],id:'undated',order_due_date:null},{...d.washes[0],id:'next',order_due_date:'2026-11-01'},{...d.washes[0],id:'linked'}];d.earnings.push({source_wash_record_id:'linked',employee_amount:0,employee_paid:true});assert.equal(W.forecast(d,state(),today).cleanfleet.rows.length,1);});
test('unknown wash price and split remain unknown; saved override can explicitly supply both',()=>{const d=data(),s=state();d.washes[0].cost=0;d.rules=[];assert.equal(W.forecast(d,s,today).cleanfleet.unknown,1);s.wallet.plans['wash:wash']={gross:10000,percent:25};assert.equal(W.forecast(d,s,today).cleanfleet.net,7500);});
test('EUR uses frozen paid PLN or current quote and never adds raw EUR as PLN',()=>{const d=data(),s=state();d.washes[0].currency='EUR';assert.equal(W.forecast(d,s,today).cleanfleet.unknown,1);d.rate={rate:4};assert.equal(W.forecast(d,s,today).cleanfleet.net,56000);d.earnings=[{source_wash_record_id:'old',employee_amount:30,total_amount:100,my_amount:70,employee_paid:false}];d.linkedWashes=[{id:'old',cost:100,currency:'EUR',paid:true,wash_date:today,pln_rate:4.1,pln_amount:410}];assert.equal(W.forecast(d,s,today).workerDue,12300);});
test('monthly costs honor month offsets and exclusions but ignore partial or full payments',()=>{const s=state();s.rules=[{id:'r',name:'Netflix',recipient:'Netflix',currency:'PLN',expected:5000,day:12,start:'2026-01',offset:-1}];s.transactions=[{id:'t',date:'2026-10-10',amount:2000,currency:'PLN',assignment:'r',month:'2026-09'}];let rows=W.expenses(s,P,today);assert.equal(rows[0].amount,5000);s.transactions[0].amount=5000;assert.equal(W.expenses(s,P,today)[0].amount,5000);s.wallet.excludedRules=['r'];assert.equal(W.expenses(s,P,today).length,0);s.wallet.expenses=[{id:'manual',date:today,name:'Manual',amount:1000,paid:true}];assert.equal(W.expenses(s,P,today)[0].amount,1000);});
test('unknown or foreign recurring payments block complete forecasts instead of silently using zero',()=>{const s=state();s.rules=[{id:'r',name:'Variable',currency:'PLN',expected:null,day:28,start:'2026-01',offset:0}];assert(W.expenses(s,P,today)[0].unknown);assert(!W.summary({projects:[],earnings:[],washes:[]},s,P,today).baseKnown);});
test('wallet amounts validate safely and survive the existing encrypted backup',async()=>{const s=state();s.wallet.expenses=[{id:'expense',name:'Test expense',date:today,amount:1234,paid:false}];assert.equal(W.inputCents('1 234,56'),123456);assert.equal(W.inputCents('0'),0);for(const v of ['-1','1e3','1,234','Infinity'])assert.throws(()=>W.inputCents(v));assert.throws(()=>W.validateWallet({...s.wallet,bank:1.5}));const salt=newSalt(),key=await keyFor('test-wallet-only',salt),encrypted=await seal(s,key,salt);assert(!JSON.stringify(encrypted).includes('Test expense'));assert.deepEqual(W.validateWallet((await open(encrypted,key)).wallet),s.wallet);});

test('account snapshot stays informational and never duplicates completed earnings',()=>{const s=state();s.wallet.bank=W.bankCents('-123,45');s.cash=[];const a=W.summary({projects:[],earnings:[],washes:[]},s,P,today);assert.equal(a.bank,-12345);assert.equal(a.available,0);assert.equal(a.base,0);assert(a.baseKnown);});

test('completed washes and completed Robisie from this month contribute net exactly once',()=>{
 const s=state(),p=project('closed','zakonczona');p.payload.handover={date:'2026-10-20',accepted:true};const wash={id:'done',company_id:'c',plate:'DONE',wash_date:'2026-10-21',cost:200,currency:'PLN'};
 const d={...data(),projects:[p],completedWashes:[wash],linkedWashes:[wash],earnings:[{id:'project-e',source_robisie_project_id:'closed',work_date:'2026-10-20',total_amount:1000,my_amount:700,employee_amount:300,employee_paid:false},{id:'wash-e',source_wash_record_id:'done',work_date:'2026-10-21',total_amount:200,my_amount:140,employee_amount:60,employee_paid:false}]};
 const a=W.summary(d,s,P,today);assert.equal(a.done.robisie,70000);assert.equal(a.done.cleanfleet,14000);assert.equal(a.done.rows.length,2);assert.equal(a.done.priorWorkerDue,0);assert.equal(a.available,104000);assert(a.availableKnown);assert.equal(a.robisie.rows.length,0);
 d.completedWashes.push(wash);assert.equal(W.summary(d,s,P,today).available,104000);
});
test('performed washes not yet in earnings use actual price and contractor split; projects need confirmed employee cost',()=>{
 const s=state(),p=project('closed','zakonczona');p.payload.handover={date:'2026-10-20'};
 const d={...data(),projects:[p],earnings:[],completedWashes:[{id:'done',company_id:'c',plate:'DONE',wash_date:'2026-10-20',cost:200,currency:'PLN'}]};let a=W.summary(d,s,P,today);assert.equal(a.done.cleanfleet,14000);assert.equal(a.done.unknown,1);assert(!a.availableKnown);s.wallet.plans['actual-project:closed']={employee:25000};a=W.summary(d,s,P,today);assert.equal(a.done.robisie,75000);assert.equal(a.available,109000);assert(a.availableKnown);
 // Arbitrarily large material costs and receipts never increase completed earnings.
 p.payload.purchases[0].charge=999999;assert.equal(W.summary(d,s,P,today).done.robisie,75000);
});
test('completed earnings respect actual completion month, exclude active/future work and disclose missing dates',()=>{
 const p=project('closed','zakonczona');p.payload.handover={date:'2026-09-30'};const undated=project('no-date','zakonczona'),s=state();const d={...data(),projects:[p,undated,project()],earnings:[],completedWashes:[{id:'old',wash_date:'2026-09-01',cost:200},{id:'future',wash_date:'2026-10-31',cost:200}]};const a=W.summary(d,s,P,today);assert.equal(a.done.rows.length,0);assert.deepEqual(a.done.undated,['no-date']);assert.equal(a.available,20000);
});
test('saved earnings do not bring an earlier-month wash into the current completed total',()=>{
 const d={projects:[],earnings:[{id:'e',source_wash_record_id:'old',work_date:today,my_amount:100,employee_amount:0,total_amount:100}],linkedWashes:[{id:'old',wash_date:'2026-09-30',cost:100,currency:'PLN'}]};assert.equal(W.realized(d,state(),today).total,0);
});

test('completed earnings group by source and manual contractor with consistent totals and missing splits',()=>{
 const s=state(),p=project('closed','zakonczona');p.payload.handover={date:today};s.wallet.plans['actual-project:closed']={employee:0};
 const d={projects:[p],completedWashes:[{id:'w',company_id:'c',wash_date:today,cost:100,currency:'PLN'}],companies:[{id:'c',short_name:'TVM'}],rules:[{contractor:'TVM',employee_percent:20}],earnings:[{id:'a',contractor:'Browar',description:'Sprzątanie',work_date:today,total_amount:100,my_amount:80,employee_amount:20},{id:'b',contractor:'browar',description:'Mycie',work_date:today,total_amount:50,my_amount:40,employee_amount:10},{id:'c',contractor:'Inny',work_date:today,total_amount:50,my_amount:null,employee_amount:null}]};
 const done=W.realized(d,s,today),groups=W.completedGroups(done.rows);assert.deepEqual(groups.map(g=>g.name),['Robisię','CleanFleet','Browar','Inny']);assert.equal(groups[2].rows.length,2);assert.equal(groups[2].net,12000);assert.equal(groups[3].unknown,1);assert.equal(groups.reduce((n,g)=>n+g.net,0),done.total);
});

test('eight wallet cards reconcile gross earnings, cash, full costs and employees exactly once',()=>{
 const s=state(),d=data();s.wallet.plans['project:p']={employee:20000};s.wallet.expenses=[{id:'cost',date:today,name:'Cost',amount:15000,paid:true}];
 const a=W.summary(d,s,P,today);assert.equal(a.earnedGross,60000);assert.equal(a.employeeTotal,10000);assert(a.earnedKnown&&a.employeeKnown);assert.equal(a.base,a.earnedGross+a.cash-a.expenseTotal-a.employeeTotal);assert.equal(a.base,55000);assert.equal(a.withCF,69000);assert.equal(a.withRobisie,125000);assert.equal(a.withAll,139000);
 // Earlier-month outstanding wages do not belong to the current monthly result.
 d.earnings.push({id:'old',work_date:'2026-09-30',total_amount:30,my_amount:10,employee_amount:20,employee_paid:false});
 const b=W.summary(d,s,P,today);assert.equal(b.earnedGross,60000);assert.equal(b.employeeTotal,10000);assert.equal(b.base,55000);assert.equal(b.withAll,139000);
 d.earnings[0].employee_amount=null;const c=W.summary(d,s,P,today);assert(c.earnedKnown);assert(!c.employeeKnown);assert(!c.baseKnown);assert(!c.allKnown);
});

test('Robisie proposals are opt-in per month; only eligible selected labour changes forecasts',()=>{
 const s=state(),d=data();s.wallet=W.defaults();d.projects=[project('p'),project('q'),project('closed','zakonczona'),project('later','prace','2026-11-05')];
 let f=W.forecast(d,s,today);assert.equal(f.robisie.rows.length,2);assert.equal(f.robisie.selectedCount,0);assert.equal(f.robisie.net,0);assert.equal(f.robisie.unknown,0);assert(f.robisie.rows.every(r=>!r.selected));
 s.wallet.robisieSelection={'2026-10':['p','closed','later','missing']};f=W.forecast(d,s,today);assert.equal(f.robisie.selectedCount,1);assert.equal(f.robisie.net,70000);
 s.wallet.plans['project:p']={employee:999999};assert.equal(W.forecast(d,s,today).robisie.net,70000);
 const base=W.summary(d,s,P,today);s.wallet.robisieSelection['2026-10']=[];const off=W.summary(d,s,P,today);assert.equal(base.withRobisie-off.withRobisie,70000);assert.equal(base.withAll-off.withAll,70000);assert.equal(base.base,off.base);assert.equal(base.withCF,off.withCF);assert.equal(base.employeeTotal,off.employeeTotal);
 s.wallet.robisieSelection['2026-10']=['p'];f=W.forecast(d,s,'2026-11-01');assert.equal(f.robisie.net,0);assert.equal(f.robisie.selectedCount,0);
});
test('monthly Robisie selection validates and survives encrypted save without changing projects',async()=>{
 const s=state();for(const value of [[],null,{'2026-13':['p']},{'2026-10':'p'},{'2026-10':[1]},{'2026-10':['p','p']}])assert.throws(()=>W.validateWallet({...s.wallet,robisieSelection:value}));
 const legacy={...W.defaults()};delete legacy.robisieSelection;assert.equal(W.validateWallet(legacy),legacy);
 const salt=newSalt(),key=await keyFor('selection-test',salt),encoded=await seal(s,key,salt),restored=await open(encoded,key);assert.deepEqual(restored.wallet.robisieSelection,{'2026-10':['p']});
});

test('employee card and popup exclude previous, future and undated wages, including misleading linked entry dates',()=>{
 const s=state(),d={projects:[project('active')],completedWashes:[],linkedWashes:[{id:'old-wash',wash_date:'2026-09-30',cost:100,currency:'PLN'}],earnings:[
 {id:'current',work_date:today,contractor:'Browar',total_amount:100,my_amount:60,employee_amount:40,employee_name:'Tata',employee_paid:false},
 {id:'old',work_date:'2026-09-30',total_amount:100,my_amount:50,employee_amount:50,employee_name:'Tata',employee_paid:false},
 {id:'future',work_date:'2026-11-01',total_amount:100,my_amount:50,employee_amount:50,employee_name:'Tata',employee_paid:false},
 {id:'missing',work_date:null,total_amount:100,my_amount:null,employee_amount:null,employee_name:'Tata',employee_paid:false},
 {id:'linked',source_wash_record_id:'old-wash',work_date:today,total_amount:100,my_amount:50,employee_amount:50,employee_name:'Tata',employee_paid:false},
 {id:'extra',source_robisie_project_id:'active',work_date:today,total_amount:100,my_amount:70,employee_amount:30,employee_name:'Melania',employee_paid:false}
 ]};const result=W.summary(d,s,P,today),groups=W.employeeBreakdown(result.done);
 assert.equal(result.employeeTotal,7000);assert(result.employeeKnown);assert.equal(groups.find(r=>r.name==='Tata').amount,4000);assert.equal(groups.find(r=>r.name==='Melania').amount,3000);assert(groups.flatMap(g=>g.rows).every(r=>r.date.startsWith('2026-10')));assert.equal(result.done.priorWorkerDue,3000);assert.equal(result.workerDue,7000);
});

test('assigned earning month moves completed project revenue to that period',()=>{
 const p=project('closed','zakonczona');p.payload.handover={date:'2026-10-20'};
 const d={projects:[p],earnings:[{id:'e',source_robisie_project_id:'closed',work_date:'2026-09-01',total_amount:1000,my_amount:700,employee_amount:300,employee_paid:false}]};
 assert.equal(W.realized(d,state(),'2026-10-25').total,0);
 assert.equal(W.realized(d,state(),'2026-09-25').total,70000);
});
