import { generateRandom, parseDataset, SEPARATOR_LABEL, type Separator } from '../engine';
import type { Prefs } from './prefs';
import { download, readTextFile } from './files';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Πάνελ «Δεδομένα εισόδου»: διαδραστική είσοδος, προκαθορισμένο κείμενο ή αρχείο TXT/CSV. */
export class InputPanel {
  private consumed = 0;
  private values: string[] = [];
  private detected = '';
  private textarea!: HTMLTextAreaElement;

  constructor(private readonly el: HTMLElement, private readonly prefs: Prefs, private readonly onChange: () => void, private readonly onClose: () => void) {
    this.render();
    this.reparse();
  }

  get interactive() { return this.prefs.input.mode === 'interactive'; }
  getValues() { return this.values; }

  /** Επανασχεδίαση από τις προτιμήσεις (π.χ. μετά τη φόρτωση παραδείγματος με δεδομένα). */
  refresh() {
    this.render();
    this.reparse();
  }

  setConsumed(n: number) {
    this.consumed = n;
    this.renderPreview();
  }

  private render() {
    const p = this.prefs.input;
    const sepOpts = (Object.keys(SEPARATOR_LABEL) as Separator[]).map((k) => `<option value="${k}" ${p.separator === k ? 'selected' : ''}>${SEPARATOR_LABEL[k]}</option>`).join('');
    this.el.innerHTML = `
      <div class="panel-head"><span>Δεδομένα εισόδου</span>
        <button class="btn btn-icon btn-sm" data-act="close" title="Απόκρυψη πάνελ"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2"/></svg><span class="sr-only">Απόκρυψη</span></button>
      </div>
      <div class="panel-section">
        <div class="seg full" role="radiogroup" aria-label="Τρόπος εισόδου">
          <button data-mode="interactive" role="radio">Διαδραστικά</button>
          <button data-mode="text" role="radio">Κείμενο</button>
          <button data-mode="file" role="radio">Αρχείο</button>
        </div>
        <p class="meta" data-show="interactive">Κάθε <strong>ΔΙΑΒΑΣΕ</strong> ζητά τιμή από την κονσόλα κατά την εκτέλεση. Για πολλές τιμές (π.χ. πίνακες) επιλέξτε «Κείμενο» ή «Αρχείο».</p>
        <div data-show="file">
          <div class="dropzone" tabindex="0" role="button" data-act="pick">Σύρετε εδώ αρχείο <strong>TXT</strong> ή <strong>CSV</strong><br>ή πατήστε για επιλογή</div>
          <p class="meta" data-file-name></p>
        </div>
        <div data-show="text file">
          <label class="field" style="margin-top:10px"><span>Τιμές (με τη σειρά που διαβάζονται)</span>
            <textarea class="data-text" spellcheck="false" placeholder="π.χ.&#10;5&#10;12 7 3 9 4&#10;&quot;Αθήνα&quot;"></textarea>
          </label>
          <div class="field-row">
            <label class="field"><span>Διαχωριστικό</span><select data-k="separator">${sepOpts}</select></label>
            <label class="field"><span>Υποδιαστολή</span><select data-k="decimal">
              <option value="dot" ${!p.decimalComma ? 'selected' : ''}>Τελεία (3.5)</option>
              <option value="comma" ${p.decimalComma ? 'selected' : ''}>Κόμμα (3,5)</option></select></label>
          </div>
          <label class="field"><span>Όταν εξαντληθούν οι τιμές</span><select data-k="exhausted">
            <option value="error" ${p.onExhausted === 'error' ? 'selected' : ''}>Σφάλμα εκτέλεσης</option>
            <option value="ask" ${p.onExhausted === 'ask' ? 'selected' : ''}>Ζήτησε τιμή από την κονσόλα</option></select></label>
          <div class="meta" data-summary></div>
          <div class="preview" data-preview aria-label="Προεπισκόπηση τιμών"></div>
          <div class="btn-row">
            <button class="btn btn-sm" data-act="export-txt">Εξαγωγή TXT</button>
            <button class="btn btn-sm" data-act="export-csv">Εξαγωγή CSV</button>
            <button class="btn btn-sm" data-act="clear-data">Καθαρισμός</button>
          </div>
        </div>
      </div>
      <details class="panel-section" data-show="text file">
        <summary style="cursor:pointer;font-weight:600;font-size:14px">Παραγωγή τυχαίων δεδομένων</summary>
        <div style="margin-top:12px">
          <div class="field-row">
            <label class="field"><span>Πλήθος</span><input type="number" data-r="count" value="20" min="1" max="1000000" inputmode="numeric" /></label>
            <label class="field"><span>Σπόρος</span><input type="number" data-r="seed" value="2024" inputmode="numeric" /></label>
            <label class="field"><span>Ελάχιστο</span><input type="number" data-r="min" value="1" inputmode="decimal" step="any" /></label>
            <label class="field"><span>Μέγιστο</span><input type="number" data-r="max" value="100" inputmode="decimal" step="any" /></label>
          </div>
          <div class="field-row">
            <label class="field"><span>Είδος</span><select data-r="kind"><option value="int">Ακέραιοι</option><option value="real">Πραγματικοί</option></select></label>
            <label class="field"><span>Δεκαδικά ψηφία</span><input type="number" data-r="decimals" value="2" min="0" max="10" inputmode="numeric" /></label>
          </div>
          <label class="check"><input type="checkbox" data-r="prefix" /> Πρώτη τιμή το πλήθος (για ΔΙΑΒΑΣΕ Ν)</label>
          <div class="btn-row">
            <button class="btn btn-sm btn-primary" data-act="gen-replace">Αντικατάσταση</button>
            <button class="btn btn-sm" data-act="gen-append">Προσθήκη στο τέλος</button>
          </div>
          <p class="meta">Ίδιος σπόρος → ίδια δεδομένα (αναπαραγώγιμα).</p>
        </div>
      </details>`;

    this.textarea = this.el.querySelector('textarea')!;
    this.textarea.value = p.text;
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.onclick = () => { p.mode = b.dataset.mode as Prefs['input']['mode']; this.syncMode(); this.onChange(); };
    });
    let t: ReturnType<typeof setTimeout>;
    this.textarea.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => { p.text = this.textarea.value; this.reparse(); this.onChange(); }, 250);
    });
    this.el.querySelector<HTMLSelectElement>('[data-k=separator]')!.onchange = (e) => { p.separator = (e.target as HTMLSelectElement).value as Separator; this.reparse(); this.onChange(); };
    this.el.querySelector<HTMLSelectElement>('[data-k=decimal]')!.onchange = (e) => { p.decimalComma = (e.target as HTMLSelectElement).value === 'comma'; this.reparse(); this.onChange(); };
    this.el.querySelector<HTMLSelectElement>('[data-k=exhausted]')!.onchange = (e) => { p.onExhausted = (e.target as HTMLSelectElement).value as 'error' | 'ask'; this.onChange(); };
    this.el.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (!act) return;
      switch (act) {
        case 'close': this.onClose(); break;
        case 'pick': document.getElementById('file-data')!.click(); break;
        case 'export-txt': download('dedomena.txt', this.values.join('\n') + '\n'); break;
        case 'export-csv': download('dedomena.csv', this.values.map((v) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\n') + '\n', 'text/csv'); break;
        case 'clear-data': this.setText('', ''); break;
        case 'gen-replace': case 'gen-append': this.generate(act === 'gen-append'); break;
      }
    });
    const dz = this.el.querySelector<HTMLElement>('.dropzone')!;
    dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dz.click(); } });
    for (const target of [dz, this.textarea]) {
      target.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-over'); });
      target.addEventListener('dragleave', () => dz.classList.remove('is-over'));
      target.addEventListener('drop', (e) => {
        e.preventDefault(); dz.classList.remove('is-over');
        const f = e.dataTransfer?.files[0];
        if (f) void this.loadFile(f);
      });
    }
    this.syncMode();
  }

  private syncMode() {
    const mode = this.prefs.input.mode;
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
    this.el.querySelectorAll<HTMLElement>('[data-show]').forEach((s) => { s.hidden = !s.dataset.show!.split(' ').includes(mode); });
    const fn = this.el.querySelector<HTMLElement>('[data-file-name]')!;
    fn.innerHTML = this.prefs.input.fileName ? `Αρχείο: <strong>${esc(this.prefs.input.fileName)}</strong> — μπορείτε να επεξεργαστείτε τις τιμές παρακάτω.` : '';
  }

  async loadFile(file: File) {
    const text = await readTextFile(file);
    this.prefs.input.mode = 'file';
    this.setText(text, file.name);
    this.syncMode();
  }

  private setText(text: string, fileName: string) {
    this.prefs.input.text = text;
    this.prefs.input.fileName = fileName;
    this.textarea.value = text;
    this.reparse();
    this.syncMode();
    this.onChange();
  }

  private generate(append: boolean) {
    const num = (k: string) => Number(this.el.querySelector<HTMLInputElement>(`[data-r=${k}]`)!.value);
    const integers = this.el.querySelector<HTMLSelectElement>('[data-r=kind]')!.value === 'int';
    const vals = generateRandom({ count: num('count'), min: num('min'), max: num('max'), integers, decimals: num('decimals'), seed: num('seed') });
    if (this.el.querySelector<HTMLInputElement>('[data-r=prefix]')!.checked) vals.unshift(String(vals.length));
    const sep = this.prefs.input.separator === 'comma' ? ',' : this.prefs.input.separator === 'semicolon' ? ';' : this.prefs.input.separator === 'tab' ? '\t' : '\n';
    let body = sep === '\n' ? vals.join('\n') : chunk(vals, 10).map((r) => r.join(sep)).join('\n');
    if (this.prefs.input.decimalComma) body = body.replace(/(\d)\.(\d)/g, '$1,$2');
    const cur = this.prefs.input.text.trimEnd();
    this.setText(append && cur ? `${cur}\n${body}` : body, '');
    if (this.prefs.input.mode === 'interactive') { this.prefs.input.mode = 'text'; this.syncMode(); }
  }

  private reparse() {
    const r = parseDataset(this.prefs.input.text, { separator: this.prefs.input.separator, decimalComma: this.prefs.input.decimalComma });
    this.values = r.values;
    this.detected = this.prefs.input.separator === 'auto' ? SEPARATOR_LABEL[r.separator] : '';
    this.consumed = 0;
    this.renderPreview();
  }

  private renderPreview() {
    const sum = this.el.querySelector<HTMLElement>('[data-summary]');
    const pv = this.el.querySelector<HTMLElement>('[data-preview]');
    if (!sum || !pv) return;
    const n = this.values.length;
    const next = this.consumed < n ? this.values[this.consumed] : undefined;
    sum.innerHTML = n
      ? `<strong>${n.toLocaleString('el-GR')}</strong> ${n === 1 ? 'τιμή' : 'τιμές'}${this.detected ? ` · διαχωριστικό: ${esc(this.detected)}` : ''} · διαβάστηκαν <strong>${this.consumed.toLocaleString('el-GR')}</strong>` +
        (next !== undefined ? ` · επόμενη: <strong>${esc(next || '(κενή)')}</strong>` : this.consumed ? ' · <strong>εξαντλήθηκαν</strong>' : '')
      : 'Δεν έχουν δοθεί τιμές.';
    const LIMIT = 300;
    const start = Math.max(0, Math.min(this.consumed - 20, n - LIMIT));
    const parts: string[] = [];
    if (start > 0) parts.push(`<span class="chip">… ${start}</span>`);
    for (let i = start; i < Math.min(n, start + LIMIT); i++) {
      const cls = i < this.consumed ? 'chip is-used' : i === this.consumed ? 'chip is-next' : 'chip';
      parts.push(`<span class="${cls}" title="#${i + 1}">${esc(this.values[i] || '∅')}</span>`);
    }
    if (start + LIMIT < n) parts.push(`<span class="chip">+${(n - start - LIMIT).toLocaleString('el-GR')}</span>`);
    pv.innerHTML = parts.join('');
  }
}

function chunk<T>(a: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}
