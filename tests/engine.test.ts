import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile, parseDataset, runProgram, generateRandom, InputQueue, Session, type RunOptions } from '../src/engine';

const ex = (f: string) => readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8');
const run = (src: string, opts: RunOptions = {}) => runProgram(src, opts);
const out = (src: string, opts: RunOptions = {}) => {
  const r = run(src, opts);
  if (r.error) throw new Error(`${r.error.message} (γραμμή ${r.error.loc?.line})`);
  return r.output;
};
const errOf = (src: string, opts: RunOptions = {}) => {
  const r = run(src, opts);
  expect(r.error, 'αναμενόταν σφάλμα').toBeDefined();
  return r.error!;
};
const prog = (body: string, decl = '') => `ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\n${decl}\nΑΡΧΗ\n${body}\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\n`;

describe('Αποδοχή: δείγμα τμήματος κώδικα από τις προδιαγραφές', () => {
  const sample = 'S ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2\n    S ← S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S\n';
  it('δίνει 100 σε αυτόματη λειτουργία', () => expect(out(sample)).toEqual(['100']));
  it('δίνει 100 σε λειτουργία τμήματος κώδικα', () => expect(out(sample, { mode: 'fragment' })).toEqual(['100']));
  it('απορρίπτεται στην αυστηρή ΓΛΩΣΣΑ με σαφές μήνυμα', () => {
    const r = run(sample, { mode: 'glossa' });
    expect(r.status).toBe('compile-error');
    expect(r.error!.message).toMatch(/ΠΡΟΓΡΑΜΜΑ/);
  });
  it('το ίδιο με <- και χωρίς τελική αλλαγή γραμμής', () => expect(out('S <- 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2\nS <- S + i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ S')).toEqual(['100']));
});

describe('Παραδείγματα (πλήρη προγράμματα και ισοδύναμοι αλγόριθμοι)', () => {
  it('μέσος όρος ΓΛΩΣΣΑ = Ψευδογλώσσα', () => {
    expect(out(ex('02-mesos-oros.glo'), { input: ['3', '10', '15', '17'] })).toEqual(['Πόσοι βαθμοί;', 'Μέσος όρος: 14']);
    expect(out(ex('03-mesos-oros-pseudo.glo'), { input: ['3', '10', '15', '17'] })).toEqual(['Μέσος όρος: 14']);
    expect(out(ex('02-mesos-oros.glo'), { input: ['0'] })).toEqual(['Πόσοι βαθμοί;', 'Δεν δόθηκαν βαθμοί']);
  });
  it('μέγιστο/ελάχιστο 1Δ πίνακα', () => {
    expect(out(ex('04-max-min-pinaka.glo'), { input: '5 3 9 1 9 4 7 2 8 6'.split(' ') })).toEqual(['Μέγιστο: 9 στη θέση 3', 'Ελάχιστο: 1']);
  });
  it('ταξινόμηση φυσαλίδας', () => {
    expect(out(ex('05-fysalida.glo'), { input: '5 3 9 1 -2 4 7 0'.split(' ') })).toEqual('-2 0 1 3 4 5 7 9'.split(' '));
  });
  it('δυαδική αναζήτηση', () => {
    expect(out(ex('06-diadiki-anazitisi.glo'), { input: ['13'] })).toEqual(['Βρέθηκε στη θέση 7']);
    expect(out(ex('06-diadiki-anazitisi.glo'), { input: ['8'] })).toEqual(['Δεν βρέθηκε']);
  });
  it('2Δ πίνακας από αρχείο CSV', () => {
    const { values } = parseDataset('1,2,3,4\n5,6,7,8\n9,10,11,12\n', { separator: 'auto', decimalComma: false });
    expect(out(ex('07-dysdiastatos.glo'), { input: values })).toEqual(['Γραμμή 1 : 10', 'Γραμμή 2 : 26', 'Γραμμή 3 : 42']);
  });
  it('συνάρτηση (αναδρομική) και διαδικασία με επιστροφή τιμών', () => {
    expect(out(ex('08-ypoprogrammata.glo'), { input: ['5', '9'] })).toEqual(['Παραγοντικό του 5 = 120', 'Μετά την αντιμετάθεση: 9 5']);
  });
  it('ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ με έλεγχο εγκυρότητας και ΕΠΙΛΕΞΕ', () => {
    expect(out(ex('09-epilexe.glo'), { input: ['25', '-1', '16'] })).toEqual(['Μη έγκυρος βαθμός, ξαναδώστε', 'Μη έγκυρος βαθμός, ξαναδώστε', 'Πολύ καλός']);
    expect(out(ex('09-epilexe.glo'), { input: ['9.5'] })).toEqual(['Ανεπαρκής']);
    expect(out(ex('09-epilexe.glo'), { input: ['20'] })).toEqual(['Άριστος']);
  });
  it('τμήμα κώδικα με δηλώσεις: πίνακας συχνοτήτων (χιλιάδες τιμές)', () => {
    const vals = generateRandom({ count: 3000, min: 1, max: 6, integers: true, decimals: 0, seed: 42 });
    const r = out(ex('10-syxnotites.glo'), { input: ['3000', ...vals] });
    const counts = [1, 2, 3, 4, 5, 6].map((d) => vals.filter((v) => v === String(d)).length);
    expect(r).toEqual(counts.map((c, i) => `${i + 1} : ${c}`));
    expect(counts.reduce((a, b) => a + b)).toBe(3000);
  });
});

describe('Βρόχοι', () => {
  it('ΓΙΑ με μηδέν επαναλήψεις αφήνει τη μεταβλητή στην αρχική τιμή', () => {
    expect(out('ν ← 0\nΓΙΑ i ΑΠΟ 5 ΜΕΧΡΙ 1\nν ← ν + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ ν, i')).toEqual(['0 5']);
  });
  it('ΓΙΑ με αρνητικό βήμα', () => {
    expect(out('ΓΙΑ i ΑΠΟ 5 ΜΕΧΡΙ 1 ΜΕ_ΒΗΜΑ -2\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ i')).toEqual(['5', '3', '1', '-1']);
  });
  it('ΓΙΑ: η μεταβλητή μετά τον βρόχο ξεπερνά την τελική τιμή', () => {
    expect(out('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 10 ΜΕ_ΒΗΜΑ 3\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ i')).toEqual(['13']);
  });
  it('ΓΙΑ με βήμα μηδέν → σφάλμα (στατικό και δυναμικό)', () => {
    expect(errOf('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 5 ΜΕ_ΒΗΜΑ 0\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').message).toMatch(/μηδέν/);
    expect(errOf('β ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 5 ΜΕ_ΒΗΜΑ β\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').message).toMatch(/μηδέν/);
  });
  it('ΓΙΑ με πραγματικό βήμα', () => {
    expect(out('ΓΙΑ x ΑΠΟ 0 ΜΕΧΡΙ 1 ΜΕ_ΒΗΜΑ 0.25\nΓΡΑΨΕ x\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ')).toEqual(['0', '0.25', '0.5', '0.75', '1']);
  });
  it('ΓΙΑ: η τελική τιμή επαναϋπολογίζεται (ισοδυναμία με ΟΣΟ του βιβλίου)', () => {
    expect(out('ν ← 3\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ ν\nΑΝ i = 1 ΤΟΤΕ\nν ← 5\nΤΕΛΟΣ_ΑΝ\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ')).toEqual(['1', '2', '3', '4', '5']);
  });
  it('ΟΣΟ χωρίς επαναλήψεις, ΜΕΧΡΙΣ_ΟΤΟΥ τουλάχιστον μία', () => {
    expect(out('χ ← 10\nΟΣΟ χ < 5 ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ χ')).toEqual(['10']);
    expect(out('χ ← 10\nΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\nχ ← χ + 1\nΜΕΧΡΙΣ_ΟΤΟΥ χ > 5\nΓΡΑΨΕ χ')).toEqual(['11']);
  });
  it('εμφωλευμένοι βρόχοι', () => {
    expect(out('σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 10\nΓΙΑ j ΑΠΟ i ΜΕΧΡΙ 10\nσ ← σ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ')).toEqual(['55']);
  });
  it('ατέρμονη επανάληψη διακόπτεται από το όριο βημάτων', () => {
    const r = run('χ ← 1\nΟΣΟ ΑΛΗΘΗΣ ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { limits: { maxSteps: 100_000 } });
    expect(r.error!.kind).toBe('limit');
  });
  it('κενός ατέρμονος βρόχος επίσης διακόπτεται', () => {
    const r = run('ΟΣΟ ΑΛΗΘΗΣ ΕΠΑΝΑΛΑΒΕ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { limits: { maxSteps: 10_000 } });
    expect(r.error!.kind).toBe('limit');
  });
});

describe('Αριθμητική και τελεστές (σχολική σημασιολογία)', () => {
  it('DIV / MOD με αρνητικούς (αποκοπή)', () => {
    expect(out('ΓΡΑΨΕ 17 DIV 5, 17 MOD 5, -17 DIV 5, -17 MOD 5, 17 div 5')).toEqual(['3 2 -3 -2 3']);
  });
  it('/ δίνει πάντα πραγματικό· μορφοποίηση χωρίς θόρυβο', () => {
    expect(out('ΓΡΑΨΕ 7 / 2, 6 / 3, 0.1 + 0.2, 1 / 3')).toEqual(['3.5 2 0.3 0.333333333333333']);
  });
  it('προτεραιότητα τελεστών', () => {
    expect(out('ΓΡΑΨΕ 2 + 3 * 4, (2 + 3) * 4, 2 ^ 3 * 2, -2 ^ 2, 10 - 4 - 3, 2 ^ -1')).toEqual(['14 20 16 -4 3 0.5']);
  });
  it('λογικοί τελεστές και σύγκριση συμβολοσειρών', () => {
    expect(out("ΓΡΑΨΕ ΟΧΙ 3 > 2 Ή 1 = 1 ΚΑΙ ΨΕΥΔΗΣ, 'ΑΒΓ' < 'ΑΒΔ', 'α' = 'α'")).toEqual(['ΨΕΥΔΗΣ ΑΛΗΘΗΣ ΑΛΗΘΗΣ']);
  });
  it('χωρίς βραχυκύκλωση: Α[i] αποτιμάται και εκτός ορίων (κλασική παγίδα)', () => {
    const src = prog('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΑ[i] ← i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\ni ← 1\nΟΣΟ i <= 3 ΚΑΙ Α[i] <> 99 ΕΠΑΝΑΛΑΒΕ\ni ← i + 1\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΑΚΕΡΑΙΕΣ: Α[3], i');
    const e = errOf(src);
    expect(e.message).toMatch(/εκτός ορίων/);
    expect(e.loc!.line).toBe(9);
  });
  it('διαίρεση με μηδέν', () => {
    expect(errOf('χ ← 0\nΓΡΑΨΕ 5 / χ').message).toMatch(/μηδέν/);
    expect(errOf('χ ← 0\nΓΡΑΨΕ 5 MOD χ').message).toMatch(/μηδέν/);
  });
  it('ενσωματωμένες συναρτήσεις', () => {
    expect(out('ΓΡΑΨΕ Α_Μ(7.9), Α_Μ(-7.9), Α_Τ(-3), Τ_Ρ(16), ΗΜ(30), ΣΥΝ(60), ΕΦ(45), ΛΟΓ(1), Ε(0)')).toEqual(['7 -7 3 4 0.5 0.5 1 0 1']);
    expect(errOf('ΓΡΑΨΕ Τ_Ρ(-1)').message).toMatch(/ρίζα/);
  });
  it('υπερχείλιση ακεραίου', () => {
    expect(errOf('χ ← 1\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 100\nχ ← χ * 10\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').message).toMatch(/Υπερχείλιση/);
  });
});

describe('Τύποι και δηλώσεις ΓΛΩΣΣΑΣ', () => {
  it('αδήλωτη μεταβλητή σε πρόγραμμα', () => {
    const r = run(prog('χ ← 5', 'ΑΚΕΡΑΙΕΣ: α'));
    expect(r.status).toBe('compile-error');
    expect(r.error!.message).toMatch(/δεν έχει δηλωθεί/);
    expect(r.error!.loc!.line).toBe(5);
  });
  it('πραγματική τιμή σε ακέραια μεταβλητή', () => {
    expect(run(prog('α ← 5 / 2', 'ΑΚΕΡΑΙΕΣ: α')).error!.message).toMatch(/πραγματική τιμή σε ακέραια/);
  });
  it('DIV σε πραγματικούς απορρίπτεται στατικά', () => {
    expect(run(prog('β ← 5.0 DIV 2', 'ΑΚΕΡΑΙΕΣ: β')).error!.message).toMatch(/ακεραίους/);
  });
  it('η συνθήκη πρέπει να είναι λογική', () => {
    expect(run(prog('ΑΝ α ΤΟΤΕ\nα ← 1\nΤΕΛΟΣ_ΑΝ', 'ΑΚΕΡΑΙΕΣ: α')).error!.message).toMatch(/λογική/);
  });
  it('σταθερές δεν αλλάζουν', () => {
    expect(run('ΠΡΟΓΡΑΜΜΑ Τ\nΣΤΑΘΕΡΕΣ\nΚ = 3\nΑΡΧΗ\nΚ ← 4\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ').error!.message).toMatch(/σταθερά/);
  });
  it('μη αρχικοποιημένη μεταβλητή', () => {
    const e = errOf(prog('ΓΡΑΨΕ α', 'ΑΚΕΡΑΙΕΣ: α'));
    expect(e.message).toMatch(/δεν έχει πάρει τιμή/);
    expect(e.loc!.line).toBe(5);
  });
  it('ΔΙΑΒΑΣΕ ελέγχει τον τύπο της τιμής εισόδου', () => {
    expect(errOf(prog('ΔΙΑΒΑΣΕ α', 'ΑΚΕΡΑΙΕΣ: α'), { input: ['3.5'] }).message).toMatch(/ακέραιος/);
    expect(out(prog('ΔΙΑΒΑΣΕ α, β, γ, δ\nΓΡΑΨΕ α, β, γ, δ', 'ΠΡΑΓΜΑΤΙΚΕΣ: α\nΧΑΡΑΚΤΗΡΕΣ: β\nΛΟΓΙΚΕΣ: γ\nΑΚΕΡΑΙΕΣ: δ'), { input: ['2.5', 'Καλημέρα κόσμε', 'αληθής', '-4'] })).toEqual(['2.5 Καλημέρα κόσμε ΑΛΗΘΗΣ -4']);
  });
  it('υποδιαστολή με κόμμα μόνο όταν επιλεγεί', () => {
    expect(errOf(prog('ΔΙΑΒΑΣΕ α', 'ΠΡΑΓΜΑΤΙΚΕΣ: α'), { input: ['2,5'] }).message).toMatch(/τελεία/);
    expect(out(prog('ΔΙΑΒΑΣΕ α\nΓΡΑΨΕ α', 'ΠΡΑΓΜΑΤΙΚΕΣ: α'), { input: ['2,5'], decimalComma: true })).toEqual(['2.5']);
  });
  it('λέξεις-κλειδιά με πεζά και τόνους', () => {
    expect(out('Πρόγραμμα τ\nΜεταβλητές\nΑκέραιες: χ\nΑρχή\nχ ← 2\nΑν χ > 1 τότε\nΓράψε "μεγάλο"\nΤέλος_αν\nΤέλος_προγράμματος')).toEqual(['μεγάλο']);
  });
  it('ονόματα χωρίς διάκριση πεζών-κεφαλαίων', () => {
    expect(out(prog('Άθροισμα ← 1\nΓΡΑΨΕ ΆΘΡΟΙΣΜΑ', 'ΑΚΕΡΑΙΕΣ: άθροισμα'))).toEqual(['1']);
  });
  it('συνέχεια γραμμής με & και σχόλια με !', () => {
    expect(out('χ ← 1 +\n& 2 ! σχόλιο\nΓΡΑΨΕ χ')).toEqual(['3']);
  });
  it('ΕΜΦΑΝΙΣΕ σε ΓΛΩΣΣΑ: προειδοποίηση στο αυτόματο, σφάλμα στο αυστηρό', () => {
    const src = prog("ΕΜΦΑΝΙΣΕ 'α'", 'ΑΚΕΡΑΙΕΣ: α');
    const r = run(src);
    expect(r.output).toEqual(['α']);
    expect(r.diagnostics.some((d) => d.severity === 'warning')).toBe(true);
    expect(run(src, { mode: 'glossa' }).status).toBe('compile-error');
  });
});

describe('Πίνακες', () => {
  it('δείκτες εκτός ορίων και μη ακέραιοι', () => {
    expect(errOf(prog('Α[0] ← 1', 'ΑΚΕΡΑΙΕΣ: Α[5]')).message).toMatch(/ξεκινούν από το 1/);
    expect(errOf(prog('i ← 6\nΑ[i] ← 1', 'ΑΚΕΡΑΙΕΣ: Α[5], i')).message).toMatch(/εκτός ορίων/);
  });
  it('λάθος πλήθος δεικτών', () => {
    expect(run(prog('Α[1] ← 1', 'ΑΚΕΡΑΙΕΣ: Α[5, 5]')).error!.message).toMatch(/2 διαστάσεις/);
  });
  it('μη αρχικοποιημένο στοιχείο', () => {
    expect(errOf(prog('ΓΡΑΨΕ Α[2]', 'ΑΚΕΡΑΙΕΣ: Α[5]')).message).toMatch(/Α\[2\] δεν έχει πάρει τιμή/);
  });
  it('δυναμικοί πίνακες σε τμήμα κώδικα', () => {
    expect(out('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΑ[i] ← i * i\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ Α[1] + Α[2] + Α[3]')).toEqual(['14']);
    expect(errOf('Α[1] ← 1\nΓΡΑΨΕ Α[2]').message).toMatch(/δεν έχει πάρει τιμή/);
  });
  it('πίνακας ως παράμετρος (αντιγραφή εισόδου-εξόδου σε διαδικασία)', () => {
    const src = `ΠΡΟΓΡΑΜΜΑ Τ
ΜΕΤΑΒΛΗΤΕΣ
  ΑΚΕΡΑΙΕΣ: Α[3], i
ΑΡΧΗ
  ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3
    Α[i] ← i
  ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ
  ΚΑΛΕΣΕ Διπλασίασε(Α)
  ΓΡΑΨΕ Α[1], Α[2], Α[3], Άθροισμα(Α)
ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ
ΔΙΑΔΙΚΑΣΙΑ Διπλασίασε(Π)
ΜΕΤΑΒΛΗΤΕΣ
  ΑΚΕΡΑΙΕΣ: Π[3], κ
ΑΡΧΗ
  ΓΙΑ κ ΑΠΟ 1 ΜΕΧΡΙ 3
    Π[κ] ← 2 * Π[κ]
  ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ
ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ
ΣΥΝΑΡΤΗΣΗ Άθροισμα(Π): ΑΚΕΡΑΙΑ
ΜΕΤΑΒΛΗΤΕΣ
  ΑΚΕΡΑΙΕΣ: Π[3], κ, σ
ΑΡΧΗ
  σ ← 0
  ΓΙΑ κ ΑΠΟ 1 ΜΕΧΡΙ 3
    σ ← σ + Π[κ]
    Π[κ] ← 0
  ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ
  Άθροισμα ← σ
ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ`;
    expect(out(src)).toEqual(['2 4 6 12']);
  });
});

describe('Υποπρογράμματα', () => {
  const fib = (n: number) => `ΠΡΟΓΡΑΜΜΑ Φ
ΜΕΤΑΒΛΗΤΕΣ
  ΑΚΕΡΑΙΕΣ: ν
ΑΡΧΗ
  ν ← ${n}
  ΓΡΑΨΕ Φιμπ(ν)
ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ
ΣΥΝΑΡΤΗΣΗ Φιμπ(κ): ΑΚΕΡΑΙΑ
ΜΕΤΑΒΛΗΤΕΣ
  ΑΚΕΡΑΙΕΣ: κ
ΑΡΧΗ
  ΑΝ κ <= 2 ΤΟΤΕ
    Φιμπ ← 1
  ΑΛΛΙΩΣ
    Φιμπ ← Φιμπ(κ - 1) + Φιμπ(κ - 2)
  ΤΕΛΟΣ_ΑΝ
ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ`;
  it('αναδρομή', () => expect(out(fib(15))).toEqual(['610']));
  it('όριο βάθους αναδρομής', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← Ατέρμονη(1)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Ατέρμονη(ν): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: ν\nΑΡΧΗ\nΑτέρμονη ← Ατέρμονη(ν + 1)\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ';
    expect(errOf(src, { limits: { maxCallDepth: 200 } }).kind).toBe('limit');
  });
  it('οι μεταβλητές του κυρίως προγράμματος δεν είναι ορατές στα υποπρογράμματα', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← 1\nΚΑΛΕΣΕ Δ\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΔΙΑΔΙΚΑΣΙΑ Δ\nΑΡΧΗ\nΓΡΑΨΕ χ\nΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ';
    expect(run(src).error!.message).toMatch(/δεν έχει δηλωθεί στο υποπρόγραμμα Δ/);
  });
  it('η συνάρτηση δεν αλλάζει τα ορίσματα (κλήση κατ\' αξία)', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ, ψ\nΑΡΧΗ\nχ ← 1\nψ ← Φ(χ)\nΓΡΑΨΕ χ, ψ\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Φ(α): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: α\nΑΡΧΗ\nα ← α + 10\nΦ ← α\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ';
    expect(out(src)).toEqual(['1 11']);
  });
  it('συνάρτηση χωρίς επιστροφή τιμής', () => {
    const src = 'ΠΡΟΓΡΑΜΜΑ Τ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: χ\nΑΡΧΗ\nχ ← Φ(0)\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ\nΣΥΝΑΡΤΗΣΗ Φ(α): ΑΚΕΡΑΙΑ\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: α\nΑΡΧΗ\nΑΝ α > 0 ΤΟΤΕ\nΦ ← 1\nΤΕΛΟΣ_ΑΝ\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ';
    expect(errOf(src).message).toMatch(/χωρίς να επιστρέψει/);
  });
  it('λάθος πλήθος ορισμάτων', () => {
    expect(run(`${prog('ΚΑΛΕΣΕ Δ(1, 2)', 'ΑΚΕΡΑΙΕΣ: χ')}ΔΙΑΔΙΚΑΣΙΑ Δ(α)\nΜΕΤΑΒΛΗΤΕΣ\nΑΚΕΡΑΙΕΣ: α\nΑΡΧΗ\nα ← 1\nΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ`).error!.message).toMatch(/1 παράμετρο/);
  });
  it('Ψευδογλώσσα: ΑΝΤΙΜΕΤΑΘΕΣΕ, ΔΕΔΟΜΕΝΑ και ΑΠΟΤΕΛΕΣΜΑΤΑ', () => {
    const r = run('Αλγόριθμος Αντιμετάθεση\nΔεδομένα // α, β //\nΑντιμετάθεσε α, β\nΕμφάνισε α, β\nΑποτελέσματα // α //\nΤέλος Αντιμετάθεση', { input: ['1', '2'] });
    expect(r.error).toBeUndefined();
    expect(r.output).toEqual(['2 1', 'α = 2']);
  });
  it('Ψευδογλώσσα: διαδικασία χωρίς δηλώσεις', () => {
    const src = 'Αλγόριθμος Τ\nχ ← 3\nΚάλεσε Διπλό(χ)\nΕμφάνισε χ\nΤέλος Τ\nΔιαδικασία Διπλό(ν)\nν ← 2 * ν\nΤέλος_διαδικασίας';
    expect(out(src)).toEqual(['6']);
  });
});

describe('Συντακτικά σφάλματα με σωστή γραμμή', () => {
  const cases: [string, number, RegExp][] = [
    ['χ ← 1\nΑΝ χ > 0\nΓΡΑΨΕ χ\nΤΕΛΟΣ_ΑΝ', 2, /ΤΟΤΕ/],
    ['ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΓΡΑΨΕ i\nΤΕΛΟΣ_ΑΝ', 3, /ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ για το ΓΙΑ της γραμμής 1/],
    ['χ = 5', 1, /←/],
    ['ΓΡΑΨΕ (1 + 2', 1, /παρένθεση/],
    ["ΓΡΑΨΕ 'abc", 1, /εισαγωγικό/],
    ['χ ← 1\n\nΟΣΟ χ < 3 ΕΠΑΝΑΛΑΒΕ\nχ ← χ + 1\n', 5, /ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ/],
    ['ΓPAΨE 5', 1, /Μήπως εννοείτε ΓΡΑΨΕ/],
    ['χ ← 2 #', 1, /χαρακτήρας/],
  ];
  for (const [src, line, re] of cases) {
    it(`${src.split('\n')[0]} … → γραμμή ${line}`, () => {
      const r = compile(src);
      expect(r.ok).toBe(false);
      const e = r.diagnostics.find((d) => d.severity === 'error')!;
      expect(e.message).toMatch(re);
      expect(e.loc!.line).toBe(line);
    });
  }
});

describe('Είσοδος δεδομένων', () => {
  it('CSV με εισαγωγικά, κενά πεδία και διαχωριστικό ;', () => {
    expect(parseDataset('"Παπαδόπουλος, Γ.";18.5\n"Κ ""Νίκος""";12\n', { separator: 'auto', decimalComma: false }).values)
      .toEqual(['Παπαδόπουλος, Γ.', '18.5', 'Κ "Νίκος"', '12']);
    expect(parseDataset('1,,3', { separator: 'comma', decimalComma: false }).values).toEqual(['1', '', '3']);
  });
  it('κείμενο με κενά/αλλαγές γραμμής και BOM', () => {
    expect(parseDataset('﻿1 2  3\n\n4\t5\r\n', { separator: 'space', decimalComma: false }).values).toEqual(['1', '2', '3', '4', '5']);
    expect(parseDataset('3,5\n4,25', { separator: 'auto', decimalComma: true })).toEqual({ values: ['3,5', '4,25'], separator: 'newline' });
  });
  it('εξάντληση δεδομένων: σαφές σφάλμα', () => {
    const e = errOf('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 3\nΔΙΑΒΑΣΕ χ\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { input: ['1', '2'] });
    expect(e.kind).toBe('input');
    expect(e.message).toMatch(/εξαντλήθηκαν \(διαβάστηκαν 2 τιμές\)/);
    expect(e.loc!.line).toBe(2);
  });
  it('διαδραστική είσοδος: η εκτέλεση σταματά και συνεχίζει', () => {
    const c = compile('ΔΙΑΒΑΣΕ α\nΔΙΑΒΑΣΕ β\nΓΡΑΨΕ α + β');
    const q = new InputQueue(['4'], 'ask');
    const lines: string[] = [];
    const s = new Session(c, { input: () => q.next(), onOutput: (l) => l.kind === 'out' && lines.push(l.text) });
    expect(s.advance()).toBe('input');
    expect(s.pendingRead!.name).toBe('β');
    s.provideInput('6');
    expect(s.advance()).toBe('done');
    expect(lines).toEqual(['10']);
  });
  it('η τυχαία παραγωγή είναι ντετερμινιστική με σπόρο', () => {
    const a = generateRandom({ count: 50, min: 1, max: 100, integers: true, decimals: 0, seed: 7 });
    expect(a).toEqual(generateRandom({ count: 50, min: 1, max: 100, integers: true, decimals: 0, seed: 7 }));
    expect(a.every((v) => +v >= 1 && +v <= 100 && Number.isInteger(+v))).toBe(true);
  });
  it('ελεύθερες μεταβλητές τμήματος κώδικα εντοπίζονται χωρίς να εφευρίσκονται τιμές', () => {
    const c = compile('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ Ν\nΣ ← Σ + Α[i]\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ');
    expect(c.analysis!.freeVariables.map((f) => f.name).sort()).toEqual(['Α', 'Ν']);
    expect(errOf('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ Ν\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ').message).toMatch(/Ν δεν έχει πάρει τιμή/);
    expect(out('ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ Ν\nΓΡΑΨΕ Α[i]\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', {
      initialValues: { 'Ν': 2, 'Α': { kind: 'array', elemType: 'any', dims: [2], fixed: true, data: [7, 8] } },
    })).toEqual(['7', '8']);
  });
});

describe('Απόδοση', () => {
  it('εκατομμύρια βήματα σε λογικό χρόνο', () => {
    const t = performance.now();
    const r = out('σ ← 0\nΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 1000000\nσ ← σ + i MOD 7\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ\nΓΡΑΨΕ σ');
    expect(r).toEqual(['2999998']);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});
