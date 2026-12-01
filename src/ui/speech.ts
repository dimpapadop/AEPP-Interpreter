/** Περιτύλιγμα του Web Speech API (SpeechRecognition) για ελληνικά. Δεν αποθηκεύει ήχο· δεν χρησιμοποιεί getUserMedia/MediaRecorder. */
interface SRAlt { transcript: string; confidence?: number }
interface SRResult { isFinal: boolean; length?: number; [i: number]: SRAlt }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> & { length: number } }
interface SRInstance {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; onstart: (() => void) | null;
  start(): void; stop(): void; abort(): void;
  processLocally?: boolean; phrases?: unknown;
}
type SRCtor = (new () => SRInstance) & { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };

const ctor = (): SRCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const speechSupported = () => !!ctor();
export const inIframe = () => { try { return window.self !== window.top; } catch { return true; } };

export function speechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed': case 'service-not-allowed':
      return inIframe()
        ? 'Το μικρόφωνο δεν επιτρέπεται. Η εφαρμογή τρέχει μέσα σε iframe: η σελίδα που την ενσωματώνει πρέπει να δώσει δικαίωμα με allow="microphone" (και η απόκριση του server να μην το απαγορεύει με Permissions-Policy). Εναλλακτικά χρησιμοποιήστε το φωνητικό πληκτρολόγιο της συσκευής.'
        : 'Το μικρόφωνο δεν επιτρέπεται. Δώστε άδεια μικροφώνου στον browser για αυτή τη σελίδα (εικονίδιο κλειδαριάς στη γραμμή διευθύνσεων) ή χρησιμοποιήστε το φωνητικό πληκτρολόγιο της συσκευής.';
    case 'audio-capture': return 'Δεν βρέθηκε μικρόφωνο ή χρησιμοποιείται από άλλη εφαρμογή.';
    case 'network': return 'Η υπηρεσία αναγνώρισης ομιλίας δεν είναι προσβάσιμη (ελέγξτε τη σύνδεση στο δίκτυο).';
    case 'language-not-supported': return 'Ο browser δεν υποστηρίζει αναγνώριση ελληνικών.';
    case 'insecure': return 'Η αναγνώριση ομιλίας απαιτεί ασφαλή σύνδεση (HTTPS).';
    case 'idle': return 'Το μικρόφωνο έκλεισε λόγω αδράνειας.';
    case 'unstable': return 'Η αναγνώριση ομιλίας σταματά συνεχώς σε αυτή τη συσκευή. Χρησιμοποιήστε το φωνητικό πληκτρολόγιο της συσκευής.';
    default: return `Σφάλμα αναγνώρισης ομιλίας (${code}).`;
  }
}

export interface SpeechHandlers {
  /** Εναλλακτικές μεταγραφές της φράσης (η πρώτη είναι η πιθανότερη κατά τον αναγνωριστή). */
  onFinal(alts: { t: string; c: number }[]): void;
  onInterim(text: string): void;
  onState(listening: boolean): void;
  onError(code: string): void;
}

const IDLE_MS = 45_000;

export class SpeechSession {
  private rec?: SRInstance;
  private wanted = false;
  private next = 0;
  private starts: number[] = [];
  private idle?: ReturnType<typeof setTimeout>;
  /** Φράσεις για ευνοϊκή στάθμιση (contextual biasing), όπου το υποστηρίζει ο browser. */
  phrases: string[] = [];
  private biasOk = true;
  private local = false;
  private lastFinal = '';
  private readonly android = /Android/i.test(navigator.userAgent);
  /** Αληθές όταν η αναγνώριση γίνεται στη συσκευή (χωρίς αποστολή ήχου). */
  get onDevice() { return this.local; }
  constructor(private readonly h: SpeechHandlers, private readonly lang = 'el-GR') {}

  get listening() { return this.wanted; }

  start() {
    if (this.wanted) return;
    if (!window.isSecureContext) { this.h.onError('insecure'); return; }
    const C = ctor();
    if (!C) { this.h.onError('unsupported'); return; }
    this.wanted = true;
    this.starts = [];
    this.h.onState(true);
    // Αν ο browser έχει ήδη εγκατεστημένο μοντέλο ελληνικών στη συσκευή, η αναγνώριση γίνεται τοπικά.
    const avail = C.available?.({ langs: [this.lang], processLocally: true });
    if (avail && typeof avail.then === 'function') {
      avail.then((a) => { this.local = a === 'available'; }, () => { this.local = false; }).finally(() => { if (this.wanted) this.begin(C); });
    } else this.begin(C);
  }

  private begin(C: SRCtor) {
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < 6000);
    this.starts.push(now);
    if (this.starts.length > 4) { this.fail('unstable'); return; }
    const r = new C();
    r.lang = this.lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 5;
    if (this.local) r.processLocally = true;
    const W = window as unknown as { SpeechRecognitionPhrase?: new (p: string, boost: number) => unknown };
    if (this.biasOk && W.SpeechRecognitionPhrase && this.phrases.length) {
      try { r.phrases = this.phrases.slice(0, 200).map((p) => new W.SpeechRecognitionPhrase!(p, 3)); } catch { this.biasOk = false; }
    }
    this.next = 0;
    this.lastFinal = '';
    r.onresult = (e) => {
      this.bump();
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          if (i >= this.next) {
            this.next = i + 1;
            const alts: { t: string; c: number }[] = [];
            for (let j = 0; j < (res.length ?? 1); j++) { const a = res[j]; if (a?.transcript?.trim()) alts.push({ t: a.transcript.trim(), c: a.confidence ?? 0 }); }
            // Android: κάθε τελικό αποτέλεσμα μπορεί να περιέχει ξανά όλο το προηγούμενο κείμενο
            const full = alts[0]?.t ?? '';
            if (this.android && this.lastFinal && full.length > this.lastFinal.length && full.startsWith(this.lastFinal)) {
              for (const a of alts) if (a.t.startsWith(this.lastFinal)) a.t = a.t.slice(this.lastFinal.length).trim();
            }
            if (full) this.lastFinal = full;
            const clean = alts.filter((a) => a.t);
            if (clean.length) this.h.onFinal(clean);
          }
        } else interim += res[0].transcript;
      }
      this.h.onInterim(interim.trim());
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'phrases-not-supported') { this.biasOk = false; return; } // συνεχίζει χωρίς στάθμιση (επανεκκίνηση στο onend)
      if (this.local && (e.error === 'language-not-supported' || e.error === 'service-not-allowed')) { this.local = false; return; }
      this.fail(e.error);
    };
    r.onend = () => {
      this.h.onInterim('');
      if (this.wanted && this.rec === r) setTimeout(() => { if (this.wanted && this.rec === r) this.begin(C); }, 150); // ο browser τερματίζει μετά από σιωπή
    };
    this.rec = r;
    this.bump();
    try { r.start(); } catch { this.fail('unstable'); }
  }

  private bump() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.fail('idle'), IDLE_MS);
  }

  private fail(code: string) {
    this.stop();
    this.h.onError(code);
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.idle);
    const r = this.rec;
    this.rec = undefined;
    if (r) { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch { /* ήδη σταματημένο */ } }
    this.h.onInterim('');
    this.h.onState(false);
  }
}
