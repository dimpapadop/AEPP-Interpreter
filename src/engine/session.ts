import type * as A from './ast';
import { GlossaError, type Diagnostic } from './errors';
import { Interpreter, type ReadRequest, type StepYield, type Yield } from './interpreter';
import { parse } from './parser';
import { analyze, type Analysis } from './semantic';
import type { Value } from './values';

export interface CompileResult {
  ok: boolean;
  program?: A.Program;
  analysis?: Analysis;
  diagnostics: Diagnostic[];
}

/** Λεκτική, συντακτική και σημασιολογική ανάλυση. Δεν εκτελεί τίποτα. */
export function compile(source: string, mode: A.Mode = 'auto'): CompileResult {
  const diagnostics: Diagnostic[] = [];
  try {
    const { program, diagnostics: pd } = parse(source, mode);
    diagnostics.push(...pd);
    const analysis = analyze(program);
    diagnostics.push(...analysis.diagnostics);
    return { ok: true, program, analysis, diagnostics };
  } catch (e) {
    if (e instanceof GlossaError) return { ok: false, diagnostics: [...diagnostics, e.toDiagnostic()] };
    throw e;
  }
}

export interface Limits {
  /** Μέγιστο πλήθος βημάτων (εντολών/ελέγχων επανάληψης). */
  maxSteps: number;
  maxOutputLines: number;
  maxCallDepth: number;
}
export const DEFAULT_LIMITS: Limits = { maxSteps: 50_000_000, maxOutputLines: 20_000, maxCallDepth: 1000 };

export type OutputKind = 'out' | 'result' | 'echo';
export interface OutputLine { kind: OutputKind; text: string }

export type SessionStatus = 'running' | 'input' | 'done' | 'error';

export interface SessionOptions {
  limits?: Partial<Limits>;
  decimalComma?: boolean;
  initialValues?: Record<string, Value>;
  /** Σύγχρονη πηγή εισόδου· επιστρέφει undefined όταν χρειάζεται διαδραστική είσοδος. Μπορεί να πετάξει GlossaError. */
  input?: (req: ReadRequest) => string | undefined;
  onOutput?: (line: OutputLine) => void;
}

/** Μία εκτέλεση προγράμματος, βηματικά ελεγχόμενη (headless — χωρίς DOM). */
export class Session {
  status: SessionStatus = 'running';
  steps = 0;
  outputLines = 0;
  line = 0;
  pendingRead?: ReadRequest;
  error?: Diagnostic;
  /** Γραμμές με σημείο διακοπής (breakpoints). */
  breakpoints = new Set<number>();
  /** Η εντολή που πρόκειται να εκτελεστεί (το τελευταίο βήμα που λήφθηκε). */
  cur?: StepYield;
  /** Αληθές όταν η τελευταία advance() σταμάτησε σε σημείο διακοπής. */
  hitBreakpoint = false;
  /** Καλείται σε κάθε νέο βήμα (πριν εκτελεστεί η εντολή) — π.χ. για πίνακα τιμών. */
  onStep?: (y: StepYield, n: number) => void;
  readonly interp: Interpreter;
  private gen: Generator<Yield, void, string | undefined>;
  private limits: Limits;
  private nextInput: string | undefined;

  constructor(compiled: CompileResult, private readonly opts: SessionOptions = {}) {
    if (!compiled.ok || !compiled.program || !compiled.analysis) throw new Error('Δεν είναι δυνατή η εκτέλεση: ο κώδικας έχει σφάλματα');
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    const emit = (line: OutputLine) => {
      if (++this.outputLines > this.limits.maxOutputLines) {
        throw new GlossaError('limit', `Υπέρβαση ορίου εξόδου (${this.limits.maxOutputLines.toLocaleString('el-GR')} γραμμές)`);
      }
      opts.onOutput?.(line);
    };
    this.interp = new Interpreter(compiled.program, compiled.analysis, {
      write: (text) => emit({ kind: 'out', text }),
      result: (name, value) => emit({ kind: 'result', text: `${name} = ${value}` }),
    }, { decimalComma: opts.decimalComma, maxCallDepth: this.limits.maxCallDepth, initialValues: opts.initialValues });
    this.gen = this.interp.run();
  }

  /** Δίνει τιμή στη ΔΙΑΒΑΣΕ που περιμένει. */
  provideInput(raw: string) {
    if (this.status !== 'input') return;
    this.opts.onOutput?.({ kind: 'echo', text: raw });
    this.nextInput = raw;
    this.pendingRead = undefined;
    this.status = 'running';
  }

  /**
   * Εκτελεί έως ότου: τελειώσει, προκύψει σφάλμα, χρειαστεί διαδραστική είσοδος,
   * ή εξαντληθεί ο προϋπολογισμός βημάτων / χρόνου (deadline σε ms, performance.now()).
   */
  advance(maxSteps = Infinity, deadline = Infinity): SessionStatus {
    if (this.status !== 'running') return this.status;
    this.hitBreakpoint = false;
    let budget = maxSteps;
    try {
      let send = this.nextInput;
      this.nextInput = undefined;
      for (;;) {
        const r = this.gen.next(send);
        send = undefined;
        if (r.done) { this.status = 'done'; return this.status; }
        const y = r.value;
        if (y.k === 'step') {
          this.line = y.loc.line;
          this.cur = y;
          if (++this.steps > this.limits.maxSteps) {
            throw new GlossaError('limit', `Υπέρβαση ορίου βημάτων (${this.limits.maxSteps.toLocaleString('el-GR')}) — πιθανή ατέρμονη επανάληψη`, y.loc);
          }
          this.onStep?.(y, this.steps);
          if (this.breakpoints.size && this.breakpoints.has(y.loc.line)) { this.hitBreakpoint = true; return this.status; }
          if (--budget <= 0) return this.status;
          if ((this.steps & 1023) === 0 && performance.now() > deadline) return this.status;
        } else {
          const v = this.opts.input?.(y.req);
          if (v === undefined) {
            this.pendingRead = y.req;
            this.line = y.req.loc.line;
            this.status = 'input';
            return this.status;
          }
          this.opts.onOutput?.({ kind: 'echo', text: v });
          send = v;
        }
      }
    } catch (e) {
      if (e instanceof GlossaError) {
        this.error = e.toDiagnostic();
        if (!this.error.loc && this.line) this.error.loc = { line: this.line, col: 1, endLine: this.line, endCol: 1 };
        this.status = 'error';
        return this.status;
      }
      throw e;
    }
  }
}

// ---------- Ουρά δεδομένων εισόδου ----------
export class InputQueue {
  pos = 0;
  constructor(public values: string[], public onExhausted: 'error' | 'ask' = 'error') {}
  get remaining() { return this.values.length - this.pos; }
  next(): string | undefined {
    if (this.pos < this.values.length) return this.values[this.pos++];
    if (this.onExhausted === 'ask') return undefined;
    throw new GlossaError('input', `Τα δεδομένα εισόδου εξαντλήθηκαν (διαβάστηκαν ${this.values.length} ${this.values.length === 1 ? 'τιμή' : 'τιμές'})`);
  }
}

// ---------- Headless εκτέλεση (δοκιμές, μελλοντική αξιολόγηση) ----------
export interface RunResult {
  status: 'done' | 'error' | 'compile-error';
  output: string[];
  lines: OutputLine[];
  diagnostics: Diagnostic[];
  error?: Diagnostic;
  steps: number;
  consumed: number;
}

export interface RunOptions {
  mode?: A.Mode;
  input?: string[];
  limits?: Partial<Limits>;
  decimalComma?: boolean;
  initialValues?: Record<string, Value>;
}

export function runProgram(source: string, opts: RunOptions = {}): RunResult {
  const compiled = compile(source, opts.mode ?? 'auto');
  if (!compiled.ok) {
    return { status: 'compile-error', output: [], lines: [], diagnostics: compiled.diagnostics, error: compiled.diagnostics.find((d) => d.severity === 'error'), steps: 0, consumed: 0 };
  }
  const lines: OutputLine[] = [];
  const queue = new InputQueue(opts.input ?? [], 'error');
  const s = new Session(compiled, {
    limits: opts.limits, decimalComma: opts.decimalComma, initialValues: opts.initialValues,
    input: () => queue.next(),
    onOutput: (l) => lines.push(l),
  });
  const status = s.advance();
  return {
    status: status === 'done' ? 'done' : 'error',
    output: lines.filter((l) => l.kind !== 'echo').map((l) => l.text),
    lines,
    diagnostics: compiled.diagnostics,
    error: s.error,
    steps: s.steps,
    consumed: queue.pos,
  };
}
