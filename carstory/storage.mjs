const fuelColumns = 'id,vehicle_id,date,odometer,liters,cents,full_tank,entry_order,revision,fuel_type';

function unwrap({data, error}) {
  if (error) {
    if (error.message === 'carstory_odometer_order') {
      throw Error('Sprawdź przebieg. Musi być zgodny z wcześniejszymi i późniejszymi tankowaniami tego auta.');
    }
    if (error.code === '23505') throw Error('Samochód o tej nazwie już istnieje.');
    throw error;
  }
  return data;
}

async function readAll(query, key) {
  const pageSize = 500;
  const all = [];
  let cursor;
  for (;;) {
    let page = query().order(key).limit(pageSize);
    if (cursor !== undefined) page = page.gt(key, cursor);
    const rows = unwrap(await page);
    all.push(...rows);
    if (rows.length < pageSize) return all;
    cursor = rows.at(-1)[key];
  }
}

function fuelEntry(row) {
  const {vehicle_id, entry_order, full_tank, ...entry} = row;
  return {...entry, vehicleId: vehicle_id, order: entry_order, full: full_tank};
}

function checkChanged(row) {
  if (!row) throw Error('To tankowanie zostało zmienione lub usunięte na innym urządzeniu. Odśwież historię i otwórz wpis ponownie.');
  return row;
}

export function carStoryStorage(db) {
  const vehicles = () => db.from('carstory_vehicles');
  const fuel = () => db.from('carstory_fuel_entries');
  const service = () => db.from('carstory_service_records');
  const policies = () => db.from('carstory_policies');
  const installments = () => db.from('carstory_policy_installments');
  const documents = () => db.from('carstory_documents');
  const files = () => db.storage.from('carstory-documents');
  const save = async (table, values, original) => {
    if (original) {
      const {id, vehicle_id, policy_id, ...patch} = values;
      const row = unwrap(await table().update(patch).eq('id', original.id).eq('revision', original.revision)
        .select().maybeSingle());
      if (!row) throw Error('Ten wpis zmieniono na innym urządzeniu. Odśwież dane i spróbuj ponownie.');
      return row;
    }
    const id = values.id ?? crypto.randomUUID();
    unwrap(await table().upsert({id, ...values}, {onConflict: 'id', ignoreDuplicates: true}));
    const row = unwrap(await table().select().eq('id', id).single());
    if (Object.entries(values).some(([key, value]) => row[key] !== value))
      throw Error('Wpis już zapisano z inną treścią. Odśwież dane przed kolejną zmianą.');
    return row;
  };
  const remove = async (table, original) => {
    const row = unwrap(await table().delete().eq('id', original.id).eq('revision', original.revision)
      .select('id').maybeSingle());
    if (!row) throw Error('Ten wpis zmieniono na innym urządzeniu. Odśwież dane i spróbuj ponownie.');
  };
  return {
    async load() {
      const [cars, entries, services, policyRows, paymentRows, documentRows] = await Promise.all([
        readAll(() => vehicles().select('id,name,fuel_type'), 'id'),
        readAll(() => fuel().select(fuelColumns), 'entry_order'),
        readAll(() => service().select('*'), 'id'),
        readAll(() => policies().select('*'), 'id'),
        readAll(() => installments().select('*'), 'id'),
        readAll(() => documents().select('*'), 'id'),
      ]);
      return {
        vehicles: cars.sort((a, b) => a.name.localeCompare(b.name, 'pl')),
        entries: entries.map(fuelEntry),
        services, policies: policyRows, installments: paymentRows, documents: documentRows,
      };
    },

    async addVehicle(id, name, fuel_type) {
      unwrap(await vehicles().upsert({id, name, fuel_type}, {onConflict: 'id', ignoreDuplicates: true}));
      return unwrap(await vehicles().select('id,name,fuel_type').eq('id', id).single());
    },

    async updateVehicleFuel(id, fuel_type) {
      return unwrap(await vehicles().update({fuel_type}).eq('id', id).select('id,name,fuel_type').single());
    },

    async saveFuel(entry) {
      const {id, revision, vehicleId, date, odometer, liters, cents, full, fuel_type} = entry;
      const values = {date, odometer, liters, cents, full_tank: full, fuel_type};
      if (revision) {
        const row = unwrap(await fuel().update(values).eq('id', id).eq('revision', revision)
          .select(fuelColumns).maybeSingle());
        return fuelEntry(checkChanged(row));
      }
      unwrap(await fuel().upsert({id, vehicle_id: vehicleId, ...values}, {onConflict: 'id', ignoreDuplicates: true}));
      const saved = fuelEntry(unwrap(await fuel().select(fuelColumns).eq('id', id).single()));
      if (Object.entries({date, odometer, liters, cents, full, fuel_type}).some(([key, value]) => saved[key] !== value)) {
        throw Error('Poprzedni zapis tego tankowania dotarł już na serwer. Odśwież historię i edytuj zapisany wpis.');
      }
      return saved;
    },

    async removeFuel(entry) {
      checkChanged(unwrap(await fuel().delete().eq('id', entry.id).eq('revision', entry.revision)
        .select('id').maybeSingle()));
    },
    saveService(values, original) { return save(service, values, original); },
    removeService(row) { return remove(service, row); },
    savePolicy(values, original) { return save(policies, values, original); },
    removePolicy(row) { return remove(policies, row); },
    saveInstallment(values, original) { return save(installments, values, original); },
    removeInstallment(row) { return remove(installments, row); },
    async readPolicyPdf(file, password = '') {
      if (!file || file.size > 8388608 || !/\.pdf$/i.test(file.name)) throw Error('Wybierz PDF do 8 MB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw Error('Wybrany plik nie jest poprawnym PDF.');
      // Base64 is needed by the Edge Function; the PDF is never saved during analysis.
      let base64 = '';
      for (let i = 0; i < bytes.length; i += 32768)
        base64 += String.fromCharCode(...bytes.subarray(i, i + 32768));
      const result = await db.functions.invoke('carstory-policy-read', {body: {name: file.name, base64: btoa(base64), password}});
      if (result.error) {
        const detail = await result.error.context?.json?.().catch(() => null);
        const error = Error(detail?.error || 'Nie udało się odczytać PDF. Spróbuj ponownie albo wpisz polisę ręcznie.');
        error.code = detail?.code;
        throw error;
      }
      if (result.data?.error) {
        const error = Error(result.data.error); error.code = result.data.code; throw error;
      }
      return result.data;
    },
    async addDocument({vehicleId, serviceId, policyId, file, id: requestedId}) {
      const user = unwrap(await db.auth.getUser()).user;
      if (!user) throw Error('Sesja wygasła. Zaloguj się ponownie.');
      const id = requestedId || crypto.randomUUID();
      if (requestedId) {
        const existing = unwrap(await documents().select('*').eq('id', id).maybeSingle());
        if (existing) return existing;
      }
      const path = `${user.id}/${vehicleId}/${id}`;
      const uploaded = await files().upload(path, file, {contentType: file.type || 'application/pdf', upsert: false});
      if (uploaded.error && !(requestedId && (uploaded.error.statusCode === '409' || /already exists|duplicate/i.test(uploaded.error.message)))) throw uploaded.error;
      try {
        return unwrap(await documents().insert({id, vehicle_id: vehicleId,
          service_id: serviceId || null, policy_id: policyId || null,
          name: file.name, storage_path: path, mime_type: file.type || 'application/pdf'}).select().single());
      } catch (error) {
        await files().remove([path]).catch(() => {});
        throw error;
      }
    },
    async documentUrl(row) {
      return unwrap(await files().createSignedUrl(row.storage_path, 60)).signedUrl;
    },
    async removeDocument(row) {
      const removed = unwrap(await documents().delete().eq('id', row.id).eq('storage_path', row.storage_path)
        .select('id').maybeSingle());
      if (!removed) throw Error('Dokument został już usunięty. Odśwież dane.');
      // The private object can be reclaimed later if removal fails after metadata deletion.
      const result = await files().remove([row.storage_path]);
      if (result.error) throw Error('Wpis usunięto, ale nie udało się usunąć pliku. Odśwież dane.');
    },
  };
}
