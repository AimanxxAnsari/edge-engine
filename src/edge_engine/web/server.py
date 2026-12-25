"""`edge-engine serve`: a small local web server over `Session`, standard library only.

The pool below holds the game logic (start, answer, check, quit) and knows nothing
about HTTP, so it is tested directly. The handler is a thin layer that turns requests
into pool calls and pool results into JSON.

It is single-threaded on purpose: there is one player, and the SQLite history file and
the sessions are then never touched by two requests at once.
"""

from __future__ import annotations

import json
import logging
import math
import re
import secrets
import webbrowser
from collections import OrderedDict
from collections.abc import Iterable, Mapping
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from importlib import resources
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from ..core import HintRefused, Kind
from ..loop import Session
from ..modules import REGISTRY, get_module
from ..scoring import score_answer
from ..storage import Store
from ..terminal import ParseError, parse_answer
from .views import jsonable, result_view, score_view, session_view, turn_view

log = logging.getLogger(__name__)

HOST = "127.0.0.1"  # never anything wider: there are no accounts
DEFAULT_PORT = 8765
# Games that have their own page. D-042: no text-only web version, so the others are
# added one milestone at a time as their visuals are built.
WEB_GAMES: tuple[str, ...] = (
    "dice",
    "chess",
    "blackjack",
    "backgammon",
    "poker",
    "market",
    "kelly",
    "mental",
)
MAX_SESSIONS = 20
MAX_BODY = 64 * 1024
MAX_SECONDS = 24 * 3600.0
ALLOWED_HOSTS = frozenset({"127.0.0.1", "localhost"})
# A bare DNS name: letters, digits and hyphens in dot-separated labels. No port, scheme,
# path or wildcard, so `--allow-host` can only ever add one exact name.
_HOSTNAME = re.compile(
    r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*"
)

_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",  # IBM Plex, shipped with the app (SIL Open Font License)
    ".webmanifest": "application/manifest+json",  # add to home screen
    ".png": "image/png",  # app icons
    ".svg": "image/svg+xml",
}


def _static_files() -> dict[str, tuple[str, str]]:
    """URL path -> (file name, content type), fixed when the server module loads.

    Only the page and the scripts and styles shipped in `static/` are served, so the
    whitelist grows with each game module without listing files by hand.
    """
    folder = resources.files("edge_engine.web").joinpath("static")
    files = {"/": ("index.html", "text/html; charset=utf-8")}
    for entry in folder.iterdir():
        kind = _TYPES.get(Path(entry.name).suffix)
        if kind is not None and entry.is_file():
            files[f"/static/{entry.name}"] = (entry.name, kind)
    return files


STATIC = _static_files()
CSP = (
    "default-src 'self'; script-src 'self' https://unpkg.com; style-src 'self'; "
    "img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; "
    "frame-ancestors 'none'"
)


class ApiError(Exception):
    """A request the server refuses, with the HTTP status and a plain message."""

    def __init__(self, status: HTTPStatus, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class SessionPool:
    """Live sessions, keyed by a random id. The oldest is closed when the pool is full."""

    def __init__(self, store: Store | None, max_sessions: int = MAX_SESSIONS) -> None:
        if max_sessions < 1:
            raise ValueError("max_sessions must be at least 1")
        self.store = store
        self.max_sessions = max_sessions
        self._sessions: OrderedDict[str, Session] = OrderedDict()

    @staticmethod
    def games() -> list[dict[str, str]]:
        return [{"name": n, "title": REGISTRY[n].title} for n in WEB_GAMES]

    def start(
        self,
        game: str,
        seed: int | None = None,
        wheels: bool = False,
        options: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        if game not in WEB_GAMES:
            raise ApiError(HTTPStatus.NOT_FOUND, f"no web page for {game!r} yet")
        if seed is None:
            seed = secrets.randbits(32)
        module = get_module(game)
        if self.store is not None:
            module.load_history(self.store.category_stats(module.name))
        try:
            session = Session(module, seed, options, store=self.store, wheels=wheels)
        except ValueError as e:  # bad options; init runs before anything is logged
            raise ApiError(HTTPStatus.BAD_REQUEST, str(e)) from None
        sid = secrets.token_urlsafe(9)
        self._sessions[sid] = session
        while len(self._sessions) > self.max_sessions:
            _, old = self._sessions.popitem(last=False)
            if not old.done:
                old.quit()
            old.finish()
        return self._view(sid, session)

    def get(self, sid: str) -> dict[str, Any]:
        return self._view(sid, self._session(sid))

    def answer(self, sid: str, text: str, seconds: float) -> dict[str, Any]:
        session = self._session(sid)
        q = session.question
        if q is None:
            raise ApiError(HTTPStatus.CONFLICT, "the session is over")
        answer = self._parse(q, text)
        revealed = session.answer(answer, seconds)
        return {"revealed": [turn_view(t) for t in revealed], **self._view(sid, session)}

    def check(self, sid: str, text: str) -> dict[str, Any]:
        """Training wheels: what an answer would score, before it counts. Logs nothing."""
        session = self._session(sid)
        q, aid = session.question, session.aid()
        if q is None:
            raise ApiError(HTTPStatus.CONFLICT, "the session is over")
        if aid is None:
            raise ApiError(HTTPStatus.CONFLICT, "checking answers needs training wheels")
        score, feedback = aid.judge(self._parse(q, text))
        return {"score": None if score is None else score_view(score), "feedback": feedback}

    def probe(self, sid: str, text: str) -> dict[str, Any]:
        """Is this typed answer right? Only yes or no, nothing logged, and only for speed
        questions (the mental maths sprint), so the page can submit the moment you type the
        answer. The answer itself never leaves the server."""
        session = self._session(sid)
        q = session.question
        if q is None:
            raise ApiError(HTTPStatus.CONFLICT, "the session is over")
        if q.kind is not Kind.SPEED or not getattr(session.module, "checks_as_you_type", False):
            raise ApiError(
                HTTPStatus.CONFLICT, "only mental maths speed questions can be checked as you type"
            )
        try:
            answer = parse_answer(q, text)
        except ParseError:
            return {"match": False}
        if answer is None:  # a skip word is not an answer
            return {"match": False}
        truth = session.module.truth(session.state, q)
        return {"match": score_answer(q, answer, truth, 0.0).correct is True}

    def hint(self, sid: str) -> dict[str, Any]:
        """The next step of a paid hint (chess moves: the piece, then the move). The page
        gets the hint only from here, only when asked, and the move it helps with scores
        less. Answers 409 where the game gives no hint."""
        session = self._session(sid)
        try:
            clue = session.hint()
        except HintRefused as e:
            raise ApiError(HTTPStatus.CONFLICT, str(e)) from None
        return {"hint": clue, **self._view(sid, session)}

    def undo(self, sid: str) -> dict[str, Any]:
        """Take back the last decision (chess). The taken-back answer stays logged."""
        session = self._session(sid)
        try:
            session.undo()
        except ValueError as e:
            raise ApiError(HTTPStatus.CONFLICT, str(e)) from None
        return self._view(sid, session)

    def quit(self, sid: str) -> dict[str, Any]:
        session = self._session(sid)
        if not session.done:
            session.quit()
        return self._view(sid, session)

    def close(self) -> None:
        """Close every session's log entry (server shutdown)."""
        for session in self._sessions.values():
            session.finish()
        self._sessions.clear()

    def _session(self, sid: str) -> Session:
        try:
            return self._sessions[sid]
        except KeyError:
            raise ApiError(HTTPStatus.NOT_FOUND, "unknown or expired session") from None

    @staticmethod
    def _parse(q: Any, text: str) -> Any:
        try:
            return parse_answer(q, text)
        except ParseError as e:
            raise ApiError(HTTPStatus.BAD_REQUEST, str(e)) from None

    @staticmethod
    def _view(sid: str, session: Session) -> dict[str, Any]:
        view = session_view(sid, session)
        if session.done:  # closing is idempotent, so a finished game can be viewed again
            view["result"] = result_view(session.finish())
        return view


# --- HTTP -------------------------------------------------------------------------------


def _read_static(name: str) -> bytes:
    return resources.files("edge_engine.web").joinpath("static", name).read_bytes()


def _field(body: Mapping[str, Any], key: str, kind: type, default: Any = None) -> Any:
    value = body.get(key, default)
    if value is None or isinstance(value, kind) and not (kind is int and isinstance(value, bool)):
        return value
    raise ApiError(HTTPStatus.BAD_REQUEST, f"{key!r} must be {kind.__name__}")


def _seconds(body: Mapping[str, Any]) -> float:
    raw = body.get("seconds", 0.0)
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ApiError(HTTPStatus.BAD_REQUEST, "'seconds' must be a number")
    seconds = float(raw)
    if not math.isfinite(seconds) or not 0.0 <= seconds <= MAX_SECONDS:
        raise ApiError(HTTPStatus.BAD_REQUEST, "'seconds' must be between 0 and 86400")
    return seconds


def allowed_hosts(extra: Iterable[str] = ()) -> frozenset[str]:
    """The Host names the server answers to: localhost plus any exact names given.

    Used by `--allow-host` so a proxy on the same machine (`tailscale serve`) can pass
    its own name through. Raises ValueError for anything that is not a bare hostname.
    """
    names = set(ALLOWED_HOSTS)
    for raw in extra:
        name = raw.strip().lower().rstrip(".")
        if len(name) > 253 or not _HOSTNAME.fullmatch(name):
            raise ValueError(
                f"--allow-host takes a bare hostname such as box.tailnet.ts.net, not {raw!r}"
            )
        names.add(name)
    return frozenset(names)


def make_handler(
    pool: SessionPool, hosts: frozenset[str] = ALLOWED_HOSTS
) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "edge-engine"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 (base API)
            log.info("%s %s", self.address_string(), format % args)

        # --- plumbing ---------------------------------------------------------------

        def _send(self, status: int, body: bytes, ctype: str) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", CSP)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, data: Any) -> None:
            body = json.dumps(jsonable(data), allow_nan=False).encode()
            self._send(status, body, "application/json")

        def _check_host(self) -> None:
            # Blocks DNS rebinding: another site's page resolving its name to 127.0.0.1.
            raw = self.headers.get("Host") or ""
            try:
                host = urlsplit("//" + raw).hostname
            except ValueError:  # a malformed Host, such as an unclosed [
                host = None
            if host not in hosts:
                # Name the Host received, so a proxy's name is easy to pass to --allow-host.
                raise ApiError(
                    HTTPStatus.FORBIDDEN,
                    f"requests must come from localhost (got Host {raw[:80]!r}); "
                    "see edge-engine serve --allow-host",
                )

        def _body(self) -> dict[str, Any]:
            # A JSON content type cannot be sent cross-site without a CORS preflight,
            # which this server never approves, so other sites cannot post answers.
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip()
            if ctype != "application/json":
                raise ApiError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "send application/json")
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                raise ApiError(HTTPStatus.BAD_REQUEST, "bad Content-Length") from None
            if not 0 <= length <= MAX_BODY:
                raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "request too large")
            try:
                data = json.loads(self.rfile.read(length) or b"{}")
            except (json.JSONDecodeError, UnicodeDecodeError):
                raise ApiError(HTTPStatus.BAD_REQUEST, "body is not valid JSON") from None
            if not isinstance(data, dict):
                raise ApiError(HTTPStatus.BAD_REQUEST, "body must be a JSON object")
            return data

        def _handle(self, method: str) -> None:
            try:
                self._check_host()
                path = urlsplit(self.path).path
                if method == "GET" and path in STATIC:
                    name, ctype = STATIC[path]
                    self._send(HTTPStatus.OK, _read_static(name), ctype)
                    return
                self._json(HTTPStatus.OK, self._route(method, path))
            except ApiError as e:
                self._json(e.status, {"error": e.message})
            except Exception:  # a bug in a game: say so on the page and keep serving
                log.exception("error handling %s %s", method, self.path)
                self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "internal error"})

        # --- routes -------------------------------------------------------------------

        def _route(self, method: str, path: str) -> Any:
            parts = [p for p in path.split("/") if p]
            if parts[:1] != ["api"]:
                raise ApiError(HTTPStatus.NOT_FOUND, "not found")
            rest = parts[1:]
            if method == "GET" and rest == ["games"]:
                return {"games": pool.games()}
            if method == "POST" and rest == ["sessions"]:
                body = self._body()
                options = _field(body, "options", dict, {})
                return pool.start(
                    _field(body, "game", str, ""),
                    seed=_field(body, "seed", int),
                    wheels=bool(_field(body, "wheels", bool, False)),
                    options=options,
                )
            if len(rest) == 2 and rest[0] == "sessions" and method == "GET":
                return pool.get(rest[1])
            if len(rest) == 3 and rest[0] == "sessions" and method == "POST":
                sid, action = rest[1], rest[2]
                body = self._body()
                if action == "answer":
                    return pool.answer(sid, _field(body, "text", str, ""), _seconds(body))
                if action == "check":
                    return pool.check(sid, _field(body, "text", str, ""))
                if action == "quit":
                    return pool.quit(sid)
                if action == "undo":
                    return pool.undo(sid)
                if action == "hint":
                    return pool.hint(sid)
                if action == "probe":
                    return pool.probe(sid, _field(body, "text", str, ""))
            raise ApiError(HTTPStatus.NOT_FOUND, "not found")

        def do_GET(self) -> None:  # noqa: N802 (base API)
            self._handle("GET")

        def do_POST(self) -> None:  # noqa: N802 (base API)
            self._handle("POST")

    return Handler


def make_server(
    pool: SessionPool, port: int = DEFAULT_PORT, extra_hosts: Iterable[str] = ()
) -> HTTPServer:
    """A server bound to 127.0.0.1. Port 0 picks a free port (used by the tests).

    `extra_hosts` are exact Host names to accept besides localhost; the bind address
    never changes.
    """
    return HTTPServer((HOST, port), make_handler(pool, allowed_hosts(extra_hosts)))


def serve(
    port: int = DEFAULT_PORT,
    db: str | Path | None = None,
    open_browser: bool = True,
    extra_hosts: Iterable[str] = (),
) -> int:
    """Run until Ctrl-C. `db=None` means nothing is logged."""
    extra = tuple(extra_hosts)
    try:
        hosts = allowed_hosts(extra)
    except ValueError as e:
        print(f"error: {e}")
        return 2
    store = Store(db) if db is not None else None
    pool = SessionPool(store)
    try:
        server = make_server(pool, port, extra)
    except OSError as e:
        print(f"error: cannot listen on {HOST}:{port} ({e.strerror})")
        if store is not None:
            store.close()
        return 2
    url = f"http://{HOST}:{server.server_port}/"
    print(f"Edge Engine web app on {url}  (Ctrl-C to stop)")
    if hosts != ALLOWED_HOSTS:
        names = ", ".join(sorted(hosts - ALLOWED_HOSTS))
        print(f"Also answering to Host: {names} (a proxy on this machine, such as tailscale serve)")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
        pool.close()
        if store is not None:
            store.close()
    return 0
