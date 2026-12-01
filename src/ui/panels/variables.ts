import type { At } from '../../worker/protocol';
import type { ArraySnap, CondSnap, FrameSnap, Scalar, Snapshot, VarSnap } from '../../engine';
import type { PanelView } from '../dock';
import type { Prefs } from '../prefs';
import { BOOL_LABEL, esc, showValue, sliceLoc, typeLabel } from '../util';

const MAX_CELLS_SHOWN = 60;

/** Πάνελ «Μεταβλητές»: ζωντανές τιμές, αλλαγές, στοίβα κλήσεων, ενεργή συνθήκη, λίστα παρακολούθησης. */
export class VariablesPanel implements PanelView {
  readonly id = 'variables' as const;
  readonly title = 'Μεταβλητές';
  readonly el = document.createElement('section');
  private visible = false;
  private dirty = true;
  private snap?: Snapshot;
  private at?: At;
  private src = '';
  private prev = new Map<string, unknown>();
  private lastOld = new Map<string, Scalar | undefined>();
  private changed = new Set<string>();
  private changedCells = new Map<string, Set<number>>();
  private collapsed = new Set<string>();
  private expanded = new Set<string>();

  constructor(private readonly prefs: Prefs, private readonly onPrefs: () => void) {
    this.el.setAttribute('aria-label', 'Μεταβλητές');
    this.el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const pin = t.closest<HTMLElement>('[data-pin]');
      if (pin) {
        const n = pin.dataset.pin!;
        const w = this.prefs.watch;
        const i = w.indexOf(n);
        if (i >= 0) w.splice(i, 1); else w.push(n);
        this.onPrefs(); this.render(); return;
      }
      const fr = t.closest<HTMLElement>('[data-frame]');
      if (fr) { const k = fr.dataset.frame!; if (this.collapsed.has(k)) this.collapsed.delete(k); else this.collapsed.add(k); this.render(); return; }
      const ex = t.closest<HTMLElement>('[data-expand]');
      if (ex) { const k = ex.dataset.expand!; if (this.expanded.has(k)) this.expanded.delete(k); else this.expanded.add(k); this.render(); }
    });
    this.el.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.id === 'var-prev') { this.prefs.showPrev = t.checked; this.onPrefs(); this.render(); }
    });
    this.render();
  }

  setVisible(v: boolean) { this.visible = v; if (v && this.dirty) this.render(); }

  reset() {
    this.snap = undefined; this.at = undefined;
    this.prev.clear(); this.lastOld.clear(); this.changed.clear(); this.changedCells.clear();
    this.dirty = true;
    if (this.visible) this.render();
  }

  update(snap: Snapshot | undefined, at: At | undefined, src: string) {
    this.src = src;
    if (at) this.at = at;
    if (snap) {
      this.diff(snap);
      this.snap = snap;
    }
    this.dirty = true;
    if (this.visible) this.render();
  }

  private key(fi: number, v: VarSnap) { return `${fi}:${v.name.toUpperCase()}`; }

  private diff(next: Snapshot) {
    this.changed.clear();
    this.changedCells.clear();
    const cur = new Map<string, unknown>();
    next.frames.forEach((f, fi) => {
      for (const v of f.vars) {
        const k = this.key(fi, v);
        cur.set(k, v.arr ? v.arr.cells : v.v);
        if (!this.prev.has(k)) continue;
        const p = this.prev.get(k);
        if (v.arr) {
          const pa = p as (Scalar | null)[] | undefined;
          if (!pa) continue;
          const set = new Set<number>();
          v.arr.cells.forEach((c, i) => { if (c !== (pa[i] ?? null)) set.add(i); });
          if (set.size) { this.changed.add(k); this.changedCells.set(k, set); }
        } else if (p !== v.v) {
          this.changed.add(k);
          this.lastOld.set(k, p as Scalar | undefined);
        }
      }
    });
    this.prev = cur;
  }

  private condHtml(c: CondSnap | undefined) {
    if (!c) return '';
    const txt = c.txt ?? sliceLoc(this.src, c.loc);
    return `<div class="var-cond ${c.v ? 'is-true' : 'is-false'}" title="Τελευταία συνθήκη που αποτιμήθηκε"><span class="var-cond-l">Συνθήκη</span><code>${esc(txt || '…')}</code><b>${BOOL_LABEL(c.v)}</b></div>`;
  }

  private varRow(fi: number, v: VarSnap, scopeName: string) {
    const k = this.key(fi, v);
    const pinned = this.prefs.watch.some((w) => w.toUpperCase() === v.name.toUpperCase());
    const ch = this.changed.has(k) ? ' is-changed' : '';
    const star = `<button class="pin ${pinned ? 'is-on' : ''}" data-pin="${esc(v.name)}" title="${pinned ? 'Αφαίρεση από παρακολούθηση' : 'Παρακολούθηση'}" aria-pressed="${pinned}" aria-label="Παρακολούθηση ${esc(v.name)}">★</button>`;
    if (v.arr) {
      const a = v.arr;
      const open = this.expanded.has(k);
      return `<tr class="${ch.trim()}"><td>${star}</td><td class="vn">${esc(v.name)}</td><td class="vt">πίνακας ${esc(typeLabel(v.type))}</td><td class="vv"><button class="link" data-expand="${esc(k)}" aria-expanded="${open}">${open ? '▾' : '▸'} ${a.dims.map((d) => d).join('×')}${a.fixed ? '' : ' (δυναμικός)'}</button></td>${this.prefs.showPrev ? '<td></td>' : ''}</tr>` +
        (open ? `<tr class="arr-row"><td></td><td colspan="${this.prefs.showPrev ? 4 : 3}">${this.arrHtml(a, this.changedCells.get(k))}</td></tr>` : '');
    }
    const val = v.v === undefined ? '<span class="uninit" title="Δεν έχει πάρει τιμή">χωρίς τιμή</span>' : `<span class="val">${esc(showValue(v.v))}</span>`;
    const prev = this.prefs.showPrev ? `<td class="vp">${this.lastOld.has(k) ? esc(showValue(this.lastOld.get(k))) : ''}</td>` : '';
    void scopeName;
    return `<tr class="${(ch + (v.isConst ? ' is-const' : '')).trim()}"><td>${star}</td><td class="vn">${esc(v.name)}</td><td class="vt">${v.isConst ? 'σταθερά' : esc(typeLabel(v.type))}</td><td class="vv">${val}</td>${prev}</tr>`;
  }

  private arrHtml(a: ArraySnap, ch?: Set<number>) {
    const cols = a.dims.length > 1 ? a.dims[a.dims.length - 1] : 0;
    const out: string[] = [];
    const n = Math.min(a.cells.length, MAX_CELLS_SHOWN);
    for (let i = 0; i < n; i++) {
      const label = a.dims.length > 1 ? `${Math.floor(i / cols) + 1},${(i % cols) + 1}` : String(i + 1);
      out.push(`<span class="cell${ch?.has(i) ? ' is-changed' : ''}${a.cells[i] === null ? ' is-empty' : ''}"><i>${label}</i>${esc(showValue(a.cells[i]))}</span>`);
    }
    const more = a.cells.length - n;
    return `<div class="cells">${out.join('')}${more > 0 || a.truncated ? `<span class="cell more">… ${more > 0 ? `+${more.toLocaleString('el-GR')}` : ''} (δείτε το πάνελ Πίνακες)</span>` : ''}</div>`;
  }

  private frameHtml(f: FrameSnap, fi: number, isTop: boolean) {
    const fk = `f${fi}:${f.name}`;
    const isCollapsed = this.collapsed.has(fk) ? !isTop || this.collapsed.has(fk) : false;
    const head = `<button class="frame-head" data-frame="${esc(fk)}" aria-expanded="${!isCollapsed}"><span>${isCollapsed ? '▸' : '▾'}</span> ${fi === 0 ? 'Κυρίως τμήμα' : esc(f.name)}${f.callLine ? ` <small>κλήση από γραμμή ${f.callLine}</small>` : ''}${isTop ? ' <em>τρέχον</em>' : ''}</button>`;
    if (isCollapsed) return `<div class="frame">${head}</div>`;
    const rows = f.vars.length ? f.vars.map((v) => this.varRow(fi, v, f.name)).join('') : '<tr><td colspan="5" class="empty">Δεν υπάρχουν μεταβλητές ακόμη.</td></tr>';
    return `<div class="frame ${isTop ? 'is-top' : ''}">${head}<table class="vars"><tbody>${rows}</tbody></table></div>`;
  }

  private watchHtml() {
    const w = this.prefs.watch;
    if (!w.length || !this.snap) return '';
    const rows: string[] = [];
    for (const name of w) {
      let found: { fi: number; v: VarSnap } | undefined;
      for (let fi = this.snap.frames.length - 1; fi >= 0 && !found; fi--) {
        const v = this.snap.frames[fi].vars.find((x) => x.name.toUpperCase() === name.toUpperCase());
        if (v) found = { fi, v };
      }
      rows.push(found ? this.varRow(found.fi, found.v, '') : `<tr><td><button class="pin is-on" data-pin="${esc(name)}" aria-label="Αφαίρεση ${esc(name)}">★</button></td><td class="vn">${esc(name)}</td><td colspan="3" class="empty">δεν υπάρχει στο τρέχον πεδίο</td></tr>`);
    }
    return `<div class="frame watch"><div class="frame-head static">★ Παρακολούθηση</div><table class="vars"><tbody>${rows.join('')}</tbody></table></div>`;
  }

  render() {
    this.dirty = false;
    const s = this.snap;
    const toolbar = `<div class="panel-bar"><label class="check"><input type="checkbox" id="var-prev" ${this.prefs.showPrev ? 'checked' : ''}/> Προηγούμενη τιμή</label></div>`;
    if (!s) {
      this.el.innerHTML = `${toolbar}<div class="panel-empty"><b>Οι μεταβλητές εμφανίζονται κατά την εκτέλεση.</b><br>Πατήστε <i>Βηματική εκτέλεση</i> για να δείτε πώς αλλάζουν οι τιμές βήμα-βήμα, ή <i>Εκτέλεση</i> για να δείτε τις τελικές τιμές.</div>`;
      return;
    }
    const ended = s.status === 'done' || s.status === 'error';
    const state = ended ? (s.status === 'done' ? 'Τελικές τιμές' : 'Τιμές τη στιγμή του σφάλματος') : `Βήμα ${s.steps.toLocaleString('el-GR')} · επόμενη γραμμή ${s.line}`;
    const top = s.frames.length - 1;
    const stack = s.frames.length > 1 ? `<div class="stack" aria-label="Στοίβα κλήσεων">${s.frames.map((f, i) => `<span>${i === 0 ? 'Κυρίως' : esc(f.name)}</span>`).join('<b>›</b>')}</div>` : '';
    this.el.innerHTML = `${toolbar}<div class="var-state">${esc(state)}</div>${this.condHtml(ended ? undefined : (s.cond ?? this.at?.cond))}${stack}${this.watchHtml()}${[...s.frames].map((f, i) => ({ f, i })).reverse().map(({ f, i }) => this.frameHtml(f, i, i === top)).join('')}`;
  }
}
