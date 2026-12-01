/// <reference lib="webworker" />
import { compile, condText, InputQueue, Session, takeSnapshot, type Diagnostic, type OutputLine } from '../engine';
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
const snap = () => (wantsSnap() ? takeSnapshot(session!) : undefined);
function flush() {
  if (buffer.length) { post({ type: 'output', lines: buffer }); buffer = []; }
}

function pause(reason: PauseReason) {
  state = 'paused';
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
    const st = single || slow ? s.advance(1) : s.advance(Infinity, performance.now() + 25);
    flush();
    if (st === 'running') {
      if (s.hitBreakpoint) { pause('breakpoint'); return; }
      if (single) { pause('step'); return; }
      if (slow) {
        post({ type: 'active', at: at(), snap: snap(), consumed: consumed() });
        await sleep(speedMs);
        continue;
      }
      post({ type: 'progress', steps: s.steps, line: s.line, consumed: consumed() });
      if (wantsSnap() && performance.now() - lastSnap > 200) { lastSnap = performance.now(); post({ type: 'snapshot', at: at(), snap: takeSnapshot(s) }); }
      await tick();
      continue;
    }
    if (st === 'input') {
      state = 'input';
      inputSingle = single;
      const req = s.pendingRead!;
      post({ type: 'input-request', name: req.name, varType: req.type, line: req.loc.line, at: at(), snap: snap() });
      return;
    }
    state = 'done';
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
      if (msg.start === 'step') {
        // Φτάνει μέχρι την πρώτη εντολή χωρίς να εκτελέσει τίποτα.
        const st = session.advance(1);
        flush();
        if (st === 'running') { pause('start'); return; }
        state = 'done';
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
      if (session && (state === 'paused' || state === 'done' || state === 'input') && wantsSnap()) post({ type: 'snapshot', at: at(), snap: takeSnapshot(session) });
      return;
  }
};
