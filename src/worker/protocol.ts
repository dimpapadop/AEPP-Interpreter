import type { Diagnostic, Limits, Mode, OutputLine, StaticType, Value } from '../engine';

/** Μηνύματα κύριου νήματος → worker. */
export type ToWorker =
  | {
      type: 'run';
      source: string;
      mode: Mode;
      input: { interactive: boolean; values: string[]; onExhausted: 'error' | 'ask' };
      decimalComma: boolean;
      initialValues?: Record<string, Value>;
      limits?: Partial<Limits>;
    }
  | { type: 'input'; value: string };

/** Μηνύματα worker → κύριο νήμα. */
export type FromWorker =
  | { type: 'output'; lines: OutputLine[] }
  | { type: 'input-request'; name: string; varType: StaticType; line: number }
  | { type: 'progress'; steps: number; line: number; consumed: number }
  | { type: 'done'; status: 'done' | 'error'; error?: Diagnostic; diagnostics: Diagnostic[]; steps: number; consumed: number; elapsedMs: number };
