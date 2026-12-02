"""The local web server: the page, its files, the unit icons and names, and each game's messages
as Server-Sent Events."""
import errno
import http.server
import json
import pathlib
import queue
import re
import urllib.parse

WEB = pathlib.Path(__file__).with_name("web")
FILES = {name: "text/javascript" for name in ("map.js", "units.js", "fx.js", "panel.js", "viewer.js")}
FILES["viewer.css"] = "text/css"
FILES["favicon.svg"] = "image/svg+xml"
ICON = '<link rel="icon" href="/static/favicon.svg" type="image/svg+xml">'
GAME = re.compile(r"^/game/(\d+)(/events)?$")
# A comment line this often keeps a quiet connection open.
KEEPALIVE_S = 15


class PortInUse(Exception):
    """The port is taken by another program."""


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "GameViewer"
    games = None
    icons = None

    def log_message(self, *args):
        pass

    def reply(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        # The page and its code change with Game Viewer; the images come from the game.
        self.send_header("Cache-Control", "max-age=3600" if content_type.startswith("image/") else "no-store")
        self.end_headers()
        self.wfile.write(body)

    def not_found(self):
        self.reply(404, b"not found\n", "text/plain; charset=utf-8")

    def do_GET(self):
        # A page of another site that gets its name to point at 127.0.0.1 still sends its own name.
        host = self.headers.get("Host", "")
        if host not in (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"):
            return self.reply(403, b"forbidden\n", "text/plain; charset=utf-8")
        path = self.path.split("?", 1)[0]
        if path == "/":
            links = "".join(f'<li><a href="/game/{i}">Game {i}</a></li>' for i in self.games.ids())
            body = (f"<!doctype html><meta charset=utf-8><title>Game Viewer</title>{ICON}"
                    f"<h1>Game Viewer</h1><ul>{links or '<li>No game yet.</li>'}</ul>").encode()
            return self.reply(200, body, "text/html; charset=utf-8")
        if path.startswith("/static/") and path[len("/static/"):] in FILES:
            name = path[len("/static/"):]
            return self.reply(200, WEB.joinpath(name).read_bytes(), FILES[name])
        if path == "/names.json":
            return self.reply(200, json.dumps(self.icons.names()).encode(), "application/json")
        if path.startswith("/img/") and path.endswith(".png"):
            # A player's avatar or rank, as the game names them under its HUD images.
            file = self.icons.image(urllib.parse.unquote(path[len("/img/"):]))
            if file is None:
                return self.not_found()
            return self.reply(200, file.read_bytes(), "image/png")
        if path.startswith("/hud/") and path.endswith(".png"):
            file = self.icons.hud(path[len("/hud/"):-len(".png")])
            if file is None:
                return self.not_found()
            return self.reply(200, file.read_bytes(), "image/png")
        if path.startswith("/icon/"):
            file = self.icons.path(path[len("/icon/"):])
            if file is None:
                return self.not_found()
            return self.reply(200, file.read_bytes(), "image/png")
        match = GAME.match(path)
        if match is None or match.group(1) not in self.games.ids():
            return self.not_found()
        if match.group(2) is None:
            return self.reply(200, WEB.joinpath("index.html").read_bytes(), "text/html; charset=utf-8")
        self.events(match.group(1))

    def events(self, game_id):
        followed = self.games.follow(game_id)
        if followed is None:
            return self.not_found()
        first, page = followed
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            for message in first:
                self.event(message)
            while True:
                try:
                    message = page.get(timeout=KEEPALIVE_S)
                except queue.Empty:
                    self.wfile.write(b": still here\n\n")
                    self.wfile.flush()
                    continue
                self.event(message)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            self.games.leave(game_id, page)

    def event(self, message):
        self.wfile.write(b"data: " + json.dumps(message, separators=(",", ":")).encode() + b"\n\n")
        self.wfile.flush()


def serve(games, icons, port):
    """The server on 127.0.0.1:`port`, ready to `serve_forever`. Raises PortInUse."""
    handler = type("Handler", (Handler,), {"games": games, "icons": icons})
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    except OSError as e:
        if e.errno in (errno.EADDRINUSE, getattr(errno, "WSAEADDRINUSE", -1)):
            raise PortInUse(f"port {port} is in use by another program: start Game Viewer with --port and a free port") from None
        raise
    server.daemon_threads = True
    return server
