import * as A from './ast';
import { GlossaError, type Diagnostic, type Loc } from './errors';
import { applyBinary, applyUnary, BUILTINS, findBuiltin, type Scalar } from './values';
import { normalizeWord } from './lexer';

export interface Sym {
  name: string;
  key: string;
  kind: 'var' | 'const' | 'return';
  type: A.StaticType;
  /** Διαστάσεις δηλωμένου πίνακα· [] για απλή μεταβλητή· undefined για δυναμική χρήση. */
  dims?: number[];
  isArray: boolean;
  declared: boolean;
  constValue?: Scalar;
  loc?: Loc;
}

export interface ScopeInfo {
  name: string;
  symbols: Map<string, Sym>;
  sub?: A.Subprogram;
}

export interface FreeVariable { name: string; key: string; isArray: boolean; dimsCount: number }

export interface Analysis {
  main: ScopeInfo;
  subs: Map<string, ScopeInfo>;
  subprograms: Map<string, A.Subprogram>;
  diagnostics: Diagnostic[];
  /** Μεταβλητές που διαβάζονται αλλά δεν παίρνουν ποτέ τιμή στο κυρίως τμήμα (μόνο σε τμήματα κώδικα / Ψευδογλώσσα). */
  freeVariables: FreeVariable[];
}

const MAX_CELLS = 5_000_000;
const isNumeric = (t: A.StaticType) => t === 'int' || t === 'real' || t === 'any';

export function analyze(prog: A.Program): Analysis {
  return new Analyzer(prog).run();
}

class Analyzer {
  private diagnostics: Diagnostic[] = [];
  private subprograms = new Map<string, A.Subprogram>();
  private scope!: ScopeInfo;
  private typed: boolean;
  private assigned = new Set<string>();
  private readKeys = new Map<string, { name: string; isArray: boolean; dimsCount: number }>();
  private trackFree = false;

  constructor(private readonly prog: A.Program) {
    this.typed = prog.dialect === 'glossa';
  }

  private err(msg: string, loc?: Loc): never { throw new GlossaError('semantic', msg, loc); }
  private warn(msg: string, loc?: Loc) { this.diagnostics.push({ kind: 'semantic', severity: 'warning', message: msg, loc }); }

  run(): Analysis {
    const prog = this.prog;
    for (const s of prog.subprograms) {
      if (this.subprograms.has(s.key)) this.err(`Το υποπρόγραμμα ${s.name} ορίζεται δύο φορές`, s.loc);
      if (BUILTINS[normalizeWord(s.name)]) this.err(`Το όνομα ${s.name} ανήκει σε ενσωματωμένη συνάρτηση`, s.loc);
      this.subprograms.set(s.key, s);
    }
    const main = this.buildScope(prog.name ?? 'κυρίως', prog.consts, prog.vars);
    if (prog.name) {
      const k = prog.name.toUpperCase();
      if (main.symbols.has(k)) this.err(`Το όνομα ${prog.name} χρησιμοποιείται ήδη ως όνομα ${prog.form === 'program' ? 'του προγράμματος' : 'του αλγορίθμου'}`, main.symbols.get(k)!.loc);
    }
    this.scope = main;
    this.trackFree = prog.dialect !== 'glossa';
    this.stmts(prog.body);
    this.trackFree = false;

    const subs = new Map<string, ScopeInfo>();
    for (const s of prog.subprograms) {
      const sc = this.buildScope(s.name, s.consts, s.vars, s);
      subs.set(s.key, sc);
      this.scope = sc;
      this.stmts(s.body);
      if (s.kind === 'func' && !containsAssignTo(s.body, s.key)) {
        this.warn(`Η συνάρτηση ${s.name} δεν εκχωρεί πουθενά τιμή στο όνομά της (${s.name} ← ...)`, s.loc);
      }
    }

    const freeVariables: FreeVariable[] = [];
    for (const [key, info] of this.readKeys) {
      const sym = main.symbols.get(key);
      if (this.assigned.has(key) || sym?.kind === 'const') continue;
      if (sym?.declared && this.typed) continue;
      freeVariables.push({ name: info.name, key, isArray: info.isArray, dimsCount: info.dimsCount });
    }
    return { main, subs, subprograms: this.subprograms, diagnostics: this.diagnostics, freeVariables };
  }

  private buildScope(name: string, consts: A.ConstDecl[], vars: A.VarDecl[], sub?: A.Subprogram): ScopeInfo {
    const sc: ScopeInfo = { name, symbols: new Map(), sub };
    this.scope = sc;
    for (const c of consts) {
      if (sc.symbols.has(c.key)) this.err(`Το όνομα ${c.name} έχει ήδη δηλωθεί`, c.loc);
      const v = this.constEval(c.value);
      if (v === undefined) this.err(`Η τιμή της σταθεράς ${c.name} πρέπει να είναι σταθερή έκφραση`, c.value.loc);
      const type: A.StaticType = typeof v === 'boolean' ? 'bool' : typeof v === 'string' ? 'str' : Number.isInteger(v) && this.exprType(c.value) === 'int' ? 'int' : 'real';
      sc.symbols.set(c.key, { name: c.name, key: c.key, kind: 'const', type, isArray: false, dims: [], declared: true, constValue: v, loc: c.loc });
    }
    for (const d of vars) {
      if (sc.symbols.has(d.key)) this.err(`Το όνομα ${d.name} έχει ήδη δηλωθεί`, d.loc);
      if (sub && d.key === sub.key) this.err(`Το όνομα ${d.name} είναι το όνομα του υποπρογράμματος και δεν δηλώνεται ως μεταβλητή`, d.loc);
      if (this.subprograms.has(d.key)) this.err(`Το όνομα ${d.name} χρησιμοποιείται ήδη από υποπρόγραμμα`, d.loc);
      const dims = d.dims.map((e) => {
        const v = this.constEval(e);
        if (typeof v !== 'number' || !Number.isInteger(v)) this.err(`Η διάσταση του πίνακα ${d.name} πρέπει να είναι ακέραια σταθερά`, e.loc);
        if (v < 1) this.err(`Η διάσταση του πίνακα ${d.name} πρέπει να είναι θετική (δόθηκε ${v})`, e.loc);
        return v;
      });
      if (dims.reduce((a, b) => a * b, 1) > MAX_CELLS) this.err(`Ο πίνακας ${d.name} είναι υπερβολικά μεγάλος (όριο ${MAX_CELLS.toLocaleString('el-GR')} στοιχεία)`, d.loc);
      sc.symbols.set(d.key, { name: d.name, key: d.key, kind: 'var', type: d.type, isArray: dims.length > 0, dims, declared: true, loc: d.loc });
    }
    if (sub) {
      const seen = new Set<string>();
      for (const p of sub.params) {
        if (seen.has(p.key)) this.err(`Η παράμετρος ${p.name} εμφανίζεται δύο φορές`, p.loc);
        seen.add(p.key);
        if (!sc.symbols.has(p.key)) {
          if (this.typed) this.err(`Η παράμετρος ${p.name} πρέπει να δηλωθεί στο τμήμα ΜΕΤΑΒΛΗΤΕΣ ${sub.kind === 'func' ? 'της συνάρτησης' : 'της διαδικασίας'} ${sub.name}`, p.loc);
          sc.symbols.set(p.key, { name: p.name, key: p.key, kind: 'var', type: 'any', isArray: false, declared: false, loc: p.loc });
        } else if (sc.symbols.get(p.key)!.kind === 'const') this.err(`Η παράμετρος ${p.name} δεν μπορεί να είναι σταθερά`, p.loc);
      }
      if (sub.kind === 'func') {
        sc.symbols.set(sub.key, { name: sub.name, key: sub.key, kind: 'return', type: sub.returnType ?? 'any', isArray: false, dims: [], declared: true, loc: sub.loc });
      }
    }
    return sc;
  }

  /** Αποτίμηση σταθερής έκφρασης (για ΣΤΑΘΕΡΕΣ και διαστάσεις πινάκων). */
  private constEval(e: A.Expr): Scalar | undefined {
    switch (e.kind) {
      case 'num': case 'str': case 'bool': return e.value;
      case 'var': { const s = this.scope.symbols.get(e.key); return s?.kind === 'const' ? s.constValue : undefined; }
      case 'unary': { const v = this.constEval(e.operand); return v === undefined ? undefined : applyUnary(e.op, v, e.loc); }
      case 'binary': {
        const l = this.constEval(e.left), r = this.constEval(e.right);
        return l === undefined || r === undefined ? undefined : applyBinary(e.op, l, r, e.loc);
      }
      default: return undefined;
    }
  }

  // ---------- σύμβολα ----------
  private lookup(name: string, key: string, loc: Loc, asArray: boolean, dimsCount: number): Sym {
    let s = this.scope.symbols.get(key);
    if (!s) {
      if (this.typed) {
        if (this.subprograms.has(key)) this.err(`Το ${name} είναι υποπρόγραμμα, όχι μεταβλητή`, loc);
        this.err(`Η μεταβλητή ${name} δεν έχει δηλωθεί${this.scope.sub ? ` στο υποπρόγραμμα ${this.scope.sub.name}` : ''} (τμήμα ΜΕΤΑΒΛΗΤΕΣ)`, loc);
      }
      if (this.subprograms.has(key)) this.err(`Το ${name} είναι υποπρόγραμμα, όχι μεταβλητή`, loc);
      s = { name, key, kind: 'var', type: 'any', isArray: asArray, declared: false, loc };
      if (asArray) s.dims = undefined;
      this.scope.symbols.set(key, s);
      (s as Sym & { dimsCount?: number }).dimsCount = dimsCount;
    }
    return s;
  }

  private checkLValue(lv: A.LValue, forRead = false): A.StaticType {
    const isIdx = lv.kind === 'index';
    const s = this.lookup(lv.name, lv.key, lv.loc, isIdx, isIdx ? lv.indices.length : 0);
    if (s.kind === 'const') this.err(`Η ${lv.name} είναι σταθερά και δεν μπορεί να αλλάξει τιμή`, lv.loc);
    if (this.scope === this.mainScope() || this.trackFree) this.assigned.add(lv.key);
    this.checkArrayUse(s, lv);
    if (lv.kind === 'index') lv.indices.forEach((i) => this.checkIndex(i));
    if (forRead && s.kind === 'return') this.err(`Δεν επιτρέπεται ΔΙΑΒΑΣΕ στο όνομα της συνάρτησης ${lv.name}`, lv.loc);
    lv.type = s.type;
    return s.type;
  }

  private mainScope() { return this.scope.sub ? undefined : this.scope; }

  private checkArrayUse(s: Sym, e: A.VarRef | A.IndexRef, allowWhole = false) {
    if (e.kind === 'index') {
      if (!s.isArray) {
        if (s.declared) this.err(`Η ${s.name} δεν είναι πίνακας`, e.loc);
        this.err(`Η ${s.name} χρησιμοποιείται και ως απλή μεταβλητή και ως πίνακας`, e.loc);
      }
      const n = s.dims ? s.dims.length : (s as Sym & { dimsCount?: number }).dimsCount;
      if (n !== undefined && n !== e.indices.length) {
        this.err(`Ο πίνακας ${s.name} έχει ${n} ${n === 1 ? 'διάσταση' : 'διαστάσεις'}, αλλά δόθηκαν ${e.indices.length} δείκτες`, e.loc);
      }
    } else if (s.isArray && !allowWhole) {
      this.err(`Ο πίνακας ${s.name} χρησιμοποιείται χωρίς δείκτη — π.χ. ${s.name}[i]`, e.loc);
    }
  }

  private checkIndex(e: A.Expr) {
    const t = this.exprType(e);
    if (t !== 'int' && t !== 'any') this.err(`Ο δείκτης πίνακα πρέπει να είναι ακέραιος (βρέθηκε ${A.TYPE_LABEL[t]})`, e.loc);
  }

  private assignCompat(target: A.StaticType, value: A.StaticType, loc: Loc, what: string) {
    if (target === 'any' || value === 'any' || target === value) return;
    if (target === 'real' && value === 'int') return;
    if (target === 'int' && value === 'real') this.err(`Δεν μπορεί να εκχωρηθεί πραγματική τιμή σε ακέραια μεταβλητή (${what})`, loc);
    this.err(`Ασυμβατότητα τύπων: ${what} είναι ${A.TYPE_LABEL[target]}, ενώ η τιμή είναι ${A.TYPE_LABEL[value]}`, loc);
  }

  private cond(e: A.Expr, what: string) {
    const t = this.exprType(e);
    if (t !== 'bool' && t !== 'any') this.err(`Η συνθήκη ${what} πρέπει να είναι λογική έκφραση (βρέθηκε ${A.TYPE_LABEL[t]})`, e.loc);
  }

  // ---------- εντολές ----------
  private stmts(list: A.Stmt[]) { for (const s of list) this.stmt(s); }

  private stmt(s: A.Stmt) {
    switch (s.kind) {
      case 'assign': {
        const vt = this.exprType(s.value);
        const tt = this.checkLValue(s.target);
        this.assignCompat(tt, vt, s.loc, `η ${s.target.name}`);
        break;
      }
      case 'read':
        for (const t of s.targets) this.checkLValue(t, true);
        break;
      case 'write':
        for (const a of s.args) {
          if ((a.kind === 'var') && this.scope.symbols.get(a.key)?.isArray) this.err(`Ο πίνακας ${a.name} δεν εμφανίζεται ολόκληρος — χρησιμοποιήστε επανάληψη και δείκτη`, a.loc);
          this.exprType(a);
        }
        break;
      case 'results':
        for (const t of s.targets) this.exprType(t);
        break;
      case 'if':
        for (const b of s.branches) { this.cond(b.cond, 'του ΑΝ'); this.stmts(b.body); }
        if (s.elseBody) this.stmts(s.elseBody);
        break;
      case 'select': {
        const t = this.exprType(s.expr);
        for (const c of s.cases) {
          for (const test of c.tests) {
            const vals = test.kind === 'range' ? [test.from, test.to] : [test.value];
            for (const v of vals) {
              const vt = this.exprType(v);
              if (!comparable(t, vt)) this.err(`Η τιμή της ΠΕΡΙΠΤΩΣΗΣ (${A.TYPE_LABEL[vt]}) δεν συγκρίνεται με την έκφραση του ΕΠΙΛΕΞΕ (${A.TYPE_LABEL[t]})`, v.loc);
            }
          }
          this.stmts(c.body);
        }
        if (s.elseBody) this.stmts(s.elseBody);
        break;
      }
      case 'for': {
        const ct = this.checkLValue(s.counter);
        if (!isNumeric(ct)) this.err(`Η μεταβλητή του ΓΙΑ πρέπει να είναι αριθμητική`, s.counter.loc);
        for (const [e, w] of [[s.from, 'αρχική τιμή'], [s.to, 'τελική τιμή'], [s.step, 'βήμα']] as const) {
          if (!e) continue;
          const t = this.exprType(e);
          if (!isNumeric(t)) this.err(`Η ${w} του ΓΙΑ πρέπει να είναι αριθμός`, e.loc);
          if (w !== 'τελική τιμή') this.assignCompat(ct, t, e.loc, `η μεταβλητή ${s.counter.name} του ΓΙΑ`);
        }
        if (s.step) {
          const sv = this.constEval(s.step);
          if (sv === 0) this.err('Το βήμα της ΓΙΑ δεν μπορεί να είναι μηδέν', s.step.loc);
        }
        if (s.counter.kind === 'var' && assignsTo(s.body, s.counter.key)) this.warn(`Η μεταβλητή ${s.counter.name} του ΓΙΑ αλλάζει μέσα στην επανάληψη — αυτό δεν επιτρέπεται στις σχολικές ασκήσεις`, s.loc);
        this.stmts(s.body);
        break;
      }
      case 'while': this.cond(s.cond, 'του ΟΣΟ'); this.stmts(s.body); break;
      case 'repeat': this.stmts(s.body); this.cond(s.cond, 'του ΜΕΧΡΙΣ_ΟΤΟΥ'); break;
      case 'swap': {
        const a = this.checkLValue(s.a), b = this.checkLValue(s.b);
        if (a !== 'any' && b !== 'any' && a !== b) this.err(`Η ΑΝΤΙΜΕΤΑΘΕΣΕ απαιτεί μεταβλητές ίδιου τύπου`, s.loc);
        break;
      }
      case 'callproc': {
        const sub = this.subprograms.get(s.key);
        if (!sub) {
          if (findBuiltin(s.name)) this.err(`Η ${s.name} είναι συνάρτηση και καλείται μέσα σε έκφραση, όχι με ΚΑΛΕΣΕ`, s.loc);
          this.err(`Δεν υπάρχει διαδικασία με όνομα ${s.name}`, s.loc);
        }
        if (sub.kind !== 'proc') this.err(`Η ${s.name} είναι συνάρτηση· η ΚΑΛΕΣΕ χρησιμοποιείται μόνο για διαδικασίες`, s.loc);
        this.checkArgs(sub, s.args, s.loc);
        break;
      }
    }
  }

  private checkArgs(sub: A.Subprogram, args: A.Expr[], loc: Loc) {
    if (args.length !== sub.params.length) {
      this.err(`${sub.kind === 'func' ? 'Η συνάρτηση' : 'Η διαδικασία'} ${sub.name} έχει ${sub.params.length} ${sub.params.length === 1 ? 'παράμετρο' : 'παραμέτρους'}, αλλά δόθηκαν ${args.length}`, loc);
    }
    const subDecl = new Map(sub.vars.map((v) => [v.key, v]));
    args.forEach((a, i) => {
      const p = sub.params[i];
      const decl = subDecl.get(p.key);
      const paramIsArray = !!decl && decl.dims.length > 0;
      if (a.kind === 'var') {
        const s = this.lookup(a.name, a.key, a.loc, false, 0);
        if (s.isArray) {
          if (decl && !paramIsArray) this.err(`Η παράμετρος ${p.name} δεν είναι πίνακας, αλλά δόθηκε ο πίνακας ${a.name}`, a.loc);
          if (decl && s.dims && decl.dims.length !== s.dims.length) this.err(`Ο πίνακας ${a.name} δεν έχει τις ίδιες διαστάσεις με την παράμετρο ${p.name}`, a.loc);
          a.type = s.type;
          if (decl && s.type !== 'any' && s.type !== decl.type) this.err(`Ο πίνακας ${a.name} (${A.TYPE_LABEL[s.type]}) δεν είναι ίδιου τύπου με την παράμετρο ${p.name} (${A.TYPE_LABEL[decl.type]})`, a.loc);
          if (this.scope === this.mainScope() || this.trackFree) this.readKeys.set(a.key, { name: a.name, isArray: true, dimsCount: s.dims?.length ?? 0 });
          return;
        }
      }
      if (paramIsArray) this.err(`Η παράμετρος ${p.name} είναι πίνακας· πρέπει να δοθεί όνομα πίνακα`, a.loc);
      const t = this.exprType(a);
      if (decl) {
        if (sub.kind === 'proc' && (a.kind === 'var' || a.kind === 'index') && t !== 'any' && t !== decl.type) {
          this.err(`Το όρισμα ${a.name} (${A.TYPE_LABEL[t]}) δεν είναι ίδιου τύπου με την παράμετρο ${p.name} (${A.TYPE_LABEL[decl.type]})`, a.loc);
        }
        this.assignCompat(decl.type, t, a.loc, `η παράμετρος ${p.name}`);
      }
    });
  }

  // ---------- εκφράσεις ----------
  private exprType(e: A.Expr): A.StaticType {
    const t = this.exprTypeInner(e);
    e.type = t;
    return t;
  }

  private exprTypeInner(e: A.Expr): A.StaticType {
    switch (e.kind) {
      case 'num': return e.isInt ? 'int' : 'real';
      case 'str': return 'str';
      case 'bool': return 'bool';
      case 'var': case 'index': {
        const s = this.lookup(e.name, e.key, e.loc, e.kind === 'index', e.kind === 'index' ? e.indices.length : 0);
        this.checkArrayUse(s, e);
        if (e.kind === 'index') { e.indices.forEach((i) => this.checkIndex(i)); e.hasCall = e.indices.some((i) => i.hasCall); }
        if ((this.scope === this.mainScope() || this.trackFree) && !this.scope.sub && s.kind !== 'const') {
          if (!this.readKeys.has(e.key)) this.readKeys.set(e.key, { name: e.name, isArray: s.isArray, dimsCount: e.kind === 'index' ? e.indices.length : 0 });
        }
        return s.type;
      }
      case 'call': {
        const b = findBuiltin(e.name);
        const sub = this.subprograms.get(e.key);
        if (sub) {
          if (sub.kind !== 'func') this.err(`Η ${e.name} είναι διαδικασία και καλείται με ΚΑΛΕΣΕ, όχι μέσα σε έκφραση`, e.loc);
          this.checkArgs(sub, e.args, e.loc);
          e.hasCall = true;
          return sub.returnType ?? 'any';
        }
        if (b) {
          e.builtin = true;
          if (e.args.length !== 1) this.err(`Η συνάρτηση ${b.name} δέχεται ένα όρισμα`, e.loc);
          const t = this.exprType(e.args[0]);
          if (!isNumeric(t)) this.err(`Η συνάρτηση ${b.name} δέχεται αριθμό (βρέθηκε ${A.TYPE_LABEL[t]})`, e.args[0].loc);
          e.hasCall = !!e.args[0].hasCall;
          return b.ret(t);
        }
        const s = this.scope.symbols.get(e.key);
        if (s?.isArray) this.err(`Για πρόσβαση σε στοιχείο πίνακα χρησιμοποιούνται αγκύλες: ${e.name}[...]`, e.loc);
        this.err(`Δεν υπάρχει συνάρτηση με όνομα ${e.name}`, e.loc);
      }
      // eslint-disable-next-line no-fallthrough
      case 'unary': {
        const t = this.exprType(e.operand);
        e.hasCall = e.operand.hasCall;
        if (e.op === 'ΟΧΙ') {
          if (t !== 'bool' && t !== 'any') this.err(`Ο τελεστής ΟΧΙ εφαρμόζεται σε λογική έκφραση (βρέθηκε ${A.TYPE_LABEL[t]})`, e.loc);
          return 'bool';
        }
        if (!isNumeric(t)) this.err(`Το πρόσημο ${e.op} εφαρμόζεται μόνο σε αριθμούς`, e.loc);
        return t;
      }
      case 'binary': {
        const l = this.exprType(e.left), r = this.exprType(e.right);
        e.hasCall = e.left.hasCall || e.right.hasCall;
        const bad = (what: string): never => this.err(`Ο τελεστής ${e.op} ${what} (βρέθηκαν ${A.TYPE_LABEL[l]} και ${A.TYPE_LABEL[r]})`, e.loc);
        switch (e.op) {
          case '+': case '-': case '*':
            if (!isNumeric(l) || !isNumeric(r)) bad('εφαρμόζεται μόνο σε αριθμούς');
            return l === 'any' || r === 'any' ? 'any' : l === 'int' && r === 'int' ? 'int' : 'real';
          case '/':
            if (!isNumeric(l) || !isNumeric(r)) bad('εφαρμόζεται μόνο σε αριθμούς');
            return 'real';
          case '^':
            if (!isNumeric(l) || !isNumeric(r)) bad('εφαρμόζεται μόνο σε αριθμούς');
            return l === 'any' || r === 'any' ? 'any' : l === 'int' && r === 'int' ? 'int' : 'real';
          case 'DIV': case 'MOD':
            if ((l !== 'int' && l !== 'any') || (r !== 'int' && r !== 'any')) bad('εφαρμόζεται μόνο σε ακεραίους');
            return 'int';
          case 'ΚΑΙ': case 'Η':
            if ((l !== 'bool' && l !== 'any') || (r !== 'bool' && r !== 'any')) bad('εφαρμόζεται μόνο σε λογικές εκφράσεις');
            return 'bool';
          default:
            if (!comparable(l, r)) bad('συγκρίνει τιμές ίδιου είδους');
            if ((l === 'bool' || r === 'bool') && e.op !== '=' && e.op !== '<>') bad('— οι λογικές τιμές συγκρίνονται μόνο με = και <>');
            return 'bool';
        }
      }
    }
  }
}

function comparable(a: A.StaticType, b: A.StaticType) {
  if (a === 'any' || b === 'any') return true;
  if (isNumeric(a) && isNumeric(b)) return true;
  return a === b;
}

function walk(list: A.Stmt[], fn: (s: A.Stmt) => boolean): boolean {
  for (const s of list) {
    if (fn(s)) return true;
    switch (s.kind) {
      case 'if': if (s.branches.some((b) => walk(b.body, fn)) || (s.elseBody && walk(s.elseBody, fn))) return true; break;
      case 'select': if (s.cases.some((c) => walk(c.body, fn)) || (s.elseBody && walk(s.elseBody, fn))) return true; break;
      case 'for': case 'while': case 'repeat': if (walk(s.body, fn)) return true; break;
    }
  }
  return false;
}
function containsAssignTo(list: A.Stmt[], key: string) {
  return walk(list, (s) => s.kind === 'assign' && s.target.key === key);
}
function assignsTo(list: A.Stmt[], key: string) {
  return walk(list, (s) =>
    (s.kind === 'assign' && s.target.kind === 'var' && s.target.key === key) ||
    (s.kind === 'read' && s.targets.some((t) => t.kind === 'var' && t.key === key)) ||
    (s.kind === 'for' && s.counter.kind === 'var' && s.counter.key === key));
}
