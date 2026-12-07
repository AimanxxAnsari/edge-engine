// Blackjack page: table, count line, strategy chart.
import { html } from "./core.js";
import { PlayingCard, rank } from "./cards.js";
import { ChipStack, Shoe, NetBanner } from "./table.js";

function totalText(hand) {
  if (hand.total === null) return "";
  if (hand.total > 21) return `bust ${hand.total}`;
  return `${hand.soft ? "soft" : "hard"} ${hand.total}`;
}

function HandView({ hand, title, small, dealer }) {
  const flags = [hand.doubled && "doubled", hand.surrendered && "surrendered", hand.split && "split"]
    .filter(Boolean);
  return html`
    <div class=${"bj-hand" + (hand.active ? " active" : "")}>
      <div class="bj-hand-row">
        <div class="bj-cards">
          ${hand.cards.map((c, i) => html`<${PlayingCard} key=${i} card=${c} small=${small}
            delay=${small ? 0 : i * 0.14} flip=${dealer && i === 1} />`)}
        </div>
        ${!small && hand.bet !== undefined && html`<${ChipStack} amount=${hand.bet} label="bet" />`}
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
    <div class="panel felt stage-panel table">
      <${NetBanner} net=${v.net} unit=" units" />
      <div class="row spread">
        <h2>${v.stage === "done" ? "All hands played" : `Hand ${v.round + 1} of ${v.rounds}`}</h2>
        <span>net ${sign}${v.net} units</span>
        <${Shoe} left=${v.cards_left} />
      </div>
      ${v.shuffled && html`<p>The shoe has been shuffled: the count starts again at 0.</p>`}
      ${v.dealer
        ? html`
          <${HandView} hand=${v.dealer} title="Dealer" dealer=${true} />
          ${v.hands.map((h, i) => html`<${HandView} key=${i} hand=${h} title=${title(i)} />`)}`
        : v.stage === "bet" && html`<p>Count the cards from the last hand, then place your bet.</p>`}
      ${v.log.map((line, i) => html`<p key=${i}>${line}</p>`)}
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
