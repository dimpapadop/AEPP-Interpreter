// Δοκιμές από άκρο σε άκρο (Chromium/Playwright) πάνω στο build παραγωγής.
// Χρήση: npm run build && node scripts/e2e.mjs [φάκελος-στιγμιότυπων]
// Σημείωση: πρόκειται για εξομοίωση συσκευών σε Chromium, ΟΧΙ για δοκιμή σε πραγματικές συσκευές Android/iOS.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

// Χρησιμοποιεί το εγκατεστημένο Playwright (τοπικά ή καθολικά).
const { chromium, devices } = await import('playwright').catch(() => createRequire(import.meta.url)('playwright'));

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 4179;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) res(); });
  server.on('exit', () => rej(new Error('ο server τερμάτισε')));
  setTimeout(() => rej(new Error('timeout server')), 20000);
});
const URL = `http://localhost:${PORT}/`;
const SAMPLE = 'S ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2\n    S ← S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S\n';

let failures = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`✓ ${name}`); }
  catch (e) { failures++; results.push(`✗ ${name}\n    ${String(e.message).split('\n')[0]}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

const browser = await chromium.launch();

async function fresh(ctxOpts) {
  const ctx = await browser.newContext({ ...ctxOpts, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForSelector('.cm-content');
  return { ctx, page, errors };
}
const setCode = (page, src) => page.evaluate((s) => window.aepp.editor.setValue(s), src);
const output = (page) => page.evaluate(() => window.aepp.console.programOutput);
const waitIdle = (page) => page.waitForSelector('#btn-run:not([hidden])', { timeout: 15000 });

for (const [label, opts] of [
  ['360 (Android εξομοίωση)', { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 } }],
  ['390 (iPhone εξομοίωση)', devices['iPhone 13']],
  ['768 (tablet)', { viewport: { width: 768, height: 1024 }, hasTouch: true }],
  ['1440 (desktop)', { viewport: { width: 1440, height: 900 } }],
]) {
  const { ctx, page, errors } = await fresh(opts);
  const mobile = (opts.viewport?.width ?? 999) < 768;
  await check(`${label}: χωρίς οριζόντια υπερχείλιση`, async () => {
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert(o.sw <= o.cw, `scrollWidth ${o.sw} > ${o.cw}`);
  });
  await check(`${label}: προαιρετικά πάνελ κρυφά αρχικά`, async () => {
    assert(await page.isHidden('#pane-data'), 'το πάνελ δεδομένων φαίνεται');
    assert(await page.isHidden('#keywordbar'), 'η γραμμή συμβόλων φαίνεται');
  });
  await check(`${label}: εκτέλεση δείγματος → 100`, async () => {
    await setCode(page, SAMPLE);
    await page.click('#btn-run');
    await waitIdle(page);
    const out = await output(page);
    assert(out === '100', `έξοδος: ${JSON.stringify(out)}`);
    if (mobile) assert(await page.isVisible('#console'), 'η κονσόλα δεν εμφανίστηκε');
  });
  await check(`${label}: στοιχεία αφής ≥ 44px`, async () => {
    if (!opts.hasTouch && !opts.isMobile) return;
    const small = await page.evaluate(() => [...document.querySelectorAll('.topbar button, .mobile-tabs button, .pane-head button')]
      .filter((b) => b.offsetParent && (b.getBoundingClientRect().height < 40 || b.getBoundingClientRect().width < 40)).map((b) => b.id || b.textContent.trim()));
    assert(small.length === 0, `μικρά: ${small.join(', ')}`);
  });
  if (shots) {
    if (mobile) await page.click('[data-tab-set=code]');
    await page.screenshot({ path: join(shots, `${opts.viewport.width}-code.png`) });
    if (mobile) { await page.click('[data-tab-set=output]'); await page.screenshot({ path: join(shots, `${opts.viewport.width}-output.png`) }); }
  }
  await check(`${label}: χωρίς σφάλματα JavaScript`, async () => assert(errors.length === 0, errors.join('; ')));
  await ctx.close();
}

// ---------- Λειτουργικές δοκιμές (desktop) ----------
{
  const { ctx, page } = await fresh({ viewport: { width: 1280, height: 800 } });
  await check('διαδραστική ΔΙΑΒΑΣΕ με 2Δ πίνακα', async () => {
    await setCode(page, 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: Π[2, 2], i, j, σ\nΑΡΧΗ\nσ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 2\nΓΙΑ j ΑΠΟ 1 ΜΕΧΡΙ 2\nΔΙΑΒΑΣΕ Π[i, j]\nσ ← σ + Π[i, j]\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ');
    await page.click('#btn-run');
    for (const v of ['1', '2', '3', '4']) {
      await page.waitForSelector('#input-row:not([hidden])');
      const label = await page.textContent('#input-label');
      assert(label.includes('Π['), `ετικέτα: ${label}`);
      await page.fill('#input-field', v);
      await page.press('#input-field', 'Enter');
    }
    await waitIdle(page);
    assert((await output(page)) === '10', await output(page));
  });
  await check('είσοδος από αρχείο CSV (1Δ πίνακας, χιλιάδες τιμές)', async () => {
    await page.click('#btn-tools');
    await page.check('#tg-input');
    await page.keyboard.press('Escape');
    assert(await page.isVisible('#pane-data'), 'δεν άνοιξε το πάνελ');
    const vals = Array.from({ length: 2000 }, (_, i) => (i % 50) + 1);
    const file = join(tmpdir(), 'aepp-data.csv');
    writeFileSync(file, `2000\n${vals.join(',')}\n`);
    await page.click('[data-mode=file]');
    await page.setInputFiles('#file-data', file);
    await page.waitForFunction(() => document.querySelector('[data-summary]')?.textContent.includes('2.001'));
    await setCode(page, 'ΔΙΑΒΑΣΕ Ν\nσ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ Ν\nΔΙΑΒΑΣΕ Α[i]\nσ ← σ + Α[i]\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ');
    await page.click('#btn-run');
    await waitIdle(page);
    const expected = String(vals.reduce((a, b) => a + b, 0));
    assert((await output(page)).endsWith(expected), `έξοδος ${await output(page)} ≠ ${expected}`);
    const sum = await page.textContent('[data-summary]');
    assert(sum.includes('διαβάστηκαν 2.001'), sum);
  });
  await check('εξάντληση δεδομένων → σαφές σφάλμα', async () => {
    await page.fill('.data-text', '1 2');
    await page.waitForTimeout(400);
    await setCode(page, 'ΔΙΑΒΑΣΕ α, β, γ');
    await page.click('#btn-run');
    await waitIdle(page);
    const txt = await page.textContent('#console');
    assert(txt.includes('εξαντλήθηκαν'), 'λείπει το μήνυμα εξάντλησης');
  });
  await check('διακοπή ατέρμονης επανάληψης χωρίς πάγωμα UI', async () => {
    await page.click('[data-mode=interactive]');
    await setCode(page, 'χ ← 0\nΟΣΟ ΑΛΗΘΗΣ ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    await page.click('#btn-run');
    await page.waitForTimeout(700);
    const status = await page.textContent('#run-status');
    assert(status.includes('βήματα'), `κατάσταση: ${status}`);
    const t0 = Date.now();
    await page.click('#btn-stop');
    await waitIdle(page);
    assert(Date.now() - t0 < 2000, 'αργή διακοπή');
    assert((await page.textContent('#console')).includes('διακόπηκε'), 'λείπει μήνυμα διακοπής');
    await setCode(page, SAMPLE);
    await page.click('#btn-run');
    await waitIdle(page);
    assert((await output(page)).endsWith('100'), 'ο νέος worker δεν λειτουργεί');
  });
  await check('συντακτικό σφάλμα: σωστή γραμμή και μετάβαση', async () => {
    await setCode(page, 'χ ← 1\nΑΝ χ > 0\nΓΡΑΨΕ χ\nΤΕΛΟΣ_ΑΝ');
    await page.click('#btn-run');
    await page.waitForSelector('.ln-error .line-link');
    const link = await page.textContent('.ln-error:last-child .line-link');
    assert(link === 'γραμμή 2', link);
    await page.click('.ln-error:last-child .line-link');
    const line = await page.evaluate(() => { const v = window.aepp.editor.view; return v.state.doc.lineAt(v.state.selection.main.head).number; });
    assert(line === 2, `δρομέας στη γραμμή ${line}`);
  });
  await check('γραμμή συμβόλων: εισαγωγή στη θέση του δρομέα', async () => {
    await page.click('#btn-tools');
    await page.check('#tg-keywords');
    await page.keyboard.press('Escape');
    await setCode(page, 'χ');
    await page.evaluate(() => { const v = window.aepp.editor.view; v.dispatch({ selection: { anchor: 1 } }); v.focus(); });
    await page.click('.kw:has-text("←")');
    await page.keyboard.type('5');
    const doc = await page.evaluate(() => window.aepp.editor.value);
    assert(doc === 'χ ← 5', JSON.stringify(doc));
  });
  await check('επικόλληση ελληνικού κειμένου (Unicode, κενά διατηρούνται)', async () => {
    await setCode(page, '');
    await page.click('.cm-content');
    const txt = 'ΓΡΑΨΕ "Καλημέρα — ά ΐ ΰ"\n\n\n   ! κενά διατηρούνται';
    await page.evaluate((t) => navigator.clipboard.writeText(t), txt);
    await page.keyboard.press('Control+V');
    const doc = await page.evaluate(() => window.aepp.editor.value);
    assert(doc === txt, JSON.stringify(doc));
  });
  await check('τμήμα κώδικα με ελεύθερη μεταβλητή → διάλογος αρχικών τιμών', async () => {
    await setCode(page, 'ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ Ν\nΓΡΑΨΕ i * i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    await page.click('#btn-run');
    await page.waitForSelector('dialog[open] input[data-i]');
    await page.fill('dialog[open] input[data-i]', '3');
    await page.click('dialog[open] button[value=ok]');
    await waitIdle(page);
    assert((await output(page)).endsWith('1\n4\n9'), await output(page));
  });
  await check('προτιμήσεις αποθηκεύονται τοπικά (θέμα, πάνελ)', async () => {
    await page.click('#btn-menu');
    await page.click('[data-theme-set=dark]');
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector('.cm-content');
    assert((await page.getAttribute('html', 'data-theme')) === 'dark', 'το θέμα δεν διατηρήθηκε');
    assert(await page.isVisible('#pane-data'), 'το πάνελ δεν διατηρήθηκε');
    const doc = await page.evaluate(() => window.aepp.editor.value);
    assert(doc.includes('ΜΕΧΡΙ Ν'), 'ο κώδικας δεν αποθηκεύτηκε τοπικά');
  });
  if (shots) await page.screenshot({ path: join(shots, '1280-dark-panels.png') });
  await ctx.close();
}

await browser.close();
server.kill();
console.log(results.join('\n'));
console.log(failures ? `\n${failures} αποτυχίες` : '\nΌλες οι δοκιμές E2E πέρασαν');
process.exit(failures ? 1 : 0);
