"""The games the stream showed, each kept whole, and the open pages that follow them.

A game starts with a `world` message after no game (or after its end), and gets the next id.
Updates apply to it and go to its pages; `world.end`, or the world no longer shared, ends it.
An ended game keeps its last state, its result (`game.ended`) and why it ended."""
import collections
import queue
import threading

from proleak.stream import World

# A page that falls this far behind is sent the whole game again.
BACKLOG = 2000
# The log lines a page opened late still gets.
LOG_LINES = 300


def whole(world):
    """A `World` as the stream's whole `world` message."""
    return {"type": "world", "frame": world.frame, "game": dict(world.game), "map": world.map,
            "players": list(world.players.values()), "teams": list(world.teams), "units": list(world.units.values())}


class Game:
    def __init__(self, game_id, message):
        self.id = game_id
        self.world = World(message)
        self.ended = None
        self.result = None
        self.pages = []


class Games:
    """Thread safe: the stream reader feeds it, the web server's threads read it."""

    def __init__(self):
        self.lock = threading.Lock()
        self.logs = collections.deque(maxlen=LOG_LINES)
        # What the stream shares now (events, log, world rate), as its hello and shares messages say.
        self.shares = None
        self.games = {}
        self.current = None
        self.next_id = 1

    def feed(self, message):
        """Applies one stream message; returns the id of a game it started, else None."""
        kind = message.get("type")
        with self.lock:
            if kind == "shares":
                self.shares = dict(message.get("shares", {}))
                note = {"type": "shares", "shares": self.shares}
                for game in self.games.values():
                    if game.ended is None:
                        self.send(game, note)
                game = self.games.get(self.current) if self.current is not None else None
                if game is not None and game.ended is None and not self.shares.get("world"):
                    self.end(game, "world share off")
                return None
            if kind == "log":
                line = {"type": "log", "time": message.get("time", ""), "level": message.get("level", ""),
                        "source": message.get("source", ""), "message": message.get("message", "")}
                self.logs.append(line)
                for game in self.games.values():
                    if game.ended is None:
                        self.send(game, line)
                return None
            game = self.games.get(self.current) if self.current is not None else None
            if kind == "world":
                if game is not None and game.ended is None:
                    # A whole world during a game (a new client, lost messages): the same game.
                    game.world = World(message)
                    self.send(game, whole(game.world))
                    return None
                game = Game(str(self.next_id), message)
                self.next_id += 1
                # The pages following the games before go on to this one.
                for before in self.games.values():
                    self.send(before, {"type": "next", "game": game.id})
                self.games[game.id] = game
                self.current = game.id
                return game.id
            if game is None or game.ended is not None:
                return None
            if kind == "world.update":
                game.world.apply(message)
                # A map whose regions loaded after the game was first sent (whatever the client's version).
                if "map" in message:
                    game.world.map = dict(message["map"])
                self.send(game, message)
            elif kind == "world.end":
                self.end(game, "over")
            elif kind == "event" and message.get("name") == "game.ended" and message.get("phase", "post") == "post":
                game.result = message.get("fields", {}).get("result")
                self.send(game, {"type": "result", "result": game.result})
        return None

    def lost(self):
        """The stream is gone: the game being shown ends."""
        with self.lock:
            game = self.games.get(self.current) if self.current is not None else None
            if game is not None and game.ended is None:
                self.end(game, "stream lost")

    def end(self, game, why):
        game.ended = why
        self.send(game, {"type": "end", "why": why, "result": game.result})

    def send(self, game, message):
        for page in game.pages:
            try:
                page.put_nowait(message)
            except queue.Full:
                while True:
                    try:
                        page.get_nowait()
                    except queue.Empty:
                        break
                page.put_nowait(whole(game.world))

    def watched(self):
        """Whether a page follows any game now: it will go on to the next game by itself."""
        with self.lock:
            return any(game.pages for game in self.games.values())

    def ids(self):
        with self.lock:
            return list(self.games)

    def follow(self, game_id):
        """`(messages so far, queue of the next ones)` for a page, or None for an unknown game."""
        with self.lock:
            game = self.games.get(game_id)
            if game is None:
                return None
            page = queue.Queue(BACKLOG)
            game.pages.append(page)
            first = [whole(game.world)]
            if self.shares is not None:
                first.append({"type": "shares", "shares": dict(self.shares)})
            if self.logs:
                first.append({"type": "logs", "lines": list(self.logs)})
            if game.result is not None:
                first.append({"type": "result", "result": game.result})
            if game.ended is not None:
                first.append({"type": "end", "why": game.ended, "result": game.result})
            return first, page

    def leave(self, game_id, page):
        with self.lock:
            game = self.games.get(game_id)
            if game is not None and page in game.pages:
                game.pages.remove(page)
