// Χρήση: npm run run-file -- αρχείο.glo [--mode auto|glossa|pseudo|fragment] [--input "1 2 3"]
import { readFileSync } from 'node:fs';
import { runProgram, formatDiagnostic, parseDataset, type Mode } from '../src/engine';
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('Δώστε αρχείο'); process.exit(2); }
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const input = opt('input') ? parseDataset(opt('input')!, { separator: 'auto', decimalComma: false }).values : [];
const r = runProgram(readFileSync(file, 'utf8'), { mode: (opt('mode') ?? 'auto') as Mode, input });
for (const l of r.output) console.log(l);
for (const d of r.diagnostics.filter((d) => d.severity === 'warning')) console.error(formatDiagnostic(d));
if (r.error) { console.error(formatDiagnostic(r.error)); process.exit(1); }
