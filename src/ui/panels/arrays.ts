import type { ArrAccess, ArraySnap, FrameSnap, Snapshot, VarSnap } from '../../engine';
import type { IndexUses } from '../../trace/arrayvars';
import type { PanelView } from '../dock';
import { esc, showValue, typeLabel } from '../util';
import { VGrid } from '../vgrid';

interface Card { key: string; el: HTMLElement; head: HTMLElement; info: HTMLElement; host: HTMLElement; grid?: VGrid; sig: string }

/** Πάνελ «Οπτικοποίηση πινάκων»: 1Δ (κελιά με δείκτες) και 2Δ (πλέγμα με επικεφαλίδες γραμμών/στηλών), ανάγνωση/σύγκριση/εγγραφή/αντιμετάθεση, δείκτες παρακολούθησης. */
export class ArraysPanel implements PanelView {
  readonly id = 'arrays' as const;
  readonly title = 'Πίνακες';
  readonly el = document.createElement('section');
  private visible = false;
  private dirty = true;
  private snap?: Snapshot;
  private uses?: IndexUses;
  private cards = new Map<string, Card>();
  private listEl = document.createElement('div');
  private lastActive = '';
  private perRow = 0;

  constructor() {
    this.el.setAttribute('aria-label', 'Οπτικοποίηση πινάκων');
    this.el.innerHTML = `<div class="ar-legend" aria-label="Υπόμνημα"><span class="lg lg-r">ανάγνωση</span><span class="lg lg-c">σύγκριση</span><span class="lg lg-w">εγγραφή</span><span class="lg lg-s">αντιμετάθεση</span><span class="lg lg-cur">τρέχων δείκτης</span></div>`;
    this.listEl.className = 'ar-list';
    this.el.append(this.listEl);
    this.renderEmpty();
    new ResizeObserver(() => { if (this.visible) { const p = this.computePerRow(); if (p !== this.perRow) { this.perRow = p; this.render(true); } } }).observe(this.el);
  }

  setVisible(v: boolean) { this.visible = v; if (v && this.dirty) this.render(); }
  setUses(u: IndexUses | undefined) { this.uses = u; }
  reset() { this.snap = undefined; this.cards.clear(); this.lastActive = ''; this.dirty = true; if (this.visible) this.render(true); }
  update(snap: Snapshot) { this.snap = snap; this.dirty = true; if (this.visible) this.render(); }

  private computePerRow() { return Math.max(4, Math.floor(((this.el.clientWidth || 360) - 28) / 56)); }

  private renderEmpty() {
    this.listEl.innerHTML = '<div class="panel-empty"><b>Οι πίνακες εμφανίζονται κατά την εκτέλεση.</b><br>Πατήστε <i>Βηματική εκτέλεση</i> για να δείτε κάθε ανάγνωση, σύγκριση και εγγραφή στοιχείου.</div>';
    this.cards.clear();
  }

  private render(force = false) {
    this.dirty = false;
    const s = this.snap;
    if (!this.perRow) this.perRow = this.computePerRow();
    const items: { fi: number; f: FrameSnap; v: VarSnap }[] = [];
    if (s) for (let fi = s.frames.length - 1; fi >= 0; fi--) for (const v of s.frames[fi].vars) if (v.arr) items.push({ fi, f: s.frames[fi], v });
    if (!s || !items.length) {
      this.listEl.innerHTML = `<div class="panel-empty">${s ? 'Το πρόγραμμα δεν έχει πίνακες (ή δεν έχουν πάρει ακόμη τιμές).' : '<b>Οι πίνακες εμφανίζονται κατά την εκτέλεση.</b><br>Πατήστε <i>Βηματική εκτέλεση</i> για να δείτε κάθε ανάγνωση, σύγκριση και εγγραφή στοιχείου.'}</div>`;
      this.cards.clear();
      return;
    }
    const keys = items.map((i) => `${i.fi}:${i.v.name.toUpperCase()}`);
    if (force || keys.join('|') !== [...this.cards.keys()].join('|') || this.listEl.querySelector('.panel-empty')) {
      this.listEl.innerHTML = '';
      this.cards.clear();
      for (const k of keys) {
        const el = document.createElement('article');
        el.className = 'ar-card';
        el.innerHTML = '<header class="ar-head"></header><div class="ar-info"></div><div class="ar-host"></div>';
        this.cards.set(k, { key: k, el, head: el.querySelector('.ar-head')!, info: el.querySelector('.ar-info')!, host: el.querySelector('.ar-host')!, sig: '' });
        this.listEl.append(el);
      }
    }
    const multi = s.frames.length > 1;
    items.forEach((it, i) => this.renderCard(this.cards.get(keys[i])!, it.f, it.v, it.v.arr!, multi, s));
  }

  private offsetOf(a: ArraySnap, idx: number[]): number {
    let off = 0;
    for (let d = 0; d < idx.length; d++) { if (idx[d] < 1 || idx[d] > a.dims[d]) return -1; off = off * a.dims[d] + (idx[d] - 1); }
    return off;
  }

  private renderCard(card: Card, f: FrameSnap, v: VarSnap, a: ArraySnap, multi: boolean, s: Snapshot) {
    const two = a.dims.length > 1;
    const cols = two ? a.dims[a.dims.length - 1] : this.perRow;
    const rows = two ? a.dims.slice(0, -1).reduce((x, y) => x * y, 1) : Math.max(1, Math.ceil(a.cells.length / cols));
    card.head.innerHTML = `<b>${esc(v.name)}</b><span>[${a.dims.join(' × ')}]</span><em>${esc(typeLabel(v.type))}${a.fixed ? '' : ' · δυναμικός'}</em>${multi ? `<small>${f.sub === null ? 'κυρίως' : esc(f.name)}</small>` : ''}`;

    // πρόσφατες προσβάσεις
    const flags = new Map<number, Set<string>>();
    let active = -1;
    for (const r of (s.recent ?? []) as ArrAccess[]) {
      if (r.scope !== f.name || r.name.toUpperCase() !== v.name.toUpperCase()) continue;
      const off = this.offsetOf(a, r.idx);
      if (off < 0) continue;
      (flags.get(off) ?? flags.set(off, new Set()).get(off)!).add(r.k);
      active = off;
    }
    // δείκτες παρακολούθησης (στατικά από τον κώδικα) και οι τρέχουσες τιμές τους
    const uses = this.uses?.get(v.name.toUpperCase());
    const watch: { dim: number; name: string; val?: number }[] = [];
    if (uses) {
      for (const [dim, names] of uses) {
        for (const name of names) {
          const sv = f.vars.find((x) => !x.arr && x.name.toUpperCase() === name.toUpperCase());
          watch.push({ dim, name, val: typeof sv?.v === 'number' ? sv.v : undefined });
        }
      }
    }
    card.info.innerHTML = watch.length
      ? `<span class="ar-w-l">Δείκτες:</span>${watch.map((w) => {
        const ok = w.val !== undefined && w.val >= 1 && w.val <= a.dims[Math.min(w.dim, a.dims.length - 1)];
        return `<span class="ar-w ${ok ? '' : 'is-off'}" title="${ok ? '' : 'εκτός ορίων ή χωρίς τιμή'}">${esc(w.name)} = ${w.val === undefined ? '—' : w.val}</span>`;
      }).join('')}`
      : '';
    const wAt = (dim: number, k: number) => watch.filter((w) => w.dim === dim && w.val === k).map((w) => w.name);

    const sig = `${a.dims.join(',')}:${cols}:${a.cells.length}`;
    const cellFn = (r: number, c: number) => {
      const off = r * cols + c;
      if (off >= a.cells.length) return null;
      const val = a.cells[off];
      const fl = flags.get(off);
      const cls = [val === null ? 'is-empty' : '', fl?.has('w') ? 'is-w' : fl?.has('s') ? 'is-s' : fl?.has('c') ? 'is-c' : fl?.has('r') ? 'is-r' : '', off === active ? 'is-act' : ''];
      let badge = '';
      if (two) {
        const rn = wAt(0, r + 1), cn = wAt(1, c + 1);
        if (rn.length && cn.length) cls.push('is-cur');
      } else {
        const n = wAt(0, off + 1);
        if (n.length) { cls.push('is-cur'); badge = `<em>${esc(n.join(','))}</em>`; }
      }
      const label = two ? '' : `<i>${off + 1}</i>`;
      return { html: `${label}<b>${esc(showValue(val))}</b>${badge}`, cls: cls.filter(Boolean).join(' '), title: `${v.name}[${two ? `${r + 1}, ${c + 1}` : off + 1}] = ${showValue(val)}` };
    };

    if (!card.grid || card.sig !== sig) {
      card.sig = sig;
      card.host.innerHTML = '';
      card.grid = new VGrid(two
        ? { rows, cols, cw: 62, ch: 34, maxH: 340, rowHeader: (r) => ({ html: String(r + 1), cls: wAt(0, r + 1).length ? 'is-w' : '' }), colHeader: (c) => ({ html: String(c + 1), cls: wAt(1, c + 1).length ? 'is-w' : '' }) }
        : { rows, cols, cw: 56, ch: 50, maxH: 340 }, cellFn);
      card.host.append(card.grid.el);
    } else {
      card.grid.opts.rowHeader && (card.grid.opts.rowHeader = (r) => ({ html: String(r + 1), cls: wAt(0, r + 1).length ? 'is-w' : '' }));
      card.grid.opts.colHeader && (card.grid.opts.colHeader = (c) => ({ html: String(c + 1), cls: wAt(1, c + 1).length ? 'is-w' : '' }));
      card.grid.cell = cellFn;
      card.grid.refresh();
    }
    if (a.truncated) card.info.innerHTML += `<span class="ar-w is-off">Εμφανίζονται τα πρώτα ${a.cells.length.toLocaleString('el-GR')} στοιχεία</span>`;
    if (active >= 0 && `${card.key}:${active}:${s.steps}` !== this.lastActive) {
      this.lastActive = `${card.key}:${active}:${s.steps}`;
      card.grid.reveal(Math.floor(active / cols), active % cols);
    }
  }
}
