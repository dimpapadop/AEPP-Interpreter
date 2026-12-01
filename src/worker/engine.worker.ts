/// <reference lib="webworker" />
import { compile, condText, InputQueue, Session, takeSnapshot, type ArrAccess, type Diagnostic, type OutputLine, type TraceEvent } from '../engine';
import { TraceRecorder } from '../trace/trace';
import type { At, FromWorker, Observe, PauseReason, ToWorker } from './protocol';
import { NO_OBSERVE } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const post = (m: FromWorker) => self.postMessage(m);

type State = 'idle' | 'running' | 'paused' | 'input' | 'done';
let state: State = 'idle';
let session: Session | undefined;
let queue: InputQueue | undefined;
let buffer: OutputLine[] = [];
let started = 0;
let diagnostics: Diagnostic[] = [];
let observe: Observe = NO_OBSERVE;
let speedMs = 0;
let pauseReq = false;
let wake: (() => void) | undefined;
let pumpId = 0;
/** Αν η αναμονή εισόδου προέκυψε μέσα σε βηματική εκτέλεση, μετά την είσοδο ξαναγίνεται παύση στο επόμενο βήμα. */
let inputSingle = false;
let recorder: TraceRecorder | undefined;
let ring: ArrAccess[] = [];
let mainName = 'Κυρίως';
let lastTrace = 0;

function listener(e: TraceEvent) {
  if (observe.trace) recorder?.event(e);
  if (observe.arrays) {
    if (e.t === 'aread') ring.push({ k: e.cond ? 'c' : 'r', scope: e.scope, name: e.name, idx: e.idx, v: e.v });
    else if (e.t === 'set' && e.idx) ring.push({ k: e.sw ? 's' : 'w', scope: e.scope, name: e.name, idx: e.idx, v: e.v });
    if (ring.length > 64) ring.splice(0, ring.length - 64);
  }
}
/** Συνδέει/αποσυνδέει την καταγραφή ανάλογα με τα πάνελ που ζητούν δεδομένα. */
function wire() {
  const s = session;
  if (!s) return;
  s.interp.listener = observe.trace || observe.arrays ? listener : undefined;
  if (observe.trace && !recorder) {
    recorder = new TraceRecorder(mainName);
    // Αν η καταγραφή ξεκινά κατά την εκτέλεση, ξεκινά από το εκκρεμές βήμα.
    if (s.cur && s.status !== 'done' && s.status !== 'error') recorder.step(s.cur, s.steps, s.interp.frame?.sub?.key ?? null);
  }
  s.onStep = observe.trace ? (y, n) => recorder?.step(y, n, s.interp.frame?.sub?.key ?? null) : undefined;
}
function flushTrace(final: boolean) {
  if (!observe.trace || !recorder) return;
  const b = recorder.drain(final);
  if (b.rows.length || final) post({ type: 'trace', batch: b });
  lastTrace = performance.now();
}

// Παραχώρηση στον βρόχο γεγονότων χωρίς καθυστέρηση setTimeout.
const channel = new MessageChannel();
let resumeTick: (() => void) | undefined;
channel.port1.onmessage = () => { const r = resumeTick; resumeTick = undefined; r?.(); };
const tick = () => new Promise<void>((r) => { resumeTick = r; channel.port2.postMessage(0); });
const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(() => { wake = undefined; r(); }, ms); wake = () => { clearTimeout(t); wake = undefined; r(); }; });

const wantsSnap = () => observe.vars || observe.arrays;
const consumed = () => queue?.pos ?? 0;
function at(): At {
  const s = session!;
  const lc = s.interp.lastCond;
  return {
    line: s.line, stmt: s.cur?.stmt.id ?? -1, ph: s.cur?.ph, sub: s.interp.frame?.sub?.key ?? null, steps: s.steps, depth: s.interp.frames.length,
    cond: lc ? { loc: lc.loc, txt: condText(lc), v: lc.v, stmt: lc.stmt, br: lc.br } : undefined,
  };
}
function takeSnap() {
  const sn = takeSnapshot(session!);
  if (observe.arrays) sn.recent = ring.slice();
  return sn;
}
const snap = () => (wantsSnap() ? takeSnap() : undefined);
function flush() {
  if (buffer.length) { post({ type: 'output', lines: buffer }); buffer = []; }
}

function pause(reason: PauseReason) {
  state = 'paused';
  flushTrace(false);
  post({ type: 'paused', reason, at: at(), snap: snap(), consumed: consumed() });
}

/** Κύριος βρόχος εκτέλεσης: free (γρήγορα), slow (ανά βήμα με καθυστέρηση) ή single (ένα βήμα). */
async function pump(single: boolean) {
  const my = ++pumpId;
  const s = session!;
  state = 'running';
  let lastSnap = 0;
  for (;;) {
    if (my !== pumpId) return;
    if (pauseReq) { pauseReq = false; flush(); pause('pause'); return; }
    const slow = !single && speedMs > 0;
    if (single || slow) ring = [];
    const st = single || slow ? s.advance(1) : s.advance(Infinity, performance.now() + 25);
    flush();
    if (st === 'running') {
      if (s.hitBreakpoint) { pause('breakpoint'); return; }
      if (single) { pause('step'); return; }
      if (slow) {
        flushTrace(false);
        post({ type: 'active', at: at(), snap: snap(), consumed: consumed() });
        await sleep(speedMs);
        continue;
      }
      post({ type: 'progress', steps: s.steps, line: s.line, consumed: consumed() });
      if (wantsSnap() && performance.now() - lastSnap > 200) { lastSnap = performance.now(); post({ type: 'snapshot', at: at(), snap: takeSnap() }); }
      if (observe.trace && performance.now() - lastTrace > 150) flushTrace(false);
      await tick();
      continue;
    }
    if (st === 'input') {
      state = 'input';
      inputSingle = single;
      flushTrace(false);
      const req = s.pendingRead!;
      post({ type: 'input-request', name: req.name, varType: req.type, line: req.loc.line, at: at(), snap: snap() });
      return;
    }
    state = 'done';
    flushTrace(true);
    post({ type: 'done', status: st, error: s.error, diagnostics, steps: s.steps, consumed: consumed(), elapsedMs: performance.now() - started, snap: snap(), at: s.cur ? at() : undefined });
    return;
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'run': {
      started = performance.now();
      pumpId++;
      pauseReq = false;
      const compiled = compile(msg.source, msg.mode);
      diagnostics = compiled.diagnostics;
      if (!compiled.ok) {
        state = 'done';
        post({ type: 'done', status: 'error', error: compiled.diagnostics.find((d) => d.severity === 'error'), diagnostics, steps: 0, consumed: 0, elapsedMs: 0 });
        return;
      }
      observe = msg.observe;
      speedMs = msg.speedMs;
      mainName = compiled.program?.name ?? 'Κυρίως';
      recorder = undefined;
      ring = [];
      queue = msg.input.interactive ? undefined : new InputQueue(msg.input.values, msg.input.onExhausted);
      buffer = [];
      session = new Session(compiled, {
        limits: msg.limits,
        decimalComma: msg.decimalComma,
        initialValues: msg.initialValues,
        input: () => queue?.next(),
        onOutput: (l) => buffer.push(l),
      });
      session.breakpoints = new Set(msg.breakpoints);
      wire();
      if (msg.start === 'step') {
        // Φτάνει μέχρι την πρώτη εντολή χωρίς να εκτελέσει τίποτα.
        const st = session.advance(1);
        flush();
        if (st === 'running') { pause('start'); return; }
        state = 'done';
        flushTrace(true);
        post({ type: 'done', status: st === 'done' ? 'done' : 'error', error: session.error, diagnostics, steps: session.steps, consumed: consumed(), elapsedMs: 0, snap: snap() });
        return;
      }
      void pump(false);
      return;
    }
    case 'input':
      if (state === 'input' && session) {
        session.provideInput(msg.value);
        void pump(inputSingle);
      }
      return;
    case 'ctl':
      if (!session) return;
      if (msg.action === 'pause') { if (state === 'running') { pauseReq = true; wake?.(); } }
      else if (state === 'paused') void pump(msg.action === 'step');
      return;
    case 'breakpoints':
      if (session) session.breakpoints = new Set(msg.lines);
      return;
    case 'speed':
      speedMs = msg.ms;
      wake?.();
      return;
    case 'observe':
      observe = msg.observe;
      wire();
      if (session && (state === 'paused' || state === 'done' || state === 'input')) {
        if (wantsSnap()) post({ type: 'snapshot', at: at(), snap: takeSnap() });
        if (observe.trace) flushTrace(state === 'done');
      }
      return;
  }
};
