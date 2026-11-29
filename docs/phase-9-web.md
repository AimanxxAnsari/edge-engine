# Phase 9: the web app

The web app is a second front end on the same engines as the terminal games. It runs on
your own machine, uses the same history file, and every number it shows comes from the
same from-scratch truth functions. The Claude tutor stays in the terminal.

```
edge-engine serve            # http://127.0.0.1:8765/ opens in your browser
edge-engine serve --no-log   # play without saving answers
```

Games get a page one at a time, each with its own visuals. So far: the dice demo, chess,
blackjack, backgammon and poker. Every game still plays in the terminal (`edge-engine play <game>`).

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

## Chess

Click a piece to see where it can go, then click the square. A promotion asks which piece.
You can also type the move (`Nf3` or `g1f3`). The move goes through the same question card
as any other answer, so training wheels work as usual.

Around the board: the engine's last moves, the move list, an eval bar and a review graph.
Both show **win% for you after each of your moves**, from the engine's view at a shallow
depth (not Stockfish). The conversion from the engine's centipawn score is the Lichess one:

```math
W(\mathrm{cp}) = 50 + 50\left(\frac{2}{1 + e^{-0.00368208\,\mathrm{cp}}} - 1\right)
```

The bar shows the value after your last move rather than the position you are about to
move in, because that number has already been revealed: it costs no extra search and gives
nothing away. For the same reason the page only receives the legal moves when the question
is "your move". The board vision drills ask how many moves a piece has, so there it never
gets them.

Settings on the start page: play or drills, your colour and the engine's depth (1 to 6).

## Blackjack

The table shows the dealer's up card with the hole card face down, your hands with their
totals and bets, and the last hand in full, card by card, because counting needs every
card. Decisions are buttons, with keys: `h` hit, `s` stand, `d` double, `p` split, `r`
surrender, and `t` or `d` for insurance.

Two things are held back on purpose. The live running count is never sent, because it is
the next hand's first question; in count mode the page shows only the counts you have
already answered for the hand you are playing. The basic strategy chart appears only with
training wheels, because a fixed chart gives most decisions away.

Settings: strategy, count or drill mode, the number of hands and the number of decks.

## Backgammon

You are X, the dark checkers, moving from 24 to 1. Click one of your checkers (they are
outlined when they can move), then one of the dots, once for each die. The board updates as
you go, used dice grey out, and Undo starts again. When the last die is used, the play is
sent. You can also pick from the list or type the play (`13/8 8/5`).

The same play can be made in different orders: 13/10 10/5 and 13/8 8/5 end in the same
place. The page receives every legal order as a tree, each path ending at the play it
reaches, so any order you click is accepted.

Pip counts and shots (the rolls of 36 that hit a single checker) are questions in this
game, so the page shows them only with training wheels. For a blot $`d`$ pips away (1 to
6) with nothing in the way, the hitting rolls are the 11 that contain a $`d`$, plus the
ordered pairs that add up to $`d`$, plus any double whose three or four steps make $`d`$:
12 for a blot 2 away (1-1), 15 for 4 away (1-3, 3-1, 2-2, and 1-1 in four steps), 17 for
6 away. Further away only combinations count, and blocked points cut them.

Settings: play, shots or cube drills, the bot, and the number of games.

## Poker

In Kuhn and Leduc your card is face up and the bot's is face down until the hand ends;
Leduc's public card appears when the second round starts. Decisions are buttons with keys
(`k` check, `b` bet, `c` call, `f` fold, `r` raise).

After each decision the page shows, for every action, how often the equilibrium strategy
takes it at that spot and what it is worth against the bot you are playing. Against the
equilibrium bot two actions are often worth exactly the same: that is the point of a mixed
strategy, since the mix is what makes the opponent's choices indifferent. In Kuhn, for
example, the first player with a J expects about $`-1`$ chip whether it checks or bets.

In the Hold'em spots you see both hands and the board. Your outs, and then your equity,
are drawn once you have answered them. Pot odds, the call and the MDF are explained in the
reveal:

```math
\text{pot odds} = \frac{b}{P + 2b}, \qquad \text{MDF} = \frac{P}{P + b}
```

for a bet $`b`$ into a pot $`P`$.

Settings: Kuhn, Leduc or spots, the bot (equilibrium, calling station or maniac) and the
number of hands.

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
2. Write `static/<game>.js`: an ES module whose default export is the game's entry
   (`Visual`, `screen`, `boardAnswers`, `options`). Shared pieces come from `core.js`
   (React handles, the server call) and `cards.js` (playing cards).
3. Import it in `static/app.js` and add it to `GAMES`.
4. Add the game's name to `WEB_GAMES` in `web/server.py`. The server serves every `.js`
   and `.css` file in `static/`, so there is no file list to update.
5. Test the view, and play it through the server with scripted answers against `Session`.
