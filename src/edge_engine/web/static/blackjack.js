// Blackjack page: table, count line, strategy chart.
import { html } from "./core.js";
import { PlayingCard, rank } from "./cards.js";
import { ChipStack, Shoe, NetBanner } from "./table.js";

function totalText(hand) {
  if (hand.total === null) return "";
  if (hand.total > 21) return `bust ${hand.total}`;
  return `${hand.soft ? "soft" : "hard"} ${hand.total}`;
}

// The order cards come out of the shoe at the start of a hand: you, dealer, you, dealer.
// Later cards (hits) come straight away.
const STEP = 0.22;
const dealDelay = (i, dealer) => (i < 2 ? i * 2 * STEP + (dealer ? STEP : 0) : 0.05);

// `deal` changes with each new hand so its cards are dealt again. A player's card is keyed
// by its face too, so the second card of a split hand is dealt in; the dealer's are not,
// so the hole card turns over in place when the server shows it.
function HandView({ hand, title, small, dealer, deal = "", instant = false }) {
  const flags = [hand.doubled && "doubled", hand.surrendered && "surrendered", hand.split && "split"]
    .filter(Boolean);
  const total = totalText(hand);
  const many = hand.cards.length >= (small ? 5 : 4);
  return html`
    <div class=${"bj-hand" + (hand.active ? " active" : "") + (small ? " small" : "")}>
      <div class="bj-hand-row">
        <div class=${"bj-cards" + (many ? " fan" : "") + (hand.cards.length >= 7 ? " crowd" : "")}>
          ${hand.cards.map((c, i) => html`<${PlayingCard} key=${deal + "-" + i + (dealer ? "" : "-" + c)} card=${c} small=${small}
            instant=${instant} delay=${small ? 0 : dealDelay(i, dealer)} />`)}
        </div>
        ${!small && hand.bet !== undefined && html`<${ChipStack} amount=${hand.bet} label="bet" />`}
      </div>
      <div class="bj-label">
        <strong>${title}</strong>
        ${total && html`<span class=${"bj-total" + (hand.total > 21 ? " bust" : "")}>${total}</span>`}
        ${hand.bet !== undefined && html`<span class="bj-meta">bet ${hand.bet}</span>`}
        ${flags.length > 0 && html`<span class="bj-meta">${flags.join(", ")}</span>`}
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
    <details class="panel wheels bj-chart-panel">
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
      <div class="bj-prev">
        <${HandView} hand=${prev.dealer} title="Dealer" small=${true} instant=${true} />
        ${prev.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} small=${true} instant=${true} />`)}
      </div>
      ${prev.log.map((line, i) => html`<p key=${i} class="muted">${line}</p>`)}
    </div>`;
}

// Between hands in count mode the cards to count stay on the felt (they are also in the
// side rail, but on a phone that rail is a tab away). Shown at once: the count is timed.
function LastHandOnFelt({ prev }) {
  const title = (i) => (prev.hands.length > 1 ? `Hand ${i + 1}` : "You");
  return html`<div class="bj-last">
    <div class="bj-dealer"><${HandView} hand=${prev.dealer} title="Dealer" instant=${true} deal=${"p" + prev.hand_no} /></div>
    <div class=${"bj-hands" + (prev.hands.length > 1 ? " multi" : "")}>
      ${prev.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} instant=${true} deal=${"p" + prev.hand_no} />`)}
    </div>
  </div>`;
}

function BlackjackVisual({ view, revealed }) {
  const v = view.visual;
  if (v.mode === "drill") {
    return html`
      <div class="panel felt table tbl-felt bj-drill">
        <h2>${v.cards.length ? `Count drill: cards ${v.first}-${v.last} of ${v.total}` : "Drill finished"}</h2>
        <div class="bj-cards">
          ${v.cards.map((c, i) => html`<${PlayingCard} key=${v.first + "-" + i} card=${c} instant=${true} />`)}
        </div>
      </div>`;
  }
  const sign = v.net > 0 ? "+" : "";
  const title = (i) => (v.hands.length > 1 ? `Hand ${i + 1}` : "You");
  const deal = String(v.round);
  return html`
    <div class="panel felt stage-panel table tbl-felt bj-table">
      <${NetBanner} net=${v.net} unit=" units" />
      <div class="tbl-head">
        <h2>${v.stage === "done" ? "All hands played" : `Hand ${v.round + 1} of ${v.rounds}`}</h2>
        <span class=${"tbl-net" + (v.net > 0 ? " up" : v.net < 0 ? " down" : "")}>net ${sign}${v.net} units</span>
        <${Shoe} left=${v.cards_left} />
      </div>
      ${v.shuffled && html`<p class="tbl-note">The shoe has been shuffled: the count starts again at 0.</p>`}
      ${v.dealer
        ? html`
          <div class="bj-dealer"><${HandView} hand=${v.dealer} title="Dealer" dealer=${true} deal=${deal} /></div>
          <div class=${"bj-hands" + (v.hands.length > 1 ? " multi" : "")} data-count=${v.hands.length}>
            ${v.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} deal=${deal} />`)}
          </div>`
        : v.stage === "bet" && html`<p class="tbl-note">Count the cards from the last hand, then place your bet.</p>
          ${v.previous && html`<${LastHandOnFelt} prev=${v.previous} />`}`}
      ${v.log.length > 0 && html`<div class="tbl-log">${v.log.map((line, i) => html`<p key=${i}>${line}</p>`)}</div>`}
      <p class="bj-rules">${v.rules}</p>
    </div>
    ${v.mode === "count" && v.stage === "decide" && html`<${CountHud} round=${v.round} revealed=${revealed} />`}`;
}

// The strategy chart (training wheels) and the last hand sit in the side rail.
function BlackjackSide({ view }) {
  const v = view.visual;
  if (v.mode === "drill") return null;
  return html`${v.chart && html`<${StrategyChart} chart=${v.chart} />`}
    ${v.previous && html`<${PreviousHand} prev=${v.previous} />`}`;
}

// What the shell needs to know about this game (see GAMES in app.js).
export default {
  Visual: BlackjackVisual,
  Side: BlackjackSide,
  screen: false,
  options: [
    { key: "mode", label: "Mode", choices: ["strategy", "count", "drill"], value: "strategy" },
    { key: "hands", label: "Hands", type: "number", min: 1, value: "20" },
    { key: "decks", label: "Decks", type: "number", min: 1, max: 8, value: "6" },
  ],
};
