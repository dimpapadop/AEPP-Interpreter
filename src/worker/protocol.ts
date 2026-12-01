import type { TraceBatch } from '../trace/trace';
import type { CondSnap, Diagnostic, Limits, Mode, OutputLine, Phase, Snapshot, StaticType, Value } from '../engine';

/** Ποια προαιρετικά πάνελ ζητούν δεδομένα (όσα δεν ζητούνται, δεν υπολογίζονται ούτε αποστέλλονται). */
export interface Observe { vars: boolean; trace: boolean; arrays: boolean }
export const NO_OBSERVE: Observe = { vars: false, trace: false, arrays: false };

/** Θέση εκτέλεσης: η επόμενη εντολή που πρόκειται να εκτελεστεί. */
export interface At { line: number; stmt: number; ph?: Phase; sub: string | null; steps: number; depth: number; cond?: CondSnap }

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
      /** 'step': ξεκινά σε παύση πριν από την πρώτη εντολή. */
      start: 'run' | 'step';
      breakpoints: number[];
      /** Καθυστέρηση ανά βήμα σε ms (0 = κανονική ταχύτητα). */
      speedMs: number;
      observe: Observe;
    }
  | { type: 'input'; value: string }
  | { type: 'ctl'; action: 'pause' | 'resume' | 'step' }
  | { type: 'breakpoints'; lines: number[] }
  | { type: 'speed'; ms: number }
  | { type: 'observe'; observe: Observe };

export type PauseReason = 'start' | 'step' | 'breakpoint' | 'pause';

/** Μηνύματα worker → κύριο νήμα. */
export type FromWorker =
  | { type: 'output'; lines: OutputLine[] }
  | { type: 'input-request'; name: string; varType: StaticType; line: number; at: At; snap?: Snapshot }
  | { type: 'progress'; steps: number; line: number; consumed: number }
  | { type: 'paused'; reason: PauseReason; at: At; snap?: Snapshot; consumed: number }
  | { type: 'active'; at: At; snap?: Snapshot; consumed: number }
  | { type: 'snapshot'; at: At; snap: Snapshot }
  | { type: 'trace'; batch: TraceBatch }
  | { type: 'done'; status: 'done' | 'error'; error?: Diagnostic; diagnostics: Diagnostic[]; steps: number; consumed: number; elapsedMs: number; snap?: Snapshot; at?: At };
