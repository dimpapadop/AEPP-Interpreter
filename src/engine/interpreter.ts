import type * as A from './ast';
import { GlossaError, type Loc } from './errors';
import type { Analysis, ScopeInfo } from './semantic';
import {
  applyBinary, applyUnary, cloneArray, convertInput, findBuiltin, formatValue, isArray, typeOfValue,
  type ArrayValue, type Scalar, type Value,
} from './values';

/** Κελί μνήμης μεταβλητής. */
export interface Cell {
  name: string;
  type: A.StaticType;
  value: Value | undefined;
  isConst: boolean;
}

export interface Frame {
  name: string;
  cells: Map<string, Cell>;
  sub?: A.Subprogram;
  /** Γραμμή κλήσης (για στοίβα κλήσεων). */
  callLine?: number;
}

export interface ReadRequest { name: string; type: A.StaticType; loc: Loc }

/** Φάση βήματος: επιτρέπει στο διάγραμμα ροής να διακρίνει αρχικοποίηση/έλεγχο/αύξηση του ΓΙΑ και τον έλεγχο του ΜΕΧΡΙΣ_ΟΤΟΥ. */
export type Phase = 'init' | 'cond' | 'inc' | 'until';
export interface StepYield { k: 'step'; stmt: A.Stmt; loc: Loc; ph?: Phase }

/** Γεγονότα που παράγει ο διερμηνευτής προς τον οδηγό εκτέλεσης. */
export type Yield = StepYield | { k: 'read'; req: ReadRequest };

/** Δομημένα γεγονότα εκτέλεσης (πίνακας τιμών, οπτικοποίηση πινάκων). Παράγονται μόνο όταν υπάρχει listener. */
export interface LastCond { loc?: Loc; txt?: string; v: boolean; stmt: number; br: number; f?: { name: string; cur: number; end: number; up: boolean } }
/** Κείμενο συνθήκης του ΓΙΑ, π.χ. «i (11) ≤ 20». */
export function condText(c: LastCond): string | undefined {
  if (c.txt) return c.txt;
  return c.f ? `${c.f.name} (${formatValue(c.f.cur)}) ${c.f.up ? '≤' : '≥'} ${formatValue(c.f.end)}` : undefined;
}

export type TraceEvent =
  | { t: 'set'; scope: string; name: string; idx?: number[]; old?: Scalar; v: Scalar; sw?: boolean }
  | { t: 'cond'; loc?: Loc; txt?: string; v: boolean; stmt: number; br: number }
  | { t: 'in'; raw: string }
  | { t: 'out'; text: string }
  | { t: 'aread'; scope: string; name: string; idx: number[]; v: Scalar; cond: boolean };

export interface OutputSink {
  write(line: string): void;
  result?(name: string, value: string): void;
}

export interface InterpreterOptions {
  decimalComma?: boolean;
  maxCallDepth?: number;
  /** Αρχικές τιμές για ελεύθερες μεταβλητές τμήματος κώδικα (δίνονται ρητά από τον χρήστη). */
  initialValues?: Record<string, Value>;
}

type Gen<T> = Generator<Yield, T, string | undefined>;

export class Interpreter {
  readonly frames: Frame[] = [];
  private readonly maxDepth: number;
  /** Προαιρετικός παραλήπτης δομημένων γεγονότων. */
  listener?: (e: TraceEvent) => void;
  /** Τελευταία συνθήκη που αποτιμήθηκε (για το πάνελ μεταβλητών). */
  lastCond?: LastCond;
  private inCond = false;
  private swapFlag = false;

  constructor(
    private readonly prog: A.Program,
    private readonly analysis: Analysis,
    private readonly out: OutputSink,
    private readonly opts: InterpreterOptions = {},
  ) {
    this.maxDepth = opts.maxCallDepth ?? 1000;
  }

  get frame(): Frame { return this.frames[this.frames.length - 1]; }

  *run(): Gen<void> {
    const main = this.makeFrame(this.analysis.main, this.prog.name ?? 'Κυρίως');
    this.frames.push(main);
    if (this.opts.initialValues) {
      for (const [key, v] of Object.entries(this.opts.initialValues)) {
        const cell = main.cells.get(key) ?? this.dynCell(main, key, key);
        cell.value = isArray(v) ? cloneArray(v) : v;
      }
    }
    yield* this.block(this.prog.body);
  }

  private makeFrame(scope: ScopeInfo, name: string, sub?: A.Subprogram): Frame {
    const cells = new Map<string, Cell>();
    for (const s of scope.symbols.values()) {
      if (!s.declared && s.kind === 'var') continue; // δυναμικές μεταβλητές: δημιουργούνται στην πρώτη εκχώρηση
      let value: Value | undefined;
      if (s.kind === 'const') value = s.constValue;
      else if (s.isArray && s.dims) {
        const size = s.dims.reduce((a, b) => a * b, 1);
        value = { kind: 'array', elemType: s.type, dims: [...s.dims], fixed: true, data: new Array(size) } satisfies ArrayValue;
      }
      cells.set(s.key, { name: s.name, type: s.type, value, isConst: s.kind === 'const' });
    }
    return { name, cells, sub };
  }

  private dynCell(frame: Frame, key: string, name: string): Cell {
    const c: Cell = { name, type: 'any', value: undefined, isConst: false };
    frame.cells.set(key, c);
    return c;
  }

  private ystep(s: A.Stmt, ph: Phase | undefined, loc: Loc): StepYield {
    const m = (s.ys ??= {});
    const key = ph ?? 'n';
    return (m[key] ??= { k: 'step', stmt: s, loc, ph }) as StepYield;
  }

  // ---------- εντολές ----------
  private *block(list: A.Stmt[]): Gen<void> {
    for (let i = 0; i < list.length; i++) yield* this.stmt(list[i]);
  }

  private *stmt(s: A.Stmt): Gen<void> {
    yield this.ystep(s, s.kind === 'for' ? 'init' : undefined, s.loc);
    switch (s.kind) {
      case 'assign': {
        const v = s.value.hasCall ? yield* this.evalG(s.value) : this.eval(s.value);
        yield* this.assignTo(s.target, v, s.loc);
        return;
      }
      case 'read':
        for (const t of s.targets) {
          const cell = this.frame.cells.get(t.key);
          const type = cell ? (isArray(cell.value) ? cell.value.elemType : cell.type) : 'any';
          const name = t.kind === 'index' ? `${t.name}[${t.indices.map((i) => formatValue(this.evalScalar(i))).join(', ')}]` : t.name;
          const raw = yield { k: 'read', req: { name, type, loc: t.loc } };
          if (raw === undefined) throw new GlossaError('input', 'Δεν δόθηκε τιμή εισόδου', t.loc);
          const v = convertInput(raw, type, !!this.opts.decimalComma);
          if (typeof v === 'object') throw new GlossaError('input', `${v.error} (για τη ${name})`, t.loc);
          this.listener?.({ t: 'in', raw });
          yield* this.assignTo(t, v, t.loc);
        }
        return;
      case 'write': {
        const parts: string[] = [];
        for (const a of s.args) {
          const v = a.hasCall ? yield* this.evalG(a) : this.eval(a);
          parts.push(formatValue(v));
        }
        const line = parts.join(' ');
        this.listener?.({ t: 'out', text: line });
        this.out.write(line);
        return;
      }
      case 'results':
        for (const t of s.targets) {
          const v = this.eval(t);
          if (this.out.result) this.out.result(t.kind === 'index' ? `${t.name}[${t.indices.map((i) => formatValue(this.evalScalar(i))).join(', ')}]` : t.name, formatValue(v));
        }
        return;
      case 'if':
        for (let bi = 0; bi < s.branches.length; bi++) {
          const b = s.branches[bi];
          if (yield* this.condition(b.cond, s.id, bi)) { yield* this.block(b.body); return; }
        }
        if (s.elseBody) yield* this.block(s.elseBody);
        return;
      case 'select': {
        const v = s.expr.hasCall ? yield* this.evalG(s.expr) : this.eval(s.expr);
        for (let ci = 0; ci < s.cases.length; ci++) {
          const c = s.cases[ci];
          let matched = false;
          for (const t of c.tests) {
            if (yield* this.caseMatches(v, t)) { matched = true; break; }
          }
          this.noteCond(c.loc, undefined, matched, s.id, ci);
          if (matched) { yield* this.block(c.body); return; }
        }
        if (s.elseBody) yield* this.block(s.elseBody);
        return;
      }
      case 'for': yield* this.forLoop(s); return;
      case 'while':
        while (yield* this.condition(s.cond, s.id)) {
          yield* this.block(s.body);
          yield this.ystep(s, undefined, s.loc);
        }
        return;
      case 'repeat':
        for (;;) {
          yield* this.block(s.body);
          yield this.ystep(s, 'until', s.untilLoc);
          if (yield* this.condition(s.cond, s.id)) return;
        }
      case 'swap': {
        const a = this.eval(s.a), b = this.eval(s.b);
        this.swapFlag = true;
        yield* this.assignTo(s.a, b, s.loc);
        yield* this.assignTo(s.b, a, s.loc);
        this.swapFlag = false;
        return;
      }
      case 'callproc': {
        const sub = this.analysis.subprograms.get(s.key)!;
        yield* this.call(sub, s.args, s.loc);
        return;
      }
    }
  }

  private *condition(e: A.Expr, stmt: number, br = 0): Gen<boolean> {
    const prev = this.inCond;
    this.inCond = true;
    const v = e.hasCall ? yield* this.evalG(e) : this.eval(e);
    this.inCond = prev;
    if (typeof v !== 'boolean') throw new GlossaError('runtime', 'Η συνθήκη πρέπει να έχει λογική τιμή (ΑΛΗΘΗΣ/ΨΕΥΔΗΣ)', e.loc);
    this.noteCond(e.loc, undefined, v, stmt, br);
    return v;
  }

  private noteFor(s: A.ForStmt, cur: number, end: number, up: boolean, go: boolean) {
    const lc = (this.lastCond ??= { v: go, stmt: s.id, br: 0 });
    lc.loc = undefined; lc.txt = undefined; lc.v = go; lc.stmt = s.id; lc.br = 0;
    lc.f = { name: s.counter.name, cur, end, up };
    if (this.listener) this.listener({ t: 'cond', txt: condText(lc), v: go, stmt: s.id, br: 0 });
  }

  private noteCond(loc: Loc | undefined, txt: string | undefined, v: boolean, stmt: number, br: number) {
    const lc = this.lastCond;
    if (lc) { lc.loc = loc; lc.txt = txt; lc.v = v; lc.stmt = stmt; lc.br = br; lc.f = undefined; }
    else this.lastCond = { loc, txt, v, stmt, br };
    this.listener?.({ t: 'cond', loc, txt, v, stmt, br });
  }

  private *caseMatches(v: Scalar, t: A.CaseTest): Gen<boolean> {
    const ev = (e: A.Expr) => (e.hasCall ? this.evalG(e) : (function* (x: Scalar) { return x; })(this.eval(e)));
    if (t.kind === 'value') return applyBinary('=', v, yield* ev(t.value), t.value.loc) as boolean;
    if (t.kind === 'cmp') return applyBinary(t.op, v, yield* ev(t.value), t.value.loc) as boolean;
    const from = yield* ev(t.from), to = yield* ev(t.to);
    return (applyBinary('>=', v, from, t.from.loc) as boolean) && (applyBinary('<=', v, to, t.to.loc) as boolean);
  }

  /** ΓΙΑ: ισοδύναμη με ΟΣΟ (σχολικό βιβλίο) — η τελική τιμή και το βήμα επαναϋπολογίζονται σε κάθε έλεγχο.
   *  Βήματα: αρχικοποίηση (init) → έλεγχος (cond) → σώμα → αύξηση (inc) → έλεγχος (cond) … */
  private *forLoop(s: A.ForStmt): Gen<void> {
    const ev = (e: A.Expr) => (e.hasCall ? this.evalG(e) : (function* (x: Scalar) { return x; })(this.eval(e)));
    const num = (v: Scalar, what: string, loc: Loc) => {
      if (typeof v !== 'number') throw new GlossaError('runtime', `Η ${what} του ΓΙΑ πρέπει να είναι αριθμός`, loc);
      return v;
    };
    const start = num(yield* ev(s.from), 'αρχική τιμή', s.from.loc);
    yield* this.assignTo(s.counter, start, s.loc);
    const stepOf = function* (this: Interpreter): Gen<number> {
      if (!s.step) return 1;
      const st = num(yield* ev(s.step), 'τιμή βήματος', s.step.loc);
      if (st === 0) throw new GlossaError('runtime', 'Το βήμα της ΓΙΑ δεν μπορεί να είναι μηδέν (ατέρμονη επανάληψη)', s.step.loc);
      return st;
    }.bind(this);
    for (;;) {
      yield this.ystep(s, 'cond', s.loc);
      const step = yield* stepOf();
      const end = num(yield* ev(s.to), 'τελική τιμή', s.to.loc);
      const cur = num(this.eval(s.counter), 'μεταβλητή', s.counter.loc);
      const go = step > 0 ? cur <= end : cur >= end;
      this.noteFor(s, cur, end, step > 0, go);
      if (!go) return;
      yield* this.block(s.body);
      yield this.ystep(s, 'inc', s.loc);
      const st = yield* stepOf();
      const now = num(this.eval(s.counter), 'μεταβλητή', s.counter.loc);
      yield* this.assignTo(s.counter, applyBinary('+', now, st, s.loc), s.loc);
    }
  }

  // ---------- υποπρογράμματα ----------
  private *call(sub: A.Subprogram, args: A.Expr[], loc: Loc): Gen<Scalar | undefined> {
    if (this.frames.length >= this.maxDepth) {
      throw new GlossaError('limit', `Υπέρβαση μέγιστου βάθους κλήσεων (${this.maxDepth}) — πιθανή ατέρμονη αναδρομή`, loc);
    }
    const values: Value[] = [];
    for (const a of args) {
      if (a.kind === 'var') {
        const c = this.frame.cells.get(a.key);
        if (c && isArray(c.value)) { values.push(cloneArray(c.value)); continue; }
      }
      values.push(a.hasCall ? yield* this.evalG(a) : this.eval(a));
    }
    // Οι δείκτες των ορισμάτων-στοιχείων πίνακα υπολογίζονται κατά την κλήση (για την επιστροφή τιμών).
    const argIdx = args.map((a) => (a.kind === 'index' ? a.indices.map((i) => this.evalScalar(i)) : undefined));
    const frame = this.makeFrame(this.analysis.subs.get(sub.key)!, sub.name, sub);
    frame.callLine = loc.line;
    sub.params.forEach((p, i) => {
      const cell = frame.cells.get(p.key) ?? this.dynCell(frame, p.key, p.name);
      const v = values[i];
      if (isArray(v)) {
        const target = cell.value;
        if (isArray(target) && target.fixed && v.fixed && target.dims.join() !== v.dims.join()) {
          throw new GlossaError('runtime', `Ο πίνακας-όρισμα έχει διαστάσεις [${v.dims.join(', ')}], ενώ η παράμετρος ${p.name} [${target.dims.join(', ')}]`, args[i].loc);
        }
        cell.value = isArray(target) ? { ...v, elemType: target.elemType } : v;
      } else {
        if (v === undefined) throw new GlossaError('runtime', `Το όρισμα για την παράμετρο ${p.name} δεν έχει τιμή`, args[i].loc);
        this.store(cell, v, args[i].loc, p.name, sub.name);
      }
    });
    this.frames.push(frame);
    const savedCond = this.inCond;
    this.inCond = false;
    try {
      yield* this.block(sub.body);
    } finally {
      this.frames.pop();
      this.inCond = savedCond;
    }
    if (sub.kind === 'func') {
      const r = frame.cells.get(sub.key)!.value;
      if (r === undefined) throw new GlossaError('runtime', `Η συνάρτηση ${sub.name} τερμάτισε χωρίς να επιστρέψει τιμή (δεν εκτελέστηκε εκχώρηση ${sub.name} ← ...)`, loc);
      return r as Scalar;
    }
    // Διαδικασία: επιστροφή τιμών παραμέτρων στα ορίσματα που είναι μεταβλητές (αντιγραφή εισόδου-εξόδου).
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.kind !== 'var' && a.kind !== 'index') continue;
      const pv = frame.cells.get(sub.params[i].key)?.value;
      if (pv === undefined) continue;
      if (a.kind === 'var') {
        const c = this.frame.cells.get(a.key) ?? this.dynCell(this.frame, a.key, a.name);
        if (isArray(pv)) c.value = isArray(c.value) ? { ...pv, elemType: c.value.elemType } : pv;
        else this.store(c, pv, a.loc, a.name);
      } else {
        this.storeIndex(a, argIdx[i]!, pv as Scalar, a.loc);
      }
    }
    return undefined;
  }

  // ---------- εκχώρηση ----------
  private *assignTo(t: A.LValue, v: Value, loc: Loc): Gen<void> {
    if (t.kind === 'var') {
      const c = this.frame.cells.get(t.key) ?? this.dynCell(this.frame, t.key, t.name);
      if (c.isConst) throw new GlossaError('runtime', `Η ${t.name} είναι σταθερά`, loc);
      if (isArray(c.value) || isArray(v)) throw new GlossaError('runtime', `Ο πίνακας ${t.name} χρησιμοποιείται χωρίς δείκτη`, loc);
      this.store(c, v, loc, t.name);
      return;
    }
    const idx: Scalar[] = [];
    for (const i of t.indices) idx.push(i.hasCall ? yield* this.evalG(i) : this.eval(i));
    this.storeIndex(t, idx, v as Scalar, loc);
  }

  private checkType(type: A.StaticType, v: Scalar, loc: Loc, name: string, current?: Value) {
    const vt = typeOfValue(v);
    if (type === 'any') {
      if (current !== undefined && !isArray(current)) {
        const ct = typeOfValue(current);
        const cat = (x: string) => (x === 'int' || x === 'real' ? 'num' : x);
        if (cat(ct) !== cat(vt)) throw new GlossaError('runtime', `Η ${name} είχε ${catLabel(ct)} και δεν μπορεί να πάρει ${catLabel(vt)}`, loc);
      }
      return;
    }
    if (type === vt || (type === 'real' && vt === 'int')) return;
    if (type === 'int' && vt === 'real') throw new GlossaError('runtime', `Η ${name} είναι ακέραια και δεν μπορεί να πάρει την πραγματική τιμή ${formatValue(v)}`, loc);
    throw new GlossaError('runtime', `Ασυμβατότητα τύπων στην ${name}`, loc);
  }

  private store(c: Cell, v: Scalar, loc: Loc, name: string, scope?: string) {
    this.checkType(c.type, v, loc, name, c.value);
    if (this.listener) this.listener({ t: 'set', scope: scope ?? this.frame.name, name, old: isArray(c.value) ? undefined : c.value, v });
    c.value = v;
  }

  private arrayCell(t: A.IndexRef, create: boolean): ArrayValue {
    let c = this.frame.cells.get(t.key);
    if (!c) {
      if (!create) throw new GlossaError('runtime', `Ο πίνακας ${t.name} δεν έχει πάρει τιμές`, t.loc);
      c = this.dynCell(this.frame, t.key, t.name);
    }
    if (c.value === undefined && create) {
      c.value = { kind: 'array', elemType: 'any', dims: t.indices.map(() => 0), fixed: false, data: new Map() };
    }
    if (!isArray(c.value)) {
      if (c.value === undefined) throw new GlossaError('runtime', `Ο πίνακας ${t.name} δεν έχει πάρει τιμές`, t.loc);
      throw new GlossaError('runtime', `Η ${t.name} δεν είναι πίνακας`, t.loc);
    }
    return c.value;
  }

  private offset(arr: ArrayValue, t: A.IndexRef, idx: Scalar[], write: boolean): number | string {
    if (idx.length !== arr.dims.length) throw new GlossaError('runtime', `Ο πίνακας ${t.name} έχει ${arr.dims.length} διαστάσεις`, t.loc);
    let off = 0;
    for (let d = 0; d < idx.length; d++) {
      const i = idx[d];
      if (typeof i !== 'number' || !Number.isInteger(i)) throw new GlossaError('runtime', `Ο δείκτης του πίνακα ${t.name} πρέπει να είναι ακέραιος (δόθηκε ${formatValue(i)})`, t.indices[d].loc);
      if (i < 1) throw new GlossaError('runtime', `Ο δείκτης ${i} του πίνακα ${t.name} είναι εκτός ορίων — οι δείκτες ξεκινούν από το 1`, t.indices[d].loc);
      if (arr.fixed) {
        if (i > arr.dims[d]) throw new GlossaError('runtime', `Ο δείκτης ${i} είναι εκτός ορίων του πίνακα ${t.name} (${arr.dims.map((n) => `1..${n}`).join(', ')})`, t.indices[d].loc);
        off = off * arr.dims[d] + (i - 1);
      } else if (write && i > arr.dims[d]) arr.dims[d] = i;
    }
    return arr.fixed ? off : idx.join(',');
  }

  private storeIndex(t: A.IndexRef, idx: Scalar[], v: Scalar, loc: Loc) {
    const arr = this.arrayCell(t, true);
    const off = this.offset(arr, t, idx, true);
    const label = `${t.name}[${idx.map((x) => formatValue(x)).join(', ')}]`;
    if (arr.data instanceof Map) {
      const cur = arr.data.get(off as string);
      this.checkType('any', v, loc, label, cur);
      this.listener?.({ t: 'set', scope: this.frame.name, name: t.name, idx: idx as number[], old: cur, v, sw: this.swapFlag || undefined });
      arr.data.set(off as string, v);
    } else {
      this.checkType(arr.elemType, v, loc, label);
      this.listener?.({ t: 'set', scope: this.frame.name, name: t.name, idx: idx as number[], old: arr.data[off as number], v, sw: this.swapFlag || undefined });
      arr.data[off as number] = v;
    }
  }

  // ---------- αποτίμηση ----------
  private evalScalar(e: A.Expr): Scalar { return this.eval(e); }

  /** Γρήγορη (σύγχρονη) αποτίμηση για εκφράσεις χωρίς κλήσεις συναρτήσεων χρήστη. */
  eval(e: A.Expr): Scalar {
    switch (e.kind) {
      case 'num': case 'str': case 'bool': return e.value;
      case 'var': return this.readVar(e);
      case 'index': return this.readIndex(e, e.indices.map((i) => this.eval(i)));
      case 'unary': return applyUnary(e.op, this.eval(e.operand), e.loc);
      case 'binary': return applyBinary(e.op, this.eval(e.left), this.eval(e.right), e.loc);
      case 'call': return this.builtin(e, this.eval(e.args[0]));
    }
  }

  /** Αποτίμηση εκφράσεων που περιέχουν κλήσεις συναρτήσεων χρήστη (εκτελούν εντολές, άρα βηματικά). */
  private *evalG(e: A.Expr): Gen<Scalar> {
    if (!e.hasCall) return this.eval(e);
    switch (e.kind) {
      case 'index': {
        const idx: Scalar[] = [];
        for (const i of e.indices) idx.push(yield* this.evalG(i));
        return this.readIndex(e, idx);
      }
      case 'unary': return applyUnary(e.op, yield* this.evalG(e.operand), e.loc);
      case 'binary': {
        const l = yield* this.evalG(e.left);
        const r = yield* this.evalG(e.right);
        return applyBinary(e.op, l, r, e.loc);
      }
      case 'call': {
        if (e.builtin) return this.builtin(e, yield* this.evalG(e.args[0]));
        const sub = this.analysis.subprograms.get(e.key)!;
        return (yield* this.call(sub, e.args, e.loc)) as Scalar;
      }
      default: return this.eval(e);
    }
  }

  private builtin(e: A.CallExpr, x: Scalar): Scalar {
    const b = findBuiltin(e.name);
    if (!b) throw new GlossaError('runtime', `Άγνωστη συνάρτηση ${e.name}`, e.loc);
    if (typeof x !== 'number') throw new GlossaError('runtime', `Η συνάρτηση ${b.name} δέχεται αριθμό`, e.loc);
    const r = b.fn(x, e.loc);
    if (!Number.isFinite(r)) throw new GlossaError('runtime', `Υπερχείλιση στη συνάρτηση ${b.name}`, e.loc);
    return r;
  }

  private readVar(e: A.VarRef): Scalar {
    const c = this.frame.cells.get(e.key);
    if (!c || c.value === undefined) {
      const sub = this.frame.sub;
      if (sub?.kind === 'func' && e.key === sub.key) throw new GlossaError('runtime', `Η τιμή της συνάρτησης ${sub.name} δεν έχει ακόμη οριστεί`, e.loc);
      throw new GlossaError('runtime', `Η μεταβλητή ${e.name} δεν έχει πάρει τιμή`, e.loc);
    }
    if (isArray(c.value)) throw new GlossaError('runtime', `Ο πίνακας ${e.name} χρησιμοποιείται χωρίς δείκτη`, e.loc);
    return c.value;
  }

  private readIndex(e: A.IndexRef, idx: Scalar[]): Scalar {
    const arr = this.arrayCell(e, false);
    const off = this.offset(arr, e, idx, false);
    const v = arr.data instanceof Map ? arr.data.get(off as string) : arr.data[off as number];
    if (v === undefined) throw new GlossaError('runtime', `Το στοιχείο ${e.name}[${idx.map((x) => formatValue(x)).join(', ')}] δεν έχει πάρει τιμή`, e.loc);
    if (this.listener) this.listener({ t: 'aread', scope: this.frame.name, name: e.name, idx: idx as number[], v, cond: this.inCond });
    return v;
  }
}

function catLabel(t: string) {
  return t === 'str' ? 'τιμή χαρακτήρων' : t === 'bool' ? 'λογική τιμή' : 'αριθμητική τιμή';
}
