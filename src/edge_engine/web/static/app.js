// Edge Engine web app. React with htm (JSX-like tagged templates), no build step.
// Every number shown here comes from the server; the page only draws and asks.
"use strict";

(function () {
  if (!window.React || !window.ReactDOM || !window.htm) {
    document.getElementById("offline").hidden = false;
    return;
  }
  const { useState, useEffect, useRef } = React;
  const html = htm.bind(React.createElement);

  // --- server calls ------------------------------------------------------------------

  async function api(path, body) {
    const init = body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      throw new Error("The server is not answering. Is edge-engine serve still running?");
    }
    const data = await res.json().catch(() => ({ error: `bad reply (${res.status})` }));
    if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
    return data;
  }

  const fmtPoints = (x) => (Math.round(x * 100) / 100).toFixed(2);

  // --- game pictures -------------------------------------------------------------------

  // Pip positions on a 3x3 layout for each face.
  const PIPS = {
    1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]],
    4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
    6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
  };

  function Die({ value }) {
    const label = value ? `die showing ${value}` : "die not rolled yet";
    return html`
      <svg class="die" width="72" height="72" viewBox="0 0 72 72" role="img" aria-label=${label}>
        <rect x="2" y="2" width="68" height="68" rx="12" />
        ${value
          ? PIPS[value].map(([c, r], i) => html`<circle key=${i} cx=${18 + c * 18} cy=${18 + r * 18} r="6" />`)
          : html`<text x="36" y="36">?</text>`}
      </svg>`;
  }

  function DiceVisual({ visual, showGrid }) {
    const { round, rounds, target, last_roll: roll, hits } = visual;
    const finished = round >= rounds;
    const faces = [1, 2, 3, 4, 5, 6];
    return html`
      <div class="panel">
        <div class="row spread">
          <h2>${finished ? "All rounds played" : `Round ${round + 1} of ${rounds}: target ${target}+`}</h2>
          ${round > 0 && html`<span class="muted">${hits} of ${round} rolls hit their target</span>`}
        </div>
        <div class="dice">
          <${Die} value=${roll && roll[0]} />
          <${Die} value=${roll && roll[1]} />
          <span class="muted">
            ${roll ? `Last roll: ${roll[0]} + ${roll[1]} = ${roll[0] + roll[1]}` : "Not rolled yet"}
          </span>
        </div>
        ${!finished && (showGrid
          ? html`
            <table class="grid" aria-label=${`36 outcomes, sums of at least ${target} shaded`}>
              <thead><tr><th></th>${faces.map((b) => html`<th key=${b}>${b}</th>`)}</tr></thead>
              <tbody>
                ${faces.map((a) => html`
                  <tr key=${a}>
                    <th>${a}</th>
                    ${faces.map((b) => html`<td key=${b} class=${a + b >= target ? "hit" : ""}>${a + b}</td>`)}
                  </tr>`)}
              </tbody>
            </table>`
          : html`<p class="muted">The 36-outcome grid appears once you have answered the count.</p>`)}
      </div>`;
  }

  // Each game's picture. A game without an entry has no web page yet (D-042).
  const VISUALS = {
    dice: ({ view, revealedIds }) => html`
      <${DiceVisual}
        visual=${view.visual}
        showGrid=${view.wheels || revealedIds.has(`r${view.visual.round}-count`)} />`,
  };

  // --- asking a question -----------------------------------------------------------------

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

  function AnswerInput({ q, value, setValue, onSubmit, busy }) {
    if (q.kind === "decision") {
      return html`<div class="row">
        ${q.choices.map((c) => html`
          <button key=${c} disabled=${busy} onClick=${() => onSubmit(c)}>${c}</button>`)}
      </div>`;
    }
    const submit = (e) => { e.preventDefault(); onSubmit(value); };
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
    return html`<form class="row" onSubmit=${submit}>
      ${slider}
      <input type="text" aria-label="answer" placeholder=${q.hint} value=${value} autoFocus
        onInput=${(e) => setValue(e.target.value)} />
      <button class="primary" disabled=${busy}>Answer</button>
    </form>`;
  }

  function QuestionCard({ view, onAnswer, onCheck }) {
    const q = view.question;
    const [value, setValue] = useState(q.kind === "interval" ? " " : "");
    const [error, setError] = useState("");
    const [check, setCheck] = useState(null); // wheels: {text, score, feedback}
    const [busy, setBusy] = useState(false);
    const start = useRef(performance.now());

    async function send(text) {
      setBusy(true);
      setError("");
      try {
        await onAnswer(text, (performance.now() - start.current) / 1000);
      } catch (e) {
        setError(e.message);
        setBusy(false);
      }
    }

    async function submit(text) {
      if (!view.wheels) return send(text);
      // Training wheels: show what this answer would score before it counts.
      setBusy(true);
      setError("");
      try {
        setCheck({ text, ...(await onCheck(text)) });
      } catch (e) {
        setError(e.message);
      }
      setBusy(false);
    }

    return html`
      ${view.aid && html`<${AidPanel} aid=${view.aid} />`}
      <div class="panel">
        <div class="row spread">
          <span class="badge">${q.kind}</span>
          <${Timer} start=${start.current} target=${q.kind === "speed" ? q.target_seconds : null} />
        </div>
        <p class="prompt">${q.prompt}</p>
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
          : html`<${AnswerInput} q=${q} value=${value} setValue=${setValue} onSubmit=${submit} busy=${busy} />`}
        ${q.skippable && !check && html`<p><button disabled=${busy} onClick=${() => send("skip")}>Skip</button></p>`}
        ${error && html`<p class="error" role="alert">${error}</p>`}
      </div>`;
  }

  // --- reveals and the end of a game ----------------------------------------------------

  function Reveal({ turn }) {
    const right = turn.score.correct;
    const cls = right === true ? "right" : right === false ? "wrong" : "";
    return html`
      <div class=${"reveal " + cls}>
        <p><strong>${turn.prompt}</strong></p>
        <p>You: ${turn.answer} · Truth: ${turn.truth} · Points: ${fmtPoints(turn.score.points)}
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

  function Summary({ result, onBack, onAgain }) {
    return html`
      <div class="panel">
        <h2>${result.completed ? "Session finished" : "Session stopped early"}</h2>
        <p>${result.answers} answers, ${fmtPoints(result.points)} points out of ${result.answers}.</p>
        ${result.summary && html`<p class="muted">${result.summary}</p>`}
        <div class="row">
          <button class="primary" onClick=${onAgain}>Play again</button>
          <button onClick=${onBack}>All games</button>
        </div>
      </div>`;
  }

  // --- screens ---------------------------------------------------------------------------

  function Picker({ games, onStart, error }) {
    const [wheels, setWheels] = useState(false);
    const [seed, setSeed] = useState("");
    const [rounds, setRounds] = useState("3");
    function start(game) {
      const options = game === "dice" && rounds ? { rounds: parseInt(rounds, 10) } : {};
      const s = seed.trim() === "" ? null : parseInt(seed, 10);
      onStart({ game, wheels, seed: Number.isFinite(s) ? s : null, options });
    }
    return html`
      <h1>Edge Engine</h1>
      <p class="muted">Practise probability, bet sizing and game theory. Every answer is checked
        against an exact engine. More games get a page here milestone by milestone; all of them
        already play in the terminal (<code>edge-engine play</code>).</p>
      <div class="panel row">
        <label><input type="checkbox" checked=${wheels} onChange=${(e) => setWheels(e.target.checked)} />
          Training wheels (see each answer first; logged separately)</label>
        <label>Seed <input type="number" value=${seed} placeholder="random"
          onInput=${(e) => setSeed(e.target.value)} /></label>
        <label>Rounds <input type="number" min="1" value=${rounds}
          onInput=${(e) => setRounds(e.target.value)} /></label>
      </div>
      ${error && html`<p class="error" role="alert">${error}</p>`}
      <div class="games">
        ${games.map((g) => html`
          <button key=${g.name} class="game-card panel" onClick=${() => start(g.name)}>
            <strong>${g.title}</strong><span class="muted">${g.name}</span>
          </button>`)}
      </div>`;
  }

  function Play({ view, batches, revealedIds, onAnswer, onCheck, onQuit, onBack, onAgain }) {
    const Visual = VISUALS[view.game];
    return html`
      <div class="row spread">
        <div>
          <h1>${view.title}</h1>
          <span class="muted">seed ${view.seed} · ${view.answered} answers · ${fmtPoints(view.points)} points</span>
          ${view.wheels && html` <span class="badge">training wheels</span>`}
        </div>
        ${!view.done && html`<button onClick=${onQuit}>Stop</button>`}
      </div>
      ${Visual && html`<${Visual} view=${view} revealedIds=${revealedIds} />`}
      ${view.done
        ? html`<${Summary} result=${view.result} onBack=${onBack} onAgain=${onAgain} />`
        : html`
          ${view.screen && html`<p>${view.screen}</p>`}
          <${QuestionCard} key=${view.question.id + ":" + view.answered}
            view=${view} onAnswer=${onAnswer} onCheck=${onCheck} />`}
      <${Reveals} batches=${batches} />`;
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
      <${Play} view=${view} batches=${batches} revealedIds=${revealedIds}
        onAnswer=${answer} onCheck=${check} onQuit=${quit}
        onBack=${() => setView(null)} onAgain=${() => start(lastStart.current)} />
      ${error && html`<p class="error" role="alert">${error}</p>`}
    </main>`;
  }

  ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
})();
