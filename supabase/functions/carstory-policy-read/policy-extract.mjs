const DATE = /(?<!\d)(?:20\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])[-./](?:0?[1-9]|1[0-2])[-./]20\d{2})(?!\d)/g;
const MONEY = /(?<![\d.])(?:\d{1,3}(?:[ .]\d{3})+|\d+)(?:[,.]\d{2})?\s*(?:zł|PLN)(?!\p{L})|(?<!\d)\d+(?:[,.]\d{2})(?!\d)/giu;
const strip = value => String(value || '').replace(/\s+/g, ' ').trim();
const iso = value => {
  const parts = value.split(/[-./]/);
  const [year, month, day] = parts[0].length === 4 ? parts : parts.reverse();
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) === date ? date : '';
};
const dates = value => [...value.matchAll(DATE)].map(match => {
  try { return iso(match[0]); } catch { return ''; }
}).filter(Boolean);
const amounts = value => [...value.replace(DATE, ' ').matchAll(MONEY)].map(match => {
  const raw = match[0].replace(/\s*(?:zł|PLN)$/i, '').replace(/\s/g, '');
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const number = Number(normalized);
  return Number.isFinite(number) && number <= 9999999.99 ? number.toFixed(2) : '';
}).filter(Boolean);

export function extractPolicy(input) {
  const lines = input.map(strip).filter(Boolean);
  const text = lines.join('\n');
  const valueAfter = (pattern, limit = 120) => {
    for (let index = 0; index < lines.length; index++) {
      const match = lines[index].match(pattern);
      if (!match) continue;
      const sameLine = strip(lines[index].slice(match.index + match[0].length).replace(/^[:\s#-]+/, ''));
      if (sameLine) return sameLine.slice(0, limit);
      return strip(lines[index + 1]).slice(0, limit);
    }
    return '';
  };
  const insurer = valueAfter(/(?:ubezpieczyciel|zakład ubezpieczeń|towarzystwo ubezpieczeń)\s*[:\-]?/i);
  const number = valueAfter(/(?:numer|nr)\s*polisy\s*[:\-]?|polisa\s*(?:nr|numer)\s*[:\-]?/i);
  const period = valueAfter(/(?:okres (?:ubezpieczenia|ochrony)|ochrona ubezpieczeniowa|ważnoś[ćc] polisy)\s*[:\-]?/i, 220);
  let [valid_from = '', valid_to = ''] = dates(period);
  if (!valid_to && valid_from) {
    const index = lines.findIndex(line => line.includes(period));
    valid_to = dates(lines[index + 1] || '')[0] || '';
  }
  const premiumLine = valueAfter(/(?:składka (?:łączna|całkowita|za cały okres|do zapłaty)|razem do zapłaty)\s*[:\-]?/i, 100);
  const premium = amounts(premiumLine)[0] || '';
  const oc = /\bOC\b|odpowiedzialnoś[ćc] cywilna/i.test(text);
  const ac = /\bAC\b|auto\s*casco/i.test(text);
  const coverage = oc && ac ? 'OC+AC' : oc ? 'OC' : ac ? 'AC' : 'INNE';
  const installments = [];
  for (const line of lines) {
    if (!/\brata\b|termin (?:płatności|zapłaty)/i.test(line)) continue;
    const due_date = dates(line)[0], amount = amounts(line)[0];
    if (!due_date || !amount) continue;
    if (!installments.some(item => item.due_date === due_date && item.amount === amount))
      installments.push({due_date, amount});
  }
  const contact = valueAfter(/(?:infolinia|telefon (?:kontaktowy|do ubezpieczyciela))\s*[:\-]?/i, 250);
  const uncertain = [];
  if (!insurer) uncertain.push('ubezpieczyciel');
  if (!number) uncertain.push('numer polisy');
  if (!valid_from || !valid_to) uncertain.push('daty ochrony');
  if (!premium) uncertain.push('składka łączna');
  if (coverage === 'INNE') uncertain.push('zakres OC/AC');
  if (!installments.length) uncertain.push('brak jednoznacznego harmonogramu rat — możesz dodać raty ręcznie');
  return {insurer, policy_number: number, coverage, valid_from, valid_to, premium, contact,
    installments: installments.slice(0, 24), uncertain};
}
