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

function DiceVisual({ view, revealedIds }) {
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
    </div>`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: DiceVisual,
  screen: true,
  options: [{ key: "rounds", label: "Rounds", type: "number", min: 1, value: "3" }],
};
