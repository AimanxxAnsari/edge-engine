// Playing cards, shared by blackjack and poker.
import { html } from "./core.js";

export const rank = (c) => (c === "T" ? "10" : c);

// Blackjack and Kuhn cards are ranks only (those engines have no suits); Hold'em cards
// such as 'As' carry a suit.
const SUITS = { s: "\u2660", h: "\u2665", d: "\u2666", c: "\u2663" };

export function PlayingCard({ card, small }) {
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
