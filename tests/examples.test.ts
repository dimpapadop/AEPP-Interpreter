import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runProgram } from '../src/engine';

const ex = (f: string) => readFileSync(new URL(`../examples/${f}.glo`, import.meta.url), 'utf8');
const run = (f: string, input: string[]) => { const r = runProgram(ex(f), { input }); expect(r.error, JSON.stringify(r.error)).toBeUndefined(); return r.output; };

describe('Εκπαιδευτικά παραδείγματα (v0.4)', () => {
  it('γραμμική αναζήτηση: βρέθηκε (πρώτη εμφάνιση) και δεν βρέθηκε', () => {
    expect(run('11-grammiki-anazitisi', '14 3 27 9 3 18 5 22 3'.split(' '))).toEqual(['Βρέθηκε στη θέση 2']);
    expect(run('11-grammiki-anazitisi', '14 3 27 9 3 18 5 22 99'.split(' '))).toEqual(['Δεν βρέθηκε']);
    expect(run('11-grammiki-anazitisi', '14 3 27 9 3 18 5 22 22'.split(' '))).toEqual(['Βρέθηκε στη θέση 8']);
  });
  it('ταξινόμηση ευθείας ανταλλαγής', () => {
    expect(run('12-eythia-antallagi', '34 7 23 32 5 62'.split(' '))).toEqual(['5', '7', '23', '32', '34', '62']);
    expect(run('12-eythia-antallagi', '6 5 4 3 2 1'.split(' '))).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(run('12-eythia-antallagi', '1 1 1 1 1 1'.split(' '))).toEqual(['1', '1', '1', '1', '1', '1']);
  });
  it('μετρητές και αθροίσματα (Ψευδογλώσσα)', () => {
    expect(run('13-metrites-athroismata', '8 5 -3 0 12 -7 4 0 -1'.split(' '))).toEqual(['Θετικοί: 3 άθροισμα 21', 'Αρνητικοί: 3 άθροισμα -11', 'Μηδενικοί: 2']);
    expect(run('13-metrites-athroismata', ['0'])).toEqual(['Θετικοί: 0 άθροισμα 0', 'Αρνητικοί: 0 άθροισμα 0', 'Μηδενικοί: 0']);
  });
});
