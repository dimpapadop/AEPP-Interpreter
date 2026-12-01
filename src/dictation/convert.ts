import { FILLERS, GREEK_LETTERS, KEYWORD_WORDS, LATIN_LETTERS, rulesFor, type MarkName } from './lexicon';
import { isNumberWord, parseNumberWords } from './numbers';
import { KEYWORDS, normalizeWord } from '../engine/lexer';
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

const LS = new Set([
  'ΠΡΟΓΡΑΜΜΑ', 'ΑΛΓΟΡΙΘΜΟΣ', 'ΤΕΛΟΣ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΤΕΛΟΣ_ΑΝ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ',
  'ΣΤΑΘΕΡΕΣ', 'ΜΕΤΑΒΛΗΤΕΣ', 'ΑΡΧΗ', 'ΑΝ', 'ΑΛΛΙΩΣ', 'ΑΛΛΙΩΣ_ΑΝ', 'ΓΙΑ', 'ΟΣΟ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ', 'ΜΕΧΡΙΣ_ΟΤΟΥ', 'ΕΠΙΛΕΞΕ', 'ΠΕΡΙΠΤΩΣΗ',
  'ΔΙΑΒΑΣΕ', 'ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ', 'ΚΑΛΕΣΕ', 'ΔΙΑΔΙΚΑΣΙΑ', 'ΣΥΝΑΡΤΗΣΗ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ', 'ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ',
]);
const DECL = new Set(['ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ']);
const LISTKW = new Set(['ΔΙΑΒΑΣΕ', 'ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ', 'ΚΑΛΕΣΕ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ', ...DECL]);
const CMP = new Set(['<', '<=', '>', '>=', '<>', '=']);
const AFTER_CMP = new Set(['απο', 'του', 'της', 'με', 'προς', 'των']);
const END_AFTER = new Set(['ΤΟΤΕ', 'ΑΡΧΗ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΑΝ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', 'ΑΛΛΙΩΣ', 'ΣΤΑΘΕΡΕΣ', 'ΜΕΤΑΒΛΗΤΕΣ']);

const quoteStr = (s: string) => (s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s}'`);
const isOpEnd = (t?: Tok) => !!t && (t.k === 'num' || t.k === 'id' || t.k === 'str' || t.k === 'val' || (t.k === 'op' && (t.v === ')' || t.v === ']')));
const isOpStart = (t?: Tok) => !!t && (t.k === 'num' || t.k === 'id' || t.k === 'str' || t.k === 'val' || t.k === 'fn' || (t.k === 'op' && (t.v === '(' || t.v === 'ΟΧΙ' || t.v === '-')));
const op = (v: string, src = v): Tok => ({ k: 'op', v, src });
const sym = (v: string): string => ({ '<-': '←', '≤': '<=', '≥': '>=', '≠': '<>', '−': '-', '×': '*', '÷': '/' } as Record<string, string>)[v] ?? v;

// ---------- Στάδιο Α: λέξεις → tokens ----------
function stageA(raws: Raw[], notes: Note[]): Tok[] {
  const out: Tok[] = [];
  const words = raws.map((r) => (r.t === 'word' ? r.n : '\u0000'));
  let i = 0;
  while (i < raws.length) {
    const r = raws[i];
    if (r.t === 'nl') { out.push({ k: 'nl', v: '', src: '' }); i++; continue; }
    if (r.t === 'str') { out.push({ k: 'str', v: quoteStr(r.raw), src: r.raw }); i++; continue; }
    if (r.t === 'num') { out.push({ k: 'num', v: r.raw, src: r.n, ...(r.n.includes(',') ? { flag: 'info' as const, note: `«${r.n}» → ${r.raw} (δεκαδικός με τελεία)` } : {}) }); i++; continue; }
    if (r.t === 'sym') { out.push(op(sym(r.raw), r.raw)); i++; continue; }
    if (FILLERS.has(r.n)) { i++; continue; }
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
    // φράσεις (μακρύτερη πρώτη)
    let matched = false;
    for (const rule of rulesFor(r.n)) {
      const len = rule.words.length;
      if (rule.words.every((w, k) => words[i + k] === w)) {
        const o = rule.out;
        const src = raws.slice(i, i + len).map((x) => x.raw).join(' ');
        i += len;
        if (o.k === 'nl') out.push({ k: 'nl', v: '', src });
        else if (o.k === 'del') out.pop();
        else if (o.k === 'skip') { /* καμία έξοδος */ }
        else if (o.k === 'mark') out.push({ k: 'mark', v: src, src, mark: o.v });
        else {
          const t: Tok = { k: o.k, v: o.v, src };
          if (o.v === 'MOD' && rule.words[0] === 'υπολοιπο') t.amb = 'infix';
          if (o.v === '*' && rule.words[0] === 'φορες') t.amb = 'infix';
          out.push(t);
          if (o.k === 'op' && CMP.has(o.v) && i < raws.length && raws[i].t === 'word' && AFTER_CMP.has(raws[i].n)) i++;
        }
        matched = true;
        break;
      }
    }
    if (matched) continue;
    const nw = isNumberWord(r.n) ? parseNumberWords(words, i) : undefined;
    if (nw) { out.push({ k: 'num', v: String(nw.value), src: raws.slice(i, i + nw.len).map((x) => x.raw).join(' '), sp: true }); i += nw.len; continue; }
    const up = normalizeWord(r.raw);
    if (KEYWORDS.has(up)) out.push({ k: 'kw', v: up, src: r.raw });
    else out.push({ k: 'id', v: r.raw, src: r.raw });
    i++;
  }
  return out;
}

// ---------- Στάδιο Β: διορθώσεις επιπέδου έκφρασης ----------
function stageB(toks: Tok[], notes: Note[]): Tok[] {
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
  t = b3;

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
function stageC(toks: Tok[]): Tok[][] {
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
      if (nx?.k === 'id' && !isAssignStart(toks, i + 1)) { cur.push(nx); i++; }
      flush();
    }
  }
  flush();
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

function review(lines: Tok[][], toks: Tok[], notes: Note[]) {
  // σημειώσεις για tokens με επισήμανση
  for (const t of toks) if (t.flag && t.note) notes.push({ level: t.flag, text: t.note });
  // λέξεις που μοιάζουν με λέξεις-κλειδιά
  const count = new Map<string, number>();
  for (const t of toks) if (t.k === 'id') count.set(norm(t.src), (count.get(norm(t.src)) ?? 0) + 1);
  const seen = new Set<string>();
  for (const t of toks) {
    if (t.k !== 'id' || t.flag || t.src.length < 5) continue;
    const n = norm(t.src);
    if (seen.has(n) || (count.get(n) ?? 0) > 1) continue;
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

export function convertDictation(text: string): Conversion {
  const notes: Note[] = [];
  const raws = tokenizeRaw(text);
  const toks = stageB(stageA(raws, notes), notes);
  const lines = stageC(toks);
  review(lines, toks, notes);
  return { tokens: toks, lines: lines.map(renderLine), notes };
}
