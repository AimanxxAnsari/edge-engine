// Poker page: Kuhn and Leduc tables, Hold'em spots.
import { html } from "./core.js";
import { PlayingCard } from "./cards.js";
import { ChipStack, NetBanner } from "./table.js";

const pct = (x) => `${(100 * x).toFixed(1)}%`;
const signed = (x) => `${x > 0 ? "+" : ""}${x.toFixed(3)}`;

// The log (the bot's last action) sits under the heading, so on a phone it stays in view
// above the answer sheet.
function PokerTable({ v }) {
  const bot = { cfr: "equilibrium (CFR)", station: "calling station", maniac: "maniac" }[v.bot];
  return html`
    <div class="panel felt stage-panel table tbl-felt pk-table">
      <${NetBanner} net=${v.net} unit=" chips" />
      <div class="tbl-head">
        <h2>${v.mode === "kuhn" ? "Kuhn" : "Leduc"} hand ${v.hand + 1} of ${v.hands}</h2>
        <span class=${"tbl-net" + (v.net > 0 ? " up" : v.net < 0 ? " down" : "")}>net ${v.net > 0 ? "+" : ""}${v.net} chips</span>
        <span class="tbl-bot">bot: ${bot}</span>
      </div>
      ${v.log.length > 0 && html`<div class="tbl-log">${v.log.map((line, i) => html`<p key=${i}>${line}</p>`)}</div>`}
      <div class="pk-oval">
        <div class="pk-seat-row bot">
          <div class="pk-seat"><${PlayingCard} key=${"bot" + v.hand} card=${null} /><span class="pk-name">Bot</span></div>
          <${ChipStack} amount=${v.paid.bot} label="in" tone="in" />
        </div>
        <div class="pk-middle">
          ${v.mode === "leduc" && html`<div class="pk-seat">
            ${v.public
              ? html`<${PlayingCard} key=${"pub" + v.hand} card=${v.public} flip=${true} />`
              : html`<div class="pk-empty">public card after round 1</div>`}
            <span class="pk-name">Public</span></div>`}
          <div class="pk-pot"><${ChipStack} amount=${v.pot} label="pot" max=${10} tone="pot" /></div>
        </div>
        <div class="pk-seat-row you">
          <div class="pk-seat"><${PlayingCard} key=${"you" + v.hand} card=${v.you} delay=${0.2} /><span class="pk-name">You · act ${v.seat}</span></div>
          <${ChipStack} amount=${v.paid.you} label="in" tone="in" />
        </div>
      </div>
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
  const row = (cards, start = 0) => cards.map((c, i) => html`<${PlayingCard} key=${c} card=${c} delay=${(start + i) * 0.1} />`);
  return html`
    <div class="panel felt table tbl-felt pk-spots">
      <div class="tbl-head">
        <h2>Spot ${v.spot + 1} of ${v.spots}: ${v.board.length === 3 ? "flop" : "turn"}</h2>
        <span class="tbl-bot">pot ${v.pot} · villain all in for ${v.bet}</span>
      </div>
      <div class="pk-row pk-villain">
        <div class="pk-seat"><div class="bj-cards">${row(v.villain)}</div><span class="pk-name">Villain (shown)</span></div>
      </div>
      <div class="pk-row pk-board"><div class="pk-seat"><div class="bj-cards">${row(v.board, 2)}</div><span class="pk-name">Board</span></div></div>
      <div class="pk-row pk-you"><div class="pk-seat"><div class="bj-cards">${row(v.you, 6)}</div><span class="pk-name">You</span></div></div>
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
  return html`${!v.done && html`<${PokerTable} v=${v} />`}`;
}

// Your last decision's EVs and mix, and the last hand, sit in the side rail.
function PokerSide({ view }) {
  const v = view.visual;
  if (v.mode === "spots") return null;
  return html`${v.last_decision && html`<${DecisionBars} d=${v.last_decision} />`}
    ${v.previous && html`<${PokerPrevious} p=${v.previous} />`}`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: PokerVisual,
  Side: PokerSide,
  screen: false,
  options: [
    { key: "mode", label: "Mode", choices: ["kuhn", "leduc", "spots"], value: "kuhn" },
    { key: "bot", label: "Bot", choices: ["cfr", "station", "maniac"], value: "cfr" },
    { key: "hands", label: "Hands", type: "number", min: 1, value: "20" },
  ],
};
