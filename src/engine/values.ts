import type { BinOp, ScalarType, StaticType } from './ast';
import { GlossaError, type Loc } from './errors';
import { normalizeWord } from './lexer';

export type Scalar = number | string | boolean;

/** Πίνακας: σταθερών διαστάσεων (δηλωμένος) ή δυναμικός (Ψευδογλώσσα / τμήμα κώδικα). */
export interface ArrayValue {
  kind: 'array';
  elemType: StaticType;
  /** Διαστάσεις (δηλωμένοι πίνακες). Για δυναμικούς: μέγιστος δείκτης που χρησιμοποιήθηκε ανά διάσταση. */
  dims: number[];
  fixed: boolean;
  data: (Scalar | undefined)[] | Map<string, Scalar>;
}
export type Value = Scalar | ArrayValue;

export const isArray = (v: unknown): v is ArrayValue => typeof v === 'object' && v !== null && (v as ArrayValue).kind === 'array';

export function cloneArray(a: ArrayValue): ArrayValue {
  return { ...a, dims: [...a.dims], data: a.data instanceof Map ? new Map(a.data) : [...a.data] };
}

export function typeOfValue(v: Scalar): ScalarType {
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'str';
  return Number.isInteger(v) ? 'int' : 'real';
}

/** Μορφοποίηση πραγματικού: έως 15 σημαντικά ψηφία, χωρίς θόρυβο κινητής υποδιαστολής (0.1+0.2 → 0.3). */
export function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  const s = String(Number(n.toPrecision(15)));
  return s;
}

export function formatValue(v: Scalar): string {
  if (typeof v === 'boolean') return v ? 'ΑΛΗΘΗΣ' : 'ΨΕΥΔΗΣ';
  if (typeof v === 'number') return formatNumber(v);
  return v;
}

/** Μορφή εμφάνισης σε πάνελ/μηνύματα (οι συμβολοσειρές σε εισαγωγικά). */
export function displayValue(v: Scalar | undefined): string {
  if (v === undefined) return '—';
  return typeof v === 'string' ? `'${v}'` : formatValue(v);
}

const kindName = (v: Scalar) => (typeof v === 'number' ? 'αριθμό' : typeof v === 'string' ? 'συμβολοσειρά' : 'λογική τιμή');

function checkNum(n: number, loc: Loc): number {
  if (!Number.isFinite(n)) throw new GlossaError('runtime', 'Υπερχείλιση: το αποτέλεσμα της πράξης είναι εκτός ορίων', loc);
  if (Number.isInteger(n) && Math.abs(n) > Number.MAX_SAFE_INTEGER) {
    throw new GlossaError('runtime', 'Υπερχείλιση ακεραίου: το αποτέλεσμα ξεπερνά το επιτρεπτό όριο', loc);
  }
  return n;
}

function needNum(v: Scalar, op: string, loc: Loc): number {
  if (typeof v !== 'number') throw new GlossaError('runtime', `Ο τελεστής ${op} απαιτεί αριθμούς, όχι ${kindName(v)}`, loc);
  return v;
}
function needInt(v: Scalar, op: string, loc: Loc): number {
  const n = needNum(v, op, loc);
  if (!Number.isInteger(n)) throw new GlossaError('runtime', `Ο τελεστής ${op} εφαρμόζεται μόνο σε ακεραίους (δόθηκε ${formatNumber(n)})`, loc);
  return n;
}
function needBool(v: Scalar, op: string, loc: Loc): boolean {
  if (typeof v !== 'boolean') throw new GlossaError('runtime', `Ο τελεστής ${op} απαιτεί λογικές τιμές, όχι ${kindName(v)}`, loc);
  return v;
}

/** Εφαρμογή δυαδικού τελεστή με σχολική σημασιολογία. Δεν υπάρχει βραχυκύκλωση: και οι δύο τελεστέοι αποτιμώνται. */
export function applyBinary(op: BinOp, l: Scalar, r: Scalar, loc: Loc): Scalar {
  switch (op) {
    case '+': return checkNum(needNum(l, op, loc) + needNum(r, op, loc), loc);
    case '-': return checkNum(needNum(l, op, loc) - needNum(r, op, loc), loc);
    case '*': return checkNum(needNum(l, op, loc) * needNum(r, op, loc), loc);
    case '/': {
      const a = needNum(l, op, loc), b = needNum(r, op, loc);
      if (b === 0) throw new GlossaError('runtime', 'Διαίρεση με το μηδέν', loc);
      return checkNum(a / b, loc);
    }
    case 'DIV': case 'MOD': {
      const a = needInt(l, op, loc), b = needInt(r, op, loc);
      if (b === 0) throw new GlossaError('runtime', `Διαίρεση με το μηδέν (${op})`, loc);
      return op === 'DIV' ? Math.trunc(a / b) : a % b;
    }
    case '^': {
      const a = needNum(l, op, loc), b = needNum(r, op, loc);
      if (a === 0 && b < 0) throw new GlossaError('runtime', 'Το 0 δεν μπορεί να υψωθεί σε αρνητική δύναμη', loc);
      const res = Math.pow(a, b);
      if (Number.isNaN(res)) throw new GlossaError('runtime', 'Αρνητική βάση με μη ακέραιο εκθέτη', loc);
      return checkNum(res, loc);
    }
    case 'ΚΑΙ': return needBool(l, op, loc) && needBool(r, op, loc);
    case 'Η': { const a = needBool(l, op, loc); const b = needBool(r, op, loc); return a || b; }
    default: return compare(op, l, r, loc);
  }
}

function compare(op: BinOp, l: Scalar, r: Scalar, loc: Loc): boolean {
  if (typeof l !== typeof r) throw new GlossaError('runtime', `Δεν μπορεί να γίνει σύγκριση μεταξύ ${kindName(l)} και ${kindName(r)}`, loc);
  if (typeof l === 'boolean' && op !== '=' && op !== '<>') throw new GlossaError('runtime', `Οι λογικές τιμές συγκρίνονται μόνο με = και <>`, loc);
  switch (op) {
    case '=': return l === r;
    case '<>': return l !== r;
    case '<': return l < r;
    case '>': return l > r;
    case '<=': return l <= r;
    case '>=': return l >= r;
  }
  throw new GlossaError('runtime', `Άγνωστος τελεστής ${op}`, loc);
}

export function applyUnary(op: '-' | '+' | 'ΟΧΙ', v: Scalar, loc: Loc): Scalar {
  if (op === 'ΟΧΙ') return !needBool(v, 'ΟΧΙ', loc);
  const n = needNum(v, op, loc);
  return op === '-' ? (n === 0 ? 0 : -n) : n;
}

// ---------- Ενσωματωμένες συναρτήσεις ----------
export interface Builtin { name: string; ret: (arg: StaticType) => StaticType; fn: (x: number, loc: Loc) => number; desc: string }
const DEG = Math.PI / 180;
const snap = (x: number) => (Math.abs(x) < 1e-12 ? 0 : x);
export const BUILTINS: Record<string, Builtin> = {
  'Α_Μ': { name: 'Α_Μ', desc: 'Ακέραιο μέρος', ret: () => 'int', fn: (x) => Math.trunc(x) },
  'Α_Τ': { name: 'Α_Τ', desc: 'Απόλυτη τιμή', ret: (t) => (t === 'int' ? 'int' : t === 'any' ? 'any' : 'real'), fn: (x) => Math.abs(x) },
  'Τ_Ρ': { name: 'Τ_Ρ', desc: 'Τετραγωνική ρίζα', ret: () => 'real', fn: (x, loc) => { if (x < 0) throw new GlossaError('runtime', 'Τετραγωνική ρίζα αρνητικού αριθμού', loc); return Math.sqrt(x); } },
  'ΗΜ': { name: 'ΗΜ', desc: 'Ημίτονο (μοίρες)', ret: () => 'real', fn: (x) => snap(Math.sin(x * DEG)) },
  'ΣΥΝ': { name: 'ΣΥΝ', desc: 'Συνημίτονο (μοίρες)', ret: () => 'real', fn: (x) => snap(Math.cos(x * DEG)) },
  'ΕΦ': { name: 'ΕΦ', desc: 'Εφαπτομένη (μοίρες)', ret: () => 'real', fn: (x, loc) => { if (((x % 180) + 180) % 180 === 90) throw new GlossaError('runtime', 'Η εφαπτομένη δεν ορίζεται για γωνία 90° + κ·180°', loc); return snap(Math.tan(x * DEG)); } },
  'ΛΟΓ': { name: 'ΛΟΓ', desc: 'Φυσικός λογάριθμος', ret: () => 'real', fn: (x, loc) => { if (x <= 0) throw new GlossaError('runtime', 'Ο λογάριθμος ορίζεται μόνο για θετικούς αριθμούς', loc); return Math.log(x); } },
  'Ε': { name: 'Ε', desc: 'Εκθετική συνάρτηση e^x', ret: () => 'real', fn: (x) => Math.exp(x) },
};
export function findBuiltin(name: string): Builtin | undefined {
  return BUILTINS[normalizeWord(name)];
}

// ---------- Μετατροπή εισόδου ----------
const INT_RE = /^[+-]?\d+$/;
const REAL_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function unquote(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && ((s[0] === "'" && s.at(-1) === "'") || (s[0] === '"' && s.at(-1) === '"'))) return s.slice(1, -1);
  return s;
}

/** Μετατρέπει ακατέργαστη τιμή εισόδου στον τύπο του στόχου. Επιστρέφει μήνυμα λάθους ως string σε αποτυχία. */
export function convertInput(raw: string, type: StaticType, decimalComma: boolean): Scalar | { error: string } {
  const s = raw.trim();
  const num = decimalComma ? s.replace(/^([+-]?\d+),(\d+)$/, '$1.$2') : s;
  switch (type) {
    case 'int':
      if (INT_RE.test(num)) return Number(num);
      if (REAL_RE.test(num)) return { error: `Αναμενόταν ακέραιος αριθμός, δόθηκε «${s}»` };
      return { error: `Αναμενόταν ακέραιος αριθμός, δόθηκε «${s}»` };
    case 'real':
      if (REAL_RE.test(num)) return Number(num);
      if (!decimalComma && /^[+-]?\d+,\d+$/.test(s)) return { error: `Αναμενόταν αριθμός, δόθηκε «${s}» — η υποδιαστολή είναι τελεία (.)` };
      return { error: `Αναμενόταν αριθμός, δόθηκε «${s}»` };
    case 'bool': {
      const w = normalizeWord(unquote(s));
      if (w === 'ΑΛΗΘΗΣ') return true;
      if (w === 'ΨΕΥΔΗΣ') return false;
      return { error: `Αναμενόταν ΑΛΗΘΗΣ ή ΨΕΥΔΗΣ, δόθηκε «${s}»` };
    }
    case 'str':
      return unquote(raw);
    default: {
      if (REAL_RE.test(num)) return Number(num);
      const w = normalizeWord(s);
      if (w === 'ΑΛΗΘΗΣ') return true;
      if (w === 'ΨΕΥΔΗΣ') return false;
      return unquote(raw);
    }
  }
}
