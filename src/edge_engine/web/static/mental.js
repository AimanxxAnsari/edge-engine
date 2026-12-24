// Mental maths page. Timed modes (sprint, test) run their own fast flow: a big prompt, an
// input that stays focused, Enter to answer, Esc to skip, and a one-line result with the
// working one click away (D-065). Untimed practice uses the shared question card.
import { html, useState, useEffect, useRef, api } from "./core.js";
import { useFeedback, motion, AnimatePresence } from "./fx.js";
import { H, PAD, scale, ticks, Axes, useChartWidth, usePick, Tip } from "./charts.js";

const pct = (x) => `${Math.round(100 * x)}%`;
const secs = (x) => `${x.toFixed(1)} s`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function useNow(ms = 100) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), ms);
    return () => clearInterval(t);
  }, []);
  return now;
}

// The sampler's weights: how likely each category is to come up next.
function Weights({ weights }) {
  // Headroom above the largest weight, so a 14% bar does not look like a full one.
  const top = 1.3 * Math.max(...weights.map((w) => w.p));
  return html`<div class="mt-weights" aria-label="chance of each category coming next">
    ${weights.map((w) => html`<div key=${w.category} class="mt-wrow" title=${`${w.category}: ${pct(w.p)}`}>
      <span>${w.category}</span>
      <div class="pk-bar"><div class="pk-fill" style=${{ width: `${(100 * w.p) / top}%` }}></div></div>
      <span class="pk-num">${pct(w.p)}</span></div>`)}
  </div>`;
}

function Header({ v, left }) {
  const total = v.questions ? ` of ${v.questions}` : "";
  return html`<div class="panel">
    <div class="row spread">
      <h2>${v.mode === "test" ? "Test" : v.mode === "sprint" ? "Sprint" : "Practice"}: question ${v.index + 1}${total}</h2>
      <span><strong>score ${v.score}</strong> <span class="muted">· ${v.correct} right, ${v.wrong} wrong, ${v.skipped} skipped</span></span>
    </div>
    ${v.timed && html`<div class="mt-clock" role="timer" aria-label="time left">
      <div class="pk-bar"><div class=${"pk-fill" + (left < 15 ? " low" : "")} style=${{ width: `${(100 * left) / v.seconds}%` }}></div></div>
      <strong class="pk-num">${clock(left)}</strong></div>`}
    <details class="mt-wdetails" open=${!v.timed}>
      <summary class="muted">What comes up next (adaptive weights)</summary>
      <${Weights} weights=${v.weights} />
    </details>
  </div>`;
}

// A ring that fills up to this question's target time.
// Three rings, one inside the other. The outer fills amber up to the target time; past it, it
// turns red and the next ring starts filling red inside it, then the innermost.
function TargetRing({ spent, target }) {
  const rings = [21, 15, 9];
  const lap = spent / target;
  return html`<svg class="mt-ring" width="52" height="52" viewBox="0 0 52 52" role="img"
    aria-label=${`${spent.toFixed(0)} seconds; target ${target}`}>
    ${rings.map((r, k) => {
      const c = 2 * Math.PI * r;
      const f = Math.max(0, Math.min(1, lap - k));
      const late = k > 0 || lap > 1;
      return html`<g key=${k}>
        <circle cx="26" cy="26" r=${r} class="track" />
        ${f > 0 && html`<circle cx="26" cy="26" r=${r} class=${"fill" + (late ? " late" : "")}
          stroke-dasharray=${`${f * c} ${c}`} transform="rotate(-90 26 26)" />`}
      </g>`;
    })}
  </svg>`;
}

function LastResult({ turn }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useFeedback(ref, turn && turn._stamp, turn && turn.score.correct);
  if (!turn) return html`<p class="muted">Enter answers, Esc skips. Only answering time counts.</p>`;
  const ok = turn.score.correct;
  const mark = ok === true ? "right" : ok === false ? "wrong" : "skipped";
  return html`<div ref=${ref} key=${turn._stamp} class=${"mt-last " + mark}>
    <span><strong>${mark}</strong> · ${turn.prompt.replace(/\?$/, "")} = ${turn.truth}
      ${ok === false ? ` (you: ${turn.answer})` : ""} · ${turn.seconds} s</span>
    <button class="link" onClick=${() => setOpen(!open)}>${open ? "hide working" : "show working"}</button>
    ${open && html`<p class="muted">${turn.explanation}</p>`}
  </div>`;
}

// Right answers in a row, newest first: ten segments that light up, then a full bar glows.
function ComboMeter({ revealed }) {
  let run = 0;
  for (const t of revealed) {
    if (t.score.correct !== true) break;
    run += 1;
  }
  const lit = Math.min(run, 10);
  const hot = run >= 5;
  return html`<${motion.div} key=${run >= 10 ? "full" : hot ? "hot" : "cold"} class=${"combo-meter" + (run >= 10 ? " full" : hot ? " hot" : "")}
    aria-label=${`${run} right in a row`} initial=${run === 5 || run === 10 ? { scale: 1.25 } : false} animate=${{ scale: 1 }}
    transition=${{ type: "spring", stiffness: 420, damping: 14 }}>
    ${Array.from({ length: 10 }, (_, i) => html`<${motion.span} key=${i} class=${i < lit ? "on" : ""}
      animate=${i === lit - 1 ? { scaleY: [1, 1.8, 1] } : { scaleY: 1 }} transition=${{ duration: 0.3 }} />`)}
    <strong>${run > 1 ? `x${run}` : ""}</strong>
  </${motion.div}>`;
}

function FastQuestion({ view, revealed, onAnswer }) {
  const v = view.visual;
  const q = view.question;
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const start = useRef(performance.now());
  const busy = useRef(false);
  const input = useRef(null);
  const now = useNow();
  const spent = (now - start.current) / 1000;
  const left = Math.max(0, v.left - spent);

  async function send(answer) {
    if (busy.current) return;
    busy.current = true;
    try {
      await onAnswer(answer, (performance.now() - start.current) / 1000);
    } catch (e) {
      setError(e.message);
      busy.current = false;
      if (input.current) input.current.focus();
    }
  }
  // Ask the server whether the text so far is right; submit the moment it is. Only the
  // newest probe counts, so a slow reply never submits text you have already changed.
  const probes = useRef(0);
  async function probe(value) {
    const mine = ++probes.current;
    if (!value.trim()) return;
    try {
      const r = await api(`/api/sessions/${view.id}/probe`, { text: value });
      if (r.match && mine === probes.current) send(value);
    } catch (e) {
      /* a failed probe only means no auto-submit; Enter still works */
    }
  }
  // When the session clock runs out mid-question, the question is skipped.
  useEffect(() => { if (left <= 0) send("skip"); }, [left <= 0]);

  return html`
    <${Header} v=${v} left=${left} />
    <div class="panel mt-card">
      <div class="row spread"><span class="badge">${q.category}</span>
        <${TargetRing} spent=${spent} target=${v.target} /></div>
      <form class="mt-form" onSubmit=${(e) => { e.preventDefault(); if (text.trim()) send(text); }}>
        <${motion.label} key=${q.id} class="mt-prompt" for="mt-input" initial=${{ scale: 1.5, opacity: 0, y: -12 }}
          animate=${{ scale: 1, opacity: 1, y: 0 }} transition=${{ type: "spring", stiffness: 520, damping: 24 }}>${q.prompt}</${motion.label}>
        <input id="mt-input" ref=${input} type="text" inputmode="decimal" enterkeyhint="go" autocomplete="off"
          autocapitalize="off" autocorrect="off" spellcheck=${false} autoFocus
          value=${text} onInput=${(e) => { setText(e.target.value); probe(e.target.value); }}
          onKeyDown=${(e) => { if (e.key === "Escape") { e.preventDefault(); send("skip"); } }} />
        <div class="row"><button type="button" class="quiet" onClick=${() => send("skip")}>Skip <kbd>Esc</kbd></button>
          <span class="muted">The right answer goes in by itself; Enter sends anything else.</span></div>
      </form>
      ${error && html`<p class="error" role="alert">${error}</p>`}
      <${ComboMeter} revealed=${revealed} />
      <${LastResult} turn=${revealed[0]} />
      <${AnimatePresence}>
        ${revealed[0] && revealed[0].score.correct && revealed[0].score.points >= 0.999 && html`<${motion.div}
          key=${"p" + revealed[0]._stamp} class="perfect" initial=${{ scale: 0.4, opacity: 0, rotate: -6 }}
          animate=${{ scale: [0.4, 1.15, 1], opacity: [0, 1, 0] }} transition=${{ duration: 0.9, times: [0, 0.3, 1] }}>
          Full points</${motion.div}>`}
      </${AnimatePresence}>
    </div>`;
}

// --- end of the game ----------------------------------------------------------------------

function Scorecard({ cards }) {
  return html`<div class="panel">
    <h2>By category</h2>
    <p class="muted">The time bar is your mean time against the category's target (the tick); past the tick
      you lose points even when right.</p>
    <div class="kc-scroll"><table class="mm-table">
      <thead><tr><th>Category</th><th>Right / wrong / skipped</th><th class="mt-tcol">Mean time against target</th></tr></thead>
      <tbody>${cards.filter((c) => c.answers).map((c) => html`<tr key=${c.category}>
        <td>${c.category}</td><td>${c.right} / ${c.wrong} / ${c.skipped}</td>
        <td class="mt-tcol">${secs(c.mean_seconds)} <span class="muted">/ ${c.target} s</span><div class="mt-tbar" title=${`${secs(c.mean_seconds)} against a ${c.target} s target`}>
          <div class=${"mt-tfill" + (c.mean_seconds > c.target ? " over" : "")}
            style=${{ width: `${Math.min(100, (50 * c.mean_seconds) / c.target)}%` }}></div>
          <div class="mt-ttick"></div></div></td></tr>`)}</tbody>
    </table></div>
    ${cards.some((c) => !c.answers) && html`<p class="muted">Not asked this time:
      ${cards.filter((c) => !c.answers).map((c) => c.category).join(", ")}.</p>`}
  </div>`;
}

// Every answer in order: time taken, with a dash at that question's target. Right answers
// are filled dots, wrong ones crosses, skips hollow rings, so the result never rests on
// colour alone.
function Timeline({ items }) {
  const [box, W] = useChartWidth();
  const n = items.length;
  const top = Math.max(...items.map((a) => Math.max(a.seconds, a.target)));
  const x = scale(0.5, n + 0.5, PAD.l, W - 24);
  const y = scale(0, top * 1.08, H - PAD.b, PAD.t);
  const xt = ticks(1, Math.max(n, 2), W < 500 ? 4 : 8, true).filter((t) => t >= 1 && t <= n);
  const [pick, pickers] = usePick(items.map((_, i) => x(i + 1)), W);
  const sel = pick === null ? null : items[pick];
  const mark = (a, i) => {
    const cx = x(i + 1);
    const cy = y(a.seconds);
    const tip = html`<title>${`#${i + 1} ${a.category}: ${a.result}, ${secs(a.seconds)} (target ${a.target} s)`}</title>`;
    if (a.result === "wrong") {
      return html`<g class="mt-mark wrong">${tip}<path d=${`M${cx - 5},${cy - 5}L${cx + 5},${cy + 5}M${cx - 5},${cy + 5}L${cx + 5},${cy - 5}`} /></g>`;
    }
    return html`<circle class=${"mt-mark " + a.result} cx=${cx} cy=${cy} r="5">${tip}</circle>`;
  };
  return html`<div class="panel">
    <h2>Every answer</h2>
    <div class="row mt-legend">
      <span><svg width="14" height="14"><circle class="mt-mark right" cx="7" cy="7" r="5" /></svg> right</span>
      <span><svg width="14" height="14"><g class="mt-mark wrong"><path d="M2,2L12,12M2,12L12,2" /></g></svg> wrong</span>
      <span><svg width="14" height="14"><circle class="mt-mark skipped" cx="7" cy="7" r="5" /></svg> skipped</span>
      <span><svg width="18" height="14"><line class="mt-target" x1="2" x2="16" y1="7" y2="7" /></svg> target time</span>
    </div>
    <div class="ch-box" ref=${box}><svg class="mm-chart ch-live" viewBox=${`0 0 ${W} ${H}`} role="img"
      aria-label="time taken for every answer" ...${pickers}>
      <${Axes} x=${x} y=${y} xt=${xt} yt=${ticks(0, top * 1.08, 5)} xLabel="answer" yLabel="seconds" w=${W} r=${24} />
      ${items.map((a, i) => html`<line key=${"t" + i} class="mt-target" x1=${x(i + 1) - 6} x2=${x(i + 1) + 6}
        y1=${y(a.target)} y2=${y(a.target)} />`)}
      ${items.map((a, i) => html`<g key=${i}>${mark(a, i)}</g>`)}
      ${sel && html`<g pointer-events="none"><line class="ch-cursor" x1=${x(pick + 1)} x2=${x(pick + 1)} y1=${PAD.t} y2=${H - PAD.b} />
        <${Tip} x=${x(pick + 1)} y=${y(sel.seconds)} w=${W} lines=${[
          { text: `#${pick + 1} ${sel.category}`, cls: "head" },
          { text: `${sel.result}, ${secs(sel.seconds)}` },
          { text: `target ${sel.target} s` }]} /></g>`}
    </svg><p class="ch-hint">Tap or slide on the chart to read it.</p></div>
  </div>`;
}

function WeightShift({ weights }) {
  const top = Math.max(...weights.flatMap((w) => [w.start, w.end]));
  return html`<div class="panel">
    <h2>What the sampler learned</h2>
    <p class="muted">The chance of each category coming up, at the start of this session and now. Slow and
      error-prone categories gain weight; a quarter of the weight is always spread evenly.</p>
    <div class="row mt-legend"><span><i class="mt-swatch start"></i> start</span><span><i class="mt-swatch end"></i> now</span></div>
    ${weights.map((w) => html`<div key=${w.category} class="mt-shift">
      <span>${w.category}</span>
      <div>
        <div class="mt-sbar start" style=${{ width: `${(100 * w.start) / top}%` }} title=${`start ${pct(w.start)}`}></div>
        <div class="mt-sbar end" style=${{ width: `${(100 * w.end) / top}%` }} title=${`now ${pct(w.end)}`}></div>
      </div>
      <span class="pk-num">${pct(w.start)} to ${pct(w.end)}</span></div>`)}
  </div>`;
}

function Mistakes({ items }) {
  if (!items.length) return html`<div class="panel"><h2>No mistakes</h2><p>Every answer was right.</p></div>`;
  const one = (m, i) => html`<div key=${i} class="reveal wrong">
    <p><strong>${m.prompt}</strong></p>
    <p>You: ${m.answer === null ? "skipped" : m.answer} · Answer: ${m.truth}</p>
    <p class="muted">${m.explanation}</p></div>`;
  // A rough session can miss dozens; the first few stay open, the rest fold away.
  const [first, rest] = [items.slice(0, 5), items.slice(5)];
  return html`<div class="panel">
    <h2>To review (${items.length})</h2>
    ${first.map(one)}
    ${rest.length > 0 && html`<details><summary class="muted">${rest.length} more</summary>
      ${rest.map((m, i) => one(m, i + 5))}</details>`}
  </div>`;
}

function End({ v }) {
  const e = v.end;
  return html`
    <div class="panel">
      <h2>Score ${v.score}</h2>
      <p>${v.correct} right, ${v.wrong} wrong, ${v.skipped} skipped
        ${v.mode === "test" ? " (test scoring: +1 right, -1 wrong, 0 skipped)" : ""}.
        ${e.late ? " The last answer came after time ran out, so it was not counted." : ""}</p>
    </div>
    ${e.timeline.length > 0 && html`<${Scorecard} cards=${e.scorecard} />`}
    ${e.timeline.length > 0 && html`<${Timeline} items=${e.timeline} />`}
    <${WeightShift} weights=${e.weights} />
    ${e.timeline.length > 0 && html`<${Mistakes} items=${e.mistakes} />`}`;
}

function MentalVisual({ view, revealed, onAnswer }) {
  const v = view.visual;
  if (v.end) return html`<${End} v=${v} />`;
  if (onAnswer && view.question) {
    return html`<${FastQuestion} key=${view.question.id} view=${view} revealed=${revealed} onAnswer=${onAnswer} />`;
  }
  return html`<${Header} v=${v} left=${v.left} />`;
}

const CATEGORY_NAMES = ["add", "sub", "mul", "div", "decimals", "fractions", "percent", "estimation", "odds"];

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: MentalVisual,
  screen: false,
  // The page draws the end summary itself.
  summaryText: false,
  // Timed modes run the fast flow; practice and training wheels use the shared card.
  ownsQuestion: (view) => view.visual.timed && !view.wheels,
  options: [
    { key: "mode", label: "Mode", choices: ["sprint", "test", "practice"], value: "sprint" },
    { key: "categories", label: "Categories", type: "multi", choices: CATEGORY_NAMES, value: CATEGORY_NAMES },
    { key: "adaptive", label: "Adaptive (more of your weak spots)", type: "bool", value: true },
  ],
};
