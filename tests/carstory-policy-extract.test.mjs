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

test('odczytuje polisę PZU z danymi w sąsiednich kolumnach i harmonogramem w dwóch kolumnach', () => {
  const parsed = extractPolicy([
    'Polisa ubezpieczenia', 'PZU Auto', 'Dane polisy Ubezpieczający Właściciel pojazdu',
    'numer polisy: 1234567890 PRZYKŁADOWA SPÓŁKA PRZYKŁADOWA SPÓŁKA',
    'okres ubezpieczenia: ODPOWIEDZIALNOŚCIĄ ODPOWIEDZIALNOŚCIĄ',
    '16.03.2027 r. – 24.02.2028 r. REGON: 000000000 REGON: 000000000',
    'Płatności Harmonogram płatności',
    'odbiorca: PZU SA 25.03.2027 r. – 67,80 zł 25.09.2027 r. – 108,72 zł',
    'adres: Warszawa 27.04.2027 r. – 108,72 zł 26.10.2027 r. – 108,72 zł',
    'nr rachunku: 78 1240 6960 25.05.2027 r. – 108,72 zł 25.11.2027 r. – 108,72 zł',
    'tytuł przelewu: Polisa nr 1234567890 25.06.2027 r. – 108,72 zł 28.12.2027 r. – 108,72 zł',
    'kwota: 1 196,00 zł 27.07.2027 r. – 108,72 zł 25.01.2028 r. – 108,72 zł',
    'płatność: 11 rat 25.08.2027 r. – 108,72 zł',
    'Jak się z nami skontaktować',
    'Powszechny Zakład Ubezpieczeń Spółka Akcyjna, Sąd Rejonowy',
    'PZU Auto OC to ubezpieczenie odpowiedzialności cywilnej posiadaczy pojazdów',
    'Składka łączna 1 196,00 zł',
  ]);
  assert.equal(parsed.insurer, 'PZU SA');
  assert.equal(parsed.policy_number, '1234567890');
  assert.equal(parsed.coverage, 'OC');
  assert.equal(parsed.valid_from, '2027-03-16');
  assert.equal(parsed.valid_to, '2028-02-24');
  assert.equal(parsed.premium, '1196.00');
  assert.equal(parsed.installments.length, 11);
  assert.deepEqual(parsed.installments[0], {due_date: '2027-03-25', amount: '67.80'});
  assert.deepEqual(parsed.installments.at(-1), {due_date: '2028-01-25', amount: '108.72'});
  assert.ok(parsed.uncertain.some(note => note.includes('suma odczytanych rat')));
});
