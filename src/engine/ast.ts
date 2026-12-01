import type { Loc } from './errors';

export type ScalarType = 'int' | 'real' | 'bool' | 'str';
/** 'any' = δυναμικός τύπος (Ψευδογλώσσα / αδήλωτη μεταβλητή τμήματος κώδικα). */
export type StaticType = ScalarType | 'any';

export const TYPE_LABEL: Record<StaticType, string> = {
  int: 'ΑΚΕΡΑΙΑ', real: 'ΠΡΑΓΜΑΤΙΚΗ', bool: 'ΛΟΓΙΚΗ', str: 'ΧΑΡΑΚΤΗΡΑΣ', any: 'χωρίς δηλωμένο τύπο',
};

export type Dialect = 'glossa' | 'pseudo' | 'fragment';
export type Mode = 'auto' | 'glossa' | 'pseudo' | 'fragment';

// ---------- Εκφράσεις ----------
interface ExprBase { loc: Loc; /** Ορίζεται από τη σημασιολογική ανάλυση. */ type?: StaticType; /** Περιέχει κλήση συνάρτησης χρήστη. */ hasCall?: boolean }
export interface NumLit extends ExprBase { kind: 'num'; value: number; isInt: boolean }
export interface StrLit extends ExprBase { kind: 'str'; value: string }
export interface BoolLit extends ExprBase { kind: 'bool'; value: boolean }
export interface VarRef extends ExprBase { kind: 'var'; name: string; key: string }
export interface IndexRef extends ExprBase { kind: 'index'; name: string; key: string; indices: Expr[] }
export interface CallExpr extends ExprBase { kind: 'call'; name: string; key: string; args: Expr[]; builtin?: boolean }
export interface UnaryExpr extends ExprBase { kind: 'unary'; op: '-' | '+' | 'ΟΧΙ'; operand: Expr }
export type BinOp = '+' | '-' | '*' | '/' | 'DIV' | 'MOD' | '^' | '=' | '<>' | '<' | '>' | '<=' | '>=' | 'ΚΑΙ' | 'Η';
export interface BinaryExpr extends ExprBase { kind: 'binary'; op: BinOp; left: Expr; right: Expr }
export type Expr = NumLit | StrLit | BoolLit | VarRef | IndexRef | CallExpr | UnaryExpr | BinaryExpr;
export type LValue = VarRef | IndexRef;

// ---------- Εντολές ----------
interface StmtBase { id: number; loc: Loc; /** Προσωρινή αποθήκευση αντικειμένων βήματος (βελτιστοποίηση διερμηνευτή). */ ys?: Record<string, object> }
export interface AssignStmt extends StmtBase { kind: 'assign'; target: LValue; value: Expr }
export interface ReadStmt extends StmtBase { kind: 'read'; targets: LValue[]; keyword: string }
export interface WriteStmt extends StmtBase { kind: 'write'; args: Expr[]; keyword: string }
export interface IfStmt extends StmtBase { kind: 'if'; branches: { cond: Expr; body: Stmt[]; loc: Loc }[]; elseBody?: Stmt[]; endLoc: Loc }
export type CaseTest =
  | { kind: 'value'; value: Expr }
  | { kind: 'cmp'; op: '=' | '<>' | '<' | '>' | '<=' | '>='; value: Expr }
  | { kind: 'range'; from: Expr; to: Expr };
export interface SelectStmt extends StmtBase { kind: 'select'; expr: Expr; cases: { tests: CaseTest[]; body: Stmt[]; loc: Loc }[]; elseBody?: Stmt[]; endLoc: Loc }
export interface ForStmt extends StmtBase { kind: 'for'; counter: LValue; from: Expr; to: Expr; step?: Expr; body: Stmt[]; endLoc: Loc }
export interface WhileStmt extends StmtBase { kind: 'while'; cond: Expr; body: Stmt[]; endLoc: Loc }
export interface RepeatStmt extends StmtBase { kind: 'repeat'; body: Stmt[]; cond: Expr; untilLoc: Loc }
export interface CallStmt extends StmtBase { kind: 'callproc'; name: string; key: string; args: Expr[] }
export interface SwapStmt extends StmtBase { kind: 'swap'; a: LValue; b: LValue }
export interface ResultsStmt extends StmtBase { kind: 'results'; targets: LValue[] }
export type Stmt = AssignStmt | ReadStmt | WriteStmt | IfStmt | SelectStmt | ForStmt | WhileStmt | RepeatStmt | CallStmt | SwapStmt | ResultsStmt;

// ---------- Δηλώσεις ----------
export interface ConstDecl { name: string; key: string; value: Expr; loc: Loc }
export interface VarDecl { name: string; key: string; type: ScalarType; dims: Expr[]; loc: Loc }

export interface Subprogram {
  kind: 'proc' | 'func';
  name: string;
  key: string;
  params: { name: string; key: string; loc: Loc }[];
  returnType?: ScalarType;
  consts: ConstDecl[];
  vars: VarDecl[];
  body: Stmt[];
  loc: Loc;
  endLoc: Loc;
}

export interface Program {
  dialect: Dialect;
  /** 'program' = ΠΡΟΓΡΑΜΜΑ, 'algorithm' = ΑΛΓΟΡΙΘΜΟΣ, 'fragment' = αυτοτελές τμήμα κώδικα. */
  form: 'program' | 'algorithm' | 'fragment';
  name?: string;
  consts: ConstDecl[];
  vars: VarDecl[];
  body: Stmt[];
  subprograms: Subprogram[];
  /** Πλήθος εντολών (ids 0..stmtCount-1). */
  stmtCount: number;
}
