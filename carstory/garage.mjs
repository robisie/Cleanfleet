import {decimal, localDate} from './model.mjs';
import {garageCosts, garageDue} from './garage-model.mjs';

const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('pl-PL', {style: 'currency', currency: 'PLN'});
const dateText = value => value ? value.split('-').reverse().join('.') : '—';
const field = (form, key) => form.elements.namedItem(key);
const label = (tag, text, className = '') => {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
};
const button = (text, action, className = 'secondary') => {
  const node = document.createElement('button'); node.type = 'button'; node.className = className;
  node.textContent = text; node.onclick = action; return node;
};
const validateMoney = (value, required = false) => {
  if (!value.trim() && !required) return 0;
  const amount = decimal(value, 2);
  if (!Number.isFinite(amount) || amount > 9999999.99) throw Error('Wpisz poprawną kwotę w złotych.');
  return Math.round(amount * 100);
};
const odometer = input => input.value === '' ? null : input.valueAsNumber;

export function mountGarage({getData, getStorage, write, onNavigate}) {
  const forms = {service: $('serviceForm'), policy: $('policyForm'), installment: $('installmentForm'), document: $('documentForm')};
  const popups = {service: $('serviceDialog'), policy: $('policyDialog'), installment: $('installmentDialog'), document: $('documentDialog')};
  let selectedVehicle = '', editing = null, draftId = null;
  let importFile = null, importDocumentId = null;
  const methodDialog = $('policyMethodDialog');
  const methodForm = $('policyMethodForm');
  const methodFile = field(methodForm, 'file');
  const passwordInput = field(methodForm, 'password');
  const passwordBox = $('policyPasswordBox');
  const installmentRows = $('policyInstallmentRows');
  function addImportInstallment(row = {}) {
    const wrapper = label('div', '', 'import-installment');
    wrapper.dataset.id = crypto.randomUUID();
    const dateLabel = label('label', 'Termin płatności');
    const dateInput = document.createElement('input'); dateInput.type = 'date'; dateInput.value = row.due_date || '';
    const moneyLabel = label('label', 'Kwota (zł)');
    const moneyInput = document.createElement('input'); moneyInput.inputMode = 'decimal'; moneyInput.value = row.amount || '';
    dateLabel.append(dateInput); moneyLabel.append(moneyInput);
    wrapper.append(dateLabel, moneyLabel, button('Usuń ratę', () => wrapper.remove()));
    installmentRows.append(wrapper);
  }
  $('policyAddInstallment').onclick = () => addImportInstallment();
  function resetImport() {
    importFile = null; importDocumentId = null;
    installmentRows.replaceChildren();
    $('policyImportInfo').hidden = true; $('policyImportInstallments').hidden = true;
  }
  function choosePolicyMethod() {
    resetImport(); methodForm.reset(); passwordBox.hidden = true;
    methodDialog.querySelector('[role=status]').textContent = '';
    methodDialog.showModal();
  }
  methodDialog.addEventListener('close', () => { passwordInput.value = ''; });
  $('policyManual').onclick = () => {
    const file = methodFile.files[0];
    if (file && (file.size > 8388608 || !/\.pdf$/i.test(file.name))) {
      methodDialog.querySelector('[role=status]').textContent = 'Wybierz PDF do 8 MB albo usuń plik.'; return;
    }
    methodDialog.close(); open('policy');
    if (file) {
      importFile = file; importDocumentId = crypto.randomUUID();
      $('policyImportInfo').hidden = false;
      $('policyImportInfo').querySelector('span').textContent = 'Wpisz dane ręcznie. Oryginał PDF zostanie dołączony do polisy.';
      $('policyImportInstallments').hidden = false;
    }
  };
  $('policyImportClear').onclick = () => { popups.policy.close(); choosePolicyMethod(); };
  async function readPdf(file, password = '') {
    if (!file) return;
    const message = methodDialog.querySelector('[role=status]');
    if (file.size > 8388608 || !/\.pdf$/i.test(file.name)) {
      message.textContent = 'Wybierz PDF do 8 MB.'; return;
    }
    methodFile.disabled = true; $('policyManual').disabled = true; $('policyPasswordRead').disabled = true;
    message.textContent = 'Odczytuję polisę, to może potrwać kilkadziesiąt sekund…';
    try {
      const parsed = await getStorage().readPolicyPdf(file, password);
      if (!methodDialog.open) return;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.installments) || !Array.isArray(parsed.uncertain))
        throw Error('Czytnik nie zwrócił danych polisy. Spróbuj ponownie albo dołącz PDF i uzupełnij pola ręcznie.');
      const recognized = ['insurer','policy_number','valid_from','valid_to','premium'].filter(key => parsed[key]).length;
      if (recognized < 2)
        throw Error('PDF otwarto, ale nie rozpoznano danych polisy. Spróbuj ponownie albo wybierz „Wpisz ręcznie” — plik pozostanie dołączony.');
      methodDialog.close();
      open('policy');
      importFile = file; importDocumentId = crypto.randomUUID();
      $('policyImportInfo').hidden = false;
      $('policyImportInfo').querySelector('span').textContent = 'Sprawdź wszystkie pola przed zapisem. Oryginał zostanie dołączony do polisy.';
      $('policyImportInstallments').hidden = false;
      const f = forms.policy;
      for (const key of ['insurer','policy_number','coverage','valid_from','valid_to','contact'])
        field(f, key).value = parsed[key] || (key === 'coverage' ? 'INNE' : '');
      field(f, 'premium').value = parsed.premium || '';
      for (const row of parsed.installments) addImportInstallment(row);
      $('policyTitle').textContent = 'Sprawdź dane odczytane z PDF';
      popups.policy.querySelector('[role=status]').textContent = parsed.uncertain.length
        ? 'Sprawdź szczególnie: ' + parsed.uncertain.join('; ') : 'Sprawdź numery, daty, składkę i raty przed zapisaniem.';
    } catch (error) {
      const target = methodDialog.open ? message : popups.policy.querySelector('[role=status]');
      target.textContent = error.message || 'Nie udało się odczytać PDF.';
      if (['PASSWORD_REQUIRED','INVALID_PASSWORD'].includes(error.code)) {
        passwordBox.hidden = false;
        passwordInput.focus();
        if (error.code === 'INVALID_PASSWORD') passwordInput.select();
      }
    } finally { methodFile.disabled = false; $('policyManual').disabled = false; $('policyPasswordRead').disabled = false; }
  }
  methodFile.onchange = () => {
    passwordInput.value = ''; passwordBox.hidden = true;
    void readPdf(methodFile.files[0]);
  };
  methodForm.onsubmit = event => {
    event.preventDefault();
    if (!passwordInput.value || !methodFile.files[0]) return;
    void readPdf(methodFile.files[0], passwordInput.value);
  };
  const data = () => getData();
  const reportError = (kind, error) => {
    popups[kind].querySelector('[role=status]').textContent = error.message || 'Sprawdź dane formularza.';
  };
  const open = (kind, row = null, preset = {}) => {
    const form = forms[kind]; form.reset(); editing = row; draftId = row?.id ?? crypto.randomUUID();
    popups[kind].querySelector('[role=status]').textContent = '';
    if (kind === 'service' || kind === 'policy' || kind === 'document') {
      field(form, 'vehicle_id').replaceChildren(new Option('Wybierz auto', ''),
        ...data().vehicles.map(car => new Option(car.name, car.id)));
      field(form, 'vehicle_id').value = row?.vehicle_id ?? preset.vehicleId ?? selectedVehicle;
      if (row && kind !== 'document') field(form, 'vehicle_id').disabled = true;
      else field(form, 'vehicle_id').disabled = false;
    }
    if (kind === 'service') {
      field(form, 'performed_on').value = row?.performed_on ?? localDate();
      for (const key of ['kind','title','provider','notes','next_due_date']) field(form, key).value = row?.[key] ?? (key === 'kind' ? 'service' : '');
      field(form, 'odometer').value = row?.odometer ?? '';
      field(form, 'next_due_odometer').value = row?.next_due_odometer ?? '';
      field(form, 'amount').value = row ? String(row.cents / 100).replace('.', ',') : '';
      field(form, 'remind_days').value = row?.remind_days ?? 14;
      $('serviceTitle').textContent = row ? 'Edytuj serwis / przegląd' : 'Dodaj serwis lub przegląd';
    }
    if (kind === 'policy') {
      resetImport();
      for (const key of ['insurer','policy_number','coverage','valid_from','valid_to','contact','notes'])
        field(form, key).value = row?.[key] ?? (key === 'coverage' ? 'OC' : '');
      field(form, 'premium').value = row ? String(row.premium_cents / 100).replace('.', ',') : '';
      field(form, 'remind_days').value = row?.remind_days ?? 30;
      $('policyTitle').textContent = row ? 'Edytuj polisę' : 'Dodaj polisę';
    }
    if (kind === 'installment') {
      field(form, 'policy_id').replaceChildren(new Option('Wybierz polisę', ''), ...data().policies
        .filter(policy => !selectedVehicle || policy.vehicle_id === selectedVehicle || policy.id === row?.policy_id)
        .map(policy => new Option(`${data().vehicles.find(car => car.id === policy.vehicle_id)?.name} · ${policy.coverage} · ${policy.insurer}`, policy.id)));
      field(form, 'policy_id').value = row?.policy_id ?? preset.policyId ?? '';
      field(form, 'policy_id').disabled = !!row;
      field(form, 'due_date').value = row?.due_date ?? '';
      field(form, 'amount').value = row ? String(row.cents / 100).replace('.', ',') : '';
      field(form, 'paid_on').value = row?.paid_on ?? '';
      field(form, 'remind_days').value = row?.remind_days ?? 7;
      $('installmentTitle').textContent = row ? 'Edytuj ratę' : 'Dodaj ratę polisy';
    }
    if (kind === 'document') updateRelated(preset.related);
    popups[kind].showModal();
  };
  function updateRelated(selected = '') {
    const car = field(forms.document, 'vehicle_id').value;
    const choices = [new Option('Ogólny dokument auta', '')];
    for (const row of data().services.filter(item => item.vehicle_id === car))
      choices.push(new Option(`Serwis · ${dateText(row.performed_on)} · ${row.title}`, 'service:' + row.id));
    for (const row of data().policies.filter(item => item.vehicle_id === car))
      choices.push(new Option(`Polisa · ${row.coverage} · ${row.insurer}`, 'policy:' + row.id));
    field(forms.document, 'related').replaceChildren(...choices);
    field(forms.document, 'related').value = selected;
  }
  field(forms.document, 'vehicle_id').onchange = () => updateRelated();

  function applySaved(collection, row) {
    data()[collection] = [...data()[collection].filter(item => item.id !== row.id), row];
    draftId = null; editing = null;
    Object.values(popups).find(popup => popup.open)?.close();
    render();
  }
  function writeForm(kind, values, method, collection) {
    void write(async storage => {
      const saved = await storage[method](values, editing);
      return () => applySaved(collection, saved);
    });
  }
  forms.service.onsubmit = event => {
    event.preventDefault(); const f = forms.service;
    try {
      const performed_on = field(f, 'performed_on').value;
      const next_due_date = field(f, 'next_due_date').value || null;
      if (performed_on > localDate()) throw Error('Data wykonania nie może być w przyszłości.');
      if (next_due_date && next_due_date <= performed_on) throw Error('Następny termin musi być po wykonaniu prac.');
      const reading = odometer(field(f, 'odometer'));
      const next = odometer(field(f, 'next_due_odometer'));
      if (reading != null && next != null && next <= reading) throw Error('Następny przebieg musi być większy.');
      writeForm('service', {id: draftId, vehicle_id: editing?.vehicle_id ?? field(f, 'vehicle_id').value,
        kind: field(f, 'kind').value, title: field(f, 'title').value.trim(), performed_on,
        odometer: reading, cents: validateMoney(field(f, 'amount').value),
        provider: field(f, 'provider').value.trim(), notes: field(f, 'notes').value.trim(),
        next_due_date, next_due_odometer: next,
        next_done_on: editing?.next_due_date === next_due_date && editing?.next_due_odometer === next
          ? editing?.next_done_on ?? null : null,
        remind_days: Number(field(f, 'remind_days').value)}, 'saveService', 'services');
    } catch (error) { reportError('service', error); }
  };
  forms.policy.onsubmit = event => {
    event.preventDefault(); const f = forms.policy;
    try {
      if (field(f, 'valid_to').value < field(f, 'valid_from').value) throw Error('Koniec polisy musi przypadać po jej początku.');
      const values = {id: draftId, vehicle_id: editing?.vehicle_id ?? field(f, 'vehicle_id').value,
        insurer: field(f, 'insurer').value.trim(), policy_number: field(f, 'policy_number').value.trim(),
        coverage: field(f, 'coverage').value, valid_from: field(f, 'valid_from').value,
        valid_to: field(f, 'valid_to').value, premium_cents: validateMoney(field(f, 'premium').value),
        contact: field(f, 'contact').value.trim(), notes: field(f, 'notes').value.trim(),
        remind_days: Number(field(f, 'remind_days').value)};
      const payments = importFile ? [...installmentRows.children].map((row, index) => {
        const [date, amount] = row.querySelectorAll('input');
        if (!date.value) throw Error(`Rata ${index + 1}: wpisz termin albo usuń pusty wiersz.`);
        return {id: row.dataset.id, policy_id: draftId, due_date: date.value,
          cents: validateMoney(amount.value, true), paid_on: null, remind_days: 7};
      }) : [];
      if (!importFile) return writeForm('policy', values, 'savePolicy', 'policies');
      const file = importFile, documentId = importDocumentId;
      void write(async storage => {
        const saved = await storage.savePolicy(values);
        const document = await storage.addDocument({vehicleId: saved.vehicle_id, policyId: saved.id,
          file, id: documentId});
        const savedPayments = [];
        for (const payment of payments) savedPayments.push(await storage.saveInstallment(payment));
        return () => {
          data().documents = [...data().documents.filter(row => row.id !== document.id), document];
          for (const payment of savedPayments) data().installments = [...data().installments.filter(row => row.id !== payment.id), payment];
          resetImport(); applySaved('policies', saved);
        };
      });
    } catch (error) { reportError('policy', error); }
  };
  forms.installment.onsubmit = event => {
    event.preventDefault(); const f = forms.installment;
    try {
      writeForm('installment', {id: draftId, policy_id: editing?.policy_id ?? field(f, 'policy_id').value,
        due_date: field(f, 'due_date').value, cents: validateMoney(field(f, 'amount').value, true),
        paid_on: field(f, 'paid_on').value || null, remind_days: Number(field(f, 'remind_days').value)},
      'saveInstallment', 'installments');
    } catch (error) { reportError('installment', error); }
  };
  forms.document.onsubmit = event => {
    event.preventDefault(); const f = forms.document;
    const file = field(f, 'file').files[0];
    if (!file || file.size > 10485760 || !['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type))
      return reportError('document', Error('Wybierz PDF lub zdjęcie do 10 MB.'));
    const [type, id] = field(f, 'related').value.split(':');
    const payload = {vehicleId: field(f, 'vehicle_id').value,
      serviceId: type === 'service' ? id : null, policyId: type === 'policy' ? id : null, file};
    void write(async storage => {
      const saved = await storage.addDocument(payload);
      return () => { data().documents.push(saved); f.reset(); popups.document.close(); render(); };
    });
  };

  function remove(kind, row, collection, method) {
    if ((collection === 'services' && docsFor('service', row.id).length) ||
        (collection === 'policies' && docsFor('policy', row.id).length)) {
      alert('Najpierw usuń dokumenty przypięte do tego wpisu.'); return;
    }
    if (!confirm(`Usunąć ${kind}? ${collection === 'policies' ? 'Raty i dokumenty tej polisy również zostaną usunięte.' : collection === 'services' ? 'Dokumenty tego wpisu również zostaną usunięte.' : ''}`)) return;
    void write(async storage => {
      await storage[method](row);
      return () => { data()[collection] = data()[collection].filter(item => item.id !== row.id);
        if (collection === 'policies') {
          data().installments = data().installments.filter(item => item.policy_id !== row.id);
          data().documents = data().documents.filter(item => item.policy_id !== row.id);
        }
        if (collection === 'services') data().documents = data().documents.filter(item => item.service_id !== row.id);
        render();
      };
    });
  }
  function docsFor(type, id) { return data().documents.filter(row => row[type + '_id'] === id); }
  function documentActions(rows) {
    const wrapper = label('div', '', 'care-docs');
    for (const row of rows) wrapper.append(button('📎 ' + row.name, async () => {
      const tab = window.open('', '_blank');
      try {
        const url = await getStorage().documentUrl(row);
        if (tab) tab.location.href = url;
        else location.href = url;
      } catch (error) { tab?.close(); alert(error.message || 'Nie udało się otworzyć dokumentu.'); }
    }));
    return wrapper;
  }
  function serviceRow(row) {
    const article = label('article', '', 'care-row');
    const car = data().vehicles.find(item => item.id === row.vehicle_id)?.name;
    article.append(label('strong', `${row.kind === 'inspection' ? 'Przegląd' : 'Serwis'} · ${row.title}`),
      label('small', `${car} · ${dateText(row.performed_on)} · ${row.odometer == null ? 'bez przebiegu' : row.odometer.toLocaleString('pl-PL') + ' km'} · ${money.format(row.cents / 100)}`));
    if (row.provider) article.append(label('small', row.provider));
    if (row.notes) article.append(label('p', row.notes));
    if (row.next_due_date || row.next_due_odometer != null) article.append(label('small',
      `Następny termin: ${dateText(row.next_due_date)}${row.next_due_odometer == null ? '' : ' lub ' + row.next_due_odometer.toLocaleString('pl-PL') + ' km'}${row.next_done_on ? ' · wykonano ' + dateText(row.next_done_on) : ''}`));
    article.append(documentActions(docsFor('service', row.id)));
    const actions = label('div', '', 'actions');
    actions.append(button('Edytuj', () => open('service', row)),
      button('Dodaj dokument', () => open('document', null, {vehicleId: row.vehicle_id, related: 'service:' + row.id})));
    if ((row.next_due_date || row.next_due_odometer != null) && !row.next_done_on)
      actions.append(button('Oznacz wykonane', () => void write(async storage => {
        const saved = await storage.saveService({next_done_on: localDate()}, row);
        return () => applySaved('services', saved);
      })));
    actions.append(button('Usuń', () => remove('wpis serwisowy', row, 'services', 'removeService')));
    article.append(actions); return article;
  }
  function policyRow(row) {
    const article = label('article', '', 'care-row');
    const car = data().vehicles.find(item => item.id === row.vehicle_id)?.name;
    article.append(label('strong', `${row.coverage} · ${row.insurer}`),
      label('small', `${car} · ${dateText(row.valid_from)} – ${dateText(row.valid_to)} · składka ${money.format(row.premium_cents / 100)}`));
    if (row.policy_number) article.append(label('small', `Nr polisy: ${row.policy_number}`));
    if (row.contact) article.append(label('small', `Kontakt: ${row.contact}`));
    if (row.notes) article.append(label('p', row.notes));
    article.append(documentActions(docsFor('policy', row.id)));
    const payments = data().installments.filter(item => item.policy_id === row.id).sort((a,b) => a.due_date.localeCompare(b.due_date));
    for (const payment of payments) {
      const line = label('div', '', 'care-payment');
      line.append(label('small', `Rata ${money.format(payment.cents / 100)} · termin ${dateText(payment.due_date)} · ${payment.paid_on ? 'opłacona ' + dateText(payment.paid_on) : 'do zapłaty'}`));
      line.append(button(payment.paid_on ? 'Cofnij opłacenie' : 'Opłacone', () => void write(async storage => {
        const saved = await storage.saveInstallment({paid_on: payment.paid_on ? null : localDate()}, payment);
        return () => applySaved('installments', saved);
      })), button('Edytuj ratę', () => open('installment', payment)),
      button('Usuń ratę', () => remove('ratę', payment, 'installments', 'removeInstallment')));
      article.append(line);
    }
    const actions = label('div', '', 'actions');
    actions.append(button('Dodaj ratę', () => open('installment', null, {policyId: row.id})),
      button('Dodaj dokument', () => open('document', null, {vehicleId: row.vehicle_id, related: 'policy:' + row.id})),
      button('Edytuj polisę', () => open('policy', row)),
      button('Usuń polisę', () => remove('polisę', row, 'policies', 'removePolicy')));
    article.append(actions); return article;
  }
  function documentsList() {
    const rows = data().documents.filter(row => !row.service_id && !row.policy_id &&
      (!selectedVehicle || row.vehicle_id === selectedVehicle))
      .sort((a,b) => b.created_at.localeCompare(a.created_at));
    const list = rows.map(row => {
      const article = label('article', '', 'care-row');
      const car = data().vehicles.find(item => item.id === row.vehicle_id)?.name;
      article.append(label('strong', row.name), label('small', `${car} · ${dateText(row.created_at.slice(0,10))}`));
      const actions = label('div', '', 'actions');
      actions.append(documentActions([row]), button('Usuń', () => {
        if (!confirm('Usunąć dokument ' + row.name + '?')) return;
        void write(async storage => {
          await storage.removeDocument(row);
          return () => { data().documents = data().documents.filter(item => item.id !== row.id); render(); };
        });
      }));
      article.append(actions); return article;
    });
    list.unshift(button('Dodaj dokument', () => open('document')));
    return list;
  }

  function render() {
    const all = data();
    const due = garageDue(all).filter(item => !selectedVehicle || item.vehicleId === selectedVehicle);
    $('careDue').replaceChildren(...(due.length ? due.map(item => {
      const row = label('div', '', 'care-item' + (item.overdue ? ' overdue' : item.urgent ? ' urgent' : ''));
      row.setAttribute('role','listitem');
      const summary = label('div', '');
      summary.append(label('strong', `${item.car} · ${item.title}`), label('small',
        `${item.date ? 'Termin ' + dateText(item.date) : ''}${item.kmLeft != null ? (item.date ? ' · ' : '') + (item.kmLeft < 0 ? 'Przebieg przekroczony o ' + -item.kmLeft : 'Pozostało ' + item.kmLeft) + ' km' : ''}${item.cents == null ? '' : ' · ' + money.format(item.cents / 100)}`));
      row.append(summary, button(item.overdue ? 'Po terminie' : item.urgent ? 'Wkrótce' : 'Szczegóły', () => {
        onNavigate(item.type === 'service' ? 'service' : 'policy');
      }));
      return row;
    }) : [label('p', 'Brak terminów. Dodaj serwis, przegląd lub polisę, aby je śledzić.', 'care-empty')]));
    $('careYear').textContent = localDate().slice(0,4);
    const costs = garageCosts(all, localDate().slice(0,4), selectedVehicle);
    $('careCosts').replaceChildren(...[['Paliwo',costs.fuel],['Serwis',costs.service],['Polisy',costs.insurance],['Razem',costs.total]]
      .map(([name, cents]) => { const box = label('div', ''); box.append(label('span', name),label('strong', money.format(cents / 100))); return box; }));
    const services = all.services.filter(row => !selectedVehicle || row.vehicle_id === selectedVehicle)
      .sort((a,b) => b.performed_on.localeCompare(a.performed_on)).map(serviceRow);
    $('serviceList').replaceChildren(...(services.length ? services : [label('p', 'Brak serwisów i przeglądów dla tego wyboru.', 'care-empty')]));
    const policies = all.policies.filter(row => !selectedVehicle || row.vehicle_id === selectedVehicle)
      .sort((a,b) => b.valid_to.localeCompare(a.valid_to)).map(policyRow);
    $('policyList').replaceChildren(...(policies.length ? policies : [label('p', 'Brak polis dla tego wyboru.', 'care-empty')]));
    $('generalDocs').replaceChildren(...documentsList());
  }
  $('addService').onclick = () => { if (!data().vehicles.length) return alert('Najpierw dodaj pojazd.'); open('service'); };
  $('addPolicy').onclick = () => { if (!data().vehicles.length) return alert('Najpierw dodaj pojazd.'); choosePolicyMethod(); };
  return {render(vehicleId = '') { selectedVehicle = vehicleId; render(); }, reset() { selectedVehicle = ''; editing = null; draftId = null; }};
}
