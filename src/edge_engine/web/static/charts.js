// Small hand-drawn SVG charts shared by the game pages: axes, lines with labelled ends,
// shaded bands, an optional log scale, and tap or hover to read the values. Every number
// they draw comes from the server.
import { html, useState, useEffect, useRef } from "./core.js";

export const num = (x, d = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(d));

export const H = 230;
// The fallback drawing width, used until the chart has measured its box.
export const W = 560;
export const PAD = { l: 48, r: 92, t: 30, b: 42 };
// Below this width the line names move from the right edge into a legend under the plot,
// so a phone keeps most of its width for the lines.
const LEGEND_BELOW = 460;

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

// The chart draws in its box's own pixels (one SVG unit is one CSS pixel), so axis text is
// the same size on a phone as on a desktop instead of shrinking with the picture.
export function useChartWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(W);
  useEffect(() => {
    const el = ref.current;
    if (!el || !window.ResizeObserver) return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const px = Math.round(entry.contentRect.width);
      if (px > 0) setW(Math.max(280, Math.min(820, px)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// Which point is being read. A mouse reads on hover; a finger reads on tap and can slide
// along the chart; the arrow keys step and Esc clears. `xs` are the candidates' x in SVG units.
export function usePick(xs, w) {
  const [pick, setPick] = useState(null);
  const nearest = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - r.left) * w) / (r.width || 1);
    let best = null;
    xs.forEach((x, i) => { if (best === null || Math.abs(x - sx) < Math.abs(xs[best] - sx)) best = i; });
    return best;
  };
  const handlers = {
    tabIndex: 0,
    onPointerDown: (e) => {
      const i = nearest(e);
      setPick(e.pointerType === "mouse" ? i : (p) => (p === i ? null : i));
    },
    onPointerMove: (e) => { if (e.pointerType === "mouse" || e.buttons) setPick(nearest(e)); },
    onPointerLeave: (e) => { if (e.pointerType === "mouse") setPick(null); },
    onKeyDown: (e) => {
      if (!xs.length) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const d = e.key === "ArrowRight" ? 1 : -1;
        setPick((p) => (p === null ? (d > 0 ? 0 : xs.length - 1) : Math.max(0, Math.min(xs.length - 1, p + d))));
      } else if (e.key === "Escape") setPick(null);
    },
    onBlur: () => setPick(null),
  };
  return [pick === null || pick >= xs.length ? null : pick, handlers];
}

// A readout box beside the point at (x, y), kept inside the plot.
export function Tip({ x, y, lines, w, top = PAD.t }) {
  const width = 16 + 6.8 * Math.max(...lines.map((l) => String(l.text).length));
  const height = 10 + 17 * lines.length;
  const left = x + 12 + width > w - 4 ? x - 12 - width : x + 12;
  const ty = Math.max(top, Math.min(H - PAD.b - height, y - height / 2));
  return html`<g class="ch-tip" pointer-events="none">
    <rect x=${Math.max(4, left)} y=${ty} width=${width} height=${height} rx="4" />
    ${lines.map((l, i) => html`<text key=${i} x=${Math.max(4, left) + 8} y=${ty + 18 + 17 * i}
      class=${l.cls ? "ch-tip-" + l.cls : ""}>${l.text}</text>`)}
  </g>`;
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

// Lines with a label at their right end (or a legend below on a narrow screen), each with a
// short stroke of the line's colour so the label still names its line where lines meet.
// series: [{name, cls, pts: [[x, y]], step, dots, fmt, tipName}]
// bands:  [{cls, lo: [[x, y]], hi: [[x, y]]}], shaded areas drawn under the lines
// vlines: [{x, label}], dashed reference lines
// logY:   log scale for wealth; values at or below zero sit on the floor.
// tipX, tipY: how the readout writes an x and a y value.
export function LineChart({ series, bands = [], vlines = [], markers = [], xLabel, yLabel, label,
  whole = false, xWhole = false, logY = false, yFmt, zero = !logY, tipX, tipY }) {
  const [box, w] = useChartWidth();
  const below = w < LEGEND_BELOW;
  // Room on the right for the longest end label (about 7 units a character at 12px).
  const longest = Math.max(0, ...series.map((s) => (s.name || "").length));
  const r = below ? 16 : Math.max(PAD.r, 34 + 7 * longest);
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
  const ends = below ? [] : series.filter((s) => s.name).map((s) => ({ s, y: y(s.pts[s.pts.length - 1][1]) }))
    .sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i > 0) e.y = Math.max(e.y, ends[i - 1].y + 14); });
  // Then push back up from the bottom edge, so labels of lines ending low stay inside.
  for (let i = ends.length - 1; i >= 0; i--) {
    ends[i].y = Math.min(ends[i].y, i === ends.length - 1 ? H - PAD.b : ends[i + 1].y - 14);
  }

  // The readout: every x any line has, nearest first.
  const xVals = [...new Set(series.flatMap((s) => s.pts.map((p) => p[0])))].sort((a, b) => a - b);
  const [pick, pickers] = usePick(xVals.map(x), w);
  const fx = tipX || ((v) => `${xLabel} ${num(v)}`);
  const fy = tipY || yFmt || ((v) => num(v));
  let readout = null;
  if (pick !== null) {
    const xv = xVals[pick];
    const at = series.map((s) => {
      let best = s.pts[0];
      for (const p of s.pts) if (Math.abs(p[0] - xv) < Math.abs(best[0] - xv)) best = p;
      return { s, p: best };
    });
    const cx = x(xv);
    readout = html`<g class="ch-read">
      <line x1=${cx} x2=${cx} y1=${PAD.t} y2=${H - PAD.b} class="ch-cursor" />
      ${at.map(({ s, p }, i) => html`<circle key=${i} cx=${x(p[0])} cy=${y(p[1])} r="4.5" class=${"ch-hit " + s.cls} />`)}
      <${Tip} x=${cx} y=${Math.min(...at.map(({ p }) => y(p[1])))} w=${w}
        lines=${[{ text: fx(xv), cls: "head" }, ...at.map(({ s, p }) => ({
          text: `${s.tipName || s.name || ""}${s.tipName || s.name ? ": " : ""}${s.fmt ? s.fmt(p) : fy(p[1])}`, cls: s.cls }))]} />
    </g>`;
  }

  return html`<div class="ch-box" ref=${box}>
    <svg class="mm-chart ch-live" viewBox=${`0 0 ${w} ${H}`} role="img" aria-label=${label} ...${pickers}>
      <${Axes} x=${x} y=${y} xt=${ticks(x0, x1, w < 500 ? 4 : 6, xWhole)} yt=${yt} xLabel=${xLabel} yLabel=${yLabel}
        w=${w} r=${r} yFmt=${yFmt || ((t) => t)} />
      ${bands.map((b, i) => html`<path key=${"b" + i} d=${area(b)} class=${"mm-band " + b.cls}>
        ${b.title && html`<title>${b.title}</title>`}</path>`)}
      ${vlines.map((v, i) => html`<g key=${"v" + i}>
        <line x1=${x(v.x)} x2=${x(v.x)} y1=${PAD.t} y2=${H - PAD.b} class="mm-fair" />
        <text x=${x(v.x)} y=${PAD.t - 6 - (below && i % 2 ? 12 : 0)} text-anchor="middle" class="mm-end">${v.label}</text></g>`)}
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
      ${readout}
    </svg>
    ${below && series.some((s) => s.name) && html`<ul class="ch-legend">
      ${series.filter((s) => s.name).map((s) => html`<li key=${s.name}><i class=${"ch-swatch " + s.cls}></i>${s.name}</li>`)}
    </ul>`}
    <p class="ch-hint">Tap or slide on the chart to read it.</p>
  </div>`;
}
