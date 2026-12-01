/** Δημόσιο API της headless μηχανής (χωρίς εξαρτήσεις DOM). */
export * from './ast';
export * from './errors';
export { tokenize, KEYWORDS, normalizeWord } from './lexer';
export { parse } from './parser';
export { analyze, type Analysis, type FreeVariable } from './semantic';
export { Interpreter, type ReadRequest, type Frame, type Cell } from './interpreter';
export * from './values';
export * from './input';
export * from './session';
export * from './snapshot';
export { condText, type TraceEvent, type StepYield, type Phase, type LastCond } from './interpreter';
export { sliceLoc } from './source';
export { formatSource } from './format';
