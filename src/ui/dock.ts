import type { PanelId, Prefs } from './prefs';

export interface PanelView {
  id: PanelId;
  title: string;
  el: HTMLElement;
  /** Καλείται όταν το πάνελ γίνεται ορατό/αόρατο (οι αλλαγές δεδομένων σχεδιάζονται μόνο όταν είναι ορατό). */
  setVisible(v: boolean): void;
}

/** Δεξί/κάτω πλαίσιο με καρτέλες για τα προαιρετικά πάνελ. Κρυφό μέχρι να ανοίξει κάποιο πάνελ. */
export class Dock {
  private panels = new Map<PanelId, PanelView>();
  private lastVisible = new Map<PanelId, boolean>();
  constructor(
    private readonly root: HTMLElement,
    private readonly tabsEl: HTMLElement,
    private readonly bodyEl: HTMLElement,
    private readonly splitter: HTMLElement,
    private readonly prefs: Prefs,
    private readonly ctx: { mobileToolsVisible: () => boolean; onChange: () => void; allowed: (id: PanelId) => boolean },
  ) {
    tabsEl.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const close = t.closest<HTMLElement>('[data-close]');
      if (close) { this.setOpen(close.dataset.close as PanelId, false); return; }
      const tab = t.closest<HTMLElement>('[data-tab]');
      if (tab) { this.prefs.dockTab = tab.dataset.tab as PanelId; this.sync(); this.ctx.onChange(); }
    });
    tabsEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const open = this.openIds();
      const i = open.indexOf(this.active() as PanelId);
      const n = open[(i + (e.key === 'ArrowRight' ? 1 : open.length - 1)) % open.length];
      if (n) { this.prefs.dockTab = n; this.sync(); this.tabsEl.querySelector<HTMLElement>(`[data-tab="${n}"]`)?.focus(); this.ctx.onChange(); }
    });
  }

  register(p: PanelView) {
    this.panels.set(p.id, p);
    p.el.classList.add('dock-panel');
    p.el.hidden = true;
    this.bodyEl.append(p.el);
  }

  openIds(): PanelId[] {
    return [...this.panels.keys()].filter((id) => this.isOpen(id));
  }
  isOpen(id: PanelId) { return !!this.prefs.panels[id] && this.ctx.allowed(id); }
  active(): PanelId | undefined {
    const open = this.openIds();
    return open.includes(this.prefs.dockTab) ? this.prefs.dockTab : open[0];
  }
  anyOpen() { return this.openIds().length > 0; }

  /** Το πάνελ είναι ανοιχτό, ενεργή καρτέλα και εμφανές στην οθόνη (σε κινητό: καρτέλα «Εργαλεία»). */
  isVisible(id: PanelId) {
    return this.isOpen(id) && this.active() === id && this.ctx.mobileToolsVisible();
  }

  setOpen(id: PanelId, on: boolean) {
    if (on && !this.ctx.allowed(id)) return;
    this.prefs.panels[id] = on;
    if (on) this.prefs.dockTab = id;
    this.prefs.preset = 'custom';
    this.sync();
    this.ctx.onChange();
  }

  /** Συγχρονίζει το DOM με τις προτιμήσεις. */
  sync() {
    const open = this.openIds();
    const act = this.active();
    this.root.hidden = open.length === 0;
    this.splitter.hidden = open.length === 0;
    this.tabsEl.innerHTML = open.map((id) => {
      const p = this.panels.get(id)!;
      return `<div class="dock-tab ${id === act ? 'is-active' : ''}"><button role="tab" type="button" data-tab="${id}" aria-selected="${id === act}" tabindex="${id === act ? 0 : -1}">${p.title}</button><button type="button" class="dock-x" data-close="${id}" title="Κλείσιμο πάνελ ${p.title}" aria-label="Κλείσιμο πάνελ ${p.title}">×</button></div>`;
    }).join('');
    for (const [id, p] of this.panels) p.el.hidden = id !== act;
    this.refreshVisibility();
  }

  /** Ειδοποιεί τα πάνελ για αλλαγές ορατότητας (καλείται και όταν αλλάζει η καρτέλα κινητού). */
  refreshVisibility() {
    for (const id of this.panels.keys()) {
      const v = this.isVisible(id);
      if (this.lastVisible.get(id) !== v) { this.lastVisible.set(id, v); this.panels.get(id)!.setVisible(v); }
    }
  }
}
