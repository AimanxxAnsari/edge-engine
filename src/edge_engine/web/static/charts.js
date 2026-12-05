// Small hand-drawn SVG charts shared by the game pages: axes, lines with labelled ends,
// shaded bands and an optional log scale. Every number they draw comes from the server.
import { html } from "./core.js";

export const num = (x, d = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(d));

export const H = 230;
// Charts draw in a narrower box on a phone so their text stays readable when scaled.
const narrow = () => window.innerWidth < 600;
export const W = narrow() ? 340 : 560;
export const PAD = { l: 48, r: 92, t: 30, b: 42 };

export function scale(lo, hi, a, b) {
  const span = hi - lo || 1;
  return (x) => a + ((x - lo) / span) * (b - a);
}

export function ticks(lo, hi, n = 5, whole = false) {
  const step = Math.max(whole ? 1 : 0, Math.pow(10, Math.floor(Math.log10((hi - lo) / n || 1))));
  const nice = [1, 2, 5, 10].map((m) => m * step).find((s) => (hi - lo) / s <= n) || step * 10;
  const out = [];
  for (let t = Math.ceil(lo / nice) * nice; t <= hi + 1e-9; t += nice) out.push(Math.round(t * 1e6) / 1e6);
  return out;
}

// Ticks for a log axis, in data units: 1, 2, 5 times powers of ten, thinned to whole
// decades when the range is wide.
function logTicks(lo, hi) {
  const out = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++) {
    for (const m of [1, 2, 5]) {
      const t = m * Math.pow(10, k);
      if (t >= lo * 0.999 && t <= hi * 1.001) out.push(t);
    }
  }
  return out.length > 7 ? out.filter((t) => Math.abs(Math.log10(t) % 1) < 1e-9) : out;
}

export function Axes({ x, y, xt, yt, xLabel, yLabel, w = W, yFmt = (t) => t, r = PAD.r }) {
  return html`<g class="mm-axis">
    ${yt.map((t) => html`<g key=${"y" + t}>
      <line x1=${PAD.l} x2=${w - r} y1=${y(t)} y2=${y(t)} class=${t === 0 ? "zero" : "grid"} />
      <text x=${PAD.l - 6} y=${y(t)} text-anchor="end" dominant-baseline="central">${yFmt(t)}</text></g>`)}
    ${xt.map((t) => html`<text key=${"x" + t} x=${x(t)} y=${H - PAD.b + 16} text-anchor="middle">${t}</text>`)}
    <text x=${(PAD.l + w - r) / 2} y=${H - 4} text-anchor="middle">${xLabel}</text>
    <text x=${4} y=${6} dominant-baseline="hanging" class="mm-ylabel">${yLabel}</text>
  </g>`;
}

// Lines with a label at their right end, each with a short stroke of the line's colour
// so the label still names its line where several lines meet.
// series: [{name, cls, pts: [[x, y]], step, dots, fmt}]
// bands:  [{cls, lo: [[x, y]], hi: [[x, y]]}], shaded areas drawn under the lines
// vlines: [{x, label}], dashed reference lines
// logY:   log scale for wealth; values at or below zero sit on the floor.
export function LineChart({ series, bands = [], vlines = [], markers = [], xLabel, yLabel, label,
  w = W, whole = false, xWhole = false, logY = false, yFmt, zero = !logY }) {
  // Room on the right for the longest end label (about 7 units a character at 12px).
  const longest = Math.max(0, ...series.map((s) => (s.name || "").length));
  const r = Math.max(PAD.r, 34 + 7 * longest);
  const floor = logY ? Math.min(...series.flatMap((s) => s.pts.map((p) => p[1])).filter((v) => v > 0), 1) / 2 : 0;
  const ty = (v) => (logY ? Math.log10(Math.max(v, floor)) : v);
  const allPts = series.flatMap((s) => s.pts).concat(bands.flatMap((b) => b.lo.concat(b.hi)));
  const xs = allPts.map((p) => p[0]);
  const raw = allPts.map((p) => p[1]).concat(markers.map((m) => m.y), zero ? [0] : []);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  let yt, y0, y1;
  if (logY) {
    const vals = raw.map((v) => Math.max(v, floor));
    yt = logTicks(Math.min(...vals), Math.max(...vals));
    [y0, y1] = [Math.log10(Math.min(...vals)), Math.log10(Math.max(...vals))];
  } else {
    yt = ticks(Math.min(...raw), Math.max(...raw), 5, whole);
    [y0, y1] = [Math.min(...raw, yt[0]), Math.max(...raw, yt[yt.length - 1])];
  }
  const x = scale(x0, x1, PAD.l, w - r);
  const yLin = scale(y0, y1, H - PAD.b, PAD.t);
  const y = (v) => yLin(ty(v));
  const path = (s) => s.pts.map((p, i) => {
    if (i === 0) return `M${x(p[0])},${y(p[1])}`;
    return s.step ? `H${x(p[0])}V${y(p[1])}` : `L${x(p[0])},${y(p[1])}`;
  }).join("");
  const area = (b) => [...b.hi, ...b.lo.slice().reverse()]
    .map((p, i) => `${i ? "L" : "M"}${x(p[0])},${y(p[1])}`).join("") + "Z";
  // Spread the end labels so they never sit on top of each other.
  const ends = series.filter((s) => s.name).map((s) => ({ s, y: y(s.pts[s.pts.length - 1][1]) }))
    .sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i > 0) e.y = Math.max(e.y, ends[i - 1].y + 14); });
  // Then push back up from the bottom edge, so labels of lines ending low stay inside.
  for (let i = ends.length - 1; i >= 0; i--) {
    ends[i].y = Math.min(ends[i].y, i === ends.length - 1 ? H - PAD.b : ends[i + 1].y - 14);
  }
  return html`<svg class="mm-chart" viewBox=${`0 0 ${w} ${H}`} role="img" aria-label=${label}>
    <${Axes} x=${x} y=${y} xt=${ticks(x0, x1, w < 500 ? 4 : 6, xWhole)} yt=${yt} xLabel=${xLabel} yLabel=${yLabel}
      w=${w} r=${r} yFmt=${yFmt || ((t) => t)} />
    ${bands.map((b, i) => html`<path key=${"b" + i} d=${area(b)} class=${"mm-band " + b.cls}>
      ${b.title && html`<title>${b.title}</title>`}</path>`)}
    ${vlines.map((v, i) => html`<g key=${"v" + i}>
      <line x1=${x(v.x)} x2=${x(v.x)} y1=${PAD.t} y2=${H - PAD.b} class="mm-fair" />
      <text x=${x(v.x)} y=${PAD.t - 6} text-anchor="middle" class="mm-end">${v.label}</text></g>`)}
    ${series.map((s, i) => html`<path key=${s.name || i} d=${path(s)} class=${"mm-line " + s.cls} />`)}
    ${series.filter((s) => s.dots).map((s) => s.pts.map((p, i) => html`
      <circle key=${s.name + i} cx=${x(p[0])} cy=${y(p[1])} r="4" class=${"mm-dot " + s.cls}>
        <title>${s.name}: ${s.fmt ? s.fmt(p) : `${p[0]}, ${num(p[1])}`}</title></circle>`))}
    ${ends.map((e) => html`<g key=${e.s.name}>
      <line x1=${w - r + 6} x2=${w - r + 20} y1=${e.y} y2=${e.y} class=${"mm-line " + e.s.cls} />
      <text x=${w - r + 24} y=${e.y} dominant-baseline="central" class="mm-end">${e.s.name}</text></g>`)}
    ${markers.map((m, i) => html`<g key=${"m" + i}>
      <circle cx=${x(m.x)} cy=${y(m.y)} r="6" class="mm-marker"><title>${m.title}</title></circle>
      <text x=${x(m.x)} y=${y(m.y) - 10} text-anchor="middle" class="mm-end">${m.label}</text></g>`)}
  </svg>`;
}
