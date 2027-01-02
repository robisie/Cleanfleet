import {localDate} from './model.mjs';

export const daysUntil = (date, today = localDate()) =>
  Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000);

export function currentOdometers(entries) {
  const readings = new Map();
  for (const entry of entries) {
    if (entry.odometer == null) continue;
    readings.set(entry.vehicleId, Math.max(entry.odometer, readings.get(entry.vehicleId) ?? 0));
  }
  return readings;
}

export function garageDue(data, today = localDate()) {
  const readings = currentOdometers(data.entries);
  const names = new Map(data.vehicles.map(car => [car.id, car.name]));
  const policies = new Map(data.policies.map(policy => [policy.id, policy]));
  const latest = new Map();
  for (const policy of data.policies) {
    const key = policy.vehicle_id + ':' + policy.coverage;
    if (!latest.has(key) || latest.get(key).valid_to < policy.valid_to) latest.set(key, policy);
  }
  const due = [];
  for (const service of data.services) {
    if (service.next_done_on || (!service.next_due_date && service.next_due_odometer == null)) continue;
    const kmLeft = service.next_due_odometer == null || !readings.has(service.vehicle_id)
      ? null : service.next_due_odometer - readings.get(service.vehicle_id);
    const days = service.next_due_date ? daysUntil(service.next_due_date, today) : null;
    due.push({type: 'service', id: service.id, vehicleId: service.vehicle_id, car: names.get(service.vehicle_id),
      title: service.title, date: service.next_due_date, days, kmLeft, remindDays: service.remind_days,
      urgent: (days != null && days <= service.remind_days) || (kmLeft != null && kmLeft <= 1000),
      overdue: (days != null && days < 0) || (kmLeft != null && kmLeft < 0)});
  }
  for (const policy of data.policies) {
    if (latest.get(policy.vehicle_id + ':' + policy.coverage)?.id !== policy.id) continue;
    const days = daysUntil(policy.valid_to, today);
    due.push({type: 'policy', id: policy.id, vehicleId: policy.vehicle_id, car: names.get(policy.vehicle_id),
      title: 'Koniec ' + policy.coverage + ' · ' + policy.insurer, date: policy.valid_to, days,
      remindDays: policy.remind_days, urgent: days <= policy.remind_days, overdue: days < 0});
  }
  for (const payment of data.installments) {
    if (payment.paid_on) continue;
    const policy = policies.get(payment.policy_id);
    if (!policy) continue;
    const days = daysUntil(payment.due_date, today);
    due.push({type: 'payment', id: payment.id, vehicleId: policy.vehicle_id, car: names.get(policy.vehicle_id),
      title: 'Rata ' + policy.coverage + ' · ' + policy.insurer, date: payment.due_date, days,
      cents: payment.cents, remindDays: payment.remind_days,
      urgent: days <= payment.remind_days, overdue: days < 0});
  }
  return due.sort((a, b) => Number(b.overdue) - Number(a.overdue) ||
    Number(b.urgent) - Number(a.urgent) || (a.date ?? '9999-12-31').localeCompare(b.date ?? '9999-12-31') ||
    (a.kmLeft ?? Infinity) - (b.kmLeft ?? Infinity));
}

export function garageCosts(data, year = localDate().slice(0, 4), vehicleId = '') {
  const matches = id => !vehicleId || id === vehicleId;
  const fuel = data.entries.filter(row => row.date.startsWith(year) && matches(row.vehicleId))
    .reduce((sum, row) => sum + row.cents, 0);
  const service = data.services.filter(row => row.performed_on.startsWith(year) && matches(row.vehicle_id))
    .reduce((sum, row) => sum + row.cents, 0);
  const insurance = data.policies.filter(row => row.valid_from.startsWith(year) && matches(row.vehicle_id))
    .reduce((sum, row) => sum + row.premium_cents, 0);
  return {fuel, service, insurance, total: fuel + service + insurance};
}
