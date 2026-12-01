import { GlossaError, type Loc } from './errors';

export type TokenType = 'num' | 'str' | 'ident' | 'kw' | 'op' | 'nl' | 'eof';

export interface Token {
  type: TokenType;
  /** Για kw: η κανονικοποιημένη μορφή (κεφαλαία χωρίς τόνους). Για ident: το κλειδί αναζήτησης. Για op: ο τελεστής. */
  value: string;
  /** Το αρχικό κείμενο όπως γράφτηκε. */
  text: string;
  loc: Loc;
  /** Μόνο για αριθμούς: αν γράφτηκε ως ακέραιος. */
  isInt?: boolean;
}

export const KEYWORDS = new Set([
  'ΠΡΟΓΡΑΜΜΑ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΣΤΑΘΕΡΕΣ', 'ΜΕΤΑΒΛΗΤΕΣ',
  'ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ',
  'ΑΚΕΡΑΙΑ', 'ΠΡΑΓΜΑΤΙΚΗ', 'ΛΟΓΙΚΗ', 'ΧΑΡΑΚΤΗΡΑΣ',
  'ΑΡΧΗ', 'ΤΕΛΟΣ', 'ΔΙΑΒΑΣΕ', 'ΓΡΑΨΕ', 'ΕΜΦΑΝΙΣΕ', 'ΕΚΤΥΠΩΣΕ',
  'ΑΝ', 'ΤΟΤΕ', 'ΑΛΛΙΩΣ', 'ΑΛΛΙΩΣ_ΑΝ', 'ΤΕΛΟΣ_ΑΝ',
  'ΕΠΙΛΕΞΕ', 'ΠΕΡΙΠΤΩΣΗ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ',
  'ΓΙΑ', 'ΑΠΟ', 'ΜΕΧΡΙ', 'ΜΕ_ΒΗΜΑ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ',
  'ΟΣΟ', 'ΕΠΑΝΑΛΑΒΕ', 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ', 'ΜΕΧΡΙΣ_ΟΤΟΥ',
  'ΔΙΑΔΙΚΑΣΙΑ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΣΥΝΑΡΤΗΣΗ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', 'ΚΑΛΕΣΕ',
  'ΑΛΓΟΡΙΘΜΟΣ', 'ΔΕΔΟΜΕΝΑ', 'ΑΠΟΤΕΛΕΣΜΑΤΑ', 'ΑΝΤΙΜΕΤΑΘΕΣΕ',
  'ΚΑΙ', 'Η', 'ΟΧΙ', 'DIV', 'MOD', 'ΑΛΗΘΗΣ', 'ΨΕΥΔΗΣ',
]);

/** Κεφαλαία, χωρίς τόνους/διαλυτικά — για σύγκριση λέξεων-κλειδιών. */
export function normalizeWord(w: string): string {
  return w.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
}

/** Κλειδί αναζήτησης αναγνωριστικού: χωρίς διάκριση πεζών-κεφαλαίων (οι τόνοι διατηρούνται). */
export function identKey(w: string): string {
  return w.toUpperCase();
}

const isLetter = (c: string) => /[\p{L}_]/u.test(c);
const isIdentChar = (c: string) => /[\p{L}\p{N}_]/u.test(c);
const isDigit = (c: string) => c >= '0' && c <= '9';
const QUOTES: Record<string, string> = { "'": "'", '"': '"', '“': '”', '”': '”', '‘': '’', '’': '’', '«': '»' };

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const n = src.length;
  let atLineStart = true;

  const loc = (start: number, end: number, l = line, ls = lineStart): Loc => ({
    line: l, col: start - ls + 1, endLine: l, endCol: end - ls + 1,
  });
  const push = (type: TokenType, value: string, start: number, end: number, extra?: Partial<Token>) => {
    tokens.push({ type, value, text: src.slice(start, end), loc: loc(start, end), ...extra });
    atLineStart = false;
  };

  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      if (tokens.length && tokens[tokens.length - 1].type !== 'nl') push('nl', '\n', i, i + 1);
      i++; line++; lineStart = i; atLineStart = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === ' ' || c === '﻿' || c === '​') { i++; continue; }
    if (c === '!') { // σχόλιο έως το τέλος της γραμμής
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '&' && atLineStart) { // συνέχεια προηγούμενης γραμμής
      if (tokens.length && tokens[tokens.length - 1].type === 'nl') tokens.pop();
      i++; atLineStart = false;
      continue;
    }
    const start = i;
    if (isDigit(c)) {
      while (i < n && isDigit(src[i])) i++;
      let isInt = true;
      if (src[i] === '.' && src[i + 1] !== '.' && isDigit(src[i + 1] ?? '')) {
        isInt = false; i++;
        while (i < n && isDigit(src[i])) i++;
      }
      if (i < n && isLetter(src[i])) {
        let j = i; while (j < n && isIdentChar(src[j])) j++;
        throw new GlossaError('lexical', `Μη έγκυρο όνομα ή αριθμός «${src.slice(start, j)}» — τα ονόματα πρέπει να ξεκινούν με γράμμα`, loc(start, j));
      }
      push('num', src.slice(start, i), start, i, { isInt });
      continue;
    }
    if (isLetter(c)) {
      while (i < n && isIdentChar(src[i])) i++;
      const word = src.slice(start, i);
      const norm = normalizeWord(word);
      if (KEYWORDS.has(norm)) push('kw', norm, start, i);
      else {
        if (hasMixedScripts(word) && KEYWORDS.has(latinToGreek(norm))) {
          throw new GlossaError('lexical', `Η λέξη «${word}» αναμειγνύει ελληνικούς και λατινικούς χαρακτήρες. Μήπως εννοείτε ${latinToGreek(norm)};`, loc(start, i));
        }
        push('ident', identKey(word), start, i);
      }
      continue;
    }
    if (c in QUOTES) {
      const close = QUOTES[c];
      i++;
      while (i < n && src[i] !== close && !(close !== c && src[i] === c) && src[i] !== '\n') i++;
      if (i >= n || src[i] === '\n') throw new GlossaError('lexical', 'Η συμβολοσειρά δεν έκλεισε (λείπει το εισαγωγικό)', loc(start, i));
      i++;
      push('str', src.slice(start + 1, i - 1), start, i);
      continue;
    }
    const two = src.slice(i, i + 2);
    const ops2: Record<string, string> = { '<-': '←', '<=': '<=', '>=': '>=', '<>': '<>', '..': '..', '//': '//', '=<': '<=', '=>': '>=' };
    if (ops2[two]) { i += 2; push('op', ops2[two], start, i); continue; }
    const ops1: Record<string, string> = {
      '←': '←', '≤': '<=', '≥': '>=', '≠': '<>', '=': '=', '<': '<', '>': '>', '+': '+', '-': '-', '−': '-',
      '*': '*', '×': '*', '/': '/', '÷': '/', '^': '^', '(': '(', ')': ')', '[': '[', ']': ']', ',': ',', ':': ':',
    };
    if (ops1[c]) { i++; push('op', ops1[c], start, i); continue; }
    throw new GlossaError('lexical', `Μη αναγνωρίσιμος χαρακτήρας «${c}»`, loc(start, start + 1));
  }
  if (tokens.length && tokens[tokens.length - 1].type !== 'nl') tokens.push({ type: 'nl', value: '\n', text: '', loc: loc(i, i) });
  tokens.push({ type: 'eof', value: '', text: '', loc: loc(i, i) });
  return tokens;
}

/** Ελέγχει αν ένα αναγνωριστικό αναμιγνύει ελληνικούς και λατινικούς χαρακτήρες (συχνό λάθος πληκτρολόγησης). */
export function hasMixedScripts(word: string): boolean {
  return /\p{Script=Greek}/u.test(word) && /\p{Script=Latin}/u.test(word);
}

const HOMO: Record<string, string> = { A: 'Α', B: 'Β', E: 'Ε', Z: 'Ζ', H: 'Η', I: 'Ι', K: 'Κ', M: 'Μ', N: 'Ν', O: 'Ο', P: 'Ρ', T: 'Τ', Y: 'Υ', X: 'Χ' };
/** Αντικαθιστά λατινικούς χαρακτήρες που μοιάζουν με ελληνικούς. */
export function latinToGreek(w: string): string {
  return w.replace(/[A-Z]/g, (ch) => HOMO[ch] ?? ch);
}
