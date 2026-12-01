import type * as A from '../engine/ast';

/** Για κάθε πίνακα (κεφαλαία) και διάσταση (0-based): τα ονόματα απλών μεταβλητών που χρησιμοποιούνται ως δείκτες στον κώδικα. */
export type IndexUses = Map<string, Map<number, Set<string>>>;

/** Στατική ανάλυση του AST: ποιες μεταβλητές χρησιμοποιούνται ως δείκτες ποιου πίνακα (για τους «δείκτες παρακολούθησης»). */
export function collectIndexUses(program: A.Program): IndexUses {
  const out: IndexUses = new Map();
  const add = (arr: string, dim: number, name: string) => {
    const m = out.get(arr) ?? new Map<number, Set<string>>();
    const s = m.get(dim) ?? new Set<string>();
    s.add(name);
    m.set(dim, s);
    out.set(arr, m);
  };
  const expr = (e: A.Expr | undefined): void => {
    if (!e) return;
    switch (e.kind) {
      case 'index':
        e.indices.forEach((ix, d) => {
          if (ix.kind === 'var') add(e.key, d, ix.name);
          else if (ix.kind === 'binary' && (ix.op === '+' || ix.op === '-') && ix.left.kind === 'var' && ix.right.kind === 'num') add(e.key, d, ix.left.name);
          expr(ix);
        });
        break;
      case 'call': e.args.forEach(expr); break;
      case 'unary': expr(e.operand); break;
      case 'binary': expr(e.left); expr(e.right); break;
      default: break;
    }
  };
  const stmts = (list: A.Stmt[]): void => {
    for (const s of list) {
      switch (s.kind) {
        case 'assign': expr(s.target); expr(s.value); break;
        case 'read': case 'results': s.targets.forEach(expr); break;
        case 'write': s.args.forEach(expr); break;
        case 'if': s.branches.forEach((b) => { expr(b.cond); stmts(b.body); }); if (s.elseBody) stmts(s.elseBody); break;
        case 'select': expr(s.expr); s.cases.forEach((c) => stmts(c.body)); if (s.elseBody) stmts(s.elseBody); break;
        case 'for': expr(s.counter); expr(s.from); expr(s.to); expr(s.step); stmts(s.body); break;
        case 'while': expr(s.cond); stmts(s.body); break;
        case 'repeat': stmts(s.body); expr(s.cond); break;
        case 'callproc': s.args.forEach(expr); break;
        case 'swap': expr(s.a); expr(s.b); break;
      }
    }
  };
  stmts(program.body);
  program.subprograms.forEach((sp) => stmts(sp.body));
  return out;
}
