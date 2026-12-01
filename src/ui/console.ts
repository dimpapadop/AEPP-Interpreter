import { ERROR_KIND_LABEL, type Diagnostic, type OutputLine } from '../engine';

export type ConsoleKind = OutputLine['kind'] | 'info' | 'prompt' | 'run' | 'warn' | 'error';
interface Entry { kind: ConsoleKind; text: string }

const MAX_DOM_LINES = 4000;

/** Κονσόλα εξόδου: πλήρες ιστορικό για εξαγωγή, ομαδοποιημένη απόδοση ανά frame, όριο γραμμών DOM. */
export class ConsoleView {
  private history: Entry[] = [];
  private pending: Entry[] = [];
  private raf = 0;
  private domCount = 0;
  private trimmedNotice?: HTMLElement;
  onLineClick?: (line: number) => void;

  constructor(private readonly el: HTMLElement) {
    this.showEmpty();
  }

  private showEmpty() {
    this.el.innerHTML = '<div class="console-empty">Η έξοδος του προγράμματος θα εμφανιστεί εδώ.<br>Πατήστε <b>Εκτέλεση</b> ή <kbd>Ctrl</kbd>+<kbd>Enter</kbd>.</div>';
    this.domCount = 0;
  }

  clear() {
    this.history = [];
    this.pending = [];
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.trimmedNotice = undefined;
    this.showEmpty();
  }

  get text() {
    return this.history.filter((e) => e.kind !== 'run' && e.kind !== 'prompt').map((e) => (e.kind === 'echo' ? `> ${e.text}` : e.text)).join('\n');
  }

  /** Μόνο η έξοδος του προγράμματος (χωρίς μηνύματα συστήματος). */
  get programOutput() {
    return this.history.filter((e) => e.kind === 'out' || e.kind === 'result').map((e) => e.text).join('\n');
  }

  push(kind: ConsoleKind, text: string) {
    const e = { kind, text };
    this.history.push(e);
    this.pending.push(e);
    if (!this.raf) this.raf = requestAnimationFrame(() => this.flush());
  }

  pushLines(lines: OutputLine[]) {
    for (const l of lines) this.push(l.kind, l.text);
  }

  error(d: Diagnostic) {
    this.flush();
    const div = document.createElement('div');
    div.className = d.severity === 'warning' ? 'ln ln-warn' : 'ln ln-error';
    const label = d.severity === 'warning' ? 'Προειδοποίηση' : ERROR_KIND_LABEL[d.kind];
    const strong = document.createElement('strong');
    strong.textContent = `${label}`;
    div.append(strong);
    if (d.loc) {
      div.append(' — ');
      const a = document.createElement('button');
      a.type = 'button';
      a.className = 'line-link';
      a.textContent = `γραμμή ${d.loc.line}`;
      a.title = 'Μετάβαση στη γραμμή';
      a.onclick = () => this.onLineClick?.(d.loc!.line);
      div.append(a);
    }
    div.append(`: ${d.message}`);
    this.history.push({ kind: d.severity === 'warning' ? 'warn' : 'error', text: `${label}${d.loc ? ` — γραμμή ${d.loc.line}` : ''}: ${d.message}` });
    this.append(div);
  }

  flush() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (!this.pending.length) return;
    if (this.domCount === 0) this.el.textContent = '';
    const frag = document.createDocumentFragment();
    for (const e of this.pending) {
      const div = document.createElement('div');
      div.className = `ln ln-${e.kind}`;
      div.textContent = e.text;
      frag.append(div);
    }
    this.domCount += this.pending.length;
    this.pending = [];
    this.append(frag);
  }

  private append(node: Node) {
    if (this.domCount === 0 && !(node instanceof DocumentFragment)) this.el.textContent = '';
    if (!(node instanceof DocumentFragment)) this.domCount++;
    const atBottom = this.el.scrollHeight - this.el.scrollTop - this.el.clientHeight < 60;
    this.el.append(node);
    if (this.domCount > MAX_DOM_LINES) this.trim();
    if (atBottom) this.el.scrollTop = this.el.scrollHeight;
  }

  private trim() {
    const excess = this.domCount - MAX_DOM_LINES;
    const first = this.trimmedNotice ? this.trimmedNotice.nextSibling : this.el.firstChild;
    let n = first;
    for (let i = 0; i < excess && n; i++) { const next = n.nextSibling; n.remove(); n = next; }
    this.domCount = MAX_DOM_LINES;
    if (!this.trimmedNotice) {
      this.trimmedNotice = document.createElement('div');
      this.trimmedNotice.className = 'ln ln-info';
      this.trimmedNotice.textContent = 'Οι παλαιότερες γραμμές αποκρύφθηκαν από την προβολή — η «Εξαγωγή» περιέχει ολόκληρη την έξοδο.';
      this.el.prepend(this.trimmedNotice);
    }
  }
}
