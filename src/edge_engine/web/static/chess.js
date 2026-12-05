// Chess page: board, eval bar, review graph.
import { html, useState } from "./core.js";
import { rank } from "./cards.js";

const FILES = "abcdefgh";
// Solid glyphs for both sides, coloured by CSS; U+FE0E asks for text, not emoji.
const GLYPHS = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const SQ = 60;

function squareXY(name, flip) {
  const f = FILES.indexOf(name[0]);
  const r = parseInt(name[1], 10) - 1;
  return flip ? [(7 - f) * SQ, r * SQ] : [f * SQ, (7 - r) * SQ];
}

function Board({ visual, onMove, disabled }) {
  const { pieces, flip, last_move: last, check, highlight, moves } = visual;
  const [selected, setSelected] = useState(null);
  const [promos, setPromos] = useState(null); // moves to choose between
  const targets = selected ? moves.filter((m) => m.from === selected) : [];

  function click(name) {
    if (disabled || !onMove) return;
    const here = targets.filter((m) => m.to === name);
    if (here.length === 1) {
      setSelected(null);
      onMove(here[0].san);
    } else if (here.length > 1) {
      setPromos(here); // a promotion: one move per piece
    } else {
      setSelected(moves.some((m) => m.from === name) ? name : null);
      setPromos(null);
    }
  }

  const cells = [];
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const name = FILES[f] + (r + 1);
      const [x, y] = squareXY(name, flip);
      const marks = [
        (r + f) % 2 ? "light" : "dark",
        last && (name === last.from || name === last.to) ? "last" : "",
        name === check ? "check" : "",
        name === selected ? "selected" : "",
        name === highlight ? "focus" : "",
      ].join(" ");
      cells.push(html`<rect key=${"s" + name} x=${x} y=${y} width=${SQ} height=${SQ}
        class=${"sq " + marks} onClick=${() => click(name)} />`);
    }
  }
  const coords = [];
  for (let i = 0; i < 8; i++) {
    const file = flip ? FILES[7 - i] : FILES[i];
    const rank = flip ? i + 1 : 8 - i;
    // Each label takes the other square colour, so it reads on both.
    const bottom = file + (flip ? 8 : 1);
    const left = (flip ? "h" : "a") + rank;
    const on = (name) => ((FILES.indexOf(name[0]) + parseInt(name[1], 10) - 1) % 2 ? "on-light" : "on-dark");
    coords.push(html`<text key=${"f" + i} class=${"coord " + on(bottom)} x=${i * SQ + SQ - 4}
      y=${8 * SQ - 4} text-anchor="end">${file}</text>`);
    coords.push(html`<text key=${"r" + i} class=${"coord " + on(left)} x="3" y=${i * SQ + 12}>${rank}</text>`);
  }
  return html`
    <div class="board-wrap">
      <svg class="board" viewBox="0 0 480 480" role="img"
        aria-label=${`chess board, ${visual.side} to move`}>
        ${cells}
        ${coords}
        ${Object.entries(pieces).map(([name, p]) => {
          const [x, y] = squareXY(name, flip);
          const white = p === p.toUpperCase();
          return html`<text key=${"p" + name} x=${x + SQ / 2} y=${y + SQ / 2 + 2}
            class=${"piece " + (white ? "white" : "black")}
            onClick=${() => click(name)}>${GLYPHS[p.toLowerCase()] + "︎"}</text>`;
        })}
        ${targets.map((m) => {
          const [x, y] = squareXY(m.to, flip);
          const capture = pieces[m.to] !== undefined;
          return html`<circle key=${"t" + m.to + (m.promotion || "")} cx=${x + SQ / 2} cy=${y + SQ / 2}
            r=${capture ? SQ / 2 - 3 : 9} class=${capture ? "target capture" : "target"}
            onClick=${() => click(m.to)} />`;
        })}
      </svg>
      ${promos && html`
        <div class="row promo">
          <span>Promote to</span>
          ${promos.map((m) => html`
            <button key=${m.san} onClick=${() => { setPromos(null); setSelected(null); onMove(m.san); }}>
              ${m.promotion}</button>`)}
        </div>`}
    </div>`;
}

function EvalBar({ review }) {
  const last = review.length ? review[review.length - 1].played : null;
  const pct = last === null ? 50 : last;
  const label = last === null ? "no move yet" : `${pct.toFixed(0)}% for you after your last move`;
  return html`
    <div class="evalbar" role="img" aria-label=${label} title=${label}>
      <div class="evalfill" style=${{ height: `${pct}%` }}></div>
      <span class="evallabel">${last === null ? "-" : pct.toFixed(0)}</span>
    </div>`;
}

function ReviewGraph({ review }) {
  if (review.length < 1) return null;
  const W = 600, H = 150, pad = 28;
  const n = review.length;
  const x = (i) => pad + (n === 1 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (n - 1));
  const y = (v) => H - pad + 8 - (v / 100) * (H - pad);
  const line = (key) => review.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(m[key]).toFixed(1)}`).join(" ");
  const bad = (label) => label === "Blunder" || label === "Mistake";
  return html`
    <div class="panel">
      <h2>Your moves, as win% for you</h2>
      <svg class="review" viewBox=${`0 0 ${W} ${H}`} role="img"
        aria-label="win percentage after each of your moves, against the best move">
        ${[0, 50, 100].map((v) => html`
          <g key=${v}>
            <line x1=${pad} x2=${W - 8} y1=${y(v)} y2=${y(v)} class="gridline" />
            <text x=${pad - 6} y=${y(v) + 4} text-anchor="end" class="axis">${v}</text>
          </g>`)}
        <path d=${line("best")} class="best" />
        <path d=${line("played")} class="played" />
        ${review.map((m, i) => html`
          <circle key=${i} cx=${x(i)} cy=${y(m.played)} r=${m.taken ? 6 : 4}
            class=${(bad(m.label) ? "dot bad" : "dot") + (m.taken ? " taken" : "")}>
            <title>${`${m.san}: ${m.played.toFixed(0)}% (best ${m.best.toFixed(0)}%), ${m.label}${m.taken ? ", taken back" : ""}`}</title>
          </circle>`)}
      </svg>
      <p class="muted">Solid: after the move you played. Dashed: after the best move. Red dots:
        mistakes and blunders. ${review.some((m) => m.taken) ? "Rings: moves you took back (they still count). " : ""}Engine
        view at a shallow depth, not Stockfish.</p>
    </div>`;
}

function MoveList({ sans }) {
  if (!sans.length) return null;
  const rows = [];
  for (let i = 0; i < sans.length; i += 2) {
    rows.push(`${i / 2 + 1}. ${sans[i]}${sans[i + 1] ? " " + sans[i + 1] : ""}`);
  }
  return html`<p class="moves">${rows.join("  ")}</p>`;
}

function ChessVisual({ view, onMove }) {
  const v = view.visual;
  const canMove = !view.done && view.question && view.question.kind === "decision";
  const board = html`<${Board} key=${view.screen_id} visual=${v}
    onMove=${canMove ? onMove : null} disabled=${!canMove} />`;
  if (v.mode === "drills") {
    const kind = v.drill === "mate" ? "Mate in one" : "Board vision";
    const finished = v.drill_no >= v.drills;
    return html`
      <div class="panel">
        <div class="row spread">
          <h2>${finished ? "All drills done" : `Drill ${v.drill_no + 1} of ${v.drills}: ${kind}`}</h2>
          <span class="muted">${v.side} to move${v.highlight ? ` · the piece on ${v.highlight} is outlined` : ""}</span>
        </div>
        ${board}
      </div>`;
  }
  return html`
    <div class="panel">
      <div class="row spread">
        <h2>${v.result ? `Game over: ${v.result}` : `You play ${v.hero}`}</h2>
        <span class="muted">${v.side} to move</span>
      </div>
      ${v.log.map((line, i) => html`<p key=${i} class="muted">${line}</p>`)}
      <div class="row board-row">
        ${board}
        <${EvalBar} review=${v.review} />
      </div>
      <${MoveList} sans=${v.sans} />
    </div>
    <${ReviewGraph} review=${v.review} />`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: ChessVisual,
  screen: false,
  boardAnswers: true,
  options: [
    { key: "mode", label: "Mode", choices: ["play", "drills"], value: "play" },
    { key: "colour", label: "Colour", choices: ["white", "black"], value: "white" },
    { key: "depth", label: "Engine depth", type: "number", min: 1, max: 6, value: "3" },
  ],
};
