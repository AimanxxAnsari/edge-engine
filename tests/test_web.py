"""Web app (Phase 9b): views, the session pool, and the HTTP server end to end."""

from __future__ import annotations

import http.client
import json
import math
import re
import threading
from dataclasses import replace

import pytest

from edge_engine.cli import build_parser
from edge_engine.core import HintRefused, Kind
from edge_engine.loop import Session
from edge_engine.modules import get_module
from edge_engine.modules.backgammon import shots as bg_shots
from edge_engine.modules.chess.board import Board, move_from, move_to, square_name
from edge_engine.modules.mental.questions import fmt as mental_fmt
from edge_engine.modules.mental.questions import solve as mental_solve
from edge_engine.storage import Store
from edge_engine.terminal import format_truth, parse_answer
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
        pool.start("chess-960")  # not a game at all; every real game now has a page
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
    assert status == 200 and [g["name"] for g in games["games"]] == [
        "dice",
        "chess",
        "blackjack",
        "backgammon",
        "poker",
        "market",
        "kelly",
        "mental",
    ]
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
    assert call(live, "GET", "/static/index.html")[0] == 404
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


TAILNET = "box.tailnet-1234.ts.net"


@pytest.fixture
def live_tailnet():
    # The same server with one extra Host name, as `serve --allow-host` makes it.
    srv = make_server(SessionPool(None), port=0, extra_hosts=[TAILNET.upper()])
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv.server_port
    srv.shutdown()
    srv.server_close()


def test_http_names_the_refused_host_so_it_can_be_allowed(live):
    status, body, _ = call(live, "GET", "/api/games", headers={"Host": TAILNET})
    assert status == 403 and TAILNET in body["error"] and "--allow-host" in body["error"]


@pytest.mark.parametrize("host", [TAILNET, f"{TAILNET}:443", TAILNET.upper(), "localhost"])
def test_allow_host_accepts_that_exact_name(live_tailnet, host):
    assert call(live_tailnet, "GET", "/api/games", headers={"Host": host})[0] == 200


@pytest.mark.parametrize(
    "host", [f"{TAILNET}.evil.example", f"evil.{TAILNET}", "tailnet-1234.ts.net", "[::1", ""]
)
def test_allow_host_refuses_look_alikes(live_tailnet, host):
    assert call(live_tailnet, "GET", "/api/games", headers={"Host": host})[0] == 403


def test_allow_host_leaves_the_default_server_alone(live_tailnet, live):
    assert call(live, "GET", "/api/games", headers={"Host": TAILNET})[0] == 403
    assert web.ALLOWED_HOSTS == {"127.0.0.1", "localhost"}


@pytest.mark.parametrize(
    "bad", ["", "*", "*.ts.net", "box:443", "https://box", "box/x", "a b", "-box", "x" * 254]
)
def test_allow_host_takes_bare_hostnames_only(bad):
    with pytest.raises(ValueError, match="bare hostname"):
        web.allowed_hosts([bad])


def test_allowed_hosts_lowercases_and_drops_a_trailing_dot():
    assert web.allowed_hosts(["Box.Tailnet.TS.net."]) == {
        "127.0.0.1",
        "localhost",
        "box.tailnet.ts.net",
    }


def test_serve_refuses_a_bad_allow_host_before_listening(capsys):
    assert web.serve(port=0, db=None, open_browser=False, extra_hosts=["*"]) == 2
    assert "bare hostname" in capsys.readouterr().out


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
    assert build_parser().parse_args(["serve"]).allow_host == []
    args = build_parser().parse_args(["serve", "--allow-host", "a.ts.net", "--allow-host", "b"])
    assert args.allow_host == ["a.ts.net", "b"]


# --- chess page (9c) --------------------------------------------------------------------------


def chess_session(**config):
    return Session(get_module("chess"), seed=2, config={"depth": 1, **config})


def test_chess_visual_play_lists_the_legal_moves_as_the_question_does():
    s = chess_session()
    v = s.module.visual(s.state)
    assert len(v["pieces"]) == 32 and v["pieces"]["e1"] == "K" and v["pieces"]["d8"] == "q"
    assert v["side"] == "white" and v["flip"] is False and v["check"] is None
    assert sorted(m["san"] for m in v["moves"]) == sorted(s.question.choices)
    assert {"from": "g1", "to": "f3", "san": "Nf3", "promotion": None} in v["moves"]
    assert v["review"] == [] and v["last_move"] is None
    json.dumps(jsonable(v), allow_nan=False)


def test_chess_visual_as_black_flips_and_shows_the_engine_move():
    s = chess_session(colour="black")
    v = s.module.visual(s.state)
    assert v["flip"] is True and v["hero"] == "black" and v["side"] == "black"
    assert v["last_move"] is not None and v["sans"] == [s.state.sans[0]]
    assert v["log"][0].startswith("Engine plays")


def test_chess_visual_after_a_move_shows_the_review_only_for_moves_already_made():
    s = chess_session()
    s.answer("e4", 1.0)
    v = s.module.visual(s.state)
    assert len(v["review"]) == 1 and v["review"][0]["san"] == "e4"
    assert 0 <= v["review"][0]["played"] <= 100
    assert v["sans"][0] == "e4" and len(v["sans"]) == 2  # your move and the engine's reply
    assert v["moves"]  # your turn again


def test_chess_visual_marks_check_and_offers_every_promotion():
    s = chess_session(fen="8/P5k1/8/8/8/8/8/K6r w - - 0 1")
    v = s.module.visual(s.state)
    assert v["check"] == "a1"
    s = chess_session(fen="7k/P7/8/8/8/8/8/K7 w - - 0 1")
    promos = [m for m in s.module.visual(s.state)["moves"] if m["from"] == "a7"]
    assert sorted(m["promotion"] for m in promos) == ["B", "N", "Q", "R"]
    assert {m["san"] for m in promos} <= set(s.question.choices)


def test_chess_drills_never_send_moves_for_the_counting_questions():
    s = Session(get_module("chess"), seed=1, config={"mode": "drills", "drills": 3})
    seen = set()
    while not s.done:
        v = s.module.visual(s.state)
        q = s.question
        seen.add(v["drill"])
        if v["drill"] == "vision":
            assert v["moves"] == [] and v["highlight"]
            s.answer(0.0, 1.0)
        else:
            assert v["highlight"] is None
            assert v["flip"] is (v["side"] == "black")  # a puzzle faces the side to move
            assert sorted(m["san"] for m in v["moves"]) == sorted(q.choices)
            s.answer(q.choices[0], 1.0)
    assert seen == {"vision", "mate"}


def test_chess_plays_the_same_through_the_pool_and_session():
    pool = SessionPool(None)
    view = pool.start("chess", seed=9, options={"depth": 1})
    direct = Session(get_module("chess"), seed=9, config={"depth": 1})
    for _ in range(3):
        san = sorted(m["san"] for m in view["visual"]["moves"])[0]
        assert san in direct.question.choices
        view = pool.answer(view["id"], san, 1.0)
        turns = direct.answer(san, 1.0)
        assert [t["truth"] for t in view["revealed"]] == [
            format_truth(t.question, t.truth) for t in turns
        ]
        assert view["visual"]["sans"] == direct.state.sans
    view = pool.quit(view["id"])
    assert view["done"] and view["result"]["completed"] is False
    assert "PGN:" in view["result"]["summary"]


def test_chess_over_http_accepts_uci_as_well_as_san(live):
    _, view, _ = call(
        live, "POST", "/api/sessions", {"game": "chess", "seed": 1, "options": {"depth": 1}}
    )
    status, view, _ = call(
        live, "POST", f"/api/sessions/{view['id']}/answer", {"text": "g1f3", "seconds": 2}
    )
    assert status == 200 and view["revealed"][0]["answer"] == "Nf3"
    status, body, _ = call(
        live, "POST", f"/api/sessions/{view['id']}/answer", {"text": "Ke2e9", "seconds": 2}
    )
    assert status == 400


# --- blackjack page (9d) -------------------------------------------------------------------


def bj_session(seed=3, wheels=False, **config):
    return Session(get_module("blackjack"), seed=seed, config=config, wheels=wheels)


def play_until(s, stop):
    """Answer with 'stand' (or the first choice) until stop(session) is true."""
    while not s.done and not stop(s):
        q = s.question
        if q.kind is Kind.DECISION:
            s.answer("stand" if "stand" in q.choices else q.choices[0], 1.0)
        else:
            s.answer(1.0, 1.0)


def test_blackjack_hides_the_hole_card_until_it_is_turned_over():
    s = bj_session()
    play_until(s, lambda s: s.question.category.startswith("decision"))
    v = s.module.visual(s.state)
    assert v["dealer"]["cards"][1] is None and v["dealer"]["total"] is None
    assert v["dealer"]["cards"][0] == s.state.dealer[0]
    assert v["hands"][0]["active"] and v["hands"][0]["cards"] == s.state.hands[0].cards
    assert v["chart"] is None  # no chart without training wheels
    json.dumps(jsonable(v), allow_nan=False)


def test_blackjack_previous_hand_is_shown_in_full():
    s = bj_session()
    play_until(s, lambda s: s.state.round_no >= 1)
    prev = s.module.visual(s.state)["previous"]
    assert prev["hand_no"] == s.state.round_no  # hands can end before any question
    assert None not in prev["dealer"]["cards"] and len(prev["dealer"]["cards"]) >= 2
    assert prev["log"]


def test_blackjack_count_mode_never_sends_the_live_count():
    s = bj_session(mode="count")
    for _ in range(12):
        v = s.module.visual(s.state)
        text = json.dumps(jsonable(v)).lower()
        assert "count" not in set(v) and "running" not in text and "true_count" not in text
        if v["stage"] == "bet":
            assert v["dealer"] is None and v["hands"] == []
        q = s.question
        s.answer(("stand" if "stand" in q.choices else q.choices[0]) if q.choices else 1.0, 1.0)


def test_blackjack_chart_comes_with_wheels_and_matches_the_explanation():
    for seed in range(40):
        s = bj_session(seed=seed, wheels=True)
        play_until(s, lambda s: s.question.category.startswith("decision"))
        if s.done:
            continue
        chart = s.module.visual(s.state)["chart"]
        assert chart["upcards"] == ["2", "3", "4", "5", "6", "7", "8", "9", "T", "A"]
        here = chart["here"]
        if here is None:
            continue
        row = next(r for r in chart["rows"] if r["key"] == here["row"])
        code = row["cells"][chart["ups"].index(here["up"])]
        assert f"Basic strategy chart: {code}." in s.aid().explanation
        return
    pytest.fail("no two-card decision with a chart cell in 40 seeds")


def test_blackjack_drill_shows_the_cards_being_counted():
    s = bj_session(mode="drill")
    v = s.module.visual(s.state)
    assert v["mode"] == "drill" and v["first"] == 1 and v["total"] == 52
    assert v["cards"] == list(s.question.params["batch"])


def test_short_decisions_get_keyboard_shortcuts_and_long_ones_do_not():
    s = bj_session()
    play_until(s, lambda s: s.question.category.startswith("decision"))
    keys = session_view("x", s)["question"]["keys"]
    assert keys and set(keys.values()) <= set(s.question.choices)
    assert keys.get("s") == "stand"
    assert session_view("x", chess_session())["question"]["keys"] == {}
    assert session_view("x", Session(get_module("dice"), seed=1))["question"]["keys"] == {}


def test_blackjack_plays_the_same_through_the_pool_and_session():
    pool = SessionPool(None)
    view = pool.start("blackjack", seed=7, options={"hands": 4})
    direct = Session(get_module("blackjack"), seed=7, config={"hands": 4})
    while not view["done"]:
        q = direct.question
        text = ("stand" if "stand" in q.choices else q.choices[0]) if q.choices else "0.5"
        view = pool.answer(view["id"], text, 1.0)
        turns = direct.answer(parse_answer(q, text), 1.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
    assert direct.done and view["result"]["result"] == direct.finish().result


# --- backgammon page (9e) -------------------------------------------------------------------


def bg_session(seed=3, wheels=False, **config):
    return Session(get_module("backgammon"), seed=seed, config=config, wheels=wheels)


def bg_until_play(s):
    """Answer the pip questions until a checker play is waiting."""
    while not s.done and s.question.category != "checker-play":
        s.answer(0.0 if s.question.kind is Kind.POINT else s.question.choices[0], 1.0)


def apply_like_the_page(board, key):
    """The page's applyMove, in Python: 25 is the bar, 0 is off, a lone enemy is hit."""
    move = key.split(":")[0]
    src, dst = (int(x) for x in move.split("/"))
    points = list(board["points"])
    bar, opp_bar, off = board["bar"], board["opp_bar"], board["off"]
    if src == 25:
        bar -= 1
    else:
        points[src - 1] -= 1
    if dst == 0:
        off += 1
    elif points[dst - 1] == -1:
        points[dst - 1], opp_bar = 1, opp_bar + 1
    else:
        points[dst - 1] += 1
    return {"points": points, "bar": bar, "opp_bar": opp_bar, "off": off}


def tree_paths(node, path=()):
    if not node["next"]:
        yield path, node["play"]
    for key, child in node["next"].items():
        yield from tree_paths(child, path + (key,))


def test_backgammon_tree_reaches_every_play_and_the_page_moves_land_on_it():
    checked = 0
    for seed in range(6):
        s = bg_session(seed=seed)
        for _ in range(4):
            bg_until_play(s)
            if s.done:
                break
            v = s.module.visual(s.state)
            plays = {str(p): p for p in s.state.plays}
            paths = list(tree_paths(v["tree"]))
            assert {name for _, name in paths} == set(plays)
            assert len({len(p) for p, _ in paths}) == 1  # every path uses the same dice
            for path, name in paths:
                board = {k: v[k] for k in ("points", "bar", "opp_bar", "off")}
                for key in path:
                    board = apply_like_the_page(board, key)
                after = plays[name].after
                assert board["points"] == list(after.points)
                assert (board["bar"], board["opp_bar"], board["off"]) == (
                    after.bar,
                    after.opp_bar,
                    after.off,
                )
            checked += len(paths)
            s.answer(s.question.choices[0], 1.0)
    assert checked > 50


def test_backgammon_sends_pips_and_shots_only_with_wheels():
    s = bg_session(mode="shots")
    v = s.module.visual(s.state)
    assert v["pips"] is None and v["shots"] is None and v["focus"] == s.state.spot.blot
    w = bg_session(mode="shots", wheels=True)
    v = w.module.visual(w.state)
    pos = w.state.spot.pos
    assert v["pips"] == {"you": pos.pips(), "bot": pos.opp_pips()}
    assert v["shots"][str(w.state.spot.blot)] == bg_shots.shots(pos, w.state.spot.blot)


def test_backgammon_shot_question_focuses_the_blot_after_your_play():
    for seed in range(30):
        s = bg_session(seed=seed)
        for _ in range(12):
            if s.done:
                break
            q = s.question
            if q.category == "shots":
                v = s.module.visual(s.state)
                assert v["stage"] == "shot" and v["focus"] == q.params["point"]
                assert "tree" not in v and v["shots"] is None
                return
            s.answer(0.0 if q.kind is Kind.POINT else q.choices[0], 1.0)
    pytest.fail("no shot question in 30 seeds")


def test_backgammon_cube_spots_show_the_bearoff_and_the_race():
    s = bg_session(mode="cube", spots=2)
    v = s.module.visual(s.state)
    sp = s.state.spot
    assert v["kind"] == "bearoff"
    assert v["points"][:6] == list(sp.mine)
    assert [-n for n in v["points"][18:][::-1]] == list(sp.theirs)
    assert v["off"] == 15 - sum(sp.mine) and v["opp_off"] == 15 - sum(sp.theirs)
    while s.state.round_no == 0:
        q = s.question
        s.answer(0.0 if q.kind is Kind.POINT else q.choices[0], 1.0)
    v = s.module.visual(s.state)
    assert v["kind"] == "race" and v["leader"] == s.state.spot.leader


def test_backgammon_plays_the_same_through_the_pool_and_session():
    pool = SessionPool(None)
    view = pool.start("backgammon", seed=5)
    direct = Session(get_module("backgammon"), seed=5, config={})
    for _ in range(10):
        if view["done"]:
            break
        q = direct.question
        text = "0" if q.kind is Kind.POINT else q.choices[-1]
        view = pool.answer(view["id"], text, 1.0)
        turns = direct.answer(parse_answer(q, text), 1.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
        assert view["visual"].get("points") == (
            list(direct.state.pos.points) if direct.state.stage in ("move", "shot") else None
        )


# --- poker page (9f) ----------------------------------------------------------------------


def pk_session(seed=3, **config):
    return Session(get_module("poker"), seed=seed, config=config)


def pk_answer(s):
    q = s.question
    s.answer(q.choices[0] if q.choices else 0.5, 1.0)


def test_poker_never_sends_the_bots_card_during_a_hand():
    for mode in ("kuhn", "leduc"):
        s = pk_session(mode=mode)
        for _ in range(15):
            if s.done:
                break
            v = s.module.visual(s.state)
            bot_card = "JQK"[s.state.deal[1 - s.state.hero]]
            assert v["you"] == "JQK"[s.state.deal[s.state.hero]]
            assert "bot_card" not in v and set(v) >= {"pot", "paid", "seat"}
            assert v["pot"] == v["paid"]["you"] + v["paid"]["bot"]
            if v["previous"]:  # a finished hand shows both cards
                assert v["previous"]["bot"] in "JQK"
            assert bot_card  # the deal exists; it is just not in the visual
            json.dumps(jsonable(v), allow_nan=False)
            pk_answer(s)


def test_leduc_public_card_appears_only_in_the_second_round():
    seen_hidden = seen_shown = False
    for seed in range(20):
        s = pk_session(seed=seed, mode="leduc", hands=3)
        while not s.done:
            v = s.module.visual(s.state)
            second = "/" in s.module.rules._norm(s.state.history)
            assert (v["public"] is not None) == second
            seen_hidden |= not second
            seen_shown |= second
            pk_answer(s)
        if seen_hidden and seen_shown:
            return
    pytest.fail("never reached a Leduc second round")


def test_kuhn_pot_counts_the_antes_and_every_bet():
    s = pk_session(mode="kuhn")
    s.state.history = "pb"
    assert s.module._paid(s.state) == [1, 2]
    s.state.history = "pbb"
    assert s.module._paid(s.state) == [2, 2]


def test_poker_last_decision_matches_the_explanation():
    s = pk_session(mode="kuhn")
    q = s.question
    explanation = s.module.explain(s.state, q)
    s.answer(q.choices[0], 1.0)
    d = s.module.visual(s.state)["last_decision"]
    assert d["chosen"] == q.choices[0]
    assert [a["name"] for a in d["actions"]] == list(q.choices)
    assert abs(sum(a["mix"] for a in d["actions"]) - 1) < 1e-6
    for a in d["actions"]:
        assert f"{a['name']} {a['ev']:+.3f}" in explanation
        assert f"{a['name']} {a['mix']:.0%}" in explanation


def test_spots_reveal_the_outs_then_the_equity_and_reset_for_the_next_spot():
    s = pk_session(mode="spots", hands=2)
    v = s.module.visual(s.state)
    assert v["outs"] is None and v["equity"] is None and len(v["you"]) == 2
    s.answer(0.0, 1.0)  # outs
    v = s.module.visual(s.state)
    assert v["outs"] and v["equity"] is None
    s.answer(0.3, 1.0)  # equity
    v = s.module.visual(s.state)
    assert 0 < v["equity"] < 1
    while s.state.hand_no == 0:
        pk_answer(s)
    v = s.module.visual(s.state)
    assert v["spot"] == 1 and v["outs"] is None and v["equity"] is None


def test_poker_plays_the_same_through_the_pool_and_session():
    pool = SessionPool(None)
    view = pool.start("poker", seed=4, options={"mode": "leduc", "hands": 3})
    direct = Session(get_module("poker"), seed=4, config={"mode": "leduc", "hands": 3})
    while not view["done"]:
        q = direct.question
        text = q.choices[-1]
        view = pool.answer(view["id"], text, 1.0)
        turns = direct.answer(text, 1.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
    assert view["result"]["result"] == direct.finish().result


# --- market making (9g) -------------------------------------------------------------------


def mm_session(seed=2, **config):
    return Session(get_module("market"), seed=seed, config=config)


def mm_answer(s):
    """Fair value right, everything else a guess; quotes one wide around fair value."""
    q = s.question
    f = float(s.module.fair(s.state))
    if q.category == "quote":
        s.answer((f - 0.5, f + 0.5), 1.0)
    else:
        s.answer(f if q.category == "fair-value" else 1.0, 1.0)


def test_market_sends_fair_value_sd_and_mark_only_after_they_are_answered():
    for kind in ("dice", "cards"):
        s = mm_session(contract=kind)
        while not s.done:
            v = s.module.visual(s.state)
            done = s.state.answered
            assert (v["fair"] is not None) == ("fair-value" in done)
            assert (v["sd"] is not None) == ("std-dev" in done)
            assert (v["dist"] is not None) == ("std-dev" in done)
            assert (v["mark"] is not None) == ("mark-to-market" in done)
            if v["fair"] is not None:
                assert v["ladder_centre"] == v["fair"]
            mm_answer(s)


def test_market_never_sends_hidden_items_or_who_was_informed_during_play():
    s = mm_session(contract="cards", informed=0.5)
    while not s.done:
        v = s.module.visual(s.state)
        assert len(v["revealed"]) == s.state.shown and v["end"] is None
        text = json.dumps(jsonable(v), allow_nan=False)
        assert '"informed":' not in text and "peek" not in text and "items" not in text
        if v["last_round"]:
            assert all(set(t) == {"side", "price"} for t in v["last_round"]["trades"])
        mm_answer(s)


def test_market_end_split_adds_up_and_the_path_ends_at_the_settled_pnl():
    for seed in range(5):
        s = mm_session(seed=seed, informed=0.4)
        while not s.done:
            mm_answer(s)
        e = s.module.visual(s.state)["end"]
        b = e["breakdown"]
        total = s.module.result(s.state)
        assert b["all"]["total"] == pytest.approx(total, abs=1e-9)
        assert b["all"]["spread"] + b["all"]["adverse"] + b["all"]["luck"] == pytest.approx(total)
        assert b["noise"]["total"] + b["informed"]["total"] == pytest.approx(total)
        assert b["noise"]["trades"] + b["informed"]["trades"] == len(s.state.trades)
        assert b["noise"]["adverse"] == 0
        assert e["path"][0] == {"position": 0, "mark": 0.0}
        assert e["path"][-1]["mark"] == pytest.approx(total)
        assert e["path"][-1]["position"] == s.state.position
        assert len(e["quotes"]) == s.state.n


def test_market_best_width_is_half_an_sd_against_noise_only():
    # With no informed traders the profit per trader is h(sd - h)/sd, best at h = sd/2.
    s = mm_session(informed=0.0)
    while not s.done:
        mm_answer(s)
    e = s.module.visual(s.state)["end"]
    sd = e["curve"]["sd"]
    for p in e["curve"]["points"]:
        h = min(p["half"], sd)
        assert p["mixed"] == pytest.approx(h * (sd - h) / sd, abs=1e-6)  # prices snap to 1/10000
    for q in e["quotes"]:
        assert q["best_half_sd"] == pytest.approx(0.5)
        assert q["mixed"] <= q["best_mixed"] + 1e-12


def test_market_plays_the_same_through_the_pool_and_session():
    opts = {"contract": "cards", "informed": 0.5, "n": 3, "max_width": 1.5}
    pool = SessionPool(None)
    view = pool.start("market", seed=9, options=opts)
    direct = Session(get_module("market"), seed=9, config=opts)
    while not view["done"]:
        q = direct.question
        f = float(direct.module.fair(direct.state))
        text = f"{f - 1} {f + 1}" if q.category == "quote" else str(round(f, 2))
        view = pool.answer(view["id"], text, 1.0)
        turns = direct.answer(parse_answer(q, text), 1.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
    assert view["result"]["result"] == direct.finish().result
    assert view["visual"]["end"]["breakdown"]["all"]["total"] == direct.module.result(direct.state)


# --- coin flip with an edge (9h) ---------------------------------------------------------


def kc_answer(s, fraction=0.15):
    q = s.question
    if q.category == "kelly-bet":
        s.answer(round(fraction * s.state.wealth_c / 100, 2), 1.0)
    else:
        s.answer(0.2 if q.category == "kelly-fraction" else 0.5, 1.0)


def test_kelly_growth_curve_waits_for_the_kelly_answer_in_classic_mode():
    s = Session(get_module("kelly"), seed=3, config={"flips": 5})
    assert s.question.category == "kelly-fraction"
    assert s.module.visual(s.state)["curve"] is None
    kc_answer(s)
    while not s.done:
        v = s.module.visual(s.state)
        assert v["curve"] is not None and v["p"] == 0.6
        kc_answer(s)


def test_kelly_unknown_mode_hides_the_curve_the_bias_and_the_other_strategies():
    s = Session(get_module("kelly"), seed=3, config={"mode": "unknown", "flips": 25})
    while not s.done:
        v = s.module.visual(s.state)
        assert v["curve"] is None and v["p"] is None and list(v["paths"]) == ["you"]
        kc_answer(s)
    v = s.module.visual(s.state)
    assert set(v["paths"]) > {"you"} and v["p"] == s.state.p
    post = v["end"]["posterior"]
    last = post["curves"][-1]
    assert last["flips"] == 25 and last["heads"] == s.state.heads
    assert last["mean"] == pytest.approx(s.module.believed_p(s.state))


def test_kelly_wheels_draw_the_curve_from_the_posterior_in_unknown_mode():
    s = Session(get_module("kelly"), seed=3, config={"mode": "unknown", "flips": 12}, wheels=True)
    for _ in range(12):
        v = s.module.visual(s.state)
        c = v["curve"]
        pb = s.module.believed_p(s.state)
        assert c["p"] == pytest.approx(pb) and c["kelly"] == pytest.approx(abs(2 * pb - 1))
        kc_answer(s)


def test_kelly_curve_peaks_at_two_p_minus_one():
    s = Session(get_module("kelly"), seed=1, config={"wheels": True})
    c = s.module.growth_curve(s.state, points=201)
    best = max(c["points"], key=lambda r: r[1])
    assert best[0] == pytest.approx(0.2, abs=0.5 / 200)
    assert c["kelly_growth"] == pytest.approx(0.6 * math.log(1.2) + 0.4 * math.log(0.8))
    z = c["zero_growth"]  # where betting more starts to shrink you, just below 2f*
    assert 0.2 < z < 0.4
    assert 0.6 * math.log1p(z) + 0.4 * math.log1p(-z) == pytest.approx(0, abs=1e-9)


def test_kelly_paths_follow_every_bankroll_on_the_same_flips():
    s = Session(get_module("kelly"), seed=8, config={"flips": 20, "cap": 60})
    while not s.done:
        kc_answer(s, 0.3)
        st = s.state
        assert len(st.paths["you"]) == st.flip + 1 and st.paths["you"][-1] == st.wealth_c
        for name, w in st.shadows.items():
            assert st.paths[name][-1] == w
        assert len(st.outcomes) == st.flip and sum(st.outcomes) == st.heads


def test_kelly_end_table_reproduces_the_300_flip_numbers():
    s = Session(get_module("kelly"), seed=2, config={"flips": 300})
    s.state = replace(s.state, fractions=(0.2,), flip=300)
    e = s.module.end_view(s.state)
    rows = {r["name"]: r for r in e["table"]}
    assert rows["Kelly"]["median"] == pytest.approx(10_504, rel=1e-3)
    assert rows["double Kelly"]["median"] == pytest.approx(12.0, rel=0.05)
    assert rows["Kelly"]["below"] == pytest.approx(0.044, abs=0.002)
    assert rows["Kelly"]["mean"] == pytest.approx(25 * 1.04**300, rel=1e-9)
    fan = e["fan"]
    assert len(fan["bands"]) == 301 and fan["bands"][0] == [25.0] * 5
    assert all(b == sorted(b) for b in fan["bands"])
    assert fan["kelly_median"][-1] == pytest.approx(rows["Kelly"]["median"])


def test_kelly_fan_is_the_same_every_time_and_never_moves_the_flips():
    def play(look):
        s = Session(get_module("kelly"), seed=4, config={"flips": 15})
        fans = []
        while not s.done:
            if look:
                s.module.visual(s.state)
            kc_answer(s)
        fans = [s.module.visual(s.state)["end"]["fan"] for _ in range(2)]
        return s.finish(), fans

    quiet, _ = play(False)
    looked, fans = play(True)
    assert quiet.result == looked.result and quiet.summary == looked.summary
    assert fans[0] == fans[1]


def test_kelly_plays_the_same_through_the_pool_and_session():
    opts = {"mode": "unknown", "flips": 20, "start": 40.0}
    pool = SessionPool(None)
    view = pool.start("kelly", seed=6, options=opts)
    direct = Session(get_module("kelly"), seed=6, config=opts)
    while not view["done"]:
        q = direct.question
        text = "10%" if q.category == "kelly-bet" else "0.55"
        view = pool.answer(view["id"], text, 1.0)
        turns = direct.answer(parse_answer(q, text), 1.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
    assert view["result"]["result"] == direct.finish().result
    json.dumps(view, allow_nan=False)


# --- mental maths (9i) ----------------------------------------------------------------------


def mt_answer(s, n):
    """Right, wrong and skipped in turn, so every kind of answer is covered."""
    q = s.question
    truth = s.module.truth(s.state, q)
    s.answer([truth, truth + 7, None][n % 3], 2.0 + n % 5)


def test_mental_visual_never_carries_the_current_question():
    s = Session(get_module("mental"), seed=1, config={"mode": "sprint"})
    for n in range(6):
        v = s.module.visual(s.state)
        assert set(v) == {
            "mode",
            "timed",
            "seconds",
            "left",
            "questions",
            "index",
            "score",
            "correct",
            "wrong",
            "skipped",
            "target",
            "weights",
            "end",
        }
        assert v["end"] is None and v["timed"] is True
        assert v["target"] == s.question.target_seconds
        assert sum(w["p"] for w in v["weights"]) == pytest.approx(1)
        mt_answer(s, n)


def test_mental_fast_flow_only_when_the_clock_runs():
    def timed(mode, wheels):
        s = Session(get_module("mental"), seed=1, config={"mode": mode}, wheels=wheels)
        return s.module.visual(s.state)["timed"]

    # Training wheels turn the clock off, so they always get the full reveals.
    assert [timed(m, False) for m in ("sprint", "test", "practice")] == [True, True, False]
    assert [timed(m, True) for m in ("sprint", "test", "practice")] == [False, False, False]


def test_mental_end_view_adds_up_and_reviews_every_miss():
    s = Session(get_module("mental"), seed=4, config={"mode": "practice", "questions": 12})
    n = 0
    while not s.done:
        mt_answer(s, n)
        n += 1
    st = s.state
    e = s.module.visual(st)["end"]
    cards = e["scorecard"]
    assert sum(c["answers"] for c in cards) == 12 == len(e["timeline"])
    assert sum(c["right"] for c in cards) == st.correct == 4
    assert sum(c["wrong"] for c in cards) == st.wrong == 4
    assert sum(c["skipped"] for c in cards) == st.skipped == 4
    assert len(e["mistakes"]) == 8
    assert [m["answer"] is None for m in e["mistakes"]].count(True) == 4
    misses = [a for a in st.answers if a.correct is not True]
    for m, a in zip(e["mistakes"], misses, strict=True):
        assert m["truth"] == mental_fmt(mental_solve(a.params))
    assert [w["start"] for w in e["weights"]] == list(st.start_weights)
    assert sum(w["end"] for w in e["weights"]) == pytest.approx(1)
    json.dumps(jsonable(e), allow_nan=False)


def test_mental_weights_start_even_without_adaptive_and_never_move_the_questions():
    flat = Session(get_module("mental"), seed=2, config={"adaptive": False, "mode": "practice"})
    assert flat.state.start_weights == pytest.approx([1 / 9] * 9)
    a = Session(get_module("mental"), seed=2, config={"mode": "practice"})
    b = Session(get_module("mental"), seed=2, config={"mode": "practice"})
    for n in range(10):
        a.module.visual(a.state)  # looking must not draw from the game's random stream
        assert a.question.prompt == b.question.prompt
        mt_answer(a, n)
        mt_answer(b, n)


def test_mental_page_options_arrive_as_the_terminal_ones():
    pool = SessionPool(None)
    v = pool.start(
        "mental", seed=3, options={"mode": "test", "categories": "odds,percent", "adaptive": False}
    )
    assert [w["category"] for w in v["visual"]["weights"]] == ["odds", "percent"]
    assert [w["p"] for w in v["visual"]["weights"]] == [0.5, 0.5]
    assert v["visual"]["questions"] == 80 and v["visual"]["seconds"] == 480


def test_probe_says_only_whether_a_typed_answer_is_right_and_logs_nothing(tmp_path):
    store = Store(tmp_path / "h.db")
    pool = SessionPool(store)
    v = pool.start("mental", seed=7, options={"mode": "sprint"})
    session = pool._sessions[v["id"]]
    q = session.question
    truth = session.module.truth(session.state, q)
    right = format_truth(q, truth)
    assert pool.probe(v["id"], right) == {"match": True}
    assert pool.probe(v["id"], "99999999") == {"match": False}
    assert pool.probe(v["id"], "not a number") == {"match": False}
    assert pool.probe(v["id"], "s") == {"match": False}  # a skip is not an answer
    assert pool.get(v["id"])["answered"] == 0 and len(session.out.turns) == 0
    assert session.question is q  # still the same question, nothing moved on
    d = pool.start("dice", seed=1)
    assert d["question"]["kind"] == "speed"  # a speed question, but not mental maths
    with pytest.raises(ApiError, match="mental maths"):
        pool.probe(d["id"], "1")


def test_revealed_answers_carry_their_category():
    pool = SessionPool(None)
    v = pool.start("dice", seed=1)
    r = pool.answer(v["id"], "10", 1.0)
    assert r["revealed"][0]["category"] == "dice-counting"


def test_mental_plays_the_same_through_the_pool_and_session():
    opts = {"mode": "practice", "questions": 8}
    pool = SessionPool(None)
    view = pool.start("mental", seed=5, options=opts)
    direct = Session(get_module("mental"), seed=5, config=opts)
    n = 0
    while not view["done"]:
        q = direct.question
        truth = direct.module.truth(direct.state, q)
        text = ["skip", format_truth(q, truth), "12345"][n % 3]
        view = pool.answer(view["id"], text, 3.0)
        turns = direct.answer(parse_answer(q, text), 3.0)
        assert [t["score"]["points"] for t in view["revealed"]] == [t.score.points for t in turns]
        n += 1
    assert view["result"]["result"] == direct.finish().result


# --- chess takebacks --------------------------------------------------------------------------


def test_chess_takeback_restores_the_position_and_keeps_the_score():
    s = Session(get_module("chess"), seed=1, config={"depth": 1, "score_depth": 1})
    start_fen, start_history = s.state.board.fen(), list(s.state.board.history)
    first = s.question
    s.answer(first.choices[0], 1.0)
    s.answer(s.question.choices[0], 1.0)
    assert len(s.out.turns) == 2
    s.undo()
    s.undo()
    st = s.state
    assert st.board.fen() == start_fen and st.board.history == start_history
    assert s.question.choices == first.choices
    assert st.takebacks == 2 and len(s.out.turns) == 2  # both answers still count
    v = s.module.visual(st)
    assert [r["taken"] for r in v["review"]] == [True, True]
    assert v["can_undo"] is False
    with pytest.raises(ValueError, match="nothing to take back"):
        s.undo()
    s.answer(first.choices[-1], 1.0)  # play on from the old position
    assert s.state.sans[0] == first.choices[-1]
    assert "took back 2 moves" in s.finish().summary


def test_chess_history_replays_the_game_and_each_review_points_at_its_move():
    s = Session(get_module("chess"), seed=3, config={"depth": 1, "score_depth": 1})
    for _ in range(3):
        s.answer(s.question.choices[0], 1.0)
    s.undo()
    s.answer(s.question.choices[-1], 1.0)
    v = s.module.visual(s.state)
    hist = v["history"]
    assert len(hist) == len(v["sans"]) + 1 and hist[0]["san"] is None
    assert hist[-1]["pieces"] == v["pieces"]  # the replay ends where the game is
    assert [h["san"] for h in hist[1:]] == v["sans"]
    for r in v["review"]:
        if r["taken"]:
            assert r["ply"] is None
        else:
            assert hist[r["ply"]]["san"] == r["san"]  # the position right after that move
    json.dumps(jsonable(v), allow_nan=False)


def test_chess_hint_names_the_best_move_only_after_the_reveal():
    s = Session(get_module("chess"), seed=1, config={"depth": 1, "score_depth": 1})
    assert s.module.visual(s.state)["hint"] is None  # nothing before your first move
    q = s.question
    values = s.module._move_values(s.state)
    best = max(values, key=values.get)
    s.answer(q.choices[0], 1.0)
    hint = s.module.visual(s.state)["hint"]
    assert hint["san"] == best and hint["played"] == q.choices[0]
    assert hint["best"] == (q.choices[0] == best)
    start = Board()
    m = start.parse_san(best)
    assert (hint["from"], hint["to"]) == (square_name(move_from(m)), square_name(move_to(m)))
    s.undo()
    assert s.module.visual(s.state)["hint"] is None  # a taken-back move shows no arrow


def test_takebacks_are_chess_play_only_and_need_a_live_game():
    pool = SessionPool(None)
    for game, opts in (("chess", {"mode": "drills"}), ("dice", {})):
        v = pool.start(game, seed=1, options=opts)
        with pytest.raises(ApiError, match="take back"):
            pool.undo(v["id"])
    v = pool.start("chess", seed=1, options={"depth": 1})
    with pytest.raises(ApiError, match="take back"):
        pool.undo(v["id"])  # no move of yours yet
    v = pool.answer(v["id"], v["question"]["choices"][0], 1.0)
    assert v["visual"]["can_undo"] is True
    v = pool.undo(v["id"])
    assert v["visual"]["takebacks"] == 1 and v["answered"] == 1
    v = pool.quit(v["id"])
    with pytest.raises(ApiError, match="take back"):
        pool.undo(v["id"])


def test_http_takeback(live):
    status, v, _ = call(
        live, "POST", "/api/sessions", {"game": "chess", "seed": 2, "options": {"depth": 1}}
    )
    sid = v["id"]
    status, v, _ = call(
        live,
        "POST",
        f"/api/sessions/{sid}/answer",
        {"text": v["question"]["choices"][0], "seconds": 1},
    )
    status, v, _ = call(live, "POST", f"/api/sessions/{sid}/undo", {})
    assert status == 200 and v["visual"]["takebacks"] == 1
    status, v, _ = call(live, "POST", f"/api/sessions/{sid}/undo", {})
    assert status == 409


# --- chess paid hints ---------------------------------------------------------------------

CHESS = {"depth": 1, "score_depth": 1}


def _chess(seed=1, store=None):
    return Session(get_module("chess"), seed=seed, config=CHESS, store=store)


def _best_square(s):
    """The engine's best move at the waiting decision, worked out here from the same values
    the move is scored on, so the test does not trust the hint code."""
    values = s.module._move_values(s.state)
    san = max(values, key=values.get)
    m = s.state.board.parse_san(san)
    return san, square_name(move_from(m)), square_name(move_to(m))


def test_chess_hint_step_one_gives_only_the_piece_and_step_two_the_move():
    s = _chess()
    san, frm, to = _best_square(s)
    first = s.hint()
    assert first == {"step": 1, "from": frm, "cap": 0.5}
    clue = s.module.visual(s.state)["clue"]
    assert clue == {"step": 1, "from": frm}  # no destination, no move name
    second = s.hint()
    assert second == {"step": 2, "from": frm, "to": to, "san": san, "cap": 0.0}
    assert s.hint() == second  # a third ask repeats the move, it costs nothing more
    assert s.module.visual(s.state)["clue"] == {"step": 2, "from": frm, "to": to, "san": san}


def test_nothing_about_the_best_move_is_in_the_view_before_a_hint():
    pool = SessionPool(None)
    v = pool.start("chess", seed=1, options=CHESS)
    assert v["visual"]["clue"] is None and v["visual"]["hint"] is None
    assert "best" not in json.dumps(v["question"])
    v = pool.answer(v["id"], v["question"]["choices"][0], 1.0)
    assert v["visual"]["clue"] is None  # a new decision starts with no clue


@pytest.mark.parametrize("steps,points", [(0, 1.0), (1, 0.5), (2, 0.0), (3, 0.0)])
def test_a_hint_caps_the_points_of_the_best_move(steps, points):
    s = _chess()
    san, _, _ = _best_square(s)
    for _ in range(steps):
        s.hint()
    (turn,) = s.answer(san, 1.0)
    assert turn.score.correct is True  # still the right move
    assert turn.score.points == points and turn.cap == points
    assert ("You used a hint" in turn.explanation) == (steps > 0)
    assert s.module.visual(s.state)["review"][0]["hint"] == min(steps, 2)


def test_a_hint_never_raises_the_points_of_a_bad_move():
    s = _chess()
    values = s.module._move_values(s.state)
    worst = min(values, key=values.get)
    s.hint()
    (turn,) = s.answer(worst, 1.0)
    assert turn.score.points == 0.0 and turn.score.correct is False


def test_the_history_file_logs_the_capped_points(tmp_path):
    store = Store(tmp_path / "h.db")
    s = _chess(store=store)
    san, _, _ = _best_square(s)
    s.hint()
    s.answer(san, 1.0)
    s.finish()
    rows = store.conn.execute("SELECT points, correct FROM answers").fetchall()
    assert [tuple(r) for r in rows] == [(0.5, 1)]
    store.close()


def test_taking_the_move_back_keeps_the_hint_charged():
    s = _chess()
    san, frm, _ = _best_square(s)
    s.hint()
    (turn,) = s.answer(san, 1.0)
    assert turn.score.points == 0.5
    s.undo()  # back to the same position: the clue is still shown and still charged
    assert s.module.visual(s.state)["clue"] == {"step": 1, "from": frm}
    (again,) = s.answer(san, 1.0)
    assert again.score.points == 0.5
    assert [t.score.points for t in s.out.turns] == [0.5, 0.5]


def test_taking_back_the_move_before_a_hinted_one_does_not_reset_it():
    s = _chess()
    first = s.question.choices[0]
    s.answer(first, 1.0)
    fen = s.state.board.fen()
    san, _, _ = _best_square(s)
    s.hint()
    s.hint()
    s.undo()  # undo the earlier move, then play it again to come back here
    s.answer(first, 1.0)
    assert s.state.board.fen() == fen  # the engine replies the same way
    (turn,) = s.answer(san, 1.0)
    assert turn.score.correct is True and turn.score.points == 0.0


def test_hints_are_refused_outside_chess_moves():
    pool = SessionPool(None)
    for game, opts in (("dice", {}), ("blackjack", {})):
        v = pool.start(game, seed=1, options=opts)
        with pytest.raises(ApiError, match="no hints") as e:
            pool.hint(v["id"])
        assert e.value.status == 409
    # Drills: board vision counts and mate in one are not move questions.
    s = Session(get_module("chess"), seed=1, config={"mode": "drills", "drills": 3})
    seen = set()
    while not s.done:
        seen.add(s.question.category)
        with pytest.raises(HintRefused):
            s.hint()
        s.answer(s.question.choices[0] if s.question.choices else 0.0, 1.0)
    assert {"piece-moves", "material", "checking-moves", "mate-in-one"} <= seen
    v = pool.start("chess", seed=1, options=CHESS)
    v = pool.quit(v["id"])
    with pytest.raises(ApiError, match="over") as e:
        pool.hint(v["id"])
    assert e.value.status == 409


def test_no_hint_means_no_change_for_other_games():
    # The default hook: every game other than chess caps nothing.
    s = Session(get_module("dice"), seed=5, config={"rounds": 1})
    assert s.module.points_cap(s.state, s.question) == 1.0


def test_http_hint(live):
    status, v, _ = call(
        live, "POST", "/api/sessions", {"game": "chess", "seed": 2, "options": CHESS}
    )
    sid = v["id"]
    status, r, _ = call(live, "POST", f"/api/sessions/{sid}/hint", {})
    assert status == 200 and r["hint"]["step"] == 1 and set(r["hint"]) == {"step", "from", "cap"}
    assert r["visual"]["clue"] == {"step": 1, "from": r["hint"]["from"]}
    status, r, _ = call(live, "POST", f"/api/sessions/{sid}/hint", {})
    assert status == 200 and r["hint"]["step"] == 2
    status, a, _ = call(
        live, "POST", f"/api/sessions/{sid}/answer", {"text": r["hint"]["san"], "seconds": 1}
    )
    assert a["revealed"][0]["score"]["points"] == 0.0 and a["revealed"][0]["cap"] == 0.0
    status, v, _ = call(live, "POST", "/api/sessions", {"game": "dice", "seed": 2})
    status, r, _ = call(live, "POST", f"/api/sessions/{v['id']}/hint", {})
    assert status == 409 and "no hints" in r["error"]


def test_the_page_scripts_ship_with_the_app(live):
    # Framer Motion, canvas-confetti and the theme boot script are plain <script> tags,
    # so the module-import check would not notice one going missing.
    page = call(live, "GET", "/")[1].decode()
    local = re.findall(r'<script src="/static/([\w.-]+\.js)"></script>', page)
    assert {"theme-boot.js", "framer-motion.js", "confetti.js"} <= set(local)
    assert page.index("theme-boot.js") < page.index("style.css")  # before the first paint
    for name in local:
        status, body, res = call(live, "GET", f"/static/{name}")
        assert status == 200 and res.getheader("Content-Type").startswith("text/javascript")
        assert len(body) > 200


def test_the_fonts_ship_with_the_app(live):
    # The page's fonts are served by the app itself, so the strict security policy holds.
    css = call(live, "GET", "/static/style.css")[1].decode()
    fonts = re.findall(r'url\("/static/([\w-]+\.woff2)"\)', css)
    assert len(fonts) == 5
    for name in fonts:
        status, body, res = call(live, "GET", f"/static/{name}")
        assert status == 200 and res.getheader("Content-Type") == "font/woff2"
        assert body[:4] == b"wOF2"


def test_every_module_the_page_imports_is_served(live):
    # app.js loads the games as ES modules; a missing file would only fail in the browser.
    seen, todo = set(), ["app.js"]
    while todo:
        name = todo.pop()
        status, body, res = call(live, "GET", f"/static/{name}")
        assert status == 200, name
        assert res.getheader("Content-Type").startswith("text/javascript")
        seen.add(name)
        for dep in re.findall(r'^import .* from "\./([\w-]+\.js)";$', body.decode(), re.M):
            if dep not in seen:
                todo.append(dep)
    assert {f"{g}.js" for g in web.WEB_GAMES} | {"core.js", "cards.js"} <= seen


def test_the_app_can_be_added_to_a_home_screen(live):
    # The manifest and every icon it lists are served with the right types, and each PNG
    # is the size the manifest says.
    page = call(live, "GET", "/")[1].decode()
    assert 'rel="manifest" href="/static/manifest.webmanifest"' in page
    assert "viewport-fit=cover" in page
    status, body, res = call(live, "GET", "/static/manifest.webmanifest")
    assert status == 200 and res.getheader("Content-Type") == "application/manifest+json"
    manifest = json.loads(body)
    assert manifest["start_url"] == "/" and manifest["display"] == "standalone"
    assert {"name", "short_name", "theme_color", "background_color"} <= set(manifest)
    pngs = [i for i in manifest["icons"] if i["type"] == "image/png"]
    assert {i["sizes"] for i in pngs} >= {"192x192", "512x512"}
    assert any(i.get("purpose") == "maskable" for i in pngs)
    touch = re.search(r'rel="apple-touch-icon" href="/static/([\w-]+\.png)"', page).group(1)
    for src, sizes in [(i["src"], i["sizes"]) for i in pngs] + [(f"/static/{touch}", "180x180")]:
        status, body, res = call(live, "GET", src)
        assert status == 200 and res.getheader("Content-Type") == "image/png", src
        assert body[:8] == b"\x89PNG\r\n\x1a\n" and body[12:16] == b"IHDR"
        width, height = int.from_bytes(body[16:20], "big"), int.from_bytes(body[20:24], "big")
        assert f"{width}x{height}" == sizes, src
    for icon in [i for i in manifest["icons"] if i["type"] == "image/svg+xml"]:
        status, body, res = call(live, "GET", icon["src"])
        assert status == 200 and res.getheader("Content-Type") == "image/svg+xml"
        assert body.lstrip().startswith(b"<svg")
