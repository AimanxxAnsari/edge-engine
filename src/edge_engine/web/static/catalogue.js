// What the start page says about each game: its shelf, one line on what it trains, and
// a small line-drawn emblem in the accent colour.
import { html } from "./core.js";

const stroke = { fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" };

const ICONS = {
  dice: html`<g ...${stroke}><rect x="5" y="9" width="18" height="18" rx="3" /><rect x="19" y="15" width="16" height="16" rx="3" transform="rotate(12 27 23)" /></g>
    <circle cx="10" cy="14" r="1.6" fill="currentColor" /><circle cx="18" cy="22" r="1.6" fill="currentColor" /><circle cx="27" cy="23" r="1.6" fill="currentColor" />`,
  chess: html`<g ...${stroke}><path d="M14 34h14M15 30h12l-2-8h-8z" /><path d="M17 22c-3-3-3-8 1-11l3-3 1 4c3 1 5 4 4 8" /></g><circle cx="20" cy="14" r="1.2" fill="currentColor" />`,
  blackjack: html`<g ...${stroke}><rect x="7" y="8" width="16" height="23" rx="2.5" transform="rotate(-10 15 19)" /><rect x="17" y="9" width="16" height="23" rx="2.5" transform="rotate(8 25 20)" /></g>
    <text x="25" y="25" font-size="9" font-weight="700" fill="currentColor" text-anchor="middle">21</text>`,
  backgammon: html`<g ...${stroke}><path d="M5 7l5 14 5-14M15 7l5 14 5-14M25 7l5 14 5-14" /><circle cx="12" cy="30" r="3.5" /><circle cx="20" cy="30" r="3.5" /><circle cx="28" cy="30" r="3.5" /></g>`,
  poker: html`<g ...${stroke}><circle cx="20" cy="20" r="13" /><circle cx="20" cy="20" r="7" /><path d="M20 7v4M20 29v4M7 20h4M29 20h4" /></g>`,
  market: html`<g ...${stroke}><path d="M6 32V8M6 32h28" /><path d="M10 26l6-7 5 4 9-11" /><path d="M24 12h6v6" /></g>`,
  kelly: html`<g ...${stroke}><circle cx="15" cy="17" r="9" /><path d="M24 30c5-3 9-9 10-16" /><path d="M30 13l4 1 1-4" /></g>
    <text x="15" y="21" font-size="10" font-weight="700" fill="currentColor" text-anchor="middle">H</text>`,
  mental: html`<g ...${stroke}><circle cx="20" cy="21" r="12" /><path d="M20 21V14M20 21l5 3M17 6h6" /></g>`,
};

export function Emblem({ name, size = 40 }) {
  return html`<svg class="emblem" width=${size} height=${size} viewBox="0 0 40 40" aria-hidden="true">
    ${ICONS[name] || ICONS.dice}</svg>`;
}

export const TEACHES = {
  dice: "Count outcomes and price a two-dice bet.",
  chess: "Find the best move against an engine, and drill board vision.",
  blackjack: "Play perfect basic strategy and keep the Hi-Lo count.",
  backgammon: "Choose the best play, count shots, take or pass the cube.",
  poker: "Play equilibrium Kuhn and Leduc, and price Hold'em spots.",
  market: "Quote a two-sided market against traders who know more.",
  kelly: "Size bets on a biased coin and see why Kelly grows fastest.",
  mental: "Arithmetic, odds and percentages against the clock.",
};

export const SHELVES = [
  { title: "Probability and sizing", games: ["dice", "kelly", "market", "mental"] },
  { title: "Games of skill", games: ["chess", "backgammon", "blackjack", "poker"] },
];

// The wordmark: a price line stepping up past a level, the edge.
export function Wordmark() {
  return html`<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
    <rect x="1" y="1" width="24" height="24" rx="5" fill="var(--accent)" />
    <path d="M5 18h5l3-6 3 3 5-9" fill="none" stroke="var(--accent-ink)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>`;
}
