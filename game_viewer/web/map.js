// The map's layout: which regions to draw, the scales from map units to page pixels, and the
// shapes of the paths. Lanes, spawns and the mercenaries' waiting areas are drawn larger than the
// paths between them, so units stay readable while the walk to the king still shows.
var GameViewerMap = (function () {
  'use strict';

  var BIG = 2;        // weight of a map unit inside a lane or a spawn
  var SMALL = 0.7;    // weight elsewhere
  var MARGIN = 6;     // map units kept around the players' lanes
  var HOLD_INSET = 1.5;
  var NAMES = 15;     // map units kept above the spawns for the players' names
  var UNDER = 0.1;    // map units a funnel reaches under the lanes' floor, hidden by their edge
  var GATE_BELOW = 0.15;  // map units from a corridor's top down to its gate, as the game builds it

  var LANE = /^Lane\d+$/;
  var SPAWN = /^Spawn\d+$/;
  var KING = /^[LR]?King$/;
  var HOLD = /^[LR]Hold$/;
  var TOP = /CorridorTop$/;
  var END = /^Lane\d+End$/;
  var GATE = /BelowGate$/;

  function kindOf(name) {
    if (LANE.test(name)) { return 'lane'; }
    if (SPAWN.test(name)) { return 'spawn'; }
    if (KING.test(name)) { return 'king'; }
    if (HOLD.test(name)) { return 'hold'; }
    if (TOP.test(name)) { return 'top'; }
    if (END.test(name)) { return 'end'; }
    if (GATE.test(name)) { return 'gate'; }
    // Areas the game uses for its own checks (walls, fog, the camera's bounds, spawn insides).
    if (/Camera|Wall|Fog|Warp|NoFighter|Hold|Ground|_Inner|Visibility/.test(name)) { return null; }
    return 'path';
  }

  // One axis: map value to page pixels, with intervals covered by `big` spans weighted BIG.
  function axis(lo, hi, edges, big, unit) {
    var cuts = edges.filter(function (e) { return e > lo && e < hi; });
    cuts.push(lo, hi);
    cuts.sort(function (a, b) { return a - b; });
    var points = [];
    var at = 0;
    for (var i = 0; i < cuts.length; i++) {
      if (i > 0) {
        var a = cuts[i - 1];
        var b = cuts[i];
        var mid = (a + b) / 2;
        var inBig = big.some(function (s) { return mid > s[0] && mid < s[1]; });
        at += (b - a) * (inBig ? BIG : SMALL) * unit;
      }
      points.push([cuts[i], at]);
    }
    return {
      size: at,
      at: function (v) {
        if (v <= points[0][0]) { return points[0][1]; }
        for (var j = 1; j < points.length; j++) {
          if (v <= points[j][0]) {
            var p = points[j - 1];
            var q = points[j];
            return q[0] === p[0] ? q[1] : p[1] + (v - p[0]) * (q[1] - p[1]) / (q[0] - p[0]);
          }
        }
        return points[points.length - 1][1];
      },
    };
  }

  // The regions to draw and the scales: the players' lanes widened by MARGIN, and every region
  // inside that width. `unit` is the page pixels of a map unit inside a lane.
  function scale(regions, lanes, unit) {
    unit = unit || 16;
    var shown = lanes.filter(function (l) { return l && l.length === 4; });
    if (shown.length === 0) {
      shown = Object.keys(regions).filter(function (n) { return LANE.test(n); }).map(function (n) { return regions[n]; });
    }
    if (shown.length === 0) { return null; }
    var x0 = Math.min.apply(null, shown.map(function (l) { return l[0]; })) - MARGIN;
    var x1 = Math.max.apply(null, shown.map(function (l) { return l[2]; })) + MARGIN;
    var kept = {};
    Object.keys(regions).forEach(function (n) {
      var r = regions[n];
      if (kindOf(n) && r[0] >= x0 && r[2] <= x1) { kept[n] = r; }
    });
    var all = Object.keys(kept).map(function (n) { return kept[n]; }).concat(shown);
    // Room under the kings for their health, and above the spawns for the players' names.
    var z0 = Math.min.apply(null, all.map(function (r) { return r[1]; })) - 5;
    var z1 = Math.max.apply(null, all.map(function (r) { return r[3]; })) + NAMES;
    var bigX = Object.keys(kept).filter(function (n) { return LANE.test(n) || SPAWN.test(n); }).map(function (n) { return kept[n]; });
    // Down the map only the lanes are large: the spawns above them hold the players' names.
    var bigZ = Object.keys(kept).filter(function (n) { return LANE.test(n); }).map(function (n) { return kept[n]; });
    var xs = axis(x0, x1, all.reduce(function (e, r) { return e.concat([r[0], r[2]]); }, []),
      bigX.map(function (r) { return [r[0], r[2]]; }), unit / BIG);
    var zs = axis(z0, z1, all.reduce(function (e, r) { return e.concat([r[1], r[3]]); }, []),
      bigZ.map(function (r) { return [r[1], r[3]]; }), unit / BIG);
    return {
      regions: kept,
      width: xs.size,
      height: zs.size,
      unit: unit,
      x: xs.at,
      y: function (z) { return zs.size - zs.at(z); },
    };
  }

  function centre(r) { return (r[0] + r[2]) / 2; }

  function nearest(list, x) {
    return list.slice().sort(function (a, b) { return Math.abs(centre(a) - x) - Math.abs(centre(b) - x); })[0];
  }

  // What the page draws of the map, in map units: lanes, spawns, the waiting areas (all of one
  // size), each king's corridor (as wide as its top) and one funnel from each lane's end into the
  // nearest corridor. Without kings on the map, its other paths as they are. `gates` are the gate
  // units ({x, z}), where the funnels are narrowest.
  function shapes(regions, gates) {
    var by = { lane: [], spawn: [], king: [], hold: [], top: [], end: [], gate: [], path: [] };
    Object.keys(regions).sort().forEach(function (n) {
      var kind = kindOf(n);
      if (kind) { by[kind].push({ name: n, rect: regions[n] }); }
    });
    var out = { lanes: by.lane, spawns: by.spawn, holds: [], corridors: [], funnels: [], paths: [] };
    if (by.hold.length > 0) {
      // Drawn all of one size and at one height, between the lanes: `real` is where the game
      // keeps the mercenaries waiting.
      // A little narrower than the narrowest, so the area stands apart from the lanes beside it.
      var w = Math.min.apply(null, by.hold.map(function (h) { return h.rect[2] - h.rect[0]; })) - HOLD_INSET;
      var h = Math.min.apply(null, by.hold.map(function (o) { return o.rect[3] - o.rect[1]; }));
      var laneZ = by.lane.length
        ? by.lane.reduce(function (s, l) { return s + (l.rect[1] + l.rect[3]) / 2; }, 0) / by.lane.length : null;
      out.holds = by.hold.map(function (o) {
        var cx = centre(o.rect);
        var cz = laneZ !== null ? laneZ : (o.rect[1] + o.rect[3]) / 2;
        return { name: o.name, real: o.rect, rect: [cx - w / 2, cz - h / 2, cx + w / 2, cz + h / 2] };
      });
    }
    if (by.king.length === 0) {
      out.paths = by.path.concat(by.end, by.top);
      return out;
    }
    // Each corridor runs from its king up to its gate, where the funnel is narrowest: the gate unit,
    // else where the game builds it (GATE_BELOW under the corridor's top, on a map with gates). On
    // a map without gates, up to the corridor's top.
    var tops = by.top.map(function (t) { return t.rect; });
    var below = by.gate.map(function (g) { return g.rect; });
    var units = (gates || []).map(function (g) { return [g.x, g.z, g.x, g.z]; });
    out.corridors = by.king.map(function (k) {
      var top = tops.length ? nearest(tops, centre(k.rect)) : null;
      var x0 = top ? top[0] : k.rect[0];
      var x1 = top ? top[2] : k.rect[2];
      var gate = units.filter(function (g) { return g[0] >= x0 && g[0] <= x1; })[0];
      var built = below.length > 0 && top ? top[1] - GATE_BELOW : null;
      var z1 = gate ? gate[1] : (built !== null ? built : (top ? top[3] : k.rect[3]));
      return { name: k.name, king: k.rect, rect: [x0, k.rect[1], x1, z1] };
    });
    var ends = {};
    by.end.forEach(function (e) { ends[e.name.replace(/End$/, '')] = e.rect; });
    // One funnel for each corridor, from the bottom of all the lanes that walk into it (and the
    // ground between them) down to the corridor's top.
    var rects = out.corridors.map(function (o) { return o.rect; });
    out.funnels = out.corridors.map(function (c) {
      var mine = by.lane.filter(function (l) { return nearest(rects, centre(l.rect)) === c.rect; });
      if (mine.length === 0) { return null; }
      var x0 = Math.min.apply(null, mine.map(function (l) { return l.rect[0]; }));
      var x1 = Math.max.apply(null, mine.map(function (l) { return l.rect[2]; }));
      // From just under the lanes' floor (so the two join without a seam), straight down past the
      // lane ends, then narrowing to the corridor at its gate.
      var top = Math.min.apply(null, mine.map(function (l) { return l.rect[1]; })) + UNDER;
      var down = Math.max.apply(null, mine.map(function (l) { return ends[l.name] ? ends[l.name][1] : l.rect[1] - 3; }));
      return { name: c.name, points: [[x0, top], [x1, top], [x1, down], [c.rect[2], c.rect[3]], [c.rect[0], c.rect[3]], [x0, down]] };
    }).filter(Boolean);
    return out;
  }

  // A lane's squares start at its own edges (a lane spans 77.5 to 91.5 on the 2v2 map).
  function gridLines(r) {
    var lines = [];
    for (var gx = r[0] + 1; gx < r[2] - 1e-6; gx++) { lines.push({ x: gx }); }
    for (var gz = r[1] + 1; gz < r[3] - 1e-6; gz++) { lines.push({ z: gz }); }
    return lines;
  }

  function inside(r, x, z) { return x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]; }

  return { kindOf: kindOf, scale: scale, shapes: shapes, gridLines: gridLines, inside: inside };
}());

if (typeof module !== 'undefined') { module.exports = GameViewerMap; }
