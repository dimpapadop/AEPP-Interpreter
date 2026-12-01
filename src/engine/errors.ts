/** Θέση στον πηγαίο κώδικα (1-based γραμμή και στήλη). */
export interface Loc {
  line: number;
  col: number;
  endLine: number;
  endCol: number;
}

export type ErrorKind = 'lexical' | 'syntax' | 'semantic' | 'runtime' | 'limit' | 'input';

export const ERROR_KIND_LABEL: Record<ErrorKind, string> = {
  lexical: 'Λεκτικό σφάλμα',
  syntax: 'Συντακτικό σφάλμα',
  semantic: 'Σφάλμα',
  runtime: 'Σφάλμα εκτέλεσης',
  limit: 'Διακοπή',
  input: 'Σφάλμα εισόδου',
};

export interface Diagnostic {
  kind: ErrorKind;
  severity: 'error' | 'warning';
  message: string;
  loc?: Loc;
}

export class GlossaError extends Error {
  constructor(
    public readonly kind: ErrorKind,
    message: string,
    public readonly loc?: Loc,
  ) {
    super(message);
  }
  toDiagnostic(): Diagnostic {
    return { kind: this.kind, severity: 'error', message: this.message, loc: this.loc };
  }
}

export function formatDiagnostic(d: Diagnostic): string {
  const where = d.loc ? `Γραμμή ${d.loc.line}: ` : '';
  const label = d.severity === 'warning' ? 'Προειδοποίηση' : ERROR_KIND_LABEL[d.kind];
  return `${label} — ${where}${d.message}`;
}

export function span(a: Loc, b: Loc): Loc {
  return { line: a.line, col: a.col, endLine: b.endLine, endCol: b.endCol };
}
