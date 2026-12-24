// Playing cards, shared by blackjack and poker.
import { html } from "./core.js";
import { motion, motionAllowed } from "./fx.js";

export const rank = (c) => (c === "T" ? "10" : c);

// Blackjack and Kuhn cards are ranks only (those engines have no suits); Hold'em cards
// such as 'As' carry a suit.
const SUITS = { s: "\u2660", h: "\u2665", d: "\u2666", c: "\u2663" };
const SUIT_NAMES = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" };

// How a card arrives. Dealt cards fly in from the shoe at the top right and turn face up
// on the way; `flip` cards (a public card) appear where they lie and turn over there.
// Small cards (side panels, the market items) fade in and turn over where they lie,
// because those panels do not clip and a card in flight would push the page sideways.
function entrance({ small, flip, delay, instant }) {
  if (instant) return { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.12 } };
  if (small) {
    return { initial: { opacity: 0, y: -6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.22, delay } };
  }
  if (flip) {
    return { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.2, delay } };
  }
  return {
    initial: { x: 150, y: -110, rotate: 18, opacity: 0, scale: 0.9 },
    animate: { x: 0, y: 0, rotate: 0, opacity: 1, scale: 1 },
    transition: { type: "spring", stiffness: 240, damping: 24, mass: 0.9, delay },
  };
}

function Face({ card, small }) {
  const suit = card.length === 2 && SUITS[card[1]] ? card[1] : null;
  const r = rank(card[0]);
  const glyph = suit ? SUITS[suit] + "\uFE0E" : "";
  const red = suit === "h" || suit === "d" ? " red" : "";
  const label = "card " + r + (suit ? " of " + SUIT_NAMES[suit] : "");
  // Small cards drop the bottom corner and grow what is left, so they stay readable at
  // about 40px: a rank-only card is one big rank at the left (still seen when cards overlap), a suited card a big corner and suit.
  let marks;
  if (small && !suit) {
    marks = html`<text x="7" y="40" class="card-rank huge">${r}</text>`;
  } else if (small) {
    marks = html`<text x="6" y="26" class="card-rank big">${r}</text>
      <text x="6" y="48" class="card-suit big">${glyph}</text>
      <text x="44" y="68" class="card-centre" text-anchor="middle" dominant-baseline="central">${glyph}</text>`;
  } else {
    const corner = html`<text x="6" y="19" class="card-rank">${r}</text>
      ${suit && html`<text x="6.5" y="33" class="card-suit">${glyph}</text>`}`;
    marks = html`${corner}<g transform="rotate(180 32 45)">${corner}</g>
      <text x="32" y="47" class=${"card-centre" + (suit ? "" : " rank-only")} text-anchor="middle"
        dominant-baseline="central">${suit ? glyph : r}</text>`;
  }
  return html`<svg class=${"card card-front" + red} viewBox="0 0 64 90" role="img" aria-label=${label}>
    <rect x="1" y="1" width="62" height="88" rx="7" class="card-face" />
    <rect x="3.5" y="3.5" width="57" height="83" rx="5" class="card-inset" />
    ${marks}
  </svg>`;
}

function Back() {
  return html`<svg class="card card-back-face" viewBox="0 0 64 90" aria-hidden="true">
    <rect x="1" y="1" width="62" height="88" rx="7" class="card-back" />
    <rect x="6" y="6" width="52" height="78" rx="4" class="card-back-inner" />
    <path d="M32 22 L46 45 L32 68 L18 45 Z" class="card-back-mark" />
    <path d="M32 33 L39 45 L32 57 L25 45 Z" class="card-back-mark inner" />
  </svg>`;
}

// A card is a front and a back on a turning plate. The plate rests face down for a hidden
// card (`card` null) and face up otherwise, so when the server reveals a hidden card (the
// dealer's hole card) the same card turns over in place. Keep the key stable across the
// reveal for that to happen; change it to deal a fresh card.
// `instant`: the card is there at once, face up, with only a short fade. For cards you
// are timed on (the count drill, the last hand you are counting), where a deal or a
// turn would eat into the clock.
export function PlayingCard({ card, small, delay = 0, flip = false, instant = false }) {
  const down = card === null;
  // Motion off (the toggle or the system setting): cards are simply there, with no
  // staggered fade either, so nothing waits on a delay.
  if (!motionAllowed()) {
    return html`
      <div class=${"card-wrap" + (small ? " small" : "")} role=${down ? "img" : undefined}
        aria-label=${down ? "face-down card" : undefined}>
        <div class=${"card-plate" + (down ? " down" : "")}>
          ${!down ? html`<${Face} card=${card} small=${small} />` : html`<div class="card card-front blank"></div>`}
          <${Back} />
        </div>
      </div>`;
  }
  return html`
    <${motion.div} class=${"card-wrap" + (small ? " small" : "")} ...${entrance({ small, flip, delay, instant })}
      role=${down ? "img" : undefined} aria-label=${down ? "face-down card" : undefined}>
      <${motion.div} class="card-plate" initial=${{ rotateY: instant && !down ? 0 : 180 }}
        animate=${{ rotateY: down ? 180 : 0 }}
        transition=${{ duration: 0.45, ease: [0.3, 0.7, 0.4, 1], delay: small ? 0 : delay + (flip ? 0.05 : 0.12) }}>
        ${!down ? html`<${Face} card=${card} small=${small} />` : html`<div class="card card-front blank"></div>`}
        <${Back} />
      </${motion.div}>
    </${motion.div}>`;
}
