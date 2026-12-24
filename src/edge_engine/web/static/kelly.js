// Coin flip with an edge: the coin, your bankroll against the comparison strategies on
// the same flips, a bet slider in fractions of your bankroll, and the end-of-game charts.
// The growth curve peaks at the answer, so the server sends it only once the Kelly
// fraction is known (classic mode) or with training wheels (D-061).
import { html, useState } from "./core.js";
import { LineChart } from "./charts.js";
import { motion, Ticker } from "./fx.js";

const pct = (f, d = 0) => `${(100 * f).toFixed(d)}%`;

// $41.20, $10.5k, $3.2M, $266B: the mean of a long game can be astronomically large.
export function money(x) {
  if (x === null || x === undefined) return "n/a";
  const a = Math.abs(x);
  const sign = x < 0 ? "-" : "";
  if (a >= 1e9) return `${sign}$${(a / 1e9).toPrecision(3)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toPrecision(3)}M`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toPrecision(3)}k`;
  return `${sign}$${a.toFixed(2)}`;
}

// Axis labels: whole dollars, compact when large ($20, $200, $10.0k).
const axisMoney = (x) => (x >= 1e4 ? money(x) : `$${x < 1 ? x.toFixed(2) : Math.round(x)}`);

const growth = (g) => (g === null ? "n/a" : `${g >= 0 ? "+" : ""}${g.toFixed(4)}`);

// The newest coin spins in the air and lands (`spin`); older ones sit still.
function Coin({ heads, size = 56, spin = false }) {
  const label = heads === null ? "coin not flipped yet" : heads ? "heads" : "tails";
  return html`<${motion.svg} class=${"coin" + (heads === false ? " tails" : "")} width=${size} height=${size}
    viewBox="0 0 56 56" role="img" aria-label=${label}
    initial=${spin ? { rotateY: 1080, y: -60, scale: 0.8 } : false} animate=${{ rotateY: 0, y: 0, scale: 1 }}
    transition=${{ type: "spring", stiffness: 120, damping: 14 }}>
    <circle cx="28" cy="28" r="25" />
    <text x="28" y="29" text-anchor="middle" dominant-baseline="central">${heads === null ? "?" : heads ? "H" : "T"}</text>
  </${motion.svg}>`;
}

// Same flips, every strategy: the name carries the final amount so the line is named and
// valued without relying on its colour.
const CLASSES = { you: "s1", Kelly: "s2", "Bayes-Kelly": "s2", "half Kelly": "s3", "Bayes half-Kelly": "s3",
  "double Kelly": "s4", "oracle Kelly (knows p)": "s4" };

// Short names keep the plot wide; the panel text says what each strategy is.
const SHORT = { "oracle Kelly (knows p)": "oracle", "Bayes half-Kelly": "Bayes half" };

function Race({ paths, label }) {
  const series = Object.entries(paths).map(([name, path]) => ({
    name: `${SHORT[name] || name} ${money(path[path.length - 1])}`,
    tipName: SHORT[name] || name,
    cls: CLASSES[name] || "s4",
    pts: path.map((w, i) => [i, w]),
  }));
  return html`<${LineChart} label=${label} xLabel="flip" yLabel="bankroll (log scale)" logY=${true}
    xWhole=${true} yFmt=${axisMoney} tipY=${money} tipX=${(f) => (f === 0 ? "start" : `after flip ${f}`)} series=${series} />`;
}

// --- the bet ----------------------------------------------------------------------------

function interpolate(points, f) {
  for (let i = 1; i < points.length; i++) {
    const [f0, g0] = points[i - 1];
    const [f1, g1] = points[i];
    if (f <= f1) return g0 + ((g1 - g0) * (f - f0)) / (f1 - f0 || 1);
  }
  return null;
}

function GrowthCurve({ curve, side, fraction }) {
  const top = curve.points[curve.points.length - 1][0];
  const mine = side === curve.side && fraction <= top + 1e-9 ? interpolate(curve.points, fraction) : null;
  const vlines = [{ x: curve.kelly, label: `Kelly ${pct(curve.kelly, 1)}` }];
  if (curve.zero_growth > 0 && curve.zero_growth <= top) vlines.push({ x: curve.zero_growth, label: "g = 0" });
  return html`<div>
    <${LineChart} label="growth rate per flip against the fraction bet" xLabel=${`fraction of bankroll on ${curve.side}`}
      yLabel="growth per flip" vlines=${vlines} tipX=${(f) => `bet ${pct(f)}`} tipY=${growth}
      series=${[{ name: "g(f)", cls: "s1", pts: curve.points }]}
      markers=${mine === null ? [] : [{ x: fraction, y: mine, label: "you", title: `${pct(fraction)}: ${growth(mine)} per flip` }]} />
    <p class="muted">${side !== curve.side
      ? `Betting ${side} is betting against the edge: you shrink on average.`
      : mine === null ? `${pct(fraction)} is off the chart: far past the point where growth turns negative.`
        : `Your bet grows the bankroll by ${growth(mine)} per flip on average; Kelly's by ${growth(curve.kelly_growth)}.`}</p>
  </div>`;
}

const PRESETS = [0.05, 0.1, 0.2, 0.3, 0.5, 1];
const clamp01 = (f) => Math.max(0, Math.min(1, Math.round(f * 100) / 100));

function BetSlip({ v, onMove }) {
  const [side, setSide] = useState(v.curve ? v.curve.side : "heads");
  const [fraction, setFraction] = useState(0.1);
  const stake = Math.round(fraction * v.wealth * 100) / 100;
  const text = `${side === "heads" ? "" : "-"}${stake}`;
  const nudge = (d) => setFraction((f) => clamp01(f + d));
  // The Kelly tick on the track only appears once the curve (and so the answer) is known.
  const kellyAt = v.curve && side === v.curve.side ? v.curve.kelly : null;
  return html`<div class="panel kc-slip">
    <div class="row spread kc-slip-head">
      <h2>Your bet</h2>
      <div class="kc-side" role="group" aria-label="side">
        ${["heads", "tails"].map((s) => html`<button key=${s} type="button" class=${side === s ? "on" : ""}
          aria-pressed=${side === s} onClick=${() => setSide(s)}>${s}</button>`)}
      </div>
    </div>
    <div class="kc-amount" aria-live="polite">
      <${motion.strong} key=${Math.round(fraction * 100)} initial=${{ scale: 1.08 }} animate=${{ scale: 1 }}
        transition=${{ type: "spring", stiffness: 600, damping: 30 }}>${pct(fraction)}</${motion.strong}>
      <span><strong>${money(stake)}</strong> on ${side}<br /><span class="muted">of your ${money(v.wealth)} bankroll</span></span>
    </div>
    <div class="kc-dial">
      <button type="button" class="kc-step" aria-label="one percent less" onClick=${() => nudge(-0.01)}>-</button>
      <div class="kc-track">
        <input type="range" class="ee-range" min="0" max="1" step="0.01" value=${fraction}
          aria-label="fraction of bankroll to bet" aria-valuetext=${`${pct(fraction)}, ${money(stake)}`}
          style=${{ "--f": `${100 * fraction}%` }}
          onInput=${(e) => setFraction(parseFloat(e.target.value))} />
        ${kellyAt !== null && kellyAt <= 1 && html`<span class="kc-kelly" style=${{ "--k": kellyAt }}>Kelly</span>`}
      </div>
      <button type="button" class="kc-step" aria-label="one percent more" onClick=${() => nudge(0.01)}>+</button>
    </div>
    <div class="kc-chips">
      ${PRESETS.map((f) => html`<button key=${f} type="button" class=${Math.abs(fraction - f) < 1e-9 ? "on" : ""}
        onClick=${() => setFraction(f)}>${f === 1 ? "all" : pct(f)}</button>`)}
    </div>
    ${v.curve && html`<${GrowthCurve} curve=${v.curve} side=${side} fraction=${fraction} />`}
    <div class="row kc-go">
      <button class="primary" onClick=${() => onMove(text)}>Bet ${money(stake)} on ${side}</button>
      <span class="muted">or type a bet: 5, -5 or 20%</span>
    </div>
  </div>`;
}

// --- end of the game ----------------------------------------------------------------------

function Fan({ fan, start, flips }) {
  const at = (k) => fan.bands.map((b, t) => [t, b[k]]);
  return html`<div class="panel">
    <h2>${fan.runs.toLocaleString()} runs at your average bet</h2>
    <p class="muted">Each run bets ${pct(fan.fraction, 1)} of its bankroll on ${fan.side} for ${flips} flips
      from ${money(start)} (the cap is ignored here). The dark band holds the middle half of the runs,
      the light band 90%. Simulated with a seed fixed by your game, so it is the same every time.</p>
    <${LineChart} label="spread of simulated bankrolls over the game" xLabel="flip" yLabel="bankroll (log scale)"
      logY=${true} xWhole=${true} yFmt=${axisMoney} tipY=${money} tipX=${(f) => `after flip ${f}`}
      bands=${[{ cls: "light", lo: at(0), hi: at(4), title: "5% to 95% of runs" },
        { cls: "dark", lo: at(1), hi: at(3), title: "25% to 75% of runs" }]}
      series=${[{ name: "your median", cls: "s1", pts: at(2) },
        { name: "Kelly median", cls: "s2", pts: fan.kelly_median.map((w, t) => [t, w]) }]} />
  </div>`;
}

function MeanMedian({ table, start, flips }) {
  return html`<div class="panel">
    <h2>The mean misleads, the median doesn't</h2>
    <p class="muted">Exact, for ${flips} flips from ${money(start)} on the favoured side, cap ignored. The mean
      is carried by a few wildly lucky runs; the median is what a typical player ends with.</p>
    <div class="kc-scroll"><table class="mm-table">
      <thead><tr><th>Strategy</th><th>Fraction</th><th>Growth</th><th>Mean</th><th>Median</th><th>Below start</th></tr></thead>
      <tbody>${table.map((r) => html`<tr key=${r.name}><td>${r.name}</td><td>${pct(r.fraction, 1)}</td>
        <td>${growth(r.growth)}</td><td>${money(r.mean)}</td><td>${money(r.median)}</td>
        <td>${r.below === null ? "n/a" : pct(r.below, 1)}</td></tr>`)}</tbody>
    </table></div>
    ${table.some((r) => r.mean === null) && html`<p class="muted">n/a: that fraction bets everything, so one loss ends the game.</p>`}
  </div>`;
}

function Posterior({ post }) {
  const cls = ["s3", "s4", "s2", "s1"];
  const curves = post.curves;
  return html`<div class="panel">
    <h2>What the flips told you about the coin</h2>
    <p class="muted">The coin's bias was drawn from Beta(${post.prior[0]}, ${post.prior[1]}). Each curve is
      your belief after that many flips; the dashed line is the true p = ${post.true_p.toFixed(3)}.</p>
    <${LineChart} label="posterior of the chance of heads" xLabel="chance of heads" yLabel="density"
      tipX=${(p) => `p = ${p.toFixed(2)}`}
      vlines=${[{ x: post.true_p, label: "true p" }]}
      series=${curves.map((c, i) => ({ name: c.flips === 0 ? "prior" : `${c.flips} flips`,
        cls: cls[i + cls.length - curves.length], pts: c.density }))} />
  </div>`;
}

function End({ v }) {
  const e = v.end;
  return html`
    <div class="panel">
      <h2>Finished with ${money(v.wealth)}</h2>
      <p>${v.heads} heads in ${v.heads + v.tails} flips; the coin's chance of heads was ${v.p.toFixed(3)}.
        ${v.cap !== null && v.wealth >= v.cap ? ` You reached the ${money(v.cap)} cap.` : ""}
        ${v.wealth < 0.01 ? " You went broke." : ""}</p>
      <${Race} paths=${v.paths} label="your bankroll against each strategy on the same flips" />
    </div>
    ${e.fan && html`<${Fan} fan=${e.fan} start=${v.start} flips=${v.flips} />`}
    <${MeanMedian} table=${e.table} start=${v.start} flips=${v.flips} />
    ${e.posterior && html`<${Posterior} post=${e.posterior} />`}`;
}

function KellyVisual({ view, onMove }) {
  const v = view.visual;
  if (v.end) return html`<${End} v=${v} />`;
  const q = view.question;
  const others = Object.keys(v.paths).length > 1;
  return html`
    <div class="panel stage-panel">
      <div class="row spread">
        <h2>Flip ${v.flip + 1} of ${v.flips}</h2>
        <span class="muted">${v.p === null ? "bias hidden" : `heads ${pct(v.p)}`} · even money
          ${v.cap !== null ? ` · cap ${money(v.cap)}` : ""}</span>
      </div>
      <div class="kc-top">
        <div class="kc-bank"><span class="muted">Bankroll</span><${Ticker} value=${v.wealth} format=${money} />
          <span class="muted">started with ${money(v.start)}</span></div>
        <div class="kc-coins" aria-label="recent flips">
          ${v.outcomes.length === 0 ? html`<${Coin} heads=${null} />`
            : v.outcomes.map((h, i) => {
              const last = i === v.outcomes.length - 1;
              return html`<${Coin} key=${last ? "flip" + v.flip : v.flip + "-" + i} heads=${h} size=${last ? 56 : 30} spin=${last} />`;
            })}
        </div>
      </div>
      ${v.mode === "unknown" && html`<p class="muted">${v.heads} heads, ${v.tails} tails so far.</p>`}
      ${v.last && html`<p>${v.last}</p>`}
      ${v.flip > 0 && html`<${Race} paths=${v.paths}
        label=${others ? "your bankroll against each strategy on the same flips" : "your bankroll"} />`}
      ${v.flip > 0 && !others && html`<p class="muted">The comparison strategies appear at the end: their
        bets would give away what the flips say about the coin.</p>`}
    </div>
    ${q && q.category === "kelly-bet" && html`<${BetSlip} key=${q.id} v=${v} onMove=${onMove} />`}`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: KellyVisual,
  // Fold the phone sheet only when the picture has its own control for this question.
  foldSheet: (view) => !!view.question && view.question.category === "kelly-bet",
  screen: false,
  // The page draws everything the terminal summary prints, including its text fan chart.
  summaryText: false,
  options: [
    { key: "mode", label: "Mode", choices: ["classic", "unknown"], value: "classic" },
    { key: "p", label: "Chance of heads (classic)", type: "float", min: 0.01, max: 0.99, step: 0.01, value: "0.6" },
    { key: "flips", label: "Flips", type: "number", min: 1, value: "50" },
    { key: "start", label: "Start ($)", type: "float", min: 1, step: 1, value: "25" },
    { key: "cap", label: "Cap ($, blank for none)", type: "float", min: 1, step: 1, value: "" },
  ],
};
