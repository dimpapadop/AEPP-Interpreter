import './ui/styles.css';
import { openSearchPanel } from '@codemirror/search';
import { compile, convertInput, isArray, type CompileResult, type Diagnostic, type FreeVariable, type Mode, type Snapshot, type Value } from './engine';
import { CodeEditor } from './ui/editor';
import { ConsoleView } from './ui/console';
import { InputPanel } from './ui/inputPanel';
import { Dock } from './ui/dock';
import { Runtime } from './ui/runtime';
import { VariablesPanel } from './ui/panels/variables';
import { FlowchartPanel } from './ui/panels/flowchart';
import { TracePanel } from './ui/panels/trace';
import { ArraysPanel } from './ui/panels/arrays';
import { collectIndexUses } from './trace/arrayvars';
import { Dictation } from './ui/dictation';
import { BOOL_LABEL, esc, sliceLoc } from './ui/util';
import { loadPrefs, savePrefs, safeRead, safeSet, PRESETS, type PanelId, type Prefs, type Theme } from './ui/prefs';
import { formatSource } from './ui/format';
import { EXAMPLES } from './ui/examples';
import { copyText, download, readTextFile } from './ui/files';
import type { At, FromWorker, Observe } from './worker/protocol';

const VERSION = '0.5.2';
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
    emit('change', { length: doc.length });
    if (dock.isOpen('flowchart') && !rt.active) { clearTimeout(fcTimer); fcTimer = setTimeout(() => refreshFlowchart(), 350); }
  },
  lint: (doc) => compileCached(doc).diagnostics,
  onRun: () => resumeOrRun(),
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

/** Εργαλεία που επιτρέπονται από τον φιλοξενούντα (π.χ. Studio). null = όλα. Δεν αλλάζει τις προτιμήσεις του χρήστη. */
let allowedTools: Set<string> | null = null;
const toolAllowed = (id: string) => !allowedTools || allowedTools.has(id);

let dictationRef: Dictation | null = null;
const dockEl = $('dock');
const variablesPanel = new VariablesPanel(prefs, persist);
const inputSection = document.createElement('section');
const inputPanel = new InputPanel(inputSection, prefs, persist, () => dock.setOpen('input', false));
const dock = new Dock(dockEl, $('dock-tabs'), $('dock-body'), $('splitter-dock'), prefs, {
  mobileToolsVisible: () => !isMobile() || app.dataset.tab === 'tools',
  allowed: (id) => toolAllowed(id),
  onChange: () => { persist(); syncPanels(); pushObserve(); },
});
const flowchartPanel = new FlowchartPanel({
  onNodeClick: (line) => { if (isMobile()) setTab('code'); editor.goToLine(line); },
  getName: () => fileName,
});
const tracePanel = new TracePanel(prefs, persist, {
  getName: () => fileName,
  onRowClick: (line) => { if (isMobile()) setTab('code'); editor.goToLine(line); },
});
const arraysPanel = new ArraysPanel();
dock.register(variablesPanel);
dock.register(flowchartPanel);
dock.register(tracePanel);
dock.register(arraysPanel);
dock.register({ id: 'input', title: 'Δεδομένα', el: inputSection, setVisible: () => undefined });

const DOCK_ORDER: PanelId[] = ['variables', 'flowchart', 'trace', 'arrays', 'input'];
const CHECKS: [string, keyof Prefs['panels']][] = [
  ['tg-debugbar', 'debugbar'], ['tg-variables', 'variables'], ['tg-flowchart', 'flowchart'], ['tg-trace', 'trace'], ['tg-arrays', 'arrays'], ['tg-dictation', 'dictation'], ['tg-input', 'input'], ['tg-keywords', 'keywords'],
];
function syncPanels() {
  if (dock.isOpen('flowchart')) refreshFlowchart();
  dock.sync();
  kb.hidden = !(prefs.panels.keywords && toolAllowed('keywords'));
  $('btn-step').hidden = !toolAllowed('debugbar');
  const dictOn = prefs.panels.dictation && toolAllowed('dictation');
  $('btn-dictate').hidden = !dictOn;
  if (!dictOn && dictationRef?.active) dictationRef.close();
  $('tab-tools').hidden = !dock.anyOpen();
  if (!dock.anyOpen() && app.dataset.tab === 'tools') setTab('code');
  for (const [id, key] of CHECKS) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) continue;
    el.checked = prefs.panels[key] && toolAllowed(key);
    el.disabled = !toolAllowed(key);
    (el.closest('label') as HTMLElement | null)?.classList.toggle('is-disabled', !toolAllowed(key));
  }
  ($('preset') as HTMLSelectElement).value = prefs.preset;
  dockEl.style.setProperty('--dock-w', `${prefs.dockW}px`);
  syncRunUi();
}
for (const [id, key] of CHECKS) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) continue;
  el.onchange = () => {
    if (DOCK_ORDER.includes(key as PanelId)) {
      dock.setOpen(key as PanelId, el.checked);
      if (el.checked && isMobile()) setTab('tools');
    } else {
      prefs.panels[key] = el.checked;
      prefs.preset = 'custom';
      syncPanels();
      persist();
    }
  };
}
$('preset').onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value as Prefs['preset'];
  prefs.preset = v;
  if (v !== 'custom') {
    prefs.panels = { ...PRESETS[v].panels };
    prefs.dockTab = DOCK_ORDER.find((id) => prefs.panels[id]) ?? prefs.dockTab;
  }
  syncPanels();
  pushObserve();
  persist();
};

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
function setTab(tab: 'code' | 'output' | 'tools') {
  app.dataset.tab = tab;
  document.querySelectorAll<HTMLButtonElement>('[data-tab-set]').forEach((b) => {
    if (b.dataset.tabSet === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  if (tab === 'output') $('output-dot').hidden = true;
  dock.refreshVisibility();
}
document.querySelectorAll<HTMLButtonElement>('[data-tab-set]').forEach((b) => { b.onclick = () => setTab(b.dataset.tabSet as 'code'); });

// ---------- Εκτέλεση (Web Worker) ----------
const rt = new Runtime();
let lastDiagnostics: Diagnostic[] = [];
let runSource = '';
let runLines: string[] = [];
let lastAt: At | undefined;
let lastStart: 'run' | 'step' = 'run';
let debugSession = false;
let lastResult: RunSummary | undefined;
let runCompiled: CompileResult | undefined;
let fcTimer: ReturnType<typeof setTimeout> | undefined;
let fcSrc: string | undefined;

/** Ενημερώνει το διάγραμμα ροής: κατά την εκτέλεση από τον κώδικα που εκτελείται, αλλιώς από τον τρέχοντα. */
function refreshFlowchart(force = false) {
  if (!dock.isOpen('flowchart')) return;
  const useRun = rt.active && runCompiled;
  const src = useRun ? runSource : editor.value;
  const key = `${prefs.mode}\u0000${src}`;
  if (!force && fcSrc === key) return;
  fcSrc = key;
  const res = useRun ? runCompiled! : compileCached(src);
  if (res.ok && res.program) flowchartPanel.setProgram(res.program, src);
  else {
    const d = res.diagnostics.find((x) => x.severity === 'error');
    flowchartPanel.setProgram(undefined, src, `Το διάγραμμα δημιουργείται μόνο για κώδικα χωρίς σφάλματα. Διορθώστε πρώτα: ${d?.message ?? ''}${d?.loc ? ` (γραμμή ${d.loc.line})` : ''}`);
  }
}
const statusEl = $('run-status');
const inputRow = $('input-row') as HTMLFormElement;
const inputField = $('input-field') as HTMLInputElement;
const nf = (n: number) => n.toLocaleString('el-GR');

interface RunSummary { status: 'done' | 'error' | 'stopped'; steps: number; error?: Diagnostic; output: string; finishedAt: number }
const listeners: Record<string, Set<(d: unknown) => void>> = {};
const emit = (ev: string, data?: unknown) => listeners[ev]?.forEach((f) => { try { f(data); } catch { /* ο παραλήπτης δεν πρέπει να επηρεάζει την εκτέλεση */ } });

function observeFlags(): Observe {
  return { vars: dock.isOpen('variables'), trace: dock.isOpen('trace'), arrays: dock.isOpen('arrays') };
}
function pushObserve() { rt.setObserve(observeFlags()); }

function setStatus(text: string, cls = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${cls}`;
}

const debugbarOn = () => prefs.panels.debugbar && toolAllowed('debugbar');
const speedActive = () => (debugbarOn() || debugSession ? prefs.speedMs : 0);

function syncDebugbar() {
  const show = debugbarOn() || (rt.active && debugSession);
  $('debugbar').hidden = !show;
  const st = rt.state;
  const idle = st === 'idle';
  ($('db-resume') as HTMLButtonElement).disabled = !(idle || st === 'paused');
  $('db-resume').querySelector('span')!.textContent = idle ? 'Εκτέλεση' : 'Συνέχεια';
  ($('db-pause') as HTMLButtonElement).disabled = st !== 'running';
  ($('db-step') as HTMLButtonElement).disabled = !(idle || st === 'paused');
  ($('db-restart') as HTMLButtonElement).disabled = idle && !runSource;
  ($('db-speed') as HTMLSelectElement).value = String(prefs.speedMs);
  if (idle && !lastAt) $('db-status').textContent = debugbarOn() ? 'Πατήστε «Βήμα» για βηματική εκτέλεση ή «Εκτέλεση». Κάντε κλικ στον αριθμό γραμμής για σημείο διακοπής.' : '';
}

function syncRunUi() {
  const active = rt.active;
  $('btn-run').hidden = active;
  $('btn-stop').hidden = !active;
  syncDebugbar();
}
rt.onState = () => { syncRunUi(); emit('state', rt.state); };
rt.onCrash = (msg) => {
  con.error({ kind: 'runtime', severity: 'error', message: `Εσωτερικό σφάλμα εκτελεστή: ${msg}` });
  finishRun(false);
};

function dbStatusHtml(at: At, note?: string) {
  const line = (runLines[at.line - 1] ?? '').trim();
  const c = at.cond;
  const cond = c ? ` · συνθήκη: <code>${esc(c.txt ?? sliceLoc(runSource, c.loc))}</code> → <b class="${c.v ? 'ok' : 'no'}">${BOOL_LABEL(c.v)}</b>` : '';
  return `${note ? `<b>${esc(note)}</b> · ` : ''}Επόμενη: γραμμή <b>${at.line}</b> <code>${esc(line)}</code> · βήμα ${nf(at.steps)}${cond}`;
}

function feedSnap(snap: Snapshot | undefined, at: At | undefined) {
  variablesPanel.update(snap, at, runSource);
  if (snap) arraysPanel.update(snap);
}

function applyAt(at: At, snap: Snapshot | undefined, note?: string) {
  lastAt = at;
  editor.setActiveLine(at.line);
  $('db-status').innerHTML = dbStatusHtml(at, note);
  feedSnap(snap, at);
  flowchartPanel.setActive(at);
}

function finishRun(clearUi = true) {
  inputRow.hidden = true;
  debugSession = false;
  editor.setActiveLine(null);
  lastAt = undefined;
  flowchartPanel.setActive(undefined);
  runCompiled = undefined;
  refreshFlowchart();
  if (clearUi) $('db-status').textContent = '';
  if (isMobile() && document.activeElement === inputField) inputField.blur();
  syncRunUi();
}

rt.onMessage = (m: FromWorker) => {
  switch (m.type) {
    case 'output':
      con.pushLines(m.lines);
      if (isMobile() && app.dataset.tab !== 'output') $('output-dot').hidden = false;
      break;
    case 'progress':
      setStatus(`εκτελείται… ${nf(m.steps)} βήματα`, 'is-running');
      inputPanel.setConsumed(m.consumed);
      break;
    case 'snapshot':
      feedSnap(m.snap, m.at);
      break;
    case 'trace':
      tracePanel.add(m.batch);
      break;
    case 'active':
      inputPanel.setConsumed(m.consumed);
      setStatus('αργή εκτέλεση…', 'is-running');
      applyAt(m.at, m.snap);
      break;
    case 'paused': {
      con.flush();
      inputPanel.setConsumed(m.consumed);
      const note = m.reason === 'breakpoint' ? 'Σημείο διακοπής' : m.reason === 'pause' ? 'Παύση' : undefined;
      setStatus(m.reason === 'breakpoint' ? `σημείο διακοπής — γραμμή ${m.at.line}` : 'σε παύση', 'is-running');
      applyAt(m.at, m.snap, note);
      break;
    }
    case 'input-request': {
      con.flush();
      const typeLabel = { int: 'ακέραιος', real: 'αριθμός', bool: 'ΑΛΗΘΗΣ/ΨΕΥΔΗΣ', str: 'κείμενο', any: 'τιμή' }[m.varType];
      con.push('prompt', `ΔΙΑΒΑΣΕ ${m.name}`);
      $('input-label').textContent = `Δώστε τιμή για ${m.name} (${typeLabel}) — γραμμή ${m.line}`;
      inputRow.hidden = false;
      setStatus('αναμονή εισόδου', 'is-running');
      if (debugSession || prefs.speedMs) applyAt(m.at, m.snap, 'Αναμονή εισόδου'); else feedSnap(m.snap, m.at);
      if (isMobile()) setTab('output');
      inputField.value = '';
      inputField.focus();
      break;
    }
    case 'done': {
      con.flush();
      inputPanel.setConsumed(m.consumed);
      const warnings = m.diagnostics.filter((d) => d.severity === 'warning');
      if (m.snap) feedSnap(m.snap, m.at);
      if (m.status === 'done') {
        setStatus(`ολοκληρώθηκε · ${nf(m.steps)} βήματα · ${(m.elapsedMs / 1000).toLocaleString('el-GR', { maximumFractionDigits: 2 })} s`, 'is-ok');
        editor.markError(null, warnings);
      } else if (m.error) {
        con.error(m.error);
        setStatus(m.error.kind === 'limit' ? 'διακόπηκε' : 'σφάλμα', 'is-error');
        editor.markError(m.error.loc?.line ?? null, [...warnings, m.error]);
      }
      lastResult = { status: m.status, steps: m.steps, error: m.error, output: con.programOutput, finishedAt: Date.now() };
      finishRun();
      emit('done', lastResult);
      break;
    }
  }
};

inputRow.onsubmit = (e) => {
  e.preventDefault();
  if (rt.state !== 'input') return;
  const v = inputField.value;
  inputRow.hidden = true;
  setStatus('εκτελείται…', 'is-running');
  rt.sendInput(v);
};
inputField.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); });

async function startSession(start: 'run' | 'step'): Promise<void> {
  if (rt.active) return;
  const src = editor.value;
  const res = compile(src, prefs.mode);
  lastDiagnostics = res.diagnostics;
  con.flush();
  const time = new Date().toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  con.push('run', `${start === 'step' ? '⏭ Βηματική εκτέλεση' : '▶ Εκτέλεση'} ${time}`);
  if (isMobile() && start === 'run') setTab('output');
  if (!res.ok) {
    const err = res.diagnostics.find((d) => d.severity === 'error')!;
    con.error(err);
    setStatus('σφάλμα', 'is-error');
    editor.markError(err.loc?.line ?? null, res.diagnostics);
    if (isMobile()) setTab('output');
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
  runSource = src;
  runCompiled = res;
  runLines = src.split('\n');
  lastStart = start;
  lastAt = undefined;
  debugSession = start === 'step';
  variablesPanel.reset();
  tracePanel.reset(src);
  arraysPanel.reset();
  arraysPanel.setUses(res.program ? collectIndexUses(res.program) : undefined);
  setStatus(start === 'step' ? 'έναρξη βηματικής εκτέλεσης…' : 'εκτελείται…', 'is-running');
  inputPanel.setConsumed(0);
  const interactive = inputPanel.interactive;
  rt.start({
    source: src, mode: prefs.mode, decimalComma: prefs.input.decimalComma, initialValues, start,
    input: { interactive, values: interactive ? [] : inputPanel.getValues(), onExhausted: prefs.input.onExhausted },
    breakpoints: editor.breakpoints, speedMs: speedActive(), observe: observeFlags(),
  });
  emit('state', rt.state);
}
const run = () => startSession('run');

function stop() {
  if (!rt.active) return;
  rt.stop();
  con.flush();
  con.error({ kind: 'limit', severity: 'error', message: 'Η εκτέλεση διακόπηκε από τον χρήστη.' });
  setStatus('διακόπηκε', 'is-error');
  lastResult = { status: 'stopped', steps: lastAt?.steps ?? 0, output: con.programOutput, finishedAt: Date.now() };
  finishRun();
  emit('done', lastResult);
}

/** Συνέχεια (αν είναι σε παύση) ή έναρξη εκτέλεσης. */
function resumeOrRun() { if (rt.state === 'paused') rt.resume(); else void run(); }
/** Επόμενο βήμα (αν είναι σε παύση) ή έναρξη βηματικής εκτέλεσης. */
function stepOrStart() { if (!toolAllowed('debugbar')) return; if (rt.state === 'paused') rt.step(); else if (rt.state === 'idle') void startSession('step'); }
async function restart() {
  if (rt.active) { rt.stop(); finishRun(); }
  await startSession(lastStart);
}

editor.onBreakpointsChanged = (lines) => rt.setBreakpoints(lines);
$('btn-run').onclick = () => void run();
$('btn-stop').onclick = () => stop();
$('btn-step').onclick = () => stepOrStart();
$('db-resume').onclick = () => resumeOrRun();
$('db-pause').onclick = () => rt.pause();
$('db-step').onclick = () => stepOrStart();
$('db-restart').onclick = () => void restart();
$('db-bp').onclick = () => editor.toggleBreakpointAtCursor();
($('db-speed') as HTMLSelectElement).onchange = (e) => {
  prefs.speedMs = Number((e.target as HTMLSelectElement).value);
  persist();
  rt.setSpeed(prefs.speedMs);
};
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
  if (f) { if (!prefs.panels.input) dock.setOpen('input', true); if (isMobile()) setTab('tools'); await inputPanel.loadFile(f); }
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
      dock.setOpen('input', true);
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
  const side = dockEl.hidden ? 0 : (vertical() ? 0 : dockEl.getBoundingClientRect().width + 6);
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
  if (e.key === 'F5' && e.shiftKey) { e.preventDefault(); stop(); }
  else if ((mod && e.key === 'Enter') || e.key === 'F5') { e.preventDefault(); resumeOrRun(); }
  else if (e.key === 'F10') { e.preventDefault(); stepOrStart(); }
  else if (e.key === 'F9' && document.activeElement?.closest('.cm-editor') === null) { e.preventDefault(); editor.toggleBreakpointAtCursor(); }
  else if (e.key === 'Escape' && document.querySelector('.menu:not([hidden])')) { document.querySelectorAll<HTMLElement>('.menu').forEach((m) => { m.hidden = true; }); document.querySelectorAll('[aria-haspopup]').forEach((b) => b.setAttribute('aria-expanded', 'false')); }
  else if (e.key === 'Escape' && (rt.state === 'running' || rt.state === 'input') && !dlg.open) stop();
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

// ---------- Υπαγόρευση ----------
let cloudSpeechAllowed = true;
const dictation: Dictation = new Dictation({
  editor,
  policy: () => ({ enabled: prefs.panels.dictation && toolAllowed('dictation'), cloudSpeech: cloudSpeechAllowed }),
  askConsent: (provider, paragraphs) => new Promise((resolve) => {
    dlg.innerHTML = `<form method="dialog" class="dlg-body">
      <div class="dlg-head"><h2>Φωνητική υπαγόρευση — ενημέρωση</h2></div>
      <div class="dlg-content">${paragraphs.map((p) => `<p>${escHtml(p)}</p>`).join('')}<p class="meta">Πάροχος που θα χρησιμοποιηθεί: <strong>${escHtml(provider.name)}</strong> (${escHtml(provider.browser)}). Η συγκατάθεση μπορεί να ανακληθεί οποτεδήποτε από το πλαίσιο υπαγόρευσης.</p></div>
      <div class="dlg-foot"><button class="btn" value="no">Όχι, ευχαριστώ</button><button class="btn btn-primary" value="yes">Συμφωνώ και ξεκινώ</button></div></form>`;
    let ok = false;
    (dlg.querySelector('form') as HTMLFormElement).onsubmit = (e) => { ok = (e as SubmitEvent).submitter?.getAttribute('value') === 'yes'; };
    dlg.onclose = () => resolve(ok);
    dlg.showModal();
  }),
  showPhrases: () => {
    dlg.innerHTML = `<div class="dlg-body"><div class="dlg-head"><h2>Φράσεις υπαγόρευσης</h2><button class="btn btn-icon btn-sm" data-close title="Κλείσιμο">✕</button></div><div class="dlg-content">
      <p>Μιλήστε φυσικά, όπως θα διαβάζατε τον αλγόριθμο. Ο κώδικας γράφεται μόνο από ό,τι πείτε — τίποτα δεν συμπληρώνεται.</p>
      <table class="kbd-table">
        <tr><td>«σ βέλος / βελάκι / εκχώρηση / παίρνει την τιμή / γίνεται μηδέν»</td><td><code>σ ← 0</code></td></tr>
        <tr><td>«βάλε στο σ την τιμή μηδέν», «βάλε μηδέν στο σ»</td><td><code>σ ← 0</code></td></tr>
        <tr><td>«για άι από ένα έως δέκα βήμα δύο … τέλος επανάληψης»</td><td>ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 10 ΜΕ_ΒΗΜΑ 2 …</td></tr>
        <tr><td>«αρχή επανάληψης … μέχρι να / μέχρις ότου …»</td><td>ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ … ΜΕΧΡΙΣ_ΟΤΟΥ</td></tr>
        <tr><td>«όσο x μικρότερο από δέκα επανάλαβε»</td><td>ΟΣΟ x &lt; 10 ΕΠΑΝΑΛΑΒΕ</td></tr>
        <tr><td>«αν α μεγαλύτερο ή ίσο του β τότε … αλλιώς … τέλος αν»</td><td>ΑΝ α &gt;= β ΤΟΤΕ …</td></tr>
        <tr><td>«συν, πλην, επί, διά, ντιβ, μοντ, στη δύναμη»</td><td>+ − * / DIV MOD ^</td></tr>
        <tr><td>«ίσο με, διαφορετικό από, μικρότερο, μεγαλύτερο ή ίσο»</td><td>= &lt;&gt; &lt; &gt;=</td></tr>
        <tr><td>«και», «ή», «όχι»</td><td>ΚΑΙ, Ή, ΟΧΙ</td></tr>
        <tr><td>«Α θέση i», «Π γραμμή i στήλη j»</td><td>Α[i], Π[i, j]  (ή «αγκύλη … κλείνει αγκύλη»)</td></tr>
        <tr><td>«ακέραιες α β πίνακας Β δέκα θέσεις»</td><td>ΑΚΕΡΑΙΕΣ: α, β, Β[10]</td></tr>
        <tr><td>«δύο κόμμα πέντε», «τρία τελεία δεκατέσσερα»</td><td>2.5, 3.14</td></tr>
        <tr><td>«εισαγωγικά Καλημέρα εισαγωγικά»</td><td><code>'Καλημέρα'</code></td></tr>
        <tr><td>«άι», «τζέι», «σίγμα», «νι», «μέσος όρος βέλος …»</td><td>i, j, σ, ν, μέσος_όρος ← … (και τα ονόματα που υπάρχουν ήδη στον κώδικα αναγνωρίζονται)</td></tr>
        <tr><td>«δεδομένα α β», «αποτελέσματα μ»</td><td>ΔΕΔΟΜΕΝΑ // α, β //, ΑΠΟΤΕΛΕΣΜΑΤΑ // μ //</td></tr>
        <tr><td>«Α αγκύλη i», «Α θέση i»</td><td>Α[i]</td></tr>
        <tr><td>«νέα γραμμή», «σβήσε τελευταία λέξη», «σβήσε γραμμή», «αναίρεση»</td><td>εντολές επεξεργασίας</td></tr>
      </table>
      <p class="meta">Οι γραμμές και οι εσοχές διαμορφώνονται αυτόματα. Ελέγξτε και διορθώστε την προεπισκόπηση πριν την εισαγωγή· οι ⚠ σημειώσεις δείχνουν ό,τι χρειάζεται προσοχή.</p></div></div>`;
    dlg.onclick = (e) => { const t = e.target as HTMLElement; if (t.closest('[data-close]') || t === dlg) dlg.close(); };
    dlg.onclose = null;
    dlg.showModal();
  },
});
dictationRef = dictation;
$('btn-dictate').addEventListener('pointerdown', (e) => e.preventDefault()); // ο δρομέας/πληκτρολόγιο μένουν στον κώδικα
$('btn-dictate').onclick = () => void dictation.toggle();

// ---------- Dock: πλάτος, μεγιστοποίηση ----------
const dockSplitter = $('splitter-dock');
dockSplitter.addEventListener('pointerdown', (e) => {
  dockSplitter.setPointerCapture(e.pointerId);
  dockSplitter.classList.add('is-drag');
  const rect = ws.getBoundingClientRect();
  const move = (ev: PointerEvent) => {
    prefs.dockW = Math.round(Math.min(rect.width * 0.7, Math.max(280, rect.right - ev.clientX)));
    dockEl.style.setProperty('--dock-w', `${prefs.dockW}px`);
  };
  dockSplitter.addEventListener('pointermove', move);
  dockSplitter.addEventListener('pointerup', () => { dockSplitter.classList.remove('is-drag'); dockSplitter.removeEventListener('pointermove', move); persist(); }, { once: true });
});
dockSplitter.addEventListener('keydown', (e) => {
  const d = e.key === 'ArrowLeft' ? 20 : e.key === 'ArrowRight' ? -20 : 0;
  if (!d) return;
  e.preventDefault();
  prefs.dockW = Math.min(1200, Math.max(280, prefs.dockW + d));
  dockEl.style.setProperty('--dock-w', `${prefs.dockW}px`);
  persist();
});
$('dock-max').onclick = () => {
  const on = !app.classList.contains('dock-max');
  app.classList.toggle('dock-max', on);
  $('dock-max').title = on ? 'Επαναφορά μεγέθους πάνελ' : 'Μεγιστοποίηση πάνελ';
  dock.refreshVisibility();
};

syncPanels();
pushObserve();

// ---------- Τεκμηριωμένο API ενσωμάτωσης (βλ. docs/INTEGRATION.md) ----------
// Το `window.aepp` διατηρείται αμετάβλητο από την v0.1 (editor, run, stop, console, lastDiagnostics) — μόνο προστίθενται πεδία.
(window as unknown as { aepp: unknown }).aepp = {
  editor, run, stop, console: con, version: VERSION, get lastDiagnostics() { return lastDiagnostics; },
  /** Για δοκιμές: προσομοιώνει φράση που ειπώθηκε. */
  _dictate: (t: string) => dictation.feed(t),
};

const api = {
  apiVersion: 1,
  version: VERSION,
  /** Τρέχων κώδικας (ακριβώς όπως γράφτηκε: εσοχές, κενά, σκόπιμα λάθη). */
  getSource: () => editor.value,
  /** Φορτώνει κώδικα χωρίς αλλαγές. `asOriginal` (προεπιλογή true) τον ορίζει ως «αρχικό» για την επαναφορά. */
  setSource(src: string, opts: { name?: string; asOriginal?: boolean } = {}) {
    if (rt.active) stop();
    loadSource(String(src), opts.name ?? fileName, opts.asOriginal ?? true);
  },
  getOriginalSource: () => original,
  restoreOriginal() { if (rt.active) stop(); editor.setValue(original); editor.markError(null); },
  setMode(mode: Mode) { modeSel.value = mode; modeSel.onchange?.(new Event('change')); },
  /** Ορίζει προκαθορισμένα δεδομένα εισόδου (κείμενο) και ενεργοποιεί τον αντίστοιχο τρόπο εισόδου. */
  setInput(text: string, opts: { separator?: Prefs['input']['separator']; decimalComma?: boolean } = {}) {
    prefs.input.mode = 'text'; prefs.input.text = text; prefs.input.fileName = '';
    if (opts.separator) prefs.input.separator = opts.separator;
    if (opts.decimalComma !== undefined) prefs.input.decimalComma = opts.decimalComma;
    inputPanel.refresh(); persist();
  },
  useInteractiveInput() { prefs.input.mode = 'interactive'; inputPanel.refresh(); persist(); },
  run: () => run(),
  stop: () => stop(),
  pause: () => rt.pause(),
  resume: () => rt.resume(),
  step: () => stepOrStart(),
  getState: () => rt.state,
  getOutput: () => con.programOutput,
  getResult: () => lastResult,
  /** Πίνακας τιμών της τελευταίας εκτέλεσης ως CSV (UTF-8 με BOM) — απαιτεί ανοιχτό το πάνελ «Πίνακας τιμών» κατά την εκτέλεση. */
  getTraceCsv: () => tracePanel.csv(),
  /** Πίνακας τιμών ως πίνακας κελιών (κεφαλίδα + γραμμές). */
  getTraceTable: () => (tracePanel.model.rows.length ? tracePanel.table() : undefined),
  /** Αυτόνομο SVG του τρέχοντος διαγράμματος ροής (απαιτεί ανοιχτό το πάνελ). */
  getFlowchartSvg: () => flowchartPanel.exportSvgString(),
  getBreakpoints: () => editor.breakpoints,
  setBreakpoints: (lines: number[]) => editor.setBreakpoints(lines),
  /** Περιορίζει τα διαθέσιμα εργαλεία (π.χ. `['variables']`)· `null` τα επιτρέπει όλα. Τα εργαλεία που δεν επιτρέπονται δεν ανοίγουν ποτέ, ούτε αυτόματα ούτε από τον χρήστη. */
  setAllowedTools(list: (PanelId | 'keywords' | 'debugbar' | 'dictation')[] | null) { allowedTools = list ? new Set(list) : null; syncPanels(); pushObserve(); },
  /** Ανοίγει/κλείνει προαιρετικά πάνελ, π.χ. `{ variables: true }`. */
  setPanels(p: Partial<Record<PanelId | 'keywords' | 'debugbar' | 'dictation', boolean>>) {
    for (const [k, v] of Object.entries(p)) {
      if (DOCK_ORDER.includes(k as PanelId)) { if (dock.isOpen(k as PanelId) !== v) dock.setOpen(k as PanelId, !!v); }
      else if (k === 'keywords' || k === 'debugbar' || k === 'dictation') prefs.panels[k] = !!v;
    }
    prefs.preset = 'custom'; syncPanels(); pushObserve(); persist();
  },
  /** Επιλογές υπαγόρευσης: `cloudSpeech: false` απενεργοποιεί την αναγνώριση ομιλίας του browser (η υπαγόρευση με το πληκτρολόγιο της συσκευής παραμένει). */
  setDictationOptions(o: { cloudSpeech?: boolean }) { if (o.cloudSpeech !== undefined) cloudSpeechAllowed = !!o.cloudSpeech; dictation.applyPolicy(); },
  /** Συμβάντα: 'state' (idle|running|paused|input), 'done' (αποτέλεσμα), 'change' (αλλαγή κώδικα). Επιστρέφει συνάρτηση διαγραφής. */
  on(ev: 'state' | 'done' | 'change', fn: (d: unknown) => void) {
    (listeners[ev] ??= new Set()).add(fn);
    return () => { listeners[ev]?.delete(fn); };
  },
};
(window as unknown as { AEPPInterpreter: unknown }).AEPPInterpreter = api;
