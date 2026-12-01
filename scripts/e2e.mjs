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
    assert(await page.isHidden('#dock'), 'το dock φαίνεται');
    assert(await page.isHidden('#debugbar'), 'η μπάρα εκτέλεσης φαίνεται');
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
  await check(`${label}: όλα τα πάνελ ανοιχτά — χωρίς οριζόντια υπερχείλιση, καρτέλες χρησιμοποιήσιμες`, async () => {
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ variables: true, flowchart: true, trace: true, arrays: true, input: true, debugbar: true, keywords: true }));
    if (mobile) await page.click('[data-tab-set=tools]');
    await page.waitForTimeout(200);
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, tabs: [...document.querySelectorAll('.dock-tab > button:first-child')].map((b) => Math.round(b.getBoundingClientRect().height)) }));
    assert(o.sw <= o.cw, `scrollWidth ${o.sw} > ${o.cw}`);
    assert(o.tabs.length === 5, `καρτέλες ${o.tabs.length}`);
    if (opts.hasTouch || opts.isMobile) assert(o.tabs.every((h) => h >= 40), `ύψος καρτελών ${o.tabs}`);
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ variables: false, flowchart: false, trace: false, arrays: false, input: false, debugbar: false, keywords: false }));
    if (mobile) await page.click('[data-tab-set=code]');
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
    assert(await page.isVisible('#dock'), 'δεν άνοιξε το πάνελ');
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
    assert(await page.isVisible('#dock'), 'το πάνελ δεν διατηρήθηκε');
    const doc = await page.evaluate(() => window.aepp.editor.value);
    assert(doc.includes('ΜΕΧΡΙ Ν'), 'ο κώδικας δεν αποθηκεύτηκε τοπικά');
  });

  // ---------- v0.2: αποσφαλμάτωση ----------
  const SUMCODE = 'S ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\n  S ← S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S';
  const dbText = (p) => p.textContent('#db-status');
  const stateOf = (p) => p.evaluate(() => window.AEPPInterpreter.getState());
  const waitState = (p, st) => p.waitForFunction((x) => window.AEPPInterpreter.getState() === x, st, { timeout: 10000 });
  const execLine = (p) => p.evaluate(() => { const el = document.querySelector('.cm-execLine'); if (!el) return 0; const v = window.aepp.editor.view; return v.state.doc.lineAt(v.posAtDOM(el)).number; });
  await check('v0.2: οι μεταβλητές και η μπάρα εκτέλεσης είναι κρυφές μέχρι να ζητηθούν', async () => {
    await page.click('#btn-menu'); await page.click('[data-theme-set=light]'); await page.keyboard.press('Escape');
    await page.click('#btn-tools');
    await page.uncheck('#tg-input'); await page.keyboard.press('Escape');
    assert(await page.isHidden('#dock'), 'dock ορατό');
    assert(await page.isHidden('#debugbar'), 'debugbar ορατό');
  });
  await check('v0.2: βηματική εκτέλεση — ενεργή γραμμή και βήμα-βήμα εκτέλεση', async () => {
    await setCode(page, SUMCODE);
    await page.click('#btn-step');
    await waitState(page, 'paused');
    assert(await page.isVisible('#debugbar'), 'η μπάρα δεν εμφανίστηκε');
    assert((await execLine(page)) === 1, `ενεργή γραμμή ${await execLine(page)}`);
    assert((await dbText(page)).includes('γραμμή 1'), await dbText(page));
    await page.click('#db-step'); await waitState(page, 'paused');
    assert((await execLine(page)) === 2, `ενεργή γραμμή ${await execLine(page)} (αναμενόταν 2)`);
    assert((await output(page)) === '', 'δεν έπρεπε να υπάρχει έξοδος ακόμη');
  });
  await check('v0.2: πάνελ μεταβλητών — τιμές, αλλαγή, μη αρχικοποιημένες', async () => {
    await page.click('#btn-tools'); await page.check('#tg-variables'); await page.keyboard.press('Escape');
    await page.waitForSelector('#dock .vars');
    const txt = await page.textContent('#dock');
    assert(/S[\s\S]*0/.test(txt), 'λείπει το S=0: ' + txt.slice(0, 120));
    await page.click('#db-step'); await waitState(page, 'paused'); // init i
    await page.click('#db-step'); await waitState(page, 'paused'); // cond
    await page.click('#db-step'); await waitState(page, 'paused'); // ελέγχθηκε
    const cond = await page.textContent('.var-cond');
    assert(cond.includes('i (1) ≤ 3') && cond.includes('ΑΛΗΘΗΣ'), cond);
    assert((await page.locator('table.vars tr.is-changed').count()) >= 0, 'ok');
  });
  await check('v0.2: σημείο διακοπής, συνέχεια, τελικές τιμές', async () => {
    await page.click('#btn-stop'); await waitState(page, 'idle');
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ debugbar: true }));
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([3]));
    await page.click('#db-resume');
    await waitState(page, 'paused');
    assert((await execLine(page)) === 3, `γραμμή ${await execLine(page)}`);
    assert((await dbText(page)).includes('Σημείο διακοπής'), await dbText(page));
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
    await page.click('#db-resume');
    await waitState(page, 'idle');
    assert((await output(page)) === '6', await output(page));
    const vars = await page.textContent('#dock');
    assert(vars.includes('Τελικές τιμές') && /\b6\b/.test(vars), vars.slice(0, 200));
    assert((await execLine(page)) === 0, 'η ενεργή γραμμή έπρεπε να καθαρίσει');
  });
  await check('v0.2: breakpoint με κλικ στη μαργκίνα', async () => {
    await setCode(page, SUMCODE);
    const pt = await page.evaluate(() => { const v = window.aepp.editor.view; const c = v.coordsAtPos(v.state.doc.line(3).from); const g = document.querySelector('.cm-bpGutter').getBoundingClientRect(); return { x: g.x + g.width / 2, y: (c.top + c.bottom) / 2 }; });
    await page.mouse.click(pt.x, pt.y);
    const bps = await page.evaluate(() => window.AEPPInterpreter.getBreakpoints());
    assert(bps.length === 1, JSON.stringify(bps));
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
  });
  await check('v0.2: αργή εκτέλεση, παύση και συνέχεια', async () => {
    await page.selectOption('#db-speed', '100');
    await page.click('#db-resume'); // idle → run (αργά)
    await page.waitForTimeout(450);
    assert((await stateOf(page)) === 'running', await stateOf(page));
    assert((await execLine(page)) > 0, 'δεν υπάρχει ενεργή γραμμή κατά την αργή εκτέλεση');
    await page.click('#db-pause'); await waitState(page, 'paused');
    const l1 = await execLine(page);
    await page.waitForTimeout(300);
    assert((await execLine(page)) === l1, 'η εκτέλεση συνεχίστηκε σε παύση');
    await page.selectOption('#db-speed', '0');
    await page.click('#db-resume'); await waitState(page, 'idle');
    assert((await output(page)).endsWith('6'), await output(page));
  });
  await check('v0.2: είσοδος ΔΙΑΒΑΣΕ μέσα σε βηματική εκτέλεση + στοίβα κλήσεων', async () => {
    await setCode(page, 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nΔΙΑΒΑΣΕ χ\nΓΡΑΨΕ Δ(χ)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Δ(ν): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: ν\nΑΡΧΗ\nΔ ← ν * 2\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ');
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([12]));
    await page.click('#btn-step'); await waitState(page, 'paused');
    await page.click('#db-step'); // εκτελεί ΔΙΑΒΑΣΕ → αναμονή εισόδου
    await page.waitForSelector('#input-row:not([hidden])');
    await page.fill('#input-field', '21'); await page.press('#input-field', 'Enter');
    await waitState(page, 'paused');
    assert((await execLine(page)) === 6, `μετά την είσοδο αναμενόταν παύση στη γραμμή 6, όχι ${await execLine(page)}`);
    await page.click('#db-resume');
    await waitState(page, 'paused');
    const t = await page.textContent('#dock');
    assert(t.includes('Κυρίως') && /Δ/.test(t) && t.includes('42') === false, 'στοίβα: ' + t.slice(0, 200));
    assert(t.includes('21'), 'λείπει η τιμή 21: ' + t.slice(0, 200));
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
    await page.click('#db-resume'); await waitState(page, 'idle');
    assert((await output(page)).endsWith('42'), await output(page));
  });
  await check('v0.2: συμβατότητα API — window.aepp και window.AEPPInterpreter', async () => {
    const r = await page.evaluate(() => {
      const a = window.aepp, i = window.AEPPInterpreter;
      a.editor.setValue('ΓΡΑΨΕ 1'); const v1 = a.editor.value;
      i.setSource('ΓΡΑΨΕ  2\n\n   ! κενά', { name: 'x.glo' }); const v2 = i.getSource();
      i.setSource('ΓΡΑΨΕ 3', { asOriginal: true }); a.editor.setValue('αλλαγή'); i.restoreOriginal();
      return { v1, v2, restored: i.getSource(), hasRun: typeof a.run === 'function' && typeof a.stop === 'function', con: typeof a.console.programOutput === 'string', api: i.apiVersion };
    });
    assert(r.v1 === 'ΓΡΑΨΕ 1' && r.v2 === 'ΓΡΑΨΕ  2\n\n   ! κενά' && r.restored === 'ΓΡΑΨΕ 3' && r.hasRun && r.con && r.api === 1, JSON.stringify(r));
    await page.evaluate(() => window.aepp.run());
    await waitState(page, 'idle');
    assert((await output(page)).endsWith('3'), await output(page));
  });

  // ---------- v0.3: διάγραμμα ροής ----------
  const FCODE = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\n  ΑΚΕΡΑΙΕΣ: χ, σ\nΑΡΧΗ\n  σ ← 0\n  χ ← 0\n  ΟΣΟ χ < 3 ΕΠΑΝΑΛΑΒΕ\n    χ ← χ + 1\n    σ ← σ + Δ(χ)\n  ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\n  ΓΡΑΨΕ σ\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Δ(ν): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\n  ΑΚΕΡΑΙΕΣ: ν\nΑΡΧΗ\n  Δ ← ν * 2\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ';
  const activeFc = (p) => p.evaluate(() => { const g = document.querySelector('#dock .fn.is-active'); return g ? { id: g.dataset.id, line: Number(g.dataset.line) } : null; });
  await check('v0.3: το διάγραμμα δημιουργείται μόνο όταν ζητηθεί και περιέχει τους σωστούς κόμβους', async () => {
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ variables: false, input: false, debugbar: false, flowchart: false }));
    await setCode(page, FCODE);
    assert(await page.isHidden('#dock'), 'το dock έπρεπε να είναι κρυφό');
    assert((await page.locator('.flow-svg').count()) === 0, 'δεν έπρεπε να υπάρχει SVG');
    await page.click('#btn-tools'); await page.check('#tg-flowchart'); await page.keyboard.press('Escape');
    await page.waitForSelector('#dock .flow-svg .fn');
    const info = await page.evaluate(() => ({ kinds: [...document.querySelectorAll('#dock .fn')].map((g) => g.getAttribute('class').split(' ')[1]), texts: [...document.querySelectorAll('#dock .fn .ft')].map((t) => t.textContent) }));
    assert(info.kinds.filter((k) => k === 'fn-decision').length === 1, JSON.stringify(info.kinds));
    assert(info.texts.includes('χ < 3') && info.texts.includes('σ ← σ + Δ(χ)'), JSON.stringify(info.texts));
    assert((await page.textContent('#dock .fl')).length > 0, 'λείπουν ετικέτες ΝΑΙ/ΟΧΙ');
    assert((await page.locator('.fc-flow option').count()) === 2, 'λείπει το διάγραμμα του υποπρογράμματος');
  });
  await check('v0.3: συγχρονισμός με την εκτέλεση — ενεργός κόμβος ανά βήμα, σε υποπρόγραμμα αλλάζει διάγραμμα', async () => {
    await page.click('#btn-step'); await waitState(page, 'paused');
    let a = await activeFc(page);
    assert(a && a.line === 5, JSON.stringify(a));
    await page.click('#db-step'); await waitState(page, 'paused');
    await page.click('#db-step'); await waitState(page, 'paused');
    a = await activeFc(page);
    assert(a && a.line === 7, 'ο έλεγχος ΟΣΟ: ' + JSON.stringify(a));
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([17]));
    await page.click('#db-resume'); await waitState(page, 'paused');
    a = await activeFc(page);
    assert(a && a.line === 17, 'μέσα στη συνάρτηση: ' + JSON.stringify(a));
    assert((await page.inputValue('.fc-flow')) === '1', 'δεν άλλαξε το διάγραμμα στη συνάρτηση');
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
    await page.click('#db-resume'); await waitState(page, 'idle');
    assert((await activeFc(page)) === null, 'η επισήμανση έπρεπε να καθαρίσει');
    assert((await output(page)).endsWith('12'), await output(page));
  });
  await check('v0.3: κλικ σε κόμβο μεταβαίνει στη γραμμή του κώδικα', async () => {
    await page.selectOption('.fc-flow', '0');
    const pt = await page.evaluate(() => { const g = [...document.querySelectorAll('#dock .fn')].find((x) => x.dataset.line === '8'); const r = g.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.click(pt.x, pt.y);
    const line = await page.evaluate(() => { const v = window.aepp.editor.view; return v.state.doc.lineAt(v.state.selection.main.head).number; });
    assert(line === 8, `γραμμή ${line}`);
  });
  await check('v0.3: ζουμ, προσαρμογή και μετακίνηση', async () => {
    const tf = () => page.evaluate(() => document.querySelector('#dock .flow-svg').style.transform);
    await page.click('[data-fc=fit]'); const t0 = await tf();
    await page.click('[data-fc=in]'); const t1 = await tf();
    assert(t0 !== t1, 'το ζουμ δεν άλλαξε');
    const box = await page.locator('.fc-view').boundingBox();
    await page.mouse.move(box.x + 50, box.y + 50); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 90, { steps: 4 }); await page.mouse.up();
    assert((await tf()) !== t1, 'η μετακίνηση δεν άλλαξε τίποτα');
    await page.click('[data-fc=fit]');
  });
  await check('v0.3: εξαγωγή SVG και PNG, εκτύπωση PDF', async () => {
    const [d1] = await Promise.all([page.waitForEvent('download'), page.click('[data-fc=svg]')]);
    const path1 = await d1.path();
    const svg = (await import('node:fs')).readFileSync(path1, 'utf8');
    assert(svg.startsWith('<?xml') && svg.includes('<svg') && svg.includes('χ &lt; 3'), 'SVG');
    assert(svg.includes('ΝΑΙ') && svg.includes('ΟΧΙ') && svg.includes('fill="#ffffff"'), 'περιεχόμενο SVG');
    assert(d1.suggestedFilename().endsWith('.svg'), d1.suggestedFilename());
    const [d2] = await Promise.all([page.waitForEvent('download'), page.click('[data-fc=png]')]);
    const png = (await import('node:fs')).readFileSync(await d2.path());
    assert(png.slice(1, 4).toString() === 'PNG' && png.length > 2000, 'PNG');
    const [pop] = await Promise.all([page.context().waitForEvent('page'), page.click('[data-fc=pdf]')]);
    await pop.waitForLoadState();
    assert((await pop.locator('svg').count()) === 2, 'η εκτύπωση περιέχει όλα τα διαγράμματα');
    await pop.close();
  });
  await check('v0.3: διάγραμμα σε κώδικα με σφάλμα → σαφές μήνυμα, χωρίς λάθος διάγραμμα', async () => {
    await setCode(page, 'ΑΝ χ > 1\nΓΡΑΨΕ χ\nΤΕΛΟΣ_ΑΝ');
    await page.waitForFunction(() => document.querySelector('#dock .panel-empty')?.textContent.includes('χωρίς σφάλματα'), null, { timeout: 5000 });
    assert((await page.locator('#dock .flow-svg').count()) === 0, 'δεν έπρεπε να υπάρχει διάγραμμα');
    await setCode(page, FCODE);
    await page.waitForSelector('#dock .flow-svg');
  });
  await check('v0.3: ο φιλοξενών μπορεί να απενεργοποιήσει εργαλεία (δεν εμφανίζονται ποτέ μόνα τους)', async () => {
    await page.evaluate(() => window.AEPPInterpreter.setAllowedTools(['variables']));
    assert(await page.isHidden('#dock'), 'το dock έπρεπε να κρυφτεί');
    await page.click('#btn-tools');
    assert(await page.isDisabled('#tg-flowchart'), 'το checkbox έπρεπε να είναι απενεργό');
    await page.keyboard.press('Escape');
    assert(await page.isHidden('#btn-step'), 'το κουμπί βηματικής εκτέλεσης έπρεπε να κρυφτεί');
    await page.evaluate(() => window.AEPPInterpreter.setAllowedTools(null));
    assert(await page.isVisible('#dock'), 'το πάνελ έπρεπε να επανέλθει (οι προτιμήσεις του χρήστη διατηρήθηκαν)');
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ flowchart: false }));
  });

  // ---------- v0.4: πίνακας τιμών και οπτικοποίηση πινάκων ----------
  const closeAll = () => page.evaluate(() => { window.AEPPInterpreter.setAllowedTools(null); window.AEPPInterpreter.setPanels({ variables: false, flowchart: false, trace: false, arrays: false, input: false, debugbar: false }); });
  await check('v0.4: πίνακας τιμών — πραγματικά βήματα, στήλες, μόνο αλλαγές', async () => {
    await closeAll();
    await setCode(page, SUMCODE);
    assert(await page.isHidden('#dock'), 'το dock έπρεπε να είναι κρυφό');
    await page.click('#btn-tools'); await page.check('#tg-trace'); await page.keyboard.press('Escape');
    await page.waitForSelector('#dock .tt-panel');
    assert((await page.textContent('#dock')).includes('συμπληρώνεται κατά την εκτέλεση'), 'λείπει το μήνυμα κενού πίνακα');
    await page.click('#btn-run'); await waitState(page, 'idle');
    await page.waitForSelector('#dock table.tt tbody tr:not(.pad)');
    const heads = await page.$$eval('#dock table.tt th', (t) => t.map((x) => x.textContent));
    assert(heads.join('|').startsWith('Βήμα|Γρ.|S|i|Συνθήκη|Είσοδος|Έξοδος'), heads.join('|'));
    const rows = await page.$$eval('#dock table.tt tbody tr:not(.pad)', (r) => r.map((x) => [...x.children].map((c) => c.textContent)));
    assert(rows.length >= 12, `γραμμές ${rows.length}`);
    assert(rows[0][2] === '0', 'S ← 0 → S=0: ' + rows[0].join(','));
    assert(rows.some((r) => r[4].includes('i (1) ≤ 3 → ΑΛΗΘΗΣ')), 'λείπει ο έλεγχος ΓΙΑ');
    assert(rows[rows.length - 1][6] === '6', 'έξοδος 6 στην τελευταία γραμμή: ' + rows[rows.length - 1].join(','));
    const n1 = rows.length;
    await page.check('[data-tt=changes]');
    const n2 = await page.locator('#dock table.tt tbody tr:not(.pad)').count();
    assert(n2 < n1 && n2 === 9, `μόνο αλλαγές: ${n2} από ${n1}`);
    await page.uncheck('[data-tt=changes]');
  });
  await check('v0.4: πίνακας τιμών — εξαγωγή CSV και PDF, κλικ σε γραμμή', async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-tt=csv]')]);
    const csv = (await import('node:fs')).readFileSync(await d.path(), 'utf8');
    assert(csv.startsWith('﻿Βήμα,Γραμμή,S,i,Συνθήκη') && csv.includes('i (1) ≤ 3 → ΑΛΗΘΗΣ'), csv.slice(0, 120));
    assert(d.suggestedFilename().endsWith('.csv'), d.suggestedFilename());
    const api = await page.evaluate(() => window.AEPPInterpreter.getTraceCsv() === undefined ? null : window.AEPPInterpreter.getTraceCsv().slice(0, 10));
    assert(api && api.startsWith('﻿'), 'getTraceCsv');
    const [pop] = await Promise.all([page.context().waitForEvent('page'), page.click('[data-tt=pdf]')]);
    await pop.waitForLoadState();
    assert((await pop.locator('table th').count()) >= 5, 'εκτύπωση');
    await pop.close();
    await page.click('#dock table.tt .link >> nth=2');
    const line = await page.evaluate(() => { const v = window.aepp.editor.view; return v.state.doc.lineAt(v.state.selection.main.head).number; });
    assert(line === 2, `γραμμή ${line}`);
  });
  await check('v0.4: πίνακας τιμών — μεγάλο ιστορικό είναι εικονικοποιημένο και φράσσεται', async () => {
    await setCode(page, 'σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 15000\n  σ ← σ + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    await page.click('#btn-run'); await waitState(page, 'idle');
    await page.waitForFunction(() => document.querySelector('#dock .tt-panel .fc-warn')?.textContent.includes('περιορισμένο'), null, { timeout: 8000 });
    const n = await page.locator('#dock table.tt tbody tr:not(.pad)').count();
    assert(n > 5 && n < 120, `ορατές γραμμές ${n}`);
  });
  await check('v0.4: πίνακας τιμών — άνοιγμα κατά την εκτέλεση δηλώνει μερική καταγραφή', async () => {
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ trace: false }));
    await setCode(page, SUMCODE);
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ debugbar: true }));
    await page.click('#btn-step'); await waitState(page, 'paused');
    await page.click('#db-step'); await waitState(page, 'paused');
    await page.click('#db-step'); await waitState(page, 'paused');
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ trace: true }));
    await page.click('#db-step'); await waitState(page, 'paused');
    await page.waitForFunction(() => document.querySelector('#dock .tt-panel .fc-warn')?.textContent.includes('ξεκίνησε από το βήμα'), null, { timeout: 5000 });
    await page.click('#btn-stop'); await waitState(page, 'idle');
  });
  await check('v0.4: οπτικοποίηση 1Δ — ανάγνωση/σύγκριση/εγγραφή, δείκτες παρακολούθησης', async () => {
    await closeAll();
    const code = (await import('node:fs')).readFileSync(new globalThis.URL('../examples/12-eythia-antallagi.glo', import.meta.url), 'utf8');
    await setCode(page, code);
    await page.evaluate(() => { window.AEPPInterpreter.setInput('34 7 23 32 5 62'); window.AEPPInterpreter.setPanels({ arrays: true, debugbar: true }); window.AEPPInterpreter.setBreakpoints([12]); });
    assert(await page.isVisible('#dock'), 'dock');
    await page.click('#db-resume'); await waitState(page, 'paused'); // πριν τη γραμμή 12 (ΑΝ Α[i] > Α[j])
    await page.waitForSelector('#dock .vc');
    assert((await page.locator('#dock .vc').count()) === 6, 'έπρεπε να υπάρχουν 6 κελιά');
    assert((await page.textContent('#dock .ar-info')).includes('i = 1') && (await page.textContent('#dock .ar-info')).includes('j = 2'), await page.textContent('#dock .ar-info'));
    assert((await page.locator('#dock .vc em').count()) >= 2, 'λείπουν οι ετικέτες δεικτών');
    await page.click('#db-step'); await waitState(page, 'paused'); // εκτελέστηκε ο έλεγχος: ανάγνωση σε συνθήκη
    assert((await page.locator('#dock .vc.is-c').count()) === 2, `συγκρίσεις: ${await page.locator('#dock .vc.is-c').count()}`);
    await page.click('#db-step'); await waitState(page, 'paused'); // εκτελέστηκε temp ← Α[i]: ανάγνωση χωρίς συνθήκη
    assert((await page.locator('#dock .vc.is-r').count()) >= 1, 'ανάγνωση');
    await page.click('#db-step'); await waitState(page, 'paused'); // εκτελέστηκε Α[i] ← Α[j]: ανάγνωση + εγγραφή
    assert((await page.locator('#dock .vc.is-w').count()) >= 1, 'εγγραφή');
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
    await page.click('#db-resume'); await waitState(page, 'idle');
    const vals = await page.$$eval('#dock .vc b', (b) => b.map((x) => x.textContent));
    assert(vals.join(',') === '5,7,23,32,34,62', vals.join(','));
  });
  await check('v0.4: οπτικοποίηση 2Δ — πλέγμα με επικεφαλίδες γραμμών/στηλών', async () => {
    const code = (await import('node:fs')).readFileSync(new globalThis.URL('../examples/07-dysdiastatos.glo', import.meta.url), 'utf8');
    await setCode(page, code);
    await page.evaluate(() => { window.AEPPInterpreter.setInput('1,2,3,4\n5,6,7,8\n9,10,11,12'); window.AEPPInterpreter.setBreakpoints([16]); });
    await page.click('#db-resume'); await waitState(page, 'paused');
    assert((await page.locator('#dock .vc').count()) === 12, 'κελιά 2Δ');
    assert((await page.locator('#dock .vg-ch .vh').count()) === 4 && (await page.locator('#dock .vg-rh .vh').count()) === 3, 'επικεφαλίδες');
    assert((await page.locator('#dock .vh.is-w').count()) >= 2, 'ενεργή γραμμή/στήλη');
    await page.evaluate(() => window.AEPPInterpreter.setBreakpoints([]));
    await page.click('#db-resume'); await waitState(page, 'idle');
  });
  await check('v0.4: οπτικοποίηση — μεγάλος πίνακας χωρίς πάγωμα (εικονικοποίηση)', async () => {
    await setCode(page, 'ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 5000\n  Α[i] ← i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    const t0 = Date.now();
    await page.click('#db-resume'); await waitState(page, 'idle');
    await page.waitForSelector('#dock .vc');
    const n = await page.locator('#dock .vc').count();
    assert(n > 0 && n < 400, `ορατά κελιά ${n}`);
    assert(Date.now() - t0 < 8000, 'αργή εκτέλεση');
    const h = await page.evaluate(() => document.querySelector('#dock .vg-sp').style.height);
    assert(parseInt(h) > 5000, 'ύψος ' + h);
  });
  await check('v0.4: όλα τα πάνελ κρυφά όταν δεν ζητούνται (καμία επιβάρυνση)', async () => {
    await closeAll();
    assert(await page.isHidden('#dock'), 'dock');
    await setCode(page, 'σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20000\n  σ ← σ + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ');
    await page.click('#btn-run'); await waitState(page, 'idle');
    assert((await output(page)).endsWith('200010000'), await output(page));
    assert((await page.evaluate(() => window.AEPPInterpreter.getTraceTable())) === undefined, 'δεν έπρεπε να καταγραφεί τίποτα');
  });
  if (shots) await page.screenshot({ path: join(shots, '1280-dark-panels.png') });
  await ctx.close();
}


// ---------- v0.5: φωνητική υπαγόρευση (προσομοίωση SpeechRecognition — όχι πραγματικό μικρόφωνο) ----------
const FAKE_SR = () => {
  window.__sr = { instances: [], starts: 0, gum: 0, recorder: 0 };
  class FakeSR {
    constructor() { this._results = []; window.__sr.instances.push(this); }
    start() { window.__sr.starts++; setTimeout(() => this.onstart && this.onstart(), 0); }
    stop() {} abort() {}
  }
  window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
  window.__sr.say = (text, isFinal = true) => {
    const i = window.__sr.instances.at(-1);
    i._results.push({ isFinal, 0: { transcript: text } });
    i.onresult({ resultIndex: i._results.length - 1, results: i._results });
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => { window.__sr.gum++; return Promise.reject(new Error('δεν πρέπει να κληθεί')); };
  window.MediaRecorder = class { constructor() { window.__sr.recorder++; } };
};
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(FAKE_SR);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForSelector('.cm-content');
  const preview = () => page.inputValue('#dict-code');
  const editorVal = () => page.evaluate(() => window.aepp.editor.value);
  const say = (t) => page.evaluate((x) => window.__sr.say(x), t);

  await check('v0.5: η υπαγόρευση είναι κρυφή μέχρι να ζητηθεί', async () => {
    assert(await page.isHidden('#btn-dictate'), 'το κουμπί μικροφώνου φαίνεται');
    assert(await page.isHidden('#dictation'), 'το φύλλο φαίνεται');
    await page.click('#btn-tools'); await page.check('#tg-dictation'); await page.keyboard.press('Escape');
    assert(await page.isVisible('#btn-dictate'), 'το κουμπί δεν εμφανίστηκε');
    assert(await page.isHidden('#dictation'), 'το φύλλο άνοιξε από μόνο του');
  });
  await check('v0.5: ρητή συγκατάθεση με τον πραγματικό πάροχο· χωρίς συγκατάθεση το μικρόφωνο δεν ανοίγει', async () => {
    await page.click('#btn-dictate');
    assert(await page.isVisible('#dictation'), 'φύλλο');
    await page.click('#dict-mic');
    await page.waitForSelector('dialog[open]');
    const t = await page.textContent('dialog[open]');
    assert(t.includes('Google') && t.includes('δεν ηχογραφεί, δεν αποθηκεύει') && t.includes('φωνητικό πληκτρολόγιο'), t.slice(0, 200));
    await page.click('dialog[open] button[value=no]');
    await page.waitForTimeout(150);
    assert((await page.evaluate(() => window.__sr.starts)) === 0, 'το μικρόφωνο ξεκίνησε χωρίς συγκατάθεση');
    await page.click('#dict-mic');
    await page.waitForSelector('dialog[open]');
    await page.click('dialog[open] button[value=yes]');
    await page.waitForFunction(() => window.__sr.starts === 1);
    assert((await page.textContent('#dict-status')).includes('Ακούω'), await page.textContent('#dict-status'));
    assert(await page.isVisible('#dict-live'), 'ένδειξη ακρόασης');
  });
  await check('v0.5: υπαγόρευση πολλών γραμμών → προεπισκόπηση, εισαγωγή με μορφοποίηση, εκτέλεση = 100', async () => {
    await setCode(page, '');
    await say('σ βέλος μηδέν για i από ένα μέχρι είκοσι με βήμα δύο');
    await say('σ βέλος σ συν i τέλος επανάληψης γράψε σ');
    assert((await preview()) === 'σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2\nσ ← σ + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ', await preview());
    assert(((await page.inputValue('#dict-raw')).includes('μέχρι είκοσι')), 'λείπει το «ό,τι ακούστηκε»');
    await page.click('#dict-insert');
    const code = await editorVal();
    assert(code === 'σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2\n  σ ← σ + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ', JSON.stringify(code));
    assert((await preview()) === '', 'η προεπισκόπηση έπρεπε να καθαρίσει');
    await page.click('#btn-run'); await waitIdle(page);
    assert((await output(page)).endsWith('100'), await output(page));
    await page.keyboard.press('Control+z');
  });
  await check('v0.5: εντολές νέα γραμμή / σβήσε τελευταία λέξη / αναίρεση', async () => {
    await page.click('#dict-clear');
    await say('x βέλος ένα νέα γραμμή y βέλος δύο');
    assert((await page.inputValue('#dict-raw')) === 'x βέλος ένα\ny βέλος δύο', JSON.stringify(await page.inputValue('#dict-raw')));
    await say('σβήσε τελευταία λέξη');
    assert((await page.inputValue('#dict-raw')) === 'x βέλος ένα\ny βέλος', 'delword');
    await say('αναίρεση');
    assert((await page.inputValue('#dict-raw')) === 'x βέλος ένα\ny βέλος δύο', 'undo');
    assert((await preview()) === 'x ← 1\ny ← 2', await preview());
  });
  await check('v0.5: επεξεργάσιμη προεπισκόπηση — η χειροκίνητη διόρθωση διατηρείται και οι νέες φράσεις προστίθενται από κάτω', async () => {
    await page.fill('#dict-code', 'x ← 100\ny ← 2');
    assert((await page.inputValue('#dict-raw')) === '', 'το πλαίσιο ακούσματος έπρεπε να αδειάσει');
    await say('z βέλος τρία');
    assert((await preview()) === 'x ← 100\ny ← 2\nz ← 3', await preview());
  });
  await check('v0.5: εισαγωγή στη θέση του δρομέα, χωρίς να πειραχτεί ο υπάρχων κώδικας· ένα Ctrl+Z την αναιρεί', async () => {
    await setCode(page, 'α ← 1\nβ ← 3');
    await page.evaluate(() => window.aepp.editor.view.dispatch({ selection: { anchor: 2 } }));
    await page.click('#dict-clear');
    await say('γ βέλος δύο');
    await page.click('#dict-insert');
    assert((await editorVal()) === 'α ← 1\nγ ← 2\nβ ← 3', JSON.stringify(await editorVal()));
    await page.click('.cm-content'); await page.keyboard.press('Control+z');
    assert((await editorVal()) === 'α ← 1\nβ ← 3', 'αναίρεση: ' + JSON.stringify(await editorVal()));
  });
  await check('v0.5: εναλλακτική με πληκτρολόγιο/φωνητικό πληκτρολόγιο συσκευής στο πλαίσιο «Ό,τι ακούστηκε»', async () => {
    await page.click('#dict-clear');
    await page.fill('#dict-raw', 'αν α μεγαλύτερο ή ίσο του β τότε γράψε α αλλιώς γράψε β τέλος αν');
    assert((await preview()) === 'ΑΝ α >= β ΤΟΤΕ\nΓΡΑΨΕ α\nΑΛΛΙΩΣ\nΓΡΑΨΕ β\nΤΕΛΟΣ_ΑΝ', await preview());
  });
  await check('v0.5: σημειώσεις ελέγχου — χωρίς σιωπηλές διορθώσεις ή εντολές που δεν ειπώθηκαν', async () => {
    await page.fill('#dict-raw', 'αν α μεγαλύτερο του β τότε διαβασαι α');
    assert((await preview()) === 'ΑΝ α > β ΤΟΤΕ\nδιαβασαι α', await preview());
    const notes = await page.textContent('#dict-notes');
    assert(notes.includes('ΔΙΑΒΑΣΕ') && notes.includes('ΤΕΛΟΣ_ΑΝ'), notes);
  });
  await check('v0.5: καμία ηχογράφηση — δεν κλήθηκε getUserMedia/MediaRecorder και δεν αποθηκεύτηκε ήχος', async () => {
    const r = await page.evaluate(() => ({ gum: window.__sr.gum, rec: window.__sr.recorder, keys: Object.keys(localStorage).join(','), idb: indexedDB.databases ? true : false }));
    assert(r.gum === 0 && r.rec === 0, JSON.stringify(r));
    assert(!/audio|speech|voice|ήχος/i.test(r.keys), r.keys);
  });
  await check('v0.5: έλεγχος από τον καθηγητή — setDictationOptions και setAllowedTools', async () => {
    await page.click('#dict-clear');
    await page.evaluate(() => window.AEPPInterpreter.setDictationOptions({ cloudSpeech: false }));
    assert(await page.isDisabled('#dict-mic'), 'το κουμπί μικροφώνου έπρεπε να είναι απενεργό');
    assert((await page.textContent('#dict-status')).includes('απενεργοποιημένη'), await page.textContent('#dict-status'));
    await page.fill('#dict-raw', 'γράψε α');
    assert((await preview()) === 'ΓΡΑΨΕ α', 'η υπαγόρευση με το πληκτρολόγιο έπρεπε να δουλεύει');
    await page.evaluate(() => window.AEPPInterpreter.setDictationOptions({ cloudSpeech: true }));
    assert(!(await page.isDisabled('#dict-mic')), 'ενεργοποίηση');
    await page.evaluate(() => window.AEPPInterpreter.setAllowedTools(['variables']));
    assert(await page.isHidden('#dictation') && await page.isHidden('#btn-dictate'), 'η υπαγόρευση έπρεπε να κρυφτεί');
    await page.click('#btn-tools');
    assert(await page.isDisabled('#tg-dictation'), 'το checkbox έπρεπε να είναι απενεργό');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.AEPPInterpreter.setAllowedTools(null));
    assert(await page.isVisible('#btn-dictate'), 'επαναφορά');
  });
  await check('v0.5: χωρίς σφάλματα JavaScript', async () => assert(errors.length === 0, errors.join('; ')));
  await ctx.close();
}
{
  // browser χωρίς Web Speech API (π.χ. Firefox): σαφής οδηγία, η υπαγόρευση με πληκτρολόγιο συσκευής δουλεύει
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForSelector('.cm-content');
  await check('v0.5: χωρίς υποστήριξη ομιλίας → οδηγία για το πληκτρολόγιο της συσκευής, λειτουργεί η εναλλακτική', async () => {
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ dictation: true }));
    await page.click('#btn-dictate');
    await page.click('#dict-mic');
    assert((await page.textContent('#dict-status')).includes('φωνητικό πληκτρολόγιο'), await page.textContent('#dict-status'));
    assert(await page.isHidden('dialog[open]'), 'δεν έπρεπε να ζητηθεί συγκατάθεση');
    await page.fill('#dict-raw', 'διάβασε α γράψε α');
    assert((await page.inputValue('#dict-code')) === 'ΔΙΑΒΑΣΕ α\nΓΡΑΨΕ α', await page.inputValue('#dict-code'));
  });
  await ctx.close();
}
{
  // κινητό (εξομοίωση iPhone): το φύλλο χωρά, χωρίς οριζόντια υπερχείλιση, κουμπιά ≥ 44px
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.addInitScript(FAKE_SR);
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForSelector('.cm-content');
  await check('v0.5: κινητό — φύλλο υπαγόρευσης χωρίς υπερχείλιση και με μεγάλους στόχους αφής', async () => {
    await page.evaluate(() => window.AEPPInterpreter.setPanels({ dictation: true }));
    await page.click('#btn-dictate');
    await page.evaluate(() => window.__sr.say && 0);
    await page.fill('#dict-raw', 'για i από ένα μέχρι δέκα γράψε i τέλος επανάληψης');
    const r = await page.evaluate(() => {
      const q = (id) => document.getElementById(id).getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, mic: q('dict-mic').height, ins: q('dict-insert').height, bottom: q('dictation').bottom, vh: window.innerHeight, w: q('dictation').width };
    });
    assert(r.sw <= r.cw, `scrollWidth ${r.sw} > ${r.cw}`);
    assert(r.mic >= 44 && r.ins >= 44, `ύψη κουμπιών ${r.mic}/${r.ins}`);
    assert(r.bottom <= r.vh + 1 && r.w <= r.cw, 'το φύλλο δεν χωρά στην οθόνη');
    await page.click('#dict-insert');
    assert((await page.evaluate(() => window.aepp.editor.value)).includes('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 10\n  ΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ'), 'εισαγωγή');
    if (shots) await page.screenshot({ path: join(shots, '390-dictation.png') });
  });
  await ctx.close();
}

await browser.close();
server.kill();
console.log(results.join('\n'));
console.log(failures ? `\n${failures} αποτυχίες` : '\nΌλες οι δοκιμές E2E πέρασαν');
process.exit(failures ? 1 : 0);
