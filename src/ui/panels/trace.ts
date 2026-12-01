import { TraceModel, toCsv, toHtmlTable, type TraceBatch, type TraceSelection } from '../../trace/trace';
import type { PanelView } from '../dock';
import type { Prefs } from '../prefs';
import { esc, printHtml, showValue, triggerDownload } from '../util';

const RH = 32;

/** Πάνελ «Πίνακας τιμών»: καταγραφή πραγματικών βημάτων εκτέλεσης, επιλογή στηλών, μόνο αλλαγές, εξαγωγή CSV/PDF. */
export class TracePanel implements PanelView {
  readonly id = 'trace' as const;
  readonly title = 'Πίνακας τιμών';
  readonly el = document.createElement('section');
  readonly model = new TraceModel();
  private visible = false;
  private dirty = true;
  private source = '';
  private follow = true;
  private scroll!: HTMLElement;
  private bar!: HTMLElement;
  private note!: HTMLElement;
  private cols: string[] = [];
  private rowsIdx: number[] = [];
  private raf = 0;

  constructor(private readonly prefs: Prefs, private readonly onPrefs: () => void, private readonly ctx: { getName: () => string; onRowClick: (line: number) => void }) {
    this.el.className = 'tt-panel';
    this.el.setAttribute('aria-label', 'Πίνακας τιμών');
    this.el.innerHTML = `
      <div class="tt-bar">
        <label class="check"><input type="checkbox" data-tt="changes"/> Μόνο αλλαγές</label>
        <details class="tt-cols"><summary>Στήλες</summary><div class="tt-chips" data-tt="chips"></div></details>
        <span class="fc-gap"></span>
        <button class="btn btn-sm" data-tt="csv" title="Εξαγωγή CSV">CSV</button>
        <button class="btn btn-sm" data-tt="pdf" title="Εκτύπωση / αποθήκευση ως PDF">PDF</button>
      </div>
      <div class="fc-warn" data-tt="note" hidden></div>
      <div class="tt-scroll" tabindex="0" aria-label="Πίνακας τιμών"></div>`;
    this.bar = this.el.querySelector('.tt-bar')!;
    this.note = this.el.querySelector('[data-tt=note]')!;
    this.scroll = this.el.querySelector('.tt-scroll')!;
    (this.bar.querySelector('[data-tt=changes]') as HTMLInputElement).checked = prefs.trace.changesOnly;
    this.bar.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.tt === 'changes') { prefs.trace.changesOnly = t.checked; this.onPrefs(); this.rebuild(); }
      else if (t.dataset.var !== undefined) {
        const sv = this.selection().vars;
        const cur = sv === 'auto' ? [...this.model.vars.values()].filter((v) => !v.isArray).map((v) => v.key) : [...sv];
        const key = t.dataset.var!;
        const i = cur.indexOf(key);
        if (t.checked && i < 0) cur.push(key); else if (!t.checked && i >= 0) cur.splice(i, 1);
        prefs.trace.cols = cur.length ? cur : ['\u0000none'];
        this.onPrefs(); this.rebuild();
      }
    });
    this.bar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tt]');
      if (b?.dataset.tt === 'csv') this.exportCsv();
      else if (b?.dataset.tt === 'pdf') this.exportPdf();
      else if (b?.dataset.tt === 'auto') { prefs.trace.cols = []; this.onPrefs(); this.rebuild(); }
    });
    this.scroll.addEventListener('scroll', () => {
      this.follow = this.scroll.scrollTop + this.scroll.clientHeight >= this.scroll.scrollHeight - 40;
      this.schedule();
    }, { passive: true });
    this.scroll.addEventListener('click', (e) => {
      const l = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
      if (l) this.ctx.onRowClick(Number(l.dataset.line));
    });
    new ResizeObserver(() => { if (this.visible) this.schedule(); }).observe(this.scroll);
    this.rebuild();
  }

  setVisible(v: boolean) { this.visible = v; if (v && this.dirty) this.rebuild(); }

  reset(source: string) {
    this.model.reset();
    this.source = source;
    this.follow = true;
    this.dirty = true;
    if (this.visible) this.rebuild();
  }

  add(b: TraceBatch) {
    this.model.add(b);
    this.dirty = true;
    if (this.visible) this.rebuild();
  }

  private selection(): TraceSelection {
    const c = this.prefs.trace.cols;
    return { vars: c.length ? c : 'auto', changesOnly: this.prefs.trace.changesOnly };
  }

  /** Πίνακας κελιών για εξαγωγή/API. */
  table(): string[][] { return this.model.toTable(this.selection(), this.source); }

  csv(): string | undefined { return this.model.rows.length ? toCsv(this.table()) : undefined; }

  private base() { return (this.ctx.getName().replace(/\.[^.]+$/, '') || 'programma').replace(/[^\p{L}\p{N}_-]+/gu, '_'); }
  private exportCsv() { const c = this.csv(); if (c) triggerDownload(`pinakas-timon-${this.base()}.csv`, new Blob([c], { type: 'text/csv;charset=utf-8' })); }
  private exportPdf() {
    if (!this.model.rows.length) return;
    const t = this.table();
    const note = this.model.truncated ? `<p>Καταγράφηκαν τα πρώτα ${this.model.rows.length.toLocaleString('el-GR')} βήματα.</p>` : '';
    printHtml(`Πίνακας τιμών — ${this.ctx.getName()}`, note + toHtmlTable(t.slice(0, 5001)));
  }

  private rebuild() {
    this.dirty = false;
    const m = this.model;
    const sel = this.selection();
    this.cols = m.columns(sel);
    this.rowsIdx = m.visibleRows(sel.changesOnly);
    // επιλογέας στηλών
    const auto = sel.vars === 'auto';
    const chips = this.el.querySelector('[data-tt=chips]')!;
    chips.innerHTML = [...m.vars.values()].map((v) => {
      const on = auto ? !v.isArray : (sel.vars as string[]).includes(v.key);
      return `<label class="chip-check"><input type="checkbox" data-var="${esc(v.key)}" ${on ? 'checked' : ''}/> ${esc(v.label)}${v.isArray ? ' <small>(πίνακας)</small>' : ''}</label>`;
    }).join('') + (m.vars.size ? `<button class="link" data-tt="auto">Αυτόματη επιλογή</button>` : '<span class="muted">Οι στήλες εμφανίζονται μετά την εκτέλεση.</span>');
    const notes: string[] = [];
    if (m.partialFrom) notes.push(`Η καταγραφή ξεκίνησε από το βήμα ${m.partialFrom} (το πάνελ άνοιξε κατά την εκτέλεση)· οι τιμές πριν από αυτό δεν είναι γνωστές.`);
    if (m.truncated) notes.push(`Το ιστορικό είναι περιορισμένο: καταγράφηκαν τα πρώτα ${m.rows.length.toLocaleString('el-GR')} βήματα από ${m.total.toLocaleString('el-GR')}.`);
    const arrCols = [...m.vars.values()].filter((v) => v.isArray && (auto ? false : (sel.vars as string[]).includes(v.key)) && v.cols.length > 16);
    if (arrCols.length) notes.push('Εμφανίζονται τα πρώτα 16 στοιχεία κάθε πίνακα που επιλέχθηκε.');
    this.note.hidden = !notes.length;
    this.note.innerHTML = notes.map(esc).join('<br>');
    this.render();
  }

  private schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }

  private render() {
    const m = this.model;
    const ids = this.rowsIdx;
    if (!m.rows.length) {
      this.scroll.innerHTML = '<div class="panel-empty"><b>Ο πίνακας τιμών συμπληρώνεται κατά την εκτέλεση.</b><br>Κάθε γραμμή είναι ένα πραγματικό βήμα: οι τιμές των μεταβλητών μετά το βήμα, το αποτέλεσμα συνθηκών, η είσοδος και η έξοδος. Δεν κατασκευάζονται τιμές.</div>';
      return;
    }
    const sc = this.scroll;
    const total = ids.length;
    if (this.follow) sc.scrollTop = total * RH + 200;
    const top = sc.scrollTop, vh = sc.clientHeight || 300;
    const r0 = Math.max(0, Math.floor(top / RH) - 6), r1 = Math.min(total, Math.ceil((top + vh) / RH) + 6);
    const cols = this.cols;
    const head = `<tr><th>Βήμα</th><th>Γρ.</th>${cols.map((c) => `<th class="tv">${esc(m.label(c))}</th>`).join('')}<th>Συνθήκη</th><th>Είσοδος</th><th>Έξοδος</th></tr>`;
    const body: string[] = [];
    for (let k = r0; k < r1; k++) {
      const i = ids[k];
      const r = m.rows[i];
      const chg = m.changedCols(i);
      const cells = cols.map((c) => {
        const v = m.valueAt(c, i);
        return `<td class="tv${chg.has(c) ? ' is-changed' : ''}">${v === undefined ? '<span class="muted">·</span>' : esc(showValue(v))}</td>`;
      }).join('');
      const condTxt = r.conds.map((c) => m.condText(c, this.source)).join('; ');
      const cond = esc(condTxt);
      body.push(`<tr class="${k === total - 1 ? 'is-last' : ''}"><td class="num">${r.n}</td><td><button class="link" data-line="${r.line}" title="Μετάβαση στη γραμμή ${r.line}">${r.line}</button></td>${cells}<td class="cond" title="${esc(condTxt)}">${cond}</td><td>${esc(r.inp.join(' '))}</td><td>${esc(r.out.join(' | '))}</td></tr>`);
    }
    const pad = (n: number) => `<tr class="pad" style="height:${Math.max(0, n) * RH}px"><td colspan="${cols.length + 5}"></td></tr>`;
    sc.innerHTML = `<table class="tt"><thead>${head}</thead><tbody>${pad(r0)}${body.join('')}${pad(total - r1)}</tbody></table>`;
    if (this.follow) sc.scrollTop = sc.scrollHeight;
  }
}
