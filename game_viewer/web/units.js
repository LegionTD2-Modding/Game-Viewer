// What the page draws of the units: one circle each, a little smaller than a grid square, a ring
// telling what it is, the kings' upgrade rings, the gates, the counts on each lane, the units
// dealing the most damage on each lane, and the mercenaries waiting for the wave.
var GameViewerUnits = (function () {
  'use strict';

  var DOT = 0.85;     // a unit's circle, in grid squares: a little less than one, so neighbours stay apart
  var KING_DOT = 3;
  var WAVE_RING = '#e33';
  var TEAM_RINGS = { 1: '#4a90d9', 2: '#9b59b6' };
  // The players who send mercenaries: one colour each, two of a team always far apart.
  var SENDERS = { 1: '#f39c12', 2: '#f7e017', 3: '#c0ff60', 4: '#b388ff', 5: '#26d7c4', 6: '#ff7ab8', 7: '#7fd3ff', 8: '#ffd166' };
  // The king's upgrades, each a third of its ring.
  var UPGRADES = [['attack', '#e74c3c'], ['spell', '#9b59b6'], ['regen', '#2ecc71']];
  var UPGRADE_LEVELS = 10;
  var GATE = /_gate_unit_id$/;

  function senderColor(slot) { return SENDERS[slot] || '#f0a020'; }

  function isGate(type) { return GATE.test(type || ''); }

  // The side (1, 2, ...) of a team, in the order of the team ids: the game numbers its teams
  // from 0 or from 1 depending on the mode.
  function sideOf(players, team) {
    var ids = [];
    (players || []).forEach(function (p) { if (ids.indexOf(p.team) < 0) { ids.push(p.team); } });
    ids.sort(function (a, b) { return a - b; });
    var i = ids.indexOf(team);
    return i < 0 ? 0 : i + 1;
  }

  // Each unit drawn: icon, centre, size in grid squares, ring, faded, health share, target,
  // whether it fights a unit that fights it back, and for a mercenary the player who sent it (the
  // player whose colour it wears). Kings first; then the units that fight each other, and last
  // the ones in `top` (ids, topDealers), so they are drawn on top. Gates come apart (kind "gate").
  function units(state, top) {
    var byId = {};
    var teamOf = {};
    top = top || {};
    (state.units || []).forEach(function (u) { byId[u.id] = u; });
    (state.players || []).forEach(function (p) { teamOf[p.slot] = sideOf(state.players, p.team); });
    var out = [];
    (state.units || []).forEach(function (u) {
      var gate = isGate(u.type);
      if (!gate && (u.kind === 'worker' || u.kind === 'other')) { return; }
      // The game hides a unit the server stopped sending (out of the camera's view, an opened
      // gate): what the client keeps of it is stale. A placed fighter stays where it was built.
      if (u.hidden && u.kind !== 'fighter' && u.kind !== 'king') { return; }
      var faded = false;
      if (u.kind === 'fighter' && u.hidden) {
        var fighting = byId[u.fighter];
        if (fighting && fighting.alive) { return; }
        faded = true;
      } else if (!u.alive) {
        return;
      }
      var target = byId[u.target];
      var kind = gate ? 'gate' : u.kind;
      var sender = kind === 'mercenary' && teamOf[u.color] ? u.color : null;
      out.push({
        id: u.id, gen: u.gen, type: u.type, kind: kind, owner: u.owner, x: u.x, z: u.z, sender: sender, top: !!top[u.id],
        size: kind === 'king' ? KING_DOT : DOT,
        ring: kind === 'wave' ? WAVE_RING : (kind === 'mercenary' ? senderColor(sender) : (TEAM_RINGS[teamOf[u.owner]] || '#ddd')),
        faded: faded,
        hp: u.max_hp > 0 ? Math.max(0, Math.min(1, u.hp / u.max_hp)) : 0,
        target: !faded && target && target.alive ? u.target : -1,
        mutual: !faded && !!target && target.alive && target.target === u.id,
      });
    });
    var rank = function (u) {
      if (u.kind === 'king' || u.kind === 'gate') { return 0; }
      return u.top ? 3 : (u.mutual ? 2 : 1);
    };
    return out.map(function (u, i) { return [u, i]; })
      .sort(function (a, b) { return rank(a[0]) - rank(b[0]) || a[1] - b[1]; })
      .map(function (p) { return p[0]; });
  }

  // Spreads the circles that overlap (centres closer than `gap` pixels), moving each pair apart
  // along the line between them; deterministic, so a still group stays still.
  function spread(points, gap, rounds) {
    for (var r = 0; r < (rounds || 30); r++) {
      var moved = false;
      for (var i = 0; i < points.length; i++) {
        for (var j = i + 1; j < points.length; j++) {
          var a = points[i];
          var b = points[j];
          var dx = b.px - a.px;
          var dy = b.py - a.py;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d >= gap) { continue; }
          if (d < 1e-6) {
            dx = 1;
            dy = 0;
            d = 1;
          }
          var push = (gap - d) / 2;
          a.px -= dx / d * push;
          a.py -= dy / d * push;
          b.px += dx / d * push;
          b.py += dy / d * push;
          moved = true;
        }
      }
      if (!moved) { break; }
    }
    return points;
  }

  // Moves the mercenaries waiting in each waiting area into the area as the page draws it: the
  // same place within it as within the game's area (`holds` are {real, drawn}: the game's in map
  // units, the page's as x0, y0, x1, y1), then apart from each other.
  function placeHolds(mercs, holds, gap) {
    holds.forEach(function (h) {
      var inside = mercs.filter(function (m) { return m.x >= h.real[0] && m.x <= h.real[2] && m.z >= h.real[1] && m.z <= h.real[3]; });
      var r = gap / 2;
      inside.forEach(function (m) {
        var fx = (m.x - h.real[0]) / (h.real[2] - h.real[0] || 1);
        var fz = (h.real[3] - m.z) / (h.real[3] - h.real[1] || 1);
        m.px = h.drawn[0] + r + fx * (h.drawn[2] - h.drawn[0] - 2 * r);
        m.py = h.drawn[1] + r + fz * (h.drawn[3] - h.drawn[1] - 2 * r);
      });
      spread(inside, gap);
      inside.forEach(function (m) {
        m.px = Math.max(h.drawn[0] + r, Math.min(h.drawn[2] - r, m.px));
        m.py = Math.max(h.drawn[1] + r, Math.min(h.drawn[3] - r, m.py));
      });
      // Too many for the area's width: rows from where they stand, in the game's order.
      if (overlapping(inside, gap * 0.95)) { grid(inside, h.drawn, gap); }
    });
  }

  function overlapping(points, gap) {
    for (var i = 0; i < points.length; i++) {
      for (var j = i + 1; j < points.length; j++) {
        if (Math.hypot(points[i].px - points[j].px, points[i].py - points[j].py) < gap) { return true; }
      }
    }
    return false;
  }

  // Lays `points` out in rows across `box`, starting at the row of the highest one.
  function grid(points, box, gap) {
    var cols = Math.max(1, Math.floor((box[2] - box[0]) / gap));
    var ordered = points.slice().sort(function (a, b) { return b.z - a.z || a.x - b.x || a.id - b.id; });
    var rows = Math.ceil(ordered.length / cols);
    var top = Math.min.apply(null, ordered.map(function (m) { return m.py; }));
    top = Math.max(box[1] + gap / 2, Math.min(box[3] - gap / 2 - (rows - 1) * gap, top));
    var left = box[0] + (box[2] - box[0] - (cols - 1) * gap) / 2;
    ordered.forEach(function (m, k) {
      m.px = left + (k % cols) * gap;
      m.py = top + Math.floor(k / cols) * gap;
    });
  }

  // The damage each unit dealt, as far as the page can tell: the game sends its damage tracker
  // to the player it belongs to only, so the health a unit loses between two frames goes to the
  // units attacking it then, shared evenly. `damage` is {id: amount}, `lost` {id: health lost}.
  function creditDamage(damage, units, lost) {
    var attackers = {};
    units.forEach(function (u) {
      if (u.alive && u.target !== undefined && u.target >= 0 && lost[u.target] > 0) {
        (attackers[u.target] = attackers[u.target] || []).push(u.id);
      }
    });
    Object.keys(attackers).forEach(function (id) {
      var share = lost[id] / attackers[id].length;
      attackers[id].forEach(function (a) { damage[a] = (damage[a] || 0) + share; });
    });
    return damage;
  }

  // On each lane (`lanes`, rects), the living attacker (wave unit or mercenary) and the living
  // defender that dealt the most damage (`damage`, creditDamage), as {id: true}.
  function topDealers(units, lanes, damage) {
    var top = {};
    lanes.forEach(function (r) {
      var best = { attack: [0, null], defend: [0, null] };
      units.forEach(function (u) {
        if (!u.alive || u.hidden || u.x < r[0] || u.x > r[2] || u.z < r[1] || u.z > r[3]) { return; }
        var side = u.kind === 'wave' || u.kind === 'mercenary' ? 'attack' : (u.kind === 'fighter' || u.kind === 'wave_fighter' ? 'defend' : null);
        var dealt = damage[u.id] || 0;
        if (side && dealt > best[side][0]) { best[side] = [dealt, u.id]; }
      });
      ['attack', 'defend'].forEach(function (side) { if (best[side][1] !== null) { top[best[side][1]] = true; } });
    });
    return top;
  }

  // The king's upgrades on its ring (drawn white): each third of the ring, from the top
  // clockwise attack, spell, regen, coloured as far as the team bought that upgrade
  // (UPGRADE_LEVELS a player). Returns the coloured arcs, [{color, from, to}] in turns (0 to 1).
  function kingArcs(players, team) {
    var mates = players.filter(function (p) { return p.team === team; });
    var most = UPGRADE_LEVELS * Math.max(1, mates.length);
    var arcs = [];
    UPGRADES.forEach(function (u, i) {
      var level = mates.reduce(function (s, p) { return s + ((p.king_upgrades || {})[u[0]] || 0); }, 0);
      var share = Math.max(0, Math.min(1, level / most));
      var from = i / 3;
      if (share > 0) { arcs.push({ color: u[1], from: from, to: from + share / 3 }); }
    });
    return arcs;
  }

  // An arc of a circle as an SVG path, `from` and `to` in turns from the top, clockwise.
  function arcPath(cx, cy, r, from, to) {
    var a = from * 2 * Math.PI - Math.PI / 2;
    var b = to * 2 * Math.PI - Math.PI / 2;
    var large = to - from > 0.5 ? 1 : 0;
    return 'M' + (cx + r * Math.cos(a)).toFixed(2) + ' ' + (cy + r * Math.sin(a)).toFixed(2) +
      ' A' + r.toFixed(2) + ' ' + r.toFixed(2) + ' 0 ' + large + ' 1 ' + (cx + r * Math.cos(b)).toFixed(2) + ' ' + (cy + r * Math.sin(b)).toFixed(2);
  }

  // The living units on a lane: those attacking it (wave units, mercenaries) and those
  // defending it (the fighters, as they fight in a wave or stand in the build phase). A lane
  // wholly outside the camera's view (`view`, x0 z0 x1 z1) is `unseen`: the server sends nothing
  // of it.
  function laneCounts(state, rect, view) {
    var area = laneArea((state.map || {}).regions, rect);
    var counts = { attackers: 0, defenders: 0, ids: [], defenderIds: [], unseen: !!view && view.length === 4 && !overlaps(view, area) };
    (state.units || []).forEach(function (u) {
      if (!u.alive || (u.hidden && u.kind !== 'fighter') || !inside(u, area)) { return; }
      if (u.kind === 'wave' || u.kind === 'mercenary') {
        counts.attackers++;
        counts.ids.push(u.id);
      }
      if (u.kind === 'wave_fighter' || (u.kind === 'fighter' && !u.hidden)) {
        counts.defenders++;
        counts.defenderIds.push(u.id);
      }
    });
    return counts;
  }

  function overlaps(a, b) { return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; }

  function inside(u, r) { return u.x >= r[0] && u.x <= r[2] && u.z >= r[1] && u.z <= r[3]; }

  // The ground a player's lane is fought on, from its `lane` (the map's LaneN region): the game's
  // LaneN, LaneNEnd below it and WarpCheckN up to the spawn. A wave meets the fighters at the top
  // of the grid above the lane itself. The lane alone when the map names none of them.
  function laneArea(regions, lane) {
    regions = regions || {};
    var name = Object.keys(regions).find(function (k) {
      var r = regions[k];
      return /^Lane\d+$/.test(k) && r && r.length === 4 && r.every(function (v, i) { return Math.abs(v - lane[i]) < 0.01; });
    });
    if (!name) { return lane; }
    var n = name.slice(4);
    var parts = [lane, regions['Lane' + n + 'End'], regions['WarpCheck' + n]].filter(function (r) { return r && r.length === 4; });
    return [0, 1, 2, 3].map(function (i) {
      var values = parts.map(function (r) { return r[i]; });
      return i < 2 ? Math.min.apply(null, values) : Math.max.apply(null, values);
    });
  }

  // Records the fighters each player fights with this wave as the page sees them (`memory`, by
  // slot: {wave, units: {key: {type, x, z, spell, fell}}}), each once, where its placed fighter
  // stands (else where its wave fighter first showed), with the legion spell placed on it; one
  // that dies stays, marked `fell`. A new fight starts a player's record afresh. Returns `memory`.
  function remember(memory, state) {
    var game = state.game || {};
    if (game.phase !== 'fight') { return memory; }
    var byId = {};
    (state.units || []).forEach(function (u) { byId[u.id] = u; });
    (state.units || []).forEach(function (u) {
      if (!u.alive || u.hidden || u.kind !== 'wave_fighter') { return; }
      var m = memory[u.owner];
      if (!m || m.wave !== game.wave) { m = memory[u.owner] = { wave: game.wave, units: {} }; }
      var key = u.placed >= 0 ? 'p' + u.placed : 'w' + u.id;
      if (m.units[key]) { return; }
      var tower = u.placed >= 0 ? byId[u.placed] : null;
      var at = tower || u;
      m.units[key] = { type: at.type, x: at.x, z: at.z, spell: (tower && tower.spell) || u.spell || '', fell: false, wid: u.id };
    });
    Object.keys(memory).forEach(function (slot) {
      var m = memory[slot];
      if (m.wave !== game.wave) { return; }
      Object.keys(m.units).forEach(function (k) {
        var w = byId[m.units[k].wid];
        if (w && !w.alive) { m.units[k].fell = true; }
      });
    });
    return memory;
  }

  // What the page shows of a player's lane while it cannot see it (fog of war, in the build
  // phase): the fighters it saw them fight with last (remember), else their build as the game's
  // scoreboard (Tab) last showed it (players' `build`). Drawn while no fighter of theirs stands
  // visible on it. Returns {slot: {wave, units: [{type, x, z}]}}; `wave` is null for the
  // scoreboard's.
  function echoes(state) {
    var out = {};
    var memory = state.seen || {};
    if ((state.game || {}).phase !== 'build') { return out; }
    (state.players || []).forEach(function (p) {
      if (!p.lane || p.lane.length !== 4) { return; }
      var r = laneArea((state.map || {}).regions, p.lane);
      var seen = (state.units || []).some(function (u) {
        return u.alive && !u.hidden && (u.kind === 'fighter' || u.kind === 'wave_fighter') && inside(u, r);
      });
      if (seen) { return; }
      var m = memory[p.slot];
      if (m && Object.keys(m.units).length > 0) {
        out[p.slot] = { wave: m.wave, units: Object.keys(m.units).map(function (k) {
          var e = m.units[k];
          return { type: e.type, x: e.x, z: e.z, spell: e.spell, fell: e.fell };
        }) };
      } else if (p.build && p.build.length > 0) {
        out[p.slot] = { wave: null, units: p.build };
      }
    });
    return out;
  }

  return {
    DOT: DOT, echoes: echoes, remember: remember, overlaps: overlaps, units: units, spread: spread, placeHolds: placeHolds, creditDamage: creditDamage, topDealers: topDealers, kingArcs: kingArcs, arcPath: arcPath,
    laneCounts: laneCounts, laneArea: laneArea, senderColor: senderColor, sideOf: sideOf, isGate: isGate, UPGRADES: UPGRADES,
  };
}());

if (typeof module !== 'undefined') { module.exports = GameViewerUnits; }
