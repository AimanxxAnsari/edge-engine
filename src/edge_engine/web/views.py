"""Turn a Session and its turns into plain JSON data for the web pages.

These are pure functions with no HTTP in them, so they are tested directly. All the
formatting of answers and truths reuses the terminal's functions, so the two front
ends always say the same thing.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

from ..core import Kind, Question
from ..loop import Session, SessionResult, Turn
from ..scoring import Score
from ..terminal import HINTS, format_answer, format_truth, show_tip


def jsonable(x: Any) -> Any:
    """Plain JSON values only: tuples become lists, non-finite floats become None."""
    if isinstance(x, Mapping):
        return {str(k): jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [jsonable(v) for v in x]
    if isinstance(x, bool) or x is None or isinstance(x, (int, str)):
        return x
    if isinstance(x, float):
        return x if math.isfinite(x) else None
    if isinstance(x, Kind):
        return x.value
    return str(x)


def question_view(q: Question) -> dict[str, Any]:
    """What the page needs to ask a question. Never includes the truth."""
    return {
        "id": q.id,
        "kind": q.kind.value,
        "prompt": q.prompt,
        "category": q.category,
        "choices": list(q.choices),
        "level": q.level if q.kind is Kind.INTERVAL else None,
        "target_seconds": q.target_seconds,
        "skippable": q.skippable,
        "hint": HINTS.get(q.kind, ""),
        "keys": _shortcuts(q),
    }


def _shortcuts(q: Question) -> dict[str, str]:
    """One-letter keys for a short list of choices ('h' for hit). Long lists, such as
    chess moves, are typed or clicked instead."""
    if q.kind is not Kind.DECISION or len(q.choices) > 6:
        return {}
    keys = q.params.get("keys", {})
    return {k: v for k, v in keys.items() if len(k) == 1 and v in q.choices}


def score_view(score: Score) -> dict[str, Any]:
    return {"points": score.points, "correct": score.correct, "error": score.error}


def turn_view(turn: Turn) -> dict[str, Any]:
    q = turn.question
    return jsonable(
        {
            "question_id": q.id,
            "kind": q.kind.value,
            "category": q.category,
            "prompt": q.prompt,
            "answer": format_answer(q, turn.answer),
            "truth": format_truth(q, turn.truth),
            "seconds": round(turn.seconds, 2),
            "score": score_view(turn.score),
            "explanation": turn.explanation,
            "tip": q.tip if q.tip and show_tip(turn) else "",
            "assisted": turn.assisted,
            "cap": turn.cap,  # below 1 when a paid hint limited the points
        }
    )


def aid_view(session: Session) -> dict[str, Any] | None:
    """Training wheels for the current question, or None when wheels are off."""
    aid = session.aid()
    q = session.question
    if aid is None or q is None:
        return None
    return {
        "truth": None if aid.truth is None else format_truth(q, aid.truth),
        "explanation": aid.explanation,
        "lesson": aid.lesson,
        "tip": q.tip,
    }


def result_view(result: SessionResult) -> dict[str, Any]:
    n = len(result.turns)
    return {
        "completed": result.completed,
        "answers": n,
        "points": round(result.points, 4),
        "result": jsonable(result.result),
        "summary": result.summary,
    }


def session_view(session_id: str, session: Session) -> dict[str, Any]:
    """The whole page state: screen, picture data, the waiting question and its aid."""
    q = session.question
    out = session.out
    return jsonable(
        {
            "id": session_id,
            "game": session.module.name,
            "title": session.module.title,
            "seed": session.seed,
            "wheels": session.wheels,
            "screen": session.screen,
            "screen_id": session.screen_id,
            "visual": session.module.visual(session.state),
            "question": None if q is None else question_view(q),
            "aid": aid_view(session),
            "answered": len(out.turns),
            "points": round(out.points, 4),
            "done": session.done,
        }
    )
