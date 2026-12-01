import { StreamLanguage, type StringStream } from '@codemirror/language';
import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { KEYWORDS, normalizeWord, BUILTINS } from '../engine';

const TYPES = new Set(['ΑΚΕΡΑΙΕΣ', 'ΠΡΑΓΜΑΤΙΚΕΣ', 'ΛΟΓΙΚΕΣ', 'ΧΑΡΑΚΤΗΡΕΣ', 'ΑΚΕΡΑΙΑ', 'ΠΡΑΓΜΑΤΙΚΗ', 'ΛΟΓΙΚΗ', 'ΧΑΡΑΚΤΗΡΑΣ']);
const OPWORDS = new Set(['ΚΑΙ', 'Η', 'ΟΧΙ', 'DIV', 'MOD']);
const ATOMS = new Set(['ΑΛΗΘΗΣ', 'ΨΕΥΔΗΣ']);
const STRUCT = new Set(['ΠΡΟΓΡΑΜΜΑ', 'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΑΛΓΟΡΙΘΜΟΣ', 'ΤΕΛΟΣ', 'ΑΡΧΗ', 'ΜΕΤΑΒΛΗΤΕΣ', 'ΣΤΑΘΕΡΕΣ', 'ΔΙΑΔΙΚΑΣΙΑ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΣΥΝΑΡΤΗΣΗ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ']);

interface St { inString: string | null }
const CLOSE: Record<string, string> = { "'": "'", '"': '"', '“': '”', '”': '”', '‘': '’', '’': '’', '«': '»' };

/** Χρωματισμός σύνταξης για ΓΛΩΣΣΑ/Ψευδογλώσσα (λέξεις-κλειδιά χωρίς διάκριση πεζών/τόνων). */
export const glossaLanguage = StreamLanguage.define<St>({
  name: 'glossa',
  startState: () => ({ inString: null }),
  token(stream: StringStream) {
    if (stream.eatSpace()) return null;
    const ch = stream.peek()!;
    if (ch === '!') { stream.skipToEnd(); return 'comment'; }
    if (ch in CLOSE) {
      stream.next();
      const close = CLOSE[ch];
      while (!stream.eol()) { if (stream.next() === close) return 'string'; }
      return 'string';
    }
    if (/\d/.test(ch)) { stream.match(/^\d+(\.\d+)?/); return 'number'; }
    if (stream.match(/^[\p{L}_][\p{L}\p{N}_]*/u)) {
      const w = normalizeWord(stream.current());
      if (ATOMS.has(w)) return 'atom';
      if (OPWORDS.has(w)) return 'operatorKeyword';
      if (TYPES.has(w)) return 'typeName';
      if (STRUCT.has(w)) return 'definitionKeyword';
      if (KEYWORDS.has(w)) return 'keyword';
      if (BUILTINS[w] && stream.match(/^\s*\(/, false)) return 'variableName.standard';
      return 'variableName';
    }
    if (stream.match(/^(<-|←|<=|>=|<>|≤|≥|≠|=|<|>)/)) return 'operator';
    if (stream.match(/^[-+*/^×÷−]/)) return 'arithmeticOperator';
    if (stream.match(/^[()[\]]/)) return 'bracket';
    if (ch === '&') { stream.next(); return 'meta'; }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: '!' } },
});

// ---------- Αυτόματη συμπλήρωση ----------
const snippets: Completion[] = [
  snippetCompletion('ΑΝ ${συνθήκη} ΤΟΤΕ\n\t${}\nΤΕΛΟΣ_ΑΝ', { label: 'ΑΝ … ΤΟΤΕ … ΤΕΛΟΣ_ΑΝ', detail: 'επιλογή', type: 'keyword' }),
  snippetCompletion('ΑΝ ${συνθήκη} ΤΟΤΕ\n\t${}\nΑΛΛΙΩΣ\n\t\nΤΕΛΟΣ_ΑΝ', { label: 'ΑΝ … ΑΛΛΙΩΣ … ΤΕΛΟΣ_ΑΝ', detail: 'σύνθετη επιλογή', type: 'keyword' }),
  snippetCompletion('ΓΙΑ ${i} ΑΠΟ ${1} ΜΕΧΡΙ ${Ν}\n\t${}\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { label: 'ΓΙΑ … ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', detail: 'βρόχος', type: 'keyword' }),
  snippetCompletion('ΟΣΟ ${συνθήκη} ΕΠΑΝΑΛΑΒΕ\n\t${}\nΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', { label: 'ΟΣΟ … ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', detail: 'βρόχος', type: 'keyword' }),
  snippetCompletion('ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ\n\t${}\nΜΕΧΡΙΣ_ΟΤΟΥ ${συνθήκη}', { label: 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ … ΜΕΧΡΙΣ_ΟΤΟΥ', detail: 'βρόχος', type: 'keyword' }),
  snippetCompletion('ΕΠΙΛΕΞΕ ${έκφραση}\n\tΠΕΡΙΠΤΩΣΗ ${τιμή}\n\t\t${}\n\tΠΕΡΙΠΤΩΣΗ ΑΛΛΙΩΣ\n\t\t\nΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', { label: 'ΕΠΙΛΕΞΕ … ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', detail: 'πολλαπλή επιλογή', type: 'keyword' }),
  snippetCompletion('ΠΡΟΓΡΑΜΜΑ ${Όνομα}\nΜΕΤΑΒΛΗΤΕΣ\n\tΑΚΕΡΑΙΕΣ: ${α}\nΑΡΧΗ\n\t${}\nΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', { label: 'ΠΡΟΓΡΑΜΜΑ (σκελετός)', detail: 'ΓΛΩΣΣΑ', type: 'keyword' }),
  snippetCompletion('ΑΛΓΟΡΙΘΜΟΣ ${Όνομα}\n\t${}\nΤΕΛΟΣ ${Όνομα}', { label: 'ΑΛΓΟΡΙΘΜΟΣ (σκελετός)', detail: 'Ψευδογλώσσα', type: 'keyword' }),
  snippetCompletion('ΣΥΝΑΡΤΗΣΗ ${Όνομα}(${α}): ${ΑΚΕΡΑΙΑ}\nΜΕΤΑΒΛΗΤΕΣ\n\tΑΚΕΡΑΙΕΣ: ${α}\nΑΡΧΗ\n\t${}\nΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', { label: 'ΣΥΝΑΡΤΗΣΗ (σκελετός)', detail: 'υποπρόγραμμα', type: 'keyword' }),
  snippetCompletion('ΔΙΑΔΙΚΑΣΙΑ ${Όνομα}(${α})\nΜΕΤΑΒΛΗΤΕΣ\n\tΑΚΕΡΑΙΕΣ: ${α}\nΑΡΧΗ\n\t${}\nΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', { label: 'ΔΙΑΔΙΚΑΣΙΑ (σκελετός)', detail: 'υποπρόγραμμα', type: 'keyword' }),
];
const keywordCompletions: Completion[] = [...KEYWORDS].filter((k) => k !== 'Η').map((k) => ({ label: k, type: 'keyword' }));
const builtinCompletions: Completion[] = Object.values(BUILTINS).map((b) => ({ label: b.name, detail: b.desc, type: 'function', apply: `${b.name}(` }));

export function glossaCompletions(ctx: CompletionContext): CompletionResult | null {
  const word = ctx.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  const inComment = line.text.slice(0, ctx.pos - line.from).includes('!');
  if (inComment) return null;
  // Ονόματα που υπάρχουν ήδη στον κώδικα.
  const seen = new Set<string>();
  const text = ctx.state.doc.toString();
  for (const m of text.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) {
    const w = m[0];
    if (m.index === word.from) continue;
    if (!KEYWORDS.has(normalizeWord(w)) && w.length > 1) seen.add(w);
    if (seen.size > 300) break;
  }
  const idents: Completion[] = [...seen].map((w) => ({ label: w, type: 'variable' }));
  return {
    from: word.from,
    options: [...snippets, ...keywordCompletions, ...builtinCompletions, ...idents],
    validFor: /^[\p{L}_][\p{L}\p{N}_]*$/u,
  };
}
