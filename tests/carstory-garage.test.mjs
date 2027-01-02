import assert from 'node:assert/strict';
import test from 'node:test';
import {garageDue, garageCosts} from '../carstory/garage-model.mjs';

const vehicle = 'car-1';
const data = {
  vehicles: [{id:vehicle,name:'Auto testowe'}],
  entries: [{vehicleId:vehicle,date:'2027-01-01',odometer:51500,cents:10000}],
  services: [{id:'s1',vehicle_id:vehicle,title:'Olej',performed_on:'2026-01-01',cents:50000,
    next_due_date:'2027-01-20',next_due_odometer:52000,remind_days:14,next_done_on:null}],
  policies: [{id:'p1',vehicle_id:vehicle,insurer:'Test',coverage:'OC',valid_from:'2027-01-01',
    valid_to:'2027-02-01',premium_cents:80000,remind_days:30}],
  installments: [{id:'i1',policy_id:'p1',due_date:'2027-01-09',cents:40000,paid_on:null,remind_days:7}],
};

test('serwis przypomina po przebiegu, rata po dacie, bez utożsamiania ich z zapłatą', () => {
  const tasks = garageDue(data, '2027-01-02');
  assert.equal(tasks.length, 3);
  assert.equal(tasks.find(item => item.id === 's1').kmLeft, 500);
  assert.equal(tasks.find(item => item.id === 's1').urgent, true);
  assert.equal(tasks.find(item => item.id === 'i1').urgent, true);
  assert.equal(tasks.find(item => item.id === 'p1').urgent, true);
  assert.equal(garageDue({...data, installments:[{...data.installments[0], paid_on:'2027-01-02'}],
    services:[{...data.services[0], next_done_on:'2027-01-02'}]}, '2027-01-02').length, 1);
});

test('odnowiona polisa ukrywa stary termin, ale historia i koszty pozostają', () => {
  const renewed = {...data.policies[0],id:'p2',valid_from:'2027-02-02',valid_to:'2028-02-01'};
  const policies = [...data.policies,renewed];
  assert.equal(garageDue({...data,policies}, '2027-01-02').some(item=>item.id==='p1'), false);
  assert.equal(garageCosts(data,'2027',vehicle).total, 90000);
  assert.equal(garageCosts(data,'2026',vehicle).total, 50000);
});
