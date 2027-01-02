import {createClient} from 'npm:@supabase/supabase-js@2.57.4';
import {extractPolicy} from './policy-extract.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth: {persistSession: false, autoRefreshToken: false}});
const origins = ['https://cleanfleet.pl', 'https://www.cleanfleet.pl'];

async function pdfLines(bytes: Uint8Array, password: string) {
  const pdf = await import('npm:pdfjs-dist@4.4.168/legacy/build/pdf.mjs');
  const worker = await import('npm:pdfjs-dist@4.4.168/legacy/build/pdf.worker.mjs');
  (globalThis as any).pdfjsWorker = {WorkerMessageHandler: worker.WorkerMessageHandler};
  const task = pdf.getDocument({data: bytes, password, isEvalSupported: false, useSystemFonts: false, disableFontFace: true});
  let document;
  try {
    document = await task.promise;
    if (document.numPages > 40) throw Error('Polisa ma ponad 40 stron. Dodaj dane ręcznie.');
    const lines: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const text = await page.getTextContent();
      const items = text.items.filter((item: any) => typeof item.str === 'string') as any[];
      const rows = new Map<number, {x: number; text: string}[]>();
      for (const item of items) {
        const y = Math.round(item.transform[5] / 3) * 3;
        const row = rows.get(y) || [];
        row.push({x: item.transform[4], text: item.str}); rows.set(y, row);
      }
      for (const [, row] of [...rows].sort((a, b) => b[0] - a[0]))
        lines.push(row.sort((a, b) => a.x - b.x).map(item => item.text).join(' ').replace(/\s+/g, ' ').trim());
    }
    return lines.filter(Boolean);
  } finally { if (document) await document.destroy(); else await task.destroy(); }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin') || '';
  const headers = {'Access-Control-Allow-Origin': origins.includes(origin) ? origin : origins[0],
    'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info',
    'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Cache-Control': 'no-store', 'Vary': 'Origin'};
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body),
    {status, headers: {...headers, 'Content-Type': 'application/json'}});
  if (origin && !origins.includes(origin)) return json({error: 'Niedozwolone źródło.'}, 403);
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});
  if (request.method !== 'POST') return json({error: 'Nieprawidłowa metoda.'}, 405);
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({error: 'Zaloguj się ponownie.'}, 401);
    const auth = await db.auth.getUser(token);
    if (auth.error || !auth.data.user) return json({error: 'Zaloguj się ponownie.'}, 401);
    const role = await db.from('user_roles').select('role').eq('user_id', auth.data.user.id).maybeSingle();
    if (role.error || role.data?.role !== 'admin') return json({error: 'Dostęp tylko dla administratora.'}, 403);
    if (Number(request.headers.get('content-length') || 0) > 11300000) return json({error: 'PDF przekracza 8 MB.'}, 413);
    const body = await request.json();
    const name = String(body.name || '').slice(0, 150), base64 = String(body.base64 || '');
    if (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 128))
      return json({error: 'Nieprawidłowe hasło PDF.'}, 400);
    if (!/\.pdf$/i.test(name) || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length < 100 ||
      base64.length > 11184812 || !atob(base64.slice(0, 8)).startsWith('%PDF-'))
      return json({error: 'Wybierz prawidłowy PDF do 8 MB.'}, 400);
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const lines = await pdfLines(bytes, body.password || '');
    if (!lines.join('').trim()) return json({error: 'PDF jest skanem bez warstwy tekstowej. Wybierz „Wpisz ręcznie”, a plik zostanie dołączony do polisy.'}, 422);
    return json(extractPolicy(lines));
  } catch (error) {
    console.error('carstory-policy-read', error instanceof Error ? error.name : 'error');
    if (error instanceof Error && error.name === 'PasswordException') {
      const wrong = (error as Error & {code?: number}).code === 2;
      return json({code: wrong ? 'INVALID_PASSWORD' : 'PASSWORD_REQUIRED',
        error: wrong ? 'Hasło jest nieprawidłowe. Popraw je i spróbuj ponownie.' :
          'PDF jest zabezpieczony hasłem. Wpisz hasło, aby odczytać polisę.'}, 422);
    }
    return json({error: 'Nie udało się odczytać PDF. Wpisz dane ręcznie i dołącz plik.'}, 422);
  }
});
