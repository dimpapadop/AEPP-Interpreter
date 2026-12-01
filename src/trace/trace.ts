import type { Loc, Phase, Scalar, StepYield, TraceEvent } from '../engine';
import { formatValue, sliceLoc } from '../engine';

/** Μία μεταβολή τιμής μεταβλητής ή στοιχείου πίνακα. */
export interface Change { scope: string; name: string; idx?: number[]; old?: Scalar; v: Scalar }
export interface TraceCond { v: boolean; loc?: Loc; txt?: string }
/** Γραμμή πίνακα τιμών = ένα βήμα εκτέλεσης και ό,τι προκάλεσε. */
export interface TraceRow {
  n: number;
  line: number;
  ph?: Phase;
  sub: string | null;
  stmt: number;
  ch: Change[];
  conds: TraceCond[];
  inp: string[];
  out: string[];
}
export interface TraceBatch { rows: TraceRow[]; mainName: string; truncated: boolean; total: number; /** Πρώτο βήμα που καταγράφηκε (>1 αν το πάνελ άνοιξε κατά την εκτέλεση). */ startN: number }

export const MAX_TRACE_ROWS = 20_000;

/** Καταγράφει πραγματικά γεγονότα εκτέλεσης σε γραμμές πίνακα τιμών (ποτέ δεν κατασκευάζονται τιμές). */
export class TraceRecorder {
  private rows: TraceRow[] = [];
  private sent = 0;
  total = 0;
  truncated = false;
  private startN = 0;
  constructor(readonly mainName: string, private readonly cap = MAX_TRACE_ROWS) {}

  step(y: StepYield, n: number, sub: string | null) {
    this.total = n;
    if (!this.startN) this.startN = n;
    if (this.rows.length >= this.cap) { this.truncated = true; return; }
    this.rows.push({ n, line: y.loc.line, ph: y.ph, sub, stmt: y.stmt.id, ch: [], conds: [], inp: [], out: [] });
  }

  event(e: TraceEvent) {
    const r = this.rows[this.rows.length - 1];
    if (!r || this.truncated) return;
    switch (e.t) {
      case 'set': r.ch.push({ scope: e.scope, name: e.name, idx: e.idx, old: e.old, v: e.v }); break;
      case 'cond': r.conds.push({ v: e.v, loc: e.loc, txt: e.txt }); break;
      case 'in': r.inp.push(e.raw); break;
      case 'out': r.out.push(e.text); break;
    }
  }

  /** Γραμμές που δεν έχουν σταλεί ακόμη. Η τελευταία γραμμή (εντολή που δεν έχει εκτελεστεί ακόμη) κρατείται εκτός αν `final`. */
  drain(final: boolean): TraceBatch {
    const end = final ? this.rows.length : Math.max(this.sent, this.rows.length - 1);
    const rows = this.rows.slice(this.sent, end);
    this.sent = end;
    return { rows, mainName: this.mainName, truncated: this.truncated, total: this.total, startN: this.startN };
  }
}

// ---------- Μοντέλο πίνακα (πλευρά UI/headless) ----------
export interface TraceVar { key: string; label: string; scope: string; isArray: boolean; cols: string[] }
export interface TraceSelection { vars: string[] | 'auto'; changesOnly: boolean }

const colKeyOf = (c: Change) => `${c.scope}\u0001${c.name.toUpperCase()}${c.idx ? `[${c.idx.join(',')}]` : ''}`;
const baseKeyOf = (c: Change) => `${c.scope}\u0001${c.name.toUpperCase()}`;

export class TraceModel {
  rows: TraceRow[] = [];
  vars = new Map<string, TraceVar>();
  mainName = '';
  truncated = false;
  total = 0;
  partialFrom = 0;
  private hist = new Map<string, [number, Scalar][]>();
  private labels = new Map<string, string>();

  reset() { this.rows = []; this.vars.clear(); this.hist.clear(); this.labels.clear(); this.truncated = false; this.total = 0; this.partialFrom = 0; }

  add(b: TraceBatch) {
    this.mainName = b.mainName;
    this.partialFrom = b.startN > 1 ? b.startN : 0;
    this.truncated = b.truncated;
    this.total = b.total;
    for (const r of b.rows) {
      const i = this.rows.length;
      this.rows.push(r);
      for (const c of r.ch) {
        const ck = colKeyOf(c), bk = baseKeyOf(c);
        let v = this.vars.get(bk);
        if (!v) {
          v = { key: bk, label: c.scope === b.mainName ? c.name : `${c.scope}.${c.name}`, scope: c.scope, isArray: !!c.idx, cols: [] };
          this.vars.set(bk, v);
        }
        if (c.idx) v.isArray = true;
        if (!this.hist.has(ck)) {
          this.hist.set(ck, []);
          v.cols.push(ck);
          this.labels.set(ck, c.idx ? `${v.label}[${c.idx.join(',')}]` : v.label);
        }
        this.hist.get(ck)!.push([i, c.v]);
      }
    }
  }

  label(col: string) { return this.labels.get(col) ?? col; }

  /** Τιμή στήλης μετά την εκτέλεση της γραμμής `row`. */
  valueAt(col: string, row: number): Scalar | undefined {
    const h = this.hist.get(col);
    if (!h) return undefined;
    let lo = 0, hi = h.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (h[mid][0] <= row) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans >= 0 ? h[ans][1] : undefined;
  }

  changedCols(row: number): Set<string> { return new Set(this.rows[row].ch.map(colKeyOf)); }

  /** Στήλες που εμφανίζονται: 'auto' = όλες οι απλές μεταβλητές· αλλιώς όσες επιλέχθηκαν (πίνακας → όλα τα στοιχεία, έως `maxArrayCols`). */
  columns(sel: TraceSelection, maxArrayCols = 16): string[] {
    const out: string[] = [];
    for (const v of this.vars.values()) {
      const picked = sel.vars === 'auto' ? !v.isArray : sel.vars.includes(v.key);
      if (!picked) continue;
      out.push(...(v.isArray ? v.cols.slice(0, maxArrayCols) : v.cols));
    }
    return out;
  }

  visibleRows(changesOnly: boolean): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i];
      if (!changesOnly || r.ch.length || r.inp.length || r.out.length) out.push(i);
    }
    return out;
  }

  condText(c: TraceCond, source: string): string {
    return `${c.txt ?? sliceLoc(source, c.loc)} → ${c.v ? 'ΑΛΗΘΗΣ' : 'ΨΕΥΔΗΣ'}`;
  }

  /** Πίνακας ως πίνακας κελιών (κεφαλίδα + γραμμές) για εξαγωγή. */
  toTable(sel: TraceSelection, source: string, maxArrayCols = 16): string[][] {
    const cols = this.columns(sel, maxArrayCols);
    const head = ['Βήμα', 'Γραμμή', ...cols.map((c) => this.label(c)), 'Συνθήκη', 'Είσοδος', 'Έξοδος'];
    const rows = this.visibleRows(sel.changesOnly).map((i) => {
      const r = this.rows[i];
      return [String(r.n), String(r.line), ...cols.map((c) => { const v = this.valueAt(c, i); return v === undefined ? '' : formatValue(v); }),
        r.conds.map((c) => this.condText(c, source)).join('; '), r.inp.join(' '), r.out.join(' | ')];
    });
    return [head, ...rows];
  }
}

export function toCsv(table: string[][], sep = ','): string {
  const q = (s: string) => (/[",\n\r;]/.test(s) || s.startsWith(' ') ? `"${s.replace(/"/g, '""')}"` : s);
  return `﻿${table.map((r) => r.map(q).join(sep)).join('\r\n')}\r\n`;
}

export function toHtmlTable(table: string[][]): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const [head, ...rows] = table;
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
