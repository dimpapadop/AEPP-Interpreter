import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile, Session, type TraceEvent } from '../src/engine';
import { buildFlowcharts, condNodeId, nodeIdFor, type Flow } from '../src/flowchart/layout';
import { flowSvg } from '../src/flowchart/svg';

const build = (src: string) => {
  const c = compile(src);
  if (!c.ok) throw new Error(c.diagnostics[0].message);
  return { c, fr: buildFlowcharts(c.program!, src) };
};
const kinds = (f: Flow) => f.nodes.filter((n) => n.kind !== 'join').map((n) => n.kind);
const out = (f: Flow, id: string) => f.edges.filter((e) => e.from === id);
const node = (f: Flow, id: string) => f.nodes.find((n) => n.id === id)!;

/** Εκτελεί τη ροή του διαγράμματος χρησιμοποιώντας τα πραγματικά αποτελέσματα συνθηκών της εκτέλεσης. */
function walk(flow: Flow, conds: boolean[]): string[] {
  const seq: string[] = [];
  let cur = 'start';
  let ci = 0;
  for (let guard = 0; guard < 200000; guard++) {
    const n = node(flow, cur);
    if (n.kind === 'decision') {
      const v = conds[ci++];
      if (v === undefined) throw new Error(`ο κόμβος ${cur} χρειάζεται συνθήκη που δεν υπάρχει`);
      seq.push(cur);
      const e = out(flow, cur).find((x) => x.label === (v ? 'ΝΑΙ' : 'ΟΧΙ'));
      if (!e) throw new Error(`λείπει η ακμή ${v ? 'ΝΑΙ' : 'ΟΧΙ'} στον ${cur}`);
      cur = e.to;
      continue;
    }
    if (n.kind === 'process' || n.kind === 'io' || n.kind === 'call') seq.push(cur);
    if (cur === 'end') return seq;
    const es = out(flow, cur);
    if (es.length !== 1) throw new Error(`ο κόμβος ${cur} έχει ${es.length} εξερχόμενες ακμές`);
    cur = es[0].to;
  }
  throw new Error('το διάγραμμα δεν τερματίζει');
}

/** Αναμενόμενη ακολουθία κόμβων από τα βήματα εκτέλεσης και τα γεγονότα συνθηκών. */
function expected(src: string, input: string[] = []) {
  const { c, fr } = build(src);
  const flow = fr.flows[0];
  const ids = new Set(flow.nodes.map((n) => n.id));
  const stmtIds = new Set(flow.nodes.filter((n) => n.kind !== 'terminal').map((n) => n.stmt));
  const seq: string[] = [];
  const conds: boolean[] = [];
  let q = 0;
  const s = new Session(c, { input: () => input[q++], limits: { maxSteps: 200000 } });
  s.onStep = (y) => { if (stmtIds.has(y.stmt.id)) { const id = nodeIdFor(y.stmt.kind, y.stmt.id, y.ph); if (ids.has(id)) seq.push(id); } };
  s.interp.listener = (e: TraceEvent) => {
    if (e.t !== 'cond' || !stmtIds.has(e.stmt)) return;
    conds.push(e.v);
    const kind = fr.stmtKinds[e.stmt];
    if ((kind === 'if' || kind === 'select') && e.br > 0) seq.push(condNodeId(kind, e.stmt, e.br));
  };
  expect(s.advance()).toBe('done');
  const real = new Set(flow.nodes.filter((n) => n.kind !== 'connector' && n.kind !== 'join' && n.kind !== 'terminal').map((n) => n.id));
  return { flow, seq: seq.filter((id) => real.has(id)), conds };
}

describe('Δομή διαγράμματος ροής', () => {
  it('ακολουθία: ΑΡΧΗ → εντολές → ΤΕΛΟΣ με σωστά σύμβολα', () => {
    const { fr } = build('ΔΙΑΒΑΣΕ χ\nψ ← χ * 2\nΓΡΑΨΕ ψ');
    const f = fr.flows[0];
    expect(kinds(f)).toEqual(['terminal', 'io', 'process', 'io', 'terminal']);
    expect(f.nodes.filter((n) => n.kind === 'process')[0].full).toBe('ψ ← χ * 2');
    expect(f.edges).toHaveLength(4);
    expect(f.edges.every((e) => e.arrow)).toBe(true);
  });
  it('ΑΝ…ΑΛΛΙΩΣ: ένας ρόμβος, ΝΑΙ/ΟΧΙ, κοινό σημείο συνάντησης', () => {
    const { fr } = build('ΑΝ α > 1 ΤΟΤΕ\nΓΡΑΨΕ 1\nΑΛΛΙΩΣ\nΓΡΑΨΕ 2\nΤΕΛΟΣ_ΑΝ\nΓΡΑΨΕ 3');
    const f = fr.flows[0];
    const d = f.nodes.find((n) => n.kind === 'decision')!;
    expect(d.full).toBe('α > 1');
    expect(out(f, d.id).map((e) => e.label).sort()).toEqual(['ΝΑΙ', 'ΟΧΙ']);
    const joins = f.nodes.filter((n) => n.kind === 'join');
    expect(joins).toHaveLength(1);
    expect(f.edges.filter((e) => e.to === joins[0].id)).toHaveLength(2);
  });
  it('ΟΣΟ: έλεγχος πριν — ΝΑΙ στο σώμα που επιστρέφει στον ρόμβο, ΟΧΙ στην έξοδο', () => {
    const { fr } = build('χ ← 0\nΟΣΟ χ < 3 ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    const f = fr.flows[0];
    const d = f.nodes.find((n) => n.kind === 'decision')!;
    const yes = out(f, d.id).find((e) => e.label === 'ΝΑΙ')!;
    expect(node(f, yes.to).full).toBe('χ ← χ + 1');
    expect(f.edges.some((e) => e.from === yes.to && e.to === d.id && e.arrow)).toBe(true); // ακμή επιστροφής
    const no = out(f, d.id).find((e) => e.label === 'ΟΧΙ')!;
    expect(node(f, no.to).kind).toBe('join');
  });
  it('ΜΕΧΡΙΣ_ΟΤΟΥ: έλεγχος μετά — το σώμα εκτελείται πρώτα, ΟΧΙ επιστρέφει στην αρχή, ΝΑΙ τελειώνει', () => {
    const { fr } = build('χ ← 0\nΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\nχ ← χ + 1\nΜΕΧΡΙΣ_ΟΤΟΥ χ >= 3');
    const f = fr.flows[0];
    const d = f.nodes.find((n) => n.kind === 'decision')!;
    const conn = f.nodes.find((n) => n.kind === 'connector')!;
    expect(out(f, conn.id)).toHaveLength(1);
    expect(node(f, out(f, conn.id)[0].to).full).toBe('χ ← χ + 1');
    const no = out(f, d.id).find((e) => e.label === 'ΟΧΙ')!;
    expect(no.to).toBe(conn.id);
    const yes = out(f, d.id).find((e) => e.label === 'ΝΑΙ')!;
    expect(node(f, yes.to).kind).toBe('join');
    // ο ρόμβος βρίσκεται κάτω από το σώμα
    expect(d.y).toBeGreaterThan(node(f, out(f, conn.id)[0].to).y);
  });
  it('ΓΙΑ: αρχικοποίηση → έλεγχος → σώμα → αύξηση → επιστροφή στον έλεγχο', () => {
    const { fr } = build('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 10 ΜΕ_ΒΗΜΑ 2\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    const f = fr.flows[0];
    const byId = (suffix: string) => f.nodes.find((n) => n.id.endsWith(suffix))!;
    expect(byId(':init').full).toBe('i ← 1');
    expect(byId(':cond').full).toBe('i ≤ 10');
    expect(byId(':inc').full).toBe('i ← i + 2');
    expect(f.edges.some((e) => e.from === byId(':inc').id && e.to === byId(':cond').id)).toBe(true);
    expect(f.edges.some((e) => e.from === byId(':init').id && e.to === byId(':cond').id)).toBe(true);
  });
  it('ΓΙΑ με αρνητικό βήμα → ≥, και με άγνωστο βήμα → σύνθετη συνθήκη', () => {
    expect(build('ΓΙΑ i ΑΠΟ 5 ΜΕΧΡΙ 1 ΜΕ_ΒΗΜΑ -1\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').fr.flows[0].nodes.find((n) => n.id.endsWith(':cond'))!.full).toBe('i ≥ 1');
    expect(build('β ← 1\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 9 ΜΕ_ΒΗΜΑ β\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').fr.flows[0].nodes.find((n) => n.id.endsWith(':cond'))!.full).toContain('(β > 0 ΚΑΙ i ≤ 9) Ή (β < 0 ΚΑΙ i ≥ 9)');
    expect(build('ΓΙΑ i ΑΠΟ 5 ΜΕΧΡΙ 1 ΜΕ_ΒΗΜΑ -1\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').fr.flows[0].nodes.find((n) => n.id.endsWith(':inc'))!.full).toBe('i ← i + (-1)');
  });
  it('ΕΠΙΛΕΞΕ: αλυσίδα ρόμβων με κείμενο συνθηκών', () => {
    const { fr } = build('ΕΠΙΛΕΞΕ χ\nΠΕΡΙΠΤΩΣΗ 1, 2\nΓΡΑΨΕ 1\nΠΕΡΙΠΤΩΣΗ < 10\nΓΡΑΨΕ 2\nΠΕΡΙΠΤΩΣΗ 20..30\nΓΡΑΨΕ 3\nΠΕΡΙΠΤΩΣΗ ΑΛΛΙΩΣ\nΓΡΑΨΕ 4\nΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ');
    const ds = fr.flows[0].nodes.filter((n) => n.kind === 'decision').map((n) => n.full);
    expect(ds).toEqual(['χ = 1 Ή χ = 2', 'χ < 10', '20 ≤ χ ≤ 30']);
  });
  it('υποπρογράμματα: ξεχωριστό διάγραμμα ανά υποπρόγραμμα με κλήση ως ειδικό σύμβολο', () => {
    const { fr } = build('ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← 1\nΚΑΛΕΣΕ Δ(χ)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΔΙΑΔΙΚΑΣΙΑ Δ(α)\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: α\nΑΡΧΗ\nα ← α + 1\nΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ');
    expect(fr.flows.map((f) => f.key)).toEqual([null, 'Δ']);
    expect(kinds(fr.flows[0])).toContain('call');
    expect(fr.flows[1].nodes[0].full).toBe('ΔΙΑΔΙΚΑΣΙΑ Δ(α)');
  });
  it('κείμενο κόμβων ακριβώς όπως γράφτηκε (χωρίς αλλαγές στον κώδικα του μαθητή)', () => {
    const { fr } = build('Σ   ←   Σ  +  Α[ι]  ! σχόλιο');
    expect(fr.flows[0].nodes.find((n) => n.kind === 'process')!.full).toBe('Σ ← Σ + Α[ι]');
  });
  it('το SVG περιέχει όλους τους κόμβους, ετικέτες ΝΑΙ/ΟΧΙ και δεν έχει εξωτερικές αναφορές', () => {
    const { fr } = build('ΑΝ α > 1 ΤΟΤΕ\nΓΡΑΨΕ "x"\nΤΕΛΟΣ_ΑΝ');
    const svg = flowSvg(fr.flows[0], { inline: true });
    expect(svg).toContain('ΝΑΙ');
    expect(svg).toContain('ΟΧΙ');
    expect((svg.match(/class="fn /g) ?? []).length).toBe(4); // start, decision, io, end
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(svg).toContain('ΓΡΑΨΕ &quot;x&quot;');
  });
});

describe('Ορθότητα: το διάγραμμα ακολουθεί την πραγματική εκτέλεση', () => {
  const programs: [string, string, string[]][] = [
    ['ΟΣΟ + ΑΝ/ΑΛΛΙΩΣ_ΑΝ/ΑΛΛΙΩΣ', 'σ ← 0\nχ ← 0\nΟΣΟ χ < 6 ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΑΝ χ MOD 3 = 0 ΤΟΤΕ\nσ ← σ + 10\nΑΛΛΙΩΣ_ΑΝ χ MOD 2 = 0 ΤΟΤΕ\nσ ← σ + 2\nΑΛΛΙΩΣ\nσ ← σ + 1\nΤΕΛΟΣ_ΑΝ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ', []],
    ['ΟΣΟ με μηδέν επαναλήψεις', 'χ ← 9\nΟΣΟ χ < 3 ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ χ', []],
    ['ΓΙΑ θετικό βήμα, εμφωλευμένο', 'σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 4\nΓΙΑ j ΑΠΟ i ΜΕΧΡΙ 4 ΜΕ_ΒΗΜΑ 2\nσ ← σ + j\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ', []],
    ['ΓΙΑ αρνητικό βήμα και μηδέν επαναλήψεις', 'ΓΙΑ i ΑΠΟ 5 ΜΕΧΡΙ 1 ΜΕ_ΒΗΜΑ -2\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΙΑ k ΑΠΟ 5 ΜΕΧΡΙ 9 ΜΕ_ΒΗΜΑ -1\nΓΡΑΨΕ k\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', []],
    ['ΜΕΧΡΙΣ_ΟΤΟΥ (τουλάχιστον μία φορά)', 'χ ← 10\nΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\nχ ← χ - 3\nΓΡΑΨΕ χ\nΜΕΧΡΙΣ_ΟΤΟΥ χ < 0', []],
    ['ΜΕΧΡΙΣ_ΟΤΟΥ με είσοδο', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\nΔΙΑΒΑΣΕ α\nΑΝ α < 0 ΤΟΤΕ\nΓΡΑΨΕ "όχι"\nΤΕΛΟΣ_ΑΝ\nΜΕΧΡΙΣ_ΟΤΟΥ α >= 0\nΓΡΑΨΕ α', ['-1', '-5', '7']],
    ['ΕΠΙΛΕΞΕ με ΑΛΛΙΩΣ', 'ΔΙΑΒΑΣΕ χ\nΕΠΙΛΕΞΕ χ\nΠΕΡΙΠΤΩΣΗ 1\nΓΡΑΨΕ "α"\nΠΕΡΙΠΤΩΣΗ 2, 3\nΓΡΑΨΕ "β"\nΠΕΡΙΠΤΩΣΗ > 10\nΓΡΑΨΕ "γ"\nΠΕΡΙΠΤΩΣΗ ΑΛΛΙΩΣ\nΓΡΑΨΕ "δ"\nΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', ['11']],
    ['ΕΠΙΛΕΞΕ χωρίς ταίριασμα και χωρίς ΑΛΛΙΩΣ', 'χ ← 7\nΕΠΙΛΕΞΕ χ\nΠΕΡΙΠΤΩΣΗ 1\nΓΡΑΨΕ "α"\nΠΕΡΙΠΤΩΣΗ 2\nΓΡΑΨΕ "β"\nΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ\nΓΡΑΨΕ "τέλος"', []],
    ['κενά σώματα', 'χ ← 0\nΑΝ χ = 1 ΤΟΤΕ\nΤΕΛΟΣ_ΑΝ\nΟΣΟ χ < 0 ΕΠΑΝΑΛΑΒΕ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ χ', []],
    ['ΑΝΤΙΜΕΤΑΘΕΣΕ, πίνακες', 'Α[1] ← 3\nΑ[2] ← 1\nΑΝ Α[1] > Α[2] ΤΟΤΕ\nΑντιμετάθεσε Α[1], Α[2]\nΤΕΛΟΣ_ΑΝ\nΓΡΑΨΕ Α[1], Α[2]', []],
  ];
  for (const [name, src, input] of programs) {
    it(name, () => {
      const { flow, seq, conds } = expected(src, input);
      expect(walk(flow, conds)).toEqual(seq);
    });
  }

  it('όλα τα παραδείγματα του έργου: ο γράφος και η εκτέλεση συμφωνούν', () => {
    const inputs: Record<string, string[]> = {
      '02-mesos-oros': ['3', '10', '15', '17'], '03-mesos-oros-pseudo': ['3', '10', '15', '17'], '04-max-min-pinaka': '5 3 9 1 9 4 7 2 8 6'.split(' '),
      '05-fysalida': '5 3 9 1 -2 4 7 0'.split(' '), '06-diadiki-anazitisi': ['13'], '07-dysdiastatos': '1 2 3 4 5 6 7 8 9 10 11 12'.split(' '),
      '08-ypoprogrammata': ['5', '9'], '09-epilexe': ['25', '-1', '16'], '10-syxnotites': ['6', '1', '2', '2', '3', '6', '6'],
      '11-grammiki-anazitisi': '14 3 27 9 3 18 5 22 9'.split(' '), '12-eythia-antallagi': '34 7 23 32 5 62'.split(' '), '13-metrites-athroismata': '8 5 -3 0 12 -7 4 0 -1'.split(' '),
    };
    for (const f of readdirSync(new URL('../examples/', import.meta.url)).filter((x) => x.endsWith('.glo'))) {
      const id = f.replace('.glo', '');
      const src = readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8');
      const { flow, seq, conds } = expected(src, inputs[id] ?? []);
      expect(walk(flow, conds), id).toEqual(seq);
    }
  });
});

describe('Διάταξη', () => {
  it('κανένας κόμβος δεν επικαλύπτει άλλον· όλες οι ακμές έχουν πεπερασμένες συντεταγμένες· κάθε ρόμβος έχει ΝΑΙ και ΟΧΙ', () => {
    const files = readdirSync(new URL('../examples/', import.meta.url)).filter((x) => x.endsWith('.glo'));
    const extra = ['ΑΝ α ΤΟΤΕ\nΑΝ β ΤΟΤΕ\nΓΡΑΨΕ 1\nΑΛΛΙΩΣ\nΓΡΑΨΕ 2\nΤΕΛΟΣ_ΑΝ\nΑΛΛΙΩΣ_ΑΝ γ ΤΟΤΕ\nΟΣΟ δ ΕΠΑΝΑΛΑΒΕ\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΑΛΛΙΩΣ\nΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ 3\nΜΕΧΡΙΣ_ΟΤΟΥ ε\nΤΕΛΟΣ_ΑΝ'];
    const sources = [...files.map((f) => readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8')), ...extra];
    for (const src of sources) {
      const c = compile(src);
      expect(c.ok, src.slice(0, 40)).toBe(true);
      const fr = buildFlowcharts(c.program!, src);
      for (const f of fr.flows) {
        const real = f.nodes.filter((n) => n.kind !== 'join');
        for (let i = 0; i < real.length; i++) {
          for (let j = i + 1; j < real.length; j++) {
            const a = real[i], b = real[j];
            const overlap = Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1;
            expect(overlap, `${a.id} επικαλύπτει ${b.id}`).toBe(false);
          }
        }
        for (const e of f.edges) for (const [x, y] of e.pts) { expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true); }
        for (const d of f.nodes.filter((n) => n.kind === 'decision')) {
          expect(out(f, d.id).map((e) => e.label).sort(), d.id).toEqual(['ΝΑΙ', 'ΟΧΙ']);
        }
        // κάθε κόμβος (εκτός ΑΡΧΗ) έχει εισερχόμενη και (εκτός ΤΕΛΟΣ) εξερχόμενη ακμή
        for (const n of f.nodes) {
          if (n.id !== 'start') expect(f.edges.some((e) => e.to === n.id), `${n.id} χωρίς εισερχόμενη`).toBe(true);
          if (n.id !== 'end') expect(f.edges.some((e) => e.from === n.id), `${n.id} χωρίς εξερχόμενη`).toBe(true);
        }
      }
    }
  });
});
