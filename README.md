# Game Viewer

A program for Legion TD 2 with [ProLeak](https://github.com/LegionTD2-Modding/ProLeak): each game
the client shows (one you play, watch or replay) opens in a browser tab, drawn live from above:

- above each lane, its player: picture, rank, whom they send to, and a line with their legion (a
  mastermind's own icon), the fighters their roll offers and their legion spell; hovering it,
  everything the page knows of them;
- every lane, its fighters and the units walking down it as their icons, each in a ring that
  tells what it is (red for the wave, the sender's colour for a mercenary, the team's colour
  for a fighter) and a health bar during fights, with a line to what it attacks, gliding between two updates of the world (a
  unit the game teleports, to its king or onto a lane, jumps there);
- hovering a unit, its card: what it is and whose, its health and mana, the legion spell placed
  on it, its effects as the game describes them, what it attacks, the damage it dealt this wave
  and, for a mercenary, the lane it goes to;
- on each lane, the attacker and the defender that dealt the most damage this wave drawn above
  the others (the page counts the health their targets lose);
- the mercenaries waiting for the wave, where the game keeps them, and under them each team
  member's workers;
- the gates while they are closed, and the kings, each king ringed by its upgrades (attack,
  spell, regen);
- under each lane, how many units attack it and how many defend it, from the lane's end up to
  its spawn, and hovering a count, those units by type. While Game Viewer watches, ProLeak asks the server for the whole map, so every
  lane stays up to date; a lane the server sends nothing of counts as `?`;
- while fog of war hides an enemy's lane in the build phase, faded, the fighters the page saw them fight with in
  their last wave (those that fell too), or their build as the game's scoreboard (Tab) last
  showed it when the page opened after that fight; the lane's defenders count them, and each
  has its card;
- a flash when a lane leaks or is cleared, when a king is hit, and when a wave starts;
- beside the map, the wave and the next one, each player's gold, mythium, income, workers,
  value (`?` for an enemy's, which the game keeps from you), leak and king upgrades, the kings' health, the sends of the wave, what the stream
  shares (following the settings as you change them in the game), and its log lines while it
  shares them.

Game Viewer runs outside the game. It reads ProLeak's stream, so the Mods menu does not list it:
you start and stop it yourself.

## Running it

1. In the game, open Mods > Advanced, press **Turn on the stream**, and leave **Share the world**
   on.
2. Install and start Game Viewer, with [uv](https://docs.astral.sh/uv/):

   ```sh
   uvx --from git+https://github.com/LegionTD2-Modding/kidev.game-viewer game-viewer
   ```

   or with pip: `pip install git+https://github.com/LegionTD2-Modding/kidev.game-viewer`, then
   `game-viewer`.

It waits for the game, and opens a tab at each game the client shows. A game that ends keeps its
last picture and says so under the panel's data. Stop it with Ctrl+C.

| Option | Default | Effect |
|---|---|---|
| `--port` | `47610` | The page's port on `127.0.0.1`. |
| `--game` | `PROLEAK_GAME`, else Steam's default library | The game folder, for the stream's address and the unit icons. |
| `--no-browser` | off | Print each game's address instead of opening it. |

The page is served on `127.0.0.1` only and answers only pages that name it by that address.

## License

GNU Affero General Public License v3.0; see [LICENSE](LICENSE).
