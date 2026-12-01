import type * as A from '../../engine/ast';
import type { At } from '../../worker/protocol';
import { buildFlowcharts, nodeIdFor, type Flow, type FlowResult } from '../../flowchart/layout';
import { flowSize, flowSvg } from '../../flowchart/svg';
import type { PanelView } from '../dock';
import { esc, printHtml, triggerDownload } from '../util';

const MIN_K = 0.15, MAX_K = 3;

/** Πάνελ «Διάγραμμα ροής»: παράγεται από το AST όταν ζητηθεί· ζουμ/μετακίνηση, συγχρονισμός με την εκτέλεση, εξαγωγές. */
export class FlowchartPanel implements PanelView {
  readonly id = 'flowchart' as const;
  readonly title = 'Διάγραμμα ροής';
  readonly el = document.createElement('section');
  private visible = false;
  private dirty = true;
  private result?: FlowResult;
  private message = '';
  private cur = 0;
  private at?: At;
  private k = 1; private tx = 0; private ty = 0;
  private fitted = false;
  private view!: HTMLElement;
  private svg?: SVGSVGElement;
  private bar!: HTMLElement;
  private warn!: HTMLElement;
  private pointers = new Map<number, { x: number; y: number }>();
  private moved = 0;
  private pinch?: { d: number; k: number };

  constructor(private readonly ctx: { onNodeClick: (line: number) => void; getName: () => string }) {
    this.el.className = 'fc-panel';
    this.el.setAttribute('aria-label', 'Διάγραμμα ροής');
    this.el.innerHTML = `
      <div class="fc-bar" role="toolbar" aria-label="Εργαλεία διαγράμματος">
        <select class="fc-flow" aria-label="Διάγραμμα υποπρογράμματος" hidden></select>
        <button class="btn btn-sm" data-fc="out" title="Σμίκρυνση" aria-label="Σμίκρυνση">−</button>
        <button class="btn btn-sm" data-fc="in" title="Μεγέθυνση" aria-label="Μεγέθυνση">+</button>
        <button class="btn btn-sm" data-fc="fit" title="Προσαρμογή στο πάνελ">Προσαρμογή</button>
        <button class="btn btn-sm" data-fc="one" title="Πραγματικό μέγεθος">1:1</button>
        <span class="fc-gap"></span>
        <button class="btn btn-sm" data-fc="svg" title="Εξαγωγή SVG">SVG</button>
        <button class="btn btn-sm" data-fc="png" title="Εξαγωγή PNG">PNG</button>
        <button class="btn btn-sm" data-fc="pdf" title="Εκτύπωση / αποθήκευση ως PDF">PDF</button>
      </div>
      <div class="fc-warn" role="note" hidden></div>
      <div class="fc-view" tabindex="0" aria-label="Διάγραμμα ροής — σύρετε για μετακίνηση, χρησιμοποιήστε + και − για ζουμ"></div>`;
    this.bar = this.el.querySelector('.fc-bar')!;
    this.warn = this.el.querySelector('.fc-warn')!;
    this.view = this.el.querySelector('.fc-view')!;
    this.bar.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-fc]');
      if (!b) return;
      switch (b.dataset.fc) {
        case 'in': this.zoomAt(1.25, this.view.clientWidth / 2, this.view.clientHeight / 2); break;
        case 'out': this.zoomAt(0.8, this.view.clientWidth / 2, this.view.clientHeight / 2); break;
        case 'fit': this.fit(); break;
        case 'one': this.k = 1; this.center(); this.apply(); break;
        case 'svg': this.exportSvg(); break;
        case 'png': void this.exportPng(); break;
        case 'pdf': this.exportPdf(); break;
      }
    });
    (this.bar.querySelector('.fc-flow') as HTMLSelectElement).onchange = (e) => {
      this.cur = Number((e.target as HTMLSelectElement).value);
      this.render(true);
    };
    this.bindPointer();
    this.render(true);
  }

  setVisible(v: boolean) {
    this.visible = v;
    if (v && this.dirty) this.render(!this.fitted);
    else if (v) this.apply();
  }

  /** Νέο πρόγραμμα (κώδικας χωρίς σφάλματα). */
  setProgram(program: A.Program | undefined, source: string, errorMessage?: string) {
    this.message = '';
    if (!program) {
      this.result = undefined;
      this.message = errorMessage ?? 'Δεν υπάρχει πρόγραμμα.';
    } else {
      const prevKey = this.result?.flows[this.cur]?.key;
      this.result = buildFlowcharts(program, source);
      const idx = this.result.flows.findIndex((f) => f.key === prevKey);
      this.cur = idx >= 0 ? idx : 0;
    }
    this.dirty = true;
    if (this.visible) this.render(!this.fitted);
  }

  /** Συγχρονισμός με την εκτέλεση: επισήμανση του κόμβου της επόμενης εντολής. */
  setActive(at: At | undefined) {
    this.at = at;
    if (!this.result) return;
    if (at && this.result.flows[this.cur]?.key !== at.sub) {
      const i = this.result.flows.findIndex((f) => f.key === at.sub);
      if (i >= 0 && i !== this.cur) { this.cur = i; this.dirty = true; if (this.visible) this.render(true); else return; }
    }
    if (this.visible) this.highlight(true);
  }

  private flow(): Flow | undefined { return this.result?.flows[this.cur]; }

  private render(refit: boolean) {
    this.dirty = false;
    const sel = this.bar.querySelector<HTMLSelectElement>('.fc-flow')!;
    const f = this.flow();
    if (!f || !this.result) {
      this.svg = undefined;
      this.view.innerHTML = `<div class="panel-empty">${esc(this.message || 'Το διάγραμμα ροής δημιουργείται από τον κώδικα όταν ανοίξει αυτό το πάνελ.')}</div>`;
      sel.hidden = true;
      this.warn.hidden = true;
      return;
    }
    sel.hidden = this.result.flows.length < 2;
    sel.innerHTML = this.result.flows.map((x, i) => `<option value="${i}" ${i === this.cur ? 'selected' : ''}>${x.key === null ? 'Κυρίως: ' : ''}${esc(x.title)}</option>`).join('');
    this.warn.hidden = !this.result.warnings.length;
    this.warn.innerHTML = this.result.warnings.map(esc).join('<br>');
    this.view.innerHTML = flowSvg(f);
    this.svg = this.view.querySelector('svg') as SVGSVGElement;
    this.highlight(false);
    if (refit || !this.fitted) { this.fit(); } else this.apply();
  }

  private nodeAt(f: Flow) {
    const at = this.at;
    if (!at || at.stmt < 0 || at.sub !== f.key) return undefined;
    const id = nodeIdFor(this.result?.stmtKinds[at.stmt], at.stmt, at.ph);
    return f.nodes.find((n) => n.id === id);
  }

  private highlight(follow: boolean) {
    const f = this.flow();
    if (!f || !this.svg) return;
    this.svg.querySelector('.fn.is-active')?.classList.remove('is-active');
    const n = this.nodeAt(f);
    if (!n) return;
    const g = [...this.svg.querySelectorAll<SVGGElement>('.fn')].find((x) => x.dataset.id === n.id);
    g?.classList.add('is-active');
    if (follow) this.ensureVisible(n.x, n.y, n.w, n.h, f);
  }

  private ensureVisible(x: number, y: number, w: number, h: number, f: Flow) {
    const sz = flowSize(f);
    const cw = this.view.clientWidth, ch = this.view.clientHeight;
    if (!cw || !ch) return;
    const sx = (x - sz.x) * this.k + this.tx, sy = (y - sz.y) * this.k + this.ty;
    const hw = (w / 2) * this.k + 24, hh = (h / 2) * this.k + 24;
    if (sx - hw >= 0 && sx + hw <= cw && sy - hh >= 0 && sy + hh <= ch) return;
    this.tx += cw / 2 - sx; this.ty += ch / 2 - sy;
    this.apply(true);
  }

  // ---------- Ζουμ / μετακίνηση ----------
  private apply(animate = false) {
    if (!this.svg) return;
    this.svg.style.transition = animate ? 'transform .28s ease' : 'none';
    this.svg.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.k})`;
  }
  private center() {
    const f = this.flow();
    if (!f) return;
    const sz = flowSize(f);
    this.tx = (this.view.clientWidth - sz.w * this.k) / 2;
    this.ty = Math.max(8, (this.view.clientHeight - sz.h * this.k) / 2);
  }
  fit() {
    const f = this.flow();
    if (!f) return;
    const sz = flowSize(f);
    const cw = this.view.clientWidth, ch = this.view.clientHeight;
    if (!cw || !ch) return;
    this.fitted = true;
    this.k = Math.min(MAX_K, Math.max(MIN_K, Math.min(cw / sz.w, ch / sz.h, 1.3) * 0.97));
    this.center();
    this.apply();
  }
  private zoomAt(factor: number, cx: number, cy: number) {
    const nk = Math.min(MAX_K, Math.max(MIN_K, this.k * factor));
    const r = nk / this.k;
    this.tx = cx - (cx - this.tx) * r;
    this.ty = cy - (cy - this.ty) * r;
    this.k = nk;
    this.apply();
  }

  private bindPointer() {
    const v = this.view;
    v.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = v.getBoundingClientRect();
      this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    v.addEventListener('pointerdown', (e) => {
      v.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.moved = 0;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: this.k };
      }
    });
    v.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (this.pointers.size === 1) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        this.moved += Math.abs(dx) + Math.abs(dy);
        this.tx += dx; this.ty += dy;
        this.apply();
      } else if (this.pointers.size === 2 && this.pinch) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const r = v.getBoundingClientRect();
        this.moved += 10;
        const target = this.pinch.k * (d / this.pinch.d);
        this.zoomAt(target / this.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const end = (e: PointerEvent) => {
      const had = this.pointers.delete(e.pointerId);
      if (!had) return;
      if (this.pointers.size < 2) this.pinch = undefined;
      if (this.moved < 6 && e.type === 'pointerup') { const el = document.elementFromPoint(e.clientX, e.clientY); if (el) this.clickAt(el); }
    };
    v.addEventListener('pointerup', end);
    v.addEventListener('pointercancel', end);
    v.addEventListener('keydown', (e) => {
      const t = e.target as Element;
      if ((e.key === 'Enter' || e.key === ' ') && t.classList.contains('fn')) { e.preventDefault(); this.clickAt(t); }
      const step = 60;
      if (e.key === 'ArrowLeft') { this.tx += step; this.apply(); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { this.tx -= step; this.apply(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { this.ty += step; this.apply(); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { this.ty -= step; this.apply(); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') this.zoomAt(1.25, v.clientWidth / 2, v.clientHeight / 2);
      else if (e.key === '-') this.zoomAt(0.8, v.clientWidth / 2, v.clientHeight / 2);
      else if (e.key === '0') this.fit();
    });
    new ResizeObserver(() => { if (this.visible && !this.fitted) this.fit(); }).observe(v);
  }

  private clickAt(el: Element) {
    const g = el.closest<SVGGElement>('.fn');
    const line = Number(g?.dataset.line ?? 0);
    if (line > 0) this.ctx.onNodeClick(line);
  }

  // ---------- Εξαγωγές ----------
  private baseName() { return (this.ctx.getName().replace(/\.[^.]+$/, '') || 'programma').replace(/[^\p{L}\p{N}_-]+/gu, '_'); }

  /** SVG του τρέχοντος διαγράμματος (αυτόνομο). */
  exportSvgString(): string | undefined {
    const f = this.flow();
    return f ? `<?xml version="1.0" encoding="UTF-8"?>\n${flowSvg(f, { inline: true })}` : undefined;
  }
  private exportSvg() {
    const s = this.exportSvgString();
    if (s) triggerDownload(`diagramma-${this.baseName()}.svg`, new Blob([s], { type: 'image/svg+xml;charset=utf-8' }));
  }
  private async exportPng() {
    const f = this.flow();
    if (!f) return;
    const sz = flowSize(f);
    const scale = Math.min(3, 8000 / Math.max(sz.w, sz.h));
    const svg = flowSvg(f, { inline: true });
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    try { await img.decode(); } catch { return; }
    const c = document.createElement('canvas');
    c.width = Math.round(sz.w * scale); c.height = Math.round(sz.h * scale);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob((b) => { if (b) triggerDownload(`diagramma-${this.baseName()}.png`, b); }, 'image/png');
  }
  private exportPdf() {
    if (!this.result) return;
    const body = this.result.flows.map((f) => `<section style="page-break-inside:avoid;margin-bottom:18px"><h2 style="font-size:14px">${f.key === null ? 'Κυρίως: ' : ''}${esc(f.title)}</h2>${flowSvg(f, { inline: true })}</section>`).join('');
    printHtml(`Διάγραμμα ροής — ${this.ctx.getName()}`, body);
  }
}
