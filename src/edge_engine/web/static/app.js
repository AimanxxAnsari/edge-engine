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

function QuestionCard({ view, cardKey, boardAnswers, pending, onAnswer, onCheck, onUndo }) {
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
    <div class="panel">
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
  return html`
    <div class=${"reveal " + cls}>
      <p>${right !== null && html`<span class="verdict">${right ? "Right" : "Wrong"}</span>`}<strong>${prompt}</strong></p>
      <p>You: ${turn.answer} · ${turn.kind === "decision" ? "Best" : "Truth"}: ${turn.truth} · Points: ${fmtPoints(turn.score.points)}
        ${turn.kind === "speed" ? ` · ${turn.seconds} s` : ""}</p>
      <p class="muted">${turn.explanation}</p>
      ${turn.tip && html`<p class="muted">Tip: ${turn.tip}</p>`}
    </div>`;
}

function Reveals({ batches }) {
  if (!batches.length) return null;
  const [latest, ...earlier] = batches;
  return html`
    <div class="panel">
      <h2>Just revealed</h2>
      ${latest.map((t) => html`<${Reveal} key=${t.question_id} turn=${t} />`)}
      ${earlier.length > 0 && html`
        <details>
          <summary class="muted">Earlier answers (${earlier.flat().length})</summary>
          ${earlier.flat().map((t) => html`<${Reveal} key=${t.question_id} turn=${t} />`)}
        </details>`}
    </div>`;
}

function Summary({ result, onBack, onAgain, showText = true }) {
  return html`
    <div class="panel">
      <h2>${result.completed ? "Session finished" : "Session stopped early"}</h2>
      <p>${result.answers} answers, ${fmtPoints(result.points)} points out of ${result.answers}.</p>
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

function GameCard({ game, wheels, seed, onStart }) {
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
    onStart({ game: game.name, wheels, seed: Number.isFinite(n) ? n : null, options });
  }
  return html`
    <article class="panel game-card">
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
    </article>`;
}

// The bar across the top of every screen: the wordmark, then the game and its figures.
function Desk({ onHome, title, figures = [], children }) {
  return html`<header class=${"desk" + (title ? " has-title" : "")}>
    <button class="wordmark" onClick=${onHome} aria-label="Edge Engine, all games"><${Wordmark} /><span class="wordmark-text">Edge Engine</span></button>
    ${title && html`<span class="desk-title">${title}</span>`}
    ${figures.length > 0 && html`<div class="figures">
      ${figures.map((f) => html`<div key=${f.label} class="figure"><strong>${f.value}</strong><span>${f.label}</span></div>`)}
    </div>`}
    ${children}
  </header>`;
}

function Picker({ games, onStart, error }) {
  const [wheels, setWheels] = useState(false);
  const [seed, setSeed] = useState("");
  const byName = Object.fromEntries(games.map((g) => [g.name, g]));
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
    ${SHELVES.map((shelf) => html`<section key=${shelf.title} class="shelf">
      <h2>${shelf.title}</h2>
      <div class="games">
        ${shelf.games.filter((n) => byName[n] && GAMES[n]).map((n) => html`
          <${GameCard} key=${n} game=${byName[n]} wheels=${wheels} seed=${seed} onStart=${onStart} />`)}
      </div>
    </section>`)}`;
}

function Play({ view, batches, revealedIds, onAnswer, onCheck, onUndo, onQuit, onBack, onAgain }) {
  const game = GAMES[view.game];
  // A game may run its own question flow (the timed mental maths sprint), in which case it
  // gets the raw answer call and draws its own results instead of the shared card.
  const own = !view.done && view.question && game.ownsQuestion && game.ownsQuestion(view);
  const [pending, setPending] = useState(null); // {key, text, n}: an answer made on the picture
  const cardKey = view.question ? view.question.id + ":" + view.answered : "";
  const onPicture = (text) => setPending((p) => ({ key: cardKey, text, n: (p ? p.n : 0) + 1 }));
  const canUndo = !view.done && view.visual && view.visual.can_undo;
  const figures = [
    { label: "answers", value: view.answered },
    { label: "points", value: fmtPoints(view.points) },
  ];
  const visual = html`<${game.Visual} view=${view} revealedIds=${revealedIds} revealed=${batches.flat()}
    onMove=${onPicture} onAnswer=${own ? onAnswer : null} />`;
  const desk = html`<${Desk} onHome=${onBack} title=${view.title} figures=${figures}>
    ${view.wheels && html`<span class="badge">training wheels</span>`}
    ${!view.done && html`<button class="quiet" onClick=${onQuit}>Stop</button>`}
  </${Desk}>`;
  // Finished games and the timed sprint read top to bottom in one column.
  if (view.done || own) {
    return html`${desk}<div class="play-grid single">
      ${visual}
      ${view.done && html`<${Summary} result=${view.result} onBack=${onBack} onAgain=${onAgain}
        showText=${game.summaryText !== false} />`}
      ${!own && html`<${Reveals} batches=${batches} />`}
      <p class="muted">Seed ${view.seed}</p>
    </div>`;
  }
  return html`${desk}<div class="play-grid">
    <div class="play-main">
      ${visual}
      ${game.screen && view.screen && html`<p class="pre panel">${view.screen}</p>`}
    </div>
    <aside class="play-side">
      <${QuestionCard} key=${cardKey} cardKey=${cardKey} view=${view}
        boardAnswers=${!!game.boardAnswers} pending=${pending}
        onAnswer=${onAnswer} onCheck=${onCheck} onUndo=${canUndo ? onUndo : null} />
      <${Reveals} batches=${batches} />
      <p class="muted">Seed ${view.seed}</p>
    </aside>
  </div>`;
}

function App() {
  const [games, setGames] = useState([]);
  const [view, setView] = useState(null);
  const [batches, setBatches] = useState([]); // newest first
  const [error, setError] = useState("");
  const lastStart = useRef(null);

  useEffect(() => {
    api("/api/games").then((d) => setGames(d.games)).catch((e) => setError(e.message));
  }, []);

  async function start(req) {
    setError("");
    try {
      const v = await api("/api/sessions", req);
      lastStart.current = { ...req, seed: null }; // "play again" is a fresh game
      setBatches([]);
      setView(v);
    } catch (e) {
      setError(e.message);
    }
  }

  async function answer(text, seconds) {
    const r = await api(`/api/sessions/${view.id}/answer`, { text, seconds });
    if (r.revealed.length) setBatches((b) => [r.revealed, ...b]);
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

  if (!view) return html`<main><${Picker} games=${games} onStart=${start} error=${error} /></main>`;
  const revealedIds = new Set(batches.flat().map((t) => t.question_id));
  return html`<main>
    <${Play} key=${view.id} view=${view} batches=${batches} revealedIds=${revealedIds}
      onAnswer=${answer} onCheck=${check} onUndo=${undo} onQuit=${quit}
      onBack=${() => setView(null)} onAgain=${() => start(lastStart.current)} />
    ${error && html`<p class="error" role="alert">${error}</p>`}
  </main>`;
}

if (!ready) {
  document.getElementById("offline").hidden = false;
} else {
  ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
}
