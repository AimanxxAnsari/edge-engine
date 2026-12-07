// Chess page: a board where pieces slide, can be dragged, and are captured into a tray;
// an eval bar; the best-move arrow after each reveal; and in the side rail the review
// graph and the move list.
import { html, useState, useEffect, useRef, useMemo } from "./core.js";
import { motion, AnimatePresence, motionAllowed, play } from "./fx.js";

const FILES = "abcdefgh";
// Solid glyphs for both sides, coloured by CSS; U+FE0E asks for text, not emoji.
const GLYPHS = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const SQ = 60;
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

function squareXY(name, flip) {
  const f = FILES.indexOf(name[0]);
  const r = parseInt(name[1], 10) - 1;
  return flip ? [(7 - f) * SQ, r * SQ] : [f * SQ, (7 - r) * SQ];
}

function squareAt(px, py, flip) {
  const f = Math.floor(px / SQ);
  const r = Math.floor(py / SQ);
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return flip ? FILES[7 - f] + (r + 1) : FILES[f] + (8 - r);
}

// Give every piece a lasting identity, so a moved piece slides instead of vanishing and
// reappearing. A piece still on its square keeps its id; a piece on a new square takes
// the id of the nearest piece of the same kind that left a square (this covers castling
// too); anything left over is new (a promotion) or was captured.
function trackPieces(prev, pieces, counter) {
  const out = {};
  const left = Object.entries(prev).filter(([sq, e]) => pieces[sq] !== e.p);
  const fresh = [];
  for (const [sq, p] of Object.entries(pieces)) {
    if (prev[sq] && prev[sq].p === p) out[sq] = { id: prev[sq].id, p };
    else fresh.push([sq, p]);
  }
  const dist = (a, b) => Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])) + Math.abs(a[1] - b[1]);
  for (const [sq, p] of fresh) {
    let best = -1;
    left.forEach(([osq, e], i) => {
      if (e.p === p && (best < 0 || dist(osq, sq) < dist(left[best][0], sq))) best = i;
    });
    if (best >= 0) {
      out[sq] = { id: left[best][1].id, p, moved: true };
      left.splice(best, 1);
    } else {
      out[sq] = { id: `n${++counter.current}`, p, appeared: true };
    }
  }
  return out;
}

// What each side has lost, from piece counts against the starting set.
function captured(pieces) {
  const count = {};
  for (const p of Object.values(pieces)) count[p] = (count[p] || 0) + 1;
  const lost = { white: [], black: [] };
  for (const [k, n] of Object.entries(START)) {
    for (let i = (count[k.toUpperCase()] || 0); i < n; i++) lost.white.push(k);
    for (let i = (count[k] || 0); i < n; i++) lost.black.push(k);
  }
  return lost;
}

function Piece({ entry, square, flip, delay, draggable, onDrop, onClick, boardRef }) {
  const [x, y] = squareXY(square, flip);
  const white = entry.p === entry.p.toUpperCase();
  const animateOn = motionAllowed();
  function dragEnd(_, info) {
    const svg = boardRef.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const scale = 480 / r.width;
    const to = squareAt((info.point.x - r.left - window.scrollX) * scale, (info.point.y - r.top - window.scrollY) * scale, flip);
    onDrop(square, to);
  }
  return html`<${motion.g}
      initial=${entry.appeared && animateOn ? { x, y, scale: 0.2, opacity: 0 } : false}
      animate=${{ x, y, scale: 1, opacity: 1 }}
      transition=${{ type: "spring", stiffness: 420, damping: 34, delay }}>
    <${motion.text} x=${SQ / 2} y=${SQ / 2 + 2} class=${"piece " + (white ? "white" : "black") + (draggable ? " grab" : "")}
      drag=${draggable} dragSnapToOrigin=${true} dragMomentum=${false} dragElastic=${0}
      whileDrag=${{ scale: 1.22 }} onDragEnd=${dragEnd} onClick=${onClick}
      style=${{ cursor: draggable ? "grab" : "pointer" }}>${GLYPHS[entry.p.toLowerCase()] + "︎"}</${motion.text}>
  </${motion.g}>`;
}

function Arrow({ hint, flip }) {
  const [x1, y1] = squareXY(hint.from, flip);
  const [x2, y2] = squareXY(hint.to, flip);
  const a = { x: x1 + SQ / 2, y: y1 + SQ / 2 };
  const b = { x: x2 + SQ / 2, y: y2 + SQ / 2 };
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const tip = { x: b.x - ux * 10, y: b.y - uy * 10 };
  const head = `${b.x},${b.y} ${tip.x - uy * 11 - ux * 6},${tip.y + ux * 11 - uy * 6} ${tip.x + uy * 11 - ux * 6},${tip.y - ux * 11 - uy * 6}`;
  return html`<g class="best-arrow" pointer-events="none">
    <${motion.line} x1=${a.x} y1=${a.y} x2=${tip.x} y2=${tip.y} initial=${{ pathLength: 0, opacity: 0 }}
      animate=${{ pathLength: 1, opacity: 1 }} transition=${{ duration: 0.35, delay: 0.5 }} />
    <${motion.polygon} points=${head} initial=${{ opacity: 0 }} animate=${{ opacity: 1 }} transition=${{ delay: 0.8 }} />
  </g>`;
}

function Board({ visual, onMove, disabled }) {
  const { pieces, flip, last_move: last, check, highlight, moves, hint } = visual;
  const [selected, setSelected] = useState(null);
  const [promos, setPromos] = useState(null); // moves to choose between
  const [held, setHeld] = useState(null); // {from, to}: a dropped move waiting for the server
  const svgRef = useRef(null);
  const ids = useRef({});
  const counter = useRef(0);
  const tracked = useMemo(() => {
    const next = trackPieces(ids.current, pieces, counter);
    ids.current = next;
    return next;
  }, [JSON.stringify(pieces)]);
  const targets = selected ? moves.filter((m) => m.from === selected) : [];
  useEffect(() => { setSelected(null); setPromos(null); setHeld(null); }, [JSON.stringify(pieces)]);

  function tryMove(from, to) {
    const here = moves.filter((m) => m.from === from && m.to === to);
    if (here.length === 1) {
      setSelected(null);
      play("click");
      onMove(here[0].san);
      return true;
    }
    if (here.length > 1) {
      setPromos(here); // a promotion: one move per piece
      return true;
    }
    return false;
  }

  function click(name) {
    if (disabled || !onMove) return;
    if (selected && tryMove(selected, name)) return;
    setSelected(moves.some((m) => m.from === name) ? name : null);
    setPromos(null);
  }

  function drop(from, to) {
    if (disabled || !onMove || !to || to === from) return;
    if (tryMove(from, to)) setHeld({ from, to });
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
  const canDrag = !disabled && !!onMove;
  const lost = captured(pieces);
  return html`
    <div class="board-wrap">
      <${Tray} pieces=${flip ? lost.black : lost.white} white=${!flip} label="Lost" />
      <svg ref=${svgRef} class="board" viewBox="0 0 480 480" role="img"
        aria-label=${`chess board, ${visual.side} to move`}>
        ${cells}
        ${coords}
        ${Object.entries(tracked).map(([square, entry]) => {
          const shown = held && held.from === square ? held.to : square;
          return html`<${Piece} key=${entry.id} entry=${entry} square=${shown} flip=${flip}
            delay=${last && square === last.to && entry.moved ? 0.28 : 0}
            draggable=${canDrag && moves.some((m) => m.from === square)}
            onDrop=${drop} onClick=${() => click(square)} boardRef=${svgRef} />`;
        })}
        ${targets.map((m) => {
          const [x, y] = squareXY(m.to, flip);
          const capture = pieces[m.to] !== undefined;
          return html`<circle key=${"t" + m.to + (m.promotion || "")} cx=${x + SQ / 2} cy=${y + SQ / 2}
            r=${capture ? SQ / 2 - 3 : 9} class=${capture ? "target capture" : "target"}
            onClick=${() => click(m.to)} />`;
        })}
        ${hint && !hint.best && html`<${Arrow} key=${hint.from + hint.to + hint.played} hint=${hint} flip=${flip} />`}
      </svg>
      <${Tray} pieces=${flip ? lost.white : lost.black} white=${flip} label="Taken" />
      ${promos && html`
        <div class="row promo">
          <span>Promote to</span>
          ${promos.map((m) => html`
            <button key=${m.san} onClick=${() => { setPromos(null); setSelected(null); onMove(m.san); }}>
              ${m.promotion}</button>`)}
        </div>`}
    </div>`;
}

// Captured pieces line up beside the board; a new one drops in.
function Tray({ pieces, white, label }) {
  const order = "qrbnp";
  const sorted = [...pieces].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return html`<div class="tray" aria-label=${`${label}: ${sorted.join(" ") || "none"}`}>
    <${AnimatePresence} initial=${false}>
      ${sorted.map((p, i) => html`<${motion.span} key=${p + i} class=${"tray-piece " + (white ? "white" : "black")}
        initial=${{ scale: 2, opacity: 0, y: -12 }} animate=${{ scale: 1, opacity: 1, y: 0 }}
        transition=${{ type: "spring", stiffness: 380, damping: 20 }}>${GLYPHS[p] + "︎"}</${motion.span}>`)}
    </${AnimatePresence}>
  </div>`;
}

function EvalBar({ review }) {
  const last = review.length ? review[review.length - 1].played : null;
  const pct = last === null ? 50 : last;
  const label = last === null ? "no move yet" : `${pct.toFixed(0)}% for you after your last move`;
  return html`
    <div class="evalbar" role="img" aria-label=${label} title=${label}>
      <${motion.div} class="evalfill" initial=${false} animate=${{ height: `${pct}%` }}
        transition=${{ type: "spring", stiffness: 160, damping: 22 }} />
      <span class="evallabel">${last === null ? "-" : pct.toFixed(0)}</span>
    </div>`;
}

function ReviewGraph({ review }) {
  if (review.length < 1) return null;
  const W = 300, H = 140, pad = 26;
  const n = review.length;
  const x = (i) => pad + (n === 1 ? (W - 2 * pad) / 2 : (i * (W - pad - 10)) / (n - 1));
  const y = (v) => H - pad + 8 - (v / 100) * (H - pad);
  const line = (key) => review.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(m[key]).toFixed(1)}`).join(" ");
  const bad = (label) => label === "Blunder" || label === "Mistake";
  return html`
    <div class="panel">
      <h2>Your moves as win%</h2>
      <svg class="review" viewBox=${`0 0 ${W} ${H}`} role="img"
        aria-label="win percentage after each of your moves, against the best move">
        ${[0, 50, 100].map((v) => html`
          <g key=${v}>
            <line x1=${pad} x2=${W - 6} y1=${y(v)} y2=${y(v)} class="gridline" />
            <text x=${pad - 6} y=${y(v) + 4} text-anchor="end" class="axis">${v}</text>
          </g>`)}
        <path d=${line("best")} class="best" />
        <${motion.path} d=${line("played")} class="played" initial=${false} animate=${{ d: line("played") }} />
        ${review.map((m, i) => html`
          <circle key=${i} cx=${x(i)} cy=${y(m.played)} r=${m.taken ? 6 : 4}
            class=${(bad(m.label) ? "dot bad" : "dot") + (m.taken ? " taken" : "")}>
            <title>${`${m.san}: ${m.played.toFixed(0)}% (best ${m.best.toFixed(0)}%), ${m.label}${m.taken ? ", taken back" : ""}`}</title>
          </circle>`)}
      </svg>
      <p class="muted">${"Solid: your move. Dashed: the best move. Red: mistakes and blunders. " +
        (review.some((m) => m.taken) ? "Rings: taken back (still counted). " : "") + "Shallow engine, not Stockfish."}</p>
    </div>`;
}

function MoveList({ sans }) {
  const rows = [];
  for (let i = 0; i < sans.length; i += 2) rows.push([i / 2 + 1, sans[i], sans[i + 1]]);
  return html`<div class="panel">
    <h2>Moves</h2>
    ${rows.length === 0 ? html`<p class="muted">No moves yet.</p>` : html`<ol class="movelist">
      ${rows.map(([n, w, b]) => html`<li key=${n}><span class="muted">${n}.</span><span>${w}</span><span>${b || ""}</span></li>`)}
    </ol>`}
  </div>`;
}

function ChessVisual({ view, onMove }) {
  const v = view.visual;
  const canMove = !view.done && view.question && view.question.kind === "decision";
  const board = html`<${Board} visual=${v} onMove=${canMove ? onMove : null} disabled=${!canMove} />`;
  if (v.mode === "drills") {
    const kind = v.drill === "mate" ? "Mate in one" : "Board vision";
    const finished = v.drill_no >= v.drills;
    return html`
      <div class="panel stage-panel">
        <div class="row spread">
          <h2>${finished ? "All drills done" : `Drill ${v.drill_no + 1} of ${v.drills}: ${kind}`}</h2>
          <span class="muted">${v.side} to move${v.highlight ? ` · the piece on ${v.highlight} is outlined` : ""}</span>
        </div>
        ${board}
      </div>`;
  }
  return html`
    <div class="panel stage-panel">
      <div class="row spread">
        <h2>${v.result ? `Game over: ${v.result}` : `You play ${v.hero}`}</h2>
        <span class="muted">${v.side} to move</span>
      </div>
      ${v.log.map((line, i) => html`<p key=${i} class="muted">${line}</p>`)}
      <div class="row board-row">
        ${board}
        <${EvalBar} review=${v.review} />
      </div>
      ${v.hint && html`<${motion.p} key=${v.hint.played + v.sans.length} class=${"hint-line " + (v.hint.best ? "good" : "")}
        initial=${{ opacity: 0, y: 6 }} animate=${{ opacity: 1, y: 0 }}>
        ${v.hint.best ? `${v.hint.played} was the engine's best move.` : `Best was ${v.hint.san} (the arrow); you played ${v.hint.played}.`}</${motion.p}>`}
    </div>`;
}

// The review graph and the move list sit in the side rail during a game.
function ChessSide({ view }) {
  const v = view.visual;
  if (v.mode === "drills") return null;
  return html`<${MoveList} sans=${v.sans} /><${ReviewGraph} review=${v.review} />`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: ChessVisual,
  Side: ChessSide,
  screen: false,
  boardAnswers: true,
  options: [
    { key: "mode", label: "Mode", choices: ["play", "drills"], value: "play" },
    { key: "colour", label: "Colour", choices: ["white", "black"], value: "white" },
    { key: "depth", label: "Engine depth", type: "number", min: 1, max: 6, value: "3" },
  ],
};
