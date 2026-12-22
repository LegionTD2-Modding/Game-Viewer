# Game Viewer

Watch your Legion TD 2 games from above in your web browser with Game Viewer and [ProLeak](https://github.com/LegionTD2-Modding/ProLeak).

Game Viewer displays a live, interactive overview of any game you play, spectate or replay. It lets you follow the entire map, inspect units and compare players without constantly moving the camera in the game.

## Features

### Players and builds

- See each player's picture, rank, legion, fighter roll, legion spell and send target above their lane. Hover over the player information to see more details.
- During the build phase, enemy lanes show a faded version of their last known build, including fighters that died during the previous wave. This information comes from the previous fight or the game's scoreboard, not their current hidden build.

### Live combat

- Follow fighters, waves and mercenaries as they move across the map. Coloured rings identify their type or team, health bars show their remaining health and lines indicate what they are attacking.
- Hover over a unit to inspect its owner, health, mana, legion spell, active effects, attack target, damage dealt during the wave and, for mercenaries, destination lane.
- See the attacker and defender that dealt the most damage on each lane, based on the health lost by their targets.
- View incoming mercenaries, workers, closed gates, kings and their upgrades.
- See how many attackers and defenders are on each lane, including their unit types by hovering over the counts. Previous builds count towards the defenders shown during the build phase. Unavailable lane information is marked with `?`.
- Visual alerts highlight leaks, cleared lanes, damage to the king and the beginning of each wave.

### Game statistics

A panel beside the map displays the current and upcoming waves, each player's gold, mythium, income, workers, value, leaks and king upgrades, along with king health and the mercenaries sent during the wave. Information hidden by the game, such as enemy fighter value, is marked with `?`.

The panel also shows which information ProLeak is currently sharing and displays its logs when log sharing is enabled. Changes to sharing settings are reflected in the viewer.

While Game Viewer is running, ProLeak requests updates for the entire map so that visible information from every lane stays current.

Game Viewer runs separately from Legion TD 2 and is not listed in the Mods menu. You start and stop it yourself.

## Running it

1. In the game, open Mods > Advanced, press **Turn on the stream** and make sure **Share the world** is enabled.
2. Install and start Game Viewer using [uv](https://docs.astral.sh/uv/):

   ```sh
   uvx --from git+https://github.com/LegionTD2-Modding/Game-Viewer game-viewer
   ```

   Alternatively, install it with pip:

   ```sh
   pip install git+https://github.com/LegionTD2-Modding/Game-Viewer
   game-viewer
   ```

Game Viewer waits for the game and automatically opens a browser tab for each match you enter, spectate or replay. When a match ends, its tab keeps the final view and indicates that the match has ended.

Press Ctrl+C in the terminal to stop Game Viewer.

| Option | Default | Description |
|---|---|---|
| `--port` | `47610` | Choose the local web page's port. |
| `--game` | `PROLEAK_GAME`, otherwise Steam's default library | Specify the game folder so Game Viewer can find ProLeak's stream and the unit icons. |
| `--no-browser` | Off | Print the address of each match instead of opening a browser tab automatically. |

The viewer is only accessible locally through `127.0.0.1` and only accepts requests addressed to that location.

## License

GNU Affero General Public License v3.0. See [LICENSE](LICENSE).
