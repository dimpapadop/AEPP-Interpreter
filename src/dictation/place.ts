import { formatSource } from '../engine/format';

export interface InsertPlan { from: number; to: number; insert: string; /** Θέση του δρομέα μετά την εισαγωγή. */ cursor: number }

/**
 * Σχεδιάζει την εισαγωγή γραμμών κώδικα στη θέση του δρομέα, χωρίς να πειραχτεί ο υπάρχων κώδικας:
 *  - κενή γραμμή → αντικαθίσταται από τον νέο κώδικα·
 *  - αλλιώς ο νέος κώδικας μπαίνει σε νέες γραμμές ΚΑΤΩ από τη γραμμή του δρομέα (ή του τέλους της επιλογής).
 * Με `format`, οι εσοχές των νέων γραμμών υπολογίζονται από τη δομή των μπλοκ του γύρω κώδικα.
 */
export function planInsert(doc: string, selFrom: number, selTo: number, codeLines: string[], format = true): InsertPlan {
  const lines = codeLines.filter((l, i, a) => !(l === '' && (i === 0 || i === a.length - 1)));
  const lineStart = (pos: number) => doc.lastIndexOf('\n', pos - 1) + 1;
  const lineEnd = (pos: number) => { const e = doc.indexOf('\n', pos); return e < 0 ? doc.length : e; };
  const ls = lineStart(selTo), le = lineEnd(selTo);
  const blank = selFrom === selTo && doc.slice(ls, le).trim() === '';
  const before = blank ? doc.slice(0, ls) : doc.slice(0, le);
  const prefixLines = before === '' ? [] : before.replace(/\n$/, '').split('\n');
  let block = lines;
  if (format) {
    const all = formatSource([...prefixLines, ...lines].join('\n'));
    block = all.split('\n').slice(prefixLines.length);
  }
  const text = block.join('\n');
  if (blank) return { from: ls, to: le, insert: text, cursor: ls + text.length };
  const insert = `\n${text}`;
  return { from: le, to: le, insert, cursor: le + insert.length };
}
