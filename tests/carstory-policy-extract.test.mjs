import test from 'node:test';
import assert from 'node:assert/strict';
import {extractPolicy} from '../supabase/functions/carstory-policy-read/policy-extract.mjs';

test('odczytuje polski okres ochrony, łączną składkę i raty bez brania dat za kwoty', () => {
  const parsed = extractPolicy([
    'Ubezpieczyciel: Przykładowe TU S.A.', 'Numer polisy: ABC/123',
    'Ubezpieczenie OC i AC', 'Okres ubezpieczenia: od 01.02.2027 do 31.01.2028',
    'Suma ubezpieczenia: 150 000 zł', 'Składka łączna: 1 500,00 zł',
    'Rata 1, termin płatności 10.02.2027, kwota 750,00 zł',
    'Rata 2, termin płatności 10.08.2027, kwota 750,00 zł',
    'Rata 2, termin płatności 10.08.2027, kwota 750,00 zł',
  ]);
  assert.equal(parsed.insurer, 'Przykładowe TU S.A.');
  assert.equal(parsed.policy_number, 'ABC/123');
  assert.equal(parsed.coverage, 'OC+AC');
  assert.equal(parsed.valid_from, '2027-02-01');
  assert.equal(parsed.valid_to, '2028-01-31');
  assert.equal(parsed.premium, '1500.00');
  assert.deepEqual(parsed.installments, [
    {due_date: '2027-02-10', amount: '750.00'}, {due_date: '2027-08-10', amount: '750.00'},
  ]);
});

test('nie zgaduje rat, jeśli PDF podaje tylko całą składkę', () => {
  const parsed = extractPolicy(['Polisa nr XYZ', 'Okres ochrony: 2027-01-01 – 2027-12-31',
    'Składka do zapłaty: 1200 PLN', 'OC']);
  assert.equal(parsed.premium, '1200.00');
  assert.deepEqual(parsed.installments, []);
  assert.ok(parsed.uncertain.some(note => note.includes('rat')));
});
