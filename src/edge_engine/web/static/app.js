// Edge Engine web app. React with htm (JSX-like tagged templates), no build step.
// Every number shown here comes from the server; the page only draws and asks.
// Each game's picture lives in its own module; this file is the shared shell.
import { ready, html, useState, useEffect, useRef, api, shortPrompt, fmtPoints, useMedia, PHONE, TOUCH } from "./core.js";
import dice from "./dice.js";
import chess from "./chess.js";
import blackjack from "./blackjack.js";
import backgammon from "./backgammon.js";
import poker from "./poker.js";
import market from "./market.js";
import kelly from "./kelly.js";
import mental from "./mental.js";
import { Emblem, TEACHES, SHELVES, Wordmark } from "./catalogue.js";
import { motion, AnimatePresence, MotionConfig, MOTION, useSettings, useFeedback, Ticker, play, celebrate, rankOf, RANKS, tiltHandlers, motionAllowed } from "./fx.js";

// A game without an entry has no web page yet (D-042). `screen`: also show the game's
// terminal text (chess draws its own board instead). `boardAnswers`: decisions are made
// by clicking the picture, with a text box as the fallback. `foldSheet`: on phones the
// answer sheet starts folded because the picture has its own answer controls.
const GAMES = { dice, chess, blackjack, backgammon, poker, market, kelly, mental };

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
      <button key=${c} data-choice=${String(c).trim().split(/\s+/)[0].toLowerCase()}
        disabled=${busy} onClick=${() => onSubmit(c)}>
        ${c}${keyFor[c] ? html` <kbd>${keyFor[c]}</kbd>` : ""}</button>`)}
  </div>`;
}

// Typing helpers for every answer box: no autocorrect or capitals, and a Go key.
const TYPING = { autoComplete: "off", autoCorrect: "off", autoCapitalize: "off", spellCheck: false, enterKeyHint: "go" };

function AnswerInput({ q, value, setValue, onSubmit, busy, boardAnswers, touch }) {
  const submit = (e) => { e.preventDefault(); onSubmit(value); };
  // On a phone the keyboard would cover the board the moment a question appears, so the
  // box waits for a tap there; with a real keyboard it takes focus straight away.
  const focus = !touch;
  if (q.kind === "decision" && (!boardAnswers || q.choices.length <= 6)) {
    return html`<${ChoiceButtons} q=${q} busy=${busy} onSubmit=${onSubmit} />`;
  }
  if (q.kind === "interval") {
    const [lo, hi] = value.split(" ");
    const set = (a, b) => setValue(`${a ?? ""} ${b ?? ""}`);
    return html`<form class="row answer-form" onSubmit=${submit}>
      <input type="text" inputMode="decimal" ...${TYPING} aria-label="low" placeholder="low" value=${lo || ""} autoFocus=${focus}
        onInput=${(e) => set(e.target.value, hi)} />
      <input type="text" inputMode="decimal" ...${TYPING} aria-label="high" placeholder="high" value=${hi || ""}
        onInput=${(e) => set(lo, e.target.value)} />
      <button class="primary" disabled=${busy}>Answer</button>
    </form>`;
  }
  const slider = q.kind === "probability" && html`
    <input type="range" min="0" max="1" step="0.01" aria-label="probability"
      value=${Number.isFinite(parseFloat(value)) ? parseFloat(value) : 0.5}
      onInput=${(e) => setValue(e.target.value)} />`;
  const placeholder = q.kind === "decision" ? (touch ? "tap the board, or type a move" : "click the board, or type a move") : q.hint;
  const listId = q.kind === "decision" ? "choices-" + q.id : undefined;
  // Numbers get the number pad. Its iOS version has no minus key, so touch screens get
  // one beside the box (some answers, such as a percentage fall, are negative). A
  // fraction or a percent sign still works from a full keyboard; a decimal always does.
  const numeric = q.kind !== "decision";
  const signed = numeric && q.kind !== "probability"; // a probability is never negative
  const flipSign = () => setValue(value.startsWith("-") ? value.slice(1) : "-" + value);
  return html`<form class="row answer-form" onSubmit=${submit}>
    ${slider}
    <input type="text" inputMode=${numeric ? "decimal" : "text"} ...${TYPING} aria-label="answer"
      placeholder=${placeholder} value=${value} list=${listId}
      autoFocus=${focus && q.kind !== "decision"} onInput=${(e) => setValue(e.target.value)} />
    ${signed && touch && html`<button type="button" class="key-sign" aria-label="Change the sign"
      onClick=${flipSign}>+/-</button>`}
    ${listId && html`<datalist id=${listId}>${q.choices.map((c) => html`<option key=${c} value=${c} />`)}</datalist>`}
    <button class="primary" disabled=${busy}>Answer</button>
  </form>`;
}

// The latest result, inside the phone sheet: the reveals panel sits below the game there,
// so this line is where you see Right or Wrong the moment you answer. Tapping it scrolls
// to the full explanation. Everything in it is what the server returned.
function SheetLast({ batch, onWhy }) {
  const ref = useRef(null);
  const scored = batch.filter((t) => t.score.correct === true || t.score.correct === false);
  const right = scored.filter((t) => t.score.correct).length;
  const correct = scored.length ? right === scored.length : null;
  useFeedback(ref, batch[0]._stamp, correct);
  const points = batch.reduce((n, t) => n + t.score.points, 0);
  const verdict = batch.length > 1
    ? `${batch.length} revealed${scored.length ? `, ${right} right` : ""}`
    : correct === null ? "Revealed" : correct ? "Right" : "Wrong";
  const cls = correct === true ? "right" : correct === false ? "wrong" : "";
  return html`<button type="button" ref=${ref} class=${"sheet-last " + cls} onClick=${onWhy}>
    <span class="verdict">${verdict}</span>
    <span>${fmtPoints(points)} points</span>
    <span class="why">See why</span>
  </button>`;
}

function QuestionCard({ view, cardKey, boardAnswers, foldSheet = false, pending, onAnswer, onCheck, onUndo, cls = "", phone = false, touch = false, last = null, onWhy = null }) {
  const q = view.question;
  // Games with their own answer controls (market ladder, Kelly bet slip) start with the
  // phone sheet folded, so it does not cover those controls; the grip still opens it.
  const [collapsed, setCollapsed] = useState(phone && foldSheet);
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
    <div class=${"panel " + cls + (phone && collapsed ? " collapsed" : "")}>
      ${phone && html`<button type="button" class="sheet-grip" aria-expanded=${!collapsed}
        aria-label=${collapsed ? "Show the answer box" : "Fold the answer box to see more of the game"}
        onClick=${() => setCollapsed(!collapsed)}><span /></button>`}
      ${phone && last && html`<${SheetLast} batch=${last} onWhy=${onWhy} />`}
      <div class="row spread">
        <span class="badge">${q.category.replace(/-/g, " ")}</span>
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
            busy=${busy} boardAnswers=${boardAnswers} touch=${touch} />`}
      ${busy && !check && html`<p class="muted">Thinking...</p>`}
      ${!check && (q.skippable || onUndo) && html`<div class="row card-extras">
        ${q.skippable && html`<button class="quiet" disabled=${busy} onClick=${() => send("skip")}>Skip</button>`}
        ${onUndo && html`<button class="quiet" disabled=${busy} onClick=${onUndo}
          title="Take back your last move and the reply. It still counts in your score.">Take back</button>`}
      </div>`}
      ${error && html`<p class="error" role="alert">${error}</p>`}
    </div>`;
}

// --- reveals and the end of a game ----------------------------------------------------

function Reveal({ turn }) {
  const right = turn.score.correct;
  const cls = right === true ? "right" : right === false ? "wrong" : "";
  const prompt = shortPrompt(turn.prompt);
  const ref = useRef(null);
  useFeedback(ref, turn._stamp, right);
  return html`
    <${motion.div} ref=${ref} class=${"reveal " + cls} initial=${{ opacity: 0, x: 14 }}
      animate=${{ opacity: 1, x: 0 }} transition=${{ duration: 0.22, ease: "easeOut" }}>
      <p>${right !== null && html`<span class="verdict">${right ? "Right" : "Wrong"}</span>`}<strong>${prompt}</strong></p>
      <p>You: ${turn.answer} · ${turn.kind === "decision" ? "Best" : "Truth"}: ${turn.truth} · Points: ${fmtPoints(turn.score.points)}
        ${turn.kind === "speed" ? ` · ${turn.seconds} s` : ""}</p>
      <p class="muted">${turn.explanation}</p>
      ${turn.tip && html`<p class="muted">Tip: ${turn.tip}</p>`}
    </${motion.div}>`;
}

function Reveals({ batches }) {
  if (!batches.length) return null;
  const [latest, ...earlier] = batches;
  return html`
    <div class="panel">
      <h2>Just revealed</h2>
      ${latest.map((t) => html`<${Reveal} key=${t._stamp} turn=${t} />`)}
      ${earlier.length > 0 && html`
        <details>
          <summary class="muted">Earlier answers (${earlier.flat().length})</summary>
          ${earlier.flat().map((t) => html`<${Reveal} key=${t._stamp} turn=${t} />`)}
        </details>`}
    </div>`;
}

function Summary({ result, onBack, onAgain, showText = true, showRank = true }) {
  const rank = rankOf(result.points, result.answers);
  useEffect(() => {
    if (!result.completed || !result.answers || !showRank) return;
    play("finish");
    celebrate(rank.letter);
  }, []);
  return html`
    <div class="panel">
      ${result.answers > 0 && showRank && html`<div class="rank-card">
        <${motion.div} class="rank" aria-label=${`rank ${rank.letter}`}
          initial=${{ scale: 2.2, opacity: 0, rotate: -8 }} animate=${{ scale: 1, opacity: 1, rotate: 0 }}
          transition=${{ type: "spring", stiffness: 320, damping: 18 }}>${rank.letter}</${motion.div}>
        <h2>${result.completed ? rank.label : "Session stopped early"}</h2>
        <p>${result.answers} answers, ${fmtPoints(result.points)} points out of ${result.answers} (${Math.round(100 * rank.share)}% of the possible points).</p>
        <p class="rank-scale">Rank from points per answer: ${RANKS.map((r) => `${r.letter} ${Math.round(100 * r.min)}%+`).slice(0, 4).join(", ")}.</p>
      </div>`}
      ${(!result.answers || !showRank) && html`<h2>${result.completed ? "Session finished" : "Session stopped early"}</h2>
        ${!showRank && html`<p>${result.answers} answers, ${fmtPoints(result.points)} points out of ${result.answers}.</p>`}`}
      ${showText && result.summary && html`<p class="muted pre">${result.summary}</p>`}
      <div class="row summary-actions">
        <button class="primary" onClick=${onAgain}>Play again</button>
        <button onClick=${onBack}>All games</button>
      </div>
    </div>`;
}

// --- screens ---------------------------------------------------------------------------

function Option({ spec, value, onChange }) {
  if (spec.type === "bool") {
    return html`<label><input type="checkbox" checked=${value} onChange=${(e) => onChange(e.target.checked)} />
      ${spec.label}</label>`;
  }
  if (spec.type === "multi") {
    const toggle = (c) => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
    return html`<fieldset class="multi"><legend>${spec.label}</legend>
      ${spec.choices.map((c) => html`<label key=${c}>
        <input type="checkbox" checked=${value.includes(c)} onChange=${() => toggle(c)} />${c}</label>`)}
    </fieldset>`;
  }
  if (spec.choices) {
    return html`<label>${spec.label}
      <select value=${value} onChange=${(e) => onChange(e.target.value)}>
        ${spec.choices.map((c) => html`<option key=${c} value=${c}>${c}</option>`)}
      </select></label>`;
  }
  return html`<label>${spec.label}
    <input type="number" min=${spec.min} max=${spec.max} step=${spec.step || 1} value=${value}
      onInput=${(e) => onChange(e.target.value)} /></label>`;
}

function GameCard({ game, wheels, seed, onStart, index = 0 }) {
  const specs = (GAMES[game.name] || {}).options || [];
  const [values, setValues] = useState(Object.fromEntries(specs.map((s) => [s.key, s.value])));
  const [open, setOpen] = useState(false);
  function start() {
    const options = {};
    for (const s of specs) {
      const v = values[s.key];
      if (v === "" || v === undefined) continue;
      if (s.type === "multi") options[s.key] = v.join(",");
      else if (s.type === "bool") options[s.key] = v;
      else options[s.key] = s.type === "number" ? parseInt(v, 10) : s.type === "float" ? parseFloat(v) : v;
    }
    const n = seed.trim() === "" ? null : parseInt(seed, 10);
    play("start");
    onStart({ game: game.name, wheels, seed: Number.isFinite(n) ? n : null, options });
  }
  // The wrapper arrives with a spring; the tile inside leans toward the pointer and sinks
  // a little when pressed (CSS variables, so the two transforms never fight).
  return html`
    <${motion.div} class="tile" initial=${{ opacity: 0, y: 18 }} animate=${{ opacity: 1, y: 0 }}
      transition=${{ ...MOTION.springSoft, delay: MOTION.stagger * index }}>
      <article class=${"panel game-card" + (open ? " open" : "")} ...${tiltHandlers()}>
        <span class="glare" aria-hidden="true"></span>
        <${Emblem} name=${game.name} />
        <h3>${game.title}</h3>
        <p class="teaches">${TEACHES[game.name] || ""}</p>
        <div class="actions">
          <button class="primary" onClick=${start}>Play<svg class="arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l5 5-5 5" /></svg></button>
          ${specs.length > 0 && html`<button class="quiet" aria-expanded=${open}
            onClick=${() => setOpen(!open)}>${open ? "Hide settings" : "Settings"}</button>`}
        </div>
        <${AnimatePresence} initial=${false}>
          ${open && html`<${motion.div} key="settings" class="settings" initial=${{ opacity: 0, height: 0 }}
            animate=${{ opacity: 1, height: "auto" }} exit=${{ opacity: 0, height: 0 }} transition=${{ duration: MOTION.base, ease: MOTION.ease }}>
            ${specs.map((s) => html`<${Option} key=${s.key} spec=${s} value=${values[s.key]}
              onChange=${(v) => setValues({ ...values, [s.key]: v })} />`)}
          </${motion.div}>`}
        </${AnimatePresence}>
      </article>
    </${motion.div}>`;
}

// The bar across the top of every screen: the wordmark, then the game and its figures.
const ICON = {
  soundOn: html`<path d="M3 7h3l4-3v12l-4-3H3z" fill="currentColor" /><path d="M13 6.5a4 4 0 0 1 0 7M15.5 4a7.5 7.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />`,
  soundOff: html`<path d="M3 7h3l4-3v12l-4-3H3z" fill="currentColor" /><path d="M13 7.5l5 5M18 7.5l-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />`,
  motion: html`<path d="M10 2.5l1.6 4.4L16 8.5l-4.4 1.6L10 14.5l-1.6-4.4L4 8.5l4.4-1.6z" fill="currentColor" /><circle cx="16" cy="15.5" r="1.6" fill="currentColor" />`,
  moon: html`<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z" fill="currentColor" />`,
  more: html`<g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 6h14M3 14h14" /></g><circle cx="7" cy="6" r="2.2" fill="var(--panel)" stroke="currentColor" stroke-width="1.6" /><circle cx="13" cy="14" r="2.2" fill="var(--panel)" stroke="currentColor" stroke-width="1.6" />`,
  sun: html`<circle cx="10" cy="10" r="3.6" fill="currentColor" /><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" /></g>`,
};

// Sound (off by default), motion and the dark mode toggle. All three are remembered.
// On a phone's play screen there is no room for three thumb-sized buttons beside the
// game's figures, so they fold into one button that opens a small menu.
function Toggles({ compact = false }) {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === "keydown" ? e.key === "Escape" : !box.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const items = [
    { name: "Sound", label: s.sound ? "Sound on" : "Sound off", on: s.sound, icon: s.sound ? ICON.soundOn : ICON.soundOff, flip: s.toggleSound },
    { name: "Animations", label: s.motion ? "Animations on" : "Animations off", on: s.motion, icon: ICON.motion, flip: s.toggleMotion },
    { name: "Dark mode", label: s.dark ? "Switch to light mode" : "Switch to dark mode", on: s.dark, icon: s.dark ? ICON.sun : ICON.moon, flip: s.toggleTheme },
  ];
  if (!compact) {
    return html`<div class="toggles">
      ${items.map((i) => html`<button key=${i.name} class="icon-btn" aria-label=${i.label} title=${i.label}
        aria-pressed=${i.on} onClick=${i.flip}><svg viewBox="0 0 20 20">${i.icon}</svg></button>`)}
    </div>`;
  }
  return html`<div class="toggles compact" ref=${box}>
    <button class="icon-btn" aria-label="Settings" aria-haspopup="menu" aria-expanded=${open}
      onClick=${() => setOpen(!open)}><svg viewBox="0 0 20 20">${ICON.more}</svg></button>
    <${AnimatePresence}>
      ${open && html`<${motion.div} key="menu" class="menu" role="menu" initial=${{ opacity: 0, y: -6, scale: 0.96 }}
        animate=${{ opacity: 1, y: 0, scale: 1 }} exit=${{ opacity: 0, y: -4, scale: 0.98 }} transition=${MOTION.springPop}>
        ${items.map((i) => html`<button key=${i.name} role="menuitemcheckbox" aria-checked=${i.on} onClick=${i.flip}>
          <svg viewBox="0 0 20 20" aria-hidden="true">${i.icon}</svg><span>${i.name}</span>
          <span class=${"state" + (i.on ? " on" : "")}>${i.on ? "On" : "Off"}</span></button>`)}
      </${motion.div}>`}
    </${AnimatePresence}>
  </div>`;
}

// The bar across the top of every screen: the wordmark, the game, its live figures
// (counting up as they change), a streak of right answers, and the toggles.
function Desk({ onHome, title, figures = [], streak = 0, children }) {
  const phone = useMedia(PHONE);
  return html`<header class=${"desk" + (title ? " has-title" : "")}>
    <button class="wordmark" onClick=${onHome} aria-label="Edge Engine, all games"><${Wordmark} /><span class="wordmark-text">Edge Engine</span></button>
    ${title && html`<span class="desk-title">${title}</span>`}
    <${AnimatePresence}>
      ${streak >= 2 && html`<${motion.span} key=${streak} class="combo" aria-label=${`${streak} right in a row`}
        initial=${{ scale: 1.5, opacity: 0 }} animate=${{ scale: 1, opacity: 1 }} exit=${{ opacity: 0, scale: 0.8 }}
        transition=${MOTION.springPop}>x${streak}<small>streak</small></${motion.span}>`}
    </${AnimatePresence}>
    <div class="desk-right">
      ${figures.length > 0 && html`<div class="figures">
        ${figures.map((f) => html`<div key=${f.label} class="figure"><${Ticker} value=${f.value} format=${f.format} /><span>${f.label}</span></div>`)}
      </div>`}
      ${children}
      <${Toggles} compact=${phone && !!title} />
    </div>
  </header>`;
}

function Featured({ game, wheels, seed, onStart }) {
  const n = seed.trim() === "" ? null : parseInt(seed, 10);
  return html`<${motion.div} class="tile featured-tile" initial=${{ opacity: 0, y: 14, scale: 0.985 }}
    animate=${{ opacity: 1, y: 0, scale: 1 }} transition=${MOTION.springSoft}>
    <section class="featured panel" ...${tiltHandlers(3)}>
      <span class="glare" aria-hidden="true"></span>
      <${motion.div} class="featured-emblem" animate=${{ y: [0, -8, 0], rotate: [0, -3, 0] }}
        transition=${{ duration: 5, repeat: Infinity, ease: "easeInOut" }}><${Emblem} name=${game.name} size=${120} /></${motion.div}>
      <div class="featured-copy">
        <span class="badge">Today's pick</span>
        <h2>${game.title}</h2>
        <p>${TEACHES[game.name] || ""}</p>
        <button class="primary big" onClick=${() => { play("start"); onStart({ game: game.name, wheels, seed: Number.isFinite(n) ? n : null, options: {} }); }}>
          Play<span class="long"> ${game.title}</span><svg class="arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3l5 5-5 5" /></svg></button>
      </div>
    </section>
  </${motion.div}>`;
}

function Picker({ games, onStart, error }) {
  const [wheels, setWheels] = useState(false);
  const [seed, setSeed] = useState("");
  const byName = Object.fromEntries(games.map((g) => [g.name, g]));
  // A different featured game each day, picked from the date so it is the same all day.
  const all = SHELVES.flatMap((s) => s.games);
  const day = Math.floor(Date.now() / 86400000);
  const featured = all[day % all.length];
  return html`
    <${Desk} onHome=${() => {}} />
    <section class="intro">
      <div>
        <h1>Practise the maths behind good bets.</h1>
        <p>Every answer is checked against an exact engine and saved to your history. The same games
          play in the terminal with <code>edge-engine play</code>.</p>
      </div>
      <div class="session-opts">
        <label class="switch"><input type="checkbox" role="switch" checked=${wheels}
          onChange=${(e) => setWheels(e.target.checked)} /><span class="track" aria-hidden="true"></span>
          Training wheels</label>
        <label>Seed <input type="number" inputMode="numeric" value=${seed} placeholder="random"
          onInput=${(e) => setSeed(e.target.value)} /></label>
      </div>
    </section>
    ${wheels && html`<p class="muted">With training wheels you see each answer before you commit, and the
      session is logged apart from your normal stats.</p>`}
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${featured && byName[featured] && html`<${Featured} game=${byName[featured]} wheels=${wheels} seed=${seed} onStart=${onStart} />`}
    ${SHELVES.map((shelf) => html`<section key=${shelf.title} class="shelf">
      <h2><span>${shelf.title}</span><small>${shelf.games.filter((n) => byName[n] && GAMES[n]).length} games</small></h2>
      <div class="games">
        ${shelf.games.filter((n) => byName[n] && GAMES[n]).map((n, i) => html`
          <${GameCard} key=${n} index=${i} game=${byName[n]} wheels=${wheels} seed=${seed} onStart=${onStart} />`)}
      </div>
    </section>`)}`;
}

// The left rail's status: what the top bar shows, plus accuracy and the streak against
// your best this session. Every number comes from answers the server has scored.
function Status({ view, batches, streak, best }) {
  const turns = batches.flat().filter((t) => t.score.correct !== null && t.score.correct !== undefined);
  const right = turns.filter((t) => t.score.correct).length;
  const next = Math.max(5, Math.ceil((streak + 1) / 5) * 5);
  return html`<div class="panel status">
    <h2>Status</h2>
    <dl>
      <dt>Answers</dt><dd>${view.answered}</dd>
      <dt>Points</dt><dd>${fmtPoints(view.points)}</dd>
      <dt>Right</dt><dd>${turns.length ? `${right} of ${turns.length}` : "-"}</dd>
      <dt>Best streak</dt><dd>${best}</dd>
    </dl>
    <div class="streak-meter" aria-label=${`streak ${streak}, next mark ${next}`}>
      <span>Streak ${streak} of ${next}</span>
      <div class="pk-bar"><${motion.div} class="pk-fill" initial=${false}
        animate=${{ width: `${(100 * streak) / next}%` }} transition=${{ type: "spring", stiffness: 200, damping: 24 }} /></div>
    </div>
    ${view.wheels && html`<p class="muted">Training wheels: logged apart from your stats.</p>`}
  </div>`;
}

// The arena's banner: the game's emblem drawn large, its name and what it trains.
function Banner({ view }) {
  const opts = Object.entries(view.visual && view.visual.mode ? { mode: view.visual.mode } : {});
  return html`<${motion.header} class="arena-head" initial=${{ opacity: 0, y: -12 }} animate=${{ opacity: 1, y: 0 }}
    transition=${{ duration: 0.35, ease: "easeOut" }}>
    <div class="arena-emblem"><${Emblem} name=${view.game} size=${64} /></div>
    <div>
      <h1>${view.title}</h1>
      <p>${TEACHES[view.game] || ""}</p>
    </div>
    <div class="arena-tags">
      ${opts.map(([k, v]) => html`<span key=${k} class="badge">${v}</span>`)}
      ${view.wheels && html`<span class="badge">training wheels</span>`}
    </div>
  </${motion.header}>`;
}

// On a phone the two rails become one panel with a segmented control above it. All the
// rails stay rendered (CSS hides the others), so answer effects fire where they should.
function RailTabs({ tabs, current, onPick }) {
  return html`<div class="rail-tabs" role="tablist" aria-label="Game panels">
    ${tabs.map((t) => html`<button key=${t.id} role="tab" aria-selected=${current === t.id}
      class=${current === t.id ? "on" : ""} onClick=${() => onPick(t.id)}>
      ${current === t.id && html`<${motion.span} layoutId="rail-pill" class="pill" transition=${MOTION.spring} />`}
      <span class="label">${t.label}${t.count ? html` <span class="count">${t.count}</span>` : ""}</span>
    </button>`)}
  </div>`;
}

function Play({ view, batches, revealedIds, streak, best, onAnswer, onCheck, onUndo, onQuit, onBack, onAgain }) {
  const game = GAMES[view.game];
  const phone = useMedia(PHONE);
  const touch = useMedia(TOUCH);
  // The chosen tab, and how many answers had been revealed when it was chosen. A newer
  // reveal switches back to Answers in the same render, before any effect runs.
  const [tab, setTab] = useState({ name: "answers", at: 0 });
  const current = batches.length > tab.at ? "answers" : tab.name;
  // "See why" in the phone sheet: open the Answers tab, then scroll to it once it shows.
  const toAnswers = () => {
    setTab({ name: "answers", at: batches.length });
    requestAnimationFrame(() => {
      const el = document.querySelector(".rail-right");
      if (el) el.scrollIntoView({ behavior: motionAllowed() ? "smooth" : "auto", block: "start" });
    });
  };
  const tabs = [
    { id: "answers", label: "Answers", count: batches.flat().length },
    { id: "status", label: "Status" },
    ...(game.Side ? [{ id: "game", label: "Details" }] : []),
  ];
  // A game may run its own question flow (the timed mental maths sprint), in which case it
  // gets the raw answer call and draws its own results instead of the shared card.
  const own = !view.done && view.question && game.ownsQuestion && game.ownsQuestion(view);
  const [pending, setPending] = useState(null); // {key, text, n}: an answer made on the picture
  const cardKey = view.question ? view.question.id + ":" + view.answered : "";
  const onPicture = (text) => setPending((p) => ({ key: cardKey, text, n: (p ? p.n : 0) + 1 }));
  const canUndo = !view.done && view.visual && view.visual.can_undo;
  const figures = [
    { label: "answers", value: view.answered, format: (x) => String(Math.round(x)) },
    { label: "points", value: view.points, format: fmtPoints },
  ];
  const visual = html`<${game.Visual} view=${view} revealedIds=${revealedIds} revealed=${batches.flat()}
    onMove=${onPicture} onAnswer=${own ? onAnswer : null} />`;
  const desk = html`<${Desk} onHome=${onBack} title=${view.title} figures=${figures} streak=${streak}>
    ${view.wheels && html`<span class="badge">training wheels</span>`}
    ${!view.done && html`<button class="quiet" onClick=${onQuit}>Stop</button>`}
  </${Desk}>`;
  // Finished games and the timed sprint read top to bottom in one column.
  if (view.done || own) {
    return html`${desk}<${Banner} view=${view} /><div class="play-grid single">
      ${view.done && html`<${Summary} result=${view.result} onBack=${onBack} onAgain=${onAgain}
        showText=${typeof game.summaryText === "function" ? game.summaryText(view) : game.summaryText !== false}
        showRank=${typeof game.rank === "function" ? game.rank(view) : true} />`}
      ${visual}
      ${!own && html`<${Reveals} batches=${batches} />`}
      <p class="muted">Seed ${view.seed}</p>
    </div>`;
  }
  // The stage: the game and its question in the centre, status and the game's own
  // supporting panels on the left, the reveals on the right.
  return html`${desk}<${Banner} view=${view} /><div class="stage" data-tab=${current}>
    <section class="centre" aria-label="game">
      ${visual}
      ${game.screen && view.screen && html`<p class="pre panel">${view.screen}</p>`}
      <${QuestionCard} key=${cardKey} cardKey=${cardKey} view=${view} cls="action-bar"
        boardAnswers=${!!game.boardAnswers} foldSheet=${typeof game.foldSheet === "function" ? game.foldSheet(view) : !!game.foldSheet} pending=${pending}
        phone=${phone} touch=${touch}
        last=${batches.length ? batches[0] : null} onWhy=${toAnswers}
        onAnswer=${onAnswer} onCheck=${onCheck} onUndo=${canUndo ? onUndo : null} />
    </section>
    <${RailTabs} tabs=${tabs} current=${current} onPick=${(name) => setTab({ name, at: batches.length })} />
    <aside class="rail-left" aria-label="status">
      <${Status} view=${view} batches=${batches} streak=${streak} best=${best} />
      ${game.Side && html`<${game.Side} view=${view} revealed=${batches.flat()} />`}
      <p class="muted seed">Seed ${view.seed}</p>
    </aside>
    <aside class="rail-right" aria-label="answers">
      ${batches.length ? html`<${Reveals} batches=${batches} />`
        : html`<div class="panel"><h2>Answers</h2><p class="muted">Each answer is checked against the exact engine and explained here.</p></div>`}
    </aside>
  </div>`;
}

function App() {
  const [games, setGames] = useState([]);
  const [view, setView] = useState(null);
  const [batches, setBatches] = useState([]); // newest first
  const [error, setError] = useState("");
  const [streak, setStreak] = useState(0); // right answers in a row this session
  const [best, setBest] = useState(0);
  const lastStart = useRef(null);
  const stamps = useRef(0);
  const settings = useSettings();

  useEffect(() => {
    api("/api/games").then((d) => setGames(d.games)).catch((e) => setError(e.message));
  }, []);

  async function start(req) {
    setError("");
    try {
      const v = await api("/api/sessions", req);
      lastStart.current = { ...req, seed: null }; // "play again" is a fresh game
      setBatches([]);
      setStreak(0);
      setBest(0);
      setView(v);
    } catch (e) {
      setError(e.message);
    }
  }

  async function answer(text, seconds) {
    const r = await api(`/api/sessions/${view.id}/answer`, { text, seconds });
    // A stamp per revealed answer: a stable key, and each answer's effects fire once.
    for (const turn of r.revealed) turn._stamp = ++stamps.current;
    if (r.revealed.length) setBatches((b) => [r.revealed, ...b]);
    setStreak((s) => {
      const run = r.revealed.reduce((n, turn) => {
        if (turn.kind === "probability") return n; // forecasts are not right or wrong
        return turn.score.correct === true ? n + 1 : 0;
      }, s);
      setBest((b) => Math.max(b, run));
      return run;
    });
    setView(r);
  }

  const check = (text) => api(`/api/sessions/${view.id}/check`, { text });

  async function undo() {
    try {
      setView(await api(`/api/sessions/${view.id}/undo`, {}));
    } catch (e) {
      setError(e.message);
    }
  }

  async function quit() {
    try {
      setView(await api(`/api/sessions/${view.id}/quit`, {}));
    } catch (e) {
      setError(e.message);
    }
  }

  const revealedIds = new Set(batches.flat().map((t) => t.question_id));
  // Screens cross-fade; "always" turns Framer Motion off with the motion toggle.
  const screen = view
    ? html`<${Play} view=${view} batches=${batches} revealedIds=${revealedIds} streak=${streak} best=${best}
        onAnswer=${answer} onCheck=${check} onUndo=${undo} onQuit=${quit}
        onBack=${() => setView(null)} onAgain=${() => start(lastStart.current)} />`
    : html`<${Picker} games=${games} onStart=${start} error=${error} />`;
  // Screens slide in on a spring and leave quickly, so the next one is never kept waiting.
  return html`<${MotionConfig} reducedMotion=${settings.motion ? "user" : "always"}>
    <main>
      <${AnimatePresence} mode="wait" initial=${false}>
        <${motion.div} key=${view ? view.id : "picker"} class="screen" initial=${{ opacity: 0, y: 18 }}
          animate=${{ opacity: 1, y: 0, transition: MOTION.spring }}
          exit=${{ opacity: 0, y: -8, transition: { duration: MOTION.fast, ease: MOTION.ease } }}>
          ${screen}
        </${motion.div}>
      </${AnimatePresence}>
      ${view && error && html`<p class="error" role="alert">${error}</p>`}
    </main>
  </${MotionConfig}>`;
}

if (!ready) {
  document.getElementById("offline").hidden = false;
} else {
  ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
}
