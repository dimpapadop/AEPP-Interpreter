/// <reference lib="webworker" />
import { compile, InputQueue, Session, type Diagnostic, type OutputLine } from '../engine';
import type { FromWorker, ToWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const post = (m: FromWorker) => self.postMessage(m);

let session: Session | undefined;
let queue: InputQueue | undefined;
let buffer: OutputLine[] = [];
let started = 0;
let diagnostics: Diagnostic[] = [];

// Παραχώρηση στον βρόχο γεγονότων χωρίς καθυστέρηση setTimeout.
const channel = new MessageChannel();
let resumeTick: (() => void) | undefined;
channel.port1.onmessage = () => { const r = resumeTick; resumeTick = undefined; r?.(); };
const tick = () => new Promise<void>((r) => { resumeTick = r; channel.port2.postMessage(0); });

function flush() {
  if (buffer.length) { post({ type: 'output', lines: buffer }); buffer = []; }
}

async function drive() {
  const s = session!;
  for (;;) {
    const st = s.advance(Infinity, performance.now() + 25);
    flush();
    if (st === 'running') {
      post({ type: 'progress', steps: s.steps, line: s.line, consumed: queue?.pos ?? 0 });
      await tick();
      continue;
    }
    if (st === 'input') {
      const req = s.pendingRead!;
      post({ type: 'input-request', name: req.name, varType: req.type, line: req.loc.line });
      return;
    }
    post({ type: 'done', status: st, error: s.error, diagnostics, steps: s.steps, consumed: queue?.pos ?? 0, elapsedMs: performance.now() - started });
    session = undefined;
    return;
  }
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if (msg.type === 'run') {
    started = performance.now();
    const compiled = compile(msg.source, msg.mode);
    diagnostics = compiled.diagnostics;
    if (!compiled.ok) {
      post({ type: 'done', status: 'error', error: compiled.diagnostics.find((d) => d.severity === 'error'), diagnostics, steps: 0, consumed: 0, elapsedMs: 0 });
      return;
    }
    queue = msg.input.interactive ? undefined : new InputQueue(msg.input.values, msg.input.onExhausted);
    session = new Session(compiled, {
      limits: msg.limits,
      decimalComma: msg.decimalComma,
      initialValues: msg.initialValues,
      input: () => queue?.next(),
      onOutput: (l) => buffer.push(l),
    });
    void drive();
  } else if (msg.type === 'input' && session?.status === 'input') {
    session.provideInput(msg.value);
    void drive();
  }
};
