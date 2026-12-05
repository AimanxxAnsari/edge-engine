// Market making page: the items, your book, a price ladder for quoting, and the
// end-of-game charts. Every number comes from the server; fair value, sd and the
// distribution arrive only after you have answered them (D-058).
import { html, useState } from "./core.js";
import { Die } from "./dice.js";
import { PlayingCard } from "./cards.js";

const num = (x, d = 2) => (Number.isInteger(x) ? String(x) : x.toFixed(d));
const signed = (x, d = 2) => `${x > 0 ? "+" : ""}${x.toFixed(d)}`;

// The engine labels a ten as "10"; the card picture wants one character.
const cardOf = (label) => (label === "10" ? "T" : label);

function Item({ kind, label }) {
  if (kind === "dice") return html`<${Die} value=${label ? Number(label) : null} />`;
  return html`<${PlayingCard} card=${label ? cardOf(label) : null} small=${true} />`;
}

function Items({ v, labels }) {
  const hidden = v.n - labels.length;
  return html`<div class="mm-items">
    ${labels.map((l, i) => html`<${Item} key=${i} kind=${v.kind} label=${l} />`)}
    ${Array.from({ length: hidden }, (_, i) => html`<${Item} key=${"h" + i} kind=${v.kind} label=${null} />`)}
  </div>`;
}

function Stat({ label, value, note }) {
  return html`<div class="mm-stat"><span class="muted">${label}</span>
    <strong>${value === null ? html`<span class="muted">${note}</span>` : value}</strong></div>`;
}

function Book({ v }) {
  const after = "after you answer";
  return html`<div class="mm-stats">
    <${Stat} label="Position" value=${`${signed(v.position, 0)} of ±${v.limit}`} />
    <${Stat} label="Cash" value=${signed(v.cash)} />
    <${Stat} label="Fair value" value=${v.fair === null ? null : num(v.fair)} note=${after} />
    <${Stat} label="Std dev" value=${v.sd === null ? null : v.sd.toFixed(2)} note=${after} />
    <${Stat} label="Marked P&L" value=${v.mark === null ? null : signed(v.mark)} note=${after} />
  </div>`;
}

function LastRound({ r }) {
  const bought = r.trades.filter((t) => t.side === 1);
  const sold = r.trades.filter((t) => t.side === -1);
  const list = (ts) => ts.map((t) => num(t.price)).join(", ");
  const traded = `you bought ${bought.length}${bought.length ? ` (at ${list(bought)})` : ""} and sold ${sold.length}${sold.length ? ` (at ${list(sold)})` : ""}`;
  return html`<p>Last round: ${r.trades.length === 0 ? "no trades" : traded}. Then ${r.item} was revealed.
    <span class="muted"> Who was informed is shown at the end.</span></p>`;
}

// --- small SVG charts -----------------------------------------------------------------

const H = 230;
// Charts draw in a narrower box on a phone so their text stays readable when scaled.
const narrow = () => window.innerWidth < 600;
const W = narrow() ? 340 : 560;
const PAD = { l: 48, r: 92, t: 30, b: 42 };

function scale(lo, hi, a, b) {
  const span = hi - lo || 1;
  return (x) => a + ((x - lo) / span) * (b - a);
}

function ticks(lo, hi, n = 5, whole = false) {
  const step = Math.max(whole ? 1 : 0, Math.pow(10, Math.floor(Math.log10((hi - lo) / n || 1))));
  const nice = [1, 2, 5, 10].map((m) => m * step).find((s) => (hi - lo) / s <= n) || step * 10;
  const out = [];
  for (let t = Math.ceil(lo / nice) * nice; t <= hi + 1e-9; t += nice) out.push(Math.round(t * 1e6) / 1e6);
  return out;
}

function Axes({ x, y, xt, yt, xLabel, yLabel, w = W }) {
  return html`<g class="mm-axis">
    ${yt.map((t) => html`<g key=${"y" + t}>
      <line x1=${PAD.l} x2=${w - PAD.r} y1=${y(t)} y2=${y(t)} class=${t === 0 ? "zero" : "grid"} />
      <text x=${PAD.l - 6} y=${y(t)} text-anchor="end" dominant-baseline="central">${t}</text></g>`)}
    ${xt.map((t) => html`<text key=${"x" + t} x=${x(t)} y=${H - PAD.b + 16} text-anchor="middle">${t}</text>`)}
    <text x=${(PAD.l + w - PAD.r) / 2} y=${H - 4} text-anchor="middle">${xLabel}</text>
    <text x=${4} y=${6} dominant-baseline="hanging" class="mm-ylabel">${yLabel}</text>
  </g>`;
}

// Lines with a label at their right end, each with a short stroke of the line's colour
// so the label still names its line where several lines meet.
// `series`: [{name, cls, pts: [[x, y]], step, dots}]. `w`: narrower charts keep text legible.
function LineChart({ series, xLabel, yLabel, markers = [], label, w = W, whole = false }) {
  const xs = series.flatMap((s) => s.pts.map((p) => p[0]));
  const ys = series.flatMap((s) => s.pts.map((p) => p[1])).concat(markers.map((m) => m.y), [0]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const yt = ticks(Math.min(...ys), Math.max(...ys), 5, whole);
  const [y0, y1] = [Math.min(...ys, yt[0]), Math.max(...ys, yt[yt.length - 1])];
  const x = scale(x0, x1, PAD.l, w - PAD.r);
  const y = scale(y0, y1, H - PAD.b, PAD.t);
  const path = (s) => s.pts.map((p, i) => {
    if (i === 0) return `M${x(p[0])},${y(p[1])}`;
    return s.step ? `H${x(p[0])}V${y(p[1])}` : `L${x(p[0])},${y(p[1])}`;
  }).join("");
  // Spread the end labels so they never sit on top of each other.
  const ends = series.map((s) => ({ s, y: y(s.pts[s.pts.length - 1][1]) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i > 0) e.y = Math.max(e.y, ends[i - 1].y + 14); });
  return html`<svg class="mm-chart" viewBox=${`0 0 ${w} ${H}`} role="img" aria-label=${label}>
    <${Axes} x=${x} y=${y} xt=${ticks(x0, x1, w < 500 ? 4 : 6)} yt=${yt} xLabel=${xLabel} yLabel=${yLabel} w=${w} />
    ${series.map((s) => html`<path key=${s.name} d=${path(s)} class=${"mm-line " + s.cls} />`)}
    ${series.filter((s) => s.dots).map((s) => s.pts.map((p, i) => html`
      <circle key=${s.name + i} cx=${x(p[0])} cy=${y(p[1])} r="4" class=${"mm-dot " + s.cls}>
        <title>${s.name}: ${s.fmt ? s.fmt(p) : `${p[0]}, ${num(p[1])}`}</title></circle>`))}
    ${ends.map((e) => html`<g key=${e.s.name}>
      <line x1=${w - PAD.r + 6} x2=${w - PAD.r + 20} y1=${e.y} y2=${e.y} class=${"mm-line " + e.s.cls} />
      <text x=${w - PAD.r + 24} y=${e.y} dominant-baseline="central" class="mm-end">${e.s.name}</text></g>`)}
    ${markers.map((m, i) => html`<g key=${"m" + i}>
      <circle cx=${x(m.x)} cy=${y(m.y)} r="6" class="mm-marker"><title>${m.title}</title></circle>
      <text x=${x(m.x)} y=${y(m.y) - 10} text-anchor="middle" class="mm-end">${m.label}</text></g>`)}
  </svg>`;
}

// Exact distribution of the sum, with fair value marked. Sent only after the sd answer.
function Distribution({ v }) {
  const pts = v.dist;
  const pmax = Math.max(...pts.map((p) => p[1]));
  const x = scale(pts[0][0] - 0.5, pts[pts.length - 1][0] + 0.5, PAD.l, W - PAD.r);
  const y = scale(0, pmax * 1.1, H - PAD.b, PAD.t);
  const bw = Math.max(1, x(1) - x(0) - 2);
  return html`<svg class="mm-chart" viewBox=${`0 0 ${W} ${H}`} role="img"
    aria-label=${`distribution of the final sum, fair value ${num(v.fair)}`}>
    <${Axes} x=${x} y=${y} xt=${ticks(pts[0][0], pts[pts.length - 1][0], 8)} yt=${ticks(0, pmax, 4)}
      xLabel="final sum" yLabel="probability" />
    ${pts.map(([s, p]) => html`<rect key=${s} x=${x(s) - bw / 2} y=${y(p)} width=${bw}
      height=${Math.max(0, y(0) - y(p))} rx="2" class="mm-bar"><title>${`P(sum = ${s}) = ${p.toFixed(4)}`}</title></rect>`)}
    <line x1=${x(v.fair)} x2=${x(v.fair)} y1=${PAD.t} y2=${H - PAD.b} class="mm-fair" />
    <text x=${x(v.fair)} y=${PAD.t - 6} text-anchor="middle" class="mm-end">fair ${num(v.fair)}</text>
  </svg>`;
}

// --- the price ladder -------------------------------------------------------------------

function Ladder({ v, onMove }) {
  const [bid, setBid] = useState(null);
  const [ask, setAsk] = useState(null);
  // About twenty rows: half-point steps for a narrow market, whole points for a wide one.
  const step = v.max_width / 2 + 1.5 > 5 ? 1 : 0.5;
  const snap = (x) => Math.round(x / step) * step;
  const c = snap(v.ladder_centre);
  const span = Math.min(snap(v.max_width / 2 + 1.5), 10 * step);
  const levels = [];
  for (let p = c + span; p >= c - span - 1e-9; p -= step) levels.push(p);
  function pick(p) {
    if (bid === null || ask !== null) { setBid(p); setAsk(null); }
    else if (p > bid) setAsk(p);
    else setBid(p);
  }
  const width = bid !== null && ask !== null ? ask - bid : null;
  const tooWide = width !== null && width > v.max_width + 1e-9;
  const label = (p) => (p === ask ? "ask" : p === bid ? "bid" : bid !== null && ask !== null && p > bid && p < ask ? "" : null);
  return html`<div class="panel">
    <h2>Your market</h2>
    <p class="muted">Click a price for your bid, then a higher one for your ask. At most ${num(v.max_width)} wide.
      You can also type the two prices below.</p>
    <div class="mm-ladder" role="group" aria-label="price ladder">
      ${levels.map((p) => {
        const l = label(p);
        const cls = "mm-level" + (l === "bid" ? " bid" : l === "ask" ? " ask" : l === "" ? " inside" : "");
        return html`<button key=${p} class=${cls} onClick=${() => pick(p)}>
          <span>${p.toFixed(1)}</span><span>${l || ""}</span></button>`;
      })}
    </div>
    <div class="row">
      <span>${bid === null ? "Pick a bid" : `bid ${num(bid)}`}${ask !== null ? ` · ask ${num(ask)} · width ${num(width)}` : ""}</span>
      ${tooWide && html`<span class="error">too wide</span>`}
      <button class="primary" disabled=${width === null || tooWide}
        onClick=${() => onMove(`${bid} ${ask}`)}>Quote</button>
      <button onClick=${() => { setBid(null); setAsk(null); }}>Clear</button>
    </div>
  </div>`;
}

// --- end of the game ----------------------------------------------------------------------

function Split({ b }) {
  const rows = [["Spread", b.all.spread], ["Adverse selection", b.all.adverse], ["Luck", b.all.luck], ["Total", b.all.total]];
  const m = Math.max(1e-9, ...rows.map((r) => Math.abs(r[1])));
  return html`<div class="panel">
    <h2>Where your P&L came from</h2>
    <p class="muted">Spread + adverse selection + luck = total, exactly.</p>
    ${rows.map(([name, x]) => html`<div key=${name} class=${"mm-split" + (name === "Total" ? " total" : "")}>
      <span>${name}</span>
      <div class="mm-track"><div class=${"mm-half " + (x < 0 ? "neg" : "pos")}
        style=${{ width: `${(50 * Math.abs(x)) / m}%` }} title=${`${name}: ${signed(x)}`}></div></div>
      <span class="pk-num">${signed(x)}</span></div>`)}
    <table class="mm-table">
      <thead><tr><th>Traders</th><th>Trades</th><th>Spread</th><th>Adverse</th><th>Luck</th><th>P&L</th></tr></thead>
      <tbody>${["noise", "informed"].map((k) => html`<tr key=${k}><td>${k}</td><td>${b[k].trades}</td>
        <td>${signed(b[k].spread)}</td><td>${signed(b[k].adverse)}</td><td>${signed(b[k].luck)}</td>
        <td>${signed(b[k].total)}</td></tr>`)}</tbody>
    </table>
  </div>`;
}

function WidthCurve({ curve, quotes, share }) {
  const sd = curve.sd;
  const at = (key) => curve.points.map((p) => [p.half / sd, p[key]]);
  const first = quotes.find((q) => q.round === 0);
  return html`<div class="panel">
    <h2>Width against profit</h2>
    <p class="muted">Expected profit per trader for a market fair ± h in the opening round
      (fair ${num(curve.fair)}, sd ${sd.toFixed(2)}, ${Math.round(100 * share)}% informed). The best
      half-width here is ${(curve.best.half / sd).toFixed(2)} sd.${first ? " The ring is your opening quote; an off-centre quote sits below the line." : ""}</p>
    <${LineChart} label="expected profit per trader against half-width"
      xLabel="half-width (sd)" yLabel="profit per trader"
      series=${[
        { name: "noise", cls: "s2", pts: at("noise") },
        { name: "informed", cls: "s3", pts: at("informed") },
        { name: "mixed", cls: "s1", pts: at("mixed") },
      ]}
      markers=${first ? [{ x: first.half_sd, y: first.mixed, label: "you",
        title: `your quote ${num(first.bid)} to ${num(first.ask)}: ${signed(first.mixed)} per trader` }] : []} />
    <table class="mm-table">
      <thead><tr><th>Round</th><th>Your market</th><th>Fair</th><th>Half-width</th><th>Per trader</th><th>Best</th></tr></thead>
      <tbody>${quotes.map((q) => html`<tr key=${q.round}><td>${q.round + 1}</td>
        <td>${num(q.bid)} to ${num(q.ask)}</td><td>${num(q.fair)}</td><td>${q.half_sd.toFixed(2)} sd</td>
        <td>${signed(q.mixed)}</td><td>${signed(q.best_mixed)} at ${q.best_half_sd.toFixed(2)} sd</td></tr>`)}</tbody>
    </table>
  </div>`;
}

function Path({ path, limit }) {
  const pos = path.map((p, i) => [i, p.position]);
  const mark = path.map((p, i) => [i, p.mark]);
  return html`<div class="panel">
    <h2>Position and P&L by round</h2>
    <p class="muted">Round 0 is the start. P&L is marked at the fair value after each reveal;
      the last point is the settled P&L.</p>
    <div class="mm-pair">
      <${LineChart} w=${Math.min(380, W)} whole=${true} label="position after each round" xLabel="round" yLabel=${`position (limit ±${limit})`}
        series=${[{ name: "position", cls: "s1", pts: pos, step: true, dots: true }]} />
      <${LineChart} w=${Math.min(380, W)} label="marked P&L after each round" xLabel="round" yLabel="marked P&L"
        series=${[{ name: "P&L", cls: "s2", pts: mark, dots: true, fmt: (p) => `round ${p[0]}: ${signed(p[1])}` }]} />
    </div>
  </div>`;
}

function End({ v }) {
  const e = v.end;
  return html`
    <div class="panel">
      <h2>Settled at ${num(e.settle)}</h2>
      <${Items} v=${v} labels=${e.items} />
      <p>Final position ${signed(v.position, 0)}, cash ${signed(v.cash)}, P&L ${signed(e.breakdown.all.total)}.</p>
    </div>
    <${Split} b=${e.breakdown} />
    ${e.quotes.length > 0 && html`<${WidthCurve} curve=${e.curve} quotes=${e.quotes} share=${v.informed_share} />`}
    <${Path} path=${e.path} limit=${v.limit} />`;
}

function MarketVisual({ view, onMove }) {
  const v = view.visual;
  if (v.done) return html`<${End} v=${v} />`;
  const q = view.question;
  const what = v.kind === "dice" ? "dice" : "cards";
  return html`
    <div class="panel">
      <div class="row spread">
        <h2>Round ${v.shown + 1} of ${v.n}: sum of ${v.n} ${what}</h2>
        <span class="muted">${v.bots} traders a round, about ${Math.round(100 * v.informed_share)}% informed</span>
      </div>
      <${Items} v=${v} labels=${v.revealed} />
      ${v.last_round && html`<${LastRound} r=${v.last_round} />`}
      <${Book} v=${v} />
      ${v.dist && html`<${Distribution} v=${v} />`}
    </div>
    ${q && q.category === "quote" && html`<${Ladder} key=${q.id} v=${v} onMove=${onMove} />`}`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: MarketVisual,
  screen: false,
  options: [
    { key: "contract", label: "Contract", choices: ["dice", "cards"], value: "dice" },
    { key: "informed", label: "Informed share", type: "float", min: 0, max: 1, step: 0.05, value: "0.3" },
    { key: "bots", label: "Traders a round", type: "number", min: 1, value: "4" },
    { key: "n", label: "Items", type: "number", min: 1, max: 10, value: "4" },
    { key: "limit", label: "Position limit", type: "number", min: 1, value: "5" },
    { key: "max_width", label: "Max width (sd)", type: "float", min: 0.5, step: 0.5, value: "2" },
  ],
};
