// Poker page: Kuhn and Leduc tables, Hold'em spots.
import { html } from "./core.js";
import { PlayingCard } from "./cards.js";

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

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: PokerVisual,
  screen: false,
  options: [
    { key: "mode", label: "Mode", choices: ["kuhn", "leduc", "spots"], value: "kuhn" },
    { key: "bot", label: "Bot", choices: ["cfr", "station", "maniac"], value: "cfr" },
    { key: "hands", label: "Hands", type: "number", min: 1, value: "20" },
  ],
};
