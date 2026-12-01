/** Κανονικοποίηση ελληνικού κειμένου για αντιστοίχιση: πεζά, χωρίς τόνους/διαλυτικά, τελικό ς → σ. */
export function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ς/g, 'σ');
}

export type RawKind = 'word' | 'num' | 'sym' | 'str' | 'nl';
export interface Raw { t: RawKind; raw: string; n: string }

const SYMS = ['<=', '>=', '<>', '<-', '≤', '≥', '≠', '←', '+', '-', '−', '*', '×', '/', '÷', '^', '=', '<', '>', '(', ')', '[', ']', ',', ':'];

/** Σπάει το κείμενο σε λέξεις, αριθμούς, σύμβολα και γραμμές. Τα «…», '…', "…" γίνονται συμβολοσειρές. */
export function tokenizeRaw(text: string): Raw[] {
  const out: Raw[] = [];
  let i = 0;
  const n = text.length;
  const CLOSE: Record<string, string> = { '"': '"', "'": "'", '«': '»', '“': '”' };
  while (i < n) {
    const c = text[i];
    if (c === '\n') { out.push({ t: 'nl', raw: '\n', n: '\n' }); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c in CLOSE) {
      const close = CLOSE[c];
      let j = i + 1;
      while (j < n && text[j] !== close && text[j] !== '\n') j++;
      if (j < n && text[j] === close) { out.push({ t: 'str', raw: text.slice(i + 1, j), n: '' }); i = j + 1; continue; }
      i++; continue;
    }
    const num = /^\d+(?:[.,]\d+)?/.exec(text.slice(i));
    if (num && !/[\p{L}_]/u.test(text[i + num[0].length] ?? '')) { out.push({ t: 'num', raw: num[0].replace(',', '.'), n: num[0] }); i += num[0].length; continue; }
    const sym = SYMS.find((s) => text.startsWith(s, i));
    if (sym) { out.push({ t: 'sym', raw: sym, n: sym }); i += sym.length; continue; }
    const w = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(text.slice(i));
    if (w) { out.push({ t: 'word', raw: w[0], n: norm(w[0]) }); i += w[0].length; continue; }
    i++; // άγνωστος χαρακτήρας (π.χ. τελεία, ελληνικό ερωτηματικό): αγνοείται
  }
  return out;
}

/** Απόσταση Levenshtein (για εντοπισμό λέξεων που μοιάζουν με λέξεις-κλειδιά). */
export function distance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 9;
  const d: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[n];
}
