import { describe, expect, it } from 'vitest';
import { compile, Session } from '../src/engine';
import { TraceModel, TraceRecorder, toCsv, type TraceSelection } from '../src/trace/trace';

function trace(src: string, opts: { input?: string[]; cap?: number } = {}) {
  const c = compile(src);
  if (!c.ok) throw new Error(c.diagnostics[0].message);
  let q = 0;
  const s = new Session(c, { input: () => opts.input?.[q++] });
  const rec = new TraceRecorder(c.program!.name ?? 'Κυρίως', opts.cap);
  s.onStep = (y, n) => rec.step(y, n, s.interp.frame?.sub?.key ?? null);
  s.interp.listener = (e) => rec.event(e);
  s.advance();
  const model = new TraceModel();
  model.add(rec.drain(true));
  return { model, rec, status: s.status };
}
const AUTO: TraceSelection = { vars: 'auto', changesOnly: false };
const SUM = 'S ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\n  S ← S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S';

describe('Πίνακας τιμών από πραγματικά γεγονότα', () => {
  it('γραμμή ανά βήμα με σωστές τιμές μετά από κάθε βήμα (όχι κατασκευασμένες)', () => {
    const { model } = trace(SUM);
    const t = model.toTable(AUTO, SUM);
    expect(t[0]).toEqual(['Βήμα', 'Γραμμή', 'S', 'i', 'Συνθήκη', 'Είσοδος', 'Έξοδος']);
    // S ← 0 | init i | cond | S←S+i | inc | cond | ...
    expect(t[1].slice(0, 4)).toEqual(['1', '1', '0', '']);
    expect(t[2].slice(1, 4)).toEqual(['2', '0', '1']);        // i ← 1
    expect(t[3][4]).toBe('i (1) ≤ 3 → ΑΛΗΘΗΣ');
    expect(t[4].slice(1, 4)).toEqual(['3', '1', '1']);        // S ← S + i
    expect(t[t.length - 1].slice(-3)).toEqual(['', '', '6']); // ΓΡΑΨΕ S
    const last = t[t.length - 2];
    expect(last[4]).toBe('i (4) ≤ 3 → ΨΕΥΔΗΣ');
  });
  it('«μόνο αλλαγές» κρατά γραμμές με μεταβολή τιμής ή είσοδο/έξοδο', () => {
    const { model } = trace(SUM);
    const all = model.toTable(AUTO, SUM).length - 1;
    const ch = model.toTable({ vars: 'auto', changesOnly: true }, SUM).length - 1;
    expect(ch).toBeLessThan(all);
    expect(ch).toBe(1 + 1 + 3 + 3 + 1); // S←0, i←1, 3×(S←S+i), 3×(i←i+1), ΓΡΑΨΕ
  });
  it('είσοδος καταγράφεται και αντιστοιχεί στη γραμμή ΔΙΑΒΑΣΕ', () => {
    const { model } = trace('ΔΙΑΒΑΣΕ α\nβ ← α + 1', { input: ['41'] });
    const t = model.toTable(AUTO, '');
    expect(t[1][t[0].indexOf('Είσοδος')]).toBe('41');
    expect(t[2][t[0].indexOf('β')]).toBe('42');
  });
  it('πίνακες: στήλες ανά στοιχείο μόνο όταν επιλεγεί ο πίνακας', () => {
    const { model } = trace('Α[1] ← 5\nΑ[2] ← 7\nχ ← Α[1] + Α[2]');
    expect(model.columns(AUTO)).toEqual([model.vars.get('Κυρίως\u0001Χ')!.cols[0]]);
    const sel = { vars: [...model.vars.keys()], changesOnly: false };
    const t = model.toTable(sel, '');
    expect(t[0].slice(2, 5)).toEqual(['Α[1]', 'Α[2]', 'χ']);
    expect(t[3].slice(2, 5)).toEqual(['5', '7', '12']);
  });
  it('υποπρογράμματα: στήλες με πρόθεμα πεδίου', () => {
    const { model } = trace('ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← Δ(2)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Δ(ν): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: ν\nΑΡΧΗ\nΔ ← ν * 3\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ');
    const labels = [...model.vars.values()].map((v) => v.label);
    expect(labels).toContain('χ');
    expect(labels).toContain('Δ.ν');
    expect(labels).toContain('Δ.Δ');
  });
  it('όριο ιστορικού: καταγράφονται τα πρώτα Ν βήματα και δηλώνεται περικοπή', () => {
    const { model, status } = trace('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 1000\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { cap: 50 });
    expect(status).toBe('done');
    expect(model.rows).toHaveLength(50);
    expect(model.truncated).toBe(true);
    expect(model.total).toBeGreaterThan(2000);
  });
  it('η τελευταία (μη εκτελεσμένη) γραμμή κρατείται μέχρι να ολοκληρωθεί', () => {
    const c = compile(SUM);
    const s = new Session(c);
    const rec = new TraceRecorder('Κυρίως');
    s.onStep = (y, n) => rec.step(y, n, null);
    s.interp.listener = (e) => rec.event(e);
    s.advance(1); // εκκρεμεί η 1η εντολή
    expect(rec.drain(false).rows).toHaveLength(0);
    s.advance(1); // εκτελέστηκε η 1η, εκκρεμεί η 2η
    const b = rec.drain(false);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0].ch[0]).toMatchObject({ name: 'S', v: 0 });
  });
  it('CSV: UTF-8 με BOM, εισαγωγικά όπου χρειάζεται, ελληνικά και κόμμα διαχωριστικό', () => {
    const { model } = trace('ΓΡΑΨΕ "α, β"\nΓΡΑΨΕ "γ"');
    const csv = toCsv(model.toTable(AUTO, ''));
    expect(csv.startsWith('﻿Βήμα,Γραμμή,Συνθήκη,Είσοδος,Έξοδος')).toBe(true);
    expect(csv).toContain('"α, β"');
  });
});

import { collectIndexUses } from '../src/trace/arrayvars';
describe('Δείκτες παρακολούθησης (στατικά από το AST)', () => {
  it('εντοπίζει μεταβλητές-δείκτες ανά πίνακα και διάσταση', () => {
    const src = 'ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΓΙΑ j ΑΠΟ 1 ΜΕΧΡΙ 3\nΠ[i, j] ← Α[i + 1] + Β[ΑΚ]\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ';
    const c = compile(src);
    const u = collectIndexUses(c.program!);
    expect([...u.get('Π')!.get(0)!]).toEqual(['i']);
    expect([...u.get('Π')!.get(1)!]).toEqual(['j']);
    expect([...u.get('Α')!.get(0)!]).toEqual(['i']);
    expect([...u.get('Β')!.get(0)!]).toEqual(['ΑΚ']);
  });
});
