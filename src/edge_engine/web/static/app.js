// Edge Engine web app. React with htm (JSX-like tagged templates), no build step.
// Every number shown here comes from the server; the page only draws and asks.
"use strict";

(function () {
  if (!window.React || !window.ReactDOM || !window.htm) {
    document.getElementById("offline").hidden = false;
    return;
  }
  const { useState, useEffect, useRef } = React;
  const html = htm.bind(React.createElement);

  // --- server calls ------------------------------------------------------------------

  // The engine adapter (D-044): a Pyodide version would replace only this function.
  async function api(path, body) {
    const init = body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      throw new Error("The server is not answering. Is edge-engine serve still running?");
    }
    const data = await res.json().catch(() => ({ error: `bad reply (${res.status})` }));
    if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
    return data;
  }

  // Move prompts list every legal move for the terminal; the page shows the first line only.
  const shortPrompt = (p) => p.split("\n")[0].split(" Legal:")[0];

  const fmtPoints = (x) => (Math.round(x * 100) / 100).toFixed(2);

  // --- dice -------------------------------------------------------------------------------

  // Pip positions on a 3x3 layout for each face.
  const PIPS = {
    1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]],
    4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
    6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
  };

  function Die({ value }) {
    const label = value ? `die showing ${value}` : "die not rolled yet";
    return html`
      <svg class="die" width="72" height="72" viewBox="0 0 72 72" role="img" aria-label=${label}>
        <rect x="2" y="2" width="68" height="68" rx="12" />
        ${value
          ? PIPS[value].map(([c, r], i) => html`<circle key=${i} cx=${18 + c * 18} cy=${18 + r * 18} r="6" />`)
          : html`<text x="36" y="36">?</text>`}
      </svg>`;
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

  // --- chess ------------------------------------------------------------------------------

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
            <circle key=${i} cx=${x(i)} cy=${y(m.played)} r="4" class=${bad(m.label) ? "dot bad" : "dot"}>
              <title>${`${m.san}: ${m.played.toFixed(0)}% (best ${m.best.toFixed(0)}%), ${m.label}`}</title>
            </circle>`)}
        </svg>
        <p class="muted">Solid: after the move you played. Dashed: after the best move. Red dots:
          mistakes and blunders. Engine view at a shallow depth, not Stockfish.</p>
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

  // --- blackjack --------------------------------------------------------------------------

  const rank = (c) => (c === "T" ? "10" : c);

  // Blackjack and Kuhn cards are ranks only (those engines have no suits); Hold'em cards
  // such as 'As' carry a suit.
  const SUITS = { s: "\u2660", h: "\u2665", d: "\u2666", c: "\u2663" };

  function PlayingCard({ card, small }) {
    const w = small ? 44 : 64;
    const h = small ? 62 : 90;
    if (card === null) {
      return html`
        <svg class="card" width=${w} height=${h} viewBox="0 0 64 90" role="img" aria-label="face-down card">
          <rect x="1" y="1" width="62" height="88" rx="7" class="card-back" />
          <rect x="7" y="7" width="50" height="76" rx="4" class="card-back-inner" />
        </svg>`;
    }
    const suit = card.length === 2 && SUITS[card[1]] ? card[1] : null;
    const r = rank(card[0]);
    const glyph = suit ? SUITS[suit] + "\uFE0E" : "";
    const red = suit === "h" || suit === "d" ? " red" : "";
    return html`
      <svg class=${"card" + red} width=${w} height=${h} viewBox="0 0 64 90" role="img"
        aria-label=${"card " + r + (suit ? " of " + { s: "spades", h: "hearts", d: "diamonds", c: "clubs" }[suit] : "")}>
        <rect x="1" y="1" width="62" height="88" rx="7" class="card-face" />
        <text x="7" y="18" class="card-corner">${r}${glyph}</text>
        <text x="57" y="82" class="card-corner" text-anchor="end">${r}${glyph}</text>
        <text x="32" y="46" class="card-centre" text-anchor="middle" dominant-baseline="central">${suit ? glyph : r}</text>
      </svg>`;
  }

  function totalText(hand) {
    if (hand.total === null) return "";
    if (hand.total > 21) return `bust ${hand.total}`;
    return `${hand.soft ? "soft" : "hard"} ${hand.total}`;
  }

  function HandView({ hand, title, small }) {
    const flags = [hand.doubled && "doubled", hand.surrendered && "surrendered", hand.split && "split"]
      .filter(Boolean);
    return html`
      <div class=${"bj-hand" + (hand.active ? " active" : "")}>
        <div class="bj-cards">
          ${hand.cards.map((c, i) => html`<${PlayingCard} key=${i} card=${c} small=${small} />`)}
        </div>
        <div class="bj-label">
          <strong>${title}</strong> ${totalText(hand)}
          ${hand.bet !== undefined ? ` · bet ${hand.bet}` : ""}
          ${flags.length ? ` · ${flags.join(", ")}` : ""}
        </div>
      </div>`;
  }

  // Built only from counts already revealed this hand: the live count is the next question.
  function CountHud({ round, revealed }) {
    const find = (id) => revealed.find((t) => t.question_id === `r${round}-${id}`);
    const rc = find("rc");
    const tc = find("tc");
    const bet = find("bet");
    if (!rc) return null;
    return html`
      <p class="panel bj-hud">Count at the start of this hand: running <strong>${rc.truth}</strong>
        ${tc ? html` · true <strong>${tc.truth}</strong>` : ""}
        ${bet ? ` · you bet ${bet.answer}, the count says ${bet.truth}` : ""}</p>`;
  }

  const ACTION_CLASS = {
    H: "hit", S: "stand", D: "double", Ds: "double", P: "split",
    Rh: "surrender", Rs: "surrender", Rp: "surrender",
  };

  function StrategyChart({ chart }) {
    const sections = [["hard", "Hard totals"], ["soft", "Soft totals"], ["pair", "Pairs"]];
    const here = (key, i) => chart.here && chart.here.row === key && chart.here.up === chart.ups[i];
    return html`
      <details class="panel wheels">
        <summary><strong>Basic strategy chart</strong>
          ${chart.here ? " (your hand is outlined)" : ""}</summary>
        <div class="chart-wrap">
          <table class="bj-chart">
            <thead><tr><th></th>${chart.upcards.map((u) => html`<th key=${u}>${rank(u)}</th>`)}</tr></thead>
            ${sections.map(([kind, name]) => html`
              <tbody key=${kind}>
                <tr><th colspan=${chart.upcards.length + 1} class="bj-section">${name}</th></tr>
                ${chart.rows.filter((r) => r.key.startsWith(kind)).map((r) => html`
                  <tr key=${r.key}>
                    <th>${r.key.split(" ")[1]}</th>
                    ${r.cells.map((c, i) => html`<td key=${i}
                      class=${"act-" + ACTION_CLASS[c] + (here(r.key, i) ? " here" : "")}>${c}</td>`)}
                  </tr>`)}
              </tbody>`)}
          </table>
        </div>
        <p class="muted">H hit · S stand · D double (else hit) · Ds double (else stand) · P split ·
          Rh, Rs, Rp surrender (else hit, stand, split). Your hand is outlined. The chart is for a
          fresh shoe; the exact best play can differ with the cards already out.</p>
      </details>`;
  }

  function PreviousHand({ prev }) {
    const title = (i) => (prev.hands.length > 1 ? `Hand ${i + 1}` : "You");
    return html`
      <div class="panel">
        <h2>Last hand (hand ${prev.hand_no})</h2>
        <${HandView} hand=${prev.dealer} title="Dealer" small=${true} />
        ${prev.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} small=${true} />`)}
        ${prev.log.map((line, i) => html`<p key=${i} class="muted">${line}</p>`)}
      </div>`;
  }

  function BlackjackVisual({ view, revealed }) {
    const v = view.visual;
    if (v.mode === "drill") {
      return html`
        <div class="panel felt">
          <h2>${v.cards.length ? `Count drill: cards ${v.first}-${v.last} of ${v.total}` : "Drill finished"}</h2>
          <div class="bj-cards">
            ${v.cards.map((c, i) => html`<${PlayingCard} key=${v.first + "-" + i} card=${c} />`)}
          </div>
        </div>`;
    }
    const sign = v.net > 0 ? "+" : "";
    const title = (i) => (v.hands.length > 1 ? `Hand ${i + 1}` : "You");
    return html`
      <div class="panel felt">
        <div class="row spread">
          <h2>${v.stage === "done" ? "All hands played" : `Hand ${v.round + 1} of ${v.rounds}`}</h2>
          <span>net ${sign}${v.net} units · ${v.cards_left} cards left</span>
        </div>
        ${v.shuffled && html`<p>The shoe has been shuffled: the count starts again at 0.</p>`}
        ${v.dealer
          ? html`
            <${HandView} hand=${v.dealer} title="Dealer" />
            ${v.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} />`)}`
          : v.stage === "bet" && html`<p>Count the cards from the last hand, then place your bet.</p>`}
        ${v.log.map((line, i) => html`<p key=${i}>${line}</p>`)}
        <p class="bj-rules">${v.rules}</p>
      </div>
      ${v.mode === "count" && v.stage === "decide" && html`<${CountHud} round=${v.round} revealed=${revealed} />`}
      ${v.chart && html`<${StrategyChart} chart=${v.chart} />`}
      ${v.previous && html`<${PreviousHand} prev=${v.previous} />`}`;
  }

  // --- backgammon -------------------------------------------------------------------------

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

  // --- poker ------------------------------------------------------------------------------

  const pct = (x) => `${(100 * x).toFixed(1)}%`;
  const signed = (x) => `${x > 0 ? "+" : ""}${x.toFixed(3)}`;

  function PokerTable({ v }) {
    const bot = { cfr: "equilibrium (CFR)", station: "calling station", maniac: "maniac" }[v.bot];
    return html`
      <div class="panel felt">
        <div class="row spread">
          <h2>${v.mode === "kuhn" ? "Kuhn" : "Leduc"} hand ${v.hand + 1} of ${v.hands}</h2>
          <span>net ${v.net > 0 ? "+" : ""}${v.net} chips · bot: ${bot}</span>
        </div>
        <div class="pk-row">
          <div class="pk-seat"><${PlayingCard} card=${null} /><span>Bot · put in ${v.paid.bot}</span></div>
          ${v.mode === "leduc" && html`
            <div class="pk-seat">
              ${v.public ? html`<${PlayingCard} card=${v.public} />` : html`<div class="pk-empty">public card after round 1</div>`}
              <span>Public</span></div>`}
          <div class="pk-seat pk-pot"><strong>Pot ${v.pot}</strong></div>
        </div>
        <div class="pk-row">
          <div class="pk-seat"><${PlayingCard} card=${v.you} /><span>You · act ${v.seat} · put in ${v.paid.you}</span></div>
        </div>
        ${v.log.map((line, i) => html`<p key=${i}>${line}</p>`)}
      </div>`;
  }

  // Your last decision as the explanation reveals it: EV against this bot, and how often
  // the equilibrium plays each action here.
  function DecisionBars({ d }) {
    const best = Math.max(...d.actions.map((a) => a.ev));
    return html`
      <div class="panel">
        <h2>Your last decision</h2>
        <p class="muted">${d.situation}${d.history.length ? ` · after ${d.history.join(", ")}` : ""}</p>
        ${d.actions.map((a) => html`
          <div key=${a.name} class=${"pk-bar-row" + (a.name === d.chosen ? " chosen" : "")}>
            <span>${a.name}${a.name === d.chosen ? " (you)" : ""}</span>
            <div class="pk-bar" title=${`equilibrium plays ${a.name} ${pct(a.mix)} of the time`}>
              <div class="pk-fill" style=${{ width: `${100 * a.mix}%` }}></div>
            </div>
            <span class="pk-num">${(100 * a.mix).toFixed(0)}%</span>
            <span class=${"pk-num" + (best - a.ev <= 0.005 ? " good" : "")}>EV ${signed(a.ev)}</span>
          </div>`)}
        <p class="muted">Bars: how often the equilibrium strategy takes each action here. EV: what
          each action is worth against this bot. When two actions have the same EV, mixing them is right.</p>
      </div>`;
  }

  function PokerPrevious({ p }) {
    const result = p.result > 0 ? `you won ${p.result}` : p.result < 0 ? `you lost ${-p.result}` : "split";
    return html`
      <div class="panel">
        <h2>Last hand (hand ${p.hand_no}): ${result}</h2>
        <div class="pk-row">
          <div class="pk-seat"><${PlayingCard} card=${p.you} small=${true} /><span>You</span></div>
          <div class="pk-seat"><${PlayingCard} card=${p.bot} small=${true} /><span>Bot</span></div>
          ${p.public && html`<div class="pk-seat"><${PlayingCard} card=${p.public} small=${true} /><span>Public</span></div>`}
        </div>
        <p class="muted">${p.log.join(" ")}</p>
      </div>`;
  }

  function SpotTable({ v }) {
    const outs = new Set(v.outs || []);
    const row = (cards) => cards.map((c) => html`<${PlayingCard} key=${c} card=${c} />`);
    return html`
      <div class="panel felt">
        <div class="row spread">
          <h2>Spot ${v.spot + 1} of ${v.spots}: ${v.board.length === 3 ? "flop" : "turn"}</h2>
          <span>pot ${v.pot} · villain all in for ${v.bet}</span>
        </div>
        <div class="pk-row">
          <div class="pk-seat"><div class="bj-cards">${row(v.villain)}</div><span>Villain (shown)</span></div>
        </div>
        <div class="pk-row"><div class="pk-seat"><div class="bj-cards">${row(v.board)}</div><span>Board</span></div></div>
        <div class="pk-row"><div class="pk-seat"><div class="bj-cards">${row(v.you)}</div><span>You</span></div></div>
        ${v.outs && html`
          <div class="pk-outs">
            <span>Your outs (${v.outs.length}):</span>
            <div class="bj-cards">${v.outs.map((c) => html`<${PlayingCard} key=${c} card=${c} small=${true} />`)}</div>
          </div>`}
        ${v.equity !== null && html`
          <div class="pk-bar-row">
            <span>Your equity</span>
            <div class="pk-bar"><div class="pk-fill" style=${{ width: `${100 * v.equity}%` }}></div></div>
            <span class="pk-num">${pct(v.equity)}</span>
          </div>`}
      </div>`;
  }

  function PokerVisual({ view }) {
    const v = view.visual;
    if (v.mode === "spots") return v.done ? null : html`<${SpotTable} v=${v} />`;
    return html`
      ${!v.done && html`<${PokerTable} v=${v} />`}
      ${v.last_decision && html`<${DecisionBars} d=${v.last_decision} />`}
      ${v.previous && html`<${PokerPrevious} p=${v.previous} />`}`;
  }

  // --- the games the page knows ------------------------------------------------------------

  // A game without an entry has no web page yet (D-042). `screen`: also show the game's
  // terminal text (chess draws its own board instead). `boardAnswers`: decisions are made
  // by clicking the picture, with a text box as the fallback.
  const GAMES = {
    dice: {
      Visual: DiceVisual,
      screen: true,
      options: [{ key: "rounds", label: "Rounds", type: "number", min: 1, value: "3" }],
    },
    chess: {
      Visual: ChessVisual,
      screen: false,
      boardAnswers: true,
      options: [
        { key: "mode", label: "Mode", choices: ["play", "drills"], value: "play" },
        { key: "colour", label: "Colour", choices: ["white", "black"], value: "white" },
        { key: "depth", label: "Engine depth", type: "number", min: 1, max: 6, value: "3" },
      ],
    },
    blackjack: {
      Visual: BlackjackVisual,
      screen: false,
      options: [
        { key: "mode", label: "Mode", choices: ["strategy", "count", "drill"], value: "strategy" },
        { key: "hands", label: "Hands", type: "number", min: 1, value: "20" },
        { key: "decks", label: "Decks", type: "number", min: 1, max: 8, value: "6" },
      ],
    },
    backgammon: {
      Visual: BackgammonVisual,
      screen: false,
      boardAnswers: true,
      options: [
        { key: "mode", label: "Mode", choices: ["play", "shots", "cube"], value: "play" },
        { key: "bot", label: "Bot", choices: ["greedy", "1ply", "random"], value: "greedy" },
        { key: "games", label: "Games", type: "number", min: 1, value: "1" },
      ],
    },
    poker: {
      Visual: PokerVisual,
      screen: false,
      options: [
        { key: "mode", label: "Mode", choices: ["kuhn", "leduc", "spots"], value: "kuhn" },
        { key: "bot", label: "Bot", choices: ["cfr", "station", "maniac"], value: "cfr" },
        { key: "hands", label: "Hands", type: "number", min: 1, value: "20" },
      ],
    },
  };

  // --- asking a question -----------------------------------------------------------------

  function Timer({ start, target }) {
    const [now, setNow] = useState(performance.now());
    useEffect(() => {
      const t = setInterval(() => setNow(performance.now()), 100);
      return () => clearInterval(t);
    }, []);
    const s = (now - start) / 1000;
    return html`<span class=${"timer " + (target && s > target ? "bad" : "muted")}>
      ${s.toFixed(1)} s${target ? ` (full points within ${target} s)` : ""}</span>`;
  }

  function AidPanel({ aid }) {
    return html`
      <div class="panel wheels">
        <strong>Training wheels</strong>
        ${aid.lesson && html`<p>${aid.lesson}</p>`}
        ${aid.truth !== null
          ? html`<p>Answer: <strong>${aid.truth}</strong></p>`
          : html`<p class="muted">This is a forecast: its outcome is not known yet.</p>`}
        ${aid.explanation && html`<p class="muted">${aid.explanation}</p>`}
        ${aid.tip && html`<p class="muted">Tip: ${aid.tip}</p>`}
      </div>`;
  }

  // Buttons for a short list of choices, with one-letter keys where the game has them.
  function ChoiceButtons({ q, busy, onSubmit }) {
    const keys = q.keys || {};
    const keyFor = Object.fromEntries(Object.entries(keys).map(([k, c]) => [c, k]));
    useEffect(() => {
      function down(e) {
        if (busy || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return;
        const choice = keys[e.key.toLowerCase()];
        if (choice) {
          e.preventDefault();
          onSubmit(choice);
        }
      }
      window.addEventListener("keydown", down);
      return () => window.removeEventListener("keydown", down);
    }, [q.id, busy]);
    return html`<div class="row">
      ${q.choices.map((c) => html`
        <button key=${c} disabled=${busy} onClick=${() => onSubmit(c)}>
          ${c}${keyFor[c] ? html` <kbd>${keyFor[c]}</kbd>` : ""}</button>`)}
    </div>`;
  }

  function AnswerInput({ q, value, setValue, onSubmit, busy, boardAnswers }) {
    const submit = (e) => { e.preventDefault(); onSubmit(value); };
    if (q.kind === "decision" && (!boardAnswers || q.choices.length <= 6)) {
      return html`<${ChoiceButtons} q=${q} busy=${busy} onSubmit=${onSubmit} />`;
    }
    if (q.kind === "interval") {
      const [lo, hi] = value.split(" ");
      const set = (a, b) => setValue(`${a ?? ""} ${b ?? ""}`);
      return html`<form class="row" onSubmit=${submit}>
        <input type="text" aria-label="low" placeholder="low" value=${lo || ""} autoFocus
          onInput=${(e) => set(e.target.value, hi)} />
        <input type="text" aria-label="high" placeholder="high" value=${hi || ""}
          onInput=${(e) => set(lo, e.target.value)} />
        <button class="primary" disabled=${busy}>Answer</button>
      </form>`;
    }
    const slider = q.kind === "probability" && html`
      <input type="range" min="0" max="1" step="0.01" aria-label="probability"
        value=${Number.isFinite(parseFloat(value)) ? parseFloat(value) : 0.5}
        onInput=${(e) => setValue(e.target.value)} />`;
    const placeholder = q.kind === "decision" ? "click the board, or type a move" : q.hint;
    const listId = q.kind === "decision" ? "choices-" + q.id : undefined;
    return html`<form class="row" onSubmit=${submit}>
      ${slider}
      <input type="text" aria-label="answer" placeholder=${placeholder} value=${value} list=${listId}
        autoFocus=${q.kind !== "decision"} onInput=${(e) => setValue(e.target.value)} />
      ${listId && html`<datalist id=${listId}>${q.choices.map((c) => html`<option key=${c} value=${c} />`)}</datalist>`}
      <button class="primary" disabled=${busy}>Answer</button>
    </form>`;
  }

  function QuestionCard({ view, cardKey, boardAnswers, pending, onAnswer, onCheck }) {
    const q = view.question;
    const [value, setValue] = useState(q.kind === "interval" ? " " : "");
    const [error, setError] = useState("");
    const [check, setCheck] = useState(null); // wheels: {text, score, feedback}
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const start = useRef(performance.now());

    const setBusyBoth = (b) => { busyRef.current = b; setBusy(b); };

    async function send(text) {
      if (busyRef.current) return;
      setBusyBoth(true);
      setError("");
      try {
        await onAnswer(text, (performance.now() - start.current) / 1000);
      } catch (e) {
        setError(e.message);
        setBusyBoth(false);
      }
    }

    async function submit(text) {
      if (!view.wheels) return send(text);
      if (busyRef.current) return;
      // Training wheels: show what this answer would score before it counts.
      setBusyBoth(true);
      setError("");
      try {
        setCheck({ text, ...(await onCheck(text)) });
      } catch (e) {
        setError(e.message);
      }
      setBusyBoth(false);
    }

    // An answer made on the picture (a move on the board) arrives here.
    useEffect(() => {
      if (pending && pending.key === cardKey) submit(pending.text);
    }, [pending && pending.n]);

    return html`
      ${view.aid && html`<${AidPanel} aid=${view.aid} />`}
      <div class="panel">
        <div class="row spread">
          <span class="badge">${q.kind}</span>
          <${Timer} start=${start.current} target=${q.kind === "speed" ? q.target_seconds : null} />
        </div>
        <p class="prompt">${shortPrompt(q.prompt)}</p>
        ${check
          ? html`
            <div class="wheels panel">
              <p>Your answer: <strong>${check.text}</strong>${check.score && html`
                , would score <strong>${fmtPoints(check.score.points)}</strong>`}</p>
              ${check.feedback && html`<p class="muted">${check.feedback}</p>`}
              <div class="row">
                <button class="primary" disabled=${busy} onClick=${() => send(check.text)}>Keep it</button>
                <button disabled=${busy} onClick=${() => setCheck(null)}>Try another</button>
              </div>
            </div>`
          : html`<${AnswerInput} q=${q} value=${value} setValue=${setValue} onSubmit=${submit}
              busy=${busy} boardAnswers=${boardAnswers} />`}
        ${busy && !check && html`<p class="muted">Thinking...</p>`}
        ${q.skippable && !check && html`<p><button disabled=${busy} onClick=${() => send("skip")}>Skip</button></p>`}
        ${error && html`<p class="error" role="alert">${error}</p>`}
      </div>`;
  }

  // --- reveals and the end of a game ----------------------------------------------------

  function Reveal({ turn }) {
    const right = turn.score.correct;
    const cls = right === true ? "right" : right === false ? "wrong" : "";
    const prompt = shortPrompt(turn.prompt);
    return html`
      <div class=${"reveal " + cls}>
        <p><strong>${prompt}</strong></p>
        <p>You: ${turn.answer} · ${turn.kind === "decision" ? "Best" : "Truth"}: ${turn.truth} · Points: ${fmtPoints(turn.score.points)}
          ${turn.kind === "speed" ? ` · ${turn.seconds} s` : ""}</p>
        <p class="muted">${turn.explanation}</p>
        ${turn.tip && html`<p class="muted">Tip: ${turn.tip}</p>`}
      </div>`;
  }

  function Reveals({ batches }) {
    if (!batches.length) return null;
    const [latest, ...earlier] = batches;
    return html`
      <div class="panel">
        <h2>Just revealed</h2>
        ${latest.map((t) => html`<${Reveal} key=${t.question_id} turn=${t} />`)}
        ${earlier.length > 0 && html`
          <details>
            <summary class="muted">Earlier answers (${earlier.flat().length})</summary>
            ${earlier.flat().map((t) => html`<${Reveal} key=${t.question_id} turn=${t} />`)}
          </details>`}
      </div>`;
  }

  function Summary({ result, onBack, onAgain }) {
    return html`
      <div class="panel">
        <h2>${result.completed ? "Session finished" : "Session stopped early"}</h2>
        <p>${result.answers} answers, ${fmtPoints(result.points)} points out of ${result.answers}.</p>
        ${result.summary && html`<p class="muted pre">${result.summary}</p>`}
        <div class="row">
          <button class="primary" onClick=${onAgain}>Play again</button>
          <button onClick=${onBack}>All games</button>
        </div>
      </div>`;
  }

  // --- screens ---------------------------------------------------------------------------

  function Option({ spec, value, onChange }) {
    if (spec.choices) {
      return html`<label>${spec.label}
        <select value=${value} onChange=${(e) => onChange(e.target.value)}>
          ${spec.choices.map((c) => html`<option key=${c} value=${c}>${c}</option>`)}
        </select></label>`;
    }
    return html`<label>${spec.label}
      <input type="number" min=${spec.min} max=${spec.max} value=${value}
        onInput=${(e) => onChange(e.target.value)} /></label>`;
  }

  function GameCard({ game, wheels, seed, onStart }) {
    const specs = (GAMES[game.name] || {}).options || [];
    const [values, setValues] = useState(Object.fromEntries(specs.map((s) => [s.key, s.value])));
    function start() {
      const options = {};
      for (const s of specs) {
        const v = values[s.key];
        if (v === "" || v === undefined) continue;
        options[s.key] = s.type === "number" ? parseInt(v, 10) : v;
      }
      const n = seed.trim() === "" ? null : parseInt(seed, 10);
      onStart({ game: game.name, wheels, seed: Number.isFinite(n) ? n : null, options });
    }
    return html`
      <div class="panel game-card">
        <strong>${game.title}</strong>
        ${specs.map((s) => html`<${Option} key=${s.key} spec=${s} value=${values[s.key]}
          onChange=${(v) => setValues({ ...values, [s.key]: v })} />`)}
        <button class="primary" onClick=${start}>Play</button>
      </div>`;
  }

  function Picker({ games, onStart, error }) {
    const [wheels, setWheels] = useState(false);
    const [seed, setSeed] = useState("");
    return html`
      <h1>Edge Engine</h1>
      <p class="muted">Practise probability, bet sizing and game theory. Every answer is checked
        against an exact engine. More games get a page here milestone by milestone; all of them
        already play in the terminal (<code>edge-engine play</code>).</p>
      <div class="panel row">
        <label><input type="checkbox" checked=${wheels} onChange=${(e) => setWheels(e.target.checked)} />
          Training wheels (see each answer first; logged separately)</label>
        <label>Seed <input type="number" value=${seed} placeholder="random"
          onInput=${(e) => setSeed(e.target.value)} /></label>
      </div>
      ${error && html`<p class="error" role="alert">${error}</p>`}
      <div class="games">
        ${games.filter((g) => GAMES[g.name]).map((g) => html`
          <${GameCard} key=${g.name} game=${g} wheels=${wheels} seed=${seed} onStart=${onStart} />`)}
      </div>`;
  }

  function Play({ view, batches, revealedIds, onAnswer, onCheck, onQuit, onBack, onAgain }) {
    const game = GAMES[view.game];
    const [pending, setPending] = useState(null); // {key, text, n}: an answer made on the picture
    const cardKey = view.question ? view.question.id + ":" + view.answered : "";
    const onPicture = (text) => setPending((p) => ({ key: cardKey, text, n: (p ? p.n : 0) + 1 }));
    return html`
      <div class="row spread">
        <div>
          <h1>${view.title}</h1>
          <span class="muted">seed ${view.seed} · ${view.answered} answers · ${fmtPoints(view.points)} points</span>
          ${view.wheels && html` <span class="badge">training wheels</span>`}
        </div>
        ${!view.done && html`<button onClick=${onQuit}>Stop</button>`}
      </div>
      <${game.Visual} view=${view} revealedIds=${revealedIds} revealed=${batches.flat()}
        onMove=${onPicture} />
      ${view.done
        ? html`<${Summary} result=${view.result} onBack=${onBack} onAgain=${onAgain} />`
        : html`
          ${game.screen && view.screen && html`<p class="pre">${view.screen}</p>`}
          <${QuestionCard} key=${cardKey} cardKey=${cardKey} view=${view}
            boardAnswers=${!!game.boardAnswers} pending=${pending}
            onAnswer=${onAnswer} onCheck=${onCheck} />`}
      <${Reveals} batches=${batches} />`;
  }

  function App() {
    const [games, setGames] = useState([]);
    const [view, setView] = useState(null);
    const [batches, setBatches] = useState([]); // newest first
    const [error, setError] = useState("");
    const lastStart = useRef(null);

    useEffect(() => {
      api("/api/games").then((d) => setGames(d.games)).catch((e) => setError(e.message));
    }, []);

    async function start(req) {
      setError("");
      try {
        const v = await api("/api/sessions", req);
        lastStart.current = { ...req, seed: null }; // "play again" is a fresh game
        setBatches([]);
        setView(v);
      } catch (e) {
        setError(e.message);
      }
    }

    async function answer(text, seconds) {
      const r = await api(`/api/sessions/${view.id}/answer`, { text, seconds });
      if (r.revealed.length) setBatches((b) => [r.revealed, ...b]);
      setView(r);
    }

    const check = (text) => api(`/api/sessions/${view.id}/check`, { text });

    async function quit() {
      try {
        setView(await api(`/api/sessions/${view.id}/quit`, {}));
      } catch (e) {
        setError(e.message);
      }
    }

    if (!view) return html`<main><${Picker} games=${games} onStart=${start} error=${error} /></main>`;
    const revealedIds = new Set(batches.flat().map((t) => t.question_id));
    return html`<main>
      <${Play} key=${view.id} view=${view} batches=${batches} revealedIds=${revealedIds}
        onAnswer=${answer} onCheck=${check} onQuit=${quit}
        onBack=${() => setView(null)} onAgain=${() => start(lastStart.current)} />
      ${error && html`<p class="error" role="alert">${error}</p>`}
    </main>`;
  }

  ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
})();
