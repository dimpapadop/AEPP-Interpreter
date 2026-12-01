import { displayValue, formatValue, TYPE_LABEL, type Loc, type Scalar, type StaticType } from '../engine';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Τμήμα του πηγαίου κώδικα σύμφωνα με τη θέση (πολλαπλά κενά συμπτύσσονται). */
export function sliceLoc(src: string, loc: Loc | undefined): string {
  if (!loc) return '';
  const lines = src.split('\n');
  if (loc.line < 1 || loc.line > lines.length) return '';
  let text: string;
  if (loc.endLine === loc.line) text = lines[loc.line - 1].slice(loc.col - 1, loc.endCol - 1);
  else text = [lines[loc.line - 1].slice(loc.col - 1), ...lines.slice(loc.line, loc.endLine - 1), lines[loc.endLine - 1]?.slice(0, loc.endCol - 1) ?? ''].join(' ');
  return text.replace(/\s+/g, ' ').trim();
}

export const BOOL_LABEL = (v: boolean) => (v ? 'ΑΛΗΘΗΣ' : 'ΨΕΥΔΗΣ');
export const typeLabel = (t: StaticType) => TYPE_LABEL[t];
export const showValue = (v: Scalar | null | undefined) => (v === undefined || v === null ? '—' : displayValue(v));
export const plainValue = (v: Scalar | null | undefined) => (v === undefined || v === null ? '' : formatValue(v));

export function download(name: string, text: string, type = 'text/plain') {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  triggerDownload(name, blob);
}
export function triggerDownload(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Άνοιγμα παραθύρου εκτύπωσης (ο χρήστης επιλέγει «Αποθήκευση ως PDF» ή εκτυπωτή). */
export function printHtml(title: string, bodyHtml: string, css = '') {
  const w = window.open('', '_blank');
  if (!w) { alert('Το πρόγραμμα περιήγησης εμπόδισε το νέο παράθυρο. Επιτρέψτε τα αναδυόμενα παράθυρα για εκτύπωση/PDF.'); return; }
  w.document.write(`<!doctype html><html lang="el"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    body{font:13px system-ui,sans-serif;margin:16px;color:#111} h1{font-size:16px;margin:0 0 10px}
    table{border-collapse:collapse;width:100%} th,td{border:1px solid #888;padding:3px 6px;text-align:left;font-family:ui-monospace,monospace}
    th{background:#eee} svg{max-width:100%;height:auto} ${css}
    @media print{@page{margin:10mm}}</style></head><body><h1>${esc(title)}</h1>${bodyHtml}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}
