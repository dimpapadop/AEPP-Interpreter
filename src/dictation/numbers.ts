/** Ελληνικοί αριθμοί λέξεων (έως 999.999) → τιμή. Οι λέξεις δίνονται κανονικοποιημένες (χωρίς τόνους). */
import { norm } from './text';

const nk = (o: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(o).map(([k, v]) => [norm(k), v]));
const UNITS: Record<string, number> = nk( {
  μηδεν: 0, ενα: 1, μια: 1, ενας: 1, εναν: 1, δυο: 2, τρια: 3, τρεις: 3, τεσσερα: 4, τεσσερις: 4, πεντε: 5, εξι: 6, εφτα: 7, επτα: 7,
  οχτω: 8, οκτω: 8, εννια: 9, εννεα: 9,
});
const TEENS: Record<string, number> = nk({
  δεκα: 10, ενδεκα: 11, δωδεκα: 12, δεκατρια: 13, δεκατρεις: 13, δεκατεσσερα: 14, δεκατεσσερις: 14, δεκαπεντε: 15, δεκαεξι: 16,
  δεκαεφτα: 17, δεκαεπτα: 17, δεκαοχτω: 18, δεκαοκτω: 18, δεκαεννια: 19, δεκαεννεα: 19,
});
const TENS: Record<string, number> = nk({ εικοσι: 20, τριαντα: 30, σαραντα: 40, πενηντα: 50, εξηντα: 60, εβδομηντα: 70, ογδοντα: 80, ενενηντα: 90 });
const HUNDREDS: Record<string, number> = nk({ εκατο: 100, εκατον: 100, διακοσια: 200, τριακοσια: 300, τετρακοσια: 400, πεντακοσια: 500, εξακοσια: 600, εφτακοσια: 700, επτακοσια: 700, οχτακοσια: 800, οκτακοσια: 800, εννιακοσια: 900, εννεακοσια: 900 });
const THOUSAND = new Set(['χιλια', 'χιλιαδες', 'χιλιαδα'].map(norm));

/** Ανεκτικότητα σε πληθυντικούς/πτώσεις των εκατοντάδων: διακόσιοι, διακόσιες, διακοσίων… */
function hundred(w: string): number | undefined {
  if (w in HUNDREDS) return HUNDREDS[w];
  const m = /^(διακοσι|τριακοσι|τετρακοσι|πεντακοσι|εξακοσι|εφτακοσι|επτακοσι|οχτακοσι|οκτακοσι|εννιακοσι|εννεακοσι)(?:οι|εσ|α|ων|ουσ)$/.exec(w);
  return m ? HUNDREDS[`${m[1]}α`] : undefined;
}

export const isNumberWord = (w: string) => w in UNITS || w in TEENS || w in TENS || hundred(w) !== undefined || THOUSAND.has(w);

/** Αναγνωρίζει αριθμό από τη θέση `i`. Επιστρέφει την τιμή και το πλήθος λέξεων που καταναλώθηκαν. */
export function parseNumberWords(words: string[], i: number): { value: number; len: number; simple: boolean } | undefined {
  let total = 0, cur = 0, len = 0;
  let lastClass = 9; // 3 = εκατοντάδες, 2 = δεκάδες, 1 = μονάδες/δεκαεννιά
  let any = false;
  for (let k = i; k < words.length; k++) {
    const w = words[k];
    let v: number | undefined, cls = 0;
    if ((v = hundred(w)) !== undefined) cls = 3;
    else if (w in TEENS) { v = TEENS[w]; cls = 2; }
    else if (w in TENS) { v = TENS[w]; cls = 2; }
    else if (w in UNITS) { v = UNITS[w]; cls = 1; }
    else if (THOUSAND.has(w)) {
      if (!any && w !== 'χιλια') break;
      total += (cur || 1) * 1000; cur = 0; lastClass = 9; any = true; len = k - i + 1;
      continue;
    } else break;
    // η σειρά πρέπει να φθίνει (εκατοντάδες → δεκάδες → μονάδες)· αλλιώς ξεκινά νέος αριθμός
    const okOrder = cls < lastClass && !(cls === 1 && v === 0 && any);
    if (!okOrder) break;
    if (w in TEENS && lastClass === 2) break;
    cur += v;
    lastClass = w in TEENS ? 1 : cls;
    any = true;
    len = k - i + 1;
  }
  if (!any) return undefined;
  const value = total + cur;
  return { value, len, simple: len === 1 && value >= 0 && value <= 9 };
}
