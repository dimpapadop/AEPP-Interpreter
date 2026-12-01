import type { Loc } from './errors';

/** Τμήμα του πηγαίου κώδικα σύμφωνα με τη θέση (πολλαπλά κενά συμπτύσσονται). */
export function sliceLoc(src: string | string[], loc: Loc | undefined): string {
  if (!loc) return '';
  const lines = Array.isArray(src) ? src : src.split('\n');
  if (loc.line < 1 || loc.line > lines.length) return '';
  let text: string;
  if (loc.endLine === loc.line) text = lines[loc.line - 1].slice(loc.col - 1, loc.endCol - 1);
  else text = [lines[loc.line - 1].slice(loc.col - 1), ...lines.slice(loc.line, loc.endLine - 1), lines[loc.endLine - 1]?.slice(0, loc.endCol - 1) ?? ''].join(' ');
  return text.replace(/\s+/g, ' ').trim();
}
