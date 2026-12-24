// Dice demo page.
import { html } from "./core.js";
import { motion } from "./fx.js";

// Pip positions on a 3x3 layout for each face.
const PIPS = {
  1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
  6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
};

export function Die({ value }) {
  const label = value ? `die showing ${value}` : "die not rolled yet";
  return html`
    <${motion.svg} key=${value || "unrolled"} class="die" width="72" height="72" viewBox="0 0 72 72" role="img" aria-label=${label}
      initial=${value ? { rotateX: 540, rotateY: 300, y: -46, scale: 0.7, opacity: 0 } : false}
      animate=${{ rotateX: 0, rotateY: 0, y: 0, scale: 1, opacity: 1 }}
      transition=${{ type: "spring", stiffness: 190, damping: 15, mass: 0.9 }}>
      <rect x="2" y="2" width="68" height="68" rx="12" />
      ${value
        ? PIPS[value].map(([c, r], i) => html`<circle key=${i} cx=${18 + c * 18} cy=${18 + r * 18} r="6" />`)
        : html`<text x="36" y="36">?</text>`}
    </${motion.svg}>`;
}

const KINDS = {
  "dice-counting": "Counting outcomes",
  "dice-probability": "Probabilities",
  "ev-decision": "Take or pass",
  forecast: "Forecasts",
};
const s1 = (x) => `${x.toFixed(1)} s`;

// After the game: the answers you gave against the truth, where you struggled, your right
// answers from fastest to slowest, and the ones you missed. All from the scored answers.
function Insights({ turns }) {
  const scored = turns.filter((t) => t.score.correct !== null && t.score.correct !== undefined);
  const forecasts = turns.filter((t) => t.score.correct === null || t.score.correct === undefined);
  const groups = {};
  for (const t of scored) {
    const g = (groups[t.category] ||= { n: 0, right: 0, secs: 0 });
    g.n += 1; g.right += t.score.correct ? 1 : 0; g.secs += t.seconds;
  }
  const rows = Object.entries(groups).map(([cat, g]) => ({ cat, ...g, acc: g.right / g.n, avg: g.secs / g.n }));
  const worst = [...rows].sort((a, b) => a.acc - b.acc || b.avg - a.avg)[0];
  const right = scored.filter((t) => t.score.correct).sort((a, b) => a.seconds - b.seconds);
  const wrong = scored.filter((t) => !t.score.correct);
  const name = (c) => KINDS[c] || c;
  const verdict = !worst ? "No scored answers this time."
    : worst.acc < 1
      ? `You struggled most with ${name(worst.cat).toLowerCase()}: ${worst.right} of ${worst.n} right, ${s1(worst.avg)} on average.`
      : `No misses. Your slowest kind was ${name([...rows].sort((a, b) => b.avg - a.avg)[0].cat).toLowerCase()} at ${s1([...rows].sort((a, b) => b.avg - a.avg)[0].avg)} on average.`;
  return html`
    <div class="panel insights">
      <h2>How it went</h2>
      <p class="verdict">${verdict}</p>
      <div class="kc-scroll"><table class="mm-table">
        <thead><tr><th>Question</th><th>Right</th><th>Average time</th></tr></thead>
        <tbody>${rows.map((r) => html`<tr key=${r.cat} class=${r === worst && r.acc < 1 ? "weak" : ""}>
          <td>${name(r.cat)}</td><td>${r.right} of ${r.n}</td><td>${s1(r.avg)}</td></tr>`)}</tbody>
      </table></div>
    </div>
    ${right.length > 0 && html`<div class="panel">
      <h2>Your right answers, fastest first</h2>
      <ol class="ranked">${right.map((t, i) => html`<${motion.li} key=${t._stamp || i}
        initial=${{ opacity: 0, x: -12 }} animate=${{ opacity: 1, x: 0 }} transition=${{ duration: 0.22, delay: Math.min(i, 10) * 0.04 }}>
        <span class="rank-n">${i + 1}</span><span class="ranked-q">${t.prompt}</span><strong>${t.answer}</strong><span class="muted">${s1(t.seconds)}</span></${motion.li}>`)}</ol>
    </div>`}
    ${wrong.length > 0 && html`<div class="panel">
      <h2>What you missed (${wrong.length})</h2>
      ${wrong.map((t, i) => html`<div key=${t._stamp || i} class="reveal wrong">
        <p><strong>${t.prompt}</strong></p>
        <p>You: ${t.answer} · Answer: ${t.truth} · ${s1(t.seconds)}</p>
        <p class="muted">${t.explanation}</p></div>`)}
    </div>`}
    ${forecasts.length > 0 && html`<div class="panel">
      <h2>Your forecasts</h2>
      <p class="muted">A forecast is scored by how close it was (the Brier score), not right or wrong.</p>
      ${forecasts.map((t, i) => html`<p key=${t._stamp || i}>${t.prompt} You said ${t.answer}. Outcome: ${t.truth}. ${Number(t.score.points).toFixed(2)} points.</p>`)}
    </div>`}`;
}

function DiceVisual({ view, revealedIds, revealed = [] }) {
  const { round, rounds, target, last_roll: roll, hits } = view.visual;
  // The grid shades the answer to the count question, so it waits for that answer (D-047).
  const showGrid = view.wheels || revealedIds.has(`r${round}-count`);
  const finished = round >= rounds;
  const faces = [1, 2, 3, 4, 5, 6];
  return html`
    <div class="panel">
      <div class="row spread">
        <h2>${finished ? "All rounds played" : `Round ${round + 1} of ${rounds}: target ${target}+`}</h2>
        ${round > 0 && html`<span class="muted">${hits} of ${round} rolls hit their target</span>`}
      </div>
      <div class="dice">
        <${Die} value=${roll && roll[0]} />
        <${Die} value=${roll && roll[1]} />
        <span class="muted">
          ${roll ? `Last roll: ${roll[0]} + ${roll[1]} = ${roll[0] + roll[1]}` : "Not rolled yet"}
        </span>
      </div>
      ${!finished && (showGrid
        ? html`
          <table class="grid" aria-label=${`36 outcomes, sums of at least ${target} shaded`}>
            <thead><tr><th></th>${faces.map((b) => html`<th key=${b}>${b}</th>`)}</tr></thead>
            <tbody>
              ${faces.map((a) => html`
                <tr key=${a}>
                  <th>${a}</th>
                  ${faces.map((b) => html`<td key=${b} class=${a + b >= target ? "hit" : ""}>${a + b}</td>`)}
                </tr>`)}
            </tbody>
          </table>`
        : html`<p class="muted">The 36-outcome grid appears once you have answered the count.</p>`)}
    </div>
    ${view.done && html`<${Insights} turns=${[...revealed].reverse()} />`}`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: DiceVisual,
  screen: true,
  options: [{ key: "rounds", label: "Rounds", type: "number", min: 1, value: "3" }],
};
