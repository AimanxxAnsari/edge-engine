// Chess page: a board where pieces slide, can be dragged, and are captured into a tray;
// an eval bar; the best-move arrow after each reveal; a paid two-step hint; and in the
// side rail the move list.
import { html, useState, useEffect, useRef, useMemo, api, useMedia, PHONE } from "./core.js";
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

// Pieces never take pointer events: the board works out the square from where you
// pressed, which is far easier to hit on a phone than the glyph itself.
function Piece({ entry, square, flip, delay, lifted, instant, fading, pressed }) {
  const [x, y] = squareXY(square, flip);
  const white = entry.p === entry.p.toUpperCase();
  const animateOn = motionAllowed();
  return html`<${motion.g}
      initial=${entry.appeared && animateOn ? { x, y, scale: 0.2, opacity: 0 } : false}
      animate=${{ x, y, scale: 1, opacity: lifted ? 0.28 : fading ? 0 : 1 }}
      transition=${instant ? { duration: 0 }
        : { type: "spring", stiffness: 520, damping: 40, mass: 0.8, delay }}>
    <text x=${SQ / 2} y=${SQ / 2 + 2} class=${"piece " + (white ? "white" : "black") + (pressed ? " pressed" : "")}>${GLYPHS[entry.p.toLowerCase()] + "\uFE0E"}</text>
  </${motion.g}>`;
}

function Arrow({ hint, flip, cls = "best-arrow" }) {
  const [x1, y1] = squareXY(hint.from, flip);
  const [x2, y2] = squareXY(hint.to, flip);
  const a = { x: x1 + SQ / 2, y: y1 + SQ / 2 };
  const b = { x: x2 + SQ / 2, y: y2 + SQ / 2 };
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const tip = { x: b.x - ux * 10, y: b.y - uy * 10 };
  const head = `${b.x},${b.y} ${tip.x - uy * 11 - ux * 6},${tip.y + ux * 11 - uy * 6} ${tip.x + uy * 11 - ux * 6},${tip.y - ux * 11 - uy * 6}`;
  return html`<g class=${cls} pointer-events="none" data-move=${hint.from + hint.to}>
    <${motion.line} x1=${a.x} y1=${a.y} x2=${tip.x} y2=${tip.y} initial=${{ pathLength: 0, opacity: 0 }}
      animate=${{ pathLength: 1, opacity: 1 }} transition=${{ duration: 0.35, delay: 0.5 }} />
    <${motion.polygon} points=${head} initial=${{ opacity: 0 }} animate=${{ opacity: 1 }} transition=${{ delay: 0.8 }} />
  </g>`;
}

// Both trays share the thin bar above the board and `bottom` fills the bar below it, so
// the board itself gets every pixel of height the screen can spare.
function Board({ visual, onMove, disabled, bottom = null, strip = null }) {
  const { pieces, flip, last_move: last, check, highlight, moves, hint, clue } = visual;
  const [selected, setSelected] = useState(null);
  const [promos, setPromos] = useState(null); // moves to choose between
  const [heldState, setHeld] = useState(null); // {from, to, instant, sig}: a move waiting for the server
  const [ghost, setGhost] = useState(null); // the piece being dragged: {from, x, y, over, touch}
  const [press, setPress] = useState(null); // the square under a finger that has just gone down
  const drag = useRef(null);
  const svgRef = useRef(null);
  const ids = useRef({});
  const counter = useRef(0);
  const sig = JSON.stringify(pieces);
  const tracked = useMemo(() => {
    const next = trackPieces(ids.current, pieces, counter);
    ids.current = next;
    return next;
  }, [sig]);
  // A held move belongs to the position it was made in; once the reply arrives it is
  // dropped in the same render, so the moved piece never blinks.
  const held = heldState && heldState.sig === sig ? heldState : null;
  const from = ghost ? ghost.from : selected;
  const targets = from ? moves.filter((m) => m.from === from) : [];
  useEffect(() => { setSelected(null); setPromos(null); setHeld(null); setGhost(null); drag.current = null; },
    [sig]);
  const live = !disabled && !!onMove;

  function tryMove(a, b, instant) {
    const here = moves.filter((m) => m.from === a && m.to === b);
    if (!here.length) return false;
    setHeld({ from: a, to: b, instant, sig });
    setSelected(null);
    if (here.length > 1) {
      setPromos(here); // a promotion: one move per piece
      return true;
    }
    play("click");
    onMove(here[0].san);
    return true;
  }

  function click(name) {
    if (!live) return;
    if (selected && tryMove(selected, name, false)) return;
    setSelected(null);
    setPromos(null);
    setHeld(null);
  }

  // Board coordinates (0 to 480) of a pointer event.
  function toBoard(e) {
    const r = svgRef.current.getBoundingClientRect();
    const s = 480 / r.width;
    return { x: (e.clientX - r.left) * s, y: (e.clientY - r.top) * s };
  }

  function down(e) {
    if (!live || e.button > 0 || drag.current) return;
    const pt = toBoard(e);
    const sq = squareAt(pt.x, pt.y, flip);
    if (!sq) return;
    if (!moves.some((m) => m.from === sq)) { click(sq); return; }
    // One of your pieces: it might become a tap (select) or a drag.
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: sq, x0: e.clientX, y0: e.clientY, touch: e.pointerType !== "mouse",
      was: selected === sq, active: false };
    setPress(sq);
    setSelected(sq);
    setPromos(null);
    setHeld(null);
  }

  function moveTo(e) {
    const d = drag.current;
    if (!d) return;
    if (!d.active && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < (d.touch ? 8 : 4)) return;
    d.active = true;
    const pt = toBoard(e);
    // On a phone the piece rides above the finger so you can see it and the square below.
    const lift = d.touch ? SQ * 0.85 : 0;
    setGhost({ from: d.from, x: pt.x, y: pt.y - lift, over: squareAt(pt.x, pt.y, flip), touch: d.touch });
  }

  function up(e) {
    const d = drag.current;
    drag.current = null;
    setPress(null);
    if (!d) return;
    if (!d.active) {
      if (d.was) setSelected(null); // a second tap on the same piece puts it down
      return;
    }
    setGhost(null);
    const pt = toBoard(e);
    const to = squareAt(pt.x, pt.y, flip);
    // A miss keeps the piece selected, so its targets stay up for a tap.
    if (to && to !== d.from) tryMove(d.from, to, true);
  }

  function cancel() {
    drag.current = null;
    setGhost(null);
    setPress(null);
  }

  const cells = [];
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const name = FILES[f] + (r + 1);
      const [x, y] = squareXY(name, flip);
      const marks = [
        (r + f) % 2 ? "light" : "dark",
        last && name === last.from ? "last last-from" : "",
        last && name === last.to ? "last last-to" : "",
        name === from ? "selected" : "",
        name === highlight ? "focus" : "",
      ].join(" ");
      cells.push(html`<rect key=${"s" + name} x=${x} y=${y} width=${SQ} height=${SQ} class=${"sq " + marks} />`);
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
    coords.push(html`<text key=${"r" + i} class=${"coord coord-rank " + on(left)} x="3" y=${i * SQ + 3}>${rank}</text>`);
  }
  const at = (sq) => squareXY(sq, flip);
  const lastTo = last && at(last.to);
  const checkAt = check && at(check);
  const overTarget = ghost && ghost.over && targets.some((m) => m.to === ghost.over);
  const lost = captured(pieces);
  const ghostEntry = ghost && Object.entries(tracked).find(([sq]) => sq === ghost.from);
  return html`
    <div class="board-wrap">
      <div class="board-bar trays"><${Tray} pieces=${flip ? lost.black : lost.white} white=${!flip} label="Lost" />
        <${Tray} pieces=${flip ? lost.white : lost.black} white=${flip} label="Taken" /></div>
      <svg ref=${svgRef} class=${"board" + (live ? " live" : "") + (ghost ? " dragging" : "")} viewBox="0 0 480 480"
        role="img" aria-label=${`chess board, ${visual.side} to move`}
        onPointerDown=${down} onPointerMove=${moveTo} onPointerUp=${up} onPointerCancel=${cancel}
        onLostPointerCapture=${() => drag.current && cancel()}>
        <defs>
          <radialGradient id="cb-check">
            <stop offset="0" class="check-core" /><stop offset="0.55" class="check-mid" /><stop offset="1" class="check-edge" />
          </radialGradient>
        </defs>
        ${cells}
        ${lastTo && html`<rect key=${"lr" + last.to} class="last-ring" x=${lastTo[0] + 1.5} y=${lastTo[1] + 1.5}
          width=${SQ - 3} height=${SQ - 3} />`}
        ${checkAt && html`<rect key=${"ck" + check} class="check-glow" x=${checkAt[0]} y=${checkAt[1]}
          width=${SQ} height=${SQ} fill="url(#cb-check)" />`}
        ${coords}
        ${clue && html`<rect key=${"cf" + clue.from} class="clue-from" x=${at(clue.from)[0] + 2} y=${at(clue.from)[1] + 2}
          width=${SQ - 4} height=${SQ - 4} />`}
        ${ghost && ghost.over && html`<rect class=${"drop-sq" + (overTarget ? " legal" : "")}
          x=${at(ghost.over)[0] + 2} y=${at(ghost.over)[1] + 2} width=${SQ - 4} height=${SQ - 4} />`}
        ${Object.entries(tracked).map(([square, entry]) => {
          const shown = held && held.from === square ? held.to : square;
          return html`<${Piece} key=${entry.id} entry=${entry} square=${shown} flip=${flip}
            delay=${last && square === last.to && entry.moved ? 0.22 : 0}
            lifted=${ghost && ghost.from === square} pressed=${press === square && !ghost}
            instant=${held && held.from === square && held.instant}
            fading=${held && held.to === square && held.from !== square} />`;
        })}
        ${targets.map((m) => {
          const [x, y] = at(m.to);
          const capture = pieces[m.to] !== undefined;
          const hot = ghost && ghost.over === m.to;
          return html`<circle key=${"t" + m.to + (m.promotion || "")} cx=${x + SQ / 2} cy=${y + SQ / 2}
            r=${capture ? SQ / 2 - 3 : hot ? 13 : 9} class=${"target" + (capture ? " capture" : "") + (hot ? " hot" : "")} />`;
        })}
        ${hint && !hint.best && !clue && !ghost && html`<${Arrow} key=${hint.from + hint.to + hint.played} hint=${hint} flip=${flip} />`}
        ${clue && clue.to && !ghost && html`<${Arrow} key=${"clue" + clue.from + clue.to} hint=${clue} flip=${flip} cls="clue-arrow" />`}
        ${ghost && ghost.touch && ghost.over && html`<circle class=${"drop-halo" + (overTarget ? " legal" : "")}
          cx=${at(ghost.over)[0] + SQ / 2} cy=${at(ghost.over)[1] + SQ / 2} r=${SQ * 0.95} />`}
        ${ghostEntry && html`<g class="ghost" transform=${`translate(${ghost.x} ${ghost.y}) scale(${ghost.touch ? 1.45 : 1.15})`}>
          <text x="0" y="2" class=${"piece " + (ghostEntry[1].p === ghostEntry[1].p.toUpperCase() ? "white" : "black")}>${GLYPHS[ghostEntry[1].p.toLowerCase()] + "\uFE0E"}</text></g>`}
      </svg>
      ${strip}
      ${bottom && html`<div class="board-bar">${bottom}</div>`}
      ${promos && html`
        <div class="row promo">
          <span>Promote to</span>
          ${promos.map((m) => html`
            <button key=${m.san} onClick=${() => { setPromos(null); setSelected(null); play("click"); onMove(m.san); }}>
              ${m.promotion}</button>`)}
          <button class="quiet" onClick=${() => { setPromos(null); setHeld(null); }}>Cancel</button>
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
        transition=${{ type: "spring", stiffness: 380, damping: 20 }}>${GLYPHS[p] + "\uFE0E"}</${motion.span}>`)}
    </${AnimatePresence}>
  </div>`;
}

// Upright beside the board; on a phone a thin strip under it, so the board can take the
// whole width of the screen.
function EvalBar({ review, wide }) {
  const last = review.length ? review[review.length - 1].played : null;
  const pct = last === null ? 50 : last;
  const label = last === null ? "no move yet" : `${pct.toFixed(0)}% for you after your last move`;
  return html`
    <div class=${"evalbar" + (wide ? " wide" : "")} role="img" aria-label=${label} title=${label}>
      <${motion.div} class="evalfill" initial=${false} animate=${wide ? { width: `${pct}%`, height: "100%" } : { height: `${pct}%`, width: "100%" }}
        transition=${{ type: "spring", stiffness: 160, damping: 22 }} />
      <span class="evallabel">${last === null ? "-" : pct.toFixed(0)}</span>
    </div>`;
}

// The position being previewed (a ply number, or null for the live game), shared by the
// graph under the board and the move list in the side rail. `pinned` is true while the
// replay, the arrow keys or a tap hold the board, so moving the mouse away does not let go.
let previewPly = null;
const pinned = { current: false };
const previewers = new Set();
function setPreview(ply) {
  previewPly = ply;
  previewers.forEach((fn) => fn(ply));
}
function backToGame() {
  pinned.current = false;
  setPreview(null);
}
function usePreview() {
  const [ply, setPly] = useState(previewPly);
  useEffect(() => {
    previewers.add(setPly);
    return () => previewers.delete(setPly);
  }, []);
  return ply;
}

// The rendered width of an element, so the graph can draw at real pixel size and its
// labels stay readable on a phone.
function useWidth(ref, fallback, on) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || !window.ResizeObserver) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width) || fallback));
    ro.observe(el);
    return () => ro.disconnect();
  }, [on]);
  return w;
}

const useLayoutEffect = (window.React || {}).useLayoutEffect; // missing only when the page is offline
const moveNumber = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "..."}`;

// Win% after each of your moves, under the board. Hover, tap or drag along it to put that
// position on the board (the pieces slide there); a mouse leaving returns to the game, a
// tap or a click keeps the position until you go back.
function WinGraph({ review, history }) {
  const [hover, setHover] = useState(null); // index into review, while a pointer is on it
  const ply = usePreview();
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const tipRef = useRef(null);
  const scrub = useRef(null);
  const has = review.length > 0;
  const width = useWidth(wrapRef, 720, has);
  const n = review.length;
  const W = Math.max(280, width), H = W < 520 ? 180 : 210, padL = 32, padR = 12, padT = 14, padB = 28;
  const x = (i) => padL + (n === 1 ? (W - padL - padR) / 2 : (i * (W - padL - padR)) / (n - 1));
  const fromPly = review.findIndex((m) => m.ply !== null && m.ply === ply);
  const active = hover !== null ? hover : fromPly >= 0 ? fromPly : null;
  // Keep the tooltip inside the graph, measured in pixels, whatever the screen width.
  useLayoutEffect(() => {
    const tip = tipRef.current, wrap = wrapRef.current, svg = svgRef.current;
    if (!tip || !wrap || !svg || active === null) return;
    const sr = svg.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const cx = sr.left - wr.left + (x(active) * sr.width) / W;
    const left = Math.max(0, Math.min(wr.width - tip.offsetWidth, cx - tip.offsetWidth / 2));
    tip.style.left = `${left}px`;
  });
  if (!has) {
    return html`<p class="muted graph-empty">Your win% after each move will build up here; hover or tap it to replay the game.</p>`;
  }
  const y = (v) => padT + (1 - v / 100) * (H - padT - padB);
  const line = (key) => review.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(m[key]).toFixed(1)}`).join(" ");
  const area = `${line("played")} L${x(n - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const bad = (label) => label === "Blunder" || label === "Mistake";
  const step = n > 1 ? (W - padL - padR) / (n - 1) : W;
  const show = (i) => {
    setHover(i);
    if (review[i].ply !== null && review[i].ply < history.length) setPreview(review[i].ply);
  };
  const indexAt = (e) => {
    const r = svgRef.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) * W) / r.width;
    return n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((px - padL) / step)));
  };
  const leave = () => { setHover(null); if (!pinned.current) setPreview(null); };
  function down(e) {
    if (e.pointerType === "mouse") { pinned.current = true; show(indexAt(e)); return; }
    // A finger: press and drag scrubs; letting go keeps the position on the board.
    scrub.current = { was: pinned.current, ply: previewPly };
    e.currentTarget.setPointerCapture(e.pointerId);
    pinned.current = true;
    show(indexAt(e));
  }
  function moveOn(e) {
    if (e.pointerType === "mouse" || scrub.current) show(indexAt(e));
  }
  function up(e) {
    if (e.pointerType === "mouse") return;
    scrub.current = null;
    setHover(null);
  }
  function cancel() {
    // The browser took the gesture for a scroll: put things back as they were.
    const s = scrub.current;
    scrub.current = null;
    setHover(null);
    if (s) { pinned.current = s.was; setPreview(s.ply); }
  }
  const h = active === null ? null : review[active];
  const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor((W - padL) / 46))));
  return html`<div class="wingraph" ref=${wrapRef}>
    <div class="row spread"><h3>Your moves as win%</h3>
      <span class="muted">Hover, tap or drag to replay</span></div>
    <svg ref=${svgRef} viewBox=${`0 0 ${W} ${H}`} role="img" aria-label="win percentage after each of your moves; hover or tap to replay"
      onPointerDown=${down} onPointerMove=${moveOn} onPointerUp=${up} onPointerCancel=${cancel}
      onPointerLeave=${(e) => e.pointerType === "mouse" && leave()}>
      <defs><linearGradient id="wg-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--accent)" stop-opacity="0.35" /><stop offset="1" stop-color="var(--accent)" stop-opacity="0" />
      </linearGradient></defs>
      ${[0, 25, 50, 75, 100].map((v) => html`<g key=${v}>
        <line x1=${padL} x2=${W - padR} y1=${y(v)} y2=${y(v)} class=${v === 50 ? "mid" : "gridline"} />
        <text x=${padL - 6} y=${y(v) + 4} text-anchor="end" class="axis">${v}</text></g>`)}
      <path d=${area} fill="url(#wg-fill)" />
      <path d=${line("best")} class="best" />
      <path d=${line("played")} class="played" />
      ${h && html`<line x1=${x(active)} x2=${x(active)} y1=${padT} y2=${H - padB} class="cursor" />`}
      ${review.map((m, i) => html`<circle key=${i} cx=${x(i)} cy=${y(m.played)} r=${active === i ? 7 : m.taken ? 6 : 4.5}
        class=${(bad(m.label) ? "dot bad" : "dot") + (m.taken ? " taken" : "") + (active === i ? " on" : "")} />`)}
      ${review.map((m, i) => html`<text key=${"x" + i} x=${x(i)} y=${H - 9} text-anchor="middle" class="axis">
        ${m.ply ? moveNumber(m.ply) : "-"}</text>`).filter((_, i) => i % every === 0)}
      ${review.map((m, i) => html`<rect key=${"h" + i} x=${x(i) - step / 2} y="0" width=${step} height=${H}
        class="hit" onFocus=${() => show(i)} onBlur=${leave} tabindex="0" />`)}
    </svg>
    ${h && html`<div class="wg-tip" ref=${tipRef}>
      <strong>${h.ply ? moveNumber(h.ply) : ""} ${h.san}</strong> ${h.label}
      <span>you ${h.played.toFixed(0)}% · best ${h.best.toFixed(0)}%</span>
      ${h.taken && html`<span>taken back: not on the board any more</span>`}
    </div>`}
    <p class="muted">${"Solid: after your move. Dashed: after the best move. Red: mistakes and blunders. " +
      (review.some((m) => m.taken) ? "Rings: taken back (still counted). " : "") + "Shallow engine, not Stockfish."}</p>
  </div>`;
}

// Replay the whole game from the start, one move every 0.7 s; the arrow keys and the
// step buttons move through it.
function useReplay(history) {
  const [playing, setPlaying] = useState(false);
  const ply = usePreview();
  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => {
      const next = (previewPly === null ? 0 : previewPly + 1);
      if (next >= history.length) { setPlaying(false); backToGame(); return; }
      setPreview(next);
    }, 700);
    return () => clearInterval(t);
  }, [playing, history.length]);
  const step = (by) => {
    const at = previewPly === null ? history.length - 1 : previewPly;
    const next = Math.max(0, Math.min(history.length - 1, at + by));
    setPlaying(false);
    if (next === history.length - 1) { backToGame(); return; }
    pinned.current = true;
    setPreview(next);
  };
  useEffect(() => {
    function key(e) {
      if (e.target instanceof HTMLInputElement || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      step(e.key === "ArrowRight" ? 1 : -1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [history.length]);
  const start = () => { pinned.current = true; setPreview(0); setPlaying(true); };
  const stop = () => { setPlaying(false); backToGame(); };
  return { playing, start, stop, step, ply };
}

// Keep the current move in view inside the list, scrolling only the list itself (so the
// page never jumps), whether it runs down (desktop) or across (phone).
function keepInView(list, el) {
  if (!list || !el) return;
  if (list.scrollWidth > list.clientWidth) {
    const l = el.offsetLeft, r = l + el.offsetWidth;
    if (l < list.scrollLeft) list.scrollLeft = l - 8;
    else if (r > list.scrollLeft + list.clientWidth) list.scrollLeft = r - list.clientWidth + 8;
  }
  if (list.scrollHeight > list.clientHeight) {
    const t = el.offsetTop, b = t + el.offsetHeight;
    if (t < list.scrollTop) list.scrollTop = t - 4;
    else if (b > list.scrollTop + list.clientHeight) list.scrollTop = b - list.clientHeight + 4;
  }
}

function MoveList({ sans }) {
  const ply = usePreview();
  const listRef = useRef(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) keepInView(list, list.querySelector(".mv.on") || list.querySelector("li:last-child"));
  }, [sans.length, ply]);
  const rows = [];
  for (let i = 0; i < sans.length; i += 2) rows.push([i / 2 + 1, i + 1, sans[i], sans[i + 1]]);
  // Mouse: hover previews and a click keeps it. Touch: a tap keeps it, a second tap lets go.
  const toggle = (p) => {
    if (previewPly === p && pinned.current) backToGame();
    else { pinned.current = true; setPreview(p); }
  };
  const cell = (p, san) => san && html`<button class=${"mv" + (ply === p ? " on" : "")}
    onPointerEnter=${(e) => e.pointerType === "mouse" && setPreview(p)}
    onPointerLeave=${(e) => e.pointerType === "mouse" && !pinned.current && setPreview(null)}
    onFocus=${() => setPreview(p)} onBlur=${() => !pinned.current && setPreview(null)}
    onClick=${() => toggle(p)}>${san}</button>`;
  return html`<div class="panel">
    <h2>Moves</h2>
    ${rows.length === 0 ? html`<p class="muted">No moves yet.</p>` : html`<ol class="movelist" ref=${listRef}>
      ${rows.map(([n, p, w, b]) => html`<li key=${n}><span class="muted">${n}.</span>${cell(p, w)}${cell(p + 1, b)}</li>`)}
    </ol>`}
    <p class="muted">Hover or tap a move to see the board then.</p>
  </div>`;
}

// The paid hint. The server decides it and records it, so the move then scores less:
// first the square of the piece to move (at most half points), then the whole move
// (no points). The page shows only what the server sent back, and only once asked.
function useClue(view) {
  const v = view.visual;
  const key = view.question ? `${view.question.id}:${view.answered}:${(v.sans || []).length}` : "";
  const [got, setGot] = useState(null); // {key, clue}: the latest reply, for this decision only
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const local = got && got.key === key ? got.clue : null;
  const server = v.clue || null; // still there after a takeback or a reload
  const clue = local && (!server || local.step >= server.step) ? local : server;
  async function ask() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await api(`/api/sessions/${view.id}/hint`, {});
      setGot({ key, clue: r.hint });
      play("click");
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }
  useEffect(() => setError(""), [key]);
  return { clue, ask, busy, error };
}

function ClueButton({ clue, ask, busy }) {
  if (clue && clue.step >= 2) return null;
  const label = clue ? "Show the move" : "Hint";
  const cost = clue ? "no points" : "half points";
  return html`<button class="quiet clue-btn" onClick=${ask} disabled=${busy}
    title=${clue ? "Shows the whole best move. Your move then scores no points."
      : "Lights up the piece to move. Your move then scores at most half."}>
    ${label} <span class="cost">${cost}</span></button>`;
}

function ClueLine({ clue }) {
  if (!clue) return null;
  return html`<${motion.p} key=${"clue" + clue.step} class="clue-line" role="status"
    initial=${{ opacity: 0, y: 4 }} animate=${{ opacity: 1, y: 0 }}>
    ${clue.step >= 2
      ? html`Hint: <strong>${clue.san}</strong>. This move now scores no points.`
      : html`Hint: move the piece on <strong>${clue.from}</strong>. This move now scores at most half.`}
  </${motion.p}>`;
}

function ChessVisual({ view, onMove }) {
  const v = view.visual;
  const phone = useMedia(PHONE);
  const canMove = !view.done && view.question && view.question.kind === "decision";
  useEffect(() => { backToGame(); return backToGame; }, [view.id]); // a new game starts live
  const history = v.history || [];
  const replay = useReplay(history);
  const ply = replay.ply;
  const viewing = v.mode === "play" && ply !== null && ply < history.length ? history[ply] : null;
  const hints = useClue(view);
  const clue = canMove && !viewing && v.mode === "play" ? hints.clue : null;
  const shown = viewing ? { ...v, ...viewing, moves: [], hint: null, clue: null } : { ...v, clue };
  const boardFor = (bottom, strip = null) => html`<${Board} visual=${shown} onMove=${canMove && !viewing ? onMove : null}
    disabled=${!canMove || !!viewing} bottom=${bottom} strip=${strip} />`;
  if (v.mode === "drills") {
    const kind = v.drill === "mate" ? "Mate in one" : "Board vision";
    const finished = v.drill_no >= v.drills;
    const bottom = html`<span class="bar-text"><strong>${finished ? "All drills done" : `Drill ${v.drill_no + 1} of ${v.drills}: ${kind}`}</strong>
      <span class="muted"> · ${v.side} to move${v.highlight ? ` · the piece on ${v.highlight} is outlined` : ""}</span></span>`;
    return html`<div class="chess-stage"><div class="board-row">${boardFor(bottom)}</div></div>`;
  }
  const yours = canMove && !viewing;
  // What just happened, in a few words: the best move at your last decision, and any
  // takeback, forced move or result. The engine's reply shows on the board itself.
  const after = !viewing && v.hint
    ? (v.hint.best ? `${v.hint.played} was the engine's best move.` : `Best was ${v.hint.san} (the arrow); you played ${v.hint.played}.`)
    : "";
  const notes = [after, ...(viewing ? [] : v.log.filter((l) => !/^(You play|Engine plays) /.test(l)))].filter(Boolean).join(" ");
  // The bar under the board: the paid hint or the note on the left, controls on the right.
  const bottom = html`
    ${clue ? html`<${ClueLine} clue=${clue} />`
      : notes && html`<p key=${notes} class=${"board-note" + (v.hint && v.hint.best && !viewing ? " good" : "")}>${notes}</p>`}
    <span class="bar-end">
      <span class=${"turn-chip" + (yours ? " yours" : "")}>${v.result ? `Game over: ${v.result}` : yours ? `Your move (${v.hero})` : `${v.side} to move`}</span>
      ${yours && v.mode === "play" && html`<${ClueButton} clue=${clue} ask=${hints.ask} busy=${hints.busy} />`}
      ${history.length > 1 && html`<button class="quiet" onClick=${replay.playing ? replay.stop : replay.start}>
        ${replay.playing ? "Stop replay" : "Replay"}</button>`}
    </span>`;
  return html`
    <div class="chess-stage">
      <${AnimatePresence}>${viewing && html`<${motion.div} key="viewing" class="viewing"
        initial=${{ opacity: 0, y: -6 }} animate=${{ opacity: 1, y: 0 }} exit=${{ opacity: 0 }}>
        <span class="viewing-text">${ply === 0 ? "The start position" : `After ${moveNumber(ply)} ${viewing.san}`}${replay.playing ? " · replaying" : ""}</span>
        <span class="viewing-ctl">
          <button class="quiet step" aria-label="previous move" onClick=${() => replay.step(-1)} disabled=${ply === 0}>‹</button>
          <button class="quiet step" aria-label="next move" onClick=${() => replay.step(1)}>›</button>
          <button class="quiet live-btn" onClick=${replay.stop}>Back to game</button>
        </span>
      </${motion.div}>`}</${AnimatePresence}>
      <div class="board-row">
        ${phone ? boardFor(bottom, html`<${EvalBar} review=${v.review} wide />`)
          : html`${boardFor(bottom)}<${EvalBar} review=${v.review} />`}
      </div>
      ${hints.error && html`<p class="error" role="alert">${hints.error}</p>`}
      <${WinGraph} review=${v.review} history=${history} />
    </div>`;
}

// The move list sits in the side rail; hovering or tapping a move shows that position too.
function ChessSide({ view }) {
  const v = view.visual;
  if (v.mode === "drills") return null;
  return html`<${MoveList} sans=${v.sans} />`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: ChessVisual,
  Side: ChessSide,
  screen: false,
  boardAnswers: true,
  // Moves (and mate-in-one answers) are made on the board, so no typed box. The board
  // vision drills ask for counts, which can only be typed, so they keep it.
  noText: (view) => !!view.question && view.question.kind === "decision",
  options: [
    { key: "mode", label: "Mode", choices: ["play", "drills"], value: "play" },
    { key: "colour", label: "Colour", choices: ["white", "black"], value: "white" },
    { key: "depth", label: "Engine depth", type: "number", min: 1, max: 6, value: "3" },
  ],
};
