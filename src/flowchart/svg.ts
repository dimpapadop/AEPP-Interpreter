import type { FEdge, FNode, Flow } from './layout';

const PAD = 28;
const LH = 17;
let uid = 0;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const f1 = (n: number) => Math.round(n * 10) / 10;

export function flowSize(flow: Flow) {
  const b = flow.bounds;
  return { x: b.minX - PAD, y: b.minY - PAD, w: b.maxX - b.minX + 2 * PAD, h: b.maxY - b.minY + 2 * PAD };
}

const INLINE = {
  stroke: '#1f2430', fill: '#ffffff', text: '#111827', edge: '#374151', label: '#374151', decision: '#fff8e6', io: '#eef6ff', terminal: '#eaf7ee', call: '#f4efff',
};

function shape(n: FNode, inline: boolean): string {
  const { x, y, w, h } = n;
  const st = (fill: string) => (inline ? ` fill="${fill}" stroke="${INLINE.stroke}" stroke-width="1.6"` : '');
  switch (n.kind) {
    case 'terminal': return `<rect class="shape" x="${f1(x - w / 2)}" y="${f1(y - h / 2)}" width="${f1(w)}" height="${f1(h)}" rx="${f1(h / 2)}"${st(INLINE.terminal)}/>`;
    case 'process': return `<rect class="shape" x="${f1(x - w / 2)}" y="${f1(y - h / 2)}" width="${f1(w)}" height="${f1(h)}"${st(INLINE.fill)}/>`;
    case 'call': return `<rect class="shape" x="${f1(x - w / 2)}" y="${f1(y - h / 2)}" width="${f1(w)}" height="${f1(h)}"${st(INLINE.call)}/><path class="shape-in" d="M${f1(x - w / 2 + 10)} ${f1(y - h / 2)}v${f1(h)}M${f1(x + w / 2 - 10)} ${f1(y - h / 2)}v${f1(h)}" fill="none"${inline ? ` stroke="${INLINE.stroke}" stroke-width="1.6"` : ''}/>`;
    case 'io': { const s = 14; return `<polygon class="shape" points="${f1(x - w / 2 + s)},${f1(y - h / 2)} ${f1(x + w / 2)},${f1(y - h / 2)} ${f1(x + w / 2 - s)},${f1(y + h / 2)} ${f1(x - w / 2)},${f1(y + h / 2)}"${st(INLINE.io)}/>`; }
    case 'decision': return `<polygon class="shape" points="${f1(x)},${f1(y - h / 2)} ${f1(x + w / 2)},${f1(y)} ${f1(x)},${f1(y + h / 2)} ${f1(x - w / 2)},${f1(y)}"${st(INLINE.decision)}/>`;
    case 'connector': return `<circle class="shape" cx="${f1(x)}" cy="${f1(y)}" r="7"${st(INLINE.fill)}/>`;
    default: return '';
  }
}

function nodeSvg(n: FNode, inline: boolean, active?: string | null): string {
  if (n.kind === 'join') return '';
  const cls = `fn fn-${n.kind}${active === n.id ? ' is-active' : ''}`;
  const text = n.lines.length
    ? `<text class="ft" x="${f1(n.x + (n.kind === 'io' ? 0 : 0))}" y="${f1(n.y - ((n.lines.length - 1) * LH) / 2 + 5)}" text-anchor="middle"${inline ? ` fill="${INLINE.text}" font-family="system-ui,Segoe UI,Roboto,sans-serif" font-size="13"` : ''}>${n.lines.map((l, i) => `<tspan x="${f1(n.x)}" dy="${i === 0 ? 0 : LH}">${esc(l)}</tspan>`).join('')}</text>`
    : '';
  const title = n.full ? `<title>${esc(n.full)}${n.line ? ` (γραμμή ${n.line})` : ''}</title>` : '';
  return `<g class="${cls}" data-id="${esc(n.id)}" data-line="${n.line}"${n.line ? ' role="button" tabindex="0"' : ''}>${title}${shape(n, inline)}${text}</g>`;
}

function edgeSvg(e: FEdge, inline: boolean, marker: string): string {
  const d = e.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${f1(x)} ${f1(y)}`).join('');
  const path = `<path class="fe" d="${d}" fill="none"${inline ? ` stroke="${INLINE.edge}" stroke-width="1.5"` : ''}${e.arrow ? ` marker-end="url(#${marker})"` : ''}/>`;
  const label = e.label && e.labelAt
    ? `<text class="fl" x="${f1(e.labelAt[0])}" y="${f1(e.labelAt[1])}" text-anchor="${e.labelAt[2]}"${inline ? ` fill="${INLINE.label}" font-family="system-ui,sans-serif" font-size="11" font-weight="700"` : ''}>${e.label}</text>`
    : '';
  return path + label;
}

/** Παράγει το SVG ενός διαγράμματος. `inline`: αυτόνομο (εξαγωγή/εκτύπωση) με ενσωματωμένα χρώματα, αλλιώς με κλάσεις CSS της εφαρμογής. */
export function flowSvg(flow: Flow, opts: { inline?: boolean; active?: string | null; title?: string } = {}): string {
  const inline = !!opts.inline;
  const sz = flowSize(flow);
  const marker = `arr${uid++}`;
  const defs = `<defs><marker id="${marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="fa"${inline ? ` fill="${INLINE.edge}"` : ''}/></marker></defs>`;
  const bg = inline ? `<rect x="${f1(sz.x)}" y="${f1(sz.y)}" width="${f1(sz.w)}" height="${f1(sz.h)}" fill="#ffffff"/>` : '';
  const title = esc(opts.title ?? `Διάγραμμα ροής: ${flow.title}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="flow-svg" viewBox="${f1(sz.x)} ${f1(sz.y)} ${f1(sz.w)} ${f1(sz.h)}" width="${f1(sz.w)}" height="${f1(sz.h)}" role="img" aria-label="${title}"><title>${title}</title>${defs}${bg}<g class="viewport"><g class="edges">${flow.edges.map((e) => edgeSvg(e, inline, marker)).join('')}</g><g class="nodes">${flow.nodes.map((n) => nodeSvg(n, inline, opts.active)).join('')}</g></g></svg>`;
}
