import type * as A from '../engine/ast';
import { sliceLoc } from '../engine/source';

/**
 * Διάγραμμα ροής από το AST (ποτέ από ανάλυση κειμένου γραμμών).
 * Κάθε εντολή ΑΝ/ΕΠΙΛΕΞΕ/ΓΙΑ/ΟΣΟ/ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ μεταφράζεται σε δομή κόμβων και κατευθυνόμενων ακμών με σχολική σύμβαση:
 *  - ΟΣΟ: έλεγχος πριν (ρόμβος στην κορυφή), ΝΑΙ → σώμα → επιστροφή στον έλεγχο, ΟΧΙ → έξοδος.
 *  - ΜΕΧΡΙΣ_ΟΤΟΥ: έλεγχος μετά (ρόμβος στο τέλος), ΝΑΙ → έξοδος, ΟΧΙ → επιστροφή στην αρχή του σώματος.
 *  - ΓΙΑ: αρχικοποίηση → έλεγχος → σώμα → αύξηση → έλεγχος.
 */
export type NodeKind = 'terminal' | 'process' | 'io' | 'decision' | 'call' | 'connector' | 'join';

export interface FNode {
  id: string;
  kind: NodeKind;
  /** Γραμμές κειμένου (μετά την αναδίπλωση). */
  lines: string[];
  full: string;
  /** Γραμμή του πηγαίου κώδικα (0 = χωρίς αντιστοίχιση). */
  line: number;
  stmt: number;
  /** Κέντρο και διαστάσεις. */
  x: number; y: number; w: number; h: number;
}
export interface FEdge {
  from: string;
  to: string;
  label?: 'ΝΑΙ' | 'ΟΧΙ';
  pts: [number, number][];
  arrow: boolean;
  labelAt?: [number, number, 'start' | 'end'];
}
export interface Flow {
  /** null = κυρίως τμήμα, αλλιώς κλειδί υποπρογράμματος (ίδιο με `At.sub`). */
  key: string | null;
  title: string;
  nodes: FNode[];
  edges: FEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}
export interface FlowResult {
  flows: Flow[];
  /** Αναγνωριστικό κόμβου που αντιστοιχεί σε (εντολή, φάση). */
  stmtKinds: Record<number, string>;
  warnings: string[];
}

export const MAX_FLOW_NODES = 1200;
const CH = 7.4;
const LH = 17;
const GAP = 34;
const HG = 26;

/** Το αναγνωριστικό κόμβου που επισημαίνεται όταν η επόμενη εντολή είναι (stmtId, ph). */
export function nodeIdFor(kind: string | undefined, stmt: number, ph?: string): string {
  switch (kind) {
    case 'for': return `s${stmt}:${ph ?? 'init'}`;
    case 'select': return `s${stmt}:c0`;
    case 'repeat': return ph === 'until' ? `s${stmt}:u` : `s${stmt}`;
    default: return `s${stmt}`;
  }
}

/** Αναγνωριστικό του κόμβου απόφασης για συνθήκη με δείκτη `br` (γεγονός `cond`). */
export function condNodeId(kind: string | undefined, stmt: number, br: number): string {
  if (kind === 'if') return br === 0 ? `s${stmt}` : `s${stmt}:b${br}`;
  if (kind === 'select') return `s${stmt}:c${br}`;
  if (kind === 'for') return `s${stmt}:cond`;
  if (kind === 'repeat') return `s${stmt}:u`;
  return `s${stmt}`;
}

interface Blk { nodes: FNode[]; edges: FEdge[]; l: number; r: number; h: number; entry: string | null; exit: string | null }
const empty = (): Blk => ({ nodes: [], edges: [], l: 0, r: 0, h: 0, entry: null, exit: null });

function shift(b: Blk, dx: number, dy: number) {
  for (const n of b.nodes) { n.x += dx; n.y += dy; }
  for (const e of b.edges) {
    e.pts = e.pts.map(([x, y]) => [x + dx, y + dy] as [number, number]);
    if (e.labelAt) e.labelAt = [e.labelAt[0] + dx, e.labelAt[1] + dy, e.labelAt[2]];
  }
}
function absorb(into: Blk, from: Blk) { into.nodes.push(...from.nodes); into.edges.push(...from.edges); }

function wrap(text: string, max: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
    while (cur.length > max + 8) { lines.push(cur.slice(0, max)); cur = cur.slice(max); }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines.slice(0, 6) : [''];
}

class Builder {
  private lines: string[];
  private jn = 0;
  readonly stmtKinds: Record<number, string> = {};
  count = 0;
  constructor(source: string) { this.lines = source.split('\n'); }

  private t(loc: Parameters<typeof sliceLoc>[1]) { return sliceLoc(this.lines, loc); }

  private node(kind: NodeKind, id: string, text: string, stmt: number, line: number): FNode {
    this.count++;
    let lines: string[] = [text];
    let w = 0, h = 0;
    switch (kind) {
      case 'terminal': w = Math.max(96, text.length * (CH + 0.4) + 40); h = 36; break;
      case 'connector': w = 14; h = 14; lines = []; break;
      case 'join': w = 0; h = 0; lines = []; break;
      case 'decision': {
        lines = wrap(text, 22);
        const tw = Math.max(...lines.map((l) => l.length)) * CH;
        w = Math.max(120, tw * 1.55 + 40); h = Math.max(68, lines.length * LH * 1.5 + 36);
        break;
      }
      default: {
        lines = wrap(text, 30);
        const tw = Math.max(...lines.map((l) => l.length)) * CH;
        w = Math.max(96, tw + (kind === 'io' ? 56 : kind === 'call' ? 48 : 30)); h = Math.max(40, lines.length * LH + 18);
      }
    }
    return { id, kind, lines, full: text, line, stmt, x: 0, y: h / 2, w, h };
  }

  private single(kind: NodeKind, id: string, text: string, stmt: number, line: number): Blk {
    const n = this.node(kind, id, text, stmt, line);
    return { nodes: [n], edges: [], l: n.w / 2, r: n.w / 2, h: n.h, entry: n.id, exit: n.id };
  }

  private join(y: number): FNode {
    const n = this.node('join', `j${this.jn++}`, '', 0, 0);
    n.x = 0; n.y = y;
    return n;
  }

  seq(blocks: Blk[]): Blk {
    const out = empty();
    let y = 0;
    let prevExit: string | null = null;
    let prevEnd = 0;
    for (const b of blocks) {
      if (!b.entry) continue;
      if (prevExit) {
        y += GAP;
        out.edges.push({ from: prevExit, to: b.entry, pts: [[0, prevEnd], [0, y]], arrow: true });
      }
      shift(b, 0, y);
      absorb(out, b);
      if (!out.entry) out.entry = b.entry;
      out.l = Math.max(out.l, b.l);
      out.r = Math.max(out.r, b.r);
      prevExit = b.exit;
      prevEnd = y + b.h;
      y = prevEnd;
    }
    out.exit = prevExit;
    out.h = y;
    return out;
  }

  stmts(list: A.Stmt[]): Blk { return this.seq(list.map((s) => this.stmt(s))); }

  private stmt(s: A.Stmt): Blk {
    this.stmtKinds[s.id] = s.kind;
    const id = `s${s.id}`;
    const text = this.t(s.loc);
    switch (s.kind) {
      case 'assign': case 'swap': return this.single('process', id, text, s.id, s.loc.line);
      case 'read': case 'write': case 'results': return this.single('io', id, text, s.id, s.loc.line);
      case 'callproc': return this.single('call', id, text, s.id, s.loc.line);
      case 'if': return this.decisionChain(s.branches.map((b, i) => ({ id: i === 0 ? id : `${id}:b${i}`, text: this.t(b.cond.loc), stmts: b.body, stmt: s.id, line: b.loc.line })), 0, s.elseBody);
      case 'select': {
        const sel = this.t(s.expr.loc);
        return this.decisionChain(s.cases.map((c, i) => ({ id: `${id}:c${i}`, text: this.caseText(sel, c.tests), stmts: c.body, stmt: s.id, line: c.loc.line })), 0, s.elseBody);
      }
      case 'while': return this.loop(this.node('decision', id, this.t(s.cond.loc), s.id, s.loc.line), this.stmts(s.body));
      case 'for': return this.forLoop(s);
      case 'repeat': return this.repeat(s);
    }
  }

  private caseText(sel: string, tests: A.CaseTest[]): string {
    return tests.map((t) => {
      if (t.kind === 'value') return `${sel} = ${this.t(t.value.loc)}`;
      if (t.kind === 'cmp') return `${sel} ${t.op} ${this.t(t.value.loc)}`;
      return `${this.t(t.from.loc)} ≤ ${sel} ≤ ${this.t(t.to.loc)}`;
    }).join(' Ή ');
  }

  private decisionChain(items: { id: string; text: string; stmts: A.Stmt[]; stmt: number; line: number }[], i: number, elseStmts?: A.Stmt[]): Blk {
    const it = items[i];
    const d = this.node('decision', it.id, it.text, it.stmt, it.line);
    const yes = this.stmts(it.stmts);
    const no = i + 1 < items.length ? this.decisionChain(items, i + 1, elseStmts) : elseStmts ? this.stmts(elseStmts) : empty();
    const dw = d.w / 2, dh = d.h;
    d.x = 0; d.y = dh / 2;
    const y0 = dh + GAP;
    const xl = -Math.max(yes.r + HG, dw + 26);
    const xr = Math.max(no.l + HG, dw + 26);
    const hasY = !!yes.entry, hasN = !!no.entry;
    const maxH = Math.max(hasY ? yes.h : 0, hasN ? no.h : 0);
    const jy = hasY || hasN ? y0 + maxH + GAP : dh + GAP;
    const j = this.join(jy);
    const out = empty();
    out.nodes.push(d, j);
    if (hasY) {
      shift(yes, xl, y0); absorb(out, yes);
      out.edges.push({ from: d.id, to: yes.entry!, label: 'ΝΑΙ', pts: [[-dw, dh / 2], [xl, dh / 2], [xl, y0]], arrow: true, labelAt: [-dw - 4, dh / 2 - 5, 'end'] });
      out.edges.push({ from: yes.exit!, to: j.id, pts: [[xl, y0 + yes.h], [xl, jy], [0, jy]], arrow: false });
    } else {
      out.edges.push({ from: d.id, to: j.id, label: 'ΝΑΙ', pts: [[-dw, dh / 2], [xl, dh / 2], [xl, jy], [0, jy]], arrow: false, labelAt: [-dw - 4, dh / 2 - 5, 'end'] });
    }
    if (hasN) {
      shift(no, xr, y0); absorb(out, no);
      out.edges.push({ from: d.id, to: no.entry!, label: 'ΟΧΙ', pts: [[dw, dh / 2], [xr, dh / 2], [xr, y0]], arrow: true, labelAt: [dw + 4, dh / 2 - 5, 'start'] });
      out.edges.push({ from: no.exit!, to: j.id, pts: [[xr, y0 + no.h], [xr, jy], [0, jy]], arrow: false });
    } else {
      out.edges.push({ from: d.id, to: j.id, label: 'ΟΧΙ', pts: [[dw, dh / 2], [xr, dh / 2], [xr, jy], [0, jy]], arrow: false, labelAt: [dw + 4, dh / 2 - 5, 'start'] });
    }
    out.l = Math.max(dw, -xl + (hasY ? yes.l : 0));
    out.r = Math.max(dw, xr + (hasN ? no.r : 0));
    out.h = jy;
    out.entry = d.id;
    out.exit = j.id;
    return out;
  }

  /** Βρόχος με έλεγχο στην κορυφή (ΟΣΟ και ΓΙΑ). `body` περιλαμβάνει και την αύξηση του ΓΙΑ. */
  private loop(d: FNode, body: Blk): Blk {
    const dw = d.w / 2, dh = d.h;
    d.x = 0; d.y = dh / 2;
    const y0 = dh + GAP;
    const has = !!body.entry;
    if (has) shift(body, 0, y0);
    const bodyEnd = has ? y0 + body.h : dh;
    const xb = -(Math.max(dw, has ? body.l : 0) + 30);
    const xr = Math.max(dw, has ? body.r : 0) + 30;
    const exitY = bodyEnd + 22 + 26;
    const j = this.join(exitY);
    const out = empty();
    out.nodes.push(d, j);
    if (has) {
      absorb(out, body);
      out.edges.push({ from: d.id, to: body.entry!, label: 'ΝΑΙ', pts: [[0, dh], [0, y0]], arrow: true, labelAt: [7, dh + 14, 'start'] });
      out.edges.push({ from: body.exit!, to: d.id, pts: [[0, bodyEnd], [0, bodyEnd + 22], [xb, bodyEnd + 22], [xb, dh / 2], [-dw, dh / 2]], arrow: true });
    } else {
      out.edges.push({ from: d.id, to: d.id, label: 'ΝΑΙ', pts: [[0, dh], [0, dh + 22], [xb, dh + 22], [xb, dh / 2], [-dw, dh / 2]], arrow: true, labelAt: [7, dh + 14, 'start'] });
    }
    out.edges.push({ from: d.id, to: j.id, label: 'ΟΧΙ', pts: [[dw, dh / 2], [xr, dh / 2], [xr, exitY], [0, exitY]], arrow: false, labelAt: [dw + 4, dh / 2 - 5, 'start'] });
    out.l = -xb;
    out.r = xr;
    out.h = exitY;
    out.entry = d.id;
    out.exit = j.id;
    return out;
  }

  private forLoop(s: A.ForStmt): Blk {
    const id = `s${s.id}`;
    const ctr = this.t(s.counter.loc);
    const from = this.t(s.from.loc), to = this.t(s.to.loc);
    const step = s.step ? this.t(s.step.loc) : '1';
    const sign = this.stepSign(s.step);
    const cond = sign > 0 ? `${ctr} ≤ ${to}` : sign < 0 ? `${ctr} ≥ ${to}` : `(${step} > 0 ΚΑΙ ${ctr} ≤ ${to}) Ή (${step} < 0 ΚΑΙ ${ctr} ≥ ${to})`;
    const init = this.single('process', `${id}:init`, `${ctr} ← ${from}`, s.id, s.loc.line);
    const inc = this.single('process', `${id}:inc`, `${ctr} ← ${ctr} + ${step.startsWith('-') ? `(${step})` : step}`, s.id, s.loc.line);
    const d = this.node('decision', `${id}:cond`, cond, s.id, s.loc.line);
    const body = this.seq([this.stmts(s.body), inc]);
    return this.seq([init, this.loop(d, body)]);
  }

  private stepSign(e: A.Expr | undefined): number {
    if (!e) return 1;
    if (e.kind === 'num') return Math.sign(e.value);
    if (e.kind === 'unary' && e.operand.kind === 'num') return e.op === '-' ? -Math.sign(e.operand.value) : Math.sign(e.operand.value);
    return 0;
  }

  private repeat(s: A.RepeatStmt): Blk {
    const id = `s${s.id}`;
    const c = this.node('connector', id, '', s.id, s.loc.line);
    const body = this.stmts(s.body);
    const d = this.node('decision', `${id}:u`, this.t(s.cond.loc), s.id, s.untilLoc.line);
    const dw = d.w / 2, dh = d.h;
    c.x = 0; c.y = 7;
    const has = !!body.entry;
    const y0 = 14 + GAP;
    if (has) shift(body, 0, y0);
    const yd = (has ? y0 + body.h : 14) + GAP;
    d.x = 0; d.y = yd + dh / 2;
    const cy = yd + dh / 2;
    const exitY = yd + dh + 30;
    const j = this.join(exitY);
    const xb = -(Math.max(dw, has ? body.l : 0) + 30);
    const out = empty();
    out.nodes.push(c, d, j);
    if (has) {
      absorb(out, body);
      out.edges.push({ from: c.id, to: body.entry!, pts: [[0, 14], [0, y0]], arrow: true });
      out.edges.push({ from: body.exit!, to: d.id, pts: [[0, y0 + body.h], [0, yd]], arrow: true });
    } else {
      out.edges.push({ from: c.id, to: d.id, pts: [[0, 14], [0, yd]], arrow: true });
    }
    out.edges.push({ from: d.id, to: j.id, label: 'ΝΑΙ', pts: [[0, yd + dh], [0, exitY]], arrow: false, labelAt: [7, yd + dh + 15, 'start'] });
    out.edges.push({ from: d.id, to: c.id, label: 'ΟΧΙ', pts: [[-dw, cy], [xb, cy], [xb, 7], [-7, 7]], arrow: true, labelAt: [-dw - 4, cy - 5, 'end'] });
    out.l = -xb;
    out.r = Math.max(dw, has ? body.r : 0);
    out.h = exitY;
    out.entry = c.id;
    out.exit = j.id;
    return out;
  }

  /** Ολόκληρο διάγραμμα: ΑΡΧΗ → σώμα → ΤΕΛΟΣ. */
  flow(key: string | null, title: string, startText: string, body: A.Stmt[]): Flow {
    const start = this.single('terminal', 'start', startText, 0, 0);
    const end = this.single('terminal', 'end', 'ΤΕΛΟΣ', 0, 0);
    const b = this.seq([start, this.stmts(body), end]);
    const nodes = b.nodes;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (x: number, y: number) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
    for (const n of nodes) if (n.kind !== 'join') { grow(n.x - n.w / 2, n.y - n.h / 2); grow(n.x + n.w / 2, n.y + n.h / 2); }
    for (const e of b.edges) for (const [x, y] of e.pts) grow(x, y);
    return { key, title, nodes, edges: b.edges, bounds: { minX, minY, maxX, maxY } };
  }
}

export function buildFlowcharts(program: A.Program, source: string): FlowResult {
  const b = new Builder(source);
  const warnings: string[] = [];
  const flows: Flow[] = [];
  const startText = program.form === 'program' ? `ΠΡΟΓΡΑΜΜΑ ${program.name}` : program.form === 'algorithm' ? `ΑΛΓΟΡΙΘΜΟΣ ${program.name}` : 'ΑΡΧΗ';
  flows.push(b.flow(null, program.name ?? 'Κυρίως τμήμα', startText, program.body));
  for (const sub of program.subprograms) {
    const head = `${sub.kind === 'func' ? 'ΣΥΝΑΡΤΗΣΗ' : 'ΔΙΑΔΙΚΑΣΙΑ'} ${sub.name}(${sub.params.map((p) => p.name).join(', ')})`;
    flows.push(b.flow(sub.key, sub.name, head, sub.body));
  }
  if (b.count > MAX_FLOW_NODES) {
    warnings.push(`Το διάγραμμα έχει ${b.count} κόμβους (όριο ${MAX_FLOW_NODES}) — μπορεί να είναι δυσανάγνωστο ή αργό.`);
  }
  if (program.form === 'fragment') warnings.push('Αυτοτελές τμήμα κώδικα: το διάγραμμα δείχνει μόνο τις εντολές που γράφτηκαν.');
  return { flows, stmtKinds: b.stmtKinds, warnings };
}
