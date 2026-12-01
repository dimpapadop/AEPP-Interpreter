import type { Limits, Mode, Value } from '../engine';
import type { FromWorker, Observe, ToWorker } from '../worker/protocol';

export type RunState = 'idle' | 'running' | 'paused' | 'input';

export interface StartConfig {
  source: string;
  mode: Mode;
  input: { interactive: boolean; values: string[]; onExhausted: 'error' | 'ask' };
  decimalComma: boolean;
  initialValues?: Record<string, Value>;
  limits?: Partial<Limits>;
  start: 'run' | 'step';
  breakpoints: number[];
  speedMs: number;
  observe: Observe;
}

/** Διαχείριση του Web Worker εκτέλεσης και της κατάστασης εκτέλεσης (idle / running / paused / input). */
export class Runtime {
  state: RunState = 'idle';
  private worker?: Worker;
  /** Καλείται για κάθε μήνυμα του worker, αφού ενημερωθεί η κατάσταση. */
  onMessage?: (m: FromWorker) => void;
  onState?: (s: RunState) => void;
  onCrash?: (message: string) => void;

  constructor() { this.spawn(); }

  private spawn() {
    this.worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      switch (m.type) {
        case 'paused': this.set('paused'); break;
        case 'input-request': this.set('input'); break;
        case 'done': this.set('idle'); break;
        case 'active': case 'progress': case 'output': case 'snapshot': break;
      }
      this.onMessage?.(m);
    };
    this.worker.onerror = (e) => {
      this.worker?.terminate();
      this.worker = undefined;
      this.set('idle');
      this.onCrash?.(e.message);
    };
  }

  private set(s: RunState) { if (this.state !== s) { this.state = s; this.onState?.(s); } }
  private post(m: ToWorker) { if (!this.worker) this.spawn(); this.worker!.postMessage(m); }

  get active() { return this.state !== 'idle'; }

  start(cfg: StartConfig) {
    if (!this.worker) this.spawn();
    this.set('running');
    this.post({ type: 'run', ...cfg });
  }
  sendInput(value: string) { this.set('running'); this.post({ type: 'input', value }); }
  pause() { if (this.state === 'running') this.post({ type: 'ctl', action: 'pause' }); }
  resume() { if (this.state === 'paused') { this.set('running'); this.post({ type: 'ctl', action: 'resume' }); } }
  step() { if (this.state === 'paused') { this.set('running'); this.post({ type: 'ctl', action: 'step' }); } }
  setBreakpoints(lines: number[]) { if (this.active) this.post({ type: 'breakpoints', lines }); }
  setSpeed(ms: number) { if (this.active) this.post({ type: 'speed', ms }); }
  setObserve(observe: Observe) { if (this.active || this.worker) this.post({ type: 'observe', observe }); }

  /** Άμεση διακοπή (τερματισμός του worker) — λειτουργεί και σε ατέρμονη επανάληψη. */
  stop() {
    this.worker?.terminate();
    this.worker = undefined;
    this.set('idle');
    this.spawn();
  }
}
