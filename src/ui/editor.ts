import { EditorState, Compartment, StateEffect, StateField, RangeSet, RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  highlightSpecialChars, Decoration, type DecorationSet, rectangularSelection, crosshairCursor, gutter, GutterMarker,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches, search } from '@codemirror/search';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { HighlightStyle, syntaxHighlighting, indentUnit, bracketMatching, indentOnInput } from '@codemirror/language';
import { linter, lintGutter, setDiagnostics, type Diagnostic as CMDiagnostic } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { glossaLanguage, glossaCompletions } from './language';
import type { Diagnostic } from '../engine';
import { planInsert } from '../dictation/place';

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--syn-kw)', fontWeight: '600' },
  { tag: t.definitionKeyword, color: 'var(--syn-def)', fontWeight: '700' },
  { tag: t.operatorKeyword, color: 'var(--syn-opkw)', fontWeight: '600' },
  { tag: t.typeName, color: 'var(--syn-type)', fontWeight: '600' },
  { tag: t.atom, color: 'var(--syn-atom)', fontWeight: '600' },
  { tag: t.number, color: 'var(--syn-num)' },
  { tag: t.string, color: 'var(--syn-str)' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.operator, t.arithmeticOperator], color: 'var(--syn-op)' },
  { tag: t.standard(t.variableName), color: 'var(--syn-fn)' },
  { tag: t.variableName, color: 'var(--syn-var)' },
  { tag: t.meta, color: 'var(--syn-comment)' },
]);

/** Ελληνικές φράσεις για τα πάνελ του CodeMirror (αναζήτηση, σφάλματα κ.λπ.). */
const greekPhrases = EditorState.phrases.of({
  'Find': 'Εύρεση', 'Replace': 'Αντικατάσταση', 'next': 'επόμενο', 'previous': 'προηγούμενο', 'all': 'όλα',
  'match case': 'πεζά/κεφαλαία', 'by word': 'ολόκληρη λέξη', 'regexp': 'κανονική έκφραση', 'replace': 'αντικατάσταση',
  'replace all': 'αντικατάσταση όλων', 'close': 'κλείσιμο', 'current match': 'τρέχον', 'on line': 'στη γραμμή',
  'replaced match on line $': 'αντικαταστάθηκε στη γραμμή $', 'replaced $ matches': 'αντικαταστάθηκαν $',
  'Go to line': 'Μετάβαση στη γραμμή', 'go': 'μετάβαση', 'Diagnostics': 'Διαγνωστικά', 'No diagnostics': 'Κανένα διαγνωστικό',
  'Folded lines': 'Διπλωμένες γραμμές', 'Unfolded lines': 'Ξεδιπλωμένες γραμμές', 'Selection deleted': 'Η επιλογή διαγράφηκε',
});

// ---------- Επισήμανση γραμμής σφάλματος εκτέλεσης ----------
const setErrorLine = StateEffect.define<number | null>();
const errorLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setErrorLine)) {
        if (e.value === null || e.value < 1 || e.value > tr.state.doc.lines) deco = Decoration.none;
        else deco = Decoration.set([Decoration.line({ class: 'cm-errorLine' }).range(tr.state.doc.line(e.value).from)]);
      }
    }
    if (tr.docChanged) deco = Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------- Σημεία διακοπής (breakpoints) ----------
class BpMarker extends GutterMarker {
  toDOM() { const d = document.createElement('div'); d.className = 'cm-bp'; d.title = 'Σημείο διακοπής'; return d; }
}
const bpMarker = new BpMarker();
const toggleBp = StateEffect.define<{ pos: number; on: boolean }>({ map: (v, ch) => ({ pos: ch.mapPos(v.pos), on: v.on }) });
const setBps = StateEffect.define<number[]>();
const bpField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(toggleBp)) {
        if (e.value.on) set = set.update({ add: [bpMarker.range(e.value.pos)] });
        else set = set.update({ filter: (from) => from !== e.value.pos });
      } else if (e.is(setBps)) {
        const b = new RangeSetBuilder<GutterMarker>();
        for (const ln of [...e.value].sort((a, c) => a - c)) if (ln >= 1 && ln <= tr.state.doc.lines) b.add(tr.state.doc.line(ln).from, tr.state.doc.line(ln).from, bpMarker);
        set = b.finish();
      }
    }
    return set;
  },
});
function bpLines(state: EditorState): number[] {
  const out: number[] = [];
  const it = state.field(bpField).iter();
  const seen = new Set<number>();
  while (it.value) { const ln = state.doc.lineAt(it.from).number; if (!seen.has(ln)) { seen.add(ln); out.push(ln); } it.next(); }
  return out;
}

// ---------- Ενεργή γραμμή εκτέλεσης ----------
const setExecLine = StateEffect.define<number | null>();
const execLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setExecLine)) {
        if (e.value === null || e.value < 1 || e.value > tr.state.doc.lines) deco = Decoration.none;
        else deco = Decoration.set([Decoration.line({ class: 'cm-execLine' }).range(tr.state.doc.line(e.value).from)]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export interface EditorOptions {
  parent: HTMLElement;
  doc: string;
  fontSize: number;
  wrap: boolean;
  onChange: (doc: string) => void;
  lint: (doc: string) => Diagnostic[];
  onRun: () => void;
  onStop: () => void;
  onSave: () => void;
}

export function toCM(state: EditorState, d: Diagnostic): CMDiagnostic | null {
  if (!d.loc) return null;
  const doc = state.doc;
  const ln = Math.min(Math.max(d.loc.line, 1), doc.lines);
  const line = doc.line(ln);
  let from = line.from + Math.max(0, d.loc.col - 1);
  let to = d.loc.endLine === d.loc.line ? line.from + Math.max(0, d.loc.endCol - 1) : line.to;
  from = Math.min(from, line.to);
  to = Math.min(Math.max(to, from), line.to);
  if (from === to) { from = line.from + (line.text.length - line.text.trimStart().length); to = line.to; }
  return { from, to, severity: d.severity, message: d.message };
}

export class CodeEditor {
  readonly view: EditorView;
  private wrapC = new Compartment();
  private fontC = new Compartment();
  private lastBps = '';
  onBreakpointsChanged?: (lines: number[]) => void;

  constructor(opts: EditorOptions) {
    const runKeys = keymap.of([
      { key: 'Mod-Enter', run: () => { opts.onRun(); return true; } },
      { key: 'F5', run: () => { opts.onRun(); return true; }, preventDefault: true },
      { key: 'Shift-F5', run: () => { opts.onStop(); return true; }, preventDefault: true },
      { key: 'F9', run: () => { this.toggleBreakpointAtCursor(); return true; }, preventDefault: true },
      { key: 'Mod-s', run: () => { opts.onSave(); return true; }, preventDefault: true },
    ]);
    const extensions: Extension[] = [
      greekPhrases,
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      indentUnit.of('  '),
      EditorState.tabSize.of(4),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      glossaLanguage,
      syntaxHighlighting(highlight),
      autocompletion({ override: [glossaCompletions], icons: false, activateOnTypingDelay: 120 }),
      linter((v) => opts.lint(v.state.doc.toString()).map((d) => toCM(v.state, d)).filter((x): x is CMDiagnostic => !!x), { delay: 400 }),
      lintGutter(),
      errorLineField,
      execLineField,
      bpField,
      gutter({
        class: 'cm-bpGutter',
        markers: (v) => v.state.field(bpField),
        initialSpacer: () => bpMarker,
        domEventHandlers: {
          mousedown(view, line, ev) {
            ev.preventDefault();
            const on = !bpLines(view.state).includes(view.state.doc.lineAt(line.from).number);
            view.dispatch({ effects: toggleBp.of({ pos: line.from, on }) });
            return true;
          },
        },
      }),
      runKeys,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
      this.wrapC.of(opts.wrap ? EditorView.lineWrapping : []),
      this.fontC.of(fontTheme(opts.fontSize)),
      EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'Επεξεργαστής κώδικα', lang: 'el' }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) opts.onChange(u.state.doc.toString());
        if (this.onBreakpointsChanged && (u.docChanged || u.transactions.some((t) => t.effects.some((e) => e.is(toggleBp) || e.is(setBps))))) {
          const now = bpLines(u.state).join();
          if (now !== this.lastBps) { this.lastBps = now; this.onBreakpointsChanged(bpLines(u.state)); }
        }
      }),
    ];
    this.view = new EditorView({ parent: opts.parent, state: EditorState.create({ doc: opts.doc, extensions }) });
  }

  get value() { return this.view.state.doc.toString(); }

  setValue(doc: string) {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: doc }, selection: { anchor: 0 } });
  }

  setWrap(on: boolean) { this.view.dispatch({ effects: this.wrapC.reconfigure(on ? EditorView.lineWrapping : []) }); }
  setFontSize(px: number) { this.view.dispatch({ effects: this.fontC.reconfigure(fontTheme(px)) }); }

  /** Εισάγει κείμενο στη θέση του δρομέα (γραμμή συμβόλων). */
  insert(text: string) {
    const v = this.view;
    const { from, to } = v.state.selection.main;
    const before = v.state.sliceDoc(Math.max(0, from - 1), from);
    let ins = text;
    if (/^\s/.test(text) && (before === ' ' || before === '' || before === '\n')) ins = text.trimStart();
    v.dispatch({ changes: { from, to, insert: ins }, selection: { anchor: from + ins.length }, scrollIntoView: true, userEvent: 'input' });
    v.focus();
  }

  goToLine(line: number) {
    const doc = this.view.state.doc;
    const l = doc.line(Math.min(Math.max(1, line), doc.lines));
    this.view.dispatch({ selection: { anchor: l.from + (l.text.length - l.text.trimStart().length) }, scrollIntoView: true });
    this.view.focus();
  }

  /** Εισάγει υπαγορευμένο κώδικα στη θέση του δρομέα (βλ. planInsert). Μία συναλλαγή → ένα Ctrl+Z. */
  insertDictated(lines: string[], format: boolean): number {
    const v = this.view;
    const sel = v.state.selection.main;
    const plan = planInsert(v.state.doc.toString(), sel.from, sel.to, lines, format);
    v.dispatch({ changes: { from: plan.from, to: plan.to, insert: plan.insert }, selection: { anchor: plan.cursor }, scrollIntoView: true, userEvent: 'input.dictation' });
    return lines.length;
  }

  get breakpoints(): number[] { return bpLines(this.view.state); }
  setBreakpoints(lines: number[]) { this.view.dispatch({ effects: setBps.of(lines) }); }
  toggleBreakpointAtCursor() {
    const st = this.view.state;
    const line = st.doc.lineAt(st.selection.main.head);
    const on = !bpLines(st).includes(line.number);
    this.view.dispatch({ effects: toggleBp.of({ pos: line.from, on }) });
  }

  /** Επισημαίνει τη γραμμή που πρόκειται να εκτελεστεί (null = καμία). */
  setActiveLine(line: number | null, scroll = true) {
    const v = this.view;
    const effects: StateEffect<unknown>[] = [setExecLine.of(line)];
    if (line !== null && scroll && line >= 1 && line <= v.state.doc.lines) {
      effects.push(EditorView.scrollIntoView(v.state.doc.line(line).from, { y: 'nearest', yMargin: 48 }));
    }
    v.dispatch({ effects });
  }

  markError(line: number | null, diags: Diagnostic[] = []) {
    const state = this.view.state;
    const cm = diags.map((d) => toCM(state, d)).filter((x): x is CMDiagnostic => !!x);
    this.view.dispatch(setDiagnostics(state, cm), { effects: setErrorLine.of(line) });
  }
}

function fontTheme(px: number) {
  return EditorView.theme({ '&': { fontSize: `${px}px` } });
}
