// Backgammon page: board you click to move.
import { html, useState } from "./core.js";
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

function Checkers({ n, x, top, mine, label }) {
  const count = Math.abs(n);
  const shown = Math.min(count, 5);
  const out = [];
  for (let i = 0; i < shown; i++) {
    const cy = top ? CR + 2 + i * 2 * CR : BH - CR - 2 - i * 2 * CR;
    out.push(html`<circle key=${i} cx=${x} cy=${cy} r=${CR - 1} class=${"checker " + (mine ? "me" : "them")} />`);
  }
  if (count > 5) {
    const cy = top ? CR + 2 + 4 * 2 * CR : BH - CR - 2 - 4 * 2 * CR;
    out.push(html`<text key="n" x=${x} y=${cy + 5} class=${"checker-n " + (mine ? "me" : "them")}>${count}</text>`);
  }
  if (label) out.push(label);
  return out;
}

function BgBoard({ v, tree, onMove, disabled }) {
  const [moves, setMoves] = useState([]); // moves made so far, as parsed keys
  const [selected, setSelected] = useState(null);
  let node = tree;
  for (const m of moves) node = node ? node.next[m.key] : null;
  const options = node ? Object.keys(node.next).map(parseKey) : [];
  let board = v;
  for (const m of moves) board = applyMove(board, m);
  const sources = new Set(options.map((m) => m.src));
  // Two dice can take a checker to the same place (bearing off); use the smaller one.
  const targets = new Map();
  for (const m of options.filter((m) => m.src === selected)) {
    if (!targets.has(m.dst) || targets.get(m.dst).die > m.die) targets.set(m.dst, m);
  }

  function clickSource(src) {
    if (disabled || !tree) return;
    setSelected(sources.has(src) ? src : null);
  }
  function clickPoint(p) {
    if (disabled || !tree) return;
    if (selected !== null && targets.has(p)) {
      const m = targets.get(p);
      const next = [...moves, m];
      setMoves(next);
      setSelected(null);
      const child = node.next[m.key];
      if (child.play && Object.keys(child.next).length === 0) onMove(child.play);
      return;
    }
    clickSource(p);
  }

  const tris = [];
  const stacks = [];
  const marks = [];
  for (let p = 1; p <= 24; p++) {
    const x = pointX(p);
    const top = isTop(p);
    const tip = top ? TRI : BH - TRI;
    const base = top ? 0 : BH;
    const cls = "tri " + (p % 2 ? "odd" : "even") + (p === selected ? " sel" : "") + (p === v.focus ? " focus" : "");
    tris.push(html`<polygon key=${"t" + p} points=${`${x},${base} ${x + PW},${base} ${x + PW / 2},${tip}`}
      class=${cls} onClick=${() => clickPoint(p)} />`);
    tris.push(html`<text key=${"l" + p} x=${x + PW / 2} y=${top ? -6 : BH + 15} class="pt-num">${p}</text>`);
    const n = board.points[p - 1];
    if (n !== 0) {
      const shots = v.shots && n === 1 ? v.shots[String(p)] : undefined;
      const label = shots !== undefined
        ? html`<text key="s" x=${x + PW / 2} y=${top ? TRI + 18 : BH - TRI - 8} class="shot-label">${shots} shots</text>`
        : null;
      stacks.push(html`<g key=${"c" + p} onClick=${() => clickPoint(p)}
        class=${sources.has(p) && tree && !disabled ? "movable" : ""}>
        <${Checkers} n=${n} x=${x + PW / 2} top=${top} mine=${n > 0} label=${label} /></g>`);
    }
    if (targets.has(p)) {
      const cy = top ? TRI - 12 : BH - TRI + 12;
      marks.push(html`<circle key=${"m" + p} cx=${x + PW / 2} cy=${cy} r="8" class="target"
        onClick=${() => clickPoint(p)} />`);
    }
  }
  const barX = 6 * PW;
  const trayX = 12 * PW + BARW;
  return html`
    <div class="bg-wrap">
      ${v.roll && html`<${BgDice} roll=${v.roll} used=${moves.map((m) => m.die)} />`}
      <svg class="bg-board" viewBox=${`0 -22 ${BW} ${BH + 44}`} role="img" aria-label="backgammon board">
        <rect x="0" y="0" width=${BW} height=${BH} class="bg-felt" />
        ${tris}
        <rect x=${barX} y="0" width=${BARW} height=${BH} class=${"bg-bar" + (selected === 25 ? " sel" : "")}
          onClick=${() => clickSource(25)} />
        <rect x=${trayX} y="0" width=${TRAYW} height=${BH} class=${"bg-tray" + (targets.has(0) ? " can-off" : "")}
          onClick=${() => clickPoint(0)} />
        ${stacks}
        ${board.bar > 0 && html`<g onClick=${() => clickSource(25)}>
          <circle cx=${barX + BARW / 2} cy=${BH / 2 + 40} r=${CR - 1} class="checker me" />
          <text x=${barX + BARW / 2} y=${BH / 2 + 45} class="checker-n me">${board.bar}</text></g>`}
        ${board.opp_bar > 0 && html`<g>
          <circle cx=${barX + BARW / 2} cy=${BH / 2 - 40} r=${CR - 1} class="checker them" />
          <text x=${barX + BARW / 2} y=${BH / 2 - 35} class="checker-n them">${board.opp_bar}</text></g>`}
        <text x=${trayX + TRAYW / 2} y=${BH - 12} class="tray-n">${board.off} off</text>
        <text x=${trayX + TRAYW / 2} y="22" class="tray-n">${board.opp_off} off</text>
        ${targets.has(0) && html`<circle cx=${trayX + TRAYW / 2} cy=${BH - 50} r="9" class="target"
          onClick=${() => clickPoint(0)} />`}
        ${marks}
      </svg>
      ${tree && html`
        <div class="row">
          <span class="muted">${moves.length ? "Your moves: " + moves.map(moveText).join(" ") : "Click a checker, then where it goes."}</span>
          ${moves.length > 0 && html`<button onClick=${() => { setMoves([]); setSelected(null); }}>Undo</button>`}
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
    <div class="panel">
      <div class="row spread">
        <h2>${head}${kindName ? `: ${kindName}` : ""}</h2>
        <span class="muted">${v.mode === "play" ? `net ${v.net > 0 ? "+" : ""}${v.net} against the ${v.bot} bot` : "you are X (dark), moving to point 1"}</span>
      </div>
      ${(v.log || []).map((l, i) => html`<p key=${i} class="muted">${l}</p>`)}
      <${BgBoard} key=${view.screen_id} v=${v} tree=${canMove ? v.tree : null}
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
