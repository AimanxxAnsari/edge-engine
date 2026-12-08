// Edge Engine web app. React with htm (JSX-like tagged templates), no build step.
// Every number shown here comes from the server; the page only draws and asks.
// Each game's picture lives in its own module; this file is the shared shell.
import { ready, html, useState, useEffect, useRef, api, shortPrompt, fmtPoints } from "./core.js";
import dice from "./dice.js";
import chess from "./chess.js";
import blackjack from "./blackjack.js";
import backgammon from "./backgammon.js";
import poker from "./poker.js";
import market from "./market.js";
import kelly from "./kelly.js";
import mental from "./mental.js";
import { Emblem, TEACHES, SHELVES, Wordmark } from "./catalogue.js";
import { motion, AnimatePresence, MotionConfig, useSettings, useFeedback, Ticker, play, celebrate, rankOf, RANKS } from "./fx.js";

// A game without an entry has no web page yet (D-042). `screen`: also show the game's
// terminal text (chess draws its own board instead). `boardAnswers`: decisions are made
// by clicking the picture, with a text box as the fallback.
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
      <button key=${c} disabled=${busy} onClick=${() => onSubmit(c)}>
        ${c}${keyFor[c] ? html` <kbd>${keyFor[c]}</kbd>` : ""}</button>`)}
  </div>`;
}

function AnswerInput({ q, value, setValue, onSubmit, busy, boardAnswers }) {
  const submit = (e) => { e.preventDefault(); onSubmit(value); };
  if (q.kind === "decision" && (!boardAnswers || q.choices.length <= 6)) {
    return html`<${ChoiceButtons} q=${q} busy=${busy} onSubmit=${onSubmit} />`;
  }
  if (q.kind === "interval") {
    const [lo, hi] = value.split(" ");
    const set = (a, b) => setValue(`${a ?? ""} ${b ?? ""}`);
    return html`<form class="row" onSubmit=${submit}>
      <input type="text" aria-label="low" placeholder="low" value=${lo || ""} autoFocus
        onInput=${(e) => set(e.target.value, hi)} />
      <input type="text" aria-label="high" placeholder="high" value=${hi || ""}
        onInput=${(e) => set(lo, e.target.value)} />
      <button class="primary" disabled=${busy}>Answer</button>
    </form>`;
  }
  const slider = q.kind === "probability" && html`
    <input type="range" min="0" max="1" step="0.01" aria-label="probability"
      value=${Number.isFinite(parseFloat(value)) ? parseFloat(value) : 0.5}
      onInput=${(e) => setValue(e.target.value)} />`;
  const placeholder = q.kind === "decision" ? "click the board, or type a move" : q.hint;
  const listId = q.kind === "decision" ? "choices-" + q.id : undefined;
  return html`<form class="row" onSubmit=${submit}>
    ${slider}
    <input type="text" aria-label="answer" placeholder=${placeholder} value=${value} list=${listId}
      autoFocus=${q.kind !== "decision"} onInput=${(e) => setValue(e.target.value)} />
    ${listId && html`<datalist id=${listId}>${q.choices.map((c) => html`<option key=${c} value=${c} />`)}</datalist>`}
    <button class="primary" disabled=${busy}>Answer</button>
  </form>`;
}

function QuestionCard({ view, cardKey, boardAnswers, pending, onAnswer, onCheck, onUndo, cls = "" }) {
  const q = view.question;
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
    <div class=${"panel " + cls}>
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
            busy=${busy} boardAnswers=${boardAnswers} />`}
      ${busy && !check && html`<p class="muted">Thinking...</p>`}
      ${!check && (q.skippable || onUndo) && html`<div class="row">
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
      <div class="row">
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
  return html`
    <${motion.article} class="panel game-card" initial=${{ opacity: 0, y: 16 }} animate=${{ opacity: 1, y: 0 }}
      transition=${{ duration: 0.28, delay: 0.04 * index, ease: "easeOut" }} whileHover=${{ y: -3 }}>
      <${Emblem} name=${game.name} />
      <h3>${game.title}</h3>
      <p class="teaches">${TEACHES[game.name] || ""}</p>
      <div class="actions">
        <button class="primary" onClick=${start}>Play</button>
        ${specs.length > 0 && html`<button class="quiet" aria-expanded=${open}
          onClick=${() => setOpen(!open)}>${open ? "Hide settings" : "Settings"}</button>`}
      </div>
      ${open && html`<div class="settings">
        ${specs.map((s) => html`<${Option} key=${s.key} spec=${s} value=${values[s.key]}
          onChange=${(v) => setValues({ ...values, [s.key]: v })} />`)}
      </div>`}
    </${motion.article}>`;
}

// The bar across the top of every screen: the wordmark, then the game and its figures.
const ICON = {
  soundOn: html`<path d="M3 7h3l4-3v12l-4-3H3z" fill="currentColor" /><path d="M13 6.5a4 4 0 0 1 0 7M15.5 4a7.5 7.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />`,
  soundOff: html`<path d="M3 7h3l4-3v12l-4-3H3z" fill="currentColor" /><path d="M13 7.5l5 5M18 7.5l-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />`,
  motion: html`<path d="M10 2.5l1.6 4.4L16 8.5l-4.4 1.6L10 14.5l-1.6-4.4L4 8.5l4.4-1.6z" fill="currentColor" /><circle cx="16" cy="15.5" r="1.6" fill="currentColor" />`,
  moon: html`<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z" fill="currentColor" />`,
  sun: html`<circle cx="10" cy="10" r="3.6" fill="currentColor" /><g stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" /></g>`,
};

// Sound (off by default), motion and the dark mode toggle. All three are remembered.
function Toggles() {
  const s = useSettings();
  const btn = (label, pressed, icon, onClick) => html`<button class="icon-btn" aria-label=${label}
    title=${label} aria-pressed=${pressed} onClick=${onClick}><svg viewBox="0 0 20 20">${icon}</svg></button>`;
  return html`<div class="toggles">
    ${btn(s.sound ? "Sound on" : "Sound off", s.sound, s.sound ? ICON.soundOn : ICON.soundOff, s.toggleSound)}
    ${btn(s.motion ? "Animations on" : "Animations off", s.motion, ICON.motion, s.toggleMotion)}
    ${btn(s.dark ? "Switch to light mode" : "Switch to dark mode", s.dark, s.dark ? ICON.sun : ICON.moon, s.toggleTheme)}
  </div>`;
}

// The bar across the top of every screen: the wordmark, the game, its live figures
// (counting up as they change), a streak of right answers, and the toggles.
function Desk({ onHome, title, figures = [], streak = 0, children }) {
  return html`<header class=${"desk" + (title ? " has-title" : "")}>
    <button class="wordmark" onClick=${onHome} aria-label="Edge Engine, all games"><${Wordmark} /><span class="wordmark-text">Edge Engine</span></button>
    ${title && html`<span class="desk-title">${title}</span>`}
    <${AnimatePresence}>
      ${streak >= 2 && html`<${motion.span} key=${streak} class="combo" aria-label=${`${streak} right in a row`}
        initial=${{ scale: 1.5, opacity: 0 }} animate=${{ scale: 1, opacity: 1 }} exit=${{ opacity: 0, scale: 0.8 }}
        transition=${{ type: "spring", stiffness: 500, damping: 22 }}>x${streak}<small>streak</small></${motion.span}>`}
    </${AnimatePresence}>
    <div class="desk-right">
      ${figures.length > 0 && html`<div class="figures">
        ${figures.map((f) => html`<div key=${f.label} class="figure"><${Ticker} value=${f.value} format=${f.format} /><span>${f.label}</span></div>`)}
      </div>`}
      ${children}
      <${Toggles} />
    </div>
  </header>`;
}

function Featured({ game, wheels, seed, onStart }) {
  const n = seed.trim() === "" ? null : parseInt(seed, 10);
  return html`<${motion.section} class="featured panel" initial=${{ opacity: 0, scale: 0.98 }} animate=${{ opacity: 1, scale: 1 }}
    transition=${{ duration: 0.4, ease: "easeOut" }}>
    <${motion.div} class="featured-emblem" animate=${{ y: [0, -8, 0], rotate: [0, -3, 0] }}
      transition=${{ duration: 5, repeat: Infinity, ease: "easeInOut" }}><${Emblem} name=${game.name} size=${120} /></${motion.div}>
    <div>
      <span class="badge">Today's pick</span>
      <h2>${game.title}</h2>
      <p>${TEACHES[game.name] || ""}</p>
      <button class="primary big" onClick=${() => { play("start"); onStart({ game: game.name, wheels, seed: Number.isFinite(n) ? n : null, options: {} }); }}>
        Play ${game.title}</button>
    </div>
  </${motion.section}>`;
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
        <label><input type="checkbox" checked=${wheels} onChange=${(e) => setWheels(e.target.checked)} />
          Training wheels</label>
        <label>Seed <input type="number" value=${seed} placeholder="random"
          onInput=${(e) => setSeed(e.target.value)} /></label>
      </div>
    </section>
    ${wheels && html`<p class="muted">With training wheels you see each answer before you commit, and the
      session is logged apart from your normal stats.</p>`}
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${featured && byName[featured] && html`<${Featured} game=${byName[featured]} wheels=${wheels} seed=${seed} onStart=${onStart} />`}
    ${SHELVES.map((shelf) => html`<section key=${shelf.title} class="shelf">
      <h2>${shelf.title}</h2>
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

function Play({ view, batches, revealedIds, streak, best, onAnswer, onCheck, onUndo, onQuit, onBack, onAgain }) {
  const game = GAMES[view.game];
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
  return html`${desk}<${Banner} view=${view} /><div class="stage">
    <section class="centre" aria-label="game">
      ${visual}
      ${game.screen && view.screen && html`<p class="pre panel">${view.screen}</p>`}
      <${QuestionCard} key=${cardKey} cardKey=${cardKey} view=${view} cls="action-bar"
        boardAnswers=${!!game.boardAnswers} pending=${pending}
        onAnswer=${onAnswer} onCheck=${onCheck} onUndo=${canUndo ? onUndo : null} />
    </section>
    <aside class="rail-left" aria-label="status">
      <${Status} view=${view} batches=${batches} streak=${streak} best=${best} />
      ${game.Side && html`<${game.Side} view=${view} revealed=${batches.flat()} />`}
      <p class="muted">Seed ${view.seed}</p>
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
  return html`<${MotionConfig} reducedMotion=${settings.motion ? "user" : "always"}>
    <main>
      <${AnimatePresence} mode="wait" initial=${false}>
        <${motion.div} key=${view ? view.id : "picker"} initial=${{ opacity: 0, y: 10 }}
          animate=${{ opacity: 1, y: 0 }} exit=${{ opacity: 0, y: -6 }} transition=${{ duration: 0.18 }}>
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
