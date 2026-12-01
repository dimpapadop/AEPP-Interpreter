import type * as A from './ast';
import { GlossaError, span, type Diagnostic, type Loc } from './errors';
import { tokenize, type Token } from './lexer';

const BLOCK_END = new Set([
  'ΤΕΛΟΣ_ΑΝ', 'ΑΛΛΙΩΣ', 'ΑΛΛΙΩΣ_ΑΝ', 'ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', 'ΜΕΧΡΙΣ_ΟΤΟΥ', 'ΠΕΡΙΠΤΩΣΗ', 'ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ',
  'ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'ΤΕΛΟΣ', 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ', 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ', 'ΔΙΑΔΙΚΑΣΙΑ', 'ΣΥΝΑΡΤΗΣΗ',
]);
const VAR_TYPES: Record<string, A.ScalarType> = { ΑΚΕΡΑΙΕΣ: 'int', ΠΡΑΓΜΑΤΙΚΕΣ: 'real', ΛΟΓΙΚΕΣ: 'bool', ΧΑΡΑΚΤΗΡΕΣ: 'str' };
const RET_TYPES: Record<string, A.ScalarType> = { ΑΚΕΡΑΙΑ: 'int', ΠΡΑΓΜΑΤΙΚΗ: 'real', ΛΟΓΙΚΗ: 'bool', ΧΑΡΑΚΤΗΡΑΣ: 'str' };
const CMP_OPS = new Set(['=', '<>', '<', '>', '<=', '>=']);

export interface ParseResult {
  program: A.Program;
  diagnostics: Diagnostic[];
}

export function describeToken(t: Token): string {
  switch (t.type) {
    case 'eof': return 'το τέλος του κώδικα';
    case 'nl': return 'αλλαγή γραμμής';
    case 'str': return `τη συμβολοσειρά '${t.value}'`;
    default: return `«${t.text}»`;
  }
}

/** Εντοπίζει τη μορφή του κώδικα από την πρώτη ουσιαστική λέξη. */
export function detectForm(tokens: Token[]): A.Program['form'] {
  const first = tokens.find((t) => t.type !== 'nl');
  if (first?.type === 'kw' && first.value === 'ΠΡΟΓΡΑΜΜΑ') return 'program';
  if (first?.type === 'kw' && first.value === 'ΑΛΓΟΡΙΘΜΟΣ') return 'algorithm';
  return 'fragment';
}

export function parse(source: string, mode: A.Mode = 'auto'): ParseResult {
  return new Parser(tokenize(source), mode).parseProgram();
}

class Parser {
  private pos = 0;
  private nextId = 0;
  private diagnostics: Diagnostic[] = [];
  private dialect: A.Dialect = 'fragment';
  private strict = false;

  constructor(private readonly tokens: Token[], private readonly mode: A.Mode) {}

  // ---------- βοηθητικά ----------
  private get t(): Token { return this.tokens[this.pos]; }
  private peek(k = 1): Token { return this.tokens[Math.min(this.pos + k, this.tokens.length - 1)]; }
  private advance(): Token { const t = this.t; if (t.type !== 'eof') this.pos++; return t; }
  private isKw(v: string, t = this.t) { return t.type === 'kw' && t.value === v; }
  private isOp(v: string, t = this.t) { return t.type === 'op' && t.value === v; }
  private error(msg: string, loc: Loc = this.t.loc): never { throw new GlossaError('syntax', msg, loc); }
  private expectKw(v: string, ctx?: string): Token {
    if (this.isKw(v)) return this.advance();
    this.error(`Αναμενόταν ${v}${ctx ? ` ${ctx}` : ''}, αλλά βρέθηκε ${describeToken(this.t)}`);
  }
  private expectOp(v: string, ctx?: string): Token {
    if (this.isOp(v)) return this.advance();
    this.error(`Αναμενόταν «${v}»${ctx ? ` ${ctx}` : ''}, αλλά βρέθηκε ${describeToken(this.t)}`);
  }
  private expectIdent(what: string): Token {
    if (this.t.type === 'ident') return this.advance();
    if (this.t.type === 'kw') this.error(`Η λέξη ${this.t.value} είναι δεσμευμένη και δεν μπορεί να χρησιμοποιηθεί ως ${what}`);
    this.error(`Αναμενόταν ${what}, αλλά βρέθηκε ${describeToken(this.t)}`);
  }
  private endOfLine(ctx = 'μετά την εντολή') {
    if (this.t.type === 'nl') { this.advance(); return; }
    if (this.t.type === 'eof') return;
    this.error(`Αναμενόταν αλλαγή γραμμής ${ctx}, αλλά βρέθηκε ${describeToken(this.t)}`);
  }
  private skipNl() { while (this.t.type === 'nl') this.advance(); }
  /** Χαρακτηριστικό άλλης διαλέκτου: σφάλμα σε αυστηρή λειτουργία, αλλιώς προειδοποίηση. */
  private dialectIssue(msg: string, loc: Loc) {
    if (this.strict) throw new GlossaError('syntax', msg, loc);
    this.diagnostics.push({ kind: 'syntax', severity: 'warning', message: msg, loc });
  }

  // ---------- πρόγραμμα ----------
  parseProgram(): ParseResult {
    const form = detectForm(this.tokens);
    const mode = this.mode;
    if (mode === 'glossa') {
      this.dialect = 'glossa'; this.strict = true;
      if (form !== 'program') {
        const first = this.tokens.find((t) => t.type !== 'nl')!;
        this.error('Στην αυστηρή ΓΛΩΣΣΑ το πρόγραμμα πρέπει να ξεκινά με ΠΡΟΓΡΑΜΜΑ <όνομα>. Για αυτοτελές τμήμα κώδικα επιλέξτε «Τμήμα κώδικα» ή «Αυτόματο».', first.loc);
      }
    } else if (mode === 'pseudo') {
      this.dialect = 'pseudo';
      if (form === 'program') this.error('Το ΠΡΟΓΡΑΜΜΑ ανήκει στη ΓΛΩΣΣΑ· στην Ψευδογλώσσα χρησιμοποιείται ΑΛΓΟΡΙΘΜΟΣ.');
    } else if (mode === 'fragment') {
      this.dialect = 'fragment';
    } else {
      this.dialect = form === 'program' ? 'glossa' : form === 'algorithm' ? 'pseudo' : 'fragment';
    }

    const prog: A.Program = { dialect: this.dialect, form, consts: [], vars: [], body: [], subprograms: [], stmtCount: 0 };
    this.skipNl();
    if (form === 'program') {
      this.advance();
      prog.name = this.expectIdent('όνομα προγράμματος').text;
      this.endOfLine('μετά το όνομα του προγράμματος');
      this.parseDeclarations(prog);
      this.skipNl();
      this.expectKw('ΑΡΧΗ', 'πριν από τις εντολές του κυρίως προγράμματος');
      this.endOfLine('μετά την ΑΡΧΗ');
      prog.body = this.parseBlock();
      this.expectKw('ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ', 'στο τέλος του κυρίως προγράμματος');
      if (this.t.type === 'ident') this.advance(); // ανεκτό: ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ <όνομα>
      this.endOfLine('μετά το ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ');
      this.parseSubprograms(prog, false);
    } else if (form === 'algorithm') {
      this.advance();
      prog.name = this.expectIdent('όνομα αλγορίθμου').text;
      this.endOfLine('μετά το όνομα του αλγορίθμου');
      this.skipNl();
      if (this.isKw('ΑΡΧΗ')) { this.advance(); this.endOfLine('μετά την ΑΡΧΗ'); }
      prog.body = this.parseBlock();
      const endTok = this.expectKw('ΤΕΛΟΣ', 'στο τέλος του αλγορίθμου (ΤΕΛΟΣ <όνομα>)');
      if (this.t.type === 'ident') {
        const nameTok = this.advance();
        if (nameTok.value !== prog.name.toUpperCase()) {
          this.diagnostics.push({ kind: 'syntax', severity: 'warning', message: `Το όνομα μετά το ΤΕΛΟΣ («${nameTok.text}») διαφέρει από το όνομα του αλγορίθμου («${prog.name}»)`, loc: nameTok.loc });
        }
      } else {
        this.diagnostics.push({ kind: 'syntax', severity: 'warning', message: 'Μετά το ΤΕΛΟΣ αναμένεται το όνομα του αλγορίθμου', loc: endTok.loc });
      }
      this.endOfLine('μετά το ΤΕΛΟΣ του αλγορίθμου');
      this.parseSubprograms(prog, false);
    } else {
      this.parseFragment(prog);
    }
    prog.stmtCount = this.nextId;
    return { program: prog, diagnostics: this.diagnostics };
  }

  private parseFragment(prog: A.Program) {
    this.skipNl();
    if (this.dialect !== 'pseudo') this.parseDeclarations(prog);
    this.skipNl();
    if (this.isKw('ΑΡΧΗ')) { this.advance(); this.endOfLine('μετά την ΑΡΧΗ'); }
    for (;;) {
      prog.body.push(...this.parseBlock());
      this.skipNl();
      if (this.t.type === 'eof') break;
      if (this.isKw('ΔΙΑΔΙΚΑΣΙΑ') || this.isKw('ΣΥΝΑΡΤΗΣΗ')) { prog.subprograms.push(this.parseSubprogram()); continue; }
      if (this.isKw('ΤΕΛΟΣ_ΠΡΟΓΡΑΜΜΑΤΟΣ') || this.isKw('ΤΕΛΟΣ')) {
        this.advance(); if (this.t.type === 'ident') this.advance(); this.endOfLine();
        this.parseSubprograms(prog, false);
        break;
      }
      this.error(`Μη αναμενόμενο ${describeToken(this.t)} — δεν υπάρχει αντίστοιχη εντολή που να ανοίγει αυτό το μπλοκ`);
    }
  }

  private parseSubprograms(prog: A.Program, _allowStatements: boolean) {
    this.skipNl();
    while (this.isKw('ΔΙΑΔΙΚΑΣΙΑ') || this.isKw('ΣΥΝΑΡΤΗΣΗ')) {
      prog.subprograms.push(this.parseSubprogram());
      this.skipNl();
    }
    if (this.t.type !== 'eof') {
      this.error(`Μη αναμενόμενο ${describeToken(this.t)} μετά το τέλος του προγράμματος — επιτρέπονται μόνο διαδικασίες και συναρτήσεις`);
    }
  }

  private parseDeclarations(owner: { consts: A.ConstDecl[]; vars: A.VarDecl[] }) {
    this.skipNl();
    if (this.isKw('ΣΤΑΘΕΡΕΣ')) {
      this.checkDeclAllowed();
      this.advance(); this.endOfLine('μετά το ΣΤΑΘΕΡΕΣ');
      this.skipNl();
      while (this.t.type === 'ident') {
        const nameTok = this.advance();
        this.expectOp('=', `στη δήλωση της σταθεράς ${nameTok.text}`);
        const value = this.parseExpr();
        owner.consts.push({ name: nameTok.text, key: nameTok.value, value, loc: span(nameTok.loc, value.loc) });
        this.endOfLine('μετά τη δήλωση σταθεράς');
        this.skipNl();
      }
    }
    if (this.isKw('ΜΕΤΑΒΛΗΤΕΣ')) {
      this.checkDeclAllowed();
      this.advance(); this.endOfLine('μετά το ΜΕΤΑΒΛΗΤΕΣ');
      this.skipNl();
      while (this.t.type === 'kw' && VAR_TYPES[this.t.value]) {
        const type = VAR_TYPES[this.advance().value];
        this.expectOp(':', 'μετά τον τύπο');
        for (;;) {
          const nameTok = this.expectIdent('όνομα μεταβλητής');
          const dims: A.Expr[] = [];
          let end = nameTok.loc;
          if (this.isOp('[')) {
            this.advance();
            dims.push(this.parseExpr());
            while (this.isOp(',')) { this.advance(); dims.push(this.parseExpr()); }
            end = this.expectOp(']', 'στη δήλωση πίνακα').loc;
          }
          owner.vars.push({ name: nameTok.text, key: nameTok.value, type, dims, loc: span(nameTok.loc, end) });
          if (!this.isOp(',')) break;
          this.advance();
        }
        this.endOfLine('μετά τη δήλωση μεταβλητών');
        this.skipNl();
      }
    }
    if (this.isKw('ΣΤΑΘΕΡΕΣ')) this.error('Το τμήμα ΣΤΑΘΕΡΕΣ πρέπει να προηγείται του τμήματος ΜΕΤΑΒΛΗΤΕΣ');
  }

  private checkDeclAllowed() {
    if (this.dialect === 'pseudo') this.error('Η Ψευδογλώσσα δεν έχει τμήμα δηλώσεων (ΣΤΑΘΕΡΕΣ/ΜΕΤΑΒΛΗΤΕΣ)· αυτό ανήκει στη ΓΛΩΣΣΑ.');
  }

  private parseSubprogram(): A.Subprogram {
    const startTok = this.advance();
    const isFunc = startTok.value === 'ΣΥΝΑΡΤΗΣΗ';
    const nameTok = this.expectIdent(isFunc ? 'όνομα συνάρτησης' : 'όνομα διαδικασίας');
    const params: A.Subprogram['params'] = [];
    if (this.isOp('(')) {
      this.advance();
      if (!this.isOp(')')) {
        for (;;) {
          const p = this.expectIdent('όνομα παραμέτρου');
          params.push({ name: p.text, key: p.value, loc: p.loc });
          if (!this.isOp(',')) break;
          this.advance();
        }
      }
      this.expectOp(')', 'στο τέλος της λίστας παραμέτρων');
    } else if (isFunc) {
      this.error('Αναμενόταν «(» με τη λίστα παραμέτρων της συνάρτησης');
    }
    let returnType: A.ScalarType | undefined;
    if (isFunc) {
      if (this.isOp(':')) {
        this.advance();
        const tt = this.t;
        if (tt.type === 'kw' && RET_TYPES[tt.value]) { this.advance(); returnType = RET_TYPES[tt.value]; }
        else this.error(`Αναμενόταν τύπος συνάρτησης (ΑΚΕΡΑΙΑ, ΠΡΑΓΜΑΤΙΚΗ, ΛΟΓΙΚΗ ή ΧΑΡΑΚΤΗΡΑΣ), αλλά βρέθηκε ${describeToken(tt)}`);
      } else if (this.dialect === 'glossa') {
        this.error('Αναμενόταν «:» και ο τύπος της συνάρτησης (π.χ. ΣΥΝΑΡΤΗΣΗ Μέγιστο(α, β): ΑΚΕΡΑΙΑ)');
      }
    }
    this.endOfLine('μετά την επικεφαλίδα');
    const sub: A.Subprogram = {
      kind: isFunc ? 'func' : 'proc', name: nameTok.text, key: nameTok.value, params, returnType,
      consts: [], vars: [], body: [], loc: span(startTok.loc, nameTok.loc), endLoc: startTok.loc,
    };
    if (this.dialect !== 'pseudo') this.parseDeclarations(sub);
    this.skipNl();
    if (this.isKw('ΑΡΧΗ')) { this.advance(); this.endOfLine('μετά την ΑΡΧΗ'); }
    else if (this.dialect === 'glossa') this.expectKw('ΑΡΧΗ', `πριν από τις εντολές ${isFunc ? 'της συνάρτησης' : 'της διαδικασίας'} ${nameTok.text}`);
    sub.body = this.parseBlock();
    const endKw = isFunc ? 'ΤΕΛΟΣ_ΣΥΝΑΡΤΗΣΗΣ' : 'ΤΕΛΟΣ_ΔΙΑΔΙΚΑΣΙΑΣ';
    sub.endLoc = this.expectKw(endKw, `για ${isFunc ? 'τη συνάρτηση' : 'τη διαδικασία'} ${nameTok.text} (γραμμή ${startTok.loc.line})`).loc;
    this.endOfLine();
    return sub;
  }

  // ---------- εντολές ----------
  private parseBlock(): A.Stmt[] {
    const out: A.Stmt[] = [];
    for (;;) {
      this.skipNl();
      const t = this.t;
      if (t.type === 'eof') return out;
      if (t.type === 'kw' && BLOCK_END.has(t.value)) return out;
      out.push(this.parseStatement());
    }
  }

  private closeBlock(kw: string, opener: Token): Loc {
    if (this.isKw(kw)) return this.advance().loc;
    const what = `${kw} για ${opener.value === 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ' || opener.value === 'ΕΠΑΝΑΛΑΒΕ' ? 'την' : 'το'} ${opener.value} της γραμμής ${opener.loc.line}`;
    this.error(`Αναμενόταν ${what}, αλλά βρέθηκε ${describeToken(this.t)}`);
  }

  private parseStatement(): A.Stmt {
    const t = this.t;
    const id = this.nextId++;
    let stmt: A.Stmt;
    if (t.type === 'ident') {
      const target = this.parseLValue();
      if (this.isOp('=')) this.error('Για την εκχώρηση τιμής χρησιμοποιείται το «←» (ή «<-»), όχι το «=»');
      if (this.isOp(':')) this.error('Για την εκχώρηση τιμής χρησιμοποιείται το «←» (ή «<-»)');
      if (!this.isOp('←')) {
        if (this.t.type === 'op' && this.t.value === '(') this.error(`Για κλήση διαδικασίας χρησιμοποιείται η εντολή ΚΑΛΕΣΕ ${t.text}(...)`);
        this.error(`Αναμενόταν «←» μετά το ${t.text}, αλλά βρέθηκε ${describeToken(this.t)}`);
      }
      this.advance();
      const value = this.parseExpr();
      stmt = { kind: 'assign', id, target, value, loc: span(t.loc, value.loc) };
    } else if (t.type === 'kw') {
      switch (t.value) {
        case 'ΔΙΑΒΑΣΕ': {
          this.advance();
          const targets = this.parseLValueList();
          stmt = { kind: 'read', id, targets, keyword: t.value, loc: span(t.loc, targets[targets.length - 1].loc) };
          break;
        }
        case 'ΓΡΑΨΕ': case 'ΕΜΦΑΝΙΣΕ': case 'ΕΚΤΥΠΩΣΕ': {
          this.advance();
          if (t.value !== 'ΓΡΑΨΕ' && this.dialect === 'glossa') this.dialectIssue(`Η εντολή ${t.value} ανήκει στην Ψευδογλώσσα· στη ΓΛΩΣΣΑ χρησιμοποιείται ΓΡΑΨΕ`, t.loc);
          const args: A.Expr[] = [];
          if (this.t.type !== 'nl' && this.t.type !== 'eof') {
            args.push(this.parseExpr());
            while (this.isOp(',')) { this.advance(); args.push(this.parseExpr()); }
          }
          stmt = { kind: 'write', id, args, keyword: t.value, loc: span(t.loc, args.length ? args[args.length - 1].loc : t.loc) };
          break;
        }
        case 'ΑΝ': stmt = this.parseIf(id); break;
        case 'ΕΠΙΛΕΞΕ': stmt = this.parseSelect(id); break;
        case 'ΓΙΑ': stmt = this.parseFor(id); break;
        case 'ΟΣΟ': {
          this.advance();
          const cond = this.parseExpr();
          this.expectKw('ΕΠΑΝΑΛΑΒΕ', 'μετά τη συνθήκη του ΟΣΟ');
          const body = this.parseBlock();
          const endLoc = this.closeBlock('ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', t);
          stmt = { kind: 'while', id, cond, body, endLoc, loc: span(t.loc, cond.loc) };
          break;
        }
        case 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ': case 'ΕΠΑΝΑΛΑΒΕ': {
          this.advance();
          if (t.value === 'ΕΠΑΝΑΛΑΒΕ') this.dialectIssue('Η επανάληψη ξεκινά με ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ ... ΜΕΧΡΙΣ_ΟΤΟΥ', t.loc);
          const body = this.parseBlock();
          const untilLoc = this.closeBlock('ΜΕΧΡΙΣ_ΟΤΟΥ', t);
          const cond = this.parseExpr();
          stmt = { kind: 'repeat', id, body, cond, untilLoc: span(untilLoc, cond.loc), loc: t.loc };
          break;
        }
        case 'ΚΑΛΕΣΕ': {
          this.advance();
          const nameTok = this.expectIdent('όνομα διαδικασίας');
          const args: A.Expr[] = [];
          let end = nameTok.loc;
          if (this.isOp('(')) {
            this.advance();
            if (!this.isOp(')')) {
              args.push(this.parseExpr());
              while (this.isOp(',')) { this.advance(); args.push(this.parseExpr()); }
            }
            end = this.expectOp(')', 'στο τέλος των ορισμάτων').loc;
          }
          stmt = { kind: 'callproc', id, name: nameTok.text, key: nameTok.value, args, loc: span(t.loc, end) };
          break;
        }
        case 'ΑΝΤΙΜΕΤΑΘΕΣΕ': {
          this.advance();
          if (this.dialect === 'glossa') this.dialectIssue('Η εντολή ΑΝΤΙΜΕΤΑΘΕΣΕ ανήκει στην Ψευδογλώσσα· στη ΓΛΩΣΣΑ η αντιμετάθεση γίνεται με βοηθητική μεταβλητή', t.loc);
          const a = this.parseLValue();
          this.expectOp(',', 'μεταξύ των δύο μεταβλητών της ΑΝΤΙΜΕΤΑΘΕΣΕ');
          const b = this.parseLValue();
          stmt = { kind: 'swap', id, a, b, loc: span(t.loc, b.loc) };
          break;
        }
        case 'ΔΕΔΟΜΕΝΑ': case 'ΑΠΟΤΕΛΕΣΜΑΤΑ': {
          this.advance();
          if (this.dialect === 'glossa') this.dialectIssue(`Το ${t.value} // ... // ανήκει στην Ψευδογλώσσα`, t.loc);
          this.expectOp('//', `μετά το ${t.value}`);
          const targets = this.parseLValueList();
          const end = this.expectOp('//', `στο τέλος του ${t.value}`).loc;
          stmt = t.value === 'ΔΕΔΟΜΕΝΑ'
            ? { kind: 'read', id, targets, keyword: t.value, loc: span(t.loc, end) }
            : { kind: 'results', id, targets, loc: span(t.loc, end) };
          break;
        }
        case 'ΑΡΧΗ':
          this.error('Μη αναμενόμενη ΑΡΧΗ — η ΑΡΧΗ εμφανίζεται μία φορά, μετά τις δηλώσεις');
        // eslint-disable-next-line no-fallthrough
        default:
          if (t.value === 'ΜΕΤΑΒΛΗΤΕΣ' || t.value === 'ΣΤΑΘΕΡΕΣ') this.error(`Το τμήμα ${t.value} πρέπει να βρίσκεται πριν από τις εντολές`);
          this.error(`Η λέξη ${t.text} δεν μπορεί να ξεκινά εντολή`);
      }
    } else {
      this.error(`Αναμενόταν εντολή, αλλά βρέθηκε ${describeToken(t)}`);
    }
    this.endOfLine();
    return stmt;
  }

  private parseLValue(): A.LValue {
    const nameTok = this.expectIdent('όνομα μεταβλητής');
    if (this.isOp('[')) {
      this.advance();
      const indices = [this.parseExpr()];
      while (this.isOp(',')) { this.advance(); indices.push(this.parseExpr()); }
      const end = this.expectOp(']', 'στο τέλος των δεικτών');
      return { kind: 'index', name: nameTok.text, key: nameTok.value, indices, loc: span(nameTok.loc, end.loc) };
    }
    return { kind: 'var', name: nameTok.text, key: nameTok.value, loc: nameTok.loc };
  }

  private parseLValueList(): A.LValue[] {
    const list = [this.parseLValue()];
    while (this.isOp(',')) { this.advance(); list.push(this.parseLValue()); }
    return list;
  }

  private parseIf(id: number): A.IfStmt {
    const t = this.advance();
    const branches: A.IfStmt['branches'] = [];
    const cond = this.parseExpr();
    this.expectKw('ΤΟΤΕ', 'μετά τη συνθήκη του ΑΝ');
    branches.push({ cond, body: this.parseBlock(), loc: span(t.loc, cond.loc) });
    let elseBody: A.Stmt[] | undefined;
    while (this.isKw('ΑΛΛΙΩΣ_ΑΝ')) {
      const et = this.advance();
      const c = this.parseExpr();
      this.expectKw('ΤΟΤΕ', 'μετά τη συνθήκη του ΑΛΛΙΩΣ_ΑΝ');
      branches.push({ cond: c, body: this.parseBlock(), loc: span(et.loc, c.loc) });
    }
    if (this.isKw('ΑΛΛΙΩΣ')) {
      this.advance();
      if (this.isKw('ΑΝ')) this.error('Γράψτε ΑΛΛΙΩΣ_ΑΝ (με κάτω παύλα) ή τοποθετήστε το ΑΝ σε νέα γραμμή με δικό του ΤΕΛΟΣ_ΑΝ');
      elseBody = this.parseBlock();
    }
    const endLoc = this.closeBlock('ΤΕΛΟΣ_ΑΝ', t);
    return { kind: 'if', id, branches, elseBody, endLoc, loc: branches[0].loc };
  }

  private parseSelect(id: number): A.SelectStmt {
    const t = this.advance();
    const expr = this.parseExpr();
    this.endOfLine('μετά την έκφραση του ΕΠΙΛΕΞΕ');
    this.skipNl();
    const cases: A.SelectStmt['cases'] = [];
    let elseBody: A.Stmt[] | undefined;
    while (this.isKw('ΠΕΡΙΠΤΩΣΗ')) {
      const ct = this.advance();
      if (this.isKw('ΑΛΛΙΩΣ')) {
        this.advance();
        elseBody = this.parseBlock();
        break;
      }
      const tests: A.CaseTest[] = [];
      for (;;) {
        if (this.t.type === 'op' && CMP_OPS.has(this.t.value)) {
          const op = this.advance().value as '=';
          tests.push({ kind: 'cmp', op, value: this.parseAdditive() });
        } else {
          const v = this.parseAdditive();
          if (this.isOp('..')) { this.advance(); tests.push({ kind: 'range', from: v, to: this.parseAdditive() }); }
          else tests.push({ kind: 'value', value: v });
        }
        if (!this.isOp(',')) break;
        this.advance();
      }
      const lt = tests[tests.length - 1];
      const endLoc = lt.kind === 'range' ? lt.to.loc : lt.value.loc;
      cases.push({ tests, body: this.parseBlock(), loc: span(ct.loc, endLoc) });
    }
    if (!cases.length && !elseBody && !this.isKw('ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ')) this.error(`Αναμενόταν ΠΕΡΙΠΤΩΣΗ, αλλά βρέθηκε ${describeToken(this.t)}`);
    const endLoc = this.closeBlock('ΤΕΛΟΣ_ΕΠΙΛΟΓΩΝ', t);
    return { kind: 'select', id, expr, cases, elseBody, endLoc, loc: span(t.loc, expr.loc) };
  }

  private parseFor(id: number): A.ForStmt {
    const t = this.advance();
    const counter = this.parseLValue();
    this.expectKw('ΑΠΟ', 'μετά τη μεταβλητή του ΓΙΑ');
    const from = this.parseExpr();
    this.expectKw('ΜΕΧΡΙ', 'στην εντολή ΓΙΑ');
    const to = this.parseExpr();
    let step: A.Expr | undefined;
    let headEnd = to.loc;
    if (this.isKw('ΜΕ_ΒΗΜΑ')) {
      this.advance(); step = this.parseExpr(); headEnd = step.loc;
    } else if (this.t.type === 'ident' && this.t.value === 'ΜΕ' && this.peek().type === 'ident' && ['ΒΗΜΑ', 'ΒΉΜΑ'].includes(this.peek().value)) {
      this.dialectIssue('Το βήμα γράφεται ΜΕ_ΒΗΜΑ (με κάτω παύλα)', this.t.loc);
      this.advance(); this.advance(); step = this.parseExpr(); headEnd = step.loc;
    }
    const body = this.parseBlock();
    const endLoc = this.closeBlock('ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ', t);
    return { kind: 'for', id, counter, from, to, step, body, endLoc, loc: span(t.loc, headEnd) };
  }

  // ---------- εκφράσεις ----------
  parseExpr(): A.Expr {
    let left = this.parseAnd();
    while (this.isKw('Η')) {
      this.advance();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'Η', left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parseAnd(): A.Expr {
    let left = this.parseNot();
    while (this.isKw('ΚΑΙ')) {
      this.advance();
      const right = this.parseNot();
      left = { kind: 'binary', op: 'ΚΑΙ', left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parseNot(): A.Expr {
    if (this.isKw('ΟΧΙ')) {
      const t = this.advance();
      const operand = this.parseNot();
      return { kind: 'unary', op: 'ΟΧΙ', operand, loc: span(t.loc, operand.loc) };
    }
    return this.parseComparison();
  }
  private parseComparison(): A.Expr {
    let left = this.parseAdditive();
    while (this.t.type === 'op' && CMP_OPS.has(this.t.value)) {
      const op = this.advance().value as A.BinOp;
      const right = this.parseAdditive();
      left = { kind: 'binary', op, left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parseAdditive(): A.Expr {
    let left = this.parseMultiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.advance().value as A.BinOp;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parseMultiplicative(): A.Expr {
    let left = this.parseUnary();
    while (this.isOp('*') || this.isOp('/') || this.isKw('DIV') || this.isKw('MOD')) {
      const op = this.advance().value as A.BinOp;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parseUnary(): A.Expr {
    if (this.isOp('-') || this.isOp('+')) {
      const t = this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: t.value as '-', operand, loc: span(t.loc, operand.loc) };
    }
    return this.parsePower();
  }
  private parsePower(): A.Expr {
    let left = this.parseAtom();
    while (this.isOp('^')) {
      this.advance();
      const right = this.parsePowerOperand();
      left = { kind: 'binary', op: '^', left, right, loc: span(left.loc, right.loc) };
    }
    return left;
  }
  private parsePowerOperand(): A.Expr {
    if (this.isOp('-') || this.isOp('+')) {
      const t = this.advance();
      const operand = this.parsePowerOperand();
      return { kind: 'unary', op: t.value as '-', operand, loc: span(t.loc, operand.loc) };
    }
    return this.parseAtom();
  }
  private parseAtom(): A.Expr {
    const t = this.t;
    switch (t.type) {
      case 'num':
        this.advance();
        return { kind: 'num', value: Number(t.value), isInt: !!t.isInt, loc: t.loc };
      case 'str':
        this.advance();
        return { kind: 'str', value: t.value, loc: t.loc };
      case 'kw':
        if (t.value === 'ΑΛΗΘΗΣ' || t.value === 'ΨΕΥΔΗΣ') {
          this.advance();
          return { kind: 'bool', value: t.value === 'ΑΛΗΘΗΣ', loc: t.loc };
        }
        this.error(`Αναμενόταν τιμή ή μεταβλητή, αλλά βρέθηκε η λέξη-κλειδί ${t.text}`);
      // eslint-disable-next-line no-fallthrough
      case 'ident': {
        this.advance();
        if (this.isOp('[')) {
          this.advance();
          const indices = [this.parseExpr()];
          while (this.isOp(',')) { this.advance(); indices.push(this.parseExpr()); }
          const end = this.expectOp(']', 'στο τέλος των δεικτών');
          return { kind: 'index', name: t.text, key: t.value, indices, loc: span(t.loc, end.loc) };
        }
        if (this.isOp('(')) {
          this.advance();
          const args: A.Expr[] = [];
          if (!this.isOp(')')) {
            args.push(this.parseExpr());
            while (this.isOp(',')) { this.advance(); args.push(this.parseExpr()); }
          }
          const end = this.expectOp(')', `στην κλήση της ${t.text}`);
          return { kind: 'call', name: t.text, key: t.value, args, loc: span(t.loc, end.loc) };
        }
        return { kind: 'var', name: t.text, key: t.value, loc: t.loc };
      }
      case 'op':
        if (t.value === '(') {
          this.advance();
          const e = this.parseExpr();
          this.expectOp(')', 'για να κλείσει η παρένθεση');
          return e;
        }
        this.error(`Αναμενόταν τιμή ή μεταβλητή, αλλά βρέθηκε ${describeToken(t)}`);
      // eslint-disable-next-line no-fallthrough
      default:
        this.error(`Η έκφραση είναι ελλιπής — αναμενόταν τιμή ή μεταβλητή, αλλά βρέθηκε ${describeToken(t)}`);
    }
  }
}
