# Phase 9: the web app

The web app is a second front end on the same engines as the terminal games. It runs on
your own machine, uses the same history file, and every number it shows comes from the
same from-scratch truth functions. The Claude tutor stays in the terminal.

```
edge-engine serve            # http://127.0.0.1:8765/ opens in your browser
edge-engine serve --no-log   # play without saving answers
edge-engine serve --allow-host mymac.tailnet.ts.net   # also answer to this name (phone over Tailscale)
```

Games get a page one at a time, each with its own visuals. So far: the dice demo, chess,
blackjack, backgammon and poker. Every game still plays in the terminal (`edge-engine play <game>`).

## The look

The pages are flat, like a calm trading screen: slate surfaces, sections divided by one thin
quiet line (no boxes, shadows, glows or cut corners), one amber accent for actions and the
figures that matter, and cyan for secondary data. Buttons are text on a faint tint that deepens
on hover; the main action is one flat amber fill. Type is IBM Plex (condensed
for headings and the figures). The top bar carries the wordmark, the game, the live answers
and points (which count up as they change), a streak of right answers in a row, and three
toggles: sound, animations and dark mode. All three are remembered in the browser. The theme
starts from the system setting; a small script applies a saved choice before the page paints,
so it never flashes the wrong one. Switching the theme reveals the new one as a circle growing
from the button you pressed (instant when animations are off or the browser lacks view
transitions).

**Motion.** Screens cross-fade, tiles slide in and lift on hover, reveals slide in, cards are
dealt and turn over (the hole card flips when it is shown), dice tumble when they land, and
the square a chess piece lands on pulses. Animations are short (under about 300 ms) and never
block input: you can answer while something is still moving. The animations toggle and the
system's reduced-motion setting turn them all off.

**Feedback.** A right answer glows, throws a small burst of particles and plays a two-note
chime; a wrong one flashes red, shakes and buzzes. Sounds are off until you turn them on, and
are short tones made in the browser with Web Audio, so there are no audio files. Each effect
fires once per answer, however often the page redraws.

**The stage.** While you play, the game sits in the centre with its question right under it,
like an action bar. The left rail holds the status (answers, points, how many right, your best
streak and a meter towards the next streak mark) and the game's own supporting panels: the
chess move list and win% graph, the blackjack strategy chart and last hand, the poker decision
bars and last hand. The right rail holds the answers as they are revealed. Below about 1180 px
the status drops under the game.

**On a phone** (700 px wide or less) the page is one column: the game first, then a segmented
control (Answers, Status, and Details when the game has side panels) that switches the rail
shown under it. The question card becomes a sheet stuck to the bottom of the screen, in reach
of your thumb; its grip folds it down to the prompt line, and after each answer it shows a
short result line with "See why", which opens the Answers tab. Market making (at the quote)
and the coin flip (at the bet) start with the sheet folded, because their picture has its
own controls for that question. Number boxes open the decimal keypad and are at least 16 px,
so iOS does not zoom; a `+/-` key sits beside them because that keypad has no minus. Key
hints are hidden on touch screens and every control is at least 44 px. The layout respects
the notch and the home bar (safe areas).

**Add to home screen.** The page has a web app manifest and icons, so a phone can install it
and open it full screen. There is no service worker: the page needs unpkg.com for React
anyway, and the server must be running.

**Playing on your phone over Tailscale.** The server still listens on `127.0.0.1` only.
`tailscale serve` forwards your tailnet to that local port. It is expected to pass the
tailnet name in the `Host` header (not yet checked on a real tailnet), which the server
refuses by default. Start the server with
`--allow-host <machine>.<tailnet>.ts.net` (repeatable, exact names only), then run
`tailscale serve 8765`. If the name is wrong, the refusal message names the host it got.
The icons are drawn by `scripts/make_icons.py`.

**The start page** leads with a featured game, a different one each day (picked from
the date, so it is the same all day), above the two shelves.

**Chess review and replay.** Under the board, a graph shows your win% after each of your moves
against the best move's. Hover a point to see the move, its label and both numbers, and the
board shows the position right after that move, with the pieces sliding there; move away and
the game comes back. Hovering a move in the side rail's move list does the same. Replay game
plays every position from the start, one move every 0.7 s, and the left and right arrow keys
step through them. The page gets every position of the game so far (`visual.history`), all
already played, and each graph point knows which position is its own; a move you took back is
no longer on the board, so its point shows the numbers but no position.

**Game motion.**
- Chess: pieces slide between squares (the engine's reply a beat after yours), can be dragged
  as well as clicked (an illegal drop springs back), captured pieces drop into trays beside
  the board, the king pulses red in check, and after each move an arrow shows the engine's
  best move with a line naming it (the reveal already did). Pieces keep their identity across
  positions, so castling moves both king and rook, and a promotion fades in.
- Blackjack and poker: cards are dealt from the shoe one after another, the dealer's hole card
  flips in place, bets and the pot grow as stacks of chips, and when a hand is settled the
  change in your net floats up over the table. Poker sits on an oval table.
- Backgammon: each moved checker, yours or the bot's, flies from its old stack to its new one,
  including hits to the bar and bearing off.
- Dice tumble in 3D; the Kelly coin spins in the air and lands.
- Market making: last round's trades slide in as buy and sell tickets, and your position and
  cash flash green or red as they change.
- Mental maths: each prompt slams in, a ten-segment combo meter fills with right answers in a
  row, and a fast right answer (full points, so within the target time) flashes "Full points".

**Streaks and ranks.** The streak counts right answers in a row (a wrong or skipped answer
resets it; forecasts, which are neither right nor wrong, are ignored). A finished session gets
a rank from points per answer, the same score the summary prints:

| Rank | Points per answer |
|---|---|
| S | 90% or more |
| A | 75% or more |
| B | 60% or more |
| C | 40% or more |
| D | below 40% |

S, A and B are celebrated with confetti; the rank is a display of the real score and changes
nothing that is saved.

**Libraries.** Framer Motion 11.11.17 (MIT) for the animations and canvas-confetti 1.9.3 (ISC)
for the particles ship with the app in `static/`, with their licences in
`vendor-licenses.txt`, like the fonts. Both read the React the page already loads, there is no
build step, and the security policy is unchanged. canvas-confetti runs on its own canvas
without a worker, because its default worker comes from a blob URL that the policy refuses. If
either library fails to load, the pages fall back to still elements and play the same.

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

Drag a piece to its square, or tap it to see where it can go and tap the square. Both work
with a mouse or a finger; on a touch screen the dragged piece rides above your finger so you
can see where it lands. A promotion asks which piece, and can be cancelled. On a phone, tap
or slide along the win% graph to put that position on the board, and use Back to game to
return. Moves are made on the board only: there is no typed box for them (the board vision
drills, which ask for a count, keep theirs). The move goes through the same question card as
any other answer, so training wheels work as usual.

**Hint.** The first press lights up the piece to move; the second draws the whole move as an
arrow. The server picks the hint from the engine's best move, only when you ask. A move after
the first step scores at most half points, after the second none, and the reveal says a hint
was used. The cost is kept per position, so taking the move back does not remove it. There
are no hints in the drills.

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

**Taking a move back.** In a game against the engine, Take back (under the move box) undoes
your last move and the engine's reply, so you can try another. The move you took back still
counts: it stays in your score, your history and your accuracy, and the review graph draws it
as a ring. The summary says how many takebacks you used. Takebacks work while the game is on,
not after it ends, and not in the drills.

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
outlined when they can move), then a lit point, once for each die. Taps that land a little off
a point go to the nearest point that can act, because the points are narrow on a phone. The board updates as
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

## Market making

The contract is the sum of some dice or cards, shown face down and turned over one per round.
Each round you see your position against the limit, your cash, and what happened last round:
how many lots you bought and sold, and at what prices. Who was informed is not shown until
the game ends.

Fair value, the standard deviation and your marked P&L are asked every round, so each one
appears on the page only after you have answered it that round. Once the sd is answered the
page draws the exact distribution of the final sum with fair value marked. The first-round
binary question is asked before any of this, so the chart never gives its answer away.

You quote on a price ladder centred on fair value. Click a price for the bid, then a higher
one for the ask; the band between them shades in and the width is checked against the
round's limit. Typing the two prices still works. A wide market (cards allow up to 2 sd)
uses whole-point steps so the ladder stays about twenty rows tall.

When the game ends the page shows three things, all computed by the engine:

- **Where the P&L came from.** Each trade's P&L splits exactly as
  ```math
  s(S - p) = s(F - p) + s(G - F) + s(S - G),
  ```
  spread plus adverse selection plus luck, shown as bars and split again by noise and
  informed traders.
- **Width against profit.** Expected profit per trader for a market $`F \pm h`$ in the
  opening round, for noise traders, informed traders and the mix. With no informed traders
  this is $`h(\sigma - h)/\sigma`$, best at $`h = \sigma/2`$; informed traders push the best
  width out. Your opening quote is marked, and a table compares each round's quote with the
  best centred width that round (found on a grid of 0.01 sd).
- **Position and P&L by round.** Position after each round's trades and P&L marked at the
  fair value after each reveal. The last point is the settled P&L.

Settings: dice or cards, the informed share, traders per round, the number of items, the
position limit and the largest width in sd.

**Quick mode** (Mode: quick) plays ten one-die markets, each quoted once on the same ladder and
settled at once against one trader. The stage shows the total P&L, a marker per round and last
round's roll and trade; who was informed stays hidden until the end. The end screen gives the
verdict as your P&L against the engine's benchmark (the best centred market's expected total),
the P&L split, and a round-by-round table; it shows no rank, because the quote score (centred and
tight) is not the same thing as making money here.

## Coin flip with an edge

You see the coin, your bankroll and the last dozen flips. You bet with a heads or tails
button and a slider for the fraction of your bankroll, with quick buttons for 5% to all of
it; the dollar amount updates as you drag. Typing `5`, `-5` or `20%` still works.

Every flip asks for your bet, and its true answer is the Kelly bet. The growth curve

```math
g(f) = p \ln(1 + f) + (1 - p) \ln(1 - f)
```

peaks exactly at that answer, so the page draws it only once the fraction is known: in
classic mode after the opening Kelly question (the fraction is fixed for the whole game), and
in the unknown-bias mode only with training wheels, where it is drawn from the posterior mean
and moves every flip. Your slider position is marked on it, with the Kelly fraction and the
fraction where growth turns negative.

In classic mode a log-scale chart races your bankroll against Kelly, half Kelly and double
Kelly on the same flips. In the unknown-bias mode only your line is shown during play: the
Bayes-Kelly line's moves would show how far the posterior has moved, which the estimate
question asks. The bias itself is shown only at the end.

At the end:

- **Same-flips race** of every strategy over the whole game.
- **Fan chart**: 1,000 simulated runs at your average fraction, with the middle 50% and 90%
  bands and the median, against Kelly's exact median. The runs use a seed made from the game
  itself, so the chart is the same each time and never touches the game's own flips; the
  terminal summary uses the same runs.
- **Mean against median**, exact over the game's length for your fraction and half, full and
  double Kelly: $`\mathbb{E}[W_n] = W_0(1 + f(2p - 1))^n`$, the median from the median number
  of heads, and the chance of ending below the start. In the unknown-bias mode these rows use
  the true bias.
- **Posterior** (unknown-bias mode): the $`\mathrm{Beta}(a + h, b + t)`$ density at the start,
  after 10 flips, halfway and at the end, with the true bias marked.

Settings: classic or unknown bias, the chance of heads (classic), flips, the starting bankroll
and an optional cap.

## Mental maths

In sprint and test mode the page runs its own fast flow: a big prompt, an answer box that
stays focused, Enter to answer and Esc to skip. The next question appears at once. A one-line
result (right, or wrong with the answer, and your time) sits under it, with the worked method
one click away. Only answering time counts, as in the terminal. A bar shows the session time
left, and a ring fills up to the current question's target time. If the clock runs out
mid-question, the question is skipped.

Untimed practice, and any session with training wheels (which turn the clock off), uses the
shared question card with the full reveal after every answer.

While you play the page also shows how likely each category is to come next. These are the
adaptive sampler's weights,

```math
w_c \propto \frac{\bar t_c}{T_c} \cdot \frac{\text{wrong}_c + 1}{n_c + 2},
```

mixed with a 25% even floor, so slow and error-prone categories come up more. None of this
depends on the current question's answer.

At the end:

- **By category:** right, wrong and skipped, and mean time against the target.
- **Every answer:** time taken for each answer in order, with its target, marked right
  (filled dot), wrong (cross) or skipped (ring).
- **What the sampler learned:** each category's weight at the start of the session and now.
- **To review:** every wrong or skipped question with the answer and the worked method; the
  first five are open and the rest fold away.

In the timed modes a right answer goes in the moment you type it: the page asks the server,
key by key, whether the text so far is right (`POST /api/sessions/<id>/probe`, which answers
only yes or no, uses the game's own tolerance, logs nothing, and works only for games that
opt in, which is mental maths). Enter still sends anything else. The timer is three rings, one
inside the other: amber up to the target time, then red, with the next ring starting inside.

Settings: sprint, test or practice; which categories to ask; adaptive on or off.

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
  rebinding, where a website points its own name at `127.0.0.1` to talk to local servers.
  `--allow-host` adds exact names you choose, for that run only (for Tailscale); it takes no
  wildcards, ports or schemes;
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
   (`Visual`, `screen`, `boardAnswers`, `foldSheet`, `options`). Shared pieces come from `core.js`
   (React handles, the server call) and `cards.js` (playing cards).
3. Import it in `static/app.js` and add it to `GAMES`.
4. Add the game's name to `WEB_GAMES` in `web/server.py`. The server serves every `.js`,
   `.css`, `.png`, `.svg` and `.webmanifest` file in `static/`, so there is no file list to update.
5. Test the view, and play it through the server with scripted answers against `Session`.
