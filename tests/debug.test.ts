import { describe, expect, it } from 'vitest';
import { compile, Session, takeSnapshot, type TraceEvent } from '../src/engine';

const mk = (src: string, opts: ConstructorParameters<typeof Session>[1] = {}) => {
  const c = compile(src);
  if (!c.ok) throw new Error(c.diagnostics[0].message);
  const out: string[] = [];
  const s = new Session(c, { ...opts, onOutput: (l) => l.kind === 'out' && out.push(l.text) });
  return { s, out };
};
const SAMPLE = 'S ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\n  S ← S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S';

describe('Βηματική εκτέλεση', () => {
  it('το πρώτο βήμα σταματά πριν από την πρώτη εντολή (τίποτα δεν έχει εκτελεστεί)', () => {
    const { s, out } = mk(SAMPLE);
    expect(s.advance(1)).toBe('running');
    expect(s.line).toBe(1);
    expect(takeSnapshot(s).frames[0].vars.find((v) => v.name === 'S')).toBeUndefined();
    expect(out).toEqual([]);
  });
  it('ακολουθία γραμμών και τιμών ανά βήμα (ΓΙΑ: init → cond → σώμα → inc → cond …)', () => {
    const { s } = mk(SAMPLE);
    const seq: string[] = [];
    s.onStep = (y) => seq.push(`${y.loc.line}${y.ph ? ':' + y.ph : ''}`);
    s.advance();
    expect(seq).toEqual(['1', '2:init', '2:cond', '3', '2:inc', '2:cond', '3', '2:inc', '2:cond', '3', '2:inc', '2:cond', '5']);
  });
  it('βήμα-βήμα: οι μεταβλητές αλλάζουν μετά την εκτέλεση της εντολής', () => {
    const { s } = mk(SAMPLE);
    s.advance(1); // πριν τη γραμμή 1
    s.advance(1); // εκτελέστηκε S ← 0, εκκρεμεί γραμμή 2
    const snap = takeSnapshot(s);
    expect(snap.line).toBe(2);
    expect(snap.frames[0].vars.find((v) => v.name === 'S')?.v).toBe(0);
  });
  it('συνθήκη ΓΙΑ διαθέσιμη μετά τον έλεγχο', () => {
    const { s } = mk(SAMPLE);
    for (let k = 0; k < 4; k++) s.advance(1); // …init, cond (εκκρεμεί)
    s.advance(1); // εκτελέστηκε ο έλεγχος cond
    const c = takeSnapshot(s).cond!;
    expect(c.txt).toBe('i (1) ≤ 3');
    expect(c.v).toBe(true);
  });
  it('σημεία διακοπής: σταματά στη γραμμή και συνεχίζει', () => {
    const { s, out } = mk(SAMPLE);
    s.breakpoints.add(3);
    expect(s.advance()).toBe('running');
    expect(s.hitBreakpoint).toBe(true);
    expect(s.line).toBe(3);
    expect(takeSnapshot(s).frames[0].vars.find((v) => v.name === 'S')?.v).toBe(0);
    s.advance();
    expect(s.hitBreakpoint).toBe(true); // 2η επανάληψη
    expect(takeSnapshot(s).frames[0].vars.find((v) => v.name === 'S')?.v).toBe(1);
    s.breakpoints.clear();
    expect(s.advance()).toBe('done');
    expect(out).toEqual(['6']);
  });
  it('αναμονή εισόδου κατά τη βηματική εκτέλεση και συνέχεια', () => {
    const { s, out } = mk('ΔΙΑΒΑΣΕ α\nΓΡΑΨΕ α * 2');
    s.advance(1);
    expect(s.advance(1)).toBe('input');
    s.provideInput('21');
    expect(s.advance()).toBe('done');
    expect(out).toEqual(['42']);
  });
  it('στοίβα κλήσεων και τοπικές μεταβλητές', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← Δ(3)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Δ(ν): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: ν, κ\nΑΡΧΗ\nκ ← ν * 2\nΔ ← κ\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ';
    const { s } = mk(src);
    s.breakpoints.add(12);
    s.advance();
    const snap = takeSnapshot(s);
    expect(snap.frames.map((f) => f.name)).toEqual(['Τ', 'Δ']);
    expect(snap.sub).toBe('Δ');
    expect(snap.frames[1].callLine).toBe(5);
    const vars = Object.fromEntries(snap.frames[1].vars.map((v) => [v.name, v.v]));
    expect(vars).toMatchObject({ ν: 3, κ: 6 });
    expect(snap.frames[0].vars.find((v) => v.name === 'χ')?.v).toBeUndefined();
  });
  it('τελικές τιμές διατηρούνται μετά το τέλος', () => {
    const { s } = mk(SAMPLE);
    expect(s.advance()).toBe('done');
    const snap = takeSnapshot(s);
    expect(snap.frames[0].vars.find((v) => v.name === 'S')?.v).toBe(6);
    expect(snap.frames[0].vars.find((v) => v.name === 'i')?.v).toBe(4);
  });
  it('πίνακες στο στιγμιότυπο (1Δ δηλωμένος, 2Δ, δυναμικός)', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: Α[3], Π[2, 2]\nΑΡΧΗ\nΑ[2] ← 5\nΠ[1, 2] ← 7\nΠ[2, 1] ← 9\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ';
    const { s } = mk(src);
    s.advance();
    const v = takeSnapshot(s).frames[0].vars;
    expect(v.find((x) => x.name === 'Α')!.arr!.cells).toEqual([null, 5, null]);
    expect(v.find((x) => x.name === 'Π')!.arr).toMatchObject({ dims: [2, 2], cells: [null, 7, 9, null] });
    const d = mk('Β[3] ← 1\nΒ[1] ← 2');
    d.s.advance();
    expect(takeSnapshot(d.s).frames[0].vars.find((x) => x.name === 'Β')!.arr).toMatchObject({ dims: [3], fixed: false, cells: [2, null, 1] });
  });
});

describe('Δομημένα γεγονότα', () => {
  it('set / cond / in / out με σωστή σειρά', () => {
    const ev: TraceEvent[] = [];
    const { s } = mk('ΔΙΑΒΑΣΕ α\nΑΝ α > 1 ΤΟΤΕ\nΓΡΑΨΕ α\nΤΕΛΟΣ_ΑΝ', { input: () => '5' });
    s.interp.listener = (e) => ev.push(e);
    s.advance();
    expect(ev.map((e) => e.t)).toEqual(['in', 'set', 'cond', 'out']);
    expect(ev[1]).toMatchObject({ t: 'set', name: 'α', v: 5 });
    expect(ev[2]).toMatchObject({ t: 'cond', v: true, br: 0 });
  });
  it('ΕΠΙΛΕΞΕ: γεγονός ανά περίπτωση', () => {
    const ev: TraceEvent[] = [];
    const { s } = mk('χ ← 5\nΕΠΙΛΕΞΕ χ\nΠΕΡΙΠΤΩΣΗ 1\nΓΡΑΨΕ 1\nΠΕΡΙΠΤΩΣΗ 4..6\nΓΡΑΨΕ 2\nΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ');
    s.interp.listener = (e) => ev.push(e);
    s.advance();
    expect(ev.filter((e) => e.t === 'cond').map((e) => (e as { v: boolean }).v)).toEqual([false, true]);
  });
  it('πίνακες: ανάγνωση σε συνθήκη και εγγραφή, ΑΝΤΙΜΕΤΑΘΕΣΕ ως swap', () => {
    const ev: TraceEvent[] = [];
    const { s } = mk('Α[1] ← 3\nΑ[2] ← 1\nΑΝ Α[1] > Α[2] ΤΟΤΕ\nΑντιμετάθεσε Α[1], Α[2]\nΤΕΛΟΣ_ΑΝ');
    s.interp.listener = (e) => ev.push(e);
    s.advance();
    const reads = ev.filter((e) => e.t === 'aread' && e.cond);
    expect(reads).toHaveLength(2);
    const swaps = ev.filter((e) => e.t === 'set' && (e as { sw?: boolean }).sw);
    expect(swaps).toHaveLength(2);
  });
  it('χωρίς listener δεν παράγονται γεγονότα και το αποτέλεσμα είναι ίδιο', () => {
    const a = mk(SAMPLE); a.s.advance();
    const b = mk(SAMPLE); b.s.interp.listener = () => undefined; b.s.advance();
    expect(a.out).toEqual(b.out);
  });
});
