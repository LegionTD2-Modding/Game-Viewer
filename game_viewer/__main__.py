"""Game Viewer: each game the client shows, drawn live in a browser tab.

Run `game-viewer` while the game runs with its stream on (Mods > Advanced > Turn on the stream,
Share the world on). It waits for the game, and opens a tab for each game shown."""
import argparse
import asyncio
import os
import pathlib
import shutil
import subprocess
import sys
import threading
import webbrowser

from proleak import stream

from .games import Games
from .icons import Icons
from .server import PortInUse, serve

DEFAULT_PORT = 47610
RETRY_S = 2


STEAM_GAMES = (
    pathlib.Path.home() / ".local" / "share" / "Steam" / "steamapps" / "common" / "Legion TD 2",
    pathlib.Path("C:/Program Files (x86)/Steam/steamapps/common/Legion TD 2"),
)


def game_folder(given):
    """The game folder: `given`, else PROLEAK_GAME, else the first of Steam's default folders that holds the game."""
    if given:
        return given
    if os.environ.get("PROLEAK_GAME"):
        return os.environ["PROLEAK_GAME"]
    return next((str(g) for g in STEAM_GAMES if g.is_dir()), None)


def say_now(text):
    """Prints at once, also when the output goes to a pipe or a file."""
    print(text, flush=True)


async def follow(games, base_url, *, game_dir=None, connect=stream.connect, opener=webbrowser.open,
                 say=say_now, sleep=asyncio.sleep, stop=None):
    """Reads the stream into `games` and opens a tab at each new game, connecting again
    every RETRY_S seconds until `stop` (an asyncio.Event) is set. Says each new reason once."""
    said = None

    def tell(text):
        nonlocal said
        if text != said:
            say(text)
            said = text

    while stop is None or not stop.is_set():
        try:
            async with connect(game_dir) as client:
                tell(f"Connected to the game's stream (ProLeak {client.hello.get('proleak', '?')}).")
                games.feed({"type": "shares", "shares": dict(client.shares)})
                if not client.shares.get("world"):
                    tell("The stream does not share the world: turn on Share the world in Mods > Advanced, under the stream.")
                async for message in client:
                    if message.get("type") == "shares":
                        if message.get("shares", {}).get("world"):
                            tell("The stream shares the world.")
                        else:
                            tell("The stream does not share the world: turn on Share the world in Mods > Advanced, under the stream.")
                    watched = games.watched()
                    started = games.feed(message)
                    if started is not None:
                        url = f"{base_url}/game/{started}"
                        tell(f"Game {started}: {url}")
                        # An open page goes on to the new game by itself: a new tab only without one.
                        if not watched:
                            opener(url)
                    if stop is not None and stop.is_set():
                        return
            games.lost()
            tell("The stream closed (the game quit or the stream was turned off); waiting for it.")
        except stream.StreamUnavailable as e:
            games.lost()
            tell(f"Waiting for the game's stream: {e}.")
        await sleep(RETRY_S)


def open_quietly(url):
    """Opens `url` in the default browser without the browser's own messages in this terminal."""
    opener = shutil.which("xdg-open") if sys.platform.startswith("linux") else None
    if opener is None:
        webbrowser.open(url)
        return
    subprocess.Popen([opener, url], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="game-viewer", description="Draw each game the Legion TD 2 client shows in a browser tab.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="the local page's port")
    parser.add_argument("--game", help="the game folder (default: PROLEAK_GAME, else Steam's default library)")
    parser.add_argument("--no-browser", action="store_true", help="print each game's address instead of opening it")
    args = parser.parse_args(argv)
    games = Games()
    game_dir = game_folder(args.game)
    try:
        server = serve(games, Icons(game_dir), args.port)
    except PortInUse as e:
        parser.exit(1, f"game-viewer: {e}\n")
    threading.Thread(target=server.serve_forever, name="game-viewer web", daemon=True).start()
    base_url = f"http://127.0.0.1:{args.port}"
    say_now(f"Game Viewer on {base_url}; stop it with Ctrl+C.")
    opener = (lambda url: None) if args.no_browser else open_quietly
    try:
        asyncio.run(follow(games, base_url, game_dir=game_dir, opener=opener))
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
