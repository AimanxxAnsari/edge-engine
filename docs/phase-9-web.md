# Phase 9: the web app

The web app is a second front end on the same engines as the terminal games. It runs on
your own machine, uses the same history file, and every number it shows comes from the
same from-scratch truth functions. The Claude tutor stays in the terminal.

```
edge-engine serve            # http://127.0.0.1:8765/ opens in your browser
edge-engine serve --no-log   # play without saving answers
```

Games get a page one at a time, each with its own visuals. So far: the dice demo. Every
game still plays in the terminal (`edge-engine play <game>`).

## How a game moves

The terminal used to run a whole session in one call, waiting inside `ask()` for each
answer. A web page can't wait like that: each answer is a separate request. So the play
loop became a `Session` you step through (9a), and both front ends drive it:

```
browser                         server (SessionPool)              Session
-------                         --------------------              -------
POST /api/sessions        ->    Session(module, seed, ...)  ->    first screen and question
POST .../answer "7/36"    ->    parse_answer(question, text) ->   answer(...) -> revealed turns
                          <-    view: screen, picture, next question, reveals
```

A forecast ("the chance this roll is at least 7?") is not revealed when you answer it.
Its outcome only exists after the roll, so it arrives in the reply to the answer that
triggers the roll, exactly as in the terminal.

## What the page receives

One JSON view per reply, built by `web/views.py`:

| Field | What it is |
|---|---|
| `screen` | the same text the terminal prints before the questions |
| `visual` | the data the page draws, from the game's `visual(state)` hook |
| `question` | id, kind, prompt, choices, timer target; never the truth |
| `aid` | training wheels only: the answer, the explanation and the lesson |
| `revealed` | the turns this answer revealed: your answer, the truth, points, explanation |
| `result` | once the game is over: points, answers and the game's own summary |

The rule for `visual` is that it shows nothing you are about to be asked. For the dice demo
it holds the round, the target and the last roll, but not the count or the probability.
The 36-outcome grid would give the count away, so the page draws it only after you have
answered the count, or straight away with training wheels on.

## Scoring is the same everywhere

Answers are sent as the text you typed and parsed on the server by the terminal's own
`parse_answer`. So `1/4`, `25%` and `0.25` mean the same thing in both, and the score comes
from the same `score_answer`. The tests play the same seed with the same answers through
`Session` directly and through the HTTP server, and require identical turns and points.

For a speed question the page measures the time from showing the question to your answer
and sends it with the answer. The speed score is

```math
\text{points} = \begin{cases} 1 & t \le t^* \\ t^*/t & t > t^* \end{cases}
```

for a correct answer, where $`t^*`$ is the question's target time, and 0 for a wrong one.

## Training wheels

With training wheels on, the page shows the answer and its explanation before you choose.
When you answer, it first asks the server what that answer would score (`/check`, which
logs nothing) and offers "keep it" or "try another". Only a kept answer counts, and the
session is logged as `<game>:wheels` so practice stays out of your normal stats.

## Why it is safe to run

A server on your own machine can still be reached by other websites, through your browser.
So it:

- listens on `127.0.0.1` only;
- refuses requests whose `Host` header is not `127.0.0.1` or `localhost`. This stops DNS
  rebinding, where a website points its own name at `127.0.0.1` to talk to local servers;
- accepts only JSON bodies. A web page can send a form to any address, but it cannot send
  JSON to another site without that site agreeing first (a CORS preflight), and this server
  never agrees;
- sends a strict Content-Security-Policy, caps request sizes, checks every field, and
  serves only a fixed list of files.

The page loads React and htm from unpkg.com, pinned to exact versions with integrity
hashes: if the file ever changed, the browser would refuse to run it. That needs an
internet connection when the page loads; the terminal games don't.

## Adding a game's page

1. Give the module a `visual(state)` that returns plain data for drawing, and nothing the
   player is about to be asked.
2. Add a component to `VISUALS` in `static/app.js`.
3. Add the game's name to `WEB_GAMES` in `web/server.py`.
4. Test the view, and play it through the server with scripted answers against `Session`.
