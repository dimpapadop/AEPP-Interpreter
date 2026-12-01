import './ui/styles.css';
import { openSearchPanel } from '@codemirror/search';
import { compile, convertInput, isArray, type CompileResult, type Diagnostic, type FreeVariable, type Mode, type Value } from './engine';
import { CodeEditor } from './ui/editor';
import { ConsoleView } from './ui/console';
import { InputPanel } from './ui/inputPanel';
import { loadPrefs, savePrefs, safeRead, safeSet, PRESETS, type Prefs, type Theme } from './ui/prefs';
import { formatSource } from './ui/format';
import { EXAMPLES } from './ui/examples';
import { copyText, download, readTextFile } from './ui/files';
import type { FromWorker, ToWorker } from './worker/protocol';

const VERSION = '0.1.0';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $('app');
const prefs = loadPrefs();
const persist = () => savePrefs(prefs);
const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

// ---------- Κώδικας & αυτόματη αποθήκευση ----------
const SRC_KEY = 'aepp.source';
const ORIG_KEY = 'aepp.original';
const NAME_KEY = 'aepp.filename';
const initial = EXAMPLES[0]?.source ?? '';
let original = safeRead(ORIG_KEY) ?? initial;
let fileName = safeRead(NAME_KEY) ?? 'πρόγραμμα.glo';
let saveTimer: ReturnType<typeof setTimeout>;

const lintCache = { src: '', mode: '' as Mode, res: undefined as CompileResult | undefined };
function compileCached(src: string): CompileResult {
  if (lintCache.res && lintCache.src === src && lintCache.mode === prefs.mode) return lintCache.res;
  const res = compile(src, prefs.mode);
  Object.assign(lintCache, { src, mode: prefs.mode, res });
  updateDialectBadge(res);
  return res;
}

const editor = new CodeEditor({
  parent: $('editor'),
  doc: safeRead(SRC_KEY) ?? initial,
  fontSize: prefs.fontSize,
  wrap: prefs.wrap,
  onChange: (doc) => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => safeSet(SRC_KEY, doc), 300);
  },
  lint: (doc) => compileCached(doc).diagnostics,
  onRun: () => void run(),
  onStop: () => stop(),
  onSave: () => saveFile(),
});

function updateDialectBadge(res: CompileResult) {
  const b = $('dialect-badge');
  if (!res.program) { b.textContent = ''; return; }
  const p = res.program;
  b.textContent = p.dialect === 'glossa' ? (prefs.mode === 'glossa' ? 'ΓΛΩΣΣΑ · αυστηρή' : 'ΓΛΩΣΣΑ') : p.dialect === 'pseudo' ? 'Ψευδογλώσσα' : 'Τμήμα κώδικα';
}
function setFileName(n: string) {
  fileName = n || 'πρόγραμμα.glo';
  $('file-name').textContent = fileName;
  safeSet(NAME_KEY, fileName);
}
setFileName(fileName);

function loadSource(src: string, name: string, asOriginal = true) {
  editor.setValue(src);
  setFileName(name);
  if (asOriginal) { original = src; safeSet(ORIG_KEY, src); }
  safeSet(SRC_KEY, src);
  editor.markError(null);
}

// ---------- Κονσόλα ----------
const con = new ConsoleView($('console'));
con.onLineClick = (line) => { if (isMobile()) setTab('code'); editor.goToLine(line); };

// ---------- Πάνελ δεδομένων ----------
const dataPane = $('pane-data');
const inputPanel = new InputPanel(dataPane, prefs, persist, () => setPanel('input', false));

// ---------- Θέμα, γραμματοσειρά ----------
function applyTheme(t: Theme) {
  prefs.theme = t;
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  document.querySelectorAll<HTMLButtonElement>('[data-theme-set]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeSet === t)));
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#151922' : '#ffffff');
  persist();
}
function applyFont(px: number) {
  prefs.fontSize = Math.min(28, Math.max(11, px));
  editor.setFontSize(prefs.fontSize);
  document.documentElement.style.setProperty('--console-font', `${Math.max(12, prefs.fontSize - 1)}px`);
  $('font-size').textContent = String(prefs.fontSize);
  persist();
}
applyTheme(prefs.theme);
applyFont(prefs.fontSize);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(prefs.theme));

// ---------- Προαιρετικά πάνελ ----------
const KEYWORDS: [string, string, string?][] = [
  ['←', ' ← ', 'op'], ['≤', ' <= ', 'op'], ['≥', ' >= ', 'op'], ['<>', ' <> ', 'op'], ['DIV', ' DIV '], ['MOD', ' MOD '],
  ['ΚΑΙ', ' ΚΑΙ '], ['Ή', ' Ή '], ['ΟΧΙ', 'ΟΧΙ '], ['ΑΝ', 'ΑΝ '], ['ΤΟΤΕ', ' ΤΟΤΕ'], ['ΓΙΑ', 'ΓΙΑ '], ['ΟΣΟ', 'ΟΣΟ '],
  ['ΔΙΑΒΑΣΕ', 'ΔΙΑΒΑΣΕ '], ['ΓΡΑΨΕ', 'ΓΡΑΨΕ '], ['[', '[', 'op'], [']', ']', 'op'], ['(', '(', 'op'], [')', ')', 'op'], ["'", "'", 'op'], [',', ', ', 'op'],
  ['ΤΕΛΟΣ_ΑΝ', 'ΤΕΛΟΣ_ΑΝ'], ['ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ'], ['ΑΛΛΙΩΣ', 'ΑΛΛΙΩΣ'], ['ΜΕ_ΒΗΜΑ', ' ΜΕ_ΒΗΜΑ '],
];
const kb = $('keywordbar');
kb.innerHTML = KEYWORDS.map(([label, , cls], i) => `<button type="button" class="kw ${cls ?? ''}" data-i="${i}" aria-label="Εισαγωγή ${label}">${label}</button>`).join('');
kb.addEventListener('pointerdown', (e) => e.preventDefault()); // διατήρηση εστίασης/πληκτρολογίου
kb.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
  if (b) editor.insert(KEYWORDS[Number(b.dataset.i)][1]);
});

function setPanel(which: 'input' | 'keywords', on: boolean, fromPreset = false) {
  prefs.panels[which] = on;
  if (!fromPreset) prefs.preset = 'custom';
  syncPanels();
  persist();
}
function syncPanels() {
  dataPane.hidden = !prefs.panels.input;
  $('tab-data').hidden = !prefs.panels.input;
  kb.hidden = !prefs.panels.keywords;
  ($('tg-input') as HTMLInputElement).checked = prefs.panels.input;
  ($('tg-keywords') as HTMLInputElement).checked = prefs.panels.keywords;
  ($('preset') as HTMLSelectElement).value = prefs.preset;
  if (!prefs.panels.input && app.dataset.tab === 'data') setTab('code');
}
$('tg-input').onchange = (e) => setPanel('input', (e.target as HTMLInputElement).checked);
$('tg-keywords').onchange = (e) => setPanel('keywords', (e.target as HTMLInputElement).checked);
$('preset').onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value as Prefs['preset'];
  prefs.preset = v;
  if (v !== 'custom') { prefs.panels = { ...PRESETS[v].panels }; }
  syncPanels();
  persist();
};
syncPanels();

// ---------- Λειτουργία γλώσσας ----------
const modeSel = $('mode') as HTMLSelectElement;
modeSel.value = prefs.mode;
modeSel.onchange = () => {
  prefs.mode = modeSel.value as Mode;
  persist();
  lintCache.res = undefined;
  compileCached(editor.value);
  editor.view.dispatch({}); // επανέλεγχος
  forceLint();
};
function forceLint() {
  const res = compileCached(editor.value);
  editor.markError(null, res.diagnostics);
}
compileCached(editor.value);

// ---------- Καρτέλες κινητού ----------
function setTab(tab: 'code' | 'output' | 'data') {
  app.dataset.tab = tab;
  document.querySelectorAll<HTMLButtonElement>('[data-tab-set]').forEach((b) => {
    if (b.dataset.tabSet === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (tab === 'output') $('output-dot').hidden = true;
}
document.querySelectorAll<HTMLButtonElement>('[data-tab-set]').forEach((b) => { b.onclick = () => setTab(b.dataset.tabSet as 'code'); });

// ---------- Εκτέλεση (Web Worker) ----------
let worker: Worker | undefined;
let running = false;
let lastDiagnostics: Diagnostic[] = [];
const statusEl = $('run-status');
const inputRow = $('input-row') as HTMLFormElement;
const inputField = $('input-field') as HTMLInputElement;

function spawnWorker() {
  worker = new Worker(new URL('./worker/engine.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<FromWorker>) => onWorkerMessage(ev.data);
  worker.onerror = (e) => {
    con.error({ kind: 'runtime', severity: 'error', message: `Εσωτερικό σφάλμα εκτελεστή: ${e.message}` });
    finishRun();
    worker?.terminate();
    worker = undefined;
  };
}
spawnWorker();

function setStatus(text: string, cls = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${cls}`;
}

function setRunning(on: boolean) {
  running = on;
  $('btn-run').hidden = on;
  $('btn-stop').hidden = !on;
}

const nf = (n: number) => n.toLocaleString('el-GR');

function onWorkerMessage(m: FromWorker) {
  switch (m.type) {
    case 'output':
      con.pushLines(m.lines);
      if (isMobile() && app.dataset.tab !== 'output') $('output-dot').hidden = false;
      break;
    case 'progress':
      setStatus(`εκτελείται… ${nf(m.steps)} βήματα`, 'is-running');
      inputPanel.setConsumed(m.consumed);
      break;
    case 'input-request': {
      con.flush();
      const typeLabel = { int: 'ακέραιος', real: 'αριθμός', bool: 'ΑΛΗΘΗΣ/ΨΕΥΔΗΣ', str: 'κείμενο', any: 'τιμή' }[m.varType];
      con.push('prompt', `ΔΙΑΒΑΣΕ ${m.name}`);
      $('input-label').textContent = `Δώστε τιμή για ${m.name} (${typeLabel}) — γραμμή ${m.line}`;
      inputRow.hidden = false;
      setStatus('αναμονή εισόδου', 'is-running');
      if (isMobile()) setTab('output');
      inputField.value = '';
      inputField.focus();
      break;
    }
    case 'done': {
      con.flush();
      inputPanel.setConsumed(m.consumed);
      const warnings = m.diagnostics.filter((d) => d.severity === 'warning');
      if (m.status === 'done') {
        setStatus(`ολοκληρώθηκε · ${nf(m.steps)} βήματα · ${(m.elapsedMs / 1000).toLocaleString('el-GR', { maximumFractionDigits: 2 })} s`, 'is-ok');
        editor.markError(null, warnings);
      } else if (m.error) {
        con.error(m.error);
        setStatus(m.error.kind === 'limit' ? 'διακόπηκε' : 'σφάλμα', 'is-error');
        editor.markError(m.error.loc?.line ?? null, [...warnings, m.error]);
      }
      finishRun();
      break;
    }
  }
}

function finishRun() {
  setRunning(false);
  inputRow.hidden = true;
  if (isMobile() && document.activeElement === inputField) inputField.blur();
}

inputRow.onsubmit = (e) => {
  e.preventDefault();
  if (!worker || !running) return;
  const v = inputField.value;
  inputRow.hidden = true;
  setStatus('εκτελείται…', 'is-running');
  post({ type: 'input', value: v });
};
inputField.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); });

function post(m: ToWorker) { worker!.postMessage(m); }

async function run() {
  if (running) return;
  const src = editor.value;
  const res = compile(src, prefs.mode);
  lastDiagnostics = res.diagnostics;
  con.flush();
  const time = new Date().toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  con.push('run', `▶ Εκτέλεση ${time}`);
  if (isMobile()) setTab('output');
  if (!res.ok) {
    const err = res.diagnostics.find((d) => d.severity === 'error')!;
    con.error(err);
    setStatus('σφάλμα', 'is-error');
    editor.markError(err.loc?.line ?? null, res.diagnostics);
    return;
  }
  for (const w of res.diagnostics.filter((d) => d.severity === 'warning')) con.error(w);
  editor.markError(null, res.diagnostics);
  let initialValues: Record<string, Value> | undefined;
  const free = res.analysis!.freeVariables;
  if (free.length) {
    const r = await askInitialValues(free);
    if (r === null) { con.push('info', 'Η εκτέλεση ακυρώθηκε.'); return; }
    initialValues = r;
  }
  if (!worker) spawnWorker();
  setRunning(true);
  setStatus('εκτελείται…', 'is-running');
  inputPanel.setConsumed(0);
  const interactive = inputPanel.interactive;
  post({
    type: 'run', source: src, mode: prefs.mode, decimalComma: prefs.input.decimalComma, initialValues,
    input: { interactive, values: interactive ? [] : inputPanel.getValues(), onExhausted: prefs.input.onExhausted },
  });
}

function stop() {
  if (!running) return;
  worker?.terminate();
  worker = undefined;
  con.flush();
  con.error({ kind: 'limit', severity: 'error', message: 'Η εκτέλεση διακόπηκε από τον χρήστη.' });
  setStatus('διακόπηκε', 'is-error');
  finishRun();
  spawnWorker();
}

$('btn-run').onclick = () => void run();
$('btn-stop').onclick = () => stop();
$('btn-clear').onclick = () => { con.clear(); setStatus(''); };
$('btn-copy').onclick = async () => { const ok = await copyText(con.text); setStatus(ok ? 'αντιγράφηκε' : 'η αντιγραφή απέτυχε'); };
$('btn-export').onclick = () => download('exodos.txt', `${con.text}\n`);

// ---------- Αρχικές τιμές ελεύθερων μεταβλητών τμήματος κώδικα ----------
const remembered: Record<string, string> = {};
const dlg = $('dlg') as HTMLDialogElement;
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function askInitialValues(free: FreeVariable[]): Promise<Record<string, Value> | null> {
  return new Promise((resolve) => {
    dlg.innerHTML = `<form method="dialog" class="dlg-body">
      <div class="dlg-head"><h2>Αρχικές τιμές</h2></div>
      <div class="dlg-content">
        <p>Το τμήμα κώδικα χρησιμοποιεί ${free.length === 1 ? 'τη μεταβλητή' : 'τις μεταβλητές'} χωρίς να ${free.length === 1 ? 'της' : 'τους'} δίνει τιμή. Δώστε αρχικές τιμές ή αφήστε κενό για να εκτελεστεί ως έχει (θα προκύψει σφάλμα όταν χρησιμοποιηθεί η τιμή).</p>
        ${free.map((f, i) => `<label class="field"><span><b>${escHtml(f.name)}</b> ${f.isArray ? (f.dimsCount > 1 ? '— πίνακας 2Δ: γραμμές με «;», τιμές με κενό' : '— πίνακας: τιμές με κενό ή κόμμα') : ''}</span>
          <input data-i="${i}" autocomplete="off" spellcheck="false" value="${escHtml(remembered[f.key] ?? '')}" placeholder="${f.isArray ? (f.dimsCount > 1 ? '1 2 3; 4 5 6' : '5 8 2 9') : 'π.χ. 10'}" /></label>`).join('')}
        <p class="meta">Οι τιμές δεν εισάγονται στον κώδικα — ισχύουν μόνο για αυτή την εκτέλεση.</p>
      </div>
      <div class="dlg-foot"><button class="btn" value="cancel">Ακύρωση</button><button class="btn btn-primary" value="ok">Εκτέλεση</button></div>
    </form>`;
    const form = dlg.querySelector('form')!;
    let result: Record<string, Value> | null = null;
    form.onsubmit = (e) => {
      const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      if (submitter?.value !== 'ok') { result = null; return; }
      const vals: Record<string, Value> = {};
      try {
        dlg.querySelectorAll<HTMLInputElement>('input[data-i]').forEach((inp) => {
          const f = free[Number(inp.dataset.i)];
          const raw = inp.value.trim();
          remembered[f.key] = raw;
          if (!raw) return;
          vals[f.key] = f.isArray ? parseArray(raw, f.dimsCount) : scalar(raw);
        });
      } catch (err) {
        e.preventDefault();
        alert((err as Error).message);
        return;
      }
      result = vals;
    };
    dlg.onclose = () => resolve(result);
    dlg.showModal();
    dlg.querySelector<HTMLInputElement>('input[data-i]')?.focus();
  });
}
function scalar(raw: string) {
  const v = convertInput(raw, 'any', prefs.input.decimalComma);
  if (typeof v === 'object' && !isArray(v)) throw new Error(v.error);
  return v as Exclude<Value, object>;
}
function parseArray(raw: string, dims: number): Value {
  const rows = (dims > 1 ? raw.split(/[;\n]/) : [raw]).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[\s,]+/).filter(Boolean).map(scalar));
  const data = new Map<string, Exclude<Value, object>>();
  let maxCols = 0;
  rows.forEach((r, i) => { maxCols = Math.max(maxCols, r.length); r.forEach((v, j) => data.set(dims > 1 ? `${i + 1},${j + 1}` : `${j + 1}`, v)); });
  return { kind: 'array', elemType: 'any', dims: dims > 1 ? [rows.length, maxCols] : [maxCols], fixed: false, data };
}

// ---------- Μενού ----------
function bindMenu(btnId: string, menuId: string) {
  const btn = $(btnId), menu = $(menuId);
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    document.querySelectorAll<HTMLElement>('.menu').forEach((m) => { m.hidden = true; });
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) close(); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); btn.focus(); } });
  menu.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.menu-item')) close(); });
}
bindMenu('btn-tools', 'menu-tools');
bindMenu('btn-menu', 'menu-main');

document.querySelectorAll<HTMLButtonElement>('[data-theme-set]').forEach((b) => { b.onclick = () => applyTheme(b.dataset.themeSet as Theme); });
($('tg-wrap') as HTMLInputElement).checked = prefs.wrap;
$('tg-wrap').onchange = (e) => { prefs.wrap = (e.target as HTMLInputElement).checked; editor.setWrap(prefs.wrap); persist(); };

const fileCode = $('file-code') as HTMLInputElement;
fileCode.onchange = async () => {
  const f = fileCode.files?.[0];
  if (f) loadSource(await readTextFile(f), f.name);
  fileCode.value = '';
};
const fileData = $('file-data') as HTMLInputElement;
fileData.onchange = async () => {
  const f = fileData.files?.[0];
  if (f) { if (!prefs.panels.input) setPanel('input', true); await inputPanel.loadFile(f); }
  fileData.value = '';
};

function saveFile() {
  const name = /\.[a-z0-9]+$/i.test(fileName) ? fileName : `${fileName}.glo`;
  download(name, editor.value);
}

document.addEventListener('click', (e) => {
  const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]')?.dataset.cmd;
  if (!cmd) return;
  switch (cmd) {
    case 'new':
      if (confirm('Νέο κενό πρόγραμμα; Ο τρέχων κώδικας θα αντικατασταθεί (μπορείτε πρώτα να τον αποθηκεύσετε).')) loadSource('', 'πρόγραμμα.glo');
      break;
    case 'open': fileCode.click(); break;
    case 'save': saveFile(); break;
    case 'examples': showExamples(); break;
    case 'format': formatCode(); break;
    case 'find': openSearchPanel(editor.view); break;
    case 'restore':
      if (editor.value === original) { setStatus('ο κώδικας είναι ήδη ο αρχικός'); break; }
      if (confirm('Επαναφορά του αρχικού κώδικα; Οι αλλαγές σας θα χαθούν.')) { editor.setValue(original); editor.markError(null); }
      break;
    case 'font-': applyFont(prefs.fontSize - 1); break;
    case 'font+': applyFont(prefs.fontSize + 1); break;
    case 'fullscreen':
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.().catch(() => setStatus('η πλήρης οθόνη δεν υποστηρίζεται'));
      break;
    case 'help': showHelp(); break;
  }
});

function formatCode() {
  const src = editor.value;
  const out = formatSource(src);
  if (out !== src) {
    const v = editor.view;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: out }, userEvent: 'input.format' });
  }
}

function showExamples() {
  dlg.innerHTML = `<div class="dlg-body"><div class="dlg-head"><h2>Παραδείγματα</h2><button class="btn btn-icon btn-sm" data-close title="Κλείσιμο">✕</button></div>
    <div class="dlg-content"><div class="ex-list">${EXAMPLES.map((x, i) => `<button class="ex-item" data-ex="${i}"><b>${escHtml(x.title)}</b><span>${escHtml(x.description)}${x.data ? ' · περιλαμβάνει δεδομένα εισόδου' : ''}</span></button>`).join('')}</div></div></div>`;
  dlg.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-close]') || t === dlg) { dlg.close(); return; }
    const b = t.closest<HTMLElement>('[data-ex]');
    if (!b) return;
    const x = EXAMPLES[Number(b.dataset.ex)];
    if (editor.value !== original && editor.value.trim() && !confirm('Φόρτωση παραδείγματος; Ο τρέχων κώδικας θα αντικατασταθεί.')) return;
    loadSource(x.source, `${x.id}.glo`);
    if (x.data) {
      prefs.input.text = x.data;
      prefs.input.fileName = '';
      prefs.input.mode = 'text';
      setPanel('input', true);
      inputPanel.refresh();
      persist();
    }
    dlg.close();
    if (isMobile()) setTab('code');
  };
  dlg.onclose = null;
  dlg.showModal();
}

function showHelp() {
  dlg.innerHTML = `<div class="dlg-body"><div class="dlg-head"><h2>Βοήθεια</h2><button class="btn btn-icon btn-sm" data-close title="Κλείσιμο">✕</button></div>
    <div class="dlg-content">
      <p><b>Λειτουργίες:</b> «Αυτόματα» αναγνωρίζει ΠΡΟΓΡΑΜΜΑ (ΓΛΩΣΣΑ), ΑΛΓΟΡΙΘΜΟΣ (Ψευδογλώσσα) ή αυτοτελές τμήμα κώδικα. Η «ΓΛΩΣΣΑ (αυστηρή)» απορρίπτει στοιχεία άλλης διαλέκτου αντί να δίνει προειδοποίηση.</p>
      <p><b>Είσοδος:</b> διαδραστικά από την κονσόλα, ή από κείμενο/αρχείο TXT/CSV (Εργαλεία → Δεδομένα εισόδου). Υποδιαστολή: τελεία, εκτός αν επιλεγεί κόμμα.</p>
      <table class="kbd-table">
        <tr><td><kbd>Ctrl</kbd>+<kbd>Enter</kbd> / <kbd>F5</kbd></td><td>Εκτέλεση</td></tr>
        <tr><td><kbd>Shift</kbd>+<kbd>F5</kbd> / <kbd>Esc</kbd></td><td>Διακοπή</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>S</kbd> · <kbd>Ctrl</kbd>+<kbd>O</kbd></td><td>Αποθήκευση · Άνοιγμα</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>F</kbd></td><td>Εύρεση / αντικατάσταση</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> · <kbd>Ctrl</kbd>+<kbd>Y</kbd></td><td>Αναίρεση · Επανάληψη</td></tr>
        <tr><td><kbd>Ctrl</kbd>+<kbd>Space</kbd></td><td>Αυτόματη συμπλήρωση</td></tr>
        <tr><td><kbd>Shift</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd></td><td>Μορφοποίηση εσοχών</td></tr>
        <tr><td><kbd>Tab</kbd> · <kbd>Shift</kbd>+<kbd>Tab</kbd></td><td>Εσοχή · Αφαίρεση εσοχής (στον επεξεργαστή· <kbd>Esc</kbd> και μετά <kbd>Tab</kbd> για έξοδο)</td></tr>
      </table>
      <p class="meta" style="margin-top:12px">ΑΕΠΠ Διερμηνευτής v${VERSION} · Λειτουργεί εξ ολοκλήρου στη συσκευή σας, χωρίς λογαριασμό και χωρίς διαφημίσεις. Ο κώδικας αποθηκεύεται τοπικά στον browser.</p>
    </div></div>`;
  dlg.onclick = (e) => { const t = e.target as HTMLElement; if (t.closest('[data-close]') || t === dlg) dlg.close(); };
  dlg.onclose = null;
  dlg.showModal();
}

// ---------- Μεγιστοποίηση & διαχωριστής ----------
document.querySelectorAll<HTMLButtonElement>('[data-max]').forEach((b) => {
  b.onclick = () => {
    const cls = `max-${b.dataset.max}`;
    const on = !app.classList.contains(cls);
    app.classList.remove('max-code', 'max-output');
    if (on) app.classList.add(cls);
    b.title = on ? 'Επαναφορά' : 'Μεγιστοποίηση';
  };
});

const splitter = $('splitter');
const ws = $('workspace');
const vertical = () => matchMedia('(min-width: 768px) and (max-width: 1023px)').matches;
function applySplit() {
  ws.style.setProperty('--split-n', String(prefs.split));
  ws.style.setProperty('--split-rest', String(100 - prefs.split));
  splitter.setAttribute('aria-valuenow', String(Math.round(prefs.split)));
}
applySplit();
splitter.addEventListener('pointerdown', (e) => {
  splitter.setPointerCapture(e.pointerId);
  splitter.classList.add('is-drag');
  const rect = ws.getBoundingClientRect();
  const side = dataPane.hidden ? 0 : (vertical() ? 0 : dataPane.getBoundingClientRect().width);
  const move = (ev: PointerEvent) => {
    const pct = vertical() ? ((ev.clientY - rect.top) / rect.height) * 100 : ((ev.clientX - rect.left) / (rect.width - side)) * 100;
    prefs.split = Math.min(85, Math.max(20, pct));
    applySplit();
  };
  const up = () => { splitter.classList.remove('is-drag'); splitter.removeEventListener('pointermove', move); persist(); };
  splitter.addEventListener('pointermove', move);
  splitter.addEventListener('pointerup', up, { once: true });
});
splitter.addEventListener('keydown', (e) => {
  const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -2 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 2 : 0;
  if (!d) return;
  e.preventDefault();
  prefs.split = Math.min(85, Math.max(20, prefs.split + d));
  applySplit();
  persist();
});

// ---------- Συντομεύσεις εκτός επεξεργαστή ----------
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if ((mod && e.key === 'Enter') || e.key === 'F5') { e.preventDefault(); if (e.shiftKey && e.key === 'F5') stop(); else void run(); }
  else if (e.key === 'Escape' && running && !dlg.open) stop();
  else if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveFile(); }
  else if (mod && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); fileCode.click(); }
  else if (e.shiftKey && e.altKey && (e.key === 'F' || e.key === 'f' || e.code === 'KeyF')) { e.preventDefault(); formatCode(); }
});

// Σύρσιμο αρχείου κώδικα στον επεξεργαστή.
$('pane-code').addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
$('pane-code').addEventListener('drop', async (e) => {
  const f = e.dataTransfer?.files[0];
  if (!f) return;
  e.preventDefault();
  loadSource(await readTextFile(f), f.name);
});

// ---------- Εικονικό πληκτρολόγιο (κινητά) ----------
const vv = window.visualViewport;
function fitViewport() {
  const h = vv ? vv.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-h', `${h}px`);
  app.classList.toggle('kb-open', !!vv && window.innerHeight - vv.height > 120);
  if (vv && vv.offsetTop) window.scrollTo(0, 0);
}
vv?.addEventListener('resize', fitViewport);
vv?.addEventListener('scroll', fitViewport);
window.addEventListener('resize', fitViewport);
fitViewport();

// ---------- PWA ----------
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => undefined); });
}

// Έκθεση για αυτοματοποιημένες δοκιμές.
(window as unknown as { aepp: unknown }).aepp = { editor, run, stop, console: con, get lastDiagnostics() { return lastDiagnostics; } };
