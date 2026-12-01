/** Εικονικοποιημένο πλέγμα (σχεδιάζει μόνο τα ορατά κελιά) — για μεγάλους πίνακες χιλιάδων στοιχείων. */
export interface Cell { html: string; cls?: string; title?: string }
export interface VGridOpts {
  rows: number;
  cols: number;
  cw: number;
  ch: number;
  /** Μέγιστο ύψος περιοχής κελιών σε px. */
  maxH: number;
  rowHeader?: (r: number) => { html: string; cls?: string };
  colHeader?: (c: number) => { html: string; cls?: string };
}

const HDR_H = 24;
const HDR_W = 44;

export class VGrid {
  readonly el = document.createElement('div');
  private body = document.createElement('div');
  private sp = document.createElement('div');
  private rh?: HTMLElement;
  private ch?: HTMLElement;
  private raf = 0;
  constructor(public opts: VGridOpts, public cell: (r: number, c: number) => Cell | null) {
    const { rows, cols, cw, ch } = opts;
    const hasR = !!opts.rowHeader, hasC = !!opts.colHeader;
    this.el.className = 'vg';
    this.el.style.gridTemplateColumns = hasR ? `${HDR_W}px minmax(0,1fr)` : 'minmax(0,1fr)';
    this.el.style.gridTemplateRows = hasC ? `${HDR_H}px auto` : 'auto';
    if (hasR && hasC) this.el.append(Object.assign(document.createElement('div'), { className: 'vg-corner' }));
    if (hasC) { this.ch = document.createElement('div'); this.ch.className = 'vg-ch'; this.el.append(this.ch); }
    if (hasR) { this.rh = document.createElement('div'); this.rh.className = 'vg-rh'; this.rh.style.height = `${Math.min(rows * ch, opts.maxH) + 12}px`; this.el.append(this.rh); }
    this.body.className = 'vg-body';
    this.body.style.maxHeight = `${opts.maxH}px`;
    this.sp.className = 'vg-sp';
    this.sp.style.width = `${cols * cw}px`;
    this.sp.style.height = `${rows * ch}px`;
    this.body.append(this.sp);
    this.el.append(this.body);
    this.body.addEventListener('scroll', () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.refresh(); }); }, { passive: true });
    this.refresh();
  }

  /** Κάνει ορατό το κελί (r, c). */
  reveal(r: number, c: number) {
    const { cw, ch } = this.opts;
    const b = this.body;
    const x = c * cw, y = r * ch;
    if (y < b.scrollTop) b.scrollTop = Math.max(0, y - ch);
    else if (y + ch > b.scrollTop + b.clientHeight) b.scrollTop = y + ch - b.clientHeight + ch;
    if (x < b.scrollLeft) b.scrollLeft = Math.max(0, x - cw);
    else if (x + cw > b.scrollLeft + b.clientWidth) b.scrollLeft = x + cw - b.clientWidth + cw;
  }

  refresh() {
    const { rows, cols, cw, ch } = this.opts;
    const b = this.body;
    const vw = b.clientWidth || 320, vh = b.clientHeight || this.opts.maxH;
    const c0 = Math.max(0, Math.floor(b.scrollLeft / cw) - 1), c1 = Math.min(cols, Math.ceil((b.scrollLeft + vw) / cw) + 1);
    const r0 = Math.max(0, Math.floor(b.scrollTop / ch) - 1), r1 = Math.min(rows, Math.ceil((b.scrollTop + vh) / ch) + 1);
    const out: string[] = [];
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const d = this.cell(r, c);
        if (!d) continue;
        out.push(`<div class="vc ${d.cls ?? ''}" style="left:${c * cw}px;top:${r * ch}px;width:${cw - 4}px;height:${ch - 4}px"${d.title ? ` title="${d.title.replace(/"/g, '&quot;')}"` : ''}>${d.html}</div>`);
      }
    }
    this.sp.innerHTML = out.join('');
    if (this.ch && this.opts.colHeader) {
      const h: string[] = [];
      for (let c = c0; c < c1; c++) { const d = this.opts.colHeader(c); h.push(`<div class="vh ${d.cls ?? ''}" style="left:${c * cw}px;width:${cw - 4}px">${d.html}</div>`); }
      this.ch.innerHTML = `<div class="vg-hin" style="width:${cols * cw}px;transform:translateX(${-b.scrollLeft}px)">${h.join('')}</div>`;
    }
    if (this.rh && this.opts.rowHeader) {
      const h: string[] = [];
      for (let r = r0; r < r1; r++) { const d = this.opts.rowHeader(r); h.push(`<div class="vh ${d.cls ?? ''}" style="top:${r * ch}px;height:${ch - 4}px;line-height:${ch - 4}px">${d.html}</div>`); }
      this.rh.innerHTML = `<div class="vg-hin" style="height:${rows * ch}px;transform:translateY(${-b.scrollTop}px)">${h.join('')}</div>`;
    }
  }
}
