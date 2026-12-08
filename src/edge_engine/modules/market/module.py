"""Make a market on a sum of dice or cards, revealed one at a time, against mixed flow."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from fractions import Fraction
from functools import lru_cache
from typing import Any

from ...core import GameModule, Kind, Question
from ...rng import Rng
from ...scoring import Score
from . import bots, contract

DEFAULT_N = 4


@dataclass
class MarketState:
    kind: str
    items: list[int]  # all items, hidden until shown
    bots: int
    informed_share: float
    limit: int
    max_width_sd: float
    shown: int = 0
    position: int = 0
    cash: Fraction = Fraction(0)
    trades: list[bots.Trade] = field(default_factory=list)
    quote: tuple[Fraction, Fraction] | None = None
    log: list[str] = field(default_factory=list)
    threshold: int = 0  # for the binary-option question
    answered: set[str] = field(default_factory=set)  # categories answered this round
    quotes: list[tuple[int, Fraction, Fraction]] = field(default_factory=list)
    path: list[tuple[int, Fraction]] = field(default_factory=list)  # (position, mark) per round
    # Quick mode: many one-item contracts, each quoted once and settled at once.
    quick_rounds: int = 0  # 0 for the classic game
    quick_no: int = 0  # which quick round is being played
    quick_log: list[dict[str, Any]] = field(default_factory=list)  # one settled record per round
    realized: Fraction = Fraction(0)  # quick mode: P&L of the rounds settled so far

    @property
    def n(self) -> int:
        return len(self.items)

    @property
    def revealed(self) -> list[int]:
        return self.items[: self.shown]


def half_round(x: float) -> float:
    """Round up to the next 0.5."""
    return math.ceil(x * 2) / 2


def fmt(x: Fraction | float) -> str:
    x = Fraction(x).limit_denominator(10_000) if not isinstance(x, Fraction) else x
    if x.denominator == 1:
        return f"{x.numerator:+d}" if x < 0 else str(x.numerator)
    return f"{float(x):.2f}"


@lru_cache(maxsize=64)
def _distribution(kind: str, revealed: tuple[int, ...], n: int) -> dict[int, Fraction]:
    # The page asks for the same picture many times a round; the card table is not free.
    return contract.distribution(kind, revealed, n)


def signed(x: Fraction) -> str:
    return f"{float(x):+.2f}"


class MarketMaking(GameModule):
    name = "market"
    title = "Market Making"

    def init(self, rng: Rng, config: Mapping[str, Any]) -> MarketState:
        kind = str(config.get("contract", "dice"))
        if kind not in contract.KINDS:
            raise ValueError(f"unknown contract {kind!r}; choose dice or cards")
        mode = str(config.get("mode", "classic"))
        if mode not in ("classic", "quick"):
            raise ValueError(f"unknown mode {mode!r}; choose classic or quick")
        quick = mode == "quick"
        # Quick: one item and one counterparty a round. A fifth informed by default: on one
        # die the best market then earns about +0.2 a round; from 40% informed nothing can.
        n = 1 if quick else int(config.get("n", DEFAULT_N))
        share = float(config.get("informed", 0.2 if quick else 0.3))
        state_bots = 1 if quick else int(config.get("bots", 4))
        rounds = int(config.get("rounds", 10)) if quick else 0
        if quick and not 1 <= rounds <= 50:
            raise ValueError("quick mode needs 1 to 50 rounds")
        limit = int(config.get("limit", 5))
        max_w = float(config.get("max_width", 2.0))
        if not 1 <= n <= 10 or not 0 <= share <= 1 or state_bots < 1 or limit < 1 or max_w <= 0:
            raise ValueError("need 1 <= n <= 10, 0 <= informed <= 1, bots >= 1, limit >= 1")
        self.rng = rng
        if kind == "dice":
            items = [rng.randint(1, 6) for _ in range(n)]
        else:
            deck = [v for v in contract.CARD_VALUES for _ in range(4)]
            items = rng.sample(deck, n)
        mean = contract.fair_value(kind, [], n)
        sd = contract.std_dev(kind, [], n)
        threshold = math.ceil(float(mean) + sd * rng.choice((0.5, 1.0)))
        return MarketState(
            kind=kind,
            items=items,
            bots=state_bots,
            informed_share=share,
            limit=limit,
            max_width_sd=max_w,
            threshold=threshold,
            quick_rounds=rounds,
        )

    def _deal(self, kind: str, n: int) -> list[int]:
        if kind == "dice":
            return [self.rng.randint(1, 6) for _ in range(n)]
        return self.rng.sample([v for v in contract.CARD_VALUES for _ in range(4)], n)

    # --- helpers -------------------------------------------------------------

    def fair(self, s: MarketState) -> Fraction:
        return contract.fair_value(s.kind, s.revealed, s.n)

    def sd(self, s: MarketState) -> float:
        return contract.std_dev(s.kind, s.revealed, s.n)

    def max_width(self, s: MarketState) -> float:
        return max(1.0, half_round(s.max_width_sd * self.sd(s)))

    def mark(self, s: MarketState) -> Fraction:
        return s.cash + s.position * self.fair(s)

    def settle(self, s: MarketState) -> Fraction:
        return Fraction(sum(s.items))

    def _what(self, s: MarketState) -> str:
        if s.kind == "dice":
            return "one die" if s.n == 1 else f"the sum of {s.n} dice"
        return "one card" if s.n == 1 else f"the sum of {s.n} cards"

    # --- game ----------------------------------------------------------------

    def legal_actions(self, s: MarketState) -> list[str]:
        return [] if self.is_terminal(s) else ["trade"]

    def apply(self, s: MarketState, action: str) -> MarketState:
        if action != "trade" or self.is_terminal(s) or s.quote is None:
            raise ValueError("quote first, then trade")
        bid, ask = s.quote
        new = bots.run_round(
            self.rng,
            s.kind,
            s.items,
            s.shown,
            bid,
            ask,
            s.position,
            s.bots,
            s.informed_share,
            s.limit,
            round_no=s.shown,
        )
        s.log = [f"Your market: {fmt(bid)} – {fmt(ask)}."]
        bought = sum(1 for t in new if t.side == 1)
        sold = len(new) - bought
        if not new:
            s.log.append("No trades.")
        else:
            s.log.append(f"You bought {bought} at {fmt(bid)} and sold {sold} at {fmt(ask)}.")
        for t in new:
            s.position += t.side
            s.cash -= t.side * t.price
        s.trades += new
        item = s.items[s.shown]
        s.shown += 1
        s.log.append(
            f"Revealed: {contract.item_label(s.kind, item)}. "
            f"Position {s.position:+d}, cash {fmt(s.cash)}."
        )
        s.quote = None
        s.answered = set()
        s.path.append((s.position, self.mark(s)))
        if s.quick_rounds and s.shown >= s.n:
            self._settle_quick(s, bid, ask, new)
        return s

    def _settle_quick(
        self, s: MarketState, bid: Fraction, ask: Fraction, new: list[bots.Trade]
    ) -> None:
        """Quick mode: settle this round's contract, record it, and deal the next one."""
        settle = self.settle(s)
        pnl = s.cash + s.position * settle
        b = bots.breakdown(new, settle)
        fresh = replace(s, shown=0)
        s.quick_log.append(
            {
                "round": s.quick_no,
                "roll": contract.item_label(s.kind, s.items[0]),
                "settle": float(settle),
                "bid": float(bid),
                "ask": float(ask),
                "trades": [
                    {"side": t.side, "price": float(t.price), "informed": t.informed} for t in new
                ],
                "pnl": float(pnl),
                "spread": float(b.spread),
                "adverse": float(b.adverse),
                "luck": float(b.luck),
                # what this quote earns on average against one counterparty, before the roll
                "expected": self.quote_economics(fresh, bid, ask)["mixed"],
            }
        )
        s.realized += pnl
        if s.quick_no + 1 < s.quick_rounds:
            s.quick_no += 1
            s.items = self._deal(s.kind, s.n)
            s.shown, s.position, s.cash, s.path = 0, 0, Fraction(0), []

    def is_terminal(self, s: MarketState) -> bool:
        return s.shown >= s.n

    def result(self, s: MarketState) -> float:
        """Final P&L (quick mode: the total over every round)."""
        if s.quick_rounds:
            return float(s.realized)
        return float(s.cash + s.position * self.settle(s))

    # --- questions -------------------------------------------------------------

    def questions(self, s: MarketState) -> list[Question]:
        if s.quick_rounds:
            w = self.max_width(s)
            return [
                Question(
                    id=f"q{s.quick_no}-quote",
                    kind=Kind.INTERVAL,
                    prompt=f"Round {s.quick_no + 1} of {s.quick_rounds}: your market on "
                    f"{self._what(s)}, bid and ask (at most {w:g} wide)?",
                    category="quote",
                    level=0.5,
                    params={"max_width": w},
                    tip="Centre on fair value. The counterparty may have seen the roll: width "
                    "is what protects you from them.",
                )
            ]
        return self._classic_questions(s)

    def _classic_questions(self, s: MarketState) -> list[Question]:
        r = s.shown
        qs = []
        if r == 0:
            qs.append(
                Question(
                    id="binary",
                    kind=Kind.POINT,
                    prompt=f"Before anything is shown: chance that {self._what(s)} is at least "
                    f"{s.threshold}?",
                    category="binary-option",
                    tolerance=0.03,
                    tip="Count the outcomes at or above the threshold (or use mean and sd: "
                    "one sd above the mean is about 16% for a bell-shaped sum).",
                )
            )
        qs.append(
            Question(
                id=f"r{r}-fair",
                kind=Kind.POINT,
                prompt=f"Fair value of {self._what(s)} now?",
                category="fair-value",
                tolerance=0.05,
                tip="Revealed sum plus the expected value of each hidden item.",
            )
        )
        qs.append(
            Question(
                id=f"r{r}-sd",
                kind=Kind.POINT,
                prompt="Standard deviation of the sum now?",
                category="std-dev",
                tolerance=0.1 * self.sd(s),
                tip="Add the variances of the hidden items, then take the square root.",
            )
        )
        if r > 0 and s.trades:
            qs.append(
                Question(
                    id=f"r{r}-mark",
                    kind=Kind.POINT,
                    prompt="Your P&L marked at the new fair value?",
                    category="mark-to-market",
                    tolerance=0.5,
                    tip="Cash + position × fair value.",
                )
            )
        w = self.max_width(s)
        pos = f"position {s.position:+d}, limit ±{s.limit}"
        qs.append(
            Question(
                id=f"r{r}-quote",
                kind=Kind.INTERVAL,
                prompt=f"Your market, bid and ask (at most {w:g} wide; {pos})?",
                category="quote",
                level=0.5,
                params={"max_width": w},
                tip="Centre on fair value; tighter earns more from noise traders but loses "
                "more to informed ones; when long, shade both prices down.",
            )
        )
        return qs

    def truth(self, s: MarketState, q: Question) -> float:
        c = q.category
        if c == "binary-option":
            return float(contract.prob_at_least(s.kind, s.revealed, s.n, s.threshold))
        if c in ("fair-value", "quote"):
            return float(self.fair(s))
        if c == "std-dev":
            return self.sd(s)
        if c == "mark-to-market":
            return float(self.mark(s))
        raise ValueError(f"unknown question {q.id}")

    def explain(self, s: MarketState, q: Question) -> str:
        c = q.category
        m = s.n - s.shown
        known = sum(s.revealed)
        shown = " ".join(contract.item_label(s.kind, v) for v in s.revealed) or "nothing"
        if c == "binary-option":
            p = contract.prob_at_least(s.kind, s.revealed, s.n, s.threshold)
            return (
                f"From the exact distribution of the sum: P(sum ≥ {s.threshold}) = "
                f"{float(p):.3f}. Mean {fmt(self.fair(s))}, sd {self.sd(s):.2f}."
            )
        if c == "fair-value":
            if s.kind == "dice":
                hidden = fmt(Fraction(7, 2) * m)
                return (
                    f"Shown: {shown} (sum {known}). {m} dice hidden × 3.5 = {hidden}. "
                    f"Fair {fmt(self.fair(s))}."
                )
            r, mean, _ = contract.pool_stats(contract.unseen_cards(s.revealed))
            return (
                f"Shown: {shown} (sum {known}). The {r} unseen cards average {float(mean):.3f}; "
                f"{m} hidden × {float(mean):.3f} = {float(m * mean):.2f}. Fair {fmt(self.fair(s))}."
            )
        if c == "std-dev":
            if s.kind == "dice":
                return (
                    f"Each die has variance 35/12 ≈ 2.917; {m} dice: "
                    f"{float(Fraction(35, 12) * m):.3f}, sd {self.sd(s):.2f}."
                )
            r, _, var = contract.pool_stats(contract.unseen_cards(s.revealed))
            return (
                f"Unseen cards: variance {float(var):.3f} each. {m} drawn without replacement: "
                f"{m} × {float(var):.3f} × ({r} − {m})/({r} − 1) = "
                f"{float(contract.variance(s.kind, s.revealed, s.n)):.3f}, sd {self.sd(s):.2f}."
            )
        if c == "mark-to-market":
            return (
                f"Cash {fmt(s.cash)} + position {s.position:+d} × fair {fmt(self.fair(s))} = "
                f"{fmt(self.mark(s))}."
            )
        if c == "quote":
            f = self.fair(s)
            sd = self.sd(s)
            text = (
                f"Fair value {fmt(f)}, sd {sd:.2f}. Noise traders value it at fair ± up to "
                f"{sd:.2f}; a market {sd:.2f} wide (half-width sd/2) earns the most from "
                "them before counting informed traders."
            )
            if s.position:
                way = "down" if s.position > 0 else "up"
                text += (
                    f" You are {'long' if s.position > 0 else 'short'}: shade both prices {way}."
                )
            return text
        raise ValueError(f"unknown question {q.id}")

    def observe(
        self, s: MarketState, q: Question, answer: Any, score: Score, seconds: float
    ) -> MarketState:
        s.answered.add(q.category)
        if q.category == "quote":
            bid, ask = answer
            s.quote = (bots.price(bid), bots.price(ask))
            s.quotes.append((s.shown, *s.quote))
        return s

    # --- the web page --------------------------------------------------------------

    def _quick_visual(self, s: MarketState) -> dict[str, Any]:
        """Quick mode: the round, the running P&L, and last round's result. Whether last
        round's counterparty was informed stays hidden until the end."""
        done = self.is_terminal(s)
        played = [
            {
                k: v
                for k, v in r.items()
                if k not in ("trades", "spread", "adverse", "luck", "expected")
            }
            | {"trades": [{"side": t["side"], "price": t["price"]} for t in r["trades"]]}
            for r in s.quick_log
        ]
        out: dict[str, Any] = {
            "mode": "quick",
            "kind": s.kind,
            "round": s.quick_no,
            "rounds": s.quick_rounds,
            "done": done,
            "realized": float(s.realized),
            "informed_share": s.informed_share,
            "max_width": None if done else self.max_width(s),
            # one item from a fresh deck or a fair die: its fair value is no secret
            "ladder_centre": float(self.fair(replace(s, shown=0))),
            "last": played[-1] if played else None,
            "end": None,
        }
        if done:
            out["end"] = self._quick_end(s)
        return out

    def _quick_end(self, s: MarketState) -> dict[str, Any]:
        rows = s.quick_log
        total = {
            k: sum(r[k] for r in rows) for k in ("pnl", "spread", "adverse", "luck", "expected")
        }
        fresh = replace(s, shown=0, items=s.items)
        best = self.width_curve(fresh)["best"]
        return {
            "rows": rows,
            "total": total,
            # the best centred market, played every round, earns this on average
            "benchmark": best["mixed"] * s.quick_rounds,
            "best_half": best["half"],
            "sd": self.sd(fresh),
            "fair": float(self.fair(fresh)),
            "informed_trades": sum(t["informed"] for r in rows for t in r["trades"]),
            "trades": sum(len(r["trades"]) for r in rows),
        }

    def visual(self, s: MarketState) -> dict[str, Any]:
        if s.quick_rounds:
            return self._quick_visual(s)
        """The trading screen. Fair value, sd, the distribution and the mark are each
        sent only after you have answered them this round; who was informed stays
        hidden until the game ends."""
        done = self.is_terminal(s)
        top = 6 if s.kind == "dice" else 13  # the largest item; every item is at least 1
        middle = sum(s.revealed) + (s.n - s.shown) * (1 + top) / 2
        seen_fair = done or "fair-value" in s.answered
        seen_sd = done or "std-dev" in s.answered
        last = [t for t in s.trades if t.round == s.shown - 1]
        out: dict[str, Any] = {
            "kind": s.kind,
            "n": s.n,
            "shown": s.shown,
            "done": done,
            "revealed": [contract.item_label(s.kind, v) for v in s.revealed],
            "position": s.position,
            "limit": s.limit,
            "cash": float(s.cash),
            "bots": s.bots,
            "informed_share": s.informed_share,
            "max_width": None if done else self.max_width(s),
            "fair": float(self.fair(s)) if seen_fair else None,
            "sd": self.sd(s) if seen_sd else None,
            "mark": float(self.mark(s)) if "mark-to-market" in s.answered else None,
            "dist": None,
            "ladder_centre": float(self.fair(s)) if seen_fair else middle,
            "last_round": None
            if s.shown == 0
            else {
                "item": contract.item_label(s.kind, s.items[s.shown - 1]),
                "trades": [{"side": t.side, "price": float(t.price)} for t in last],
            },
            "end": self.end_view(s) if done else None,
        }
        if seen_sd and not done:
            dist = _distribution(s.kind, tuple(s.revealed), s.n)
            out["dist"] = [[k, float(dist[k])] for k in sorted(dist)]
        return out

    def end_view(self, s: MarketState) -> dict[str, Any]:
        """Where the P&L came from, the path through the game, and how your quotes
        compare with the best width each round."""
        settle = self.settle(s)
        parts = {}
        for key, group in (
            ("all", s.trades),
            ("noise", [t for t in s.trades if not t.informed]),
            ("informed", [t for t in s.trades if t.informed]),
        ):
            b = bots.breakdown(group, settle)
            parts[key] = {
                "trades": len(group),
                "spread": float(b.spread),
                "adverse": float(b.adverse),
                "luck": float(b.luck),
                "total": float(b.total),
            }
        return {
            "settle": float(settle),
            "items": [contract.item_label(s.kind, v) for v in s.items],
            "breakdown": parts,
            "path": [{"position": 0, "mark": 0.0}]
            + [{"position": pos, "mark": float(m)} for pos, m in s.path],
            "curve": self.width_curve(replace(s, shown=0)),
            "quotes": [self._quote_review(s, r, bid, ask) for r, bid, ask in s.quotes],
        }

    def _centred(self, s: MarketState, half: float) -> dict[str, float]:
        f = float(self.fair(s))
        return self.quote_economics(s, bots.price(f - half), bots.price(f + half))

    def width_curve(self, s: MarketState, points: int = 41) -> dict[str, Any]:
        """Expected profit per trader of a market fair ± h, for h from 0 to 1.2 sd."""
        sd = self.sd(s)
        rows = []
        for i in range(points):
            h = 1.2 * sd * i / (points - 1)
            e = self._centred(s, h)
            rows.append({"half": h, **e})
        best = max(rows, key=lambda r: r["mixed"])
        return {"sd": sd, "fair": float(self.fair(s)), "points": rows, "best": best}

    def _quote_review(self, s: MarketState, r: int, bid: Fraction, ask: Fraction) -> dict[str, Any]:
        at = replace(s, shown=r)
        sd = self.sd(at)
        grid = [self._centred(at, sd * i / 100)["mixed"] for i in range(121)]
        best = max(range(121), key=lambda i: grid[i])
        return {
            "round": r,
            "bid": float(bid),
            "ask": float(ask),
            "fair": float(self.fair(at)),
            "half_sd": (float(ask) - float(bid)) / 2 / sd if sd else 0.0,
            "mixed": self.quote_economics(at, bid, ask)["mixed"],
            "best_half_sd": best / 100,
            "best_mixed": grid[best],
        }

    # --- text ------------------------------------------------------------------

    def quote_economics(self, s: MarketState, bid: Fraction, ask: Fraction) -> dict[str, float]:
        """Exact expected profit per trader of a quote, by trader type.

        Noise traders value the contract at fair ± up to one sd (uniform). Informed
        traders know the next item; their value is averaged over what it could be.
        """
        f, sd = float(self.fair(s)), self.sd(s)
        a, b = float(ask), float(bid)
        p_buy = min(1.0, max(0.0, (f + sd - a) / (2 * sd))) if sd else float(f > a)
        p_sell = min(1.0, max(0.0, (b - (f - sd)) / (2 * sd))) if sd else float(f < b)
        noise = p_buy * (a - f) + p_sell * (f - b)
        if s.kind == "dice":
            peeks = [(x, 1 / 6) for x in range(1, 7)]
        else:
            counts = contract.unseen_cards(s.revealed)
            total = sum(counts.values())
            peeks = [(v, c / total) for v, c in counts.items() if c]
        informed = 0.0
        for x, w in peeks:
            g = float(contract.informed_value(s.kind, s.revealed, x, s.n))
            if g > a:
                informed += w * (a - g)  # they buy from you below their value
            elif g < b:
                informed += w * (g - b)  # they sell to you above their value
        share = s.informed_share
        return {
            "noise": noise,
            "informed": informed,
            "mixed": (1 - share) * noise + share * informed,
        }

    def judge(self, s: MarketState, q: Question, answer: Any) -> str:
        """Training wheels: what this quote earns per trader, on average."""
        if q.category != "quote" or answer is None:
            return ""
        bid, ask = bots.price(answer[0]), bots.price(answer[1])
        e = self.quote_economics(s, bid, ask)
        half = (float(ask) - float(bid)) / 2 / self.sd(s) if self.sd(s) else 0.0
        return (
            f"half-width {half:.2f} sd. Expected profit per trader: noise {e['noise']:+.2f}, "
            f"informed {e['informed']:+.2f}; with {s.informed_share:.0%} informed, "
            f"{e['mixed']:+.2f} per trader."
        )

    def describe(self, s: MarketState) -> str:
        if s.quick_rounds:
            lines = []
            if s.quick_no == 0 and not s.quick_log:
                lines.append(
                    f"Quick market: {s.quick_rounds} rounds, each on {self._what(s)}. Quote a "
                    f"bid and ask; one trader deals with you, and {s.informed_share:.0%} of them "
                    "have seen the roll."
                )
            if s.quick_log:
                r = s.quick_log[-1]
                lines.append(f"Last round: rolled {r['roll']}, P&L {r['pnl']:+.2f}.")
            lines.append(
                f"Round {s.quick_no + 1} of {s.quick_rounds} | total P&L {float(s.realized):+.2f}"
            )
            return "\n".join(lines)
        lines = []
        if s.shown == 0:
            what = (
                "a die is 1-6, so each averages 3.5"
                if s.kind == "dice"
                else "cards are A=1 … K=13 from one deck, no replacement"
            )
            lines.append(
                f"Contract: {self._what(s)} ({what}). One item is revealed per round. "
                f"Bots trade one lot each against your market; about {s.informed_share:.0%} "
                "of them have peeked at the next item."
            )
        lines += s.log
        shown = " ".join(contract.item_label(s.kind, v) for v in s.revealed) or "none"
        lines.append(
            f"Round {s.shown + 1} of {s.n} | shown: {shown} | position {s.position:+d} | "
            f"cash {fmt(s.cash)}"
        )
        return "\n".join(lines)

    def summary(self, s: MarketState) -> str:
        if s.quick_rounds:
            e = self._quick_end(s)
            lines = [
                f"Total P&L {e['total']['pnl']:+.2f} over {s.quick_rounds} rounds = spread "
                f"{e['total']['spread']:+.2f} + adverse selection {e['total']['adverse']:+.2f} "
                f"+ luck {e['total']['luck']:+.2f}.",
                f"Your quotes were worth {e['total']['expected']:+.2f} on average; the best "
                f"centred market (half-width {e['best_half']:.2f}) is worth {e['benchmark']:+.2f}.",
            ]
            for r in e["rows"]:
                who = (
                    ", ".join(
                        f"{'bought' if t['side'] == 1 else 'sold'} at {t['price']:g}"
                        f" ({'informed' if t['informed'] else 'noise'})"
                        for t in r["trades"]
                    )
                    or "no trade"
                )
                lines.append(
                    f"  round {r['round'] + 1}: {r['bid']:g} - {r['ask']:g}, rolled {r['roll']}, "
                    f"{who}, P&L {r['pnl']:+.2f}"
                )
            return "\n".join(lines)
        S = self.settle(s)
        items = " ".join(contract.item_label(s.kind, v) for v in s.items)
        lines = list(s.log) + [""]
        lines.append(f"Settlement: {items} = {S}. Position {s.position:+d}, cash {fmt(s.cash)}.")
        b = bots.breakdown(s.trades, S)
        lines.append(
            f"P&L {signed(b.total)} = spread {signed(b.spread)} "
            f"+ adverse selection {signed(b.adverse)} + luck {signed(b.luck)}."
        )
        noise = [t for t in s.trades if not t.informed]
        smart = [t for t in s.trades if t.informed]
        for name, group in (("noise traders", noise), ("informed traders", smart)):
            if group:
                g = bots.breakdown(group, S)
                lines.append(
                    f"  {len(group)} trades with {name}: P&L {signed(g.total)} (spread "
                    f"{signed(g.spread)}, adverse {signed(g.adverse)}, luck {signed(g.luck)})"
                )
        if s.trades:
            lines.append("Trades:")
            for t in s.trades:
                who = (
                    f"informed (saw {contract.item_label(s.kind, t.peek)}, valued {fmt(t.value)})"
                    if t.informed
                    else "noise"
                )
                side = "bought" if t.side == 1 else "sold"
                lines.append(
                    f"  round {t.round + 1}: you {side} at {fmt(t.price)}, "
                    f"fair {fmt(t.fair)}, {who}"
                )
        return "\n".join(lines)
