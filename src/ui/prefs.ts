import type { Mode, Separator } from '../engine';

export type Theme = 'system' | 'light' | 'dark';
export type Preset = 'simple' | 'teaching' | 'custom';

export interface Prefs {
  theme: Theme;
  fontSize: number;
  wrap: boolean;
  mode: Mode;
  /** Προαιρετικά πάνελ — όλα κρυφά αρχικά. */
  panels: { input: boolean; keywords: boolean };
  preset: Preset;
  split: number; // ποσοστό πλάτους επεξεργαστή (desktop)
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
  panels: { input: false, keywords: false },
  preset: 'simple',
  split: 58,
  input: { mode: 'interactive', text: '', fileText: '', fileName: '', separator: 'auto', decimalComma: false, onExhausted: 'error' },
};

export const PRESETS: Record<Exclude<Preset, 'custom'>, { label: string; panels: Prefs['panels'] }> = {
  simple: { label: 'Απλό (επεξεργαστής + έξοδος)', panels: { input: false, keywords: false } },
  teaching: { label: 'Διδασκαλία (+ δεδομένα, σύμβολα)', panels: { input: true, keywords: true } },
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
    return { ...DEFAULT_PREFS, ...p, panels: { ...DEFAULT_PREFS.panels, ...p.panels }, input: { ...DEFAULT_PREFS.input, ...p.input } };
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function savePrefs(p: Prefs) {
  clearTimeout(timer);
  timer = setTimeout(() => safeSet(KEY, JSON.stringify(p)), 200);
}
