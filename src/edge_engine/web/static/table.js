// Pieces shared by the card tables: chips, a chip stack, the shoe, and a banner that
// floats up when the net result changes. All numbers come from the server's view.
import { html, useEffect, useRef, useState } from "./core.js";
import { motion, AnimatePresence, play } from "./fx.js";

export function Chip({ value, size = 34 }) {
  return html`<svg class="chip" width=${size} height=${size} viewBox="0 0 40 40" aria-hidden="true">
    <circle cx="20" cy="20" r="18" class="chip-body" />
    <circle cx="20" cy="20" r="18" class="chip-edge" />
    <circle cx="20" cy="20" r="11" class="chip-face" />
    <text x="20" y="21" text-anchor="middle" dominant-baseline="central" class="chip-text">${value}</text>
  </svg>`;
}

// A stack that grows chip by chip: each new chip drops in from above.
export function ChipStack({ amount, label, max = 8 }) {
  const n = Math.max(0, Math.min(max, Math.ceil(amount)));
  return html`<div class="chip-stack" aria-label=${`${label}: ${amount}`}>
    <div class="chips">
      <${AnimatePresence} initial=${false}>
        ${Array.from({ length: n }, (_, i) => html`<${motion.div} key=${i} class="chip-slot" style=${{ bottom: `${i * 5}px` }}
          initial=${{ y: -40, opacity: 0, scale: 1.2 }} animate=${{ y: 0, opacity: 1, scale: 1 }}
          exit=${{ y: -24, opacity: 0 }} transition=${{ type: "spring", stiffness: 520, damping: 26, delay: i * 0.03 }}>
          <${Chip} value=${i === n - 1 ? amount : ""} />
        </${motion.div}>`)}
      </${AnimatePresence}>
    </div>
    <span>${label} ${amount}</span>
  </div>`;
}

// The shoe in the corner of the table, with the cards still in it.
export function Shoe({ left }) {
  return html`<div class="shoe" aria-label=${left === undefined ? "the deck" : `${left} cards left in the shoe`}>
    <div class="shoe-card"></div><div class="shoe-card"></div><div class="shoe-card"></div>
    ${left !== undefined && html`<span>${left}</span>`}
  </div>`;
}

// When the net changes (a hand is settled), float the change up over the table.
export function NetBanner({ net, unit = "" }) {
  const last = useRef(net);
  const [shown, setShown] = useState(null);
  useEffect(() => {
    const change = Math.round((net - last.current) * 1000) / 1000;
    last.current = net;
    if (change === 0) return undefined;
    setShown({ change, key: Date.now() });
    play(change > 0 ? "right" : "wrong");
    const t = setTimeout(() => setShown(null), 1600);
    return () => clearTimeout(t);
  }, [net]);
  return html`<${AnimatePresence}>
    ${shown && html`<${motion.div} key=${shown.key} class=${"net-banner " + (shown.change > 0 ? "up" : "down")}
      initial=${{ opacity: 0, y: 20, scale: 0.8 }} animate=${{ opacity: 1, y: 0, scale: 1 }}
      exit=${{ opacity: 0, y: -30 }} transition=${{ type: "spring", stiffness: 380, damping: 22 }}>
      ${shown.change > 0 ? "+" : ""}${shown.change}${unit}
    </${motion.div}>`}
  </${AnimatePresence}>`;
}
