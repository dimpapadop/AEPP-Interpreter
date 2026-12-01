import { applyUtterance, convertDictation, consentText, detectProvider, emptyVoice, pickBest, CONSENT_VERSION, type Note, type Provider, type VoiceState } from '../dictation';
import { KEYWORDS, normalizeWord } from '../engine/lexer';
import { norm } from '../dictation/text';
import type { CodeEditor } from './editor';
import { copyText } from './files';
import { safeRead, safeSet } from './prefs';
import { SpeechSession, speechErrorMessage, speechSupported } from './speech';
import { esc } from './util';

const CONSENT_KEY = 'aepp.dictation.consent';
const LOG_MAX = 40;
/** Φράσεις της ΓΛΩΣΣΑΣ/Ψευδογλώσσας για ευνοϊκή στάθμιση στον αναγνωριστή (όπου υποστηρίζεται). */
const BIAS = ['βέλος', 'βελάκι', 'εκχώρηση', 'γράψε', 'διάβασε', 'εμφάνισε', 'αν', 'τότε', 'αλλιώς', 'αλλιώς αν', 'τέλος αν', 'για', 'από', 'μέχρι', 'με βήμα',
  'τέλος επανάληψης', 'όσο', 'επανάλαβε', 'αρχή επανάληψης', 'μέχρις ότου', 'επίλεξε', 'περίπτωση', 'τέλος επιλογών', 'πρόγραμμα', 'τέλος προγράμματος', 'αλγόριθμος',
  'μεταβλητές', 'σταθερές', 'ακέραιες', 'πραγματικές', 'λογικές', 'χαρακτήρες', 'αρχή', 'κάλεσε', 'διαδικασία', 'συνάρτηση', 'τέλος διαδικασίας', 'τέλος συνάρτησης',
  'συν', 'πλην', 'επί', 'διά', 'ντιβ', 'μοντ', 'μικρότερο', 'μεγαλύτερο', 'ίσο με', 'διαφορετικό', 'και', 'ή', 'όχι', 'αληθής', 'ψευδής', 'θέση', 'αγκύλη', 'κλείνει αγκύλη',
  'παρένθεση', 'κλείνει παρένθεση', 'εισαγωγικά', 'δεδομένα', 'αποτελέσματα', 'αντιμετάθεσε', 'νέα γραμμή', 'σβήσε τελευταία λέξη', 'αναίρεση'];

export interface DictationCtx {
  editor: CodeEditor;
  /** Επιτρέπεται η υπαγόρευση και η αναγνώριση ομιλίας (από τον φιλοξενούντα/καθηγητή); */
  policy(): { enabled: boolean; cloudSpeech: boolean };
  askConsent(provider: Provider, paragraphs: string[]): Promise<boolean>;
  showPhrases(): void;
}

interface LogEntry { at: string; alts: { t: string; c: number }[]; chosen: number; raw: string; code: string[]; notes: string[] }

/**
 * Υπαγόρευση ΜΕΣΑ στον επεξεργαστή: ό,τι λέγεται γράφεται ως κώδικας στη θέση του δρομέα, ζωντανά.
 * Η περιοχή που γράφεται εκείνη τη στιγμή τονίζεται· με κλικ/πληκτρολόγηση αλλού «κλειδώνει» και η υπαγόρευση συνεχίζει από τον νέο δρομέα.
 */
export class Dictation {
  private voice: VoiceState = emptyVoice();
  private interim = '';
  private notes: Note[] = [];
  private log: LogEntry[] = [];
  private speech: SpeechSession;
  private provider = detectProvider(navigator.userAgent);
  private timer?: ReturnType<typeof setTimeout>;
  private $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  constructor(private readonly ctx: DictationCtx) {
    this.speech = new SpeechSession({
      onFinal: (alts) => this.final(alts),
      onInterim: (t) => { this.interim = t; this.schedule(); },
      onState: (on) => this.sync(on),
      onError: (code) => this.status(speechErrorMessage(code === 'unsupported' ? 'language-not-supported' : code), true),
    });
    ctx.editor.onDictForeign = () => this.lock();
    // Τα κουμπιά δεν παίρνουν την εστίαση από τον επεξεργαστή (σε κινητό δεν κλείνει/ανοίγει το πληκτρολόγιο)
    this.$('dict-strip').addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
    this.$('dict-undo').onclick = () => { this.voice = applyUtterance(this.voice, 'αναίρεση'); this.render(); };
    const menu = this.$('dict-menu');
    const openMenu = (on: boolean) => { menu.hidden = !on; this.$('dict-more').setAttribute('aria-expanded', String(on)); };
    this.$('dict-more').onclick = (e) => { e.stopPropagation(); openMenu(menu.hidden); };
    this.$('dict-warn').onclick = (e) => { e.stopPropagation(); openMenu(true); };
    document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) openMenu(false); });
    menu.addEventListener('click', (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>('[data-d]')?.dataset.d;
      if (!d) return;
      openMenu(false);
      if (d === 'convert') this.convertLine();
      else if (d === 'phrases') ctx.showPhrases();
      else if (d === 'diag') void this.copyDiagnostics();
      else if (d === 'revoke') { safeSet(CONSENT_KEY, ''); this.stop(); this.status('Η συγκατάθεση ανακλήθηκε.'); this.sync(false); }
    });
  }

  get listening() { return this.speech.listening; }
  get active() { return !this.$('dict-strip').hidden; }
  private get format() { return (this.$('dict-format') as HTMLInputElement).checked; }

  /** Κουμπί 🎤: ξεκινά/σταματά την ακρόαση. Η γραμμή ελέγχου εμφανίζεται μέσα στην κεφαλίδα του επεξεργαστή. */
  async toggle() {
    if (this.speech.listening) { this.stop(); return; }
    const p = this.ctx.policy();
    if (!p.enabled) return;
    this.$('dict-strip').hidden = false;
    if (!p.cloudSpeech || !speechSupported()) {
      this.status(!p.cloudSpeech
        ? 'Η αναγνώριση ομιλίας είναι απενεργοποιημένη. Υπαγορεύστε με το 🎤 του πληκτρολογίου στον κώδικα και επιλέξτε ⋯ → «Μετατροπή γραμμής».'
        : 'Ο browser δεν υποστηρίζει αναγνώριση ομιλίας. Υπαγορεύστε με το 🎤 του πληκτρολογίου στον κώδικα και επιλέξτε ⋯ → «Μετατροπή γραμμής».', true);
      this.sync(false);
      return;
    }
    if (!this.hasConsent()) {
      const ok = await this.ctx.askConsent(this.provider, consentText(this.provider));
      if (!ok) { this.status('Χωρίς συγκατάθεση το μικρόφωνο δεν ενεργοποιείται.'); this.sync(false); return; }
      safeSet(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION, provider: this.provider.id, at: new Date().toISOString() }));
    }
    this.voice = emptyVoice();
    this.speech.phrases = [...BIAS, ...this.context().names.slice(0, 120)];
    this.status('Μιλήστε — γράφω στη θέση του δρομέα.');
    this.speech.start();
  }

  /** Σταματά την ακρόαση· ό,τι γράφτηκε μένει ως κανονικός κώδικας. */
  stop() {
    this.speech.stop();
    this.interim = '';
    clearTimeout(this.timer);
    if (this.ctx.editor.dictActive) this.render();
    this.lock();
    this.sync(false);
  }

  /** Κλείνει εντελώς (π.χ. όταν ο καθηγητής απενεργοποιήσει το εργαλείο). */
  close() { this.stop(); this.$('dict-strip').hidden = true; }

  applyPolicy() {
    const p = this.ctx.policy();
    if (!p.enabled) { this.close(); return; }
    if (!p.cloudSpeech && this.speech.listening) { this.stop(); this.status('Η αναγνώριση ομιλίας απενεργοποιήθηκε.', true); }
    this.sync(this.speech.listening);
  }

  private hasConsent(): boolean {
    try {
      const c = JSON.parse(safeRead(CONSENT_KEY) || 'null') as { v: number; provider: string } | null;
      return !!c && c.v === CONSENT_VERSION && c.provider === this.provider.id;
    } catch { return false; }
  }

  private sync(on: boolean) {
    const b = this.$('btn-dictate');
    b.classList.toggle('is-live', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Διακοπή υπαγόρευσης' : 'Υπαγόρευση κώδικα με φωνή';
    this.$('dict-live').hidden = !on;
    this.$('dict-revoke').hidden = !this.hasConsent();
  }

  private status(text: string, error = false) {
    const el = this.$('dict-status');
    el.textContent = text;
    el.title = text;
    el.className = `dict-status${error ? ' is-error' : ''}`;
  }

  /** Ονόματα που υπάρχουν ήδη στον κώδικα (δεν «διορθώνονται» ποτέ σε εντολές· η υπαγόρευση «κουμπώνει» πάνω τους). */
  private context() {
    const doc = this.ctx.editor.value.replace(/'[^'\n]*'|"[^"\n]*"|![^\n]*/g, ' ');
    const names = new Set<string>();
    for (const m of doc.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) if (!KEYWORDS.has(normalizeWord(m[0])) && !/^[ΑΤΗΣΕΛ]_[ΜΤΡ]?$|^(ΗΜ|ΣΥΝ|ΕΦ|ΛΟΓ|Ε)$/u.test(normalizeWord(m[0]))) names.add(m[0]);
    const alg = /^\s*αλγ[οό]ριθμος\s+([\p{L}_][\p{L}\p{N}_]*)/imu.exec(this.ctx.editor.value)?.[1];
    return { names: [...names], known: new Set([...names].map(norm)), algorithm: alg };
  }
  private known(): Set<string> { return this.context().known; }

  private final(alts: { t: string; c: number }[]) {
    const known = this.known();
    const best = pickBest(alts.map((a) => ({ ...a, t: a.t })), known);
    this.voice = applyUtterance(this.voice, best.t);
    this.interim = '';
    clearTimeout(this.timer);
    const conv = this.render(known);
    this.log.push({ at: new Date().toISOString(), alts, chosen: best.i, raw: this.voice.raw, code: conv?.lines ?? [], notes: (conv?.notes ?? []).map((n) => n.text) });
    if (this.log.length > LOG_MAX) this.log.shift();
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.render(), 90);
  }

  /** Ξαναγράφει την περιοχή υπαγόρευσης από ό,τι ακούστηκε (+ ό,τι ακούγεται τώρα). */
  private render(_known?: Set<string>) {
    const raw = this.voice.raw;
    const text = this.interim ? `${raw}${raw && !raw.endsWith('\n') ? ' ' : ''}${this.interim}` : raw;
    if (!text.trim() && !this.ctx.editor.dictActive) { this.showNotes([]); return undefined; }
    const c = this.regionlessContext();
    const conv = convertDictation(text, { known: c.known, names: c.names, algorithm: c.algorithm, speech: true });
    this.ctx.editor.dictApply(conv.lines, this.format);
    this.showNotes(this.interim ? [] : conv.notes);
    return conv;
  }

  /** Ονόματα του κώδικα ΕΚΤΟΣ της περιοχής που γράφεται τώρα (για να μην «κουμπώνει» η υπαγόρευση στον εαυτό της). */
  private regionlessContext() {
    const ed = this.ctx.editor;
    const r = ed.dictRange;
    if (!r) return this.context();
    const v = ed.value;
    const saved = v;
    const without = v.slice(0, r.from) + v.slice(r.to);
    const doc = without.replace(/'[^'\n]*'|"[^"\n]*"|![^\n]*/g, ' ');
    const names = new Set<string>();
    for (const m of doc.matchAll(/[\p{L}_][\p{L}\p{N}_]*/gu)) if (!KEYWORDS.has(normalizeWord(m[0]))) names.add(m[0]);
    const alg = /^\s*αλγ[οό]ριθμος\s+([\p{L}_][\p{L}\p{N}_]*)/imu.exec(saved)?.[1];
    return { names: [...names], known: new Set([...names].map(norm)), algorithm: alg };
  }

  /** Η περιοχή «κλειδώνει» (έγινε κανονικός κώδικας)· η επόμενη φράση γράφεται στη νέα θέση του δρομέα. */
  private lock() {
    this.ctx.editor.dictCommit();
    this.voice = emptyVoice();
    this.interim = '';
  }

  private showNotes(notes: Note[]) {
    this.notes = notes.filter((n) => n.level === 'check');
    const w = this.$('dict-warn');
    w.hidden = !this.notes.length;
    w.textContent = `⚠ ${this.notes.length}`;
    this.$('dict-notes').innerHTML = this.notes.map((n) => `<div class="${n.level}">${esc(n.text)}</div>`).join('');
  }

  /** Μετατρέπει σε κώδικα το επιλεγμένο κείμενο ή την τρέχουσα γραμμή (π.χ. μετά από υπαγόρευση με το πληκτρολόγιο της συσκευής). */
  convertLine() {
    const v = this.ctx.editor.view;
    const sel = v.state.selection.main;
    const from = sel.empty ? v.state.doc.lineAt(sel.head).from : sel.from;
    const to = sel.empty ? v.state.doc.lineAt(sel.head).to : sel.to;
    const text = v.state.sliceDoc(from, to);
    if (!text.trim()) { this.status('Η γραμμή είναι κενή.', true); return; }
    const c = this.context();
    const conv = convertDictation(text, { known: c.known, names: c.names, algorithm: c.algorithm });
    if (!conv.lines.length) return;
    this.ctx.editor.replaceWithLines(from, to, conv.lines, this.format);
    this.$('dict-strip').hidden = false;
    this.showNotes(conv.notes);
    this.status(`Μετατράπηκε σε ${conv.lines.length} ${conv.lines.length === 1 ? 'γραμμή' : 'γραμμές'} κώδικα.`);
  }

  private async copyDiagnostics() {
    const text = [
      `ΑΕΠΠ Διερμηνευτής — διαγνωστικά υπαγόρευσης (${new Date().toISOString()})`,
      `Browser: ${navigator.userAgent}`,
      `Πάροχος: ${this.provider.name}`,
      ...this.log.map((e, i) => [
        `\n#${i + 1} ${e.at}`,
        ...e.alts.map((a, j) => `  ${j === e.chosen ? '→' : ' '} [${a.c.toFixed(2)}] ${a.t}`),
        `  κώδικας: ${e.code.join(' ⏎ ')}`,
        ...(e.notes.length ? [`  σημειώσεις: ${e.notes.join(' | ')}`] : []),
      ].join('\n')),
    ].join('\n');
    const ok = await copyText(text);
    this.status(ok ? `Αντιγράφηκαν ${this.log.length} φράσεις (μόνο κείμενο, όχι ήχος).` : 'Η αντιγραφή απέτυχε.', !ok);
  }

  /** Για δοκιμές: σαν να ειπώθηκε η φράση. */
  feed(text: string) { this.final([{ t: text, c: 1 }]); }
}
