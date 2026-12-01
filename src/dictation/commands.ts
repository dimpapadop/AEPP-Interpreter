import { norm } from './text';

/** Κατάσταση του κειμένου υπαγόρευσης (ό,τι «ακούστηκε») και ιστορικό για αναίρεση ανά φράση. */
export interface VoiceState { raw: string; history: string[] }
export const emptyVoice = (): VoiceState => ({ raw: '', history: [] });

type Cmd = 'newline' | 'delword' | 'delline' | 'undo';
const CMDS: [string, Cmd][] = ([
  ['νεα γραμμη', 'newline'], ['αλλαγη γραμμης', 'newline'], ['επομενη γραμμη', 'newline'],
  ['σβησε τελευταια λεξη', 'delword'], ['διαγραφη τελευταιας λεξης', 'delword'], ['σβησε λεξη', 'delword'],
  ['σβησε γραμμη', 'delline'], ['διαγραφη γραμμης', 'delline'], ['σβησε τελευταια γραμμη', 'delline'],
  ['αναιρεση', 'undo'], ['αναιρεσε', 'undo'],
] as [string, Cmd][]).map(([p, c]) => [norm(p), c] as [string, Cmd]).sort((a, b) => b[0].split(' ').length - a[0].split(' ').length);

function append(raw: string, text: string): string {
  const t = text.trim();
  if (!t) return raw;
  return !raw || raw.endsWith('\n') ? raw + t : `${raw} ${t}`;
}

/** Εφαρμόζει μια φράση ομιλίας: κείμενο προστίθεται, οι εντολές «νέα γραμμή», «σβήσε τελευταία λέξη», «σβήσε γραμμή», «αναίρεση» εκτελούνται. */
export function applyUtterance(state: VoiceState, utterance: string): VoiceState {
  const words = utterance.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return state;
  const nw = words.map(norm);
  let raw = state.raw;
  const history = [...state.history, state.raw];
  let pending: string[] = [];
  const flush = () => { raw = append(raw, pending.join(' ')); pending = []; };
  for (let i = 0; i < words.length;) {
    const hit = CMDS.find(([p]) => { const pw = p.split(' '); return pw.every((w, k) => nw[i + k] === w); });
    if (!hit) { pending.push(words[i]); i++; continue; }
    flush();
    i += hit[0].split(' ').length;
    switch (hit[1]) {
      case 'newline': raw = raw.replace(/[ \t]+$/, '') + (raw.endsWith('\n') || !raw ? '' : '\n'); break;
      case 'delword': raw = raw.replace(/\s*\S+\s*$/, (m) => (m.includes('\n') && m.trim() === '' ? m : '')); if (raw && !raw.endsWith('\n')) raw = raw.replace(/\s+$/, ' '); break;
      case 'delline': raw = raw.replace(/\n$/, '').replace(/[^\n]*$/, ''); break;
      case 'undo': { const prev = history.length > 1 ? history[history.length - 2] : ''; raw = prev; history.length = Math.max(0, history.length - 2); break; }
    }
  }
  flush();
  return { raw, history };
}
