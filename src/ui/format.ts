import { normalizeWord } from '../engine';

const firstWord = (s: string) => normalizeWord(s.match(/^[\p{L}_][\p{L}\p{N}_]*/u)?.[0] ?? '');
const lastWord = (s: string) => normalizeWord(s.replace(/!.*$/, '').trim().match(/[\p{L}_][\p{L}\p{N}_]*$/u)?.[0] ?? '');

/**
 * Μορφοποίηση εσοχών σύμφωνα με τη δομή των μπλοκ. Αλλάζει ΜΟΝΟ τα κενά στην αρχή κάθε γραμμής·
 * το υπόλοιπο κείμενο (και τα λάθη του μαθητή) μένουν αμετάβλητα. Εκτελείται μόνο με ρητή εντολή.
 */
export function formatSource(src: string, unit = '  '): string {
  let level = 0;
  const caseOpen: boolean[] = [];
  const out: string[] = [];
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (!line) { out.push(''); continue; }
    if (line.startsWith('&')) { out.push(unit.repeat(level + 1) + line); continue; }
    if (line.startsWith('!')) { out.push(unit.repeat(level) + line); continue; }
    const w = firstWord(line);
    let at = level;
    switch (w) {
      case 'ΠΡΟΓΡΑΜΜΑ': case 'ΑΛΓΟΡΙΘΜΟΣ': case 'ΔΙΑΔΙΚΑΣΙΑ': case 'ΣΥΝΑΡΤΗΣΗ':
      case 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ': case 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ': case 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ': case 'ΤΕΛΟΣ':
        level = 0; at = 0; caseOpen.length = 0;
        if (w === 'ΑΛΓΟΡΙΘΜΟΣ') level = 1;
        break;
      case 'ΜΕΤΑΒΛΗΤΕΣ': case 'ΣΤΑΘΕΡΕΣ':
        at = 0; level = 1; break;
      case 'ΑΡΧΗ':
        at = 0; level = 1; break;
      case 'ΤΕΛΟΣ_ΑΝ': case 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ': case 'ΜΕΧΡΙΣ_ΟΤΟΥ':
        level = Math.max(0, level - 1); at = level; break;
      case 'ΑΛΛΙΩΣ': case 'ΑΛΛΙΩΣ_ΑΝ':
        at = Math.max(0, level - 1); break;
      case 'ΠΕΡΙΠΤΩΣΗ':
        if (caseOpen.length && caseOpen[caseOpen.length - 1]) level = Math.max(0, level - 1);
        at = level; level++;
        if (caseOpen.length) caseOpen[caseOpen.length - 1] = true;
        break;
      case 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ':
        level = Math.max(0, level - ((caseOpen.pop() ? 2 : 1))); at = level; break;
    }
    out.push(unit.repeat(at) + line);
    if ((w === 'ΑΝ' && lastWord(line) === 'ΤΟΤΕ') || w === 'ΓΙΑ' || (w === 'ΟΣΟ' && lastWord(line) === 'ΕΠΑΝΑΛΑΒΕ') || w === 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ' || (w === 'ΕΠΑΝΑΛΑΒΕ' && line.length === w.length)) level++;
    else if (w === 'ΕΠΙΛΕΞΕ') { level++; caseOpen.push(false); }
    else if (w === 'ΔΙΑΔΙΚΑΣΙΑ' || w === 'ΣΥΝΑΡΤΗΣΗ') level = 0;
  }
  return out.join('\n');
}
