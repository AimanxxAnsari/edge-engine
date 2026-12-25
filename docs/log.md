# Edge Engine — Decision, Design & Work Log

One combined log. Newest entries at the bottom of each section.
Tags: **[DECISION]** = a choice made and why · **[DESIGN]** = how something is built · **[WORK]** = what was done.

---

## 2026-11-22

**[WORK]** Reviewed the research notes (kept private). Checked the key numbers (Kelly growth rates, backgammon shot table, Kuhn equilibrium, flush-draw equity, card variance, Lichess formulas): all correct. Two small issues in the I18 table, §5.5: the "16 vs 10" index wording contradicts itself, and the "15 vs 10 surrender" row shows no actual deviation.

**[DECISION] D-001: `local-brain/` is never pushed.** It is listed in `.gitignore`, enforced by local `pre-commit` and `pre-push` hooks, and written into `CLAUDE.md` and Claude's memory as a permanent rule. *Why:* it holds private research notes and the per-phase teaching PDFs. Everything else (code, plan, this log) lives in the repo.

**[DECISION] D-002: one game per phase.** Phase 0 is foundations, then phases 1–7 are Mental Maths, Kelly, Blackjack, Market Making, Poker, Backgammon and Chess, in the report's order. After each phase: a teaching PDF in `local-brain/pdfs/` and an entry in this log. *Why:* finishing small modules completely beats having many half-built ones.

**[DECISION] D-003: the game brains are built from scratch (Python standard library + numpy).** No Stockfish, no poker evaluator package, no gnubg, no chess.js for the logic. *Why:* the learning and the portfolio value are in building the engines. *Consequences:*
- The language for the brains becomes **Python**, not TypeScript as in the report.
- The chess engine will be much weaker than Stockfish, so "game review" grades moves against our own engine. Stockfish may be used *only outside the app* as a test oracle, never shipped.
- Without bundled GPL code there's no GPL obligation. Licence: see D-005.
- Testing libraries (pytest) are tooling, not "brain", so they're allowed.

**[DECISION] D-005: MIT licence.** *Why:* nothing GPL is bundled (engines are from scratch), so the simplest permissive licence works.

**[DECISION] D-006: terminal interface first.** Each game is playable in the terminal before any web front end. *Why:* keeps the focus on the engines and the maths; a web UI can be added later on top of the same Python code. Built with the standard library only.

**[WORK]** Created the repo: README (short description + a section per game), `.gitignore`, `CLAUDE.md`, and git hooks blocking `local-brain/`. Wrote `docs/action-plan.md` and this log, first inside `local-brain/`, then moved both to `docs/`: `local-brain/` is only for private files.

**[DECISION] D-007: repo is public.** Confirmed by the user.

---

## 2026-11-22 — Phase 0: Foundations

**[DESIGN] Phase 0 design.** Shared code that every game sits on. No game yet; a small dice demo module exercises the full loop.

*Layout.* `src/edge_engine/` (src layout, so tests run against the installed package, not the working folder). Modules:

| Module | Job |
|---|---|
| `rng` | Seeded generator, replayable from `(seed)` or a saved state |
| `prob` | n-choose-k, binomial, hypergeometric, Monte Carlo with standard error |
| `scoring` | Error measures and per-question scoring |
| `core` | `Question`, `Kind`, and the `GameModule` contract |
| `loop` | predict → reveal → score → log, independent of the terminal |
| `storage` | SQLite session and answer log, per-category stats |
| `terminal` | Answer parsing and the terminal front end |
| `modules/dice` | Demo module: two dice, four question kinds |

*RNG: xoshiro256\*\*.* 256 bits of state, 64-bit outputs, period 2^256 − 1, passes BigCrush, about ten lines of code. The seed is expanded into the four state words with SplitMix64, which is what the authors recommend (it guarantees a state that is not all zeros). Outputs are reduced to a range by rejection sampling on the top bits (no modulo bias). Floats use the top 53 bits: `(x >> 11) · 2^-53`, uniform on [0, 1). Python's `random` is not used anywhere, so a seed gives the same game on every Python version.

*Probability.* `n_choose_k` uses the multiplicative formula, `r = r·(n−k+i) // i`, which stays an exact integer at every step. Binomial and hypergeometric functions work with `Fraction` inputs, so tests can check exact values. Monte Carlo uses Welford's online mean and variance and reports `SE = s/√n`.

*Module contract.* `init(rng, config) → state`, `legal_actions(state)`, `apply(state, action) → state`, `is_terminal(state)`, `result(state)`, `questions(state)`, `truth(state, q)`, `explain(state, q)`. The state is whatever the game wants; the loop never looks inside it.

*Question kinds and scoring.*

| Kind | Answer | Error | Correct when | Points |
|---|---|---|---|---|
| point | number | \|a − t\| | error ≤ tolerance | 1 / 0 |
| decision | one of the choices; truth is EV per choice | EV lost = best EV − chosen EV | EV lost = 0 | 1 / 0 |
| probability (forecast) | p in [0, 1]; truth is the outcome 0/1 | Brier (p − o)² | — (not defined) | 1 − Brier |
| interval | (lo, hi) at level 1 − α | interval (Winkler) score | truth inside | 1 / 0 |
| speed | number | \|a − t\| | error ≤ tolerance | min(1, target/seconds) if correct, else 0 |

Forecast questions are about something that has not happened yet, so the loop scores them **after** the next action, against the new state. Everything else is scored straight away.

*Storage.* SQLite file at `~/.edge_engine/history.db` (override with `--db`). Tables `sessions(id, module, seed, config, started_at, ended_at)` and `answers(session_id, question_id, kind, category, prompt, answer, truth, error, points, correct, seconds, created_at)`. Answers and truths are stored as JSON.

**[DECISION] D-004: number left unused.** It was skipped by mistake on 22 Nov; kept empty so later IDs don't shift.

**[DECISION] D-008: xoshiro256\*\* seeded by SplitMix64.** *Why:* small, fast enough in pure Python, well tested, and it has published reference values to test against. PCG needs 128-bit multiplies, which are clumsier to read.

**[DECISION] D-009: no runtime dependencies yet.** Phase 0 needs only the standard library. numpy is added to `pyproject.toml` when the first module uses it. Dev tools: pytest, ruff.

**[DECISION] D-010: git hooks are tracked in `githooks/`** and turned on with `git config core.hooksPath githooks`, so the `local-brain/` block survives a fresh clone.

**[DECISION] D-011: forecasts resolve after the next action** (see the design above).

**[WORK] Phase 0 built.** Package `src/edge_engine/` with `rng`, `prob`, `scoring`, `core`, `loop`, `storage`, `terminal`, `cli` and the dice demo (`edge-engine play dice`). 60 tests, all passing; `ruff` clean. Checks include:
- xoshiro256\*\* and SplitMix64 against published reference outputs; seeded replay and state save/restore; chi-square tests on die rolls and on all six orders of a 3-item shuffle.
- `n_choose_k` against `math.comb` for n < 40; exact `Fraction` checks for binomial and hypergeometric; hypergeometric variance computed from the pmf equals the closed form.
- Monte Carlo on P(two dice ≥ 9) is within 4 SE of 10/36, and the reported SE matches √(p(1−p)/n).
- Full loop with a scripted perfect player, five rounds, 20 answers logged; forecasts are revealed after the roll; quitting mid-round drops the unresolved forecast and still closes the session.
- Terminal parsing of `0.25`, `1/4`, `25%`, intervals and choice prefixes; the CLI plays and prints per-category stats.

Other work: CI on GitHub Actions (Python 3.10–3.12, ruff + pytest); git hooks moved to tracked `githooks/` (tested in a throwaway repo: a commit with `local-brain/` is blocked); README updated (Getting started, layout, status, "Phase N" headings, "per-category stats" instead of "dashboard"); maths explainer `docs/phase-0-foundations.md`; private teaching PDF written.

*Bug found on the way:* `TerminalUI(input_fn=input)` bound `input` when the function was defined, so tests that patch `builtins.input` had no effect. It now looks `input`/`print` up at call time.

---

## 2026-11-22 — Phase 1: Mental Maths Speed

**[DECISION] D-012: one branch per phase, merged by pull request.** *Why:* CI runs before anything reaches `main`, each phase is one reviewable unit in the history, and a dead-end approach can be dropped by deleting the branch. No `develop`/`release` branches: that is team overhead.

**[DESIGN] Phase 1 design.**

*Categories and the truth function.* Nine categories: add, sub, mul, div, decimals, fractions, percent, estimation, odds. A generator draws the operands with the seeded RNG and stores them in `Question.params` (operands as strings such as `"0.3"` or `"3/4"`). A separate `solve(params)` computes the exact answer with `Fraction`. Generation and truth are separate functions, so the truth can be tested on its own.

| Category | Example | Target time | Tolerance |
|---|---|---|---|
| add | 347 + 486 | 5 s | exact |
| sub | 503 − 278 | 6 s | exact |
| mul | 47 × 8, 14 × 37 | 8 s | exact |
| div | 672 ÷ 8 | 8 s | exact |
| decimals | 0.3 × 0.7, 4.8 ÷ 0.6 | 10 s | exact |
| fractions | 3/4 + 1/6 | 15 s | 0.005 (so 3-decimal answers count) |
| percent | 15% of 240; 18 is what % of 72; change from 80 to 100 | 10 s | exact |
| estimation | 347 × 62, 8 214 ÷ 37 | 12 s | 2% of the answer |
| odds | 3 to 1 against → %; 20% → odds against; pot odds | 12 s | 0.5 percentage points (0.05 for odds) |

Percent answers are typed as plain numbers: for a percent question `25` and `25%` both mean 25.

*Modes.*
- **sprint**: 120 s, as many as you can, +1 per correct answer.
- **test**: 80 questions in 480 s, +1 correct, −1 wrong, 0 skipped (`s` skips).
- **practice**: 20 questions, no clock.

*The clock counts answering time only* (the sum of the time spent on each question). Reading the reveal and tips does not use up the clock. An answer that finishes after time has run out is logged (it is still practice data) but does not count towards the mode score.

*Adaptive sampling.* For each category c, with n answers, w wrong or skipped, and total time s against target T:

```
error rate  e = (w + 1) / (n + 2)            (Laplace smoothing)
time ratio  r = ((s + 2T) / (n + 2)) / T     (prior: two answers at the target time)
weight      raw = r · e
probability p = 0.75 · raw / Σ raw + 0.25 / C
```

With no data every category has e = 0.5 and r = 1, so the choice is uniform. The 25% uniform floor keeps every category in play. History from earlier sessions is loaded from SQLite and capped at the equivalent of 50 answers per category, so old results don't swamp new ones. Adaptive sampling can be turned off with `adaptive=false`.

*Tips.* Each question carries a general technique tip, shown only when the answer was wrong, skipped or slower than the target. The explanation (always shown) is a worked solution for those exact numbers.

**[DECISION] D-013: three small additions to the module contract.** `observe(state, question, score, seconds) → state` is called after each answer is scored, so a module can react to answers (clock, adaptive stats). `summary(state) → str` is printed at the end. `load_history(stats)` gives a module the logged per-category stats before a session. All three have no-op defaults, so the dice demo is unchanged. *Why:* the clock and adaptive sampling both need to see answers, and this is the smallest change that allows it without the module reading the terminal or the database itself.

**[DECISION] D-014: skippable questions.** `Question.skippable`; a skipped answer is stored as `null` with 0 points and `correct = NULL`, so it doesn't count in accuracy (accuracy is "right among attempted"). The adaptive weights do count skips as errors.

**[DECISION] D-015: module options from the command line** with `-o key=value` (for example `-o mode=test -o categories=odds,percent`), so the CLI does not need flags for every module.

**[WORK] Phase 1 built.** Package `src/edge_engine/modules/mental/`: `questions.py` (nine generators, `solve`, worked explanations, tips), `adaptive.py` (category weights), `module.py` (`MentalMaths`, modes sprint / test / practice). Core changes: `observe`, `summary` and `load_history` hooks (D-013); `Question.tip` and `Question.skippable` (D-014); `Rng.weighted_index`; the loop stops as soon as `observe` ends the game; CLI `-o key=value` (D-015) with option errors reported before a session is logged. 109 tests (49 new), all passing; ruff clean. New checks include:
- `solve` against 16 hand-worked answers (including pot odds for half-pot and pot-sized bets).
- 300 draws per category: whole positive answers for integer arithmetic, exact division, no trivial ×10 multiplications, short exact decimals, odds always "against" and in lowest terms.
- Adaptive weights: uniform with no data; slow + wrong > no data > fast + right; time and errors each raise the weight; the floor holds; sampling matches the probabilities (chi-square); history is capped at 50 answers.
- A simulated player who is slow and wrong on fractions sees fractions rise from about a third to over 60% of questions.
- Modes: a sprint at 2 s per answer gives exactly 60 questions; a late answer is logged but not counted; test mode scores +1/−1/0 and stops at 80; practice ignores time.

*Changes made after trying it:* multiples of 10 dropped from ×1-digit questions (30 × 7 is too easy); odds questions are always "against" and reduced (no "2 to 4 against"); repeating percentages shown as "≈ 66.67" instead of "200/3"; estimation explanations rewritten as "round, then adjust", since rounding both numbers was often more than 2% off (730 × 60 against 39,930).

*Left for later:* history is all-time (capped), not weighted by date; difficulty within a category is fixed. Both can be added without changing the contract.

---

## 2026-11-22 — Phase 2: Coin Flip with an Edge (Kelly)

**[DESIGN] Phase 2 design.**

*The game.* You start with $25 and bet on a biased coin, even money, for a fixed number of flips (default 50; `-o flips=300` for the full classic setup). Each flip you type a bet: `5` is $5 on heads, `-5` is $5 on tails, `20%` is 20% of your bankroll. The bet is the question: it is scored against the Kelly bet, the module records it through `observe`, and the "flip" action settles it. This needs no change to the loop.

*Modes.*
- **classic:** p = 0.6, known. Optional cap (`-o cap=250`): wealth stops at the cap, as in the original experiment.
- **unknown:** p is drawn from a Beta(5, 5) prior (mean 0.5, sd ≈ 0.15) and hidden. You must learn the bias from the flips; every 10 flips you are asked for your estimate of P(heads).

*Truth functions.*

| Quantity | Formula |
|---|---|
| Kelly fraction (net odds b) | f* = (b·p − q)/b; even money: 2p − 1 |
| Growth per flip | g(f) = p·ln(1 + b·f) + q·ln(1 − f) (signed f: negative = tails) |
| Mean final wealth | W0·(1 + f·(b·p − q))^N |
| Median / P(finish below x·W0) | exact: final wealth depends only on the number of wins k ~ Binomial(N, p) and rises with k |
| Kelly bet with a cap | min(f*·W, cap − W): never bet more than you need to reach the cap (a heuristic; the exact capped optimum needs dynamic programming and is out of scope) |
| Kelly bet with unknown p | posterior Beta(a + heads, b + tails); f = 2m − 1 with m the posterior mean. For one even-money bet, expected log wealth depends on p only through E[p], so this is exact for the next bet. |
| Drawdown (continuous approximation) | P(ever falling to x·W0) ≈ x^(2/c − 1) when betting c × Kelly |
| Gambler's ruin, fixed-size bets | (q/p)^(W0/bet), no time limit |

*Questions.*
- Before the first flip (classic mode): "Which fraction maximises growth?" (point, ±0.01) and "If you bet 30% every flip, what is the chance you finish below $25?" (point, ±0.05; exact binomial).
- Every flip: the bet (point; truth = Kelly bet; right if within 5% of bankroll). The explanation shows your growth rate against Kelly's.
- Unknown mode, every 10 flips: P(heads) estimate (point, truth = posterior mean, ±0.03).

*Same-flip comparison.* Shadow bankrolls (Kelly, half Kelly and double Kelly; in unknown mode Bayes-Kelly, Bayes half-Kelly and an oracle that knows p) are settled on the same coin flips as you. This takes luck out of the comparison.

*End of session.* Final bankrolls for you and the shadows, the coin's real bias, and a fan chart of 1,000 simulated runs at your average bet fraction.

*Lab.* `edge-engine lab kelly` prints, for a range of fractions: g(f), mean, median, P(finish below start), simulated drawdown risk with SE beside the approximation, a fan chart, and fixed-bet ruin. No input needed.

Money is kept in whole cents (integers), so no rounding drift builds up over 300 flips.

**[DECISION] D-016: the bet is a question, not an action.** The loop's actions are a short list of strings, and a bet is a number. Making the bet a scored question that `observe` records keeps the loop unchanged and gets bet sizing scored and logged for free.

**[DECISION] D-017: numeric answer ranges.** `params["min"]` / `params["max"]` make the terminal reject out-of-range answers (you can't bet more than you have), and `params["pct_base"]` makes `20%` mean 20% of that base.

**[DECISION] D-018: `edge-engine lab <name>`** for non-interactive analysis (tables, simulations, charts), kept outside the game contract.

**[DECISION] D-019: still no numpy.** 1,000 runs × 300 flips in pure Python takes well under a second, and the RNG has to be our own anyway.

**[DECISION] D-020: `observe` also receives the answer:** `observe(state, question, answer, score, seconds)`. This changes D-013. *Why:* the bet is the answer, and the module has to know the amount to settle it. The mental maths module only needed the score, so it simply ignores the new argument.

**[WORK] Phase 2 built.** Package `src/edge_engine/modules/kelly/`: `kmath.py` (Kelly fraction, g(f), zero-growth root, exact mean / median / P(below) from the binomial, drawdown approximation, gambler's ruin, Beta posterior and sampler), `sim.py` (paths, drawdown and fixed-bet ruin frequencies with SE, quantiles, text fan chart), `module.py` (`CoinFlip`, classic and unknown modes), `lab.py` (`edge-engine lab kelly`). Core and CLI: `observe` gets the answer (D-020); numeric answer ranges and `%`-of-bankroll input (D-017); dollar display; `lab` command (D-018); the summary now prints before the final "Session finished" line. 135 tests (26 new), all passing in under 2 s; ruff clean.

The "Done when" checks:
- f* = 0.2; g(0.1) = 0.0150, g(0.2) = 0.0201 and g(0.4) ≈ −0.0025 as in the research notes. The exact value of the last is −0.002447, so the notes round it up; the test allows ±0.00006 and also checks the formula itself.
- Simulation against exact: mean log growth per flip at f = 0.1, 0.2, 0.4 (within 4 SE of g); P(finish below start) at f = 0.3; mean final wealth at f = 0.1; fixed $5 bets against (q/p)⁵.

Other checks: mean, median and P(below) against brute force over all 2¹⁰ flip sequences; the Beta sampler's mean and variance; a perfect player's bankroll equals the Kelly shadow's to the cent; bets settle correctly on heads and tails; the cap ends the game and limits the Kelly bet; going all-in and losing ends the game; in unknown mode the estimate question comes every 10 flips and a perfect player matches Bayes-Kelly; a seed replays the session exactly.

*Changes made after trying it:* means of millions and billions are shown as `$3.22M` so the lab table fits; the fan chart's axis labels are aligned and the start row is labelled; the bet prompt shows a dollar hint instead of the probability hint; the summary's "Kelly growth" now uses the favoured side when the coin favours tails (it showed −0.24).

*Left for later:* the exact capped optimum (dynamic programming), variable-odds and multiple-bet modes.

---

## 2026-11-23 — Phase 3: Blackjack

**[DESIGN] Phase 3 design.**

*Rules* (all settable): decks (6), S17 or H17, blackjack 3:2 or 6:5, double after split, late surrender, resplitting (not aces), penetration 75%. The dealer peeks for blackjack (US rules), so every decision is evaluated given that the dealer does not have blackjack.

*EV solver* (`ev.py`). Cards are drawn independently from a fixed composition: the probability of each value 1–10.
- Dealer: recursion over (hard sum, has ace) → probability of 17, 18, 19, 20, 21, bust. The hole card is drawn conditioned on "no blackjack" when the upcard is an ace or a ten.
- Player: stand compares with the dealer distribution; hit is a recursion over (hard sum, has ace) taking the better of hit and stand after each card; double = 2 × (one card, then stand); surrender = −0.5.
- Split: per-hand value x = A + p·max(B, 2x), where A covers non-matching second cards, B keeps a matching card as a pair, and p is the chance of a matching card. Solving gives x = A / (1 − 2p) when resplitting pays. Split aces get one card each, and 21 on them is not a blackjack. This is the unlimited-resplit approximation; casinos usually stop at four hands, which changes very little.
- Three compositions: **infinite deck** (1/13 each, 4/13 tens); a **fresh shoe minus the known cards** (the player's cards and the dealer's upcard), averaged over every two-card hand that makes a total, which is how published "total-dependent" charts are built; and the **unseen cards** of the actual shoe, for count-dependent decisions.
- `comp_at_true_count(tc)`: per deck, 20 + tc/2 high cards and 20 − tc/2 low cards, spread evenly within each group. This is the average shoe at a given Hi-Lo true count.

*Checks before building the game:*
- The 6-deck table matches the published 4–8 deck basic-strategy chart (S17, DAS, late surrender) in every cell, and the H17 table matches in every cell including the six H17 changes (11 vs A, 15 vs A, 17 vs A, A7 vs 2, A8 vs 6, 8-8 vs A). The infinite-deck table differs only in two knife-edge soft doubles (A2 vs 5, A4 vs 4: EV margins 0.007 and 0.001), which is why the finite-shoe model is the default.
- Computed deviation indices against Schlesinger's Illustrious 18 and Fab 4 (*Blackjack Attack*): all 22 within 1.2 true counts, most within 0.5 (3 decks left, all two-card hands averaged).

*Hi-Lo.* 2–6 count +1, 7–9 count 0, tens and aces count −1. The running count covers the cards the player has **seen**: the dealer's hole card counts only once it is turned over. True count = RC / decks of unseen cards. The bet spread uses the floor of the true count: TC ≤ 1 → 1 unit, 2 → 2, 3 → 4, 4 → 6, 5 or more → 8.

*Modes.*
- **strategy:** decisions only, scored against EVs for a fresh shoe minus the visible cards (basic strategy).
- **count:** before each hand, the running count, the true count and the bet; decisions are scored against EVs for the actual unseen cards, so count-based deviations count as right. The explanation names the published index when there is one.
- **drill:** batches of cards with a timed running-count question each, plus true-count conversions ("RC +11, 2.5 decks left").

*Questions.* Each decision is a `decision` question whose truth is the EV of every legal action, so the error is the EV lost. Insurance is a decision (take / decline) whenever the dealer shows an ace, with truth from the exact chance that the hole card is a ten. In strategy mode, the first decision on a hard 12–16 also asks for the bust chance if you hit (exact from the composition). Keys: `h` hit, `s` stand, `d` double, `p` split, `r` surrender.

*End of session:* net units, EV lost (total and per 100 hands), decision accuracy and the three most expensive mistakes.

*Lab:* `edge-engine lab blackjack` prints the computed chart, the player's edge for the rules, the edge by true count, dealer bust chances by upcard, and computed against published deviation indices.

**[DECISION] D-021: scored against EVs, with the published indices as teaching aids.** In count mode the truth is the EV of each action for the actual unseen cards, which is more precise than any index table. The published indices are shown in the explanations, and the tests use them to check the solver.

**[DECISION] D-022: decision shortcuts.** `params["keys"]` maps single letters to choices, because "s" could mean stand, split or surrender.

**[DECISION] D-023: mutable game state for blackjack.** A round has a shoe, several split hands and a dealer, and the state moves through stages (bet, insurance, decision). The state object is updated in place and returned, which the loop allows (it only threads the state through). Phases 1 and 2 keep their immutable states.

**[WORK] Phase 3 built.** Package `src/edge_engine/modules/blackjack/`: `cards.py` (cards, hand totals, the shoe with a cut card, rules, Hi-Lo values), `ev.py` (dealer outcomes with peek; stand, hit, double, split with resplitting, surrender; the edge of a round; the compositions), `strategy.py` (chart codes, the total-dependent table, rendering), `count.py` (running and true count, bet spread, the published Illustrious 18 and Fab 4), `module.py` (`Blackjack`: strategy, count and drill modes), `lab.py` (`edge-engine lab blackjack`). Terminal: decision shortcut keys (D-022). 187 tests (52 new), all passing in under 5 s; ruff clean.

The "Done when" checks:
- The computed 6-deck chart equals the published S17 chart in all 340 cells, and the H17 chart (S17 with its six known changes) in all 340 cells.
- The full deck counts to 0: for 20 shuffled shoes cut at a random point, the count of the seen cards plus the count of the rest is 0; and the count drill ends every deck at 0.

Other checks: the infinite-deck chart differs from the published one only at A2 vs 5 and A4 vs 4; the dealer's bust chance showing a 6 agrees with a 40,000-hand simulation within 4 SE; H17 lowers the dealer's chance of 17 and raises busts; the house edge is 0.42%, and 6:5 costs exactly 0.3 × P(blackjack) × P(no dealer blackjack) ≈ 1.39%; the edge rises with the true count by 0.4–0.7% per count; insurance and all 21 published deviations are reproduced within 1.25 true counts. On a stacked shoe: blackjack pays 1.5 (or 1.2 at 6:5), dealer blackjack takes one bet, insurance pays 2:1, doubling, splitting eights with a double after the split, split aces with one card each (21 is not a blackjack), surrender, and H17 against S17 on the same cards. The hole card is not counted until shown; the bust-chance and insurance truths are checked against hand counts of the remaining cards; the bet answer sets the stake; a perfect player loses 0 EV over 150 hands in both modes.

*Found while building:*
- The first true-count composition gave aces and the 7–9 group a weight of 1 instead of 4 per deck, so the insurance index came out at 0. It was caught by comparing with the published +3.
- The previous hand's result was cleared before it was shown, so a blackjack on the first hand never appeared. It is now kept separately.
- Two of my test expectations were wrong (95 tens left, not 94; a script that returned only the answer); the code was right.

*Left for later:* exact composition-dependent EVs (drawing without replacement inside the recursion), the 4-hand resplit limit inside the EV, a bankroll curve with risk of ruin, and H17 deviation indices.

---

## 2026-11-23 — Phase 4: Market Making

**[DESIGN] Phase 4 design.**

*The contract.* A hidden quantity that settles at the sum of n items: dice (independent, 1–6) or cards (A = 1 … K = 13, dealt from one deck without replacement). Default: 4 items. The items are revealed one per round. Before each reveal you quote a two-sided market (bid, ask) and bots trade one lot at a time against it. After the last reveal the contract settles at the sum.

*Exact statistics* (`contract.py`, all with `Fraction`):

| | Dice, m hidden | Cards, m hidden from R unseen |
|---|---|---|
| Fair value | revealed + 3.5·m | revealed + m·μ, μ = mean of the unseen cards |
| Variance | m · 35/12 | m·σ²·(R − m)/(R − 1), σ² = population variance of the unseen cards |
| Distribution | convolution of m dice | dynamic programme over card values: ways to pick m cards with each sum, using C(count, k) per value, over C(R, m) |

The unseen cards include the hidden items, since from the player's view they are a random sample of what is left. (R − m)/(R − 1) is the finite-population correction: drawing without replacement makes the sum vary less.

*Bots* (one lot each; several per round; each is informed with probability α, default 0.3):
- **Noise trader:** values the contract at fair + U(−sd, sd). Buys at your ask if its value is above it, sells at your bid if below.
- **Informed trader:** has peeked at the next item to be revealed. Its value G = revealed + peeked + (m − 1)·(mean of the unseen cards without the peeked one). Trades only when your quote is wrong relative to G.
- At your position limit (default ±5), the side that would push you past it is pulled.

Against noise traders, a half-width h earns h per trade, and the chance of a trade on each side falls as (sd − h)/(2·sd), so very wide markets trade rarely. Informed traders trade exactly when you are wrong, so narrow markets lose to them. The best width is in between and grows with α. The lab measures this by simulation.

*Quote rules.* Bid below ask, and at most 2 standard deviations wide (`-o max_width=` in sds), so you can't avoid trading by quoting an absurd market.

*P&L breakdown (exact).* For trade i with sign s (+1 you bought, −1 you sold), price p, public fair value F at the time, trader's value G (= F for noise traders) and settlement S:

```
s·(S − p) = s·(F − p)  +  s·(G − F)  +  s·(S − G)
  P&L         spread     adverse selection   luck
```

The three parts telescope, so their sums add up to the total P&L exactly, which is the phase's test.

*Questions per round:* fair value (±0.05); standard deviation (±10%); from round 2, your P&L marked at the new fair value (±0.5); the quote (interval: right if fair value is inside your market; the error is an interval score with α = 0.5, so tight markets around fair value score best). Round 1 also asks for the chance the sum reaches a threshold (a binary option, priced exactly from the distribution, ±0.03).

*End of round:* the settlement value, every trade (who, side, price, fair value, the informed trader's view) and the breakdown into spread, adverse selection and luck, including by trader type.

*Lab:* exact statistics for dice and card sums, with and without replacement; simulated P&L per game against quote width and informed share, split into spread income and adverse selection.

**[DECISION] D-024: P&L in exact fractions.** Prices are converted to `Fraction` (a typed 9.3 becomes 93/10), so the breakdown can be tested for exact equality rather than closeness.

**[DECISION] D-025: the quote is scored on fair value and width, not on profit.** Profit in a single game is mostly luck. Being centred on fair value and not too wide is the skill; the breakdown at the end shows how the economics played out.

**[DECISION] D-026: interval answers can have a maximum width** (`params["max_width"]`), checked when typed.

**[WORK] Phase 4 built.** Package `src/edge_engine/modules/market/`: `contract.py` (fair value, variance with the finite-population correction, the exact distribution for dice and cards, the informed trader's value), `bots.py` (noise and informed traders, the position limit, `run_round`, the exact P&L breakdown), `module.py` (`MarketMaking`), `lab.py` (`edge-engine lab market`). Terminal: interval answers with a maximum width and `@` as a separator (D-026). 231 tests (44 new), all passing in under 5 s; ruff clean.

The "Done when" checks:
- A full game against mixed flow: a scripted player who answers correctly and quotes fair ± sd/2 completes all four rounds with every answer right, and the summary shows the settlement, the trades and the breakdown.
- The breakdown adds up exactly: over 25 random games (dice and cards, 40% informed, random off-centre quotes), spread + adverse + luck equals the total P&L as fractions, the total equals cash + position × settlement, noise trades have zero adverse selection, and noise + informed totals equal the whole.

Other checks: the distribution, fair value and variance against brute-force enumeration (dice, and cards with some revealed); the three-card variance over all 22,100 hands equals 3·14·49/51; the research notes' figures (10.5 and 8.75 for 3 dice, 7 and 14 for one card, ≈ 40.4 for three cards); the informed value equals the conditional mean; at half-width sd/2 noise traders trade with probability 1/2 (simulated within 4 SE); informed traders never trade against a market containing their value and always trade against one that doesn't; the position limit holds.

*Found while building:* my first informed-trader test said a peeked 6 makes 4 dice worth 17.5; it is 6 + 3·3.5 = 16.5, and the code was right. The lab's first, coarse grid of widths did not show informed traders widening the best market, so I added finer widths before stating it: the best half-width moves from 0.5 sd to about 0.6 sd for both dice and cards.

*Left for later:* several related contracts at once (sum, maximum, product) with consistency checks, Fermi-estimate markets, quotes for more than one lot, and an inventory-aware "fair" quote to score skew against.

---

## 2026-11-23 — Phase 5: Poker

**[DESIGN] Phase 5 design.**

*Games for the solver.*
- **Kuhn poker:** cards J, Q, K; ante 1; one betting round, bet size 1. Actions: p (check or fold), b (bet or call).
- **Leduc Hold'em** (Southey et al., 2005): cards J, J, Q, Q, K, K; ante 1; two rounds with bet sizes 2 and 4, at most a bet and a raise per round; one public card after round 1. A pair with the public card wins, else the higher card; equal ranks split. Actions: c (check or call), r (bet or raise), f (fold).

Cards are tracked by rank, with exact deal weights for card removal (Leduc: P(c1) = 1/3, P(c2 | c1) = (2 − [c2 = c1])/5, P(public | c1, c2) = (2 − [p = c1] − [p = c2])/4), giving 6 deals for Kuhn and 27 for Leduc.

*CFR solver* (`cfr.py`). The game tree is built once over public betting histories. Every node holds numpy arrays over all deals: chance weight, both players' reach, the info-set index of the player to act, and the payoff at terminals. One iteration of **CFR+** is a forward pass (reach probabilities under the current strategy), a backward pass (expected values), then regret updates `r(I, a) += Σ over deals in I of (opponent reach × chance) × (v(child a) − v(node))`, clipped at zero. Strategies come from regret matching on the positive regrets. The average strategy is weighted linearly by iteration, which is what makes CFR+ converge fast.

*Checking convergence.* A **best response** pass against a fixed strategy: at each of the responder's info sets, pick the action with the highest counterfactual value summed over the deals in that info set. Exploitability = (BR value of player 1 + BR value of player 2) / 2; it is 0 exactly at a Nash equilibrium. Kuhn must reach the game value −1/18 with near-zero exploitability, and its strategy must fall in Kuhn's one-parameter family (bet J with α, K with 3α, call a bet with Q with α + 1/3). Leduc must reach low exploitability.

*Hand evaluator* (`evaluator.py`). One pass over 5 to 7 cards: rank counts, suit counts, flush and straight checks (including the wheel A-2-3-4-5), giving a score that sorts category first, then the relevant ranks. Seven-card hands are evaluated directly, not as 21 five-card subsets. Checks: all 2,598,960 five-card hands give the known category counts (a slow test, run in CI), seven-card category frequencies against the known counts out of 133,784,560 by sampling, and tie-break cases.

*Equity* (`equity.py`). Exact enumeration of the remaining board for two known hands (990 boards from the flop, 44 from the turn), and Monte Carlo with standard error for preflop or against a random hand. Ties count half.

*Modes.*
- **kuhn / leduc:** play against a bot. The bot is the CFR equilibrium (default), or an exploitable style (`bot=station` always calls, `bot=maniac` always bets). Each of your decisions is scored against the **best-response value** of each action against that bot's actual strategy, given your card and what you have seen. So the truth is what beats *this* opponent, and against the exploitable bots the best play is not the equilibrium play.
- **spots:** Hold'em situations with both hands shown (an all-in): outs for the next card, equity to the river (exact), pot odds, call or fold (EV = equity × final pot − call), minimum defence frequency, and the break-even bluff frequency. The explanations compare the rule of 2 and 4 with the exact answer.

*Lab:* CFR convergence for Kuhn and Leduc (exploitability and value against iterations), the Kuhn strategy against theory, seven-card category frequencies, and some equity matchups.

**[DECISION] D-027: Hold'em as a spot trainer this phase; full multi-street play against rule-based bots deferred.** Every scored decision in this project has an exact truth. In a full Hold'em hand against a heuristic bot there isn't one: the best action depends on the bot's whole future strategy and range. Spots where both hands are shown have exact answers, while Kuhn and Leduc give the "play against a bot, scored exactly" experience. A heads-up limit Hold'em game against rule-based bots is recorded as follow-up work.

**[DECISION] D-028: numpy for the solver.** Vectorising each tree node over all deals keeps a CFR iteration on Leduc to a few milliseconds in Python. numpy is now a runtime dependency (D-009 said it would be added when first used).

**[DECISION] D-029: slow tests are opt-in.** `@pytest.mark.slow` tests (the exhaustive 5-card count) are skipped locally unless `--runslow` is given; CI always runs them.

**[DECISION] D-030: Phase 5 is stacked on the Phase 4 branch**, because PR #4 was still open. Its PR is retargeted to `main` once PR #4 is merged.

**[WORK] Phase 5 built.** Package `src/edge_engine/modules/poker/`: `games.py` (Kuhn and Leduc rules, deal weights by rank), `cfr.py` (tree over public histories with per-deal numpy arrays; forward and backward passes, CFR+, best response, exploitability), `evaluator.py` (5-7 card scores), `equity.py` (exact enumeration, Monte Carlo, outs, two-card hit chance), `module.py` (`Poker`: kuhn, leduc and spots modes; equilibrium, station and maniac bots), `lab.py` (`edge-engine lab poker`). Scoring: decision questions accept a tolerance, so EVs within it count as tied. numpy is now a runtime dependency (D-028), and a `slow` marker with `--runslow` is added; CI runs everything (D-029). 260 tests pass in about 10 s, plus the slow exhaustive test (8 s); ruff clean.

The "Done when" checks:
- **CFR converges.** Kuhn reaches −1/18 within 0.0005 with exploitability under 0.0002, and its strategy falls inside Kuhn's family (K bet = 3α, Q call = α + 1/3, second player's bluff and call 1/3). Leduc: exploitability decreases across checkpoints to under 0.0005, and the value is −0.0856, the published figure. Tree sizes match the literature: 12 and 288 information sets.
- **The evaluator** gives the known counts for all 2,598,960 five-card hands, the known seven-card frequencies by chi-square, and the same score as the best of 21 subsets for 3,000 random seven-card hands, plus ordering, kicker and two-trips cases.
- **Equity** from Monte Carlo agrees with exact enumeration within 4 SE on four spots; the two players' shares always sum to 1; from the turn, equity equals outs/44 exactly.

Other checks: the best response equals the best of all 64 pure strategies in Kuhn (against uniform and equilibrium opponents); Leduc rules (legal actions, raise cap, round change, contributions, payoffs); a perfect player is right on every decision in all three modes; over 600 hands, best-response play against the station and maniac bots earns its computed value (+1/3 per hand) within 0.15; the best play differs by bot (never bluff the station, call the maniac with a Q).

*Found while building:*
- Against the equilibrium bot, mixed actions differ only by CFR's rounding (0.0004 chips), so a correct bluff was marked wrong. Decisions now have a tie tolerance, and the explanation says when actions are indifferent, which is the point of a mixed equilibrium.
- Two of my test expectations were wrong (a full house that also held a pair of aces; a "maniac" value I wrote into the docs before computing it, +0.42, when it is +1/3); the code was right in both.

*Left for later:* heads-up Hold'em against rule-based bots (D-027), Monte Carlo CFR for bigger games, a 13×13 range grid for range questions, and win-rate variance tools.

---

## 2026-11-23 — Phase 6: Backgammon

**[DESIGN] Phase 6 design.**

*Board* (`board.py`). Always stored from the side to move: 24 points (index 0 = that player's 1-point), positive numbers are the mover's checkers and negative the opponent's, plus both bars and both borne-off counts. The mover always moves from 24 towards 1 and off; `flip()` turns the board round for the other player. Start: 2 on the 24-point, 5 on the 13, 3 on the 8, 5 on the 6 (167 pips each).

*Moves.* A single checker move with die d: from the bar first (entering on point 25 − d, if the opponent has fewer than two there); otherwise from any point to a point that is not blocked (two or more opponent checkers); landing on a single opponent checker hits it. Bearing off is allowed only when all 15 checkers are in the home board: with the exact die, or with a larger die from the highest occupied point. A play uses as many dice as possible (four for doubles). If only one die can be used, it must be the larger one when possible. Plays that reach the same position count once.

*Checking the move generator* ("perft-style"). A second, deliberately simple generator (absolute board, a list of 15 checker positions per side, every rule checked directly, every die order tried) must produce the same set of resulting positions for every roll over hundreds of positions from random games. Depth-1 and depth-2 counts from the opening are recorded. Hand-made cases cover: a closed board (no entry), the larger-die rule, the bear-off rules, hitting from the bar, and doubles that cannot all be played.

*Shots.* The number of the 36 rolls that hit a given blot is counted with the real move generator for the opponent, so blocked points and bar rules are taken into account. With an empty board in between it must give the classic table: 11, 12, 14, 15, 15, 17, 6, 6, 5, 3, 2, 3 for distances 1-12.

*Bots* (`bots.py`):
- **random:** any legal play.
- **heuristic (0-ply):** the play whose resulting position scores best on a hand-written evaluation: pip lead, exposure of blots (the number of rolls that could hit each, weighted by how far back a hit sends it), made home points and the bar point, anchors, the longest prime, opponent checkers on the bar, and checkers off.
- **1-ply:** for each candidate, average over the opponent's 21 distinct rolls of their best reply under the same evaluation.
- **td:** a small neural network (198 inputs in Tesauro's encoding, 40 hidden units) trained by temporal-difference learning in self-play, with numpy. `edge-engine lab backgammon -o train=N` trains it and saves the weights under `~/.edge_engine/`.

*Bear-off and the cube* (`bearoff.py`). With all checkers in the home board and no contact, each side's number of rolls to finish is a distribution, computed exactly by recursion (each roll is played to minimise expected rolls) and cached. P(the player on roll wins) = Σₙ P(on roll needs exactly n) × P(other needs more than n − 1). This is the standard one-sided method: exact under minimum-expected-rolls play, which is very close to the best play for winning chances.

Cube decisions use the dead-cube, money-play maths (no gammons in a bear-off where both sides have borne off):
- No double: 2p − 1.
- Double: the opponent picks the smaller of take, 2(2p − 1), and drop, +1.
- Take when the doubler's chance is at most 75% (the 25% take point).

The explanations also cover why owning the cube moves the real decisions (the doubling window of roughly 70-78%). For longer races the **8-9-12 rule** is used: lead = (trailer's pips − leader's pips) / leader's pips; double at 8% or more, redouble at 9%, take up to 12%. These questions are marked as rule-of-thumb answers.

*Modes.*
- **play:** a game against a bot. Each of your plays is a decision scored against the engine's evaluation. That is the engine's opinion, not exact equity, and is labelled so. When you leave a blot you are asked how many rolls hit it (exact).
- **shots:** positions from random games: pip counts, and how many rolls hit your blot.
- **cube:** bear-off positions (exact winning chances; double? take?) and races (8-9-12 rule).

**[DECISION] D-031: checker play is scored against the engine's evaluation, not exact equity.** Backgammon equity is not computable exactly in the middle game. The scores are honest about being an engine's opinion. The exact parts (shots, pip counts, bear-off chances, dead-cube decisions) carry the teaching.

**[DECISION] D-032: the TD network is optional.** Training takes minutes in pure Python, so it is a lab command with saved weights, not part of the default game. Its test is marked slow.

**[WORK] Phase 6 built.** Package `src/edge_engine/modules/backgammon/`: `board.py` (positions from the side to move, `flip`, pips, legal plays, results, a text board), `shots.py` (hitting rolls by the real move generator, the open-board table), `bots.py` (evaluation, random, greedy 0-ply, 1-ply, `play_game`), `bearoff.py` (exact one-sided distributions, win chances, dead-cube values, the 8-9-12 rule), `td.py` (196-40-1 network, gradient, TD(0) self-play training, save and load), `module.py` (`Backgammon`: play, shots, cube), `lab.py` (`edge-engine lab backgammon`, optional training). Terminal: long decision lists show "a number from 1 to n" and only the best play in the reveal. 282 tests pass in about 16 s, plus the slow ones (exhaustive five-card count, TD training); ruff clean.

The "Done when" checks:
- **Perft-style move counts:** the fast generator and an independent reference generator give identical sets of resulting positions for all 21 rolls in 250 positions from random games (5,250 cases), and for the opening (447 plays in total; 16 for 3-1). Hand-made positions check the closed board, the larger-die rule, the bear-off rules (including bearing off from the highest point with a larger die) and the use-both-dice rule.
- **The shot table** 11, 12, 14, 15, 15, 17, 6, 6, 5, 3, 2, 3 is reproduced by the move generator; blocked points and bar entry are tested separately.
- **The bot beats random:** the heuristic bot wins at least 30 of 40 games (it won 37 of 40 in the lab and about 90% in general). The TD network, trained for 1,000 self-play games, wins at least 32 of 40 (slow test).

Other checks: bear-off expectations by hand (1.25 rolls for one checker on the 6-point; 4/36 to clear two from the 6-point in one roll), the bear-off win chance against a 3,000-game simulation under the same policy (within 4 SE), cube values (take and drop equal at 75%; with a dead cube, doubling beats not doubling exactly when p > 50%), the 8-9-12 rule, the TD gradient against finite differences, a TD update moves the estimate towards its target, and full sessions in all three modes.

*Found while building:*
- At a learning rate of 0.1 the TD network had not started to learn after 1,500 games; at 0.3 it learns within 1,000 for every seed tried, and beats the heuristic bot in 55-82% of games after 1,000-2,500. The default is 0.3.
- A turn with exactly one legal play produced a "choice" of one option; forced plays are now made automatically.
- Five of my own test expectations were wrong and the generator right: a roll stored as (1, 3), a bear-off with two legal results, a position where both dice could not be used, a 6-2 that still hits by playing the 2 first, and 14 (not 12) rolls entering from the bar onto a blot on the 3-point.

*Left for later:* a live-cube model (cube ownership, gammons) and cube decisions inside play mode, Keith count, rollouts for middle-game positions, and a "which play leaves the fewest shots" question.

---

## 2026-11-23 — Phase 7: Chess

**[DESIGN] Phase 7 design.**

*Board* (`board.py`). A 0x88 board: 128 squares, of which the 64 with `square & 0x88 == 0` are real, so "off the board" is a single bit test. Pieces are signed ints (white positive: pawn 1 … king 6). The board also tracks the side to move, castling rights (4 bits, cleared by a mask whenever a king or rook square is touched), the en passant square, the move clocks, both king squares, and a Zobrist hash (random 64-bit keys from our RNG, updated with each move). Moves are packed ints (from, to, promotion, flags).

*Legal moves.* Generate pseudo-legal moves (pawn pushes, double pushes, captures, en passant, promotions to four pieces, knight and king steps, sliding rays, castling through empty and unattacked squares), then make each one and reject it if the mover's king is attacked; undo restores everything from a stack. FEN in and out; SAN out (disambiguation, `x`, `=Q`, `+`, `#`, `O-O`) and in (matched against the legal moves); a PGN reader that skips headers, comments, variations and annotation marks.

*Perft* (the "Done when" check). Counting all legal move sequences to a fixed depth must match the published numbers for the standard test positions (chessprogramming.org): the start position, "Kiwipete" and positions 3-6, which between them exercise castling (including through check), en passant (including the pinned case), promotions and checks. Fast depths run in every test; deeper ones are a slow test.

*Engine* (`engine.py`). Negamax with alpha-beta pruning; iterative deepening; a transposition table keyed by the Zobrist hash (depth, score, bound, best move); quiescence search over captures with stand-pat; move ordering (table move first, then captures by most valuable victim / least valuable attacker, killer moves, history scores); mate scores that prefer shorter mates; draws by the fifty-move rule, repetition and insufficient material. Evaluation: material (100/320/330/500/900), piece-square tables (the "simplified evaluation function"), a king table that blends from middle game to endgame by remaining material, and +30 for the bishop pair.

*Game review* (`review.py`), with the formulas Lichess publishes:

```
win%     = 50 + 50 × (2 / (1 + e^(−0.00368208 × centipawns)) − 1)
accuracy = 103.1668 × e^(−0.04354 × (win% before − win% after)) − 3.1669
```

Each position of the game is searched once. A move's "before" is the best score in its position and its "after" is the negated score of the next position, both for the player who moved. Mates count as ±10,000 centipawns. Classes, by win% lost: **Best** (the engine's own move), **Excellent** < 2, **Good** < 5, **Inaccuracy** < 10, **Mistake** < 15, **Blunder** ≥ 15. The 5/10/15 thresholds equal Lichess's 0.1/0.2/0.3 on its −1 to +1 winning-chances scale. Game accuracy is the plain mean of move accuracies (Lichess blends weighted and harmonic means; ours is simpler, and says so).

*Modes.*
- **play:** a game against the engine. Each of your moves is a decision scored by the engine (each legal move searched to the set depth), labelled as the engine's opinion. The end of the game shows the review of your moves and the game in PGN.
- **drills:** board vision with exact answers. How many legal moves a given piece has; the material balance; how many checking moves the side to move has; mate-in-one puzzles from a built-in set, each verified by exhaustive search in the tests.

*Lab:* the perft table, the engine on the mate puzzles, and the review of a game (a built-in public-domain miniature, Morphy's "Opera Game" of 1858, or any PGN file with `-o pgn=path`).

**[DECISION] D-033: 0x88 mailbox rather than bitboards.** Python ints make bitboards possible, but 0x88 is easier to read and to get right, and perft correctness matters more than speed here.

**[DECISION] D-034: the engine is weak and says so.** Pure-Python search reaches about 3-4 plies in a few seconds, far below Stockfish. Reviews and move scores are labelled as this engine's opinion at the stated depth. Stockfish is never bundled (D-003).

**[WORK] Phase 7 built.** Package `src/edge_engine/modules/chess/`: `board.py` (0x88 board, pseudo-legal generation, make/undo stack, Zobrist hashing, legal moves and captures, outcomes, FEN, SAN in and out, PGN reader and writer, perft), `engine.py` (evaluation with piece-square tables and a blended king table; negamax alpha-beta, iterative deepening, transposition table, quiescence, check extension, move ordering; per-move scoring), `review.py` (Lichess win% and accuracy, move classes, game review and its table, the Opera Game), `module.py` (`Chess`: play and drills), `lab.py` (`edge-engine lab chess`). Terminal: a typed answer that exactly matches a choice or key wins before case-insensitive matching (so `bxc3` and `Bxc3` stay different), and questions can give their own hint. 313 tests pass in about 22 s, plus 8 slow ones; ruff clean.

The "Done when" checks:
- **Perft:** all six standard positions match the published counts at depths 1-3 in every run and at depth 4 in the slow test (start, Kiwipete, positions 3-6; about 10.5 million positions in 23 s). They matched on the first run.
- **Legal, sensible games:** the engine finds every built-in mate in one (each puzzle is also checked exhaustively to have a mate), a mate in two with two rooks, and wins a hanging queen. In games against random moves every engine move is legal, and it is ahead by at least 5 points of material, or has won, by move 30.
- **PGN review:** the Opera Game parses (33 plies, queenside castling, checks and mate) and is reviewed; the final Rd8# and the queen sacrifice Qb8+ are classed Best; a PGN file given with `-o pgn=` is reviewed by the lab.

Other checks: incremental Zobrist hash against recomputation and undo after every legal move in 15 random games; FEN round trips; SAN round trips (SAN and UCI) for every legal move in 10 random positions; castling SAN, promotions, file and rank disambiguation; en passant removes the right pawn; castling rights after a rook move; no castling through an attacked square; checkmate, stalemate, insufficient material, fifty-move rule, threefold repetition; PGN with comments, variations and annotation marks; the Lichess formulas (50% at 0 cp, symmetry, 63.6 and 40.0 accuracy for 10- and 20-point drops) and the class thresholds; full trainer sessions.

*Found while building:*
- Before the check extension, the engine could not see a mate just past its horizon: before 16.Qb8+ in the Opera Game it gave 45% instead of a forced mate, because mates were only detected inside the main search. Searching one more ply when in check fixed it, at almost no cost.
- Typing a move that wasn't legal gave the message "choose a number from 1 to 28", which is wrong for chess; questions can now supply their own hint and error text.
- One test position of mine was illegal (Black already in check with White to move); the code was right.

*Left for later:* a stronger engine (null-move pruning, late-move reductions, better evaluation), "find the best move" puzzles from your own blunders, an evaluation-graph view, and the Lichess game-accuracy weighting.

---

## 2026-11-23 — Phase 8: Training wheels and a Claude tutor

**[DECISION] D-035: Phase 8 adds a learning layer across all seven games, in two parts.** 8a, training wheels: a learning mode that shows the answer before you act. 8b, a Claude tutor that answers questions about the current position, built on 8a. *Why:* the scored modes test you; there was no mode for learning a game you don't know yet. Requested by the user.

**[DECISION] D-036: scored modes stay predict-then-reveal.** Training wheels is a separate mode with a separate log, so it never affects scores, stats or the adaptive question mix. In scored modes the tutor (8b) may give a hint that does not reveal the answer before you commit, and such answers are logged as "assisted"; full explanations come after the reveal. *Why:* the research notes' "crutch problem": seeing answers before committing stops you learning, so it must be a deliberate choice.

**[DESIGN] 8a, training wheels.** `edge-engine play <game> --wheels`.
- **Before each question:** the truth (the same exact truth function as the scored mode), the worked explanation and the technique tip, plus any extra teaching the game adds through a new optional hook, `lesson(state, question)`.
- **After you type an answer, before it counts:** what it would score against the truth, plus game-specific feedback from a second optional hook, `judge(state, question, answer)`. Examples: the growth rate of your proposed bet in the coin flip, how many shots your chosen backgammon play leaves, the expected profit of your quote against noise traders. If the answer is not right you may keep it (Enter) or type another; nothing is played until you confirm.
- **Forecast questions** (about an outcome that hasn't happened yet) never show their outcome in advance.
- **Separate log:** sessions are logged under `<game>:wheels`, so `edge-engine stats` shows practice separately and the mental-maths adaptive weights never see it.
- **Time:** modules receive `wheels=True` in their config, so they can drop time pressure (mental maths becomes untimed).

Both hooks have empty defaults, so a game gets the generic behaviour without any changes.

**[WORK] 8a built: training wheels.** `--wheels` on `edge-engine play`. The loop passes each question an `Aid` (truth, explanation, lesson, and a judge that scores an answer before it counts); forecasts carry no truth. Wheels sessions are logged as `<game>:wheels`. New optional hooks `lesson` and `judge` on the game contract. The terminal shows `learn:` lines before asking, and after an answer shows `check:` lines; a wrong answer, or any answer with game feedback, can be kept with Enter or replaced. Game-specific parts:
- Mental maths: untimed (a fixed 20 or the given number of questions).
- Coin flip: your bet's growth rate against Kelly's, with a warning when an over-bet shrinks you despite the edge.
- Market making: the exact expected profit per trader of your quote. For noise traders, the chance each side trades times the edge; for informed traders, averaged over every value the next item could take; then mixed by the informed share.
- Backgammon: the engine's top three plays with the shots each leaves, and the same for your choice.

The other games use the generic aid, whose explanations already carry the useful numbers (blackjack and poker EVs with chart and equilibrium hints, chess top moves). 321 tests pass (8 new); ruff clean.

Checks: the aid carries the truth for every question except forecasts; wheels sessions are logged separately and do not reach the adaptive history; a sprint under wheels runs the fixed 20 questions; the market judge matches the formula by hand (noise profit h(sd − h)/sd at a centred half-width h; informed loss −4/6 per trader against a ±1 quote on 4 dice); the terminal shows the lesson first and supports keeping, changing and comparing answers; the CLI flag and stats rows.

*Found while trying it:* a correct answer with useful feedback (a market quote's economics) was accepted immediately, so you could not compare widths. Answers with feedback now always offer "keep or try another".

**[DESIGN] 8b, the Claude tutor.** `--tutor` on `edge-engine play`; type `?` or `? question` at any prompt.
- **Grounding:** each request carries the screen, the question and its choices, and recent reveals. In training wheels it also carries the exact answer, explanation and lesson. The system prompt (cached) holds the tutor's rules and the game's public `docs/` explainer. The rules say every number must come from the game data or be simple arithmetic on it.
- **Scored modes:** the answer is never sent before the player commits ("Answer: HIDDEN"); the tutor is told to hint at the method; an answer given after a hint is marked *assisted* in the reveal, the summary and the history file (new `assisted` column, added automatically to old history files).
- **API:** the official `anthropic` SDK as an optional extra (`.[tutor]`, CI installs it); `claude-opus-5-5` by default (`--tutor-model`), effort low, streaming, the system prompt cached, the server-side refusal fallback on (`fallbacks: "default"`), a short rolling conversation (12 exchanges). Token use and an estimated cost are shown at the end. Credentials come from `ANTHROPIC_API_KEY` or an `ant auth login` profile and are never logged.
- **Failures never break a game:** missing package, credentials, network or a refusal show a one-line message and the game carries on.

**[DECISION] D-037: the tutor is a teaching layer, not a brain.** All truths stay in the from-scratch engines (D-003); Claude explains them. That keeps the project's rule intact and keeps the tutor's numbers right.

**[DECISION] D-038: tests never call the API.** A fake client records each request, so the tests check exactly what would be sent (e.g. no answer in scored mode) at no cost.

**[WORK] 8b built.** `src/edge_engine/tutor.py` (context, rules, request, streaming, usage and cost, error messages); the loop accepts an optional "assisted" flag from the ask function and stores it; the terminal handles `?`, passes reveals to the tutor and marks assisted answers; CLI flags `--tutor` and `--tutor-model`; `docs/phase-8-learning.md`. 331 tests pass (10 new); ruff clean.

Checks (fake client): in a scored session the request says the answer is hidden and does not contain it, the answer is marked assisted (in the results and in the database), and later answers are not; in training wheels the exact answer and explanation are sent and nothing is marked assisted; the request uses `claude-opus-5-5`, low effort, the refusal fallback and a cached system prompt that holds the rules and the docs explainer and nothing from `local-brain/`; the conversation and reveals carry over to the next question; cost arithmetic against the price table; credential and network errors and refusals give a message without breaking the game or marking the answer assisted; the tutor-off message; old history files gain the new column; the CLI end to end.

*Not checked here:* a live call to the API. No credentials were available in this environment, so the first real run will be the user's own; the request shape follows the current SDK (2.12) and its documentation.

*Found while building:* adding the assisted flag changed `ask` to return three values, which broke four existing tests that unpacked two; they now unpack three. My first fake client streamed words without their spaces; the tutor code was right.

---

## 2026-11-23 — Documentation: formulas in the README and every explainer

**[WORK] Typeset maths across the docs.** Each game section in the README now carries its key formula. The explainers for phases 0-8 have their formulas written as maths, inline `` $`…`$ `` and display ` ```math ` blocks, both of which GitHub typesets, plus derivations that had only been described in words. Examples: modulo bias and expected tries; the Fisher–Yates product; binomial moments; the Brier minimum; the identities behind each mental-maths technique; the Kelly first- and second-order conditions and the $`c(2-c)`$ parabola; the gambler's-ruin recurrence; the blackjack solver's recursions and split equation; the finite-population correction derived from the covariance; CFR and CFR+ updates and exploitability; counting derivations of all nine five-card categories; the shot-count formula; the TD update; 0x88, Zobrist and alpha-beta; the review formulas. Currency in prose is escaped (`\$`) so it is never read as maths. Every file was rendered with GitHub's own Markdown API to check that the maths is recognised and no price is swallowed. The README's games table lost its phase and status columns, and the Status section was removed at the user's request; a link to the foundations explainer moved to "How it works".

**[DECISION] D-039 (correction): the cost of 6:5 blackjack is 1.35%, not 1.39%.** The exact value is $`0.3 \times \tfrac{8}{169} \times (1 - \tfrac{8}{169}) = 0.01353`$; the explainer and the Phase 3 teaching PDF had used 0.98 instead of 0.953 for P(no dealer blackjack), and the test's tolerance (±0.0005 around 0.0139) was loose enough to pass either. Found while writing the formula out in full. The explainer and PDF are corrected, and the test now checks 0.01353 to ±0.00001. Earlier log entries that quote 1.39% are left as written.

*Checked while writing:* every worked number in the new formulas against the code or a direct calculation (the poker hand counts all reproduce 2,598,960 exactly; the backgammon shot formula gives 11, 12, 14, 15, 15, 17; the evaluation weights and the 6,200 phase constant match the code; the market-judge formula matches `quote_economics`).

**[WORK] Maths fix: no `\operatorname`.** GitHub's maths renderer refuses `\operatorname` ("The following macros are not allowed: operatorname"), which the explainers used 22 times (Var, SD, Cov, lcm, median, perft, legal, rotl, sig). All are now `\mathrm{…}`, which renders the same, and the one `\mathbin` became plain spacing. Reported by the user.

---

## 2026-11-23 — Phase 9: a local web app beside the terminal

**[DECISION] D-040: add a web front end, local only, and keep the terminal.** Both are front ends on the same engines, history file, training wheels and tutor. It runs on the user's own machine (`edge-engine serve`, bound to localhost); no hosting, no accounts, and the tutor's API key stays in the server process. A web framework is allowed: the "from scratch" rule (D-003) covers the engines, solvers and truth functions, not the user interface.

**[DESIGN] 9a, the resumable session.** `run_session` ran a whole session in one call and blocked inside `ask()` for each answer; a web request can't wait like that. The play loop is now a `Session` object that the caller steps through:
- `session.screen` and `session.screen_id`: the description of the current game state, and a counter that changes whenever a new state begins, so a front end knows when to redraw.
- `session.question`: the question waiting for an answer (`None` once the game is over); `session.aid()` gives the training-wheels aid for it.
- `session.answer(answer, seconds, assisted)`: score and log the answer, let the game observe it, and move on (taking the game's action once all of a state's questions are answered); returns the turns revealed by this answer. That is usually one, none for a forecast (its outcome comes later), or several when an action resolves earlier forecasts.
- `session.quit()` and `session.finish()`: stop early, close the logged session, and produce the `SessionResult`.

The semantics are exactly those of the old loop: a state's questions are fetched once when the state begins, forecasts are scored after the next action, and if `observe` ends the game during a batch, the game stops once that batch is answered, before any action. `run_session` is now a short loop over `Session` with the same signature, so the terminal and every existing test are unchanged.

**[DECISION] D-041: prove the refactor changes nothing.** The existing tests must pass without edits, and a new test plays every game twice with the same seed and scripted answers, through `run_session` and step by step through `Session`, and requires identical turns, results and summaries.

**[WORK] 9a built: the resumable session.** `loop.py` now has a `Session` class (screen and screen id, current question, training-wheels aid, `answer()` returning the revealed turns, `quit()`, `finish()`), and `run_session` is a short loop over it with the same signature and behaviour. Nothing else in the terminal, CLI or games changed for the refactor. 354 tests pass (22 new): all 332 existing tests unchanged, and the new `tests/test_session.py`.

The equivalence checks:
- **Permanent test:** 17 game configurations covering every game and mode, plus training wheels with logging, are played twice with the same seed and scripted answers (mostly right, every third wrong, forecasts mixed), through `run_session` and step by step through `Session`. They must give identical turns (question, answer, truth, score, explanation), reveal order, screens, results and summaries, and identical rows in the history file.
- **One-off check against the code before the refactor:** the old loop, loaded from `main`, and the new `Session` gave identical results in 51 of 51 runs (the 17 configurations × 3 seeds).
- **Session behaviour:** the question order of a round, forecasts revealed only after the action, a finished session refusing further answers, and quitting dropping an unresolved forecast.

*Found while testing:* chess crashed whenever the player had exactly one legal move (for example a single way out of check), because a choice of one is not a valid question; this was true before the refactor too. Forced moves are now played automatically and noted ("You have only one legal move: Kxa2."), both during a game and at its start, as backgammon already did. A test starts from a position whose only legal move is Kxa2.

**[DECISION] D-042: the Claude tutor stays in the terminal games; the web app goes straight to real visuals.** No API or hook for the tutor in the web app. The web app skips a text-only first version and builds proper visuals game by game (tables, boards, charts). Decided by the user on 23 Nov 2026; the README's new "Web app (in progress)" section says so.

**[DECISION] D-043: the web app can also be hosted on AWS, for the owner's use only.** Pages on S3 behind CloudFront, the Python server (`edge-engine serve`) on EC2, access restricted to the owner. It is built and tested locally first; deployment is a later milestone, written as scripts in the repo with no keys or account details in it, and nothing is created in the AWS account without the owner's approval. This replaces "local only" in D-040; the terminal games are unaffected. No API key is needed on the server, because the tutor is terminal-only (D-042).

**[DECISION] D-044: nothing paid; D-043 withdrawn.** The owner does not want to pay for hosting, so the AWS plan is dropped the same day it was made. The web app runs locally (`edge-engine serve` on `127.0.0.1`). A free GitHub Pages version may be tried later; since GitHub Pages serves static files only, that version would run the engines in the browser with Pyodide (Python and numpy compiled to WebAssembly), with history in browser storage. To keep that open, the front end will talk to the engine through one small adapter with two possible implementations: the local server (built first) and Pyodide (only if the GitHub Pages test happens).

---

## 2026-11-29 - Phase 9b: the local server and the page shell

**[DESIGN] 9b, a server over `Session` and one game end to end.**
- **`edge-engine serve`** runs a small server on `127.0.0.1` (port 8765 by default) and opens the browser. It holds live `Session`s in memory, keyed by a random id, and logs to the same history file as the terminal (`<game>` and `<game>:wheels`). `--no-log` and `--no-open` work as expected.
- **Split in two.** `SessionPool` (start, get, answer, check, quit) holds the logic and knows nothing about HTTP, so it is tested directly. The request handler only turns requests into pool calls and results into JSON.
- **The view.** `web/views.py` turns a session into plain JSON: the screen, the picture data, the waiting question (never its truth), the training-wheels aid, the running score and, once the game is over, the result. Answers and truths are formatted by the terminal's own functions, so both front ends say the same thing.
- **Answers are typed text,** parsed on the server by the terminal's `parse_answer`, so `1/4`, `25%` and `0.25` work in both places and a bad answer comes back as a plain message without changing anything.
- **Endpoints:** `GET /api/games`; `POST /api/sessions` (game, seed, wheels, options); `GET /api/sessions/<id>`; `POST /api/sessions/<id>/answer` (text, seconds); `POST /api/sessions/<id>/check` (training wheels: what an answer would score, logging nothing); `POST /api/sessions/<id>/quit`.
- **A new optional hook, `visual(state)`,** gives the page the data it draws (dice, cards, boards). The default is empty, so no game has to change. It must never contain what the player is about to be asked.
- **The page** is React, written with htm (JSX-like tagged templates that need no compiler). Its one `api()` function is the engine adapter from D-044: a Pyodide version would replace only that function.
- **Dice is the first page:** two SVG dice with the last roll, the round and target, and the 36-outcome grid with the target region shaded. A question card per kind (buttons for decisions, a slider for forecasts, a timer for speed questions), the training-wheels panel with "keep it" or "try another", the reveal panel and the session summary.

**[DECISION] D-045: React from a CDN, no build step.** Chosen by the user on 29 Nov 2026 over plain JavaScript and over React with a Vite build. React 18.3.1 (the last line with browser-ready UMD files), ReactDOM 18.3.1 and htm 3.1.1 load from unpkg.com, pinned to exact versions with subresource-integrity hashes, so a changed file is refused by the browser. The cost: the page needs an internet connection when it loads; without one it says so and points to the terminal games.

**[DECISION] D-046: the server uses the Python standard library only, single-threaded.** Chosen by the user on 29 Nov 2026 over FastAPI. No new dependencies, and with one player a single thread is enough; it also means the SQLite file and the sessions are never touched by two requests at once. Protections, because a local server can still be reached by other websites through the browser:
- it binds to `127.0.0.1` only, with no option to widen it;
- it refuses any request whose `Host` is not `127.0.0.1` or `localhost` (blocks DNS rebinding);
- every POST must be `application/json`, which another site cannot send without a CORS preflight that this server never approves (blocks cross-site form posts);
- a strict Content-Security-Policy, request bodies capped at 64 KB, `seconds` checked to be between 0 and a day, and at most 20 live sessions (the oldest is closed and its log entry ended);
- static files come from a fixed list, never from a path in the request.

**[DECISION] D-047: a page shows nothing the player is about to be asked.** The dice grid gives the count away, so it appears only after the count question is answered, or straight away with training wheels on. The `visual` hook carries only what the terminal screen already shows.

**[WORK] 9b built.** `src/edge_engine/web/` (`server.py`, `views.py`, `static/index.html`, `app.js`, `style.css`), the `visual` hook in `core.py` and for the dice demo, `edge-engine serve` in the CLI, static files shipped as package data. `docs/phase-9-web.md`. 384 tests pass with `--runslow` (22 new in `tests/test_web.py`); ruff clean.

Checks:
- **Same play as the terminal:** the same seed and typed answers through the pool, and through the real HTTP server, give the same question order, revealed turns, points and result as `Session` directly.
- **Logging:** sessions are logged as `dice` and `dice:wheels` and closed at the end; `check` logs nothing; a full pool closes its oldest session's log entry.
- **Refusals:** other hosts (403), form posts (415), bad JSON, wrong field types, out-of-range seconds, bad answers and unknown routes (400 or 404), games without a page yet, a finished session; a game bug comes back as a 500 and the server keeps going.
- **Pages:** served with the security headers, scripts pinned with integrity hashes, no path tricks.
- **In a real browser** (headless Chrome driven over the DevTools protocol, not part of CI): a full three-round game and a training-wheels game, in light and dark themes and at phone width (390 px, no sideways scrolling). A bad answer shows "not a number", the grid appears after the count, the forecast is revealed after the roll, and the console has no errors other than that deliberate 400.

*Found while trying it:* the browser asked for `/favicon.ico` and got a 404 (the page now declares an empty icon); "0 of 0 rolls hit their target" before the first roll (now hidden until there is a roll).

*Not checked:* browsers other than Chrome; the page with no internet connection (it should show the offline message; the check is simple but untested).

---

## 2026-11-29 - Phase 9c: the chess page

**[DESIGN] 9c, chess in the browser.**
- **Board:** an SVG board with the pieces drawn as Unicode chess glyphs, coloured by CSS. Last move and check are shaded; it flips when you play Black. Coordinates sit on the edge squares in the opposite square colour, so they read in both themes.
- **Moving:** click a piece to see its legal destinations (dots, or rings on captures), then click one. A promotion opens a small picker. The move is sent as its SAN through the same question card as every other answer, so training wheels ("keep it" or "try another") and the typed fallback (`Nf3` or `g1f3`) work unchanged.
- **Around the board:** the engine's last moves, the move list, an eval bar, and a review graph of win% for you after each of your moves against the best move, with mistakes and blunders marked.
- **Drills:** board vision drills outline the piece being asked about and answer in the text box; mate-in-one drills are answered on the board and face the side to move.
- **Game page settings:** the picker now shows each game's own options (dice: rounds; chess: mode, colour, engine depth).
- **`Chess.visual(state)`** returns the pieces by square, the side to move, the last move, the checked king, whether to flip, and, for play, the move list, the log and the review rows.

**[DECISION] D-048: the page only gets what is already public.** Legal moves are sent only when the question is "your move" (play and mate drills). Board vision drills ask how many moves a piece has, so there they are never sent. The eval bar shows win% after *your last move*: that number was already revealed in the review, so the bar costs no extra search and hints nothing about the position you are about to move in.

**[DECISION] D-049: no best-move arrow.** The roadmap planned one after each reveal. By the time a move is revealed the engine has replied and the board has moved on, so an arrow would point into the wrong position. The reveal names the best move and the top three, and the review graph shows how much each move cost.

**[DECISION] D-050: pieces are Unicode glyphs, not a drawn set.** Allowed by the roadmap and free of any piece-set licence. Solid glyphs are used for both sides and coloured white or black with an outline, and U+FE0E asks the browser for text rather than emoji. The look depends a little on the system's symbol font.

**[WORK] 9c built.** `Chess.visual` with `_board_view` and `_moves_view`; chess added to the server's web games; `app.js` gained the board, eval bar, review graph, move list, per-game settings and answers made on the picture; chess styles in light and dark. 391 tests pass with `--runslow` (7 new); ruff clean.

Checks:
- **Same play:** three moves through the pool and through `Session` with the same seed give the same reveals and move list; UCI (`g1f3`) is accepted over HTTP as well as SAN.
- **Visual:** the move list equals the question's choices; all four promotions are offered; the checked king is marked; playing Black flips the board and shows the engine's opening move; the review only lists moves already made; drills never send moves for the counting questions, and mate drills face the side to move.
- **In a real browser** (headless Chrome over the DevTools protocol, not in CI): a game as White played by clicking (piece selection shows the two pawn moves, the move list, eval bar and graph update), a typed bad move refused, stopping shows the summary with the PGN; a game as Black on a flipped board; drills with training wheels through to a mate-in-one; light and dark themes; phone width with no sideways scrolling.

*Found while trying it:* the eval bar filled with the white piece colour, which read wrongly when playing Black (now the accent colour); coordinates were hard to read on dark squares in the dark theme (now the opposite square colour); mate drills with Black to move were shown from White's side (now flipped).

*Not checked in a browser:* the promotion picker (the server side, all four promotions, is tested); browsers other than Chrome.

---

## 2026-11-29 - Phase 9d: the blackjack page

**[DESIGN] 9d, blackjack in the browser.**
- **Table:** a felt panel with the dealer's cards (the hole card face down until it is turned over), your hand or split hands with their totals, bets and flags (doubled, surrendered, split), the active hand outlined, the rules, net units and cards left in the shoe.
- **Cards** show ranks only. The engine has no suits, so drawing them would invent information.
- **The last hand** stays on screen card by card with its results, because counting players need to see every card.
- **Count mode:** after you answer the running count, true count and bet for a hand, a line shows those revealed values while you play it.
- **Training wheels:** a basic strategy chart for the table's rules, coloured by action, with your hand's cell outlined. It folds away (closed at first) so the question stays near the top.
- **Drill mode:** the cards to count, drawn as cards.
- **Keyboard:** decisions with a short list of choices get one-letter keys where the game defines them (blackjack: h, s, d, p, r; insurance: t, d), shown on the buttons. Long lists such as chess moves get none.
- **`Blackjack.visual(state)`**, and two new state fields: `wheels` (read from the session config) and `prev_table` (the last finished hand, written when a hand ends).

**[DECISION] D-051: the live count is never sent.** The running count after the cards on the table is the next hand's first question. The page only shows counts already revealed for the current hand, built from the reveals it has received.

**[DECISION] D-052: the strategy chart comes with training wheels only.** The chart is static for a set of rules, so showing it in scored play would give most decisions away. Without wheels the reveal after each decision already names the chart's play.

**[WORK] 9d built.** `Blackjack.visual` and `_chart_view`, the `_hand_view` helper, `prev_table` and `wheels` in the state; blackjack added to the web games; `question_view` gained `keys`; `app.js` gained playing cards, the table, the last hand, the count line, the chart and keyboard shortcuts. 398 tests pass with `--runslow` (7 new); ruff clean.

Checks:
- **Same play:** a four-hand session through the pool and through `Session` with the same answers gives the same points and net result.
- **Visual:** the hole card is hidden while play goes on; the last hand is shown in full; in count mode no count appears anywhere in the visual over twelve answers; with wheels the outlined chart cell is the same play the explanation names; drills send exactly the cards in the question; shortcuts exist for blackjack decisions and not for chess moves or dice.
- **In a real browser** (headless Chrome, not in CI): three strategy hands answered with buttons and with the keyboard, a wheels session with the chart, a count-mode hand with the count line, the drill; light and dark; phone width with no sideways scrolling (the chart scrolls inside its own box); no console errors.

*Found while trying it:* the chart, about forty rows, pushed the question far down the page; it now folds away and remembers being opened.

*Not checked in a browser:* split hands and insurance taken (both are covered by the engine's own tests and the visual's data); browsers other than Chrome.

---

## 2026-11-29 - Phase 9e: the backgammon page

**[DESIGN] 9e, backgammon in the browser.**
- **Board:** an SVG board from your side (you are X, the dark checkers, moving from 24 to 1; your home board is bottom right), with numbered points, the bar, a bear-off tray, stacks above five shown with a number, and the dice (all four for doubles).
- **Building a play by clicking:** click one of your checkers (outlined when it can move), then a destination dot, once per die. The board updates as you go, used dice grey out, and Undo starts again. The last move sends the play's name through the same question card as any other answer. Short lists of plays also show as buttons, and the text box suggests plays as you type.
- **Every order works.** `legal_plays` keeps one move order per resulting position (13/10 10/5 and 13/8 8/5 are the same play). The page receives a tree of *every* legal order, each path ending at the name of the play it reaches, so whatever order you click is accepted. The search for those orders is now its own function, `legal_sequences`, used by both `legal_plays` and the page, so the rules live in one place.
- **Drills:** the shots drill outlines the blot being asked about; the bear-off drill draws both home boards with the checkers already off in the trays; the race drill shows the two pip counts as bars. Cube questions are buttons with keys (`d`, `n`, `t`).
- **`Backgammon.visual(state)`** and a new state field, `wheels`.

**[DECISION] D-053: pip counts and shots are shown with training wheels only.** The game asks for both: your pip count every few turns and in the drills, and how many rolls hit a blot after your play. With wheels the page shows both pip counts and the number of hitting rolls under each of your single checkers; without, neither is sent.

**[DECISION] D-054: send every legal move order, not just one per play.** The alternative, matching clicks against one stored order per play, would reject correct plays clicked in a different order. The worst case found over 400 positions and all 21 rolls is 2,329 orders (a 1-1); as a tree with shared starts this is small, and the opening position is about 5 KB.

**[WORK] 9e built.** `legal_sequences` split out of `legal_plays` (the 23 backgammon tests pass unchanged); `Backgammon.visual`, `_board_view` and `_play_tree`; backgammon added to the web games; `app.js` gained the board, the click builder, dice, the race view, buttons for short play lists in board games, suggestions for long lists, and one place (`shortPrompt`) that trims move lists from prompts. 403 tests (5 new) and ruff.

Checks:
- **The tree is right:** over six games, every legal play is reachable, every path uses the same number of dice, and replaying each path with the page's own move rules (written again in Python in the test: bar is 25, off is 0, a lone enemy checker is hit) lands exactly on that play's position.
- **Nothing early:** no pips or shots without wheels, the exact pip counts and shot numbers with them; the shot question's blot is the one outlined, and no move tree is sent then.
- **Drills:** the bear-off board matches the drill's checkers and the trays hold the rest; the race shows the leader's and trailer's pips.
- **Same play:** ten answers through the pool and through `Session` give the same scores and boards.
- **In a real browser** (headless Chrome, not in CI): plays built by clicking over several turns, Undo, the shot question after a play, wheels with pips, the shots, bear-off and race drills with their buttons; light and dark; phone width with no sideways scrolling; no console errors.

*Found while trying it:* the dice did not show which ones were used while building a play; they now grey out.

*Not checked in a browser:* entering from the bar and bearing off by clicking (both are in the tree test, which replays every path); browsers other than Chrome.

---

## 2026-11-29 - Phase 9f: the poker page

**[DESIGN] 9f, poker in the browser.**
- **Kuhn and Leduc table:** your card face up, the bot's face down, Leduc's public card once the second round starts, the pot and what each of you has put in, the actions so far, your seat and the bot's style. Decisions are buttons with keys (`k` check, `b` bet, `c` call, `f` fold, `r` raise).
- **Your last decision:** a bar for each action showing how often the equilibrium strategy takes it at that spot, next to what each action is worth against this bot. Actions within the tie tolerance of the best are marked; when two are tied, the bars show the mix that makes the opponent indifferent.
- **The last hand:** both cards (and Leduc's public card), the actions and the result.
- **Hold'em spots:** your hand, the villain's (shown), the board and the bet, with suited cards. Your outs and an equity bar appear once you have answered those questions.
- **Cards** now carry a suit when the engine has one (Hold'em `As`); blackjack and Kuhn cards stay rank only.
- **`Poker.visual(state)`**, with two new state fields: `prev_table` (the finished hand, written in `_settle`) and `last_decision` (written in `observe`). In spots, `apply` now resets the answer count for each spot, so the page can release the outs and then the equity.

**[DECISION] D-055: the page gets each answer only after it is revealed.** The bot's card is never sent during a hand. The last-decision bars use only the numbers the explanation already showed (EVs and the equilibrium mix). In spots, the outs are sent after the outs question and the equity after the equity question; the pot-odds, call and MDF answers are not drawn at all, because they are simple arithmetic on numbers the page has and the reveal explains them.

**[WORK] 9f built.** `Poker.visual`, `_decision_view`, `_paid` (Kuhn: an ante of 1 plus 1 per bet or call; Leduc: the rules' own `contributions`), the state fields above; poker added to the web games; `app.js` gained the poker table, the decision bars, the last hand, the spot table and suited cards. 409 tests pass with `--runslow` (6 new); ruff clean.

Checks:
- **Hidden cards:** over fifteen answers in Kuhn and in Leduc the visual never holds the bot's card, and the pot always equals what the two seats put in; the Leduc public card is present exactly when the hand is in its second round.
- **Kuhn pot:** `pb` puts in 1 and 2, `pbb` 2 and 2.
- **Decision bars:** each action's EV and mix match the explanation's text to the printed precision, and the mix adds up to 1.
- **Spots:** nothing before the outs answer, the outs after it, the equity after the next, and both cleared for the next spot.
- **Same play:** a three-hand Leduc session through the pool and `Session` gives the same scores and result.
- **In a real browser** (headless Chrome, not in CI): Kuhn and Leduc hands with buttons and keys, the bars and the last hand, a spot through the outs and equity; light and dark; phone width with no sideways scrolling; no console errors.

*Found while trying it:* on a phone the mix label ("78% mix") wrapped onto two lines; it is now just the percentage, with the legend explaining it.

---

## 2026-11-29 - Web app: one file per game

`static/app.js` had grown to 1,082 lines with five games in it, and market making (9g) would add a few hundred more. It is now split into ES modules, still with no build step: the browser loads them itself.

| File | Holds |
|---|---|
| `core.js` | the React handles, `api` (the engine adapter, D-044), small formatters, and `ready` (false when the CDN scripts did not load) |
| `cards.js` | the playing card, used by blackjack and poker |
| `dice.js`, `chess.js`, `blackjack.js`, `backgammon.js`, `poker.js` | each game's picture; the default export is the game's `GAMES` entry |
| `app.js` | the shell: questions, reveals, the picker, the play screen |

**[DECISION] D-056: browser ES modules, one per game, no bundler.** `index.html` loads `app.js` with `type="module"` and the browser fetches the rest through `import`. React stays a pinned global from unpkg (D-045). The server's file whitelist is now built once at start-up from the `.js` and `.css` files shipped in `static/`, so a new game module needs no server change; nothing outside that folder is ever served. Rejected: a bundler (adds a build step the project has avoided so far), and plain scripts sharing a global object (works, but the dependencies between files would be invisible).

**[WORK] Split done.** The code was moved, not rewritten: the files are the old sections with imports and exports added. One cross-game dependency turned up (backgammon draws its dice with the dice page's `Die`), now an explicit import. A new test follows every `import` from `app.js` and checks each file is served as JavaScript; `/static/index.html` is checked to stay unreachable. 410 tests pass with `--runslow`; ruff clean.

Checks in a real browser (headless Chrome, not in CI): every game played through its driver script with no script errors, light and dark, phone width; with unpkg.com blocked the offline note still appears.


---

## 2026-11-29 - CLAUDE.md kept local

**[DECISION] D-057: `CLAUDE.md` is no longer tracked.** It holds instructions for Claude Code on this machine and is now listed in `.gitignore`. The `local-brain/` rule (D-001) is unchanged: `.gitignore` and the `githooks/` hooks still enforce it. Earlier commits still contain the file; history was not rewritten.


---

## 2026-12-05 - Phase 9g: market making page

The market making game gets its page. Choices made with the user before building: a price ladder for quoting, the live numbers shown only once answered, three end-of-game charts (P&L split, width against profit, position and P&L path), and every game option on the start screen.

**[DECISION] D-058: each number appears only after its question is answered that round.** Fair value, sd and the marked P&L are asked every round, so `MarketState.answered` records which categories have been answered since the last reveal and `visual` sends each one only after its answer. The exact distribution of the sum waits for the sd answer, since its spread gives the sd away. During play the page gets the side and price of last round's trades but never which traders were informed or what they saw; the hidden items are never sent. The ladder is centred on fair value, which by then has been answered.

**[DECISION] D-059: quotes go in on a price ladder, with typing kept.** Click a bid, then a higher ask; the band between shades in and the width is checked against the round's limit. The ladder submits through the same picture-answer path chess and backgammon use, so training wheels still check the quote first. Steps are 0.5, or 1 when the widest allowed market is large (cards), so the ladder stays about twenty rows. Rejected: two number boxes alone (no picture of width) and centre plus width sliders (you never name prices, as you would in an interview).

**[DECISION] D-060: the end-of-game numbers come from the engine.** `end_view` returns the exact split (spread, adverse selection, luck) overall and by trader type, the position and marked P&L after each round, the expected profit per trader against half-width for the opening round (`quote_economics` on centred markets from 0 to 1.2 sd), and for each round's quote its expected profit next to the best centred width on a 0.01 sd grid. The page only draws these.

**[WORK] 9g built.** `MarketMaking.visual`, `end_view`, `width_curve`, `_quote_review`; the state now keeps `answered`, `quotes` and `path`; the card distribution is cached because the page redraws often. `static/market.js` holds the board, the ladder and the charts (hand-drawn SVG, end labels with a colour stroke so each line is named where lines meet, hover titles on the marks). The start screen gained decimal options (`type: "float"`). 415 tests pass with `--runslow` (5 new); ruff clean.

Checks:
- **Hidden until answered:** over whole dice and card games, fair value, sd, the distribution and the mark are present exactly when answered this round; nothing in the visual names informed traders, their peeks or the hidden items.
- **Exact split:** spread + adverse + luck equals the settled P&L, noise plus informed equals the total, noise adverse selection is zero, and the path ends at the settled P&L.
- **Known answer:** with no informed traders every curve point equals $h(\sigma - h)/\sigma$ (to 1e-6, since prices snap to fractions with denominator at most 10,000) and the best half-width is 0.50 sd in every round.
- **Same play:** a three-card game through the pool and `Session` gives the same scores, result and split.
- **In a real browser** (headless Chrome over its debugging protocol, not in CI): dice and card games played through the ladder at desktop and phone width, light and dark; no script errors and no sideways scrolling.

*Found while trying it:* the card ladder ran to 37 rows (now whole-point steps); the three curve labels piled up where the lines meet (now each label carries its line's colour); the paired charts were unreadable on a phone (charts now draw in a narrower box there); position ticks showed fractions (now whole numbers); a missing space in "sold2".


---

## 2026-12-05 - Phase 9h: coin flip page

The Kelly game gets its page. Choices made with the user before building: a fraction slider with a side, the growth curve only once the Kelly fraction is known, the comparison strategies live in classic mode only, and four end views (same-flips race, fan chart, mean against median, posterior).

**[DECISION] D-061: the growth curve is drawn only once the Kelly fraction is known.** Each flip asks for your bet, and the truth is the Kelly bet; the curve $g(f)$ peaks exactly there. In classic mode the opening question asks for $f^* = 2p - 1$ and reveals it, so `KellyState.known` turns on and the curve is sent from then on. In the unknown-bias mode the fraction changes with the posterior every flip, so the curve comes only with training wheels (`wheels` in the config, as blackjack and backgammon do).

**[DECISION] D-062: in the unknown-bias mode the comparison strategies wait for the end.** The Bayes-Kelly bankroll moves by its fraction each flip, which would show how far the posterior has moved, and every tenth flip asks for that estimate. During play the page gets only your own path; the bias, the other paths and the posterior come with the end of the game. Classic mode shows them live, since its fraction is already known.

**[DECISION] D-063: the fan chart uses a seed made from the game, not the game's random stream.** The page asks for the end view more than once, and the old summary drew its fan from the game's own generator. Now `_fan_seed` hashes the bias, length, start and the flips that happened, and `_fan_paths` (cached) simulates from that. The page and the terminal summary show the same runs, the chart never changes on a refresh, and looking at the page never moves the flips (tested).

**[DECISION] D-064: one shared chart module.** `static/charts.js` now holds the axes, the line chart, shaded bands, reference lines and a log scale; the market page imports it too. The right margin grows with the longest end label, and end labels are pushed back inside the plot when several lines end low.

**[WORK] 9h built.** `CoinFlip.visual`, `growth_curve`, `end_view`, `_posterior_view`; the state keeps every bankroll path, the flips and whether the fraction is known. `static/kelly.js` holds the coin, the race, the bet slip and the end views. A game entry can set `summaryText: false` when its page draws everything the terminal summary prints (Kelly's summary includes a text fan chart that does not render as text in the browser). 423 tests pass with `--runslow` (8 new); ruff clean.

Checks:
- **Hidden until known:** in classic mode the curve is absent before the Kelly answer and present after; in the unknown-bias mode the curve, the bias and the other strategies are absent all game without wheels; with wheels the curve's fraction is $|2m - 1|$ for the posterior mean $m$.
- **Known answers:** the curve peaks at 0.2 for $p = 0.6$ with growth $0.6\ln 1.2 + 0.4\ln 0.8$, and $g = 0$ at the zero-growth fraction; over 300 flips from \$25 the table gives Kelly's median \$10,504, double Kelly's about \$12, Kelly's chance of ending below the start 4.4% and its mean $25 \times 1.04^{300}$, matching the Phase 2 explainer.
- **Paths:** every strategy's path ends at its bankroll after every flip, with a cap.
- **Fan:** identical on repeated views; a game played while the page is viewed gives the same result and summary as one that is not.
- **Same play:** an unknown-bias game through the pool and `Session` gives the same scores and result.
- **In a real browser** (headless Chrome, not in CI): classic and unknown-bias games through the slider at desktop and phone width, light and dark; no script errors and no sideways scrolling.

*Found while trying it:* end labels were cut off (the margin now fits the longest), the flip axis showed half flips, axis money labels were too long, the posterior labels ran off the bottom, the oracle's long name squeezed the race, and the terminal's text fan chart was mangled on the page (now left out there).


---

## 2026-12-05 - Phase 9i: mental maths page

The last game gets its page; every game now plays in the browser. Choices made with the user before building: a fast flow in the timed modes and the full reveals in practice, the clock, score and adaptive weights on screen, four end views (scorecard, every answer, weight shift, mistakes), and mode, categories and adaptive as options.

**[DECISION] D-065: the timed modes run their own question flow.** A sprint is about speed, and the shared card (reveal panel, answer box, separate skip button) costs seconds between questions. A game entry can now set `ownsQuestion(view)`; when it returns true the shell hands the game the raw answer call and leaves out the shared card and the reveal panel. Mental maths does this when the clock runs and training wheels are off: Enter answers, Esc skips, a one-line result shows the last answer with its working one click away. Practice and training wheels keep the shared card, because there the explanation is the point. When the session clock reaches zero mid-question, the page sends a skip.

**[DECISION] D-066: the sampler's weights are shown live.** They depend only on past answers, never on the current question, so they give nothing away, and they show the adaptive sampling working. The opening weights are kept in the state for the end screen.

**[WORK] 9i built.** `MentalMaths.visual`, `end_view`, `weights`; the state keeps every answer (`Answer`: category, question, answer, result, time, whether it was in time) and the opening weights. `static/mental.js` holds the header, the fast question, and the end views. The start screen gained two option types: a checkbox list (`multi`, sent as the comma list the terminal takes) and an on/off box (`bool`). 429 tests pass with `--runslow` (6 new); ruff clean.

Checks:
- **Nothing early:** the visual during play has a fixed set of fields (clock, counts, target time, weights) and never the question's operands or answer.
- **Fast flow only when timed:** sprint and test without wheels; never practice, never with wheels.
- **End view adds up:** the scorecard's right, wrong and skipped match the state's counts; every wrong or skipped answer is in the review with the exact answer; the opening weights match those stored at the start.
- **Looking changes nothing:** a session viewed after every answer asks the same questions as one that is not; without adaptive sampling the weights are even.
- **Options:** categories and adaptive from the page reach the game as the terminal ones do.
- **Same play:** a practice session through the pool and `Session` gives the same scores and result.
- **In a real browser** (headless Chrome, not in CI): 80-question tests through the fast flow (Enter and Esc) and a practice session through the shared card, desktop and phone width, light and dark; no script errors and no sideways scrolling.

*Found while trying it:* a rough session left a review list dozens long (now the first five, the rest folded), the weight bars were scaled to the largest so 14% looked full (now with headroom), and the scorecard ran off a phone screen (the counts and the time now share columns).


---

## 2026-12-05 - A new look, and chess takebacks

The pages worked but looked like settings forms. The user asked for a much more attractive site and an undo button in chess. Choices made with the user: a trading-desk identity, game tiles with side-by-side play, and takebacks that still count.

**[DECISION] D-067: a trading-desk design system.** Slate surfaces in three levels (ground, panel, raised) rather than identical cards, one amber accent (`#F2A93B`) for actions and key figures, cyan for secondary data, IBM Plex Sans with its condensed cut for headings and Plex Mono only for the big live figures. A light variant (pale steel desk, white panels, a darker amber for text) follows the system setting. Rejected: a graded-notebook look and a casino-floor look (offered; the user chose the desk). The chart colours were re-validated on the new dark panel (all checks pass).

**[DECISION] D-068: the fonts ship with the app.** Loading them from Google Fonts would have needed the security policy loosened. Instead five WOFF2 files (about 94 KB, Latin subset, from the fontsource packages) and the licence sit in `static/`; the server now serves `.woff2` as `font/woff2`. The page needs nothing new from the internet.

**[DECISION] D-069: the shell is laid out for play.** A sticky desk bar on every screen (wordmark, game, answers and points, Stop). The start page groups games into two shelves; each tile has an emblem, one line on what it trains, Play, and its settings behind a toggle. The play screen puts the picture on the left and the question card and reveals on the right (stacked below 900 px); finished games and the timed mental maths flow read in one column. The game descriptions and emblems live in `static/catalogue.js`.

**[DECISION] D-070: chess takebacks still count.** Take back undoes your last move and everything after it (the engine's reply, and any forced move of yours) using the board's own undo, so repetition history is exact. The answer you took back stays scored and logged, the review marks it, and the summary counts takebacks; otherwise undoing every bad move would make the stats meaningless. `GameModule` gained optional `can_undo`/`undo`, `Session.undo()` re-asks the question, and `POST /api/sessions/<id>/undo` answers 409 when there is nothing to take back. Takebacks work only during a live game: once a game ends its log entry is closed. Rejected: erasing the answer (stats could be gamed) and takebacks only with training wheels.

**[WORK] Built.** New `style.css` head (tokens, base, desk bar, tiles, play grid), `catalogue.js`, the shell's `Desk`, `Picker`, `GameCard` and `Play`; reveals now say Right or Wrong in words. Chess: `marks` (moves and reviews at each decision), `takebacks`, `taken`, `undo`. 433 tests pass with `--runslow` (4 new); ruff clean.

Checks:
- **Takebacks:** two moves taken back restore the starting position and its repetition history exactly, the same question is asked again, both answers still count, both reviews are marked, and a third takeback is refused; refused in drills, in other games, before your first move and after the game ends; the HTTP route answers 200 then 409.
- **Fonts:** every font the stylesheet names is served as `font/woff2` and starts with the WOFF2 signature.
- **In a real browser** (headless Chrome, not in CI): the start page, chess with a takeback (the move list went from `1. e4 Nc6 2. Nf3 Nf6` back to `1. e4 Nc6`), blackjack, backgammon, poker, dice, and full market, Kelly and mental maths games, desktop and phone, light and dark; no script errors and no sideways scrolling.

*Found while trying it:* opening one tile's settings stretched its whole row; the review drew taken-back moves like any other (now rings); the phone desk bar wrapped onto three lines; the "show working" link was too faint in light mode; single-column screens had double spacing.


---

## 2026-12-05 - A game-style interface: motion, feedback, streaks, sound, a dark mode toggle

The user asked for React libraries, animations and a high-end game interface, then a dark mode toggle. Choices made with the user: a command-HUD direction (building on the desk palette), motion everywhere, feedback bursts, streaks and ranks, sound, libraries shipped with the app, and fast animations that never block input.

**[DECISION] D-071: Framer Motion and canvas-confetti, shipped with the app.** Both have browser builds that read the global React, so the no-build rule (D-056) holds. Checked before choosing: react-spring has no browser build; GSAP works but sits outside React; tsParticles was not needed once the background became a CSS grid. The files sit in `static/` with their licences, and the security policy is unchanged. canvas-confetti's default instance uses a blob worker, which the policy refuses, so the page makes its own instance on its own canvas with workers off.

**[DECISION] D-072: sound from Web Audio, not Howler.** Howler plays audio files; short synthesised tones need no files and no library. Sound is off by default.

**[DECISION] D-073: a theme toggle that can override the system.** The dark palette now applies under `:root[data-theme="dark"]`, or under the system dark setting unless `data-theme="light"`. `theme-boot.js` sets the saved choice before the first paint (a separate file, because the policy allows no inline scripts). Sound and motion choices are remembered the same way; storage failures fall back to the defaults.

**[DECISION] D-074: effects never change the game.** Feedback fires from a stamp the page gives each revealed answer, once per answer. The streak and rank are computed from the scores the server already returned (rank from points per answer, the same number the summary prints). Animations are short and never block input; the motion toggle and the reduced-motion setting turn off both Framer Motion and the CSS animations.

**[WORK] Built.** `fx.js` (settings, sounds, bursts, shake, count-up, rank), `theme-boot.js`, the HUD layer in `style.css` (grid, glass panels with cut corners, glowing top rule, toggles, streak pill, rank card, feedback flashes), animated reveals, tiles, cards, dice and screen transitions, the rank card at the top of a finished game. 434 tests pass with `--runslow` (1 new); ruff clean.

Checks:
- **Served:** every plain script tag on the page (theme boot, Framer Motion, confetti) is served as JavaScript, and the theme script loads before the stylesheet.
- **In a real browser** (headless Chrome, not in CI): the start page and every game in light and dark at desktop and phone width; full market, Kelly and mental maths games and a chess takeback; no script errors or console warnings and no sideways scrolling. Each toggle clicked: the theme switched the page from light to dark, sound and animations switched, and all three survived a reload.

*Found while trying it:* the toggles sat beside the wordmark on the start page; the rank card came after the review panels; the top bar overflowed on a phone; the glass panels hid the blackjack and poker felt; the rank line was missing a space.

Not checked: how the sounds actually sound (headless Chrome has no speakers), and Safari or Firefox.


---

## 2026-12-07 - The stage layout and game-specific motion

The user asked for an exceptional, more game-like design: nicer animations for chess and every other game, the main game box in the centre with supporting boxes at the sides, packages allowed. Choices made with the user: the game and its question in the centre with two rails, all four sets of game animations, and no XP, levels or badges (effort on the games and layout).

**[DECISION] D-075: the stage.** Three columns: status and the game's supporting panels on the left, the game with its question card (the action bar) in the centre, the reveals on the right. Game entries gained an optional `Side` component for the left rail; the chess review graph and move list, the blackjack chart and last hand, and the poker decision bars and last hand moved there. Finished games and the timed mental maths flow stay in one column.

**[DECISION] D-076: chess motion built in-house.** Checked first: chessground (the Lichess board) is GPL-3, which would put this MIT project under the GPL; react-chessboard is MIT but ships only a CommonJS build that needs a bundler (D-056). So the board uses Framer Motion: pieces get lasting identities by matching each new square to the nearest piece of the same kind that left one, then slide; dragging uses Framer Motion's drag with the drop square worked out from the pointer. The board is no longer remounted for each screen (it was keyed by `screen_id`), which would have reset every piece.

**[DECISION] D-077: the best-move arrow uses only revealed facts.** `ChessState.best_moves` records the engine's best move and its squares at each decision; `visual.hint` sends the one for your last move, which the reveal has already named, and nothing for a move you took back.

**[DECISION] D-078: backgammon flights from stack counts.** Checkers are identical, so the board pairs, per side, the places that lost checkers with those that gained them, and flies a checker between their stack tops while the arriving one stays hidden.

**[WORK] Built.** `chess.js` (piece tracking, drag, trays, check pulse, arrow, eval bar spring, side rail), `table.js` (chips, chip stacks, shoe, net banner), dealing and flipping cards, blackjack and poker tables, backgammon flights, 3D dice and coin, market tickets and flashing figures, the mental maths combo meter, prompt and full-points flash, and the stage layout and status panel in the shell. 435 tests pass with `--runslow` (1 new); ruff clean.

Checks:
- **Hint:** nothing before your first move; afterwards it names the best move and its real squares and whether you played it; nothing after a takeback.
- **In a real browser** (headless Chrome with real mouse events, not in CI): chess by drag (e2-e4 played), an illegal drag (nothing played), clicks (Nf3), and a capture landing in the tray, at desktop and phone width; backgammon turns played by clicking checkers, with flights; full market, Kelly and mental maths games; blackjack and poker tables; light and dark; no script errors or console warnings and no sideways scrolling.

Not checked: Safari and Firefox; touch dragging on a real phone (the drag test used a mouse at phone width).


---

## 2026-12-07 - Chess replay and the arena

The user asked for the chess win% graph under the board, bigger, with hover that names each move and puts that position on the board, plus a playback; and a more engaging layout overall. Choices made with the user: the cinematic arena, and hover plus a replay button.

**[DECISION] D-079: the page replays positions the server sends.** `ChessState` now keeps the starting position and, for each review, how many moves had been played. `visual.history` rebuilds every position of the current line (cheap: one pass over the moves), and each review carries its `ply`, or none if it was taken back. Nothing is sent that has not been played. The page keeps one shared "previewed position", so the graph and the move list both drive the board, and piece tracking makes the replay slide.

**[DECISION] D-080: the arena.** A banner per game (emblem, name, what it trains), a spotlight and shadow on the stage, and a featured game on the start page chosen from the date. Not done from the brief: rails collapsing to icons on mid-size screens; below 1180 px the status still drops under the game.

**[WORK] Built.** `_history`, `review_plies`, `start_fen`; the win% graph (hit areas per move, cursor, tooltip kept inside the graph at its ends), replay with arrow keys, move-list preview; `Banner`, `Featured`, arena styles. 436 tests pass with `--runslow` (1 new); ruff clean.

Checks:
- **History:** the replay ends at the live position, its moves are the game's, each review's position is the one right after its move, and a taken-back review has none.
- **In a real browser** (headless Chrome with real mouse events): hovering the first graph point showed "After 1. e4" with the tooltip "1. e4 Excellent, you 49%, best 50%" and the board back at 32 pieces; leaving returned to the game; Replay game stepped through the positions; drag, click and takeback still work.


---

## 2026-12-08 - Play tweaks: chess hint, mental auto-answer and rings, dice insights

Requested by the user. Choices made with the user: a server probe for auto-answer, and original lines for the chess hint.

**[DECISION] D-081: a yes-or-no probe, opt-in per game.** The page must not know an answer before it is given, so it asks: `SessionPool.probe` parses the text, scores it with the game's own tolerance and returns only whether it is right, without logging or moving the session on. Only games with `checks_as_you_type` (mental maths) and only speed questions may use it; the dice counting question is a speed question too, and the first version of the test caught that it would have been probed. Someone could script guesses through it; for a personal practice tool that is the same trade a sprint site makes. Rejected: sending a hash of the answer (exact matches only, easy to brute force) and sending the answer (visible in the browser tools).

**[DECISION] D-082: the chess hint is not a hint.** A button gives an original motivational line, then asks, wittily, whether you are sure, since life has no takebacks. Nothing is scored, logged or revealed.

**[WORK] Built.** The probe route; `category` in revealed answers; mental maths without the Answer button, auto-answering and a three-ring timer; the chess Hint; dice insights after the game (where you struggled, worked out from accuracy then average time; right answers fastest first; misses with the answer and working; forecasts apart, since they are scored by closeness). 438 tests pass with `--runslow` (2 new); ruff clean.

Checks in a real browser (headless Chrome): 4 of 4 right mental maths answers went in without Enter; no Answer button; after waiting, all three rings were red; the chess Hint showed a quote and a doubt; a full dice game ended with the insights ("You struggled most with counting outcomes: 0 of 3 right, 0.8 s on average"), the ranked right answers, the misses and the forecasts.


---

## 2026-12-08 - Market making quick mode

The user pointed to a short one-die market making exercise on another site and asked for it. Its page describes a die, ten rounds and a counterparty who knows the roll; the game itself was not visible. Choice made with the user: a quick mode inside our own game, with our own rules, rather than a copy or a separate game.

**[DECISION] D-083: quick mode is the existing engine, reset each round.** `mode=quick` runs ten one-die contracts (one item, one trader, quoted once) through the same quote question, trading and exact P&L split; after each roll the round is settled into `quick_log` and a fresh die is dealt. Default 20% informed: computed first, the best market on one die earns +0.43 a round with no informed traders and nothing from about 40% informed, so 20% (+0.20 a round, best half-width 0.97) rewards getting the width right. A trader who always knows the roll would make losing certain. The other site's "8+ over 10 rounds" cannot be reached under these rules (the ceiling is about +4.3 with no informed traders), so the target shown is the engine's benchmark instead.

**[DECISION] D-084: a game can turn off the rank and the text summary per view.** In quick mode the quote score (centred and tight) is not profit, and an S rank beside a loss misled in testing; the end screen leads with P&L against the benchmark. Game entries may now give `rank` and `summaryText` as functions of the view. The informed-share setting is blank by default so each mode uses its own default.

**[WORK] Built.** Engine: `_settle_quick`, `_quick_visual`, `_quick_end`, quick text for the terminal. Page: `QuickVisual`, `QuickEnd`, `SplitBars`, a Mode setting. 442 tests pass with `--runslow` (4 new: ten rounds that add up and settle on their own rolls, the informed flag hidden until the end, the benchmark equal to $10\sigma/4$ with no informed traders, bad settings refused); ruff clean. In a real browser: full quick games through the ladder in light and dark, and a classic game still plays; no errors.


---

## 2026-12-24 - Interface refresh and the phone layout

The user asked for a more modern, interactive interface and for mobile work to start, done quickly with helpers. Choices made with the user: refine the trading-desk look rather than restyle it; a responsive page plus a home-screen install, not a native app; test on a real phone through Tailscale. The work was split by file so four helpers could run at once: the shell, tokens, install and start page; chess and backgammon; blackjack and poker; market, Kelly, mental maths and dice. Each game group got its own stylesheet (`ui-boards.css`, `ui-tables.css`, `ui-numbers.css`), loaded after `style.css`, so no two people edited the same lines.

**[DECISION] D-085: refine, do not restyle.** The slate surfaces, single amber accent, cyan for secondary data and IBM Plex stay. Added scales for spacing, type, radius, elevation and motion (durations and springs, mirrored in `fx.js` as `MOTION`); some colours retuned for contrast. No CSS variable or class name was removed or renamed, so the game files kept working while the shell changed. Rejected: an Apple-style restyle (system font, glass everywhere), which the user declined.

**[DECISION] D-086: on a phone the question is a bottom sheet and the rails are tabs.** At 700 px or less the stage is one column ordered by CSS: game, lesson, a segmented control (Answers, Status, Details), the chosen rail, then the question card stuck to the bottom. The rails are always rendered and only hidden, so reveal effects still fire; a new reveal switches to Answers. The sheet folds to its prompt line and shows the latest result with "See why". Games whose picture has its own control for the current question can ask for the sheet to start folded (`foldSheet`, a function of the view): market making at the quote, the coin flip at the bet. The first version folded the sheet for every market question and hid the opening probability questions, which have no control on the picture; the combined browser check caught it.

**[DECISION] D-087: one set of pointer handlers per board.** Chess replaces Framer Motion's drag on the glyph (D-076) with pointer events on the board: the square comes from where you pressed, a short press is a tap and a longer one a drag (4 px mouse, 8 px touch), and the piece rides above the finger. `touch-action: none` applies only while you can move, so a replayed board still scrolls. Backgammon points are about 22 px wide at 360 px, so 44 px targets could not be drawn; instead a tap that misses goes to the nearest point that can act, capped at three quarters of a column so a tap on an empty neighbour does not send a play you did not mean. One change to D-079: clicking or tapping the win% graph now keeps that position until Back to game, because a finger has no hover to leave; plain mouse hover still returns to the game on leaving.

**[DECISION] D-088: the page still never proposes an answer.** The market quote slider first opened at half the maximum width around the ladder centre, which turned out to be almost exactly the engine's best width (1.75 against about 1.71), so one tap would have built the scored answer. The slider and nudges now stay off until you pick a bid. The Kelly slider's "Kelly" tick appears only once the server has sent the growth curve, as before. Action buttons are coloured by what they do, never by which is best.

**[DECISION] D-089: install without a service worker; Tailscale through an opt-in host.** A web app manifest and icons let a phone open the page full screen. No service worker, because the page needs unpkg.com and the server anyway. The server keeps listening on `127.0.0.1`; `tailscale serve` forwards the tailnet name as `Host`, so `serve --allow-host NAME` (repeatable) adds exact names for that run only, refusing ports, schemes, slashes and wildcards. The module's default allowed set is never changed. That `tailscale serve` sends the tailnet name as `Host` is expected, not yet checked; the refusal message names the host it got. Rejected: binding to `0.0.0.0`, which would expose the server to the whole local network.

**[WORK] Built.** Tokens, phone shell, sheet, tabs, settings menu, start page tiles with tilt and press (mouse only, motion on), manifest and icons (drawn by `scripts/make_icons.py`, which reproduces them byte for byte), `--allow-host`; chess drag and tap by pointer, graph scrubbing, move-list strip, Back to game, check glow, backgammon nearest-point taps and target ghosts; cards that deal and turn over, three chip colours, result banner, split-hand grid, compact strategy chart, coloured action buttons (the shell tags each choice button with `data-choice`); charts that draw one unit per pixel with tap-to-inspect, a market width slider, a Kelly bet slip, a mental maths answer box sized against iOS zoom. 465 tests pass with `--runslow` (23 new: `--allow-host` accepted, refused by default, look-alikes and bad names refused; manifest and icons served with the right types and sizes); ruff clean.

Checks in headless Chrome: every game started at 390x844 with touch and at 1440x900, light and dark, with no console errors and no sideways scroll; the market sheet open on its first questions and folded at the quote. Helpers also played full games of each type at 360 and 390 px with touch: chess by drag and tap, backgammon by off-centre taps, blackjack splits to four hands, poker, market classic and quick, Kelly, mental maths, dice.

Not checked: a real phone (iOS keyboard with the sheet, touch drag, home-screen mode), Safari and Firefox, the exact `Host` that `tailscale serve` sends, the system reduced-motion setting (only the app's toggle). On Android the back button leaves the installed app mid-game, because screens are page state, not history. Phone landscape (over 700 px) gets the stacked layout, not the sheet.


---

## 2026-12-25 - Flat look, theme reveal, bigger chess board and a real hint

The user found the cut-corner borders and glinting buttons ridiculous and asked for a complete redesign of them, a theme change that spreads from the toggle, no big title on top, a bigger chess board without frames, no typed box for chess moves, and a hint that actually helps. Choices made with the user: a flat hairline look; the title banner removed from every game; a two-step hint that costs points. Two helpers worked in parallel (the restyle and theme reveal; chess and the hint), split by file.

**[DECISION] D-090: flat hairline replaces the HUD look (supersedes the panel styling of D-085 and the arena of D-080).** Sections are divided by one quiet line; no glass, blur, cut corners, shadows, glows, drifting grid or spotlight. Buttons are text on a faint tint, deeper on hover; the main action is one flat amber fill. Old tokens are kept but draw nothing (`--cut` 0, `--glow` transparent), so nothing that reads them broke; new ones are `--hair`, `--tint`, `--tint-hover`. Chips and cards keep a 1 to 2 px shadow because they are objects on the felt. The per-game banner is gone; the top bar already names the game. Rejected: borderless cards with soft shadows, and layered depth.

**[DECISION] D-091: the theme reveals as a circle from the button.** `switchTheme` in `fx.js` runs a view transition and animates a growing circle on the new snapshot from the pressed button's centre, using `element.animate` so the strict style policy holds. Instant without view transitions (Firefox) or with animations off.

**[DECISION] D-092: the chess hint is a real hint and costs points (supersedes D-082).** Two steps, decided by the server only when asked: the piece to move (the move then scores at most half), then the whole move (no points). `GameModule` gained two optional hooks, `hint(state, q)` (refuses by default, `HintRefused`) and `points_cap(state, q)` (1.0 by default); the loop applies the cap before logging and before the game observes the answer, so the history file records the reduced points. Chess keeps hint levels per position (FEN without the clocks) and never clears them, so a takeback cannot erase the cost. A right move after a hint is still marked right, with fewer points. Rejected: a cap kept on the session (it would reset on takeback), and sending the best move to the page in advance. The terminal never asks for hints, so its play is unchanged.

**[WORK] Built.** Restyle across `style.css`, `ui-tables.css`, `ui-numbers.css`, `ui-boards.css`; banner removed; circle theme reveal; chess stage without frames (board 622 px at 1440x900, up from 560; edge to edge on a phone), win% graph under the question card on wide screens; `noText` entry for games that answer on the picture; hint route `POST /api/sessions/{sid}/hint`, step ring and arrow on the board; on phones a short page now keeps the answer sheet at the bottom of the screen. 478 tests pass with `--runslow` (13 new: step 1 gives only the from-square, step 2 the full move, a third press repeats it; points 1.0, 0.5, 0, 0 for 0 to 3 presses; a hint never raises a bad move's points; the stored row records the cap; takebacks keep the cost; refused for other games, every drill and a finished game; no clue in the view before a hint); ruff clean.

Checks in headless Chrome at 390x844 with touch and at 1440x900, light and dark: every game starts with no console errors and no sideways scroll; hint step 1 lit b1, step 2 drew the Nc3 arrow, Nc3 then scored 0.00 (0.50 after step 1 only) and the reveal named the hint; the hint stayed after a takeback; no text box on chess moves, the vision drill kept it; the theme circle grew from the button on desktop and from the phone settings menu.

Not checked: a real phone, Safari, Firefox, a promotion after a hint, screen heights other than 844 and 900. The history file has no hint column, so a hinted move shows only as reduced points. The market quick mode tag went with the banner and is not shown anywhere now.
