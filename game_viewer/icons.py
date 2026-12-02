"""Names and icons from the game folder: the maps' `units.xml`, `researches.xml`, `legions.xml`,
`waves.xml`, `buffs.xml` (the effects on units), `powerups.xml` (the legion spells) and
`masterminds.xml` name each one's icon (`Icons/Proton.png`), which the game keeps under its HUD's
images, with the HUD's own icons (gold, workers, ...)."""
import pathlib
import re
import xml.etree.ElementTree as ET
import zipfile

MAPS = ("Legion TD 2_Data", "StreamingAssets", "Maps")
IMAGES = ("Legion TD 2_Data", "uiresources", "AeonGT", "hud", "img")
# The HUD icons the page shows, by file name under hud/img/icons.
HUD = {"Gold", "Mythium", "Income", "Worker", "Value", "Food", "Leaked", "KingUpgrade", "Attacker", "WaveInProgress", "Reroll"}
TABLES = {"units.xml": "unit", "researches.xml": "research", "legions.xml": "legion", "waves.xml": "wave",
          "buffs.xml": "buff", "powerups.xml": "powerup", "masterminds.xml": "mastermind"}
# The tables whose ids have an icon at /icon/<id>.
ICONED = ("unit", "research", "legion", "buff", "powerup", "mastermind")
# The game's text codes: colours (|c(ffcc00):...|r), pictures (|img(...) and HTML images), names
# filled in by the game (|proper(...)) and line breaks (|n).
CODES = re.compile(r"\|c\([0-9a-fA-F]+\):|\|r|\|img\([^)]*\)|\|proper\([^)]*\)|<[^>]*>")


def field_value(text):
    """The value of a map field, `type:::value`."""
    return (text or "").split(":::", 1)[-1].strip()


def plain(text):
    """A game text without its codes, on one line."""
    return " ".join(CODES.sub("", text.replace("|n", " ").replace("|amp", "&")).split())


class Icons:
    """Units, king upgrades (researches), legions, waves, effects and legion spells of the game in
    `game_dir`, read once."""

    def __init__(self, game_dir):
        self.game_dir = pathlib.Path(game_dir) if game_dir else None
        self.cache = None

    def load(self):
        tables = {name: {} for name in TABLES.values()}
        if self.game_dir is not None:
            for archive in sorted(self.game_dir.joinpath(*MAPS).glob("*.zip")):
                try:
                    zipped = zipfile.ZipFile(archive)
                except (OSError, zipfile.BadZipFile):
                    continue
                with zipped:
                    for file, tag in TABLES.items():
                        try:
                            root = ET.fromstring(zipped.read(file))
                        except (KeyError, ET.ParseError):
                            continue
                        for row in root.iter(tag):
                            rid = row.get("id")
                            if not rid or rid in tables[tag]:
                                continue
                            entry = {"name": field_value(row.findtext("name")) or rid, "icon": field_value(row.findtext("iconpath"))}
                            if tag in ("buff", "powerup"):
                                entry["tooltip"] = plain(field_value(row.findtext("tooltip")))
                                entry["good"] = field_value(row.findtext("bufftype")) != "buff_negative"
                            if tag == "wave":
                                entry["number"] = field_value(row.findtext("levelnum"))
                                entry["unit"] = field_value(row.findtext("unit"))
                                entry["amount"] = field_value(row.findtext("amount"))
                            tables[tag][rid] = entry
        self.cache = tables
        return tables

    def tables(self):
        return self.cache if self.cache is not None else self.load()

    def units(self):
        """`{unit type: {"name", "icon"}}`; empty when the game folder holds no map."""
        return self.tables()["unit"]

    def names(self):
        """What the page names: units, king upgrades and legions by id, waves by number."""
        t = self.tables()
        names = {}
        for tag in ("unit", "research", "legion", "mastermind"):
            names.update({rid: e["name"] for rid, e in t[tag].items()})
        waves = {}
        for e in t["wave"].values():
            if e.get("number", "").isdigit():
                waves[e["number"]] = {"name": e["name"], "unit": e["unit"], "amount": e.get("amount", "")}
        buffs = {rid: {"name": e["name"], "tooltip": e["tooltip"], "good": e["good"], "icon": bool(e["icon"])}
                 for rid, e in t["buff"].items()}
        spells = {rid: {"name": e["name"], "tooltip": e["tooltip"], "icon": bool(e["icon"])} for rid, e in t["powerup"].items()}
        return {"names": names, "waves": waves, "buffs": buffs, "spells": spells}

    def path(self, rid):
        """The icon file of a unit type, research, legion, effect or legion spell id, or None when it
        has none."""
        t = self.tables()
        icon = next((t[tag][rid]["icon"] for tag in ICONED if rid in t[tag]), "")
        return self.image(icon) if icon else None

    def hud(self, name):
        """One of the HUD's own icons (HUD), or None."""
        return self.image(f"Icons/{name}.png") if name in HUD else None

    def image(self, icon):
        if self.game_dir is None:
            return None
        base = self.game_dir.joinpath(*IMAGES).resolve()
        # `Icons/Proton.png`: the game's folder is lower case on disk.
        parts = icon.replace("\\", "/").split("/")
        file = base.joinpath(parts[0].lower(), *parts[1:]).resolve()
        if base not in file.parents or not file.is_file():
            return None
        return file
