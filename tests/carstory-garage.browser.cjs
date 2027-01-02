const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');

(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.CF_CHROMIUM_EXECUTABLE ?
    {executablePath:process.env.CF_CHROMIUM_EXECUTABLE,args:JSON.parse(process.env.CF_CHROMIUM_ARGS || '[]')} : {})});
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const tables = window.__tables = {
      carstory_vehicles:[], carstory_fuel_entries:[], carstory_service_records:[],
      carstory_policies:[], carstory_policy_installments:[], carstory_documents:[],
    };
    const from = table => {
      let action = 'read', values, filters = [], mode = 'array';
      const builder = {
        select(){return this}, order(){return this}, limit(){return this}, gt(){return this},
        eq(key,value){filters.push(row => row[key] === value);return this},
        single(){mode='single';return this}, maybeSingle(){mode='single';return this},
        upsert(row){action='upsert';values=row;return this},
        insert(row){action='insert';values=row;return this},
        update(row){action='update';values=row;return this},
        delete(){action='delete';return this},
        then(resolve){
          let selected = tables[table].filter(row => filters.every(fn => fn(row)));
          if (action === 'insert' || action === 'upsert') {
            let row = tables[table].find(item => item.id === values.id);
            if (!row) {
              row = {...values,revision:'v1'};tables[table].push(row);
            }
            selected = [row];
          } else if (action === 'update') {
            selected = selected.map(row => {Object.assign(row, values, {revision:'v2'});return row});
          } else if (action === 'delete') {
            tables[table] = tables[table].filter(row => !selected.includes(row));
          }
          resolve({data:mode === 'single' ? selected[0] ?? null : selected, error:null});
        },
      };
      return builder;
    };
    window.supabase = {createClient:() => ({
      from, auth:{getUser:async()=>({data:{user:{id:'owner'}}}),onAuthStateChange:()=>{}},
      rpc:async()=>({data:true}),
      functions:{invoke:async(_name,{body})=>{
        if (body.name === 'nierozpoznana.pdf') return {data:{insurer:'',policy_number:'',coverage:'OC',
          valid_from:'',valid_to:'',premium:'',contact:'',installments:[],uncertain:['dane polisy']},error:null};
        if (body.name === 'chroniona.pdf' && body.password !== 'tajne') {
          const wrong = !!body.password;
          return {error:{context:{json:async()=>({code:wrong?'INVALID_PASSWORD':'PASSWORD_REQUIRED',
            error:wrong?'Hasło jest nieprawidłowe.':'PDF jest zabezpieczony hasłem.'})}}};
        }
        return {data:{insurer:'Odczytane TU',policy_number:'PDF-123',coverage:'OC+AC',
          valid_from:'2027-02-01',valid_to:'2028-01-31',premium:'1500.00',contact:'',
          installments:[{due_date:'2027-02-10',amount:'750.00'},{due_date:'2027-08-10',amount:'750.00'}],uncertain:[]},error:null};
      }},
      storage:{from:()=>({upload:async()=>({data:{},error:null}),remove:async()=>({data:[],error:null})})},
    })};
  });
  await page.route('http://localhost:4193/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.startsWith('/app/vendor/') || pathname === '/app/reports-font.js')
      return route.fulfill({contentType:'text/javascript',body:''});
    const file = path.join(root, pathname === '/carstory/' ? 'carstory/index.html' : pathname.slice(1));
    if (!fs.existsSync(file)) return route.abort();
    const ext = path.extname(file);
    const contentType = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.webp':'image/webp'}[ext] || 'text/plain';
    return route.fulfill({contentType, body:fs.readFileSync(file)});
  });
  await page.goto('http://localhost:4193/carstory/');
  await page.locator('#dashboard').waitFor({state:'visible'});
  await page.click('#addVehicle');
  await page.locator('#vehicleForm [name=name]').fill('Auto testowe');
  await page.locator('#vehicleForm [name=fuel_type]').selectOption('diesel');
  await page.locator('#vehicleForm button[type=submit], #vehicleForm button').first().click();
  assert.equal(await page.locator('[data-carstory-tab]').count(), 4);
  await page.getByRole('tab',{name:'Serwisy'}).click();
  await page.getByRole('button',{name:'Dodaj serwis lub przegląd'}).click();
  await page.locator('#serviceForm [name=title]').fill('Wymiana oleju');
  await page.locator('#serviceForm [name=performed_on]').fill('2027-01-01');
  await page.locator('#serviceForm [name=odometer]').fill('50000');
  await page.locator('#serviceForm [name=next_due_odometer]').fill('60000');
  await page.locator('#serviceForm [name=amount]').fill('400');
  await page.locator('#serviceForm button').first().click();
  await page.locator('#serviceList').getByText('Wymiana oleju').waitFor();
  await page.getByRole('tab',{name:'Ubezpieczenia'}).click();
  await page.click('#addPolicy');
  assert.equal(await page.locator('#policyMethodDialog').isVisible(), true);
  await page.click('#policyManual');
  await page.locator('#policyForm [name=insurer]').fill('Ubezpieczyciel testowy');
  await page.locator('#policyForm [name=valid_from]').fill('2027-01-01');
  await page.locator('#policyForm [name=valid_to]').fill('2028-01-01');
  await page.locator('#policyForm [name=premium]').fill('1200');
  await page.locator('#policyForm button').first().click();
  await page.locator('#policyList').getByText('Ubezpieczyciel testowy').waitFor();
  await page.getByRole('button',{name:'Dodaj ratę'}).click();
  await page.locator('#installmentForm [name=due_date]').fill('2027-01-15');
  await page.locator('#installmentForm [name=amount]').fill('600');
  await page.locator('#installmentForm button').first().click();
  await page.getByRole('tab',{name:'Ogólne'}).click();
  await page.locator('#careDue').getByText(/Rata OC/).waitFor();
  await page.getByRole('tab',{name:'Ubezpieczenia'}).click();
  await page.getByRole('button',{name:'Opłacone'}).click();
  await page.getByRole('tab',{name:'Ogólne'}).click();
  await page.locator('#careDue').getByText(/Rata OC/).waitFor({state:'detached'});
  await page.getByRole('tab',{name:'Tankowania'}).click();
  assert.equal(await page.locator('#tab-fuel').isVisible(), true);
  assert.equal(await page.locator('#tab-policy').isVisible(), false);
  assert.equal(await page.locator('#vehicleTiles [aria-pressed=true]').count(), 1);
  assert.equal(await page.locator('body').evaluate(el => el.scrollWidth <= innerWidth), true);
  await page.getByRole('tab',{name:'Ubezpieczenia'}).click();
  await page.click('#addPolicy');
  await page.locator('#policyMethodForm [name=file]').setInputFiles({name:'polisa.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nexample')});
  await page.locator('#policyImportInfo').waitFor({state:'visible'});
  assert.equal(await page.locator('#policyTitle').innerText(), 'Sprawdź dane odczytane z PDF');
  assert.equal(await page.locator('#policyForm [name=insurer]').inputValue(), 'Odczytane TU');
  assert.equal(await page.locator('#policyInstallmentRows .import-installment').count(), 2);
  await page.locator('#policyInstallmentRows .import-installment').last().getByRole('button',{name:'Usuń ratę'}).click();
  await page.locator('#policyForm .actions button').first().click();
  await page.locator('#policyList').getByText('Odczytane TU').waitFor();
  const saved = await page.evaluate(() => window.__tables);
  const imported = saved.carstory_policies.find(row => row.policy_number === 'PDF-123');
  assert.ok(imported);
  assert.equal(saved.carstory_documents.filter(row => row.policy_id === imported.id).length, 1);
  assert.equal(saved.carstory_policy_installments.filter(row => row.policy_id === imported.id).length, 1);
  await page.click('#addPolicy');
  await page.locator('#policyMethodForm [name=file]').setInputFiles({name:'chroniona.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nexample')});
  await page.locator('#policyPasswordBox').waitFor({state:'visible'});
  await page.locator('#policyMethodForm [name=password]').fill('zle');
  await page.click('#policyPasswordRead');
  await page.getByText('Hasło jest nieprawidłowe.').waitFor();
  await page.locator('#policyMethodForm [name=password]').fill('tajne');
  await page.click('#policyPasswordRead');
  await page.locator('#policyImportInfo').waitFor({state:'visible'});
  assert.equal(await page.locator('#policyForm [name=insurer]').inputValue(), 'Odczytane TU');
  await page.locator('#policyDialog .actions button').last().click();
  await page.click('#addPolicy');
  await page.locator('#policyMethodForm [name=file]').setInputFiles({name:'nierozpoznana.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nexample')});
  await page.getByText(/PDF otwarto, ale nie rozpoznano danych polisy/).waitFor();
  assert.equal(await page.locator('#policyMethodDialog').isVisible(), true);
  assert.equal(await page.locator('#policyDialog').isVisible(), false);
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('PASS CarStory: serwis, ręczna polisa, PDF, raty, dokument i mobilny układ');
})().catch(error => {console.error(error);process.exit(1)});
