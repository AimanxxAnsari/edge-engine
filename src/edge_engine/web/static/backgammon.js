// Backgammon page: a board you tap or click to move.
import { html, useState, useEffect, useRef } from "./core.js";
import { motion, motionAllowed, play } from "./fx.js";
import { Die } from "./dice.js";

// Geometry: 12 point columns, a bar in the middle and a bear-off tray on the right.
// You are X and move from 24 to 1; your home board (1-6) is bottom right.
const PW = 40, BARW = 34, TRAYW = 48, BH = 420, TRI = 170, CR = 17;
const BW = 12 * PW + BARW + TRAYW;

function pointX(p) {
  const k = p >= 13 ? p - 13 : 12 - p; // column from the left
  return k * PW + (k >= 6 ? BARW : 0);
}
const isTop = (p) => p >= 13;

function parseKey(key) {
  const [move, die] = key.split(":");
  const [src, dst] = move.split("/").map(Number);
  return { key, src, dst, die: Number(die) };
}

// Apply one move to a copy of the board, from your side.
function applyMove(b, m) {
  const points = b.points.slice();
  let { bar, opp_bar: oppBar, off } = b;
  if (m.src === 25) bar -= 1; else points[m.src - 1] -= 1;
  if (m.dst === 0) off += 1;
  else if (points[m.dst - 1] === -1) { points[m.dst - 1] = 1; oppBar += 1; }
  else points[m.dst - 1] += 1;
  return { ...b, points, bar, opp_bar: oppBar, off };
}

function moveText(m) {
  return `${m.src === 25 ? "bar" : m.src}/${m.dst === 0 ? "off" : m.dst}`;
}

// Where the top checker of a stack sits, for each place a checker can be.
const BAR_X = 6 * PW + BARW / 2;
const TRAY_X = 12 * PW + BARW + TRAYW / 2;
function stackTop(place, count, mine) {
  if (place === "bar") return { x: BAR_X, y: BH / 2 + (mine ? 40 : -40) };
  if (place === "off") return { x: TRAY_X, y: mine ? BH - 40 : 40 };
  const p = Number(place);
  const i = Math.max(0, Math.min(count, 5) - 1);
  return { x: pointX(p) + PW / 2, y: isTop(p) ? CR + 2 + i * 2 * CR : BH - CR - 2 - i * 2 * CR };
}

// Checker counts by place for one side: points 1-24, the bar and borne off.
function places(b, mine) {
  const out = { bar: mine ? b.bar : b.opp_bar, off: mine ? b.off : b.opp_off };
  b.points.forEach((n, i) => { out[i + 1] = mine ? Math.max(n, 0) : Math.max(-n, 0); });
  return out;
}

// Pair the places that lost checkers with those that gained them, so each moved checker
// can fly from its old stack to its new one (yours, the bot's, hits and bearing off).
function flights(prev, next) {
  const out = [];
  for (const mine of [true, false]) {
    const a = places(prev, mine);
    const b = places(next, mine);
    const from = [];
    const to = [];
    for (const k of Object.keys(b)) {
      for (let i = b[k]; i < a[k]; i++) from.push(stackTop(k, i + 1, mine));
      for (let i = a[k]; i < b[k]; i++) to.push({ ...stackTop(k, i + 1, mine), place: k });
    }
    for (let i = 0; i < Math.min(from.length, to.length); i++) out.push({ from: from[i], to: to[i], mine });
  }
  return out;
}

function Checkers({ n, x, top, mine, label, landing = 0, picked = false }) {
  const count = Math.abs(n);
  const shown = Math.min(count, 5) - Math.min(landing, Math.min(count, 5));
  const out = [];
  for (let i = 0; i < shown; i++) {
    const cy = top ? CR + 2 + i * 2 * CR : BH - CR - 2 - i * 2 * CR;
    const cls = "checker " + (mine ? "me" : "them") + (picked && i === shown - 1 ? " picked" : "");
    out.push(html`<circle key=${i} cx=${x} cy=${cy} r=${CR - 1} class=${cls} />`);
  }
  if (count > 5) {
    const cy = top ? CR + 2 + 4 * 2 * CR : BH - CR - 2 - 4 * 2 * CR;
    out.push(html`<text key="n" x=${x} y=${cy + 5} class=${"checker-n " + (mine ? "me" : "them")}>${count}</text>`);
  }
  if (label) out.push(label);
  return out;
}

function BgBoard({ v, tree, onMove, disabled, screen }) {
  const [moves, setMoves] = useState([]); // moves made so far, as parsed keys
  const [selected, setSelected] = useState(null);
  const [flying, setFlying] = useState([]); // checkers in the air
  useEffect(() => { setMoves([]); setSelected(null); }, [screen]);
  let node = tree;
  for (const m of moves) node = node ? node.next[m.key] : null;
  const options = node ? Object.keys(node.next).map(parseKey) : [];
  let board = v;
  for (const m of moves) board = applyMove(board, m);
  const shownRef = useRef(null);
  const sig = JSON.stringify([board.points, board.bar, board.opp_bar, board.off, board.opp_off]);
  useEffect(() => {
    const prev = shownRef.current;
    shownRef.current = board;
    if (!prev || !motionAllowed()) return undefined;
    const f = flights(prev, board).map((x, i) => ({ ...x, key: sig + i }));
    if (!f.length) return undefined;
    setFlying(f);
    play("click");
    const t = setTimeout(() => setFlying([]), 520);
    return () => clearTimeout(t);
  }, [sig]);
  const landing = {};
  for (const f of flying) landing[(f.mine ? "m" : "t") + f.to.place] = (landing[(f.mine ? "m" : "t") + f.to.place] || 0) + 1;
  const sources = new Set(options.map((m) => m.src));
  // Two dice can take a checker to the same place (bearing off); use the smaller one.
  const targets = new Map();
  for (const m of options.filter((m) => m.src === selected)) {
    if (!targets.has(m.dst) || targets.get(m.dst).die > m.die) targets.set(m.dst, m);
  }

  const live = !disabled && !!tree;

  function choose(m) {
    const next = [...moves, m];
    setMoves(next);
    setSelected(null);
    const child = node.next[m.key];
    if (child.play && Object.keys(child.next).length === 0) onMove(child.play);
  }

  // The place under a board point: 1-24, 25 for the bar, 0 for the tray, and which half.
  function placeAt(bx, by) {
    const top = by < BH / 2;
    if (bx >= 6 * PW && bx < 6 * PW + BARW) return { place: 25, top };
    if (bx >= 12 * PW + BARW) return { place: 0, top };
    const k = Math.max(0, Math.min(11, Math.floor(bx < 6 * PW ? bx / PW : (bx - BARW) / PW)));
    return { place: top ? 13 + k : 12 - k, top };
  }
  const centreX = (p) => (p === 25 ? BAR_X : p === 0 ? TRAY_X : pointX(p) + PW / 2);

  // Points are narrower than a finger on a phone, so a tap that misses goes to the nearest
  // place that can act (a target if a checker is picked, else a checker that can move),
  // within 22 screen pixels of its middle but never past three quarters of a column, so a
  // tap on an empty point next door does not play a move you did not mean.
  function tap(e) {
    if (!live) return;
    const r = e.currentTarget.getBoundingClientRect();
    const s = BW / r.width;
    const bx = (e.clientX - r.left) * s;
    const by = (e.clientY - r.top) * s - 22;
    const { place, top } = placeAt(bx, by);
    if (selected !== null && targets.has(place)) { choose(targets.get(place)); return; }
    if (sources.has(place)) { setSelected(place === selected ? null : place); return; }
    const sameHalf = (p) => p === 0 || p === 25 || isTop(p) === top;
    const near = (set) => [...set].filter(sameHalf)
      .map((p) => [p, Math.abs(centreX(p) - bx)]).filter(([, d]) => d <= Math.min(22 * s, PW * 0.75))
      .sort((a, b) => a[1] - b[1])[0];
    const t = selected !== null ? near(targets.keys()) : null;
    if (t) { choose(targets.get(t[0])); return; }
    const src = near(sources);
    if (src) { setSelected(src[0]); return; }
    setSelected(null);
  }

  const tris = [];
  const stacks = [];
  const marks = [];
  for (let p = 1; p <= 24; p++) {
    const x = pointX(p);
    const top = isTop(p);
    const tip = top ? TRI : BH - TRI;
    const base = top ? 0 : BH;
    const cls = "tri " + (p % 2 ? "odd" : "even") + (p === selected ? " sel" : "") + (targets.has(p) ? " tgt" : "")
      + (p === v.focus ? " focus" : "");
    tris.push(html`<polygon key=${"t" + p} points=${`${x},${base} ${x + PW},${base} ${x + PW / 2},${tip}`} class=${cls} />`);
    tris.push(html`<text key=${"l" + p} x=${x + PW / 2} y=${top ? -6 : BH + 15} class="pt-num">${p}</text>`);
    const n = board.points[p - 1];
    if (n !== 0) {
      const shots = v.shots && n === 1 ? v.shots[String(p)] : undefined;
      const label = shots !== undefined
        ? html`<text key="s" x=${x + PW / 2} y=${top ? TRI + 18 : BH - TRI - 8} class="shot-label">${shots} shots</text>`
        : null;
      stacks.push(html`<g key=${"c" + p} class=${sources.has(p) && live ? "movable" : ""}>
        <${Checkers} n=${n} x=${x + PW / 2} top=${top} mine=${n > 0} label=${label} picked=${p === selected}
          landing=${landing[(n > 0 ? "m" : "t") + p] || 0} /></g>`);
    }
    if (targets.has(p)) {
      // A ghost checker where the moving one would land.
      const spot = stackTop(String(p), Math.max(n, 0) + 1, true);
      marks.push(html`<circle key=${"m" + p} cx=${spot.x} cy=${spot.y} r=${CR - 2} class="target ghost-checker" />`);
    }
  }
  const barX = 6 * PW;
  const trayX = 12 * PW + BARW;
  return html`
    <div class="bg-wrap">
      ${v.roll && html`<${BgDice} roll=${v.roll} used=${moves.map((m) => m.die)} />`}
      <svg class=${"bg-board" + (live ? " live" : "")} viewBox=${`0 -22 ${BW} ${BH + 44}`} role="img"
        aria-label="backgammon board" onClick=${tap}>
        <rect x="0" y="0" width=${BW} height=${BH} class="bg-felt" />
        ${tris}
        <rect x=${barX} y="0" width=${BARW} height=${BH} class=${"bg-bar" + (selected === 25 ? " sel" : "")} />
        <rect x=${trayX} y="0" width=${TRAYW} height=${BH} class=${"bg-tray" + (targets.has(0) ? " can-off" : "")} />
        ${stacks}
        ${board.bar > 0 && html`<g class=${sources.has(25) && live ? "movable" : ""}>
          <circle cx=${barX + BARW / 2} cy=${BH / 2 + 40} r=${CR - 1} class=${"checker me" + (selected === 25 ? " picked" : "")} />
          <text x=${barX + BARW / 2} y=${BH / 2 + 45} class="checker-n me">${board.bar}</text></g>`}
        ${board.opp_bar > 0 && html`<g>
          <circle cx=${barX + BARW / 2} cy=${BH / 2 - 40} r=${CR - 1} class="checker them" />
          <text x=${barX + BARW / 2} y=${BH / 2 - 35} class="checker-n them">${board.opp_bar}</text></g>`}
        <text x=${trayX + TRAYW / 2} y=${BH - 12} class="tray-n">${board.off} off</text>
        <text x=${trayX + TRAYW / 2} y="22" class="tray-n">${board.opp_off} off</text>
        ${targets.has(0) && html`<circle cx=${trayX + TRAYW / 2} cy=${BH - 50} r=${CR - 2} class="target ghost-checker" />`}
        ${marks}
        ${flying.map((f, i) => html`<${motion.circle} key=${f.key} r=${CR - 1} class=${"checker flyer " + (f.mine ? "me" : "them")}
          initial=${{ cx: f.from.x, cy: f.from.y, scale: 1 }} animate=${{ cx: f.to.x, cy: f.to.y, scale: [1, 1.25, 1] }}
          transition=${{ duration: 0.42, ease: "easeInOut", delay: i * 0.06 }} />`)}
      </svg>
      ${tree && html`
        <div class="row">
          <span class="muted">${moves.length ? "Your moves: " + moves.map(moveText).join(" ") : "Tap a checker, then where it goes."}</span>
          ${moves.length > 0 && html`<button class="bg-undo" onClick=${() => { setMoves([]); setSelected(null); }}>Undo</button>`}
        </div>`}
    </div>`;
}

// The roll, with the dice already used in the play you are building greyed out.
function BgDice({ roll, used }) {
  const dice = roll[0] === roll[1] ? [roll[0], roll[0], roll[0], roll[0]] : roll.slice();
  const left = used.slice();
  const marks = dice.map((d) => {
    const i = left.indexOf(d);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
  return html`<div class="dice">${dice.map((d, i) => html`
    <span key=${i} class=${marks[i] ? "die-used" : ""}><${Die} value=${d} /></span>`)}</div>`;
}

function BackgammonVisual({ view, onMove }) {
  const v = view.visual;
  const q = view.question;
  const canMove = !!(q && q.kind === "decision" && v.tree);
  const head = v.mode === "play"
    ? `Game ${v.round + 1} of ${v.rounds}${v.turn ? `, turn ${v.turn}` : ""}`
    : `Spot ${v.round + 1} of ${v.rounds}`;
  if (v.stage === "done") {
    return html`<div class="panel">${v.log.map((l, i) => html`<p key=${i}>${l}</p>`)}</div>`;
  }
  if (v.kind === "race") {
    const max = Math.max(v.leader, v.trailer);
    return html`
      <div class="panel">
        <h2>${head}: a long race</h2>
        ${[["You (on roll)", v.leader], ["Bot", v.trailer]].map(([who, pips]) => html`
          <div key=${who} class="race-row"><span>${who}</span>
            <div class="race-bar"><div class="race-fill" style=${{ width: `${(100 * pips) / max}%` }}></div></div>
            <span>${pips} pips</span></div>`)}
      </div>`;
  }
  const kindName = { shots: "Count the shots", bearoff: "Bear-off" }[v.kind];
  return html`
    <div class="panel stage-panel">
      <div class="row spread">
        <h2>${head}${kindName ? `: ${kindName}` : ""}</h2>
        <span class="muted">${v.mode === "play" ? `net ${v.net > 0 ? "+" : ""}${v.net} against the ${v.bot} bot` : "you are X (dark), moving to point 1"}</span>
      </div>
      ${(v.log || []).map((l, i) => html`<p key=${i} class="muted">${l}</p>`)}
      <${BgBoard} screen=${view.screen_id} v=${v} tree=${canMove ? v.tree : null}
        onMove=${onMove} disabled=${!canMove} />
      ${v.pips && html`<p class="muted">Training wheels: pips you ${v.pips.you}, bot ${v.pips.bot}.
        Numbers under your single checkers are the rolls of 36 that hit them.</p>`}
    </div>`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: BackgammonVisual,
  screen: false,
  boardAnswers: true,
  options: [
    { key: "mode", label: "Mode", choices: ["play", "shots", "cube"], value: "play" },
    { key: "bot", label: "Bot", choices: ["greedy", "1ply", "random"], value: "greedy" },
    { key: "games", label: "Games", type: "number", min: 1, value: "1" },
  ],
};
