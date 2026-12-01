import type { Mode, Separator } from '../engine';

export type Theme = 'system' | 'light' | 'dark';
export type Preset = 'simple' | 'debug' | 'teaching' | 'arrays' | 'custom';
export type PanelId = 'variables' | 'flowchart' | 'trace' | 'arrays' | 'input';
export interface Panels { input: boolean; keywords: boolean; variables: boolean; flowchart: boolean; trace: boolean; arrays: boolean; debugbar: boolean; dictation: boolean }

export interface Prefs {
  theme: Theme;
  fontSize: number;
  wrap: boolean;
  mode: Mode;
  /** Προαιρετικά πάνελ — όλα κρυφά αρχικά. */
  panels: Panels;
  preset: Preset;
  split: number; // ποσοστό πλάτους επεξεργαστή (desktop)
  dockW: number; // πλάτος πάνελ εργαλείων σε px (desktop)
  dockTab: PanelId;
  speedMs: number;
  watch: string[];
  showPrev: boolean;
  trace: { changesOnly: boolean; cols: string[] };
  input: {
    mode: 'interactive' | 'text' | 'file';
    text: string;
    fileText: string;
    fileName: string;
    separator: Separator;
    decimalComma: boolean;
    onExhausted: 'error' | 'ask';
  };
}

const KEY = 'aepp.prefs.v1';
export const DEFAULT_PREFS: Prefs = {
  theme: 'system',
  fontSize: 15,
  wrap: false,
  mode: 'auto',
  panels: { input: false, keywords: false, variables: false, flowchart: false, trace: false, arrays: false, debugbar: false, dictation: false },
  preset: 'simple',
  split: 58,
  dockW: 400,
  dockTab: 'variables',
  speedMs: 0,
  watch: [],
  showPrev: false,
  trace: { changesOnly: false, cols: [] },
  input: { mode: 'interactive', text: '', fileText: '', fileName: '', separator: 'auto', decimalComma: false, onExhausted: 'error' },
};

const OFF: Panels = { input: false, keywords: false, variables: false, flowchart: false, trace: false, arrays: false, debugbar: false, dictation: false };
export const PRESETS: Record<Exclude<Preset, 'custom'>, { label: string; panels: Panels }> = {
  simple: { label: 'Απλή (επεξεργαστής + έξοδος)', panels: { ...OFF } },
  debug: { label: 'Αποσφαλμάτωση', panels: { ...OFF, debugbar: true, variables: true } },
  teaching: { label: 'Διδασκαλία', panels: { ...OFF, debugbar: true, variables: true, flowchart: true, keywords: true } },
  arrays: { label: 'Πίνακες', panels: { ...OFF, debugbar: true, variables: true, arrays: true, input: true } },
};

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function safeSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ιδιωτική περιήγηση / γεμάτος χώρος */ }
}
export function safeRead(key: string) { return safeGet(key); }

export function loadPrefs(): Prefs {
  const raw = safeGet(KEY);
  if (!raw) return structuredClone(DEFAULT_PREFS);
  try {
    const p = JSON.parse(raw) as Partial<Prefs>;
    return { ...DEFAULT_PREFS, ...p, panels: { ...DEFAULT_PREFS.panels, ...p.panels }, input: { ...DEFAULT_PREFS.input, ...p.input }, trace: { ...DEFAULT_PREFS.trace, ...p.trace } };
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function savePrefs(p: Prefs) {
  clearTimeout(timer);
  timer = setTimeout(() => safeSet(KEY, JSON.stringify(p)), 200);
}
