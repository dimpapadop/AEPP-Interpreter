import { applyUtterance, convertDictation, consentText, detectProvider, emptyVoice, CONSENT_VERSION, type Conversion, type Provider, type VoiceState } from '../dictation';
import { esc } from './util';
import { safeRead, safeSet } from './prefs';
import { SpeechSession, speechErrorMessage, speechSupported } from './speech';

const CONSENT_KEY = 'aepp.dictation.consent';

export interface DictationCtx {
  /** Εισάγει γραμμές στη θέση του δρομέα· επιστρέφει το πλήθος που εισήχθη. */
  insert(lines: string[], format: boolean): number;
  /** Επιτρέπεται η υπαγόρευση και η αναγνώριση ομιλίας (από τον φιλοξενούντα/καθηγητή); */
  policy(): { enabled: boolean; cloudSpeech: boolean };
  askConsent(provider: Provider, paragraphs: string[]): Promise<boolean>;
  showPhrases(): void;
  onClose(): void;
}

/** Φύλλο υπαγόρευσης: ομιλία/πληκτρολόγιο → «Ό,τι ακούστηκε» → επεξεργάσιμη προεπισκόπηση κώδικα → εισαγωγή στη θέση του δρομέα. */
export class DictationSheet {
  private voice: VoiceState = emptyVoice();
  private frozen = '';
  private conv: Conversion = { tokens: [], lines: [], notes: [] };
  private speech: SpeechSession;
  private provider = detectProvider(navigator.userAgent);
  private $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  constructor(private readonly ctx: DictationCtx) {
    this.speech = new SpeechSession({
      onFinal: (t) => this.hear(t),
      onInterim: (t) => { this.$('dict-interim').textContent = t ? `… ${t}` : ''; },
      onState: (on) => this.syncMic(on),
      onError: (code) => this.status(speechErrorMessage(code === 'unsupported' ? 'language-not-supported' : code), true),
    });
    this.$('dict-mic').onclick = () => void this.toggleMic();
    this.$('dict-close').onclick = () => this.close();
    this.$('dict-clear').onclick = () => this.clear();
    this.$('dict-help').onclick = () => ctx.showPhrases();
    this.$('dict-revoke').onclick = () => { safeSet(CONSENT_KEY, ''); this.speech.stop(); this.status('Η συγκατάθεση ανακλήθηκε.'); this.syncMic(false); };
    this.$('dict-insert').onclick = () => this.insert();
    (this.$('dict-raw') as HTMLTextAreaElement).addEventListener('input', () => { this.voice = { raw: (this.$('dict-raw') as HTMLTextAreaElement).value, history: [] }; this.refresh(); });
    (this.$('dict-code') as HTMLTextAreaElement).addEventListener('input', () => {
      // χειροκίνητη επεξεργασία: η προεπισκόπηση «παγώνει» και οι επόμενες φράσεις προστίθενται από κάτω
      this.frozen = (this.$('dict-code') as HTMLTextAreaElement).value;
      this.voice = emptyVoice();
      (this.$('dict-raw') as HTMLTextAreaElement).value = '';
      this.conv = { tokens: [], lines: [], notes: [] };
      this.renderNotes();
    });
    this.refresh();
  }

  get isOpen() { return !this.$('dictation').hidden; }
  get listening() { return this.speech.listening; }

  open() {
    if (!this.ctx.policy().enabled) return;
    this.$('dictation').hidden = false;
    this.syncMic(this.speech.listening);
    this.status(this.statusHint());
  }
  close() { this.speech.stop(); this.$('dictation').hidden = true; this.ctx.onClose(); }
  toggle() { if (this.isOpen) this.close(); else this.open(); }
  /** Καλείται όταν αλλάζει η πολιτική (π.χ. από το Studio). */
  applyPolicy() {
    const p = this.ctx.policy();
    if (!p.enabled) { this.close(); return; }
    if (!p.cloudSpeech) this.speech.stop();
    this.syncMic(this.speech.listening);
    if (this.isOpen) this.status(this.statusHint());
  }

  private statusHint(): string {
    const p = this.ctx.policy();
    if (!p.cloudSpeech) return 'Η αναγνώριση ομιλίας είναι απενεργοποιημένη από τον διαχειριστή. Μπορείτε να υπαγορεύσετε με το φωνητικό πληκτρολόγιο της συσκευής στο πλαίσιο «Ό,τι ακούστηκε».';
    if (!speechSupported()) return 'Ο browser δεν υποστηρίζει αναγνώριση ομιλίας. Χρησιμοποιήστε το φωνητικό πληκτρολόγιο της συσκευής (🎤 στο πληκτρολόγιο) μέσα στο πλαίσιο «Ό,τι ακούστηκε».';
    return 'Πατήστε «Έναρξη» και μιλήστε φυσικά, ή υπαγορεύστε με το πληκτρολόγιο της συσκευής στο πλαίσιο «Ό,τι ακούστηκε».';
  }

  private status(text: string, error = false) {
    const el = this.$('dict-status');
    el.textContent = text;
    el.className = `dict-status${error ? ' is-error' : ''}`;
  }

  private hasConsent(): boolean {
    try {
      const c = JSON.parse(safeRead(CONSENT_KEY) || 'null') as { v: number; provider: string } | null;
      return !!c && c.v === CONSENT_VERSION && c.provider === this.provider.id;
    } catch { return false; }
  }

  private syncMic(on: boolean) {
    const p = this.ctx.policy();
    const b = this.$('dict-mic') as HTMLButtonElement;
    b.textContent = on ? '⏹ Διακοπή' : '🎤 Έναρξη';
    b.classList.toggle('btn-danger', on);
    b.classList.toggle('btn-primary', !on);
    b.disabled = !p.cloudSpeech;
    b.setAttribute('aria-pressed', String(on));
    this.$('dict-revoke').hidden = !this.hasConsent();
    this.$('dict-live').hidden = !on;
  }

  private async toggleMic() {
    if (this.speech.listening) { this.speech.stop(); this.status('Το μικρόφωνο έκλεισε.'); return; }
    if (!this.ctx.policy().cloudSpeech) { this.status(this.statusHint(), true); return; }
    if (!speechSupported()) { this.status(this.statusHint(), true); return; }
    if (!this.hasConsent()) {
      const ok = await this.ctx.askConsent(this.provider, consentText(this.provider));
      if (!ok) { this.status('Δεν δόθηκε συγκατάθεση — το μικρόφωνο δεν ενεργοποιήθηκε. Μπορείτε να χρησιμοποιήσετε το φωνητικό πληκτρολόγιο της συσκευής.'); return; }
      safeSet(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION, provider: this.provider.id, at: new Date().toISOString() }));
    }
    this.status('Ακούω… μιλήστε φυσικά, π.χ. «για i από ένα μέχρι δέκα».');
    this.speech.start();
  }

  private hear(text: string) {
    this.voice = applyUtterance(this.voice, text);
    (this.$('dict-raw') as HTMLTextAreaElement).value = this.voice.raw;
    this.refresh();
  }

  private refresh() {
    this.conv = convertDictation(this.voice.raw);
    const code = this.conv.lines.join('\n');
    const full = this.frozen && code ? `${this.frozen}\n${code}` : this.frozen || code;
    (this.$('dict-code') as HTMLTextAreaElement).value = full;
    this.renderNotes();
    (this.$('dict-insert') as HTMLButtonElement).disabled = !full.trim();
  }

  private renderNotes() {
    const notes = this.conv.notes;
    const uniq = [...new Map(notes.map((n) => [`${n.level}:${n.text}`, n])).values()];
    this.$('dict-notes').innerHTML = uniq.length
      ? uniq.map((n) => `<li class="${n.level}"><span aria-hidden="true">${n.level === 'check' ? '⚠' : 'ℹ'}</span> ${esc(n.text)}</li>`).join('')
      : '';
  }

  private clear() {
    this.voice = emptyVoice();
    this.frozen = '';
    (this.$('dict-raw') as HTMLTextAreaElement).value = '';
    this.refresh();
    this.status('Καθαρίστηκε.');
  }

  private insert() {
    const text = (this.$('dict-code') as HTMLTextAreaElement).value.replace(/\s+$/g, '');
    const lines = text.split('\n');
    if (!text.trim()) { this.status('Δεν υπάρχει κώδικας για εισαγωγή.', true); return; }
    const n = this.ctx.insert(lines, (this.$('dict-format') as HTMLInputElement).checked);
    this.clear();
    this.status(`Εισήχθησαν ${n} γραμμές στη θέση του δρομέα. Μπορείτε να συνεχίσετε την υπαγόρευση.`);
  }

  /** Για δοκιμές/API: προσθέτει κείμενο σαν να ειπώθηκε. */
  feed(text: string) { this.hear(text); }
  get previewText() { return (this.$('dict-code') as HTMLTextAreaElement).value; }
}
