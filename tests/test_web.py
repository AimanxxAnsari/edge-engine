"""Web app (Phase 9b): views, the session pool, and the HTTP server end to end."""

from __future__ import annotations

import http.client
import json
import threading

import pytest

from edge_engine.cli import build_parser
from edge_engine.core import Kind
from edge_engine.loop import Session
from edge_engine.modules import get_module
from edge_engine.storage import Store
from edge_engine.terminal import parse_answer
from edge_engine.web import server as web
from edge_engine.web.server import ApiError, SessionPool, make_server
from edge_engine.web.views import jsonable, session_view


def scripted(q) -> str:
    """Typed answers for the dice demo: some right, some wrong, every kind covered."""
    k = q.params["k"]
    n = sum(max(0, 6 - abs(s - 7)) for s in range(k, 13))
    if q.kind is Kind.SPEED:
        return str(n if k % 2 else n + 1)  # odd targets right, even wrong
    if q.kind is Kind.POINT:
        return f"{n}/36"
    if q.kind is Kind.DECISION:
        return "take" if k <= 7 else "pass"
    return "0.4"  # forecast


# --- views ---------------------------------------------------------------------------------


def test_jsonable_handles_tuples_enums_and_non_finite_floats():
    out = jsonable({"a": (1, 2.5), "b": float("inf"), "c": Kind.POINT, 3: None})
    assert out == {"a": [1, 2.5], "b": None, "c": "point", "3": None}
    json.dumps(out, allow_nan=False)


def test_session_view_never_shows_the_truth_without_wheels():
    s = Session(get_module("dice"), seed=5, config={"rounds": 2})
    view = session_view("x", s)
    assert view["aid"] is None
    assert view["question"]["kind"] == "speed"
    assert view["visual"] == {
        "round": 0,
        "rounds": 2,
        "target": s.state.k,
        "last_roll": None,
        "hits": 0,
    }
    text = json.dumps(view)
    assert "truth" not in text and "explanation" not in text


def test_session_view_with_wheels_carries_the_aid_but_not_forecast_outcomes():
    s = Session(get_module("dice"), seed=5, config={"rounds": 1}, wheels=True)
    view = session_view("x", s)
    assert view["aid"]["truth"] is not None and view["aid"]["explanation"]
    for _ in range(3):  # count, probability, bet
        s.answer(parse_answer(s.question, scripted(s.question)), 1.0)
    assert s.question.kind is Kind.PROBABILITY
    assert session_view("x", s)["aid"]["truth"] is None


# --- the pool -------------------------------------------------------------------------------


def test_pool_plays_exactly_like_session():
    """Same seed and typed answers: identical turns through the pool and through Session."""
    pool = SessionPool(None)
    view = pool.start("dice", seed=11, options={"rounds": 4})
    via_api = []
    direct = Session(get_module("dice"), seed=11, config={"rounds": 4})
    via_session = []
    while not view["done"]:
        q = direct.question
        assert view["question"]["id"] == q.id
        text = scripted(q)
        view = pool.answer(view["id"], text, 2.0)
        via_api += view["revealed"]
        via_session += direct.answer(parse_answer(q, text), 2.0)
    assert direct.done
    assert [t["question_id"] for t in via_api] == [t.question.id for t in via_session]
    assert [t["score"]["points"] for t in via_api] == [t.score.points for t in via_session]
    assert view["result"]["points"] == pytest.approx(direct.finish().points)
    assert view["visual"]["hits"] == direct.state.hits


def test_pool_logs_like_the_terminal(tmp_path):
    with Store(tmp_path / "h.db") as store:
        pool = SessionPool(store)
        for wheels in (False, True):
            v = pool.start("dice", seed=3, wheels=wheels, options={"rounds": 1})
            while not v["done"]:
                q = pool._session(v["id"]).question
                v = pool.answer(v["id"], scripted(q), 1.0)
        names = [r[0] for r in store.conn.execute("SELECT module FROM sessions ORDER BY id")]
        ended = [r[0] for r in store.conn.execute("SELECT ended_at FROM sessions")]
        assert names == ["dice", "dice:wheels"]
        assert all(ended)
        assert store.answer_count() == 8


def test_check_scores_without_counting(tmp_path):
    with Store(tmp_path / "h.db") as store:
        pool = SessionPool(store)
        v = pool.start("dice", seed=3, wheels=True, options={"rounds": 1})
        q = pool._session(v["id"]).question
        n = sum(max(0, 6 - abs(s - 7)) for s in range(q.params["k"], 13))
        wrong = pool.check(v["id"], str(n + 1))
        right = pool.check(v["id"], str(n))
        assert wrong["score"]["points"] == 0.0
        assert right["score"]["points"] == 1.0
        assert store.answer_count() == 0
        assert pool.get(v["id"])["answered"] == 0
        assert set(right) == {"score", "feedback"}


def test_check_needs_wheels():
    pool = SessionPool(None)
    v = pool.start("dice", seed=1)
    with pytest.raises(ApiError, match="training wheels"):
        pool.check(v["id"], "3")


def test_pool_refuses_bad_requests():
    pool = SessionPool(None)
    with pytest.raises(ApiError, match="no web page"):
        pool.start("chess")  # no visuals yet (D-042)
    with pytest.raises(ApiError, match="rounds"):
        pool.start("dice", options={"rounds": 0})
    with pytest.raises(ApiError, match="unknown or expired"):
        pool.get("nope")
    v = pool.start("dice", seed=1)
    with pytest.raises(ApiError, match="not a number"):
        pool.answer(v["id"], "lots", 1.0)
    assert pool.get(v["id"])["answered"] == 0  # a bad answer changes nothing


def test_quit_ends_the_session_and_a_finished_session_refuses_answers():
    pool = SessionPool(None)
    v = pool.start("dice", seed=1)
    v = pool.quit(v["id"])
    assert v["done"] and v["result"]["completed"] is False
    with pytest.raises(ApiError, match="over"):
        pool.answer(v["id"], "3", 1.0)


def test_pool_closes_the_oldest_session_when_full(tmp_path):
    with Store(tmp_path / "h.db") as store:
        pool = SessionPool(store, max_sessions=2)
        first = pool.start("dice", seed=1)["id"]
        pool.start("dice", seed=2)
        pool.start("dice", seed=3)
        with pytest.raises(ApiError):
            pool.get(first)
        ended = [r[0] for r in store.conn.execute("SELECT ended_at FROM sessions ORDER BY id")]
        assert ended[0] is not None and ended[1:] == [None, None]


# --- HTTP ---------------------------------------------------------------------------------


@pytest.fixture
def live():
    pool = SessionPool(None)
    srv = make_server(pool, port=0)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv.server_port
    srv.shutdown()
    srv.server_close()


def call(port, method, path, body=None, headers=None, raw=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    hdrs = {"Host": f"127.0.0.1:{port}"}
    data = raw
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    hdrs.update(headers or {})
    conn.request(method, path, body=data, headers=hdrs)
    res = conn.getresponse()
    payload = res.read()
    conn.close()
    ctype = res.getheader("Content-Type", "")
    return res.status, (json.loads(payload) if ctype == "application/json" else payload), res


def test_http_plays_a_whole_game(live):
    status, games, _ = call(live, "GET", "/api/games")
    assert status == 200 and games == {"games": [{"name": "dice", "title": "Dice demo"}]}
    status, view, _ = call(
        live, "POST", "/api/sessions", {"game": "dice", "seed": 4, "options": {"rounds": 2}}
    )
    assert status == 200
    direct = Session(get_module("dice"), seed=4, config={"rounds": 2})
    revealed = 0
    while not view["done"]:
        text = scripted(direct.question)
        direct.answer(parse_answer(direct.question, text), 1.5)
        status, view, _ = call(
            live, "POST", f"/api/sessions/{view['id']}/answer", {"text": text, "seconds": 1.5}
        )
        assert status == 200
        revealed += len(view["revealed"])
    assert revealed == 8
    assert view["result"]["points"] == pytest.approx(direct.finish().points)
    status, again, _ = call(live, "GET", f"/api/sessions/{view['id']}")
    assert status == 200 and again["done"]


def test_http_serves_the_pages_with_security_headers(live):
    status, body, res = call(live, "GET", "/")
    assert status == 200 and b'<div id="root">' in body
    assert "default-src 'self'" in res.getheader("Content-Security-Policy")
    assert res.getheader("X-Content-Type-Options") == "nosniff"
    for path in ("/static/app.js", "/static/style.css"):
        assert call(live, "GET", path)[0] == 200
    assert call(live, "GET", "/static/../server.py")[0] == 404


def test_pages_pin_their_scripts_with_integrity_hashes(live):
    _, body, _ = call(live, "GET", "/")
    page = body.decode()
    for lib in ("react@18.3.1", "react-dom@18.3.1", "htm@3.1.1"):
        assert f"https://unpkg.com/{lib}/" in page
    assert page.count('integrity="sha384-') == 3


@pytest.mark.parametrize(
    "host",
    ["evil.example:8765", "127.0.0.1.evil.example", ""],
)
def test_http_refuses_other_hosts(live, host):
    status, body, _ = call(live, "GET", "/api/games", headers={"Host": host})
    assert status == 403 and "localhost" in body["error"]


def test_http_accepts_localhost_by_name(live):
    status, _, _ = call(live, "GET", "/api/games", headers={"Host": f"localhost:{live}"})
    assert status == 200


def test_http_refuses_posts_that_are_not_json(live):
    # A plain form post from another site would arrive like this.
    status, body, _ = call(
        live,
        "POST",
        "/api/sessions",
        raw=b"game=dice",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert status == 415
    status, body, _ = call(
        live,
        "POST",
        "/api/sessions",
        raw=b"{not json",
        headers={"Content-Type": "application/json"},
    )
    assert status == 400 and "JSON" in body["error"]


def test_http_validates_fields(live):
    status, body, _ = call(live, "POST", "/api/sessions", {"game": "dice", "seed": "x"})
    assert status == 400 and "seed" in body["error"]
    status, body, _ = call(live, "POST", "/api/sessions", {"game": "dice", "seed": True})
    assert status == 400
    _, view, _ = call(live, "POST", "/api/sessions", {"game": "dice", "seed": 1})
    for seconds in (-1, "2", 1e9):
        status, body, _ = call(
            live, "POST", f"/api/sessions/{view['id']}/answer", {"text": "3", "seconds": seconds}
        )
        assert status == 400 and "seconds" in body["error"]
    status, body, _ = call(
        live, "POST", f"/api/sessions/{view['id']}/answer", {"text": "many", "seconds": 1}
    )
    assert status == 400 and "not a number" in body["error"]
    assert call(live, "GET", "/api/nothing")[0] == 404
    assert call(live, "POST", f"/api/sessions/{view['id']}/explode", {})[0] == 404


def test_http_reports_a_game_bug_as_500_and_keeps_serving(live, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(web.SessionPool, "games", staticmethod(broken))
    status, body, _ = call(live, "GET", "/api/games")
    assert status == 500 and body == {"error": "internal error"}
    monkeypatch.undo()
    assert call(live, "GET", "/api/games")[0] == 200


def test_server_binds_to_localhost_only():
    srv = make_server(SessionPool(None), port=0)
    try:
        assert srv.server_address[0] == "127.0.0.1"
    finally:
        srv.server_close()


def test_cli_serve_options():
    args = build_parser().parse_args(["serve", "--port", "9000", "--no-open", "--no-log"])
    assert (args.port, args.no_open, args.no_log) == (9000, True, True)
    assert build_parser().parse_args(["serve"]).port == web.DEFAULT_PORT
