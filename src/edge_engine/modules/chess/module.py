"""Chess: play the engine with move-by-move scoring, and exact board-vision drills."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from ...core import GameModule, HintRefused, Kind, Question
from ...rng import Rng
from ...scoring import Score
from .board import (
    BLACK,
    PIECE_LETTERS,
    WHITE,
    Board,
    move_from,
    move_promo,
    move_to,
    square_name,
    to_pgn,
    uci,
)
from .engine import Engine, centipawns
from .review import classify, move_accuracy, win_percent

MODES = ("play", "drills")
PIECE_NAMES = {1: "pawn", 2: "knight", 3: "bishop", 4: "rook", 5: "queen", 6: "king"}
# Most points a move can earn after each hint step: none, the piece to move, the whole move.
HINT_CAPS = (1.0, 0.5, 0.0)
HINT_STEPS = len(HINT_CAPS) - 1

# Mate-in-one puzzles (each is checked by exhaustive search in the tests).
MATE_IN_ONE = (
    "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1",
    "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
    "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2",
    "6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1",
    "7k/8/6K1/8/8/8/8/Q7 w - - 0 1",
    "k7/8/1K6/8/8/8/8/7R w - - 0 1",
    "3r2k1/8/8/8/8/8/5PPP/6K1 b - - 0 1",
    "6k1/R7/1R6/8/8/8/8/6K1 w - - 0 1",
)


def render(board: Board, flip: bool = False) -> str:
    ranks = range(8) if flip else range(7, -1, -1)
    files = range(7, -1, -1) if flip else range(8)
    lines = []
    for r in ranks:
        row = []
        for f in files:
            p = board.sq[r * 16 + f]
            letter = PIECE_LETTERS[abs(p)] if p else "."
            row.append(letter if p >= 0 else letter.lower())
        lines.append(f"{r + 1}  {' '.join(row)}")
    lines.append("   " + " ".join("abcdefgh"[f] for f in files))
    side = "White" if board.side == WHITE else "Black"
    lines.append(f"{side} to move. (Upper case = White, lower case = Black.)")
    return "\n".join(lines)


def _board_view(board: Board, flip: bool) -> dict[str, Any]:
    """Pieces by square name ('e4': 'P' white, 'p' black), side to move, last move, check."""
    pieces = {}
    for r in range(8):
        for f in range(8):
            p = board.sq[r * 16 + f]
            if p:
                letter = PIECE_LETTERS[abs(p)]
                pieces[square_name(r * 16 + f)] = letter if p > 0 else letter.lower()
    last = None
    if board.stack:
        m = board.stack[-1][0]
        last = {"from": square_name(move_from(m)), "to": square_name(move_to(m))}
    check = square_name(board.kings[board.side]) if board.in_check() else None
    side = "white" if board.side == WHITE else "black"
    return {"pieces": pieces, "side": side, "flip": flip, "last_move": last, "check": check}


def _position_key(board: Board) -> str:
    """Pieces, side to move, castling and en passant: the position without its clocks, so
    a hint stays charged however the position is reached again."""
    return " ".join(board.fen().split()[:4])


def _moves_view(board: Board) -> list[dict[str, Any]]:
    """Legal moves as squares plus the SAN the page sends back as the answer."""
    return [
        {
            "from": square_name(move_from(m)),
            "to": square_name(move_to(m)),
            "san": board.san(m),
            "promotion": "NBRQ"[move_promo(m) - 2] if move_promo(m) else None,
        }
        for m in board.legal_moves()
    ]


@dataclass
class Drill:
    kind: str  # 'vision' or 'mate'
    fen: str
    piece_square: int = -1


@dataclass
class ChessState:
    mode: str
    board: Board
    hero: int = WHITE
    depth: int = 3
    score_depth: int = 2
    sans: list[str] = field(default_factory=list)
    pending: str | None = None
    log: list[str] = field(default_factory=list)
    result: str | None = None
    reviews: list[tuple[str, float, float, str]] = field(default_factory=list)
    drills: int = 8
    drill_no: int = 0
    drill: Drill | None = None
    right: int = 0
    done: bool = False
    asked: int = 0
    cache: dict[str, dict[str, float]] = field(default_factory=dict)
    # (moves played, reviews so far) when each of your decisions was asked
    marks: list[tuple[int, int]] = field(default_factory=list)
    takebacks: int = 0
    taken: list[int] = field(default_factory=list)  # reviews of moves you took back
    # (san, from, to) of the engine's best move at each of your decisions, for the page's arrow
    best_moves: list[tuple[str, str, str]] = field(default_factory=list)
    start_fen: str = ""  # where the game began, so the page can replay it
    review_plies: list[int] = field(default_factory=list)  # moves played before each review's move
    # Hint steps used per position (see _position_key). Never cleared, not even by a
    # takeback, so taking a move back cannot erase what a hint cost.
    hints: dict[str, int] = field(default_factory=dict)
    review_hints: list[int] = field(default_factory=list)  # hint steps used for each review


class Chess(GameModule):
    name = "chess"
    title = "Chess"

    def init(self, rng: Rng, config: Mapping[str, Any]) -> ChessState:
        mode = str(config.get("mode", "play"))
        if mode not in MODES:
            raise ValueError(f"unknown mode {mode!r}; choose from {', '.join(MODES)}")
        colour = str(config.get("colour", config.get("color", "white")))
        if colour not in ("white", "black"):
            raise ValueError("colour must be white or black")
        depth = int(config.get("depth", 3))
        drills = int(config.get("drills", 8))
        if not 1 <= depth <= 6 or drills < 1:
            raise ValueError("need 1 <= depth <= 6 and drills >= 1")
        self.rng = rng
        self.engine = Engine()
        s = ChessState(
            mode=mode,
            board=Board(str(config["fen"])) if config.get("fen") else Board(),
            start_fen=str(config["fen"]) if config.get("fen") else Board().fen(),
            hero=WHITE if colour == "white" else BLACK,
            depth=depth,
            score_depth=int(config.get("score_depth", 2)),
            drills=drills,
        )
        if mode == "drills":
            s.drill = self._new_drill(s)
        else:
            self._engine_move(s)  # the engine's first move, or a forced one of yours
        return s

    # --- play --------------------------------------------------------------------------

    def _engine_move(self, s: ChessState) -> None:
        """Play on until it is your turn with a real choice (or the game is over).

        The engine moves on its turns; on yours, a position with exactly one legal move
        is played for you, since a choice of one is not a question.
        """
        while not s.done:
            if s.board.side == s.hero:
                moves = s.board.legal_moves()
                if len(moves) != 1:
                    return
                forced = s.board.san(moves[0])
                s.board.make(moves[0])
                s.sans.append(forced)
                s.log.append(f"You have only one legal move: {forced}.")
            else:
                r = self.engine.search(s.board, s.depth)
                san = s.board.san(r.move)
                s.board.make(r.move)
                s.sans.append(san)
                s.log.append(f"Engine plays {san} (depth {r.depth}, {r.nodes:,} nodes).")
            self._check_end(s)

    def _check_end(self, s: ChessState) -> None:
        outcome = s.board.outcome()
        if outcome:
            s.result = outcome
            s.done = True
            why = "checkmate" if s.board.in_check() and outcome != "1/2-1/2" else "draw"
            if outcome == "1/2-1/2" and not s.board.legal_moves():
                why = "stalemate"
            s.log.append(f"Game over: {outcome} ({why}).")

    def _move_values(self, s: ChessState) -> dict[str, float]:
        """Win% for the hero after each legal move (the engine's view at score_depth)."""
        key = s.board.fen()
        if key not in s.cache:
            scores = self.engine.score_moves(s.board, s.score_depth)
            s.cache[key] = {s.board.san(m): win_percent(centipawns(v)) for m, v in scores.items()}
        return s.cache[key]

    def _best(self, s: ChessState) -> str:
        """The engine's best move by the same values the move is scored on, so a move
        that follows the hint is always scored as best."""
        values = self._move_values(s)
        return max(values, key=values.get)

    # --- paid hints ------------------------------------------------------------------------

    def _hint_level(self, s: ChessState) -> int:
        return s.hints.get(_position_key(s.board), 0)

    def _clue(self, s: ChessState) -> dict[str, Any] | None:
        """What the hints have shown in this position: nothing, the square of the piece to
        move (step 1), or the whole best move (step 2)."""
        level = self._hint_level(s)
        if level == 0:
            return None
        m = s.board.parse_san(self._best(s))
        clue: dict[str, Any] = {"step": level, "from": square_name(move_from(m))}
        if level >= 2:
            clue.update(to=square_name(move_to(m)), san=self._best(s))
        return clue

    def hint(self, s: ChessState, q: Question) -> dict[str, Any]:
        """One more step of the hint for your move: first the piece, then the move. A third
        ask repeats the move. Each step lowers what the move can score (HINT_CAPS)."""
        if s.mode != "play" or s.done or q.category != "chess-move":
            raise HintRefused("hints are only for your moves in a game against the engine")
        key = _position_key(s.board)
        s.hints[key] = min(HINT_STEPS, s.hints.get(key, 0) + 1)
        clue = self._clue(s)
        assert clue is not None
        return {**clue, "cap": HINT_CAPS[clue["step"]]}

    def points_cap(self, s: ChessState, q: Question) -> float:
        if q.category != "chess-move":
            return 1.0
        return HINT_CAPS[self._hint_level(s)]

    # --- drills ------------------------------------------------------------------------

    def _new_drill(self, s: ChessState) -> Drill:
        if s.drill_no % 3 == 2:
            return Drill("mate", self.rng.choice(MATE_IN_ONE))
        while True:
            b = Board()
            for _ in range(self.rng.randint(8, 40)):
                moves = b.legal_moves()
                if not moves or b.outcome():
                    break
                b.make(self.rng.choice(moves))
            if b.outcome() or not b.legal_moves():
                continue
            pieces = [sq for sq, p in b.pieces(b.side) if abs(p) != 1]
            if pieces:
                return Drill("vision", b.fen(), self.rng.choice(pieces))

    # --- the contract --------------------------------------------------------------------

    def legal_actions(self, s: ChessState) -> list[str]:
        return [] if self.is_terminal(s) else ["next"]

    def apply(self, s: ChessState, action: str) -> ChessState:
        if action != "next" or self.is_terminal(s):
            raise ValueError(f"illegal action {action!r}")
        s.asked = 0
        if s.mode == "drills":
            s.drill_no += 1
            if s.drill_no >= s.drills:
                s.done = True
            else:
                s.drill = self._new_drill(s)
            return s
        s.log = []
        m = s.board.parse_san(s.pending)
        s.board.make(m)
        s.sans.append(s.pending)
        s.log.append(f"You play {s.pending}.")
        s.pending = None
        self._check_end(s)
        if not s.done:
            self._engine_move(s)
        return s

    def is_terminal(self, s: ChessState) -> bool:
        return s.done

    def _history(self, s: ChessState) -> list[dict[str, Any]]:
        """The position before any move, then after each move of the game, in order."""
        b = Board(s.start_fen)
        flip = s.hero == BLACK
        out = [{**_board_view(b, flip), "san": None}]
        for san in s.sans:
            b.make(b.parse_san(san))
            out.append({**_board_view(b, flip), "san": san})
        return out

    def _hint(self, s: ChessState) -> dict[str, Any] | None:
        if not s.reviews or not s.best_moves or (len(s.reviews) - 1) in s.taken:
            return None
        played = s.reviews[-1][0]
        san, frm, to = s.best_moves[-1]
        return {"san": san, "from": frm, "to": to, "played": played, "best": played == san}

    def can_undo(self, s: ChessState) -> bool:
        return s.mode == "play" and not s.done and bool(s.marks)

    def undo(self, s: ChessState) -> ChessState:
        """Take back your last move and everything played after it (the engine's reply,
        and any forced move of yours). The move stays scored; its review is marked."""
        if not self.can_undo(s):
            raise ValueError("no move of yours to take back")
        target, review = s.marks.pop()
        mine = s.sans[target]
        while len(s.sans) > target:
            s.board.undo()
            s.sans.pop()
        s.taken.append(review)
        s.takebacks += 1
        s.pending = None
        s.asked = 0
        s.log = [f"You took back {mine}. It still counts in your score."]
        return s

    def result(self, s: ChessState) -> float:
        if s.mode == "drills":
            return float(s.right)
        if s.result == "1/2-1/2" or s.result is None:
            return 0.5 if s.result else 0.0
        won = (s.result == "1-0") == (s.hero == WHITE)
        return 1.0 if won else 0.0

    def questions(self, s: ChessState) -> list[Question]:
        if s.mode == "play":
            b = s.board
            sans = sorted(b.san(m) for m in b.legal_moves())
            keys = {}
            for m in b.legal_moves():
                san = b.san(m)
                keys[uci(m)] = san
                keys[re.sub(r"[+#]$", "", san)] = san
            return [
                Question(
                    id=f"m{len(s.sans)}",
                    kind=Kind.DECISION,
                    prompt=f"Your move? Legal: {' '.join(sans)}",
                    category="chess-move",
                    choices=tuple(sans),
                    tolerance=2.0,
                    params={"keys": keys, "hint": "SAN like Nf3 or UCI like g1f3"},
                    tip="Check every check, capture and threat, for both sides, before moving.",
                )
            ]
        d = s.drill
        n = s.drill_no
        if d.kind == "mate":
            b = Board(d.fen)
            return [
                Question(
                    id=f"d{n}-mate",
                    kind=Kind.DECISION,
                    prompt="Mate in one: find it.",
                    category="mate-in-one",
                    choices=tuple(sorted(b.san(m) for m in b.legal_moves())),
                    params={
                        "keys": {re.sub(r"[+#]$", "", b.san(m)): b.san(m) for m in b.legal_moves()}
                        | {uci(m): b.san(m) for m in b.legal_moves()},
                        "hint": "SAN like Qh5 or UCI like d1h5",
                    },
                    tip="Look at every check first: which one leaves the king no square?",
                )
            ]
        b = Board(d.fen)
        piece = abs(b.sq[d.piece_square])
        return [
            Question(
                id=f"d{n}-moves",
                kind=Kind.POINT,
                prompt=f"How many legal moves does the {PIECE_NAMES[piece]} on "
                f"{square_name(d.piece_square)} have?",
                category="piece-moves",
                tip="Count each direction, stopping at pieces; remember pins and checks.",
            ),
            Question(
                id=f"d{n}-material",
                kind=Kind.POINT,
                prompt="Material balance, White minus Black (P 1, N 3, B 3, R 5, Q 9)?",
                category="material",
                tip="Count what is off the board for each side; it is usually quicker.",
            ),
            Question(
                id=f"d{n}-checks",
                kind=Kind.POINT,
                prompt="How many legal moves give check?",
                category="checking-moves",
                tip="Go piece by piece: which squares see the enemy king?",
            ),
        ]

    def truth(self, s: ChessState, q: Question) -> Any:
        c = q.category
        if c == "chess-move":
            return self._move_values(s)
        b = Board(s.drill.fen)
        if c == "mate-in-one":
            out = {}
            for m in b.legal_moves():
                b.make(m)
                mate = b.in_check() and not b.legal_moves()
                b.undo()
                out[b.san(m)] = 1.0 if mate else 0.0
            return out
        if c == "piece-moves":
            return float(sum(1 for m in b.legal_moves() if m & 127 == s.drill.piece_square))
        if c == "material":
            return float(b.material())
        if c == "checking-moves":
            return float(sum(1 for m in b.legal_moves() if "+" in b.san(m) or "#" in b.san(m)))
        raise ValueError(f"unknown question {q.id}")

    def explain(self, s: ChessState, q: Question) -> str:
        c = q.category
        if c == "chess-move":
            values = self._move_values(s)
            ranked = sorted(values, key=lambda k: -values[k])[:3]
            top = ", ".join(f"{k} ({values[k]:.0f}%)" for k in ranked)
            text = (
                f"Engine view at depth {s.score_depth} (win% for you after each move; "
                f"not Stockfish): {top}."
            )
            level = self._hint_level(s)
            if level == 1:
                text += " You used a hint (the piece to move), so this move scores at most half."
            elif level >= 2:
                text += " You used a hint (the whole move), so this move scores no points."
            return text
        b = Board(s.drill.fen)
        if c == "mate-in-one":
            mates = [k for k, v in self.truth(s, q).items() if v]
            return f"Mate: {', '.join(mates)}."
        if c == "piece-moves":
            moves = [b.san(m) for m in b.legal_moves() if m & 127 == s.drill.piece_square]
            return f"{len(moves)}: {' '.join(moves) or '(none)'}."
        if c == "material":
            return f"White minus Black: {b.material():+d}."
        checks = [b.san(m) for m in b.legal_moves() if "+" in b.san(m) or "#" in b.san(m)]
        return f"{len(checks)}: {' '.join(checks) or '(none)'}."

    def observe(
        self, s: ChessState, q: Question, answer: Any, score: Score, seconds: float
    ) -> ChessState:
        s.asked += 1
        s.right += bool(score.correct)
        if q.category == "chess-move":
            s.marks.append((len(s.sans), len(s.reviews)))
            s.review_plies.append(len(s.sans))
            s.pending = answer
            values = self._move_values(s)
            best = max(values.values())
            best_san = self._best(s)
            s.review_hints.append(self._hint_level(s))
            bm = s.board.parse_san(best_san)
            s.best_moves.append((best_san, square_name(move_from(bm)), square_name(move_to(bm))))
            s.reviews.append(
                (
                    answer,
                    best,
                    values[answer],
                    classify(best - values[answer], values[answer] >= best),
                )
            )
        return s

    # --- the web page --------------------------------------------------------------------

    def visual(self, s: ChessState) -> dict[str, Any]:
        """Board data for the page. Legal moves only when the question is "your move"
        (they would give away the counting drills), and no evaluation of a position you
        have not moved from yet."""
        if s.mode == "drills":
            b = Board(s.drill.fen)
            # A mate puzzle faces the side to move, as puzzle sites do.
            out = _board_view(b, flip=s.drill.kind == "mate" and b.side == BLACK)
            out.update(
                mode="drills",
                drill=s.drill.kind,
                drill_no=s.drill_no,
                drills=s.drills,
                right=s.right,
                highlight=square_name(s.drill.piece_square) if s.drill.kind == "vision" else None,
                moves=_moves_view(b) if s.drill.kind == "mate" and not s.done else [],
                last_move=None,
            )
            return out
        b = s.board
        out = _board_view(b, flip=s.hero == BLACK)
        your_turn = not s.done and b.side == s.hero
        out.update(
            mode="play",
            hero="white" if s.hero == WHITE else "black",
            moves=_moves_view(b) if your_turn else [],
            sans=list(s.sans),
            log=list(s.log),
            result=s.result,
            can_undo=self.can_undo(s),
            takebacks=s.takebacks,
            # The best move at your last decision: the reveal already named it.
            hint=self._hint(s),
            # What you paid a hint to see in this position; nothing until you ask.
            clue=self._clue(s) if your_turn else None,
            # Every position of the game so far, for the page's replay: all already played.
            history=self._history(s),
            # Win% for you after each of your moves: already revealed, so safe to show.
            review=[
                {
                    "san": san,
                    "best": best,
                    "played": played,
                    "label": label,
                    "taken": i in s.taken,
                    # the position just after this move; none for a move taken back
                    "ply": None if i in s.taken else s.review_plies[i] + 1,
                    "hint": s.review_hints[i],
                }
                for i, (san, best, played, label) in enumerate(s.reviews)
            ],
        )
        return out

    # --- text -----------------------------------------------------------------------------

    def describe(self, s: ChessState) -> str:
        if s.mode == "drills":
            kind = "Mate in one" if s.drill.kind == "mate" else "Board vision"
            return f"Drill {s.drill_no + 1} of {s.drills}: {kind}.\n" + render(Board(s.drill.fen))
        lines = list(s.log) if s.asked == 0 else []
        lines.append(render(s.board, flip=s.hero == BLACK))
        return "\n".join(lines)

    def summary(self, s: ChessState) -> str:
        if s.mode == "drills":
            return f"Drills: {s.right} right."
        lines = list(s.log) + [""]
        result = s.result or "unfinished"
        lines.append(f"Result: {result}. You played {'White' if s.hero == WHITE else 'Black'}.")
        if s.reviews:
            accs = [move_accuracy(b, a) for _, b, a, _ in s.reviews]
            counts: dict[str, int] = {}
            for *_, label in s.reviews:
                counts[label] = counts.get(label, 0) + 1
            labels = ", ".join(f"{k} {v}" for k, v in sorted(counts.items()))
            lines.append(
                f"Your accuracy {sum(accs) / len(accs):.1f}% over {len(accs)} moves ({labels}); "
                f"engine depth {s.score_depth}, Lichess formulas."
            )
            worst = sorted(s.reviews, key=lambda r: r[2] - r[1])[:3]
            bad = [f"{san} (−{b - a:.0f}% win)" for san, b, a, _ in worst if b - a >= 5]
            if bad:
                lines.append("Biggest drops: " + ", ".join(bad) + ".")
        hinted = sum(1 for h in s.review_hints if h)
        if hinted:
            lines.append(
                f"You used a hint on {hinted} move{'s' if hinted > 1 else ''}; "
                "those score at most half (the piece) or nothing (the move)."
            )
        if s.takebacks:
            n = s.takebacks
            lines.append(
                f"You took back {n} move{'s' if n > 1 else ''}; "
                f"{'they' if n > 1 else 'it'} still count in the accuracy above."
            )
        lines.append("PGN: " + to_pgn(s.sans, s.result or "*"))
        return "\n".join(lines)
