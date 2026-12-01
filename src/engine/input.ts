/**
 * Δεδομένα εισόδου από κείμενο ή αρχείο TXT/CSV.
 * Κανόνες (ντετερμινιστικοί):
 *  - Κάθε γραμμή χωρίζεται σε τιμές με το διαχωριστικό· οι κενές γραμμές αγνοούνται.
 *  - Πεδία σε διπλά εισαγωγικά ("...") κρατούν διαχωριστικά και κενά· το "" μέσα σε πεδίο σημαίνει ".
 *  - Η σειρά ανάγνωσης είναι γραμμή-γραμμή, από αριστερά προς τα δεξιά.
 *  - Η υποδιαστολή είναι η τελεία (.)· προαιρετικά το κόμμα, οπότε το κόμμα δεν μπορεί να είναι διαχωριστικό.
 */
export type Separator = 'auto' | 'newline' | 'space' | 'comma' | 'semicolon' | 'tab';

export interface DatasetOptions {
  separator: Separator;
  decimalComma: boolean;
}

export const SEPARATOR_LABEL: Record<Separator, string> = {
  auto: 'Αυτόματα',
  newline: 'Μία τιμή ανά γραμμή',
  space: 'Κενό διάστημα',
  comma: 'Κόμμα (,)',
  semicolon: 'Ελληνικό ερωτηματικό / ; ',
  tab: 'Tab',
};

export function detectSeparator(text: string, decimalComma: boolean): Exclude<Separator, 'auto'> {
  const sample = text.split(/\r?\n/).slice(0, 200).join('\n');
  if (sample.includes('\t')) return 'tab';
  if (sample.includes(';')) return 'semicolon';
  if (!decimalComma && /,/.test(sample.replace(/"[^"]*"/g, ''))) return 'comma';
  if (/\S[ ]+\S/.test(sample.replace(/"[^"]*"/g, '""'))) return 'space';
  return 'newline';
}

function splitLine(line: string, sep: Exclude<Separator, 'auto'>): string[] {
  const out: string[] = [];
  if (sep === 'newline') {
    const t = line.trim();
    if (t) out.push(t.startsWith('"') && t.endsWith('"') && t.length >= 2 ? t.slice(1, -1).replace(/""/g, '"') : t);
    return out;
  }
  const sepChar = sep === 'comma' ? ',' : sep === 'semicolon' ? ';' : sep === 'tab' ? '\t' : ' ';
  let i = 0;
  const n = line.length;
  while (i < n) {
    if (sep === 'space') while (i < n && /[ \t]/.test(line[i])) i++;
    else while (i < n && line[i] === ' ') i++;
    if (i >= n) break;
    let field = '';
    let quoted = false;
    if (line[i] === '"') {
      quoted = true;
      i++;
      while (i < n) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') { field += '"'; i += 2; continue; }
          i++; break;
        }
        field += line[i++];
      }
      while (i < n && line[i] !== sepChar && !(sep === 'space' && line[i] === '\t')) i++;
    } else {
      while (i < n && line[i] !== sepChar && !(sep === 'space' && line[i] === '\t')) field += line[i++];
      field = field.trim();
    }
    if (quoted || field !== '') out.push(field);
    else if (sep !== 'space') out.push(''); // κενό πεδίο CSV
    i++; // παράλειψη διαχωριστικού
  }
  return out;
}

export function parseDataset(text: string, opts: DatasetOptions): { values: string[]; separator: Exclude<Separator, 'auto'> } {
  const clean = text.replace(/^﻿/, '');
  const separator = opts.separator === 'auto' ? detectSeparator(clean, opts.decimalComma) : opts.separator;
  const values: string[] = [];
  for (const line of clean.split(/\r?\n/)) {
    if (!line.trim()) continue;
    values.push(...splitLine(line, separator));
  }
  return { values, separator };
}

// ---------- Παραγωγή τυχαίων δεδομένων με σπόρο ----------
export interface RandomSpec { count: number; min: number; max: number; integers: boolean; decimals: number; seed: number }

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRandom(spec: RandomSpec): string[] {
  const rnd = mulberry32(spec.seed);
  const lo = Math.min(spec.min, spec.max), hi = Math.max(spec.min, spec.max);
  const out: string[] = [];
  const count = Math.max(0, Math.min(1_000_000, Math.floor(spec.count)));
  for (let i = 0; i < count; i++) {
    if (spec.integers) {
      const a = Math.ceil(lo), b = Math.floor(hi);
      out.push(String(a + Math.floor(rnd() * (b - a + 1))));
    }
    else out.push((lo + rnd() * (hi - lo)).toFixed(Math.max(0, Math.min(10, spec.decimals))));
  }
  return out;
}
