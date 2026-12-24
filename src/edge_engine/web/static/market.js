// Market making page: the items, your book, a price ladder for quoting, and the
// end-of-game charts. Every number comes from the server; fair value, sd and the
// distribution arrive only after you have answered them (D-058).
import { html, useState, useEffect, useRef } from "./core.js";
import { motion, Ticker, motionAllowed } from "./fx.js";
import { Die } from "./dice.js";
import { PlayingCard } from "./cards.js";
import { num, H, PAD, scale, ticks, Axes, LineChart, useChartWidth, usePick, Tip } from "./charts.js";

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

// A figure that flashes green or red when it goes up or down (`level` is the number).
function Stat({ label, value, note, level }) {
  const last = useRef(level);
  const [dir, setDir] = useState(null);
  useEffect(() => {
    if (level === undefined || level === null || last.current === null || last.current === undefined) { last.current = level; return; }
    if (level !== last.current) setDir(level > last.current ? "up" : "down");
    last.current = level;
  }, [level]);
  return html`<div class=${"mm-stat" + (dir ? " flash-" + dir : "")} key=${dir + String(level)}
    onAnimationEnd=${() => setDir(null)}><span class="muted">${label}</span>
    <strong>${value === null ? html`<span class="muted">${note}</span>` : value}</strong></div>`;
}

function Book({ v }) {
  const after = "after you answer";
  return html`<div class="mm-stats">
    <${Stat} label="Position" value=${`${signed(v.position, 0)} of ±${v.limit}`} level=${v.position} />
    <${Stat} label="Cash" value=${signed(v.cash)} level=${v.cash} />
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
  return html`<div>
    <div class="tape" aria-label="last round's trades">
      ${r.trades.map((t, i) => html`<${motion.span} key=${r.item + i} class=${"ticket " + (t.side === 1 ? "buy" : "sell")}
        initial=${{ x: -80, opacity: 0, scale: 0.8 }} animate=${{ x: 0, opacity: 1, scale: 1 }}
        transition=${{ type: "spring", stiffness: 420, damping: 26, delay: 0.08 * i }}>
        ${t.side === 1 ? "Bought" : "Sold"} ${num(t.price)}</${motion.span}>`)}
    </div>
    <p>Last round: ${r.trades.length === 0 ? "no trades" : traded}. Then ${r.item} was revealed.
      <span class="muted"> Who was informed is shown at the end.</span></p>
  </div>`;
}

// Exact distribution of the sum, with fair value marked. Sent only after the sd answer.
function Distribution({ v }) {
  const [box, w] = useChartWidth();
  const pts = v.dist;
  const r = 20;
  const pmax = Math.max(...pts.map((p) => p[1]));
  const x = scale(pts[0][0] - 0.5, pts[pts.length - 1][0] + 0.5, PAD.l, w - r);
  const y = scale(0, pmax * 1.1, H - PAD.b, PAD.t);
  const bw = Math.max(1, x(1) - x(0) - 2);
  const [pick, pickers] = usePick(pts.map((p) => x(p[0])), w);
  const sel = pick === null ? null : pts[pick];
  return html`<div class="ch-box" ref=${box}><svg class="mm-chart ch-live" viewBox=${`0 0 ${w} ${H}`} role="img"
    aria-label=${`distribution of the final sum, fair value ${num(v.fair)}`} ...${pickers}>
    <${Axes} x=${x} y=${y} xt=${ticks(pts[0][0], pts[pts.length - 1][0], w < 500 ? 5 : 8, true)} yt=${ticks(0, pmax, 4)}
      xLabel="final sum" yLabel="probability" w=${w} r=${r} />
    ${pts.map(([s, p], i) => html`<rect key=${s} x=${x(s) - bw / 2} y=${y(p)} width=${bw}
      height=${Math.max(0, y(0) - y(p))} rx="2" class=${"mm-bar" + (pick === i ? " on" : "")}><title>${`P(sum = ${s}) = ${p.toFixed(4)}`}</title></rect>`)}
    <line x1=${x(v.fair)} x2=${x(v.fair)} y1=${PAD.t} y2=${H - PAD.b} class="mm-fair" />
    <text x=${x(v.fair)} y=${PAD.t - 6} text-anchor="middle" class="mm-end">fair ${num(v.fair)}</text>
    ${sel && html`<${Tip} x=${x(sel[0])} y=${y(sel[1])} w=${w}
      lines=${[{ text: `sum ${sel[0]}`, cls: "head" }, { text: `P = ${sel[1].toFixed(4)}` }]} />`}
  </svg><p class="ch-hint">Tap or slide on the chart to read it.</p></div>`;
}

// --- the price ladder -------------------------------------------------------------------

const r6 = (x) => Math.round(x * 1e6) / 1e6;

function Ladder({ v, onMove }) {
  const [bid, setBid] = useState(null);
  const [ask, setAsk] = useState(null);
  // About twenty rows: half-point steps for a narrow market, whole points for a wide one.
  const step = v.max_width / 2 + 1.5 > 5 ? 1 : 0.5;
  const snap = (x) => r6(Math.round(x / step) * step);
  const c = snap(v.ladder_centre);
  const span = Math.min(snap(v.max_width / 2 + 1.5), 10 * step);
  const levels = [];
  for (let p = c + span; p >= c - span - 1e-9; p -= step) levels.push(r6(p));
  const [top, bottom] = [levels[0], levels[levels.length - 1]];
  const widest = Math.max(step, r6(Math.floor(v.max_width / step + 1e-9) * step));
  function pick(p) {
    if (bid === null || ask !== null) { setBid(p); setAsk(null); }
    else if (p > bid) setAsk(p);
    else setBid(p);
  }
  // The width control only adjusts a market you started: with just a bid it sets the ask
  // above it, with both it opens or closes the market evenly about its centre. It never
  // proposes a market of its own, since a suggested width or centre could be the answer.
  function setWidth(wn) {
    if (bid === null) return;
    if (ask === null) return setAsk(Math.min(top, r6(bid + wn)));
    let b = Math.max(bottom, snap((bid + ask) / 2 - wn / 2 - 1e-9));
    if (b + wn > top) b = r6(top - wn);
    setBid(b); setAsk(r6(b + wn));
  }
  function shift(d) {
    if (bid === null || ask === null) return;
    const by = d * step;
    if (bid + by < bottom - 1e-9 || ask + by > top + 1e-9) return;
    setBid(r6(bid + by)); setAsk(r6(ask + by));
  }
  const width = bid !== null && ask !== null ? r6(ask - bid) : null;
  const tooWide = width !== null && width > v.max_width + 1e-9;
  const label = (p) => (p === ask ? "ask" : p === bid ? "bid" : bid !== null && ask !== null && p > bid && p < ask ? "" : null);

  // Keep the chosen band in view inside the ladder's own scroll box, never the page's.
  const list = useRef(null);
  const centre = (smooth) => {
    const el = list.current;
    if (!el || el.scrollHeight <= el.clientHeight + 1) return;
    const target = bid === null ? c : ask === null ? bid : (bid + ask) / 2;
    const row = el.querySelector(`[data-price="${snap(target)}"]`) || el.children[Math.floor(levels.length / 2)];
    if (row) el.scrollTo({ top: row.offsetTop - el.clientHeight / 2 + row.offsetHeight / 2, behavior: smooth && motionAllowed() ? "smooth" : "instant" });
  };
  useEffect(() => { centre(bid !== null); }, [bid, ask]);
  // The ladder may be laid out after it mounts (a tab or sheet opening), so centre it again
  // the first time it gets a height.
  useEffect(() => {
    const el = list.current;
    if (!el || !window.ResizeObserver) return undefined;
    let done = false;
    const ro = new ResizeObserver(() => { if (!done && el.clientHeight > 0) { done = true; centre(false); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = width === null ? step : Math.min(width, widest);
  return html`<div class="panel mm-quote">
    <h2>Your market</h2>
    <div class="mm-qbody"><div class="mm-qside">
    <div class="mm-builder">
      <div class="mm-readout" aria-live="polite">
        <div class="mm-px bid"><span>bid</span><${motion.strong} key=${"b" + bid} initial=${{ y: -6, opacity: 0.4 }}
          animate=${{ y: 0, opacity: 1 }}>${bid === null ? "--" : num(bid)}</${motion.strong}></div>
        <div class=${"mm-px width" + (tooWide ? " over" : "")}><span>width</span><strong>${width === null ? "--" : num(width)}</strong>
          <small>max ${num(v.max_width)}</small></div>
        <div class="mm-px ask"><span>ask</span><${motion.strong} key=${"a" + ask} initial=${{ y: 6, opacity: 0.4 }}
          animate=${{ y: 0, opacity: 1 }}>${ask === null ? "--" : num(ask)}</${motion.strong}></div>
      </div>
      <label class="mm-width">
        <span>Width</span>
        <input type="range" class="ee-range" min=${step} max=${widest} step=${step} value=${shown}
          style=${{ "--f": `${(100 * (shown - step)) / (widest - step || 1)}%` }}
          disabled=${bid === null} aria-valuetext=${width === null ? "no market yet" : `width ${num(width)}`}
          onInput=${(e) => setWidth(parseFloat(e.target.value))} />
      </label>
      <div class="mm-nudge" role="group" aria-label="move the whole market">
        <button type="button" disabled=${width === null} onClick=${() => shift(-1)} aria-label="move market down">Lower</button>
        <span class="muted">${width !== null ? `centre ${num((bid + ask) / 2)}` : bid === null ? "tap a price first" : "now a higher price"}</span>
        <button type="button" disabled=${width === null} onClick=${() => shift(1)} aria-label="move market up">Higher</button>
      </div>
    </div>
    <p class="muted mm-how">Tap a price on the ladder for your bid, then a higher one for your ask (or slide the width). Then slide and nudge to adjust.</p>
    <div class="row mm-actions">
      ${tooWide && html`<span class="error">too wide</span>`}
      <button class="primary" disabled=${width === null || tooWide}
        onClick=${() => onMove(`${bid} ${ask}`)}>${width === null ? "Quote" : `Quote ${num(bid)} / ${num(ask)}`}</button>
      <button type="button" onClick=${() => { setBid(null); setAsk(null); }}>Clear</button>
    </div>
    </div>
    <div class="mm-ladder" role="group" aria-label="price ladder" ref=${list}>
      ${levels.map((p) => {
        const l = label(p);
        const cls = "mm-level" + (l === "bid" ? " bid" : l === "ask" ? " ask" : l === "" ? " inside" : "") + (p === c ? " centre" : "");
        return html`<button key=${p} type="button" data-price=${p} class=${cls} aria-pressed=${l === "bid" || l === "ask"}
          onClick=${() => pick(p)}><span>${p.toFixed(1)}</span><span>${l || ""}</span></button>`;
      })}
    </div></div>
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
      <div class="mm-track"><${motion.div} class=${"mm-half " + (x < 0 ? "neg" : "pos")} initial=${motionAllowed() ? { width: "0%" } : false}
        animate=${{ width: `${(50 * Math.abs(x)) / m}%` }} transition=${{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
        title=${`${name}: ${signed(x)}`}></${motion.div}></div>
      <span class="pk-num">${signed(x)}</span></div>`)}
    <div class="kc-scroll"><table class="mm-table">
      <thead><tr><th>Traders</th><th>Trades</th><th>Spread</th><th>Adverse</th><th>Luck</th><th>P&L</th></tr></thead>
      <tbody>${["noise", "informed"].map((k) => html`<tr key=${k}><td>${k}</td><td>${b[k].trades}</td>
        <td>${signed(b[k].spread)}</td><td>${signed(b[k].adverse)}</td><td>${signed(b[k].luck)}</td>
        <td>${signed(b[k].total)}</td></tr>`)}</tbody>
    </table></div>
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
      xLabel="half-width (sd)" yLabel="profit per trader" tipX=${(h) => `half-width ${h.toFixed(2)} sd`} tipY=${(y) => signed(y, 3)}
      series=${[
        { name: "noise", cls: "s2", pts: at("noise") },
        { name: "informed", cls: "s3", pts: at("informed") },
        { name: "mixed", cls: "s1", pts: at("mixed") },
      ]}
      markers=${first ? [{ x: first.half_sd, y: first.mixed, label: "you",
        title: `your quote ${num(first.bid)} to ${num(first.ask)}: ${signed(first.mixed)} per trader` }] : []} />
    <div class="kc-scroll"><table class="mm-table">
      <thead><tr><th>Round</th><th>Your market</th><th>Fair</th><th>Half-width</th><th>Per trader</th><th>Best</th></tr></thead>
      <tbody>${quotes.map((q) => html`<tr key=${q.round}><td>${q.round + 1}</td>
        <td>${num(q.bid)} to ${num(q.ask)}</td><td>${num(q.fair)}</td><td>${q.half_sd.toFixed(2)} sd</td>
        <td>${signed(q.mixed)}</td><td>${signed(q.best_mixed)} at ${q.best_half_sd.toFixed(2)} sd</td></tr>`)}</tbody>
    </table></div>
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
      <${LineChart} whole=${true} label="position after each round" xLabel="round" yLabel=${`position (limit ±${limit})`}
        tipX=${(r) => `round ${r}`} series=${[{ name: "position", cls: "s1", pts: pos, step: true, dots: true, fmt: (p) => signed(p[1], 0) }]} />
      <${LineChart} label="marked P&L after each round" xLabel="round" tipX=${(r) => `round ${r}`} yLabel="marked P&L"
        series=${[{ name: "P&L", cls: "s2", pts: mark, dots: true, fmt: (p) => signed(p[1]) }]} />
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

// --- quick mode: ten one-die markets, quoted once and settled at once --------------------

const pnl = (x) => `${x > 0 ? "+" : ""}${x.toFixed(2)}`;

function QuickVisual({ v, view, onMove }) {
  const q = view.question;
  const last = v.last;
  const traded = last && last.trades[0];
  return html`
    <div class="panel stage-panel quick">
      <div class="row spread">
        <h2>Round ${v.round + 1} of ${v.rounds}</h2>
        <span class="muted">one trader a round · about ${Math.round(100 * v.informed_share)}% have seen the roll</span>
      </div>
      <div class="quick-score">
        <div class=${"quick-total " + (v.realized >= 0 ? "up" : "down")}><span class="muted">Total P&L</span>
          <${Ticker} value=${v.realized} format=${pnl} /></div>
        <div class="quick-dots" aria-label=${`${v.round} of ${v.rounds} rounds played`}>
          ${Array.from({ length: v.rounds }, (_, i) => html`<${motion.span} key=${i + (i < v.round ? "d" : "")}
            class=${i < v.round ? "done" : i === v.round ? "now" : ""}
            initial=${i === v.round - 1 ? { scale: 0.2 } : false} animate=${{ scale: 1 }}
            transition=${{ type: "spring", stiffness: 500, damping: 18 }}></${motion.span}>`)}
        </div>
      </div>
      ${last ? html`<${motion.div} key=${last.round} class=${"quick-last " + (last.pnl > 0 ? "won" : last.pnl < 0 ? "lost" : "flat")}
        initial=${{ opacity: 0, y: 10 }} animate=${{ opacity: 1, y: 0 }}>
        <${Item} kind=${v.kind} label=${last.roll} />
        <div>
          <p>Round ${last.round + 1}: you quoted ${num(last.bid)} to ${num(last.ask)}, the roll was <strong>${last.roll}</strong>.</p>
          <p>${traded ? `The trader ${traded.side === 1 ? "sold to you at " : "bought from you at "}${num(traded.price)}.` : "The trader did not deal."}
            <${motion.strong} class=${"quick-pnl " + (last.pnl >= 0 ? "good" : "bad")} initial=${{ scale: 1.6 }} animate=${{ scale: 1 }}
              transition=${{ type: "spring", stiffness: 420, damping: 16, delay: 0.15 }}> ${pnl(last.pnl)}</${motion.strong}></p>
        </div>
      </${motion.div}>` : html`<p>A fair die is rolled after you quote. One trader then buys at your ask or sells
        at your bid if it suits them; some of them have already seen the roll. Quote ${v.rounds} markets and finish ahead.</p>`}
    </div>
    ${q && q.category === "quote" && html`<${Ladder} key=${q.id} v=${v} onMove=${onMove} />`}`;
}

function QuickEnd({ v }) {
  const e = v.end;
  const t = e.total;
  const split = { all: { spread: t.spread, adverse: t.adverse, luck: t.luck, total: t.pnl } };
  return html`
    <div class="panel">
      <h2>Finished ${pnl(t.pnl)} over ${v.rounds} rounds</h2>
      <p>Your quotes were worth <strong>${pnl(t.expected)}</strong> on average over the ${v.rounds} rounds; the best centred
        market (fair ${num(e.fair)} ± ${e.best_half.toFixed(2)}) is worth <strong>${pnl(e.benchmark)}</strong>. ${`The rest was luck. ${e.trades} trades, ${e.informed_trades} of them with traders who had seen the roll.`}</p>
    </div>
    <${SplitBars} t=${t} />
    <div class="panel">
      <h2>Round by round</h2>
      <div class="kc-scroll"><table class="mm-table">
        <thead><tr><th>Round</th><th>Your market</th><th>Roll</th><th>Trade</th><th>Worth on average</th><th>P&L</th></tr></thead>
        <tbody>${e.rows.map((r) => html`<tr key=${r.round}>
          <td>${r.round + 1}</td><td>${num(r.bid)} to ${num(r.ask)}</td><td>${r.roll}</td>
          <td>${r.trades.length ? r.trades.map((x) => `${x.side === 1 ? "bought" : "sold"} at ${num(x.price)} (${x.informed ? "informed" : "noise"})`).join(", ") : "none"}</td>
          <td>${pnl(r.expected)}</td><td class=${r.pnl >= 0 ? "good" : "bad"}>${pnl(r.pnl)}</td></tr>`)}</tbody>
      </table></div>
    </div>`;
}

// Spread + adverse selection + luck = total, as bars.
function SplitBars({ t }) {
  const rows = [["Spread", t.spread], ["Adverse selection", t.adverse], ["Luck", t.luck], ["Total", t.pnl]];
  const m = Math.max(1e-9, ...rows.map((r) => Math.abs(r[1])));
  return html`<div class="panel">
    <h2>Where your P&L came from</h2>
    ${rows.map(([name, x]) => html`<div key=${name} class=${"mm-split" + (name === "Total" ? " total" : "")}>
      <span>${name}</span>
      <div class="mm-track"><${motion.div} class=${"mm-half " + (x < 0 ? "neg" : "pos")} initial=${motionAllowed() ? { width: "0%" } : false}
        animate=${{ width: `${(50 * Math.abs(x)) / m}%` }} transition=${{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}></${motion.div}></div>
      <span class="pk-num">${pnl(x)}</span></div>`)}
  </div>`;
}

function MarketVisual({ view, onMove }) {
  const v = view.visual;
  if (v.mode === "quick") return v.done ? html`<${QuickEnd} v=${v} />` : html`<${QuickVisual} v=${v} view=${view} onMove=${onMove} />`;
  if (v.done) return html`<${End} v=${v} />`;
  const q = view.question;
  const what = v.kind === "dice" ? "dice" : "cards";
  return html`
    <div class="panel stage-panel">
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
  // Fold the phone sheet only when the picture has its own control for this question.
  foldSheet: (view) => !!view.question && view.question.category === "quote",
  screen: false,
  // Quick mode's end screen says everything the terminal summary does, and its verdict is the
  // P&L against the best market, so the quote-score rank would only mislead there.
  summaryText: (view) => view.visual.mode !== "quick",
  rank: (view) => view.visual.mode !== "quick",
  options: [
    { key: "mode", label: "Mode", choices: ["classic", "quick"], value: "classic" },
    { key: "contract", label: "Contract", choices: ["dice", "cards"], value: "dice" },
    { key: "informed", label: "Informed share (blank: 0.3, quick 0.2)", type: "float", min: 0, max: 1, step: 0.05, value: "" },
    { key: "bots", label: "Traders a round", type: "number", min: 1, value: "4" },
    { key: "n", label: "Items", type: "number", min: 1, max: 10, value: "4" },
    { key: "limit", label: "Position limit", type: "number", min: 1, value: "5" },
    { key: "max_width", label: "Max width (sd)", type: "float", min: 0.5, step: 0.5, value: "2" },
  ],
};
