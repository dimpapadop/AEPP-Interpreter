import type { StaticType } from './ast';
import type { Loc } from './errors';
import { condText, type Cell } from './interpreter';
import type { Session } from './session';
import { isArray, type ArrayValue, type Scalar } from './values';

/** Στιγμιότυπο πίνακα σε μορφή γραμμή-γραμμή (row-major). null = χωρίς τιμή. */
export interface ArraySnap {
  dims: number[];
  fixed: boolean;
  elemType: StaticType;
  cells: (Scalar | null)[];
  /** Αληθές όταν περικόπηκε λόγω ορίου. */
  truncated: boolean;
}
export interface VarSnap {
  name: string;
  type: StaticType;
  isConst: boolean;
  /** undefined = χωρίς τιμή (μη αρχικοποιημένη). */
  v?: Scalar;
  arr?: ArraySnap;
}
export interface FrameSnap { name: string; sub: string | null; callLine?: number; vars: VarSnap[] }
export interface CondSnap { loc?: Loc; txt?: string; v: boolean; stmt: number; br: number }
/** Πρόσφατη πρόσβαση σε στοιχείο πίνακα: r = ανάγνωση, c = ανάγνωση μέσα σε συνθήκη (σύγκριση), w = εγγραφή, s = εγγραφή από ΑΝΤΙΜΕΤΑΘΕΣΕ. */
export interface ArrAccess { k: 'r' | 'c' | 'w' | 's'; scope: string; name: string; idx: number[]; v?: Scalar }
export interface Snapshot {
  frames: FrameSnap[];
  cond?: CondSnap;
  steps: number;
  /** Γραμμή της επόμενης προς εκτέλεση εντολής. */
  line: number;
  stmt: number;
  ph?: string;
  /** Κλειδί υποπρογράμματος στο οποίο βρίσκεται η εκτέλεση (null = κυρίως τμήμα). */
  sub: string | null;
  status: string;
  /** Πρόσφατες προσβάσεις σε πίνακες (μόνο όταν ζητείται από το πάνελ πινάκων). */
  recent?: ArrAccess[];
}

export const MAX_SNAPSHOT_CELLS = 20_000;

export function snapArray(a: ArrayValue, maxCells = MAX_SNAPSHOT_CELLS): ArraySnap {
  const total = a.dims.reduce((x, y) => x * y, 1);
  const n = Math.min(total, maxCells);
  const cells: (Scalar | null)[] = new Array(n).fill(null);
  if (a.data instanceof Map) {
    for (const [key, v] of a.data) {
      const idx = key.split(',').map(Number);
      let off = 0;
      for (let d = 0; d < idx.length; d++) off = off * a.dims[d] + (idx[d] - 1);
      if (off < n) cells[off] = v;
    }
  } else {
    for (let i = 0; i < n; i++) { const v = a.data[i]; cells[i] = v === undefined ? null : v; }
  }
  return { dims: [...a.dims], fixed: a.fixed, elemType: a.elemType, cells, truncated: total > n };
}

function snapCell(c: Cell, maxCells: number): VarSnap {
  const v = c.value;
  if (isArray(v)) return { name: c.name, type: v.elemType, isConst: false, arr: snapArray(v, maxCells) };
  return { name: c.name, type: c.type, isConst: c.isConst, v };
}

export function takeSnapshot(s: Session, maxCells = MAX_SNAPSHOT_CELLS): Snapshot {
  const frames: FrameSnap[] = s.interp.frames.map((f) => ({
    name: f.name,
    sub: f.sub?.key ?? null,
    callLine: f.callLine,
    vars: [...f.cells.values()].map((c) => snapCell(c, maxCells)),
  }));
  const lc = s.interp.lastCond;
  return {
    frames,
    cond: lc ? { loc: lc.loc, txt: condText(lc), v: lc.v, stmt: lc.stmt, br: lc.br } : undefined,
    steps: s.steps,
    line: s.line,
    stmt: s.cur?.stmt.id ?? -1,
    ph: s.cur?.ph,
    sub: s.interp.frame?.sub?.key ?? null,
    status: s.status,
  };
}
