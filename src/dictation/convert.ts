import { FILLERS, GREEK_LETTERS, KEYWORD_WORDS, LATIN_COMMON, LATIN_LETTERS, rulesFor, rulesForPhon, SINGLE_RULES, type MarkName, type Out } from './lexicon';
import { isNumberWord, parseNumberWords } from './numbers';
import { KEYWORDS, normalizeWord } from '../engine/lexer';
import { phon } from './phonetic';
import { distance, norm, tokenizeRaw, type Raw } from './text';

/**
 * Μετατροπή φυσικής ελληνικής υπαγόρευσης σε κώδικα ΓΛΩΣΣΑΣ/Ψευδογλώσσας.
 * Αρχή σχεδιασμού: μετατρέπεται ΜΟΝΟ ό,τι ειπώθηκε. Δεν προστίθενται εντολές, τιμές ή λογική.
 * Μόνο η σύνταξη-«ξυλεία» (άνω-κάτω τελεία μετά τον τύπο δήλωσης, κόμματα σε λίστες ονομάτων, κλείσιμο παρένθεσης στο «με παραμέτρους»)
 * συμπληρώνεται, και ό,τι αμφίβολο επισημαίνεται στις σημειώσεις για έλεγχο από τον μαθητή.
 */
export type K = 'kw' | 'op' | 'num' | 'id' | 'str' | 'val' | 'fn' | 'nl' | 'del' | 'mark';
export interface Tok {
  k: K;
  v: string;
  src: string;
  /** Επισήμανση για την προεπισκόπηση. */
  flag?: 'check' | 'info';
  note?: string;
  /** Μοναδιαίο πρόσημο. */
  u?: boolean;
  /** Ειπώθηκε με λέξεις (όχι ψηφία). */
  sp?: boolean;
  /** Αμφίσημη λέξη που επιλύεται από τα γειτονικά tokens. */
  amb?: 'eta' | 'infix';
  mark?: MarkName;
}
export interface Note { level: 'check' | 'info'; text: string; line?: number }
export interface Conversion { tokens: Tok[]; lines: string[]; notes: Note[] }
export interface ConvertOptions {
  /** Κανονικοποιημένα ονόματα που υπάρχουν ήδη στον κώδικα — δεν «διορθώνονται» ποτέ προς λέξη-κλειδί. */
  known?: Set<string>;
  /** Τα ονόματα (όπως γράφτηκαν) που υπάρχουν ήδη στον κώδικα — η υπαγόρευση «κουμπώνει» πάνω τους (π.χ. «ι» → i, «μέσος όρος» → μέσος_όρος). */
  names?: string[];
  /** Κείμενο από αναγνώριση ομιλίας: τα σημεία στίξης που προσθέτει ο αναγνωριστής αγνοούνται. */
  speech?: boolean;
  /** Όνομα του ΑΛΓΟΡΙΘΜΟΥ του εγγράφου (για το «τέλος αλγορίθμου»). */
  algorithm?: string;
}

const LS = new Set([
  'ΠΡΟΓΡΑΜΜΑ', 'ΑΛΓΟΡΙΘΜΟΣ', 'ΤΕΛΟΣ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΤΕΛΟΣ_ΑΝ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ',
  'ΣΤΑΘΕΡΕΣ', 'ΜΕΤΑΒΛΗΤΕΣ', 'ΑΡΧΗ', 'ΑΝ', 'ΑΛΛΙΩΣ', 'ΑΛΛΙΩΣ_ΑΝ', 'ΓΙΑ', 'ΟΣΟ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ', 'ΜΕΧΡΙΣ_ΟΤΟΥ', 'ΕΠΙΛΕΞΕ', 'ΠΕΡΙΠΤΩΣΗ',
  'ΔΙΑΒΑΣΕ', 'ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ', 'ΚΑΛΕΣΕ', 'ΔΙΑΔΙΚΑΣΙΑ', 'ΣΥΝΑΡΤΗΣΗ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ', 'ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ', 'ΔΕΔΟΜΕΝΑ', 'ΑΠΟΤΕΛΕΣΜΑΤΑ',
]);
const DECL = new Set(['ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ']);
const LISTKW = new Set(['ΔΙΑΒΑΣΕ', 'ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ', 'ΚΑΛΕΣΕ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ', 'ΔΕΔΟΜΕΝΑ', 'ΑΠΟΤΕΛΕΣΜΑΤΑ', ...DECL]);
const CMP = new Set(['<', '<=', '>', '>=', '<>', '=']);
const AFTER_CMP = new Set(['απο', 'του', 'της', 'με', 'προς', 'των']);
const END_AFTER = new Set(['ΤΟΤΕ', 'ΑΡΧΗ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΑΝ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', 'ΑΛΛΙΩΣ', 'ΣΤΑΘΕΡΕΣ', 'ΜΕΤΑΒΛΗΤΕΣ']);

const OPERAND_KW = new Set(['ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ', 'ΔΙΑΒΑΣΕ', 'ΚΑΛΕΣΕ', 'ΓΙΑ', 'ΑΠΟ', 'ΜΕΧΡΙ', 'ΜΕ_ΒΗΜΑ', 'ΑΝ', 'ΟΣΟ', 'ΕΠΙΛΕΞΕ', 'ΠΕΡΙΠΤΩΣΗ', 'ΜΕΧΡΙΣ_ΟΤΟΥ', 'ΑΛΛΙΩΣ_ΑΝ', 'ΔΙΑΔΙΚΑΣΙΑ', 'ΣΥΝΑΡΤΗΣΗ', 'ΠΡΟΓΡΑΜΜΑ', 'ΑΛΓΟΡΙΘΜΟΣ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ', 'ΤΕΛΟΣ']);
/** Μπορεί να «διορθωθεί» η άγνωστη λέξη σε εντολή/τελεστή εδώ; (Όχι αν είναι πιθανό όνομα: μετά από ΔΙΑΔΙΚΑΣΙΑ/ΚΑΛΕΣΕ/…, πριν από βέλος/αγκύλη.) */
function maySnap(out: Tok[], next: Raw | undefined, o: Out): boolean {
  const prev = out[out.length - 1];
  if (next && ((next.t === 'sym' && (next.raw === '←' || next.raw === '[' || next.raw === '<-')) || (next.t === 'word' && ['βελος', 'παιρνει', 'γινεται', 'θεση', 'γραμμη'].map(norm).includes(next.n)))) return false;
  const afterOperand = !!prev && (prev.k === 'num' || prev.k === 'id' || prev.k === 'str' || prev.k === 'val' || (prev.k === 'op' && (prev.v === ')' || prev.v === ']')) || (prev.k === 'kw' && !OPERAND_KW.has(prev.v)));
  if (o.k === 'op' || o.k === 'kw' && (o.v === 'DIV' || o.v === 'MOD')) return afterOperand;
  if (o.k === 'kw') return !prev || prev.k === 'nl' || afterOperand;
  return true;
}

const quoteStr = (s: string) => (s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s}'`);
const isOpEnd = (t?: Tok) => !!t && (t.k === 'num' || t.k === 'id' || t.k === 'str' || t.k === 'val' || (t.k === 'op' && (t.v === ')' || t.v === ']')));
const isOpStart = (t?: Tok) => !!t && (t.k === 'num' || t.k === 'id' || t.k === 'str' || t.k === 'val' || t.k === 'fn' || (t.k === 'op' && (t.v === '(' || t.v === 'ΟΧΙ' || t.v === '-')));
const op = (v: string, src = v): Tok => ({ k: 'op', v, src });
const sym = (v: string): string => ({ '<-': '←', '≤': '<=', '≥': '>=', '≠': '<>', '−': '-', '×': '*', '÷': '/' } as Record<string, string>)[v] ?? v;

// ---------- Στάδιο Α: λέξεις → tokens ----------
const distanceTo = (a: string, b: string) => distance(a, b);

function pushOut(out: Tok[], o: Out, src: string, ruleFirst: string) {
  if (o.k === 'nl') out.push({ k: 'nl', v: '', src });
  else if (o.k === 'del') out.pop();
  else if (o.k === 'skip') { /* καμία έξοδος */ }
  else if (o.k === 'mark') out.push({ k: 'mark', v: src, src, mark: o.v });
  else {
    const t: Tok = { k: o.k, v: o.v, src };
    if (o.v === 'MOD' && ruleFirst === 'υπολοιπο') t.amb = 'infix';
    if (o.v === '*' && ruleFirst === 'φορες') t.amb = 'infix';
    out.push(t);
  }
}

function stageA(raws: Raw[], notes: Note[], known: Set<string>, speech = false): Tok[] {
  const out: Tok[] = [];
  const words = raws.map((r) => (r.t === 'word' ? r.n : '\u0000'));
  let i = 0;
  while (i < raws.length) {
    const r = raws[i];
    if (r.t === 'nl') { out.push({ k: 'nl', v: '', src: '' }); i++; continue; }
    if (r.t === 'str') { out.push({ k: 'str', v: quoteStr(r.raw), src: r.raw }); i++; continue; }
    if (r.t === 'num') { out.push({ k: 'num', v: r.raw, src: r.n, ...(r.n.includes(',') ? { flag: 'info' as const, note: `«${r.n}» → ${r.raw} (δεκαδικός με τελεία)` } : {}) }); i++; continue; }
    if (r.t === 'sym') {
      if (speech && (r.raw === ',' || r.raw === ':')) { i++; continue; } // στίξη του αναγνωριστή, όχι κώδικας
      out.push(op(sym(r.raw), r.raw)); i++; continue;
    }
    if (r.n === 'η') {
      if (r.raw === 'ή' || r.raw === 'Ή') out.push({ k: 'op', v: 'Ή', src: r.raw });
      else out.push({ k: 'id', v: r.raw, src: r.raw, amb: 'eta' });
      i++; continue;
    }
    if (r.n === 'εισαγωγικα') {
      let j = i + 1;
      const parts: string[] = [];
      while (j < raws.length && !(raws[j].t === 'word' && raws[j].n === 'εισαγωγικα')) { if (raws[j].t !== 'nl') parts.push(raws[j].raw); j++; }
      if (j >= raws.length) notes.push({ level: 'check', text: 'Δεν «έκλεισαν» τα εισαγωγικά (πείτε ξανά «εισαγωγικά» στο τέλος του κειμένου).' });
      out.push({ k: 'str', v: quoteStr(parts.join(' ')), src: parts.join(' ') });
      i = j + 1; continue;
    }
    // φράσεις: μακρύτερη αντιστοίχιση, είτε ακριβής είτε «ίδιας προφοράς»
    let exact: { rule: ReturnType<typeof rulesFor>[number]; len: number } | undefined;
    for (const rule of rulesFor(r.n)) {
      if (rule.words.every((w, k) => words[i + k] === w)) { exact = { rule, len: rule.words.length }; break; }
    }
    let phonRule: { rule: ReturnType<typeof rulesForPhon>[number]; len: number } | undefined;
    if (!known.has(r.n) && r.n.length >= 3) {
      const pw0 = phon(r.raw);
      for (const rule of rulesForPhon(pw0)) {
        const len = rule.words.length;
        if (exact && len <= exact.len) break;
        if (!rule.pw.every((w, k) => raws[i + k]?.t === 'word' && phon(raws[i + k].raw) === w)) continue;
        if (!maySnap(out, raws[i + len], rule.out)) continue;
        phonRule = { rule, len };
        break;
      }
    }
    if (phonRule) {
      const { rule, len } = phonRule;
      const src = raws.slice(i, i + len).map((x) => x.raw).join(' ');
      pushOut(out, rule.out, src, rule.words[0]);
      const last = out[out.length - 1];
      if (last && last.src === src) { last.flag = 'info'; last.note = `«${src}» αναγνωρίστηκε ως «${rule.words.join(' ')}» (ίδια προφορά)`; }
      i += len;
      if (rule.out.k === 'op' && CMP.has(rule.out.v) && i < raws.length && raws[i].t === 'word' && AFTER_CMP.has(raws[i].n)) i++;
      continue;
    }
    if (exact) {
      const { rule, len } = exact;
      const o = rule.out;
      const src = raws.slice(i, i + len).map((x) => x.raw).join(' ');
      i += len;
      pushOut(out, o, src, rule.words[0]);
      if (o.k === 'op' && CMP.has(o.v) && i < raws.length && raws[i].t === 'word' && AFTER_CMP.has(raws[i].n)) i++;
      continue;
    }
    if (!known.has(r.n) && r.n.length >= 6) {
      // ασαφής αντιστοίχιση μονολεκτικής εντολής (1–2 γράμματα διαφορά), μόνο αν υπάρχει μοναδικός υποψήφιος
      const pw = phon(r.raw);
      let best: { d: number; rule: (typeof SINGLE_RULES)[number] } | undefined;
      let tie = false;
      const lim = r.n.length >= 10 ? 2 : 1;
      for (const rule of SINGLE_RULES) {
        const d = distanceTo(pw, rule.pw[0]);
        if (d > lim || !maySnap(out, raws[i + 1], rule.out)) continue;
        if (!best || d < best.d) { best = { d, rule }; tie = false; } else if (d === best.d && rule.out !== best.rule.out) tie = true;
      }
      if (best && !tie) {
        pushOut(out, best.rule.out, r.raw, best.rule.words[0]);
        const last = out[out.length - 1];
        if (last) { last.flag = 'check'; last.note = `«${r.raw}» → «${best.rule.words[0]}» (πιθανό λάθος αναγνώρισης)· ελέγξτε`; }
        i++;
        continue;
      }
    }
    if (FILLERS.has(r.n)) { i++; continue; }
    const nw = isNumberWord(r.n) ? parseNumberWords(words, i) : undefined;
    if (nw) { out.push({ k: 'num', v: String(nw.value), src: raws.slice(i, i + nw.len).map((x) => x.raw).join(' '), sp: true }); i += nw.len; continue; }
    const up = normalizeWord(r.raw);
    if (KEYWORDS.has(up)) out.push({ k: 'kw', v: up, src: r.raw });
    else out.push({ k: 'id', v: r.raw, src: r.raw });
    i++;
  }
  return out;
}

// ---------- Βοηθητικά σταδίου Β ----------
const LETTER_CLASS: Record<string, string> = {};
for (const [cls, chars] of Object.entries({ a: 'αa', v: 'βbv', g: 'γg', d: 'δd', e: 'εe', z: 'ζz', i: 'ηιiυy', th: 'θ', k: 'κk', l: 'λl', m: 'μm', n: 'νn', ks: 'ξ', o: 'οωo', p: 'πp', r: 'ρr', s: 'σςs', t: 'τt', f: 'φf', x: 'χxh', ps: 'ψ', j: 'j', c: 'c', q: 'q', w: 'w' })) {
  for (const ch of chars) LETTER_CLASS[ch] = cls;
}
const nameKey = (s: string) => (s.length === 1 ? `#${LETTER_CLASS[norm(s)] ?? norm(s)}` : phon(s.replace(/_/g, ' ')).replace(/ /g, '_'));

/** Αντιστοιχίζει ονόματα (και διαδοχικές λέξεις) σε ονόματα που υπάρχουν ήδη στον κώδικα, αν η αντιστοίχιση είναι μοναδική. */
function snapKnown(t: Tok[], names: string[]): Tok[] {
  const byKey = new Map<string, Set<string>>();
  for (const n of names) {
    const k = nameKey(n);
    (byKey.get(k) ?? byKey.set(k, new Set()).get(k)!).add(n);
  }
  const exact = new Set(names);
  const uniq = (k: string) => { const s = byKey.get(k); return s && s.size === 1 ? [...s][0] : undefined; };
  const out: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k !== 'id' || x.amb) { out.push(x); continue; }
    let done = false;
    for (const n of [3, 2]) {
      const run = t.slice(i, i + n);
      if (run.length === n && run.every((y) => y.k === 'id' && !y.amb)) {
        const name = uniq(nameKey(run.map((y) => y.v).join('_')));
        if (name) { out.push({ k: 'id', v: name, src: run.map((y) => y.src).join(' '), flag: 'info', note: `«${run.map((y) => y.src).join(' ')}» → ${name}` }); i += n - 1; done = true; break; }
      }
    }
    if (done) continue;
    if (exact.has(x.v)) { out.push(x); continue; }
    const name = uniq(nameKey(x.v));
    if (name && name !== x.v) { out.push({ ...x, v: name, flag: x.flag ?? 'info', note: `«${x.src}» → ${name} (όνομα του κώδικα)` }); continue; }
    out.push(x);
  }
  return out;
}

/** Τέλος της ομάδας αγκυλών που ξεκινά στο `a` ('[') ή -1. */
function groupEnd(t: Tok[], a: number): number {
  let d = 0;
  for (let e = a; e < t.length; e++) {
    if (t[e].k === 'op' && t[e].v === '[') d++;
    else if (t[e].k === 'op' && t[e].v === ']') { d--; if (!d) return e; }
    else if (t[e].k === 'nl' || (t[e].k === 'kw' && LS.has(t[e].v))) return -1;
  }
  return -1;
}

function autoCloseBrackets(t: Tok[]): Tok[] {
  const out = [...t];
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    if (!(x.k === 'op' && x.v === '[' && norm(x.src) === 'αγκυλη' && out[i - 1]?.k === 'id')) continue;
    if (groupEnd(out, i) >= 0) continue;
    let e = i + 1;
    const atom = () => {
      if (!(out[e]?.k === 'id' || out[e]?.k === 'num')) return false;
      e++;
      // «± αριθμός» ανήκει στον δείκτη μόνο αν ακολουθεί εκχώρηση (στόχος, π.χ. Α[j - 1] ←)
      if (out[e]?.k === 'op' && (out[e].v === '+' || out[e].v === '-') && out[e + 1]?.k === 'num' && out[e + 2]?.k === 'op' && out[e + 2].v === '←') e += 2;
      return true;
    };
    if (!atom()) continue;
    if (out[e]?.k === 'op' && out[e].v === ',' && (out[e + 1]?.k === 'id' || out[e + 1]?.k === 'num')) { e++; atom(); }
    out.splice(e, 0, { k: 'op', v: ']', src: '' });
  }
  return out;
}

const PREP = new Set(['στο', 'στη', 'στην', 'στον', 'σε', 'στα', 'στις'].map(norm));
/** Τέλος απλής μεταβλητής ή στοιχείου πίνακα που ξεκινά στο `a` (αποκλειστικό) ή -1. */
function lvalueEnd(t: Tok[], a: number): number {
  if (t[a]?.k !== 'id') return -1;
  if (t[a + 1]?.k === 'op' && t[a + 1].v === '[') { const e = groupEnd(t, a + 1); return e < 0 ? -1 : e + 1; }
  return a + 1;
}
function putAssign(t: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (!(x.k === 'mark' && x.mark === 'put')) { out.push(x); continue; }
    let e = i + 1;
    while (e < t.length && !(t[e].k === 'nl' || (t[e].k === 'kw' && LS.has(t[e].v)) || (t[e].k === 'mark' && t[e].mark === 'put') || (e > i + 1 && isAssignStart(t, e)))) e++;
    const S = t.slice(i + 1, e);
    const isPrep = (y?: Tok) => !!y && y.k === 'id' && PREP.has(norm(y.src));
    const isValueWord = (y?: Tok) => !!y && y.k === 'id' && ['τιμη', 'τιμη το', 'αριθμο'].includes(norm(y.src));
    let X: Tok[] | undefined, Y: Tok[] | undefined;
    if (isPrep(S[0])) {
      const xe = lvalueEnd(S, 1);
      if (xe > 0) { X = S.slice(1, xe); Y = S.slice(xe); }
    } else {
      for (let p = S.length - 2; p >= 1; p--) {
        if (isPrep(S[p]) && lvalueEnd(S, p + 1) === S.length) { Y = S.slice(0, p); X = S.slice(p + 1); break; }
      }
      if (!X) {
        const xe = lvalueEnd(S, 0);
        if (xe > 0) { X = S.slice(0, xe); Y = S.slice(xe); if (Y[0]?.k === 'op' && (Y[0].v === '=' || Y[0].v === '←')) Y = Y.slice(1); }
      }
    }
    while (Y && (isValueWord(Y[0]) || (Y[0]?.k === 'id' && norm(Y[0].src) === 'με'))) Y = Y.slice(1);
    if (!X || !Y || !Y.length) { out.push({ k: 'id', v: x.src, src: x.src, flag: 'check', note: `Δεν κατάλαβα το «${x.src} …»· πείτε π.χ. «βάλε στο σ το μηδέν» ή «σ βέλος μηδέν».` }); continue; }
    X[0] = { ...X[0], flag: 'info', note: `«${x.src} …» → εκχώρηση ${X.map((y) => y.v).join('')} ← …` };
    out.push(...X, { k: 'op', v: '←', src: x.src }, ...Y);
    i = e - 1;
  }
  return out;
}

function dataLists(t: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    out.push(x);
    if (!(x.k === 'kw' && (x.v === 'ΔΕΔΟΜΕΝΑ' || x.v === 'ΑΠΟΤΕΛΕΣΜΑΤΑ'))) continue;
    if (t[i + 1]?.k === 'op' && t[i + 1].v === '/') continue; // γράφτηκε ήδη με //
    let e = i + 1;
    while (e < t.length && !(t[e].k === 'nl' || (t[e].k === 'kw' && LS.has(t[e].v)) || isAssignStart(t, e))) e++;
    out.push({ k: 'op', v: '//', src: '' }, ...t.slice(i + 1, e), { k: 'op', v: '//', src: '' });
    i = e - 1;
  }
  return out;
}

const BOUNDARY_KW = new Set([...END_AFTER, 'ΕΠΑΝΑΛΑΒΕ']);
/** «στο σ εκχωρείται η τιμή 0» → σ ← 0 (η πρόθεση πριν από τον στόχο παραλείπεται). */
function dropPrep(t: Tok[]): Tok[] {
  const out = [...t];
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    if (!(x.k === 'id' && PREP.has(norm(x.src)))) continue;
    const e = lvalueEnd(out, i + 1);
    if (e > 0 && out[e]?.k === 'op' && out[e].v === '←') { out.splice(i, 1); }
  }
  return out;
}
function joinTargets(t: Tok[]): Tok[] {
  const out = [...t];
  for (let i = 0; i < out.length; i++) {
    if (!(out[i].k === 'op' && out[i].v === '←')) continue;
    let s = i;
    while (s > 0 && out[s - 1].k === 'id' && !out[s - 1].amb) s--;
    const n = i - s;
    if (n < 2 || n > 3) continue;
    const before = out[s - 1];
    const boundary = !before || before.k === 'nl' || (before.k === 'kw' && BOUNDARY_KW.has(before.v)) || isOpEnd(before);
    if (!boundary || out.slice(s, i).some((y) => y.v.length < 3)) continue;
    const name = out.slice(s, i).map((y) => y.v).join('_');
    out.splice(s, n, { k: 'id', v: name, src: out.slice(s, i).map((y) => y.src).join(' '), flag: 'info', note: `όνομα «${name}»` });
    i = s + 1;
  }
  return out;
}

// ---------- Στάδιο Β: διορθώσεις επιπέδου έκφρασης ----------
function stageB(toks: Tok[], notes: Note[], opts: ConvertOptions = {}): Tok[] {
  let t = toks;

  // Β1. Γράμματα: «λατινικό <όνομα>» και ονόματα ελληνικών γραμμάτων
  const b1: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k === 'mark' && x.mark === 'latin') {
      const nx = t[i + 1];
      if (nx && nx.k === 'id') {
        const key = norm(nx.src);
        const letter = LATIN_LETTERS[key] ?? (/^[a-z]$/i.test(nx.src) ? nx.src.toLowerCase() : undefined);
        if (letter) { b1.push({ k: 'id', v: letter, src: `${x.src} ${nx.src}`, flag: 'info', note: `«${x.src} ${nx.src}» → ${letter}` }); i++; continue; }
        notes.push({ level: 'check', text: `Δεν αναγνωρίστηκε λατινικό γράμμα για «${nx.src}»· γράψτε το χειροκίνητα.` });
      }
      continue;
    }
    const prevB = b1[b1.length - 1];
    const namePos = !isOpEnd(prevB) && !(prevB?.k === 'mark' && prevB.mark === 'put');
    if (x.k === 'id' && !x.amb && namePos && norm(x.src) in LATIN_COMMON) {
      const l = LATIN_COMMON[norm(x.src)];
      b1.push({ ...x, v: l, flag: 'info', note: `«${x.src}» → ${l}` });
      continue;
    }
    if (x.k === 'id' && !x.amb && namePos && norm(x.src) === 'σε' && (t[i + 1]?.k === 'op' && (t[i + 1].v === '←' || CMP.has(t[i + 1].v) || ['+', '-', '*', '/'].includes(t[i + 1].v)) || !t[i + 1] || t[i + 1].k === 'nl' || (t[i + 1].k === 'kw' && LS.has(t[i + 1].v)))) {
      b1.push({ ...x, v: 'σ', flag: 'check', note: '«σε» → σ (όνομα μεταβλητής)' });
      continue;
    }
    if (x.k === 'id' && !x.amb && x.src.length > 1 && norm(x.src) in GREEK_LETTERS) {
      const l = GREEK_LETTERS[norm(x.src)];
      b1.push({ ...x, v: l, flag: 'check', note: `«${x.src}» → ${l} (όνομα γράμματος)` });
      continue;
    }
    b1.push(x);
  }
  t = b1;

  // Β2. «κάτω παύλα»: μέσος κάτω παύλα όρος → μέσος_όρος
  const b2: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k === 'mark' && x.mark === 'under' && b2.length && b2[b2.length - 1].k === 'id' && t[i + 1]?.k === 'id') {
      const prev = b2[b2.length - 1];
      prev.v = `${prev.v}_${t[i + 1].v}`;
      prev.src = `${prev.src} ${x.src} ${t[i + 1].src}`;
      i++; continue;
    }
    b2.push(x);
  }
  t = b2;

  // Β2β. «Κούμπωμα» σε ονόματα που υπάρχουν ήδη στον κώδικα
  if (opts.names?.length) t = snapKnown(t, opts.names);

  // Β3. Δεκαδικοί
  const b3: Tok[] = [];
  let list = false;
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k === 'kw') list = LISTKW.has(x.v) ? true : LS.has(x.v) ? false : list;
    if (x.k === 'op' && x.v === '←') list = false;
    if (x.k === 'op' && (x.v === '(' || x.v === '[')) depth++;
    if (x.k === 'op' && (x.v === ')' || x.v === ']')) depth = Math.max(0, depth - 1);
    const prev = b3[b3.length - 1];
    const dec = x.k === 'mark' && (x.mark === 'decimal' || x.mark === 'dot');
    const comma = x.k === 'op' && x.v === ',' && norm(x.src) === 'κομμα' && !list && depth === 0;
    if ((dec || comma) && prev?.k === 'num' && t[i + 1]?.k === 'num' && !prev.v.includes('.')) {
      let frac = t[i + 1].v;
      let j = i + 1;
      if (t[j].sp && frac.length === 1) {
        while (t[j + 1]?.k === 'num' && t[j + 1].sp && t[j + 1].v.length === 1 && t[j].v.length === 1) { frac += t[j + 1].v; j++; }
      }
      prev.v = `${prev.v}.${frac}`;
      prev.src = `${prev.src} ${x.src} ${t.slice(i + 1, j + 1).map((y) => y.src).join(' ')}`;
      prev.flag = 'info'; prev.note = `δεκαδικός: ${prev.v}`;
      i = j; continue;
    }
    b3.push(x);
  }
  t = b3.map((x) => (x.k === 'mark' && (x.mark === 'dot' || x.mark === 'decimal') ? { k: 'nl', v: '', src: x.src } : x));

  // Β4. Αμφίσημες λέξεις (ή/η, υπόλοιπο, φορές)
  const b4: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    const prev = b4[b4.length - 1];
    const next = t[i + 1];
    if (x.amb === 'eta') {
      if (isOpEnd(prev) && isOpStart(next)) b4.push({ k: 'op', v: 'Ή', src: x.src, flag: 'check', note: '«η» → Ή (λογικό «ή»)· αν εννοείτε άρθρο, διαγράψτε το' });
      continue; // αλλιώς: άρθρο, παραλείπεται
    }
    if (x.amb === 'infix') {
      if (isOpEnd(prev) && isOpStart(next)) { b4.push({ ...x, amb: undefined }); continue; }
      b4.push({ k: 'id', v: x.src, src: x.src });
      continue;
    }
    b4.push(x);
  }
  t = b4;

  // Β5. Μοναδιαίο πρόσημο
  t.forEach((x, i) => { if (x.k === 'op' && x.v === '-' && !isOpEnd(t[i - 1])) x.u = true; });

  // Β5β. «βήμα» μόνο του: ΜΕ_ΒΗΜΑ μέσα σε ΓΙΑ … ΜΕΧΡΙ …, αλλιώς όνομα
  t = t.map((x, i) => {
    if (!(x.k === 'mark' && x.mark === 'step')) return x;
    let hasTo = false;
    for (let j = i - 1; j >= 0; j--) {
      const y = t[j];
      if (y.k === 'nl') break;
      if (y.k === 'kw' && y.v === 'ΜΕΧΡΙ') hasTo = true;
      if (y.k === 'kw' && LS.has(y.v)) return y.v === 'ΓΙΑ' && hasTo ? { k: 'kw', v: 'ΜΕ_ΒΗΜΑ', src: x.src } : { k: 'id', v: x.src, src: x.src };
    }
    return { k: 'id', v: x.src, src: x.src };
  });

  // Β6. Πίνακες: «πίνακας Α 10 θέσεων», «Α θέση ι», «Π γραμμή ι στήλη ζ»
  const atomEnd = (a: number): number => {
    // επιστρέφει το τέλος (εξαιρετικά) ατόμου/απλής πρόσθεσης στη θέση a ή -1
    const x = t[a];
    if (!x || !(x.k === 'num' || x.k === 'id')) return -1;
    let e = a + 1;
    const o = t[e];
    if (o && o.k === 'op' && (o.v === '+' || o.v === '-') && t[e + 1]?.k === 'num') e += 2;
    return e;
  };
  const b6: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    const dimOk = (a: number, needItems: boolean) => t[a]?.k === 'num' || (t[a]?.k === 'id' && needItems);
    if (x.k === 'mark' && x.mark === 'array' && t[i + 1]?.k === 'id' && dimOk(i + 2, false) || (x.k === 'mark' && x.mark === 'array' && t[i + 1]?.k === 'id' && t[i + 2]?.k === 'id' && t[i + 3]?.k === 'mark' && t[i + 3].mark === 'items')) {
      let j = i + 3;
      const dims = [t[i + 2].v];
      if (t[j]?.k === 'op' && t[j].v === '*' && (t[j + 1]?.k === 'num' || t[j + 1]?.k === 'id')) { dims.push(t[j + 1].v); j += 2; }
      if (t[j]?.k === 'mark' && t[j].mark === 'items') j++;
      const dimTok = (v: string): Tok => (/^\d+$/.test(v) ? { k: 'num', v, src: '' } : { k: 'id', v, src: v });
      b6.push({ ...t[i + 1], flag: 'info', note: `πίνακας ${t[i + 1].v}[${dims.join(', ')}]` }, op('['), dimTok(dims[0]));
      if (dims[1]) b6.push(op(','), dimTok(dims[1]));
      b6.push(op(']'));
      i = j - 1; continue;
    }
    const prev = b6[b6.length - 1];
    if (x.k === 'mark' && x.mark === 'pos' && prev?.k === 'id') {
      const e = atomEnd(i + 1);
      if (e > 0) { b6.push(op('['), ...t.slice(i + 1, e), op(']')); prev.flag = 'info'; prev.note = `«${prev.src} θέση …» → ${prev.v}[…]`; i = e - 1; continue; }
    }
    if (x.k === 'mark' && x.mark === 'row' && prev?.k === 'id') {
      const e1 = atomEnd(i + 1);
      if (e1 > 0 && t[e1]?.k === 'mark' && t[e1].mark === 'col') {
        const e2 = atomEnd(e1 + 1);
        if (e2 > 0) { b6.push(op('['), ...t.slice(i + 1, e1), op(','), ...t.slice(e1 + 1, e2), op(']')); prev.flag = 'info'; prev.note = `«${prev.src} γραμμή … στήλη …» → ${prev.v}[…, …]`; i = e2 - 1; continue; }
      }
    }
    if (x.k === 'mark' && (x.mark === 'pos' || x.mark === 'row' || x.mark === 'col' || x.mark === 'items' || x.mark === 'array')) { b6.push({ k: 'id', v: x.src, src: x.src }); continue; }
    b6.push(x);
  }
  t = b6;

  // Β6β. «Α αγκύλη i» χωρίς «κλείνει αγκύλη» → Α[i]
  t = autoCloseBrackets(t);

  // Β7. «τετραγωνική ρίζα του χ» → Τ_Ρ(χ)
  const b7: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    b7.push(x);
    if (x.k === 'fn' && t[i + 1]?.k === 'id' && (norm(t[i + 1].src) === 'του' || norm(t[i + 1].src) === 'της')) {
      let e = i + 2;
      if (t[e]?.k === 'num' || t[e]?.k === 'id') {
        e++;
        if (t[e]?.k === 'op' && t[e].v === '[') { let d = 0; while (e < t.length) { if (t[e].v === '[') d++; if (t[e].v === ']') { d--; if (!d) { e++; break; } } e++; } }
        b7.push(op('('), ...t.slice(i + 2, e), op(')'));
        i = e - 1;
      } else i++; // παραλείπεται το «του»
    }
  }
  t = b7;

  // Β8. «με παραμέτρους/ορίσματα» και «επιστρέφει»
  const b8: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k === 'mark' && (x.mark === 'params' || x.mark === 'args')) {
      b8.push(op('('));
      let j = i + 1;
      const names = x.mark === 'params';
      let prevEnd = false;
      while (j < t.length && !(t[j].k === 'nl' || (t[j].k === 'kw' && LS.has(t[j].v)) || (t[j].k === 'mark' && t[j].mark === 'returns') || isAssignStart(t, j))) {
        if (names && prevEnd && t[j].k === 'id') b8.push(op(','));
        b8.push(t[j]);
        prevEnd = t[j].k === 'id';
        j++;
      }
      b8.push(op(')'));
      i = j - 1; continue;
    }
    if (x.k === 'mark' && x.mark === 'returns') { b8.push(op(':')); continue; }
    b8.push(x);
  }
  t = b8;

  // Β8β. «βάλε στο Χ (την τιμή) Υ» / «βάλε Υ στο Χ» → Χ ← Υ
  t = putAssign(t);

  // Β8γ. ΔΕΔΟΜΕΝΑ // α, β // και ΑΠΟΤΕΛΕΣΜΑΤΑ // … //
  t = dataLists(t);

  // Β8δ. Όνομα πολλών λέξεων πριν από «←» (π.χ. «μέσος όρος βέλος …») → μέσος_όρος
  t = dropPrep(t);
  t = joinTargets(t);

  // Β9. Δηλώσεις: ΑΚΕΡΑΙΕΣ: α, β, Π[3, 4]
  const b9: Tok[] = [];
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    b9.push(x);
    if (x.k === 'kw' && DECL.has(x.v)) {
      if (!(t[i + 1]?.k === 'op' && t[i + 1].v === ':')) b9.push(op(':'));
      else { b9.push(t[i + 1]); i++; }
      let j = i + 1;
      let itemEnd = false;
      while (j < t.length && !(t[j].k === 'nl' || (t[j].k === 'kw' && LS.has(t[j].v)))) {
        const y = t[j];
        if (y.k === 'id' && itemEnd) b9.push(op(','));
        b9.push(y);
        itemEnd = y.k === 'id' || (y.k === 'op' && y.v === ']');
        if (y.k === 'op' && y.v === ',') itemEnd = false;
        if (y.k === 'id' && t[j + 1]?.k === 'op' && t[j + 1].v === '[') itemEnd = false;
        j++;
      }
      i = j - 1;
    }
  }
  // Β10. Κόμματα ανάμεσα σε διαδοχικές τιμές/μεταβλητές (λίστες ΓΡΑΨΕ/ΔΙΑΒΑΣΕ και ορίσματα)
  const b10: Tok[] = [];
  let inList = false;
  let d = 0;
  let added = false;
  for (let i = 0; i < b9.length; i++) {
    const x = b9[i];
    if (x.k === 'kw') inList = LISTKW.has(x.v) && !DECL.has(x.v) && x.v !== 'ΚΑΛΕΣΕ';
    if (x.k === 'op' && x.v === '←') inList = false;
    if (x.k === 'op' && (x.v === '(' || x.v === '[')) d++;
    if (x.k === 'op' && (x.v === ')' || x.v === ']')) d = Math.max(0, d - 1);
    const prev = b10[b10.length - 1];
    const startsOperand = x.k === 'id' || x.k === 'num' || x.k === 'str' || x.k === 'val' || x.k === 'fn' || (x.k === 'op' && x.v === 'ΟΧΙ');
    if ((inList || d > 0) && isOpEnd(prev) && startsOperand && !isAssignStart(b9, i)) {
      b10.push(op(','));
      added = true;
    }
    b10.push(x);
  }
  if (added) notes.push({ level: 'info', text: 'Προστέθηκαν κόμματα ανάμεσα σε διαδοχικές τιμές/μεταβλητές.' });
  return b10;
}

/** Ξεκινά εκχώρηση στη θέση `p`; (όνομα ← … ή όνομα[…] ← …) */
function isAssignStart(t: Tok[], p: number): boolean {
  if (t[p]?.k !== 'id') return false;
  if (t[p + 1]?.k === 'op' && t[p + 1].v === '←') return true;
  if (t[p + 1]?.k === 'op' && t[p + 1].v === '[') {
    let d = 0, e = p + 1;
    for (; e < t.length; e++) { if (t[e].v === '[' && t[e].k === 'op') d++; else if (t[e].v === ']' && t[e].k === 'op') { d--; if (!d) break; } }
    return t[e + 1]?.k === 'op' && t[e + 1].v === '←';
  }
  return false;
}

// ---------- Στάδιο Γ: διαχωρισμός σε γραμμές ----------
function stageC(toks: Tok[], algorithm?: string): Tok[][] {
  let algName = algorithm;
  const lines: Tok[][] = [];
  let cur: Tok[] = [];
  const flush = () => { if (cur.length) lines.push(cur); cur = []; };
  let inConst = false;
  for (let i = 0; i < toks.length; i++) {
    const x = toks[i];
    if (x.k === 'nl') { flush(); continue; }
    if (x.k === 'kw' && x.v === 'ΣΤΑΘΕΡΕΣ') inConst = true;
    if (x.k === 'kw' && (x.v === 'ΜΕΤΑΒΛΗΤΕΣ' || x.v === 'ΑΡΧΗ')) inConst = false;
    // νέα γραμμή πριν από λέξη-κλειδί αρχής εντολής
    if (x.k === 'kw' && LS.has(x.v)) {
      if (x.v === 'ΑΛΛΙΩΣ' && cur.length === 1 && cur[0].v === 'ΠΕΡΙΠΤΩΣΗ') { cur.push(x); flush(); continue; }
      if (x.v === 'ΑΝ' && cur.length === 1 && cur[0].v === 'ΑΛΛΙΩΣ') { /* σπάνιο: «αλλιώς» «αν» χωριστά */ cur = [{ ...cur[0], v: 'ΑΛΛΙΩΣ_ΑΝ' }]; continue; }
      flush();
    } else if (x.k === 'kw' && x.v === 'ΕΠΑΝΑΛΑΒΕ' && !(cur.length && cur[0].v === 'ΟΣΟ')) {
      flush();
    } else if (isAssignStart(toks, i) && cur.length) {
      flush();
    } else if (inConst && x.k === 'id' && toks[i + 1]?.k === 'op' && toks[i + 1].v === '=' && cur.length) {
      flush();
    }
    cur.push(x);
    if (x.k === 'kw' && END_AFTER.has(x.v)) flush();
    else if (x.k === 'kw' && x.v === 'ΕΠΑΝΑΛΑΒΕ') flush();
    // ΤΕΛΟΣ <όνομα>, ΠΡΟΓΡΑΜΜΑ <όνομα>, ΑΛΓΟΡΙΘΜΟΣ <όνομα>
    if (x.k === 'kw' && (x.v === 'ΤΕΛΟΣ' || x.v === 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ' || x.v === 'ΠΡΟΓΡΑΜΜΑ' || x.v === 'ΑΛΓΟΡΙΘΜΟΣ')) {
      const nx = toks[i + 1];
      if (nx?.k === 'id' && !isAssignStart(toks, i + 1)) { cur.push(nx); i++; if (x.v === 'ΑΛΓΟΡΙΘΜΟΣ') algName = nx.v; }
      else if (x.v === 'ΤΕΛΟΣ' && algName) cur.push({ k: 'id', v: algName, src: '', flag: 'info', note: `«τέλος» → ΤΕΛΟΣ ${algName} (όνομα του αλγορίθμου)` });
      flush();
    }
  }
  flush();
  // Συμπλήρωση ΤΟΤΕ / ΕΠΑΝΑΛΑΒΕ όταν η κεφαλίδα έχει ολοκληρωθεί (ακολουθεί άλλη εντολή) αλλά η λέξη δεν ειπώθηκε.
  lines.forEach((l, li) => {
    if (li === lines.length - 1 || l.length < 2) return;
    const f = l[0], last = l[l.length - 1];
    const need = f.k === 'kw' && (f.v === 'ΑΝ' || f.v === 'ΑΛΛΙΩΣ_ΑΝ') ? 'ΤΟΤΕ' : f.k === 'kw' && f.v === 'ΟΣΟ' ? 'ΕΠΑΝΑΛΑΒΕ' : '';
    if (need && !(last.k === 'kw' && last.v === need)) l.push({ k: 'kw', v: need, src: '', flag: 'check', note: `Προστέθηκε «${need}» στο τέλος της γραμμής ${li + 1} (δεν ειπώθηκε).` });
  });
  return lines;
}

// ---------- Απόδοση ----------
export function renderLine(line: Tok[]): string {
  let s = '';
  line.forEach((t, i) => {
    const prev = line[i - 1];
    let text = t.v;
    if (t.k === 'op' && t.v === 'ΟΧΙ') text = 'ΟΧΙ';
    let space = i > 0;
    if (t.k === 'op' && (t.v === ',' || t.v === ')' || t.v === ']' || t.v === ':')) space = false;
    if (prev && prev.k === 'op' && (prev.v === '(' || prev.v === '[')) space = false;
    if (prev && prev.k === 'op' && prev.v === '-' && prev.u) space = false;
    if (t.k === 'op' && (t.v === '(' || t.v === '[') && prev && (prev.k === 'id' || prev.k === 'fn' || (prev.k === 'op' && (prev.v === ']' || prev.v === ')')))) space = false;
    if (t.k === 'op' && t.v === '-' && t.u) space = i > 0 && !(prev.k === 'op' && (prev.v === '(' || prev.v === '['));
    if (prev && prev.k === 'op' && prev.v === ':' ) space = true;
    s += (space ? ' ' : '') + text;
  });
  return s;
}

const OPEN: Record<string, string> = { 'ΑΝ': 'ΤΕΛΟΣ_ΑΝ', 'ΓΙΑ': 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΟΣΟ': 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ': 'ΜΕΧΡΙΣ_ΟΤΟΥ', 'ΕΠΙΛΕΞΕ': 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', 'ΠΡΟΓΡΑΜΜΑ': 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΔΙΑΔΙΚΑΣΙΑ': 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΣΥΝΑΡΤΗΣΗ': 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', 'ΑΛΓΟΡΙΘΜΟΣ': 'ΤΕΛΟΣ' };
const CLOSERS = new Set(Object.values(OPEN));

function review(lines: Tok[][], toks: Tok[], notes: Note[], known: Set<string>) {
  // σημειώσεις για tokens με επισήμανση
  for (const t of toks) if (t.flag && t.note) notes.push({ level: t.flag, text: t.note });
  for (const l of lines) for (const t of l) if (t.flag && t.note && !toks.includes(t)) notes.push({ level: t.flag, text: t.note });
  // λέξεις που μοιάζουν με λέξεις-κλειδιά
  const count = new Map<string, number>();
  for (const t of toks) if (t.k === 'id') count.set(norm(t.src), (count.get(norm(t.src)) ?? 0) + 1);
  const seen = new Set<string>();
  for (const t of toks) {
    if (t.k !== 'id' || t.flag || t.src.length < 5) continue;
    const n = norm(t.src);
    if (seen.has(n) || (count.get(n) ?? 0) > 1 || known.has(n)) continue;
    seen.add(n);
    const lim = n.length >= 8 ? 2 : 1;
    for (const [w, kwv] of KEYWORD_WORDS) {
      const d = distance(n, w);
      if (d > 0 && d <= lim) { notes.push({ level: 'check', text: `«${t.src}» μοιάζει με «${kwv}» — αναγνωρίστηκε ως όνομα μεταβλητής. Αν εννοούσατε την εντολή, διορθώστε το.` }); break; }
    }
  }
  // ισορροπία μπλοκ και παρενθέσεων
  const stack: [string, number][] = [];
  lines.forEach((l, li) => {
    const f = l[0]?.k === 'kw' ? l[0].v : '';
    if (f === 'ΑΛΛΙΩΣ_ΑΝ' || f === 'ΑΛΛΙΩΣ' || f === 'ΠΕΡΙΠΤΩΣΗ') { /* συνέχεια μπλοκ */ }
    else if (f in OPEN) stack.push([OPEN[f], li + 1]);
    else if (CLOSERS.has(f)) { const top = stack[stack.length - 1]; if (top && top[0] === f) stack.pop(); }
    const open = l.filter((t) => t.k === 'op' && (t.v === '(' || t.v === '[')).length;
    const close = l.filter((t) => t.k === 'op' && (t.v === ')' || t.v === ']')).length;
    if (open !== close) notes.push({ level: 'check', text: `Γραμμή ${li + 1}: δεν ταιριάζουν οι παρενθέσεις/αγκύλες.`, line: li + 1 });
  });
  for (const [closer, ln] of stack) notes.push({ level: 'info', text: `Η γραμμή ${ln} ανοίγει μπλοκ που δεν έχει κλείσει ακόμη (${closer}). Συνεχίστε την υπαγόρευση ή προσθέστε το χειροκίνητα.`, line: ln });
  if (lines.some((l) => l[0]?.v === 'ΤΕΛΟΣ' && l.length === 1)) notes.push({ level: 'check', text: 'Το «ΤΕΛΟΣ» του αλγορίθμου θέλει όνομα (π.χ. «τέλος αλγορίθμου μέσος_όρος»).' });
}

export function convertDictation(text: string, opts: ConvertOptions = {}): Conversion {
  const notes: Note[] = [];
  const known = opts.known ?? new Set<string>();
  const raws = tokenizeRaw(text);
  const toks = stageB(stageA(raws, notes, known, opts.speech), notes, opts);
  const lines = stageC(toks, opts.algorithm);
  review(lines, toks, notes, known);
  return { tokens: toks, lines: lines.map(renderLine), notes };
}

/** Αριθμός λέξεων του κειμένου που αναγνωρίζονται ως εντολές/τελεστές/αριθμοί (για επιλογή της καλύτερης εναλλακτικής του αναγνωριστή). */
export function scoreText(text: string, known: Set<string> = new Set()): number {
  const notes: Note[] = [];
  const raws = tokenizeRaw(text).filter((r) => r.t !== 'nl');
  if (!raws.length) return 0;
  const toks = stageA(raws, notes, known);
  let good = 0, bad = 0;
  for (const t of toks) {
    if (t.k === 'id') { if (known.has(norm(t.src)) || t.src.length <= 2) good += 0.5; else bad += 1; }
    else if (t.k === 'str') good += 0.5;
    else good += t.flag === 'check' ? 0.5 : 1;
  }
  return (good - bad * 0.6) / Math.max(1, raws.length);
}

/** Επιλέγει την εναλλακτική του αναγνωριστή που μοιάζει περισσότερο με πρόγραμμα ΑΕΠΠ· ισοβαθμία → αυτή που έδωσε ο αναγνωριστής πρώτη. */
export function pickBest(alts: { t: string; c: number }[], known: Set<string> = new Set()): { t: string; c: number; i: number } {
  let best = { ...alts[0], i: 0 };
  let bestScore = -Infinity;
  alts.forEach((a, i) => {
    const sc = scoreText(a.t, known) + (i === 0 ? 0.08 : 0) + a.c * 0.1;
    if (sc > bestScore + 1e-9) { bestScore = sc; best = { ...a, i }; }
  });
  return best;
}
