// Effects for the HUD: settings (theme, sound, motion), sounds made with Web Audio,
// particle bursts, the wrong-answer shake, numbers that count up, and the session rank.
// Framer Motion and canvas-confetti ship with the app (index.html); if either is
// missing, everything here degrades to plain, still elements and the games still work.
import { html, useState, useEffect, useRef } from "./core.js";

const M = window.Motion || null;
const plain = new Proxy({}, { get: (_, tag) => tag });
export const motion = M ? M.motion : plain;
export const AnimatePresence = M ? M.AnimatePresence : ({ children }) => children;
export const MotionConfig = M ? M.MotionConfig : ({ children }) => children;

// --- motion tokens ------------------------------------------------------------------------
// One place for how things move, so screens, tiles and sheets feel like one system. The
// CSS durations (--dur-*) in style.css match these. Springs settle fast and overshoot a
// little; nothing here ever waits for an animation before accepting input.
export const MOTION = {
  fast: 0.12, // presses, toggles
  base: 0.22, // panels, reveals
  slow: 0.4, // screen changes, the featured tile
  ease: [0.2, 0.8, 0.2, 1], // a quick start and a soft landing
  spring: { type: "spring", stiffness: 420, damping: 34, mass: 0.9 }, // screens, sheets
  springSoft: { type: "spring", stiffness: 260, damping: 26 }, // tiles arriving
  springPop: { type: "spring", stiffness: 500, damping: 22 }, // badges, the streak pill
  stagger: 0.035, // between tiles in a shelf
};

// --- settings ---------------------------------------------------------------------------

const KEYS = { theme: "ee-theme", sound: "ee-sound", motion: "ee-motion" };

function read(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch (e) {
    return fallback; // storage blocked: use the default for this visit
  }
}
function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    /* storage blocked: the choice lasts until the page closes */
  }
}

const systemDark = () => window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches;
const systemCalm = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

const settings = {
  theme: read(KEYS.theme, "system"), // "system", "light" or "dark"
  sound: read(KEYS.sound, "off") === "on",
  motion: read(KEYS.motion, "on") !== "off",
};
const listeners = new Set();

// The browser bar and phone status bar colour for each theme: the desk bar's colour.
// theme-boot.js uses the same two values before the first paint.
const THEME_COLOR = { light: "#fbfcfd", dark: "#19212c" };

function applyToPage() {
  const root = document.documentElement;
  if (settings.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  if (settings.motion) delete root.dataset.motion;
  else root.dataset.motion = "off";
  // Each meta keeps its own media query; a forced theme sets both to the same colour.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const own = (m.media || "").includes("dark") ? "dark" : "light";
    m.content = THEME_COLOR[settings.theme === "system" ? own : settings.theme];
  });
}

function change(patch) {
  Object.assign(settings, patch);
  write(KEYS.theme, settings.theme);
  write(KEYS.sound, settings.sound ? "on" : "off");
  write(KEYS.motion, settings.motion ? "on" : "off");
  applyToPage();
  listeners.forEach((fn) => fn({ ...settings }));
}

export const motionAllowed = () => settings.motion && !systemCalm();
export const isDark = () => (settings.theme === "system" ? systemDark() : settings.theme === "dark");

// Switch theme with the new one growing as a circle out of the button that was pressed.
// The centre comes from the button's box, not the click point, so a keyboard press (which
// reports 0, 0) still starts at the button. Browsers without view transitions, and anyone
// with motion off, get an instant switch. The circle is a Web Animation on the transition's
// pseudo element, so the page's style-src 'self' policy is never asked for an inline style.
function switchTheme(e) {
  const next = { theme: isDark() ? "light" : "dark" };
  const el = e && e.currentTarget;
  if (!el || !el.getBoundingClientRect || !document.startViewTransition || !motionAllowed()) {
    change(next);
    return;
  }
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  // flushSync lets React swap the sun and moon icons inside the new snapshot too.
  const flush = window.ReactDOM && ReactDOM.flushSync ? ReactDOM.flushSync : (fn) => fn();
  const t = document.startViewTransition(() => flush(() => change(next)));
  t.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => { /* skipped (another switch began): the theme has still changed */ });
}

export function useSettings() {
  const [s, setS] = useState({ ...settings });
  useEffect(() => {
    listeners.add(setS);
    return () => listeners.delete(setS);
  }, []);
  return {
    ...s,
    dark: s.theme === "system" ? systemDark() : s.theme === "dark",
    toggleTheme: switchTheme,
    toggleSound: () => {
      change({ sound: !settings.sound });
      if (settings.sound) play("right"); // a sample, and it unlocks audio on this click
    },
    toggleMotion: () => change({ motion: !settings.motion }),
  };
}

// --- sound: short synthesised tones, so there are no audio files ---------------------------

let ctx = null;
function audio() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone(freq, seconds, { type = "sine", gain = 0.07, delay = 0, slideTo = null } = {}) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const osc = a.createOscillator();
  const amp = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + seconds);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
  osc.connect(amp).connect(a.destination);
  osc.start(t0);
  osc.stop(t0 + seconds + 0.02);
}

const SOUNDS = {
  click: () => tone(1200, 0.04, { type: "square", gain: 0.025 }),
  start: () => { tone(392, 0.09, { type: "triangle" }); tone(587, 0.14, { type: "triangle", delay: 0.08 }); },
  right: () => { tone(660, 0.08); tone(990, 0.14, { delay: 0.07 }); },
  wrong: () => tone(196, 0.22, { type: "sawtooth", gain: 0.04, slideTo: 120 }),
  finish: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, { type: "triangle", delay: i * 0.09 })),
};

export function play(name) {
  if (settings.sound && SOUNDS[name]) SOUNDS[name]();
}

// --- particles --------------------------------------------------------------------------------

let fire = null;
function cannon() {
  if (fire || !window.confetti) return fire;
  // Our own canvas and no worker: the default instance uses a blob worker, which the
  // page's security policy (rightly) refuses.
  const canvas = document.createElement("canvas");
  canvas.className = "fx-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  fire = window.confetti.create(canvas, { resize: true, useWorker: false });
  return fire;
}

const COLOURS = ["#f2a93b", "#5cc8db", "#4cc38a", "#ffd78a"];

export function burst(el) {
  const f = cannon();
  if (!f || !el || !motionAllowed()) return;
  const r = el.getBoundingClientRect();
  f({
    particleCount: 28,
    spread: 60,
    startVelocity: 24,
    ticks: 70,
    scalar: 0.7,
    gravity: 0.9,
    colors: COLOURS,
    origin: { x: (r.left + 28) / innerWidth, y: (r.top + 18) / innerHeight },
  });
}

export function celebrate(letter) {
  const f = cannon();
  if (!f || !motionAllowed()) return;
  const n = { S: 160, A: 110, B: 60 }[letter] || 0;
  if (!n) return;
  f({ particleCount: n, spread: 90, startVelocity: 42, origin: { x: 0.5, y: 0.35 }, colors: COLOURS });
  if (letter === "S") {
    setTimeout(() => f({ particleCount: 60, angle: 60, spread: 60, origin: { x: 0, y: 0.6 }, colors: COLOURS }), 180);
    setTimeout(() => f({ particleCount: 60, angle: 120, spread: 60, origin: { x: 1, y: 0.6 }, colors: COLOURS }), 260);
  }
}

// --- feedback on a fresh answer -----------------------------------------------------------------

const seen = new Set();

// Glow, burst and chime for a right answer; red flash, shake and buzz for a wrong one.
// `stamp` is unique per answer, so each fires once, however often the panel re-renders.
export function useFeedback(ref, stamp, correct) {
  useEffect(() => {
    if (stamp === undefined || seen.has(stamp)) return;
    seen.add(stamp);
    const el = ref.current;
    if (!el || correct === null || correct === undefined) return;
    if (correct) {
      play("right");
      el.classList.add("flash-good");
      burst(el);
    } else {
      play("wrong");
      el.classList.add("flash-bad");
      if (M && motionAllowed()) M.animate(el, { x: [0, -8, 8, -5, 5, 0] }, { duration: 0.32 });
    }
  }, [stamp]);
}

// --- numbers that count up ----------------------------------------------------------------------

export function Ticker({ value, format = String }) {
  const ref = useRef(null);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (!M || !motionAllowed() || from === value || !ref.current) return undefined;
    const run = M.animate(from, value, {
      duration: 0.5,
      ease: "easeOut",
      onUpdate: (v) => { if (ref.current) ref.current.textContent = format(v); },
    });
    return () => run.stop();
  }, [value]);
  return html`<strong ref=${ref}>${format(value)}</strong>`;
}

// --- the session rank, from the real score ----------------------------------------------------

export const RANKS = [
  { letter: "S", min: 0.9, label: "Flawless" },
  { letter: "A", min: 0.75, label: "Sharp" },
  { letter: "B", min: 0.6, label: "Solid" },
  { letter: "C", min: 0.4, label: "Getting there" },
  { letter: "D", min: 0, label: "Keep practising" },
];

// Points per answer decides the rank: the same number the summary prints, nothing extra.
export function rankOf(points, answers) {
  const share = answers ? points / answers : 0;
  return { ...RANKS.find((r) => share >= r.min - 1e-9), share };
}

