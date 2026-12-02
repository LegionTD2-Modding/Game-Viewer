// Game Viewer's page: the map from above (map.js), every unit at its live position (units.js),
// the moments worth a glance animated (fx.js) and the panel beside it (panel.js).
var GameViewer = (function () {
  'use strict';

  var M = typeof GameViewerMap !== 'undefined' ? GameViewerMap : require('./map.js');
  var U = typeof GameViewerUnits !== 'undefined' ? GameViewerUnits : require('./units.js');
  var F = typeof GameViewerFx !== 'undefined' ? GameViewerFx : require('./fx.js');
  var P = typeof GameViewerPanel !== 'undefined' ? GameViewerPanel : require('./panel.js');

  var UNIT = 16;      // page pixels of a grid square
  var TELEPORT = 4 * UNIT;   // page pixels: a unit moved farther between two updates jumps there
  var NAME_WIDER = 10;   // page pixels a player's block reaches past each side of their lane
  var NAME_ABOVE = 37;   // page pixels from a lane's drawn top up to the centre of its player's block
  var NAME_PAD = 4;      // page pixels a block's border keeps around its content

  // The state a page keeps, from the stream's world messages, with the damage each unit dealt
  // this wave as far as the page can tell (units.js creditDamage).
  function apply(state, m) {
    if (m.type === 'world') {
      // The same game sent whole again (after the stream dropped messages) keeps what was seen.
      var fresh = { game: m.game || {}, map: m.map || {}, players: m.players || [], teams: m.teams || [], units: m.units || [], end: null, result: null,
        damage: {}, seen: state ? state.seen : {} };
      U.remember(fresh.seen, fresh);
      return fresh;
    }
    if (!state) { return state; }
    if (m.type === 'world.update') {
      if (m.game && m.game.wave !== undefined && m.game.wave !== state.game.wave) { state.damage = {}; }
      Object.assign(state.game, m.game || {});
      if (m.map) { state.map = m.map; }
      Object.keys(m.players || {}).forEach(function (slot) {
        var p = state.players.find(function (q) { return String(q.slot) === slot; });
        if (p) { Object.assign(p, m.players[slot]); } else { state.players.push(m.players[slot]); }
      });
      if (m.teams) { state.teams = m.teams; }
      var byId = {};
      var lost = {};
      state.units.forEach(function (u) { byId[u.id] = u; });
      Object.keys(m.units || {}).forEach(function (id) {
        var fields = m.units[id];
        var u = byId[id];
        if (!u || (fields.gen !== undefined && fields.gen !== u.gen)) {
          byId[id] = Object.assign({ id: Number(id) }, fields);
          delete state.damage[id];
        } else {
          if (fields.hp !== undefined && fields.hp < u.hp) { lost[id] = u.hp - fields.hp; }
          Object.assign(u, fields);
        }
      });
      (m.gone || []).forEach(function (id) { delete byId[id]; });
      state.units = Object.keys(byId).map(function (k) { return byId[k]; });
      U.creditDamage(state.damage, state.units, lost);
      U.remember(state.seen, state);
    } else if (m.type === 'result') {
      state.result = m.result;
    } else if (m.type === 'end') {
      state.end = m.why;
      state.result = m.result || state.result;
    }
    return state;
  }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function f(n) { return n.toFixed(1); }

  // The page geometry of this state: scales, shapes, each player's lane.
  function layout(state) {
    var regions = (state.map && state.map.regions) || {};
    if (Object.keys(regions).length === 0) { return null; }
    var L = M.scale(regions, state.players.map(function (p) { return p.lane; }), UNIT);
    if (!L) { return null; }
    L.shapes = M.shapes(L.regions, state.units.filter(function (u) { return U.isGate(u.type); }));
    return L;
  }

  // A king's floor as one shape, so no seam shows between its parts: the funnel from the lanes
  // (when lanes walk into it), then the corridor down to the king, rounded under it.
  function floor(L, c, funnel) {
    var x0 = L.x(c.rect[0]);
    var x1 = L.x(c.rect[2]);
    var top = L.y(c.rect[3]);
    var r = (x1 - x0) / 2;
    var bottom = L.y(c.rect[1]);
    var pt = function (p) { return f(L.x(p[0])) + ',' + f(L.y(p[1])); };
    var d = funnel
      ? 'M' + funnel.points.slice(0, 3).map(pt).join(' L')
      : 'M' + f(x0) + ',' + f(top) + ' L' + f(x1) + ',' + f(top);
    d += ' L' + f(x1) + ',' + f(top) + ' L' + f(x1) + ',' + f(bottom) +
      ' A' + f(r) + ',' + f(r) + ' 0 0 1 ' + f(x0) + ',' + f(bottom) + ' L' + f(x0) + ',' + f(top);
    if (funnel) { d += ' L' + pt(funnel.points[5]); }
    return d + ' Z';
  }

  // The lanes' drawn tops: each lane's floor reaches up over its spawn, where its units appear,
  // above its grid. Lane name to map z.
  function laneTops(S) {
    var tops = {};
    S.lanes.forEach(function (l) {
      var spawn = S.spawns.find(function (s) { return s.rect[0] <= l.rect[0] + 1 && s.rect[2] >= l.rect[2] - 1; });
      tops[l.name] = spawn ? spawn.rect[3] : l.rect[3] + 3;
    });
    return tops;
  }

  function rect(L, r) {
    var x = L.x(r[0]);
    var y = L.y(r[3]);
    return { x: x, y: y, w: L.x(r[2]) - x, h: L.y(r[1]) - y };
  }

  function teamOfLane(state, r) {
    var p = state.players.find(function (q) { return q.lane && q.lane.length === 4 && q.lane[0] === r[0] && q.lane[1] === r[1]; });
    return p ? U.sideOf(state.players, p.team) : 0;
  }

  // Each player's lane counts (units.js laneCounts), by slot. A lane fog of war hides counts the
  // fighters last seen on it (units.js echoes), marked `stale`.
  function counts(state) {
    var out = {};
    var echoes = U.echoes(state);
    state.players.forEach(function (p) {
      if (!p.lane || p.lane.length !== 4) { return; }
      var c = U.laneCounts(state, p.lane, (state.game || {}).view);
      if (c.defenders === 0 && echoes[p.slot]) {
        c.defenders = echoes[p.slot].units.length;
        c.stale = true;
      }
      out[p.slot] = c;
    });
    return out;
  }

  function kings(state) {
    var out = {};
    (state.teams || []).forEach(function (t) {
      var k = state.units.find(function (u) { return u.id === t.king; });
      if (k && k.max_hp > 0) { out[t.id] = k.hp / k.max_hp; }
    });
    return out;
  }

  // The players of the team whose lanes stand on either side of x (a waiting area's centre), by
  // lane from left to right.
  function workersOf(state, x) {
    var laned = state.players.filter(function (p) { return p.lane && p.lane.length === 4; });
    var near = laned.slice().sort(function (a, b) {
      return Math.abs((a.lane[0] + a.lane[2]) / 2 - x) - Math.abs((b.lane[0] + b.lane[2]) / 2 - x);
    })[0];
    if (!near) { return []; }
    return laned.filter(function (p) { return p.team === near.team; }).sort(function (a, b) { return a.lane[0] - b.lane[0]; });
  }

  // Where a gliding unit is drawn at `now`: on its way from where it was drawn to where the game
  // has it, over `m.duration` milliseconds.
  function position(m, now) {
    var t = m.duration > 0 ? Math.max(0, Math.min(1, (now - m.t0) / m.duration)) : 1;
    return [m.from[0] + (m.to[0] - m.from[0]) * t, m.from[1] + (m.to[1] - m.from[1]) * t];
  }

  // A unit's new place `to` (page pixels) from the game: it glides there from where it is drawn
  // (`prev`, null for a unit not drawn yet), or jumps there when it is new, another unit on its id
  // (`gen`), or moved farther than TELEPORT (the game teleported it, to its king or onto a lane).
  function glide(prev, gen, to, now, duration) {
    var jump = { gen: gen, from: to, to: to, t0: now, duration: 0 };
    if (!prev || prev.gen !== gen) { return jump; }
    var at = position(prev, now);
    if (Math.hypot(to[0] - at[0], to[1] - at[1]) > TELEPORT) { return jump; }
    return { gen: gen, from: at, to: to, t0: now, duration: duration };
  }

  function svg(state, names, laneCounts) {
    var L = layout(state);
    if (!L) { return '<p class="empty">Waiting for the map.</p>'; }
    var S = L.shapes;
    var out = ['<svg viewBox="0 0 ' + f(L.width) + ' ' + f(L.height) + '" class="map">'];
    out.push('<defs><clipPath id="dot" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5"/></clipPath></defs>');
    S.paths.forEach(function (p) {
      var b = rect(L, p.rect);
      out.push('<rect class="path" x="' + f(b.x) + '" y="' + f(b.y) + '" width="' + f(b.w) + '" height="' + f(b.h) + '" rx="3"/>');
    });
    // Each king's corridor and funnel in the colour of the team whose lanes walk into it.
    var sideOfCorridor = {};
    S.corridors.forEach(function (c) {
      var cx = (c.rect[0] + c.rect[2]) / 2;
      var near = state.players.filter(function (p) { return p.lane && p.lane.length === 4; }).sort(function (a, b) {
        return Math.abs((a.lane[0] + a.lane[2]) / 2 - cx) - Math.abs((b.lane[0] + b.lane[2]) / 2 - cx);
      })[0];
      sideOfCorridor[c.name] = near ? U.sideOf(state.players, near.team) : 0;
    });
    var funnelOf = {};
    S.funnels.forEach(function (fu) { funnelOf[fu.name] = fu; });
    S.corridors.forEach(function (c) {
      out.push('<path class="path side' + sideOfCorridor[c.name] + '" d="' + floor(L, c, funnelOf[c.name]) + '"/>');
    });
    var holds = S.holds.map(function (h) {
      var b = rect(L, h.rect);
      out.push('<rect class="hold" x="' + f(b.x) + '" y="' + f(b.y) + '" width="' + f(b.w) + '" height="' + f(b.h) + '" rx="6" data-tip="Mercenaries waiting for the wave"/>');
      return { real: h.real, drawn: [b.x, b.y, b.x + b.w, b.y + b.h] };
    });
    var tops = laneTops(S);
    S.lanes.forEach(function (l) {
      var b = rect(L, l.rect);
      var top = L.y(tops[l.name]);
      var team = teamOfLane(state, l.rect);
      out.push('<g class="lane team' + team + '" data-lane="' + esc(l.name) + '"><rect class="ground" x="' + f(b.x) + '" y="' + f(top) + '" width="' + f(b.w) + '" height="' + f(b.y + b.h - top) + '" rx="4"/>');
      M.gridLines(l.rect).forEach(function (g) {
        out.push(g.x !== undefined
          ? '<line class="grid" x1="' + f(L.x(g.x)) + '" y1="' + f(b.y) + '" x2="' + f(L.x(g.x)) + '" y2="' + f(b.y + b.h) + '"/>'
          : '<line class="grid" x1="' + f(b.x) + '" y1="' + f(L.y(g.z)) + '" x2="' + f(b.x + b.w) + '" y2="' + f(L.y(g.z)) + '"/>');
      });
      out.push('<line class="grid" x1="' + f(b.x) + '" y1="' + f(b.y) + '" x2="' + f(b.x + b.w) + '" y2="' + f(b.y) + '"/>');
      out.push('<rect class="edge" x="' + f(b.x) + '" y="' + f(top) + '" width="' + f(b.w) + '" height="' + f(b.y + b.h - top) + '" rx="4"/></g>');
    });
    var owners = {};
    state.players.forEach(function (p) { owners[p.slot] = p.name; });
    // Under each waiting area, above the funnel: the workers of the team whose lanes it stands between.
    S.holds.forEach(function (h) {
      var cx = (h.rect[0] + h.rect[2]) / 2;
      var mates = workersOf(state, cx);
      if (mates.length === 0) { return; }
      var y = (L.y(h.rect[1]) + L.y(mates[0].lane[1])) / 2;
      var step = 30;
      mates.forEach(function (p, i) {
        var x = L.x(cx) + (i - (mates.length - 1) / 2) * step;
        var n = p.workers === null || p.workers === undefined ? '?' : String(Math.round(p.workers * 10) / 10);
        out.push('<g class="workers" data-tip="' + esc('[P' + p.slot + '] ' + (p.name || '') + ': ' + (n === '?' ? 'workers unknown (the game keeps them from you)' : n + ' workers')) +
          '"><image href="/hud/Worker.png" x="' + f(x - 9) + '" y="' + f(y - 9) + '" width="18" height="18"/><text x="' + f(x + 12) + '" y="' + f(y - 3) +
          '">' + esc(n) + '</text></g>');
      });
    });
    var dealers = U.topDealers(state.units, state.players.filter(function (p) { return p.lane && p.lane.length === 4; }).map(function (p) { return p.lane; }), state.damage || {});
    state.players.forEach(function (p) {
      if (!p.lane || p.lane.length !== 4) { return; }
      var cx = L.x((p.lane[0] + p.lane[2]) / 2);
      var mine = S.lanes.find(function (l) { return l.rect[0] === p.lane[0] && l.rect[1] === p.lane[1]; });
      var ground = L.y(mine ? tops[mine.name] : p.lane[3]);
      out.push(nameBlock(state, p, L.x(p.lane[0]) - NAME_WIDER, ground - NAME_ABOVE, L.x(p.lane[2]) - L.x(p.lane[0]) + 2 * NAME_WIDER));
      // The lane's living attackers and defenders, under the lane; unknown outside what the server
      // sends. Hovered, each shows its card (countCard()).
      var c = laneCounts[p.slot] || { attackers: 0, defenders: 0 };
      var y = L.y(p.lane[1]) + 12;
      var att = c.unseen ? '?' : c.attackers;
      var def = c.unseen ? '?' : c.defenders;
      var defClass = c.stale ? 'def stale' : 'def';
      out.push('<g class="counts"><g data-count="' + p.slot + ':attack"><circle class="att" cx="' + f(cx - 18) + '" cy="' + f(y) + '" r="8"/><text x="' + f(cx - 18) + '" y="' + f(y + 3.5) + '">' + att +
        '</text></g><g data-count="' + p.slot + ':defend"><circle class="' + defClass + '" cx="' + f(cx + 18) + '" cy="' + f(y) + '" r="8"/><text x="' + f(cx + 18) + '" y="' + f(y + 3.5) + '">' + def + '</text></g></g>');
    });
    // An enemy's last build, faded, on a lane the page cannot see.
    var echoes = U.echoes(state);
    var r0 = U.DOT * L.unit / 2;
    Object.keys(echoes).forEach(function (slot) {
      echoes[slot].units.forEach(function (b, i) {
        var x = L.x(b.x);
        var y = L.y(b.z);
        out.push('<g class="unit echo' + (b.fell ? ' fell' : '') + '" data-echo="' + slot + ':' + i + '">' +
          '<image href="/icon/' + encodeURIComponent(b.type) + '" x="' + f(x - r0) + '" y="' + f(y - r0) + '" width="' + f(2 * r0) + '" height="' + f(2 * r0) +
          '" clip-path="url(#dot)" preserveAspectRatio="xMidYMid slice"/><circle class="ring" cx="' + f(x) + '" cy="' + f(y) + '" r="' + f(r0) + '" stroke="#9aa4b2" stroke-width="1.5"/></g>');
      });
    });
    var drawn = U.units(state, dealers);
    drawn.forEach(function (u) {
      u.px = L.x(u.x);
      u.py = L.y(u.z);
    });
    var gap = U.DOT * L.unit * 1.15;
    var mercs = drawn.filter(function (u) { return u.kind === 'mercenary'; });
    U.placeHolds(mercs, holds, gap);
    var at = {};
    drawn.forEach(function (u) { at[u.id] = u; });
    drawn.forEach(function (u) {
      var t = at[u.target];
      if (!t || (u.mutual && u.id > t.id)) { return; }
      out.push('<line class="' + (u.mutual ? 'duel' : 'attack') + '" data-a="' + u.id + '" data-b="' + t.id + '" x1="' + f(u.px) + '" y1="' + f(u.py) + '" x2="' + f(t.px) + '" y2="' + f(t.py) + '"/>');
    });
    var teamOfKing = {};
    (state.teams || []).forEach(function (t) { teamOfKing[t.king] = t.id; });
    var building = (state.game || {}).phase === 'build';
    drawn.forEach(function (u) {
      if (u.kind === 'gate') {
        var title = esc(names[u.type] || u.type);
        var c = S.corridors.length ? S.corridors.slice().sort(function (a, b) {
          return Math.abs((a.rect[0] + a.rect[2]) / 2 - u.x) - Math.abs((b.rect[0] + b.rect[2]) / 2 - u.x);
        })[0].rect : [u.x - 4, u.z, u.x + 4, u.z];
        var x0 = L.x(c[0]);
        var x1 = L.x(c[2]);
        out.push('<g class="gate"><title>' + title + '</title><rect class="bar" x="' + f(x0 - 3) + '" y="' + f(u.py - 4) + '" width="' + f(x1 - x0 + 6) + '" height="8" rx="3"/></g>');
        return;
      }
      // A unit is drawn around its own origin and moved into place, so the page can glide it
      // between two updates (glide()).
      var r = u.size * L.unit / 2;
      var ring = '<circle class="ring" cx="0" cy="0" r="' + f(r) + '" stroke="' + u.ring + '" stroke-width="1.5"/>';
      if (u.kind === 'king') {
        // White all round, the bought upgrades over it.
        ring = '<circle class="ring" cx="0" cy="0" r="' + f(r + 1) + '" stroke="#fff" stroke-width="4"/>' +
          U.kingArcs(state.players, teamOfKing[u.id]).map(function (a) {
            return '<path class="ring" d="' + U.arcPath(0, 0, r + 1, a.from, a.to) + '" stroke="' + a.color + '" stroke-width="4"/>';
          }).join('');
      }
      // Hovered, a unit shows its card (card()).
      var head = '<g class="unit ' + esc(u.kind) + (u.faded ? ' faded' : '') + '" data-unit="' + u.id + '" data-gen="' + esc(u.gen) +
        '" transform="translate(' + f(u.px) + ',' + f(u.py) + ')">' +
        '<image href="/icon/' + encodeURIComponent(u.type) + '" x="' + f(-r) + '" y="' + f(-r) + '" width="' + f(2 * r) + '" height="' + f(2 * r) +
        '" clip-path="url(#dot)" preserveAspectRatio="xMidYMid slice"/>' + ring;
      if (u.kind === 'king') {
        out.push(head + kingHealth({ px: 0, py: 0, hp: u.hp }, r, U.sideOf(state.players, teamOfKing[u.id])) + '</g>');
        return;
      }
      // In the build phase nothing fights: no health bars.
      out.push(head + (u.faded || building ? '' : '<rect class="hp-back" x="' + f(-r) + '" y="' + f(r + 1.5) + '" width="' + f(2 * r) + '" height="2"/>' +
        '<rect class="hp" x="' + f(-r) + '" y="' + f(r + 1.5) + '" width="' + f(2 * r * u.hp) + '" height="2"/>') + '</g>');
    });
    out.push('</svg>');
    return out.join('');
  }

  // A king's health under it, with its share written on it: green on the first side, red on
  // the second, emptying towards the middle of the map (the first side's from its left end,
  // the second's from its right end).
  function kingHealth(u, r, side) {
    var w = 3.2 * r;
    var h = 11;
    var x = u.px - w / 2;
    var y = u.py + r + 9;
    var fill = w * u.hp;
    var fx = side === 1 ? x + w - fill : x;
    return '<rect class="king-back" x="' + f(x) + '" y="' + f(y) + '" width="' + f(w) + '" height="' + h + '" rx="4"/>' +
      '<rect class="king-hp side' + side + '" x="' + f(fx) + '" y="' + f(y) + '" width="' + f(fill) + '" height="' + h + '" rx="4"/>' +
      '<text class="king-share" x="' + f(u.px) + '" y="' + f(y + 8.5) + '">' + Math.round(u.hp * 100) + '%</text>';
  }

  // The game's loading-screen frame of a rank icon (icons/Ranks/Gold.png: loading/Gold.png), or
  // null for an unranked player.
  function rankFrame(icon) {
    var m = /([A-Za-z]+)\.png$/.exec(icon || '');
    if (!m || m[1] === 'Unranked') { return null; }
    return 'loading/' + (m[1] === 'Grandmaster' ? 'GrandMaster' : m[1]) + '.png';
  }

  // The loading screen's rank frames: FRAME pixels, the border's outer edges at FRAME_EDGE (left,
  // top, right, bottom), and between FRAME_CUT the rows that may be cut out (above them the rank's
  // icon, below them the bottom border).
  var FRAME = [308, 154];
  var FRAME_EDGE = [11, 21, 297, 154];
  var FRAME_CUT = [55, 130];
  var FRAME_FADE = 6;   // page pixels over which a cut frame's bottom part fades in

  // A rank frame around the block x, y, w, h, scaled to the block's width so its border lies on the
  // block's edges, and kept in its own proportions. The frame stands taller than the block, so rows
  // of its middle (FRAME_CUT) are cut out, as many above the middle as below: its top part and its
  // bottom part meet, the bottom part fading in over FRAME_FADE. A block too low to keep both whole
  // gets them squeezed together. `key` names the fade, one a block.
  function frameSlices(href, x, y, w, h, key) {
    var s = w / (FRAME_EDGE[2] - FRAME_EDGE[0]);
    var left = x - FRAME_EDGE[0] * s;
    var width = FRAME[0] * s;
    var top = y - FRAME_EDGE[1] * s;
    var bottom = y + h + (FRAME[1] - FRAME_EDGE[3]) * s;
    var slice = function (y0, y1, from, to) {
      return '<svg class="frame" x="' + f(left) + '" y="' + f(y0) + '" width="' + f(width) + '" height="' + f(y1 - y0) +
        '" viewBox="0 ' + f(from) + ' ' + FRAME[0] + ' ' + f(to - from) + '" preserveAspectRatio="none"><image href="' + esc(href) +
        '" width="' + FRAME[0] + '" height="' + FRAME[1] + '"/></svg>';
    };
    if (bottom - top >= FRAME[1] * s) { return slice(top, bottom, 0, FRAME[1]); }
    // The frame rows the block has room for, and how many of the cuttable ones stay.
    var rows = (bottom - top + FRAME_FADE) / s;
    var least = FRAME_CUT[0] + FRAME[1] - FRAME_CUT[1];
    var extra = Math.max(0, rows - least) / 2;
    var keepTop = FRAME_CUT[0] + extra;
    var keepBottom = FRAME_CUT[1] - extra;
    var sy = Math.min(s, (bottom - top + FRAME_FADE) / least);
    var upper = keepTop * sy;
    var lower = (FRAME[1] - keepBottom) * sy;
    var id = 'frame-fade-' + key;
    return slice(top, top + upper, 0, keepTop) +
      '<defs><linearGradient id="' + id + '-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/>' +
      '<stop offset="' + f(FRAME_FADE / lower) + '" stop-color="#fff"/></linearGradient><mask id="' + id + '" maskContentUnits="objectBoundingBox">' +
      '<rect width="1" height="1" fill="url(#' + id + '-g)"/></mask></defs>' +
      '<g mask="url(#' + id + ')">' + slice(bottom - lower, bottom, keepBottom, FRAME[1]) + '</g>';
  }

  // The card of a fighter last seen on a lane fog of war hides (`which` is "slot:index" in
  // units.js echoes) as HTML, null when there is none.
  function echoCard(state, data, which) {
    var parts = String(which).split(':');
    var e = U.echoes(state)[parts[0]];
    var b = e && e.units[Number(parts[1])];
    if (!b) { return null; }
    var names = data.names || {};
    var p = (state.players || []).find(function (q) { return String(q.slot) === parts[0]; });
    var who = p ? '<b style="color:' + U.senderColor(p.slot) + '">[P' + p.slot + '] ' + esc(p.name || '') + '</b>' : '';
    var out = '<div class="head"><img src="/icon/' + encodeURIComponent(b.type) + '" alt=""><div><div class="name">' + esc(names[b.type] || b.type) +
      '</div><div class="what">Fighter of ' + who + ', hidden by fog of war</div></div></div>';
    out += '<div class="line">' + (e.wave === null ? 'As the game\'s scoreboard last showed it'
      : 'Last seen in wave ' + esc(e.wave) + (b.fell ? ', where it fell' : '')) + '</div>';
    var spells = data.spells || {};
    if (b.spell) {
      var s = spells[b.spell] || { name: b.spell, tooltip: '' };
      out += '<div class="section">Legion spell</div><div class="row">' + (s.icon ? '<img src="/icon/' + encodeURIComponent(b.spell) + '" alt="">' : '') +
        '<div><b>' + esc(s.name) + '</b>' + (s.tooltip ? '<div class="tip">' + esc(s.tooltip) + '</div>' : '') + '</div></div>';
    }
    return out;
  }

  // The card of a lane's count (`which` is "slot:attack" or "slot:defend") as HTML: the units it
  // counts, by type. Null for a lane the page does not know.
  function countCard(state, data, which) {
    var parts = String(which).split(':');
    var p = (state.players || []).find(function (q) { return String(q.slot) === parts[0]; });
    if (!p || !p.lane || p.lane.length !== 4) { return null; }
    var attack = parts[1] === 'attack';
    var c = U.laneCounts(state, p.lane, (state.game || {}).view);
    var names = data.names || {};
    var out = '<div class="head"><div><div class="name">' + (attack ? 'Attacking' : 'Defending') + ' <b style="color:' + U.senderColor(p.slot) + '">[P' +
      p.slot + '] ' + esc(p.name || '') + '</b>\'s lane</div><div class="what">' +
      (attack ? 'Wave units and mercenaries alive on the lane' : 'Fighters on the lane, placed or fighting') + '</div></div></div>';
    if (c.unseen) { return out + '<div class="line">Unknown: the server sends nothing of this lane now.</div>'; }
    var ids = attack ? c.ids : c.defenderIds;
    var byId = {};
    (state.units || []).forEach(function (u) { byId[u.id] = u; });
    var listed = ids.map(function (id) { return byId[id].type; });
    var echo = U.echoes(state)[p.slot];
    if (!attack && ids.length === 0 && echo) {
      listed = echo.units.map(function (b) { return b.type; });
      out += '<div class="line">Hidden by fog of war: ' + (echo.wave === null ? 'as the game\'s scoreboard last showed them'
        : 'last seen in wave ' + esc(echo.wave)) + '</div>';
    }
    if (listed.length === 0) { return out + '<div class="line">None</div>'; }
    var types = {};
    listed.forEach(function (t) { types[t] = (types[t] || 0) + 1; });
    Object.keys(types).sort(function (a, b) { return types[b] - types[a] || a.localeCompare(b); }).forEach(function (t) {
      out += '<div class="row"><img src="/icon/' + encodeURIComponent(t) + '" alt=""><div><b>' + esc(names[t] || t) + '</b>' +
        (types[t] > 1 ? ' x' + types[t] : '') + '</div></div>';
    });
    return out;
  }

  // `text` cut to `room` letters, its end marked with three dots.
  function shorten(text, room) {
    return text.length <= room ? text : text.slice(0, Math.max(1, room - 3)) + '...';
  }

  // An image under the game's HUD images (`icons/Ranks/Gold.png`), as the server serves it.
  function img(path) {
    return '/img/' + String(path || '').split('/').map(encodeURIComponent).join('/');
  }

  // A player's block above their lane: square avatar (else their legion's icon), "[P1] name" in the
  // player's colour and the player they send to, framed by their rank's loading-screen frame.
  function nameBlock(state, p, x, cy, w) {
    var h = 54;
    var y = cy - h / 2;
    var rank = p.rank || {};
    var color = /^[0-9a-f]{6}$/i.test(rank.color || '') ? '#' + rank.color : '#888';
    var side = U.sideOf(state.players, p.team);
    var frame = rankFrame(rank.icon);
    // The block and its frame reach NAME_PAD past the content on every side.
    var bx = x - NAME_PAD;
    var by = y - NAME_PAD;
    var bw = w + 2 * NAME_PAD;
    var bh = h + 2 * NAME_PAD;
    // Hovered, the block shows the player's card (playerCard()).
    var out = '<g class="who side' + side + '" data-player="' + esc(p.slot) + '"><rect class="block" x="' + f(bx) + '" y="' + f(by) + '" width="' + f(bw) + '" height="' + bh + '" rx="6"' +
      (frame ? '' : ' stroke="' + color + '"') + '/>';
    if (frame) { out += frameSlices(img(frame), bx, by, bw, bh, p.slot); }
    var left = x + 6;
    var picture = p.avatar || p.image || 'icons/DefaultAvatar.png';
    out += '<image href="' + esc(img(picture)) + '" x="' + f(left) + '" y="' + f(y + 5) + '" width="26" height="26" preserveAspectRatio="xMidYMid slice"/>' +
      '<rect class="avatar-ring" x="' + f(left) + '" y="' + f(y + 5) + '" width="26" height="26" rx="3" stroke="' + color + '"/>';
    left += 32;
    var room = Math.max(4, Math.floor((x + w - 6 - left) / 6.2));
    out += '<text class="name" x="' + f(left) + '" y="' + f(y + 16) + '" fill="' + U.senderColor(p.slot) + '">' + esc(shorten('[P' + p.slot + '] ' + (p.name || ''), room)) + '</text>';
    if (p.attacking) {
      out += '<text class="sends" x="' + f(left) + '" y="' + f(y + 29) + '">sends to <tspan fill="' + U.senderColor(p.attacking) + '">[P' + esc(p.attacking) + ']</tspan></text>';
    }
    return out + rollLine(p, x + 6, y + 36, w - 12) + '</g>';
  }

  var ROLL_ICON = 14;
  var LEGION_ICON = 11;   // the legion's picture fills its icon to the edge: smaller, in a frame

  // A block's bottom line, `width` wide from x: the player's legion (their mastermind's own icon)
  // in a frame and set apart by a bar, the fighters their roll offers now, and their legion spell
  // at the right end.
  function rollLine(p, x, y, width) {
    var icon = function (id, at, cls) {
      return '<image class="' + cls + '" href="/icon/' + encodeURIComponent(id) + '" x="' + f(at) + '" y="' + f(y) + '" width="' + ROLL_ICON + '" height="' + ROLL_ICON + '"/>';
    };
    var out = '<line class="roll-rule" x1="' + f(x) + '" y1="' + f(y - 2) + '" x2="' + f(x + width) + '" y2="' + f(y - 2) + '"/>';
    var legion = P.legionOf(p);
    var at = x;
    if (legion) {
      var inset = (ROLL_ICON - LEGION_ICON) / 2;
      out += '<rect class="legion-frame" x="' + f(at + 0.5) + '" y="' + f(y + 0.5) + '" width="' + (ROLL_ICON - 1) + '" height="' + (ROLL_ICON - 1) + '" rx="3"/>' +
        '<image class="legion" href="/icon/' + encodeURIComponent(legion) + '" x="' + f(at + inset) + '" y="' + f(y + inset) + '" width="' + LEGION_ICON +
        '" height="' + LEGION_ICON + '"/>' +
        '<line class="legion-bar" x1="' + f(at + ROLL_ICON + 4) + '" y1="' + f(y + 1) + '" x2="' + f(at + ROLL_ICON + 4) + '" y2="' + f(y + ROLL_ICON - 1) + '"/>';
      at += ROLL_ICON + 8;
    }
    var end = x + width - (p.spell ? ROLL_ICON + 6 : 0);
    var rolls = p.rolls || [];
    var fits = Math.floor((end - at + 2) / (ROLL_ICON + 2));
    var shown = rolls.length > fits ? rolls.slice(0, Math.max(0, fits - 1)) : rolls;
    shown.forEach(function (r) {
      out += icon(r, at, 'roll');
      at += ROLL_ICON + 2;
    });
    if (shown.length < rolls.length) {
      out += '<text class="more" x="' + f(at + 1) + '" y="' + f(y + 10.5) + '">+' + (rolls.length - shown.length) + '</text>';
    }
    if (p.spell) { out += icon(p.spell, x + width - ROLL_ICON, 'spell'); }
    return out;
  }

  // The card of a player (`slot`) as HTML: rank and rating, team, whom they send to and who sends
  // to them, legion, legion spell, roll, and every number of their line in the panel. Null for a
  // player not in the game.
  function playerCard(state, data, slot) {
    var p = (state.players || []).find(function (q) { return String(q.slot) === String(slot); });
    if (!p) { return null; }
    var names = data.names || {};
    var tag = function (s) {
      var q = (state.players || []).find(function (o) { return o.slot === s; });
      return q ? '<b style="color:' + U.senderColor(s) + '">[P' + s + '] ' + esc(q.name || '') + '</b>' : null;
    };
    var rank = p.rank || {};
    var rankName = /([A-Za-z]+)\.png$/.exec(rank.icon || '');
    var picture = p.avatar || p.image || 'icons/DefaultAvatar.png';
    var out = '<div class="head"><img class="square" src="' + esc(img(picture)) + '" alt=""><div><div class="name">' + tag(p.slot) + '</div><div class="what">' +
      (rankName && rankName[1] !== 'Unranked' ? '<img class="inline" src="' + esc(img(rank.icon)) + '" alt=""> ' + esc(rankName[1] + ' ' + (rank.division || '')) : 'Unranked') +
      (p.rating ? ', rating ' + esc(p.rating) : '') + '</div></div></div>';
    var line = function (label, value) { return '<div class="stat"><span>' + label + '</span><b>' + value + '</b></div>'; };
    var known = function (v) { return v === null || v === undefined ? '?' : esc(Math.round(v * 10) / 10); };
    var hud = function (name) { return '<img class="inline" src="/hud/' + name + '.png" alt=""> '; };
    out += '<div class="stats">' + line('Team', esc(U.sideOf(state.players, p.team)));
    if (tag(p.attacking)) { out += line('Sends to', tag(p.attacking)); }
    if (tag(p.defending)) { out += line('Attacked by', tag(p.defending)); }
    var legion = P.legionOf(p);
    if (legion) { out += line('Legion', '<img class="inline" src="/icon/' + encodeURIComponent(legion) + '" alt=""> ' + esc(names[legion] || legion)); }
    var wave = String((state.game || {}).wave || 0);
    out += line(hud('Gold') + 'Gold', known(p.gold)) + line(hud('Mythium') + 'Mythium', known(p.mythium)) +
      line(hud('Income') + 'Income', p.income === null || p.income === undefined ? '?' : '+' + known(p.income)) + line(hud('Worker') + 'Workers', known(p.workers)) +
      line(hud('Reroll') + 'Re-rolls', p.rerolls == null ? '?' : esc(p.rerolls)) +
      line(hud('Value') + 'Fighter value', known(p.value)) +
      line(hud('Leaked') + 'Leaked this wave', esc(Math.round(((p.leaked || {})[wave]) || 0)) + '%');
    var up = p.king_upgrades || {};
    out += line(hud('KingUpgrade') + 'King upgrades', U.UPGRADES.map(function (u) {
      return '<img class="inline" src="/icon/king_' + u[0] + '_research_id" alt=""> ' + esc(up[u[0]] || 0);
    }).join(' '));
    if (p.connected === false) { out += line('Status', 'Disconnected'); } else if (p.afk) { out += line('Status', 'Away'); }
    out += '</div>';
    var spells = data.spells || {};
    if (p.spell) {
      var s = spells[p.spell] || { name: p.spell, tooltip: '' };
      out += '<div class="section">Legion spell</div><div class="row">' + (s.icon ? '<img src="/icon/' + encodeURIComponent(p.spell) + '" alt="">' : '') +
        '<div><b>' + esc(s.name) + '</b>' + (s.tooltip ? '<div class="tip">' + esc(s.tooltip) + '</div>' : '') + '</div></div>';
    }
    if ((p.rolls || []).length > 0) {
      out += '<div class="section">Roll</div><div class="icons">' + p.rolls.map(function (r) {
        return '<span><img src="/icon/' + encodeURIComponent(r) + '" alt="">' + esc(names[r] || r) + '</span>';
      }).join('') + '</div>';
    }
    var sent = ((p.sent || {})[wave] || []).concat((p.king_sent || {})[wave] || []);
    if (sent.length > 0) {
      out += '<div class="section">Sent this wave</div><div class="icons">' + P.counted(sent).map(function (e) {
        return '<span><img src="/icon/' + encodeURIComponent(e[0]) + '" alt="">' + esc(names[e[0]] || e[0]) + (e[1] > 1 ? ' x' + e[1] : '') + '</span>';
      }).join('') + '</div>';
    }
    return out;
  }

  // A bar of `now` out of `most` with both written on it.
  function bar(cls, label, now, most) {
    var share = most > 0 ? Math.max(0, Math.min(1, now / most)) : 0;
    return '<div class="bar ' + cls + '"><i style="width:' + (share * 100).toFixed(1) + '%"></i><span>' + label + ' ' +
      Math.round(now) + ' / ' + Math.round(most) + '</span></div>';
  }

  // The card of unit `id` as HTML (null when no such unit): what it is and whose, its health and
  // mana, the legion spell placed on it, its effects, what it attacks and the damage it dealt this
  // wave as the page counts it. `data` is names.json.
  function card(state, data, id) {
    var u = (state.units || []).find(function (x) { return String(x.id) === String(id); });
    if (!u) { return null; }
    var names = data.names || {};
    var byId = {};
    (state.units || []).forEach(function (x) { byId[x.id] = x; });
    var player = function (slot) {
      var p = (state.players || []).find(function (q) { return q.slot === slot; });
      return p ? '<b style="color:' + U.senderColor(slot) + '">[P' + slot + '] ' + esc(p.name || '') + '</b>' : null;
    };
    var what = { wave: 'Wave unit', king: 'King', fighter: 'Fighter', wave_fighter: 'Fighter', mercenary: 'Mercenary' }[u.kind] || 'Unit';
    var whose = '';
    if (u.kind === 'mercenary' && player(u.color)) { whose = 'sent by ' + player(u.color); }
    if ((u.kind === 'fighter' || u.kind === 'wave_fighter') && player(u.owner)) { whose = 'of ' + player(u.owner); }
    var out = '<div class="head"><img src="/icon/' + encodeURIComponent(u.type) + '" alt=""><div><div class="name">' + esc(names[u.type] || u.type) +
      '</div><div class="what">' + what + (whose ? ' ' + whose : '') + (u.kind === 'fighter' && u.hidden ? ', fighting through its wave fighter' : '') + '</div></div></div>';
    if (u.max_hp > 0) { out += bar('hp', 'Health', u.hp, u.max_hp); }
    if (u.max_mana > 0) { out += bar('mana', 'Mana', u.mana || 0, u.max_mana); }
    var spells = data.spells || {};
    if (u.spell) {
      var s = spells[u.spell] || { name: u.spell, tooltip: '' };
      out += '<div class="section">Legion spell</div><div class="row">' + (s.icon ? '<img src="/icon/' + encodeURIComponent(u.spell) + '" alt="">' : '') +
        '<div><b>' + esc(s.name) + '</b>' + (s.tooltip ? '<div class="tip">' + esc(s.tooltip) + '</div>' : '') + '</div></div>';
    }
    var buffs = data.buffs || {};
    var on = Object.keys(u.buffs || {});
    if (on.length > 0) {
      out += '<div class="section">Effects</div>';
      on.forEach(function (b) {
        var e = buffs[b] || { name: b, tooltip: '', good: true };
        var stacks = u.buffs[b] > 1 ? ' x' + u.buffs[b] : '';
        out += '<div class="row ' + (e.good ? 'good' : 'bad') + '">' + (e.icon ? '<img src="/icon/' + encodeURIComponent(b) + '" alt="">' : '') +
          '<div><b>' + esc(e.name) + stacks + '</b>' + (e.tooltip ? '<div class="tip">' + esc(e.tooltip) + '</div>' : '') + '</div></div>';
      });
    }
    // A mercenary goes to the lane its sender attacks: waiting, it will; on a lane, it does.
    if (u.kind === 'mercenary' && player(u.color)) {
      var sender = (state.players || []).find(function (q) { return q.slot === u.color; });
      var onLane = (state.players || []).some(function (q) {
        return q.lane && q.lane.length === 4 && u.x >= q.lane[0] && u.x <= q.lane[2] && u.z >= q.lane[1] && u.z <= q.lane[3];
      });
      if (sender && player(sender.attacking)) {
        out += '<div class="line">' + (onLane ? 'Attacks ' : 'Will attack ') + player(sender.attacking) + '\'s lane</div>';
      }
    }
    var target = byId[u.target];
    if (target && target.alive && !target.hidden) { out += '<div class="line">Attacking ' + esc(names[target.type] || target.type) + '</div>'; }
    var dealt = (state.damage || {})[u.id] || 0;
    if (dealt > 0) {
      var lanes = (state.players || []).filter(function (p) { return p.lane && p.lane.length === 4; }).map(function (p) { return p.lane; });
      var top = U.topDealers(state.units, lanes, state.damage)[u.id];
      out += '<div class="line">About ' + Math.round(dealt) + ' damage this wave' + (top ? ', the most on its lane' : '') + '</div>';
    }
    return out;
  }

  function banner(state) {
    if (!state.end) { return ''; }
    var why = { over: 'Game over', 'world share off': 'The stream stopped sharing the world', 'stream lost': 'The stream closed' }[state.end] || state.end;
    return why + (state.result ? ': ' + state.result : '');
  }

  // An animated mark for a moment (fx.js) on the overlay above the map, removed once played.
  function mark(fx, state, L, doc, overlay) {
    var player = state.players.find(function (p) { return p.slot === fx.slot; });
    var ns = 'http://www.w3.org/2000/svg';
    var g = doc.createElementNS(ns, 'g');
    var text = function (x, y, cls, words) {
      var t = doc.createElementNS(ns, 'text');
      t.setAttribute('x', f(x));
      t.setAttribute('y', f(y));
      t.setAttribute('class', cls);
      t.textContent = words;
      return t;
    };
    if ((fx.kind === 'leak' || fx.kind === 'clear') && player && player.lane && player.lane.length === 4) {
      var b = rect(L, player.lane);
      var frame = doc.createElementNS(ns, 'rect');
      frame.setAttribute('x', f(b.x));
      frame.setAttribute('y', f(b.y));
      frame.setAttribute('width', f(b.w));
      frame.setAttribute('height', f(b.h));
      frame.setAttribute('rx', '4');
      frame.setAttribute('class', 'fx-frame ' + fx.kind);
      g.appendChild(frame);
      g.appendChild(fx.kind === 'leak'
        ? text(b.x + b.w / 2, b.y + b.h / 2, 'fx-text leak', 'Leak ' + Math.round(fx.value) + '%')
        : text(b.x + b.w / 2, b.y + b.h / 2, 'fx-text clear', 'Clear'));
    } else if (fx.kind === 'hit') {
      var t = (state.teams || []).find(function (x) { return x.id === fx.team; });
      var k = t && state.units.find(function (u) { return u.id === t.king; });
      if (!k) { return; }
      var c = doc.createElementNS(ns, 'circle');
      c.setAttribute('cx', f(L.x(k.x)));
      c.setAttribute('cy', f(L.y(k.z)));
      c.setAttribute('r', f(1.7 * L.unit));
      c.setAttribute('class', 'fx-hit');
      g.appendChild(c);
    } else if (fx.kind === 'wave') {
      g.appendChild(text(L.width / 2, L.height * 0.45, 'fx-text wave', 'Wave ' + fx.value));
    } else {
      return;
    }
    overlay.appendChild(g);
    setTimeout(function () { if (g.parentNode) { g.parentNode.removeChild(g); } }, 2400);
  }

  // In the page: follow this game's messages and draw at most once a frame.
  function start(doc, win) {
    var id = win.location.pathname.split('/')[2];
    var state = null;
    var data = { names: {}, waves: {} };
    var queued = false;
    var shown = null;
    var seen = null;
    var overlay = doc.getElementById('fx');
    // The card of the unit under the pointer, kept up to date as the game moves on.
    var cardBox = doc.getElementById('unit-card');
    var hovered = null;
    var pointer = { x: 0, y: 0 };
    function showCard() {
      var html = null;
      if (hovered !== null && state) {
        if (hovered.count) { html = countCard(state, data, hovered.count); }
        else if (hovered.echo) { html = echoCard(state, data, hovered.echo); }
        else if (hovered.player) { html = playerCard(state, data, hovered.player); }
        else if (hovered.tip) { html = '<div class="line plain">' + esc(hovered.tip) + '</div>'; }
        else { html = card(state, data, hovered.unit); }
      }
      if (html === null) {
        cardBox.hidden = true;
        return;
      }
      if (cardBox.innerHTML !== html) { cardBox.innerHTML = html; }
      cardBox.hidden = false;
      var w = cardBox.offsetWidth;
      var h = cardBox.offsetHeight;
      var x = pointer.x + 16 + w > win.innerWidth ? pointer.x - 16 - w : pointer.x + 16;
      var y = Math.max(8, Math.min(win.innerHeight - h - 8, pointer.y + 16));
      cardBox.style.left = Math.max(8, x) + 'px';
      cardBox.style.top = y + 'px';
    }
    var mapBox = doc.getElementById('map');
    mapBox.addEventListener('mousemove', function (e) {
      var g = e.target.closest ? e.target.closest('[data-unit], [data-count], [data-echo], [data-player], [data-tip]') : null;
      hovered = g ? { unit: g.getAttribute('data-unit'), count: g.getAttribute('data-count'), echo: g.getAttribute('data-echo'),
        player: g.getAttribute('data-player'), tip: g.getAttribute('data-tip') } : null;
      pointer = { x: e.clientX, y: e.clientY };
      showCard();
    });
    mapBox.addEventListener('mouseleave', function () {
      hovered = null;
      showCard();
    });
    // Units glide between two updates of the world (glide()), so they move smoothly at any rate.
    var motion = {};
    var moving = [];
    var lines = [];
    var animating = false;
    function translate(p) { return 'translate(' + f(p[0]) + ',' + f(p[1]) + ')'; }
    function settle(now) {
      var going = false;
      moving.forEach(function (o) {
        o.el.setAttribute('transform', translate(position(o.m, now)));
        if (now < o.m.t0 + o.m.duration) { going = true; }
      });
      lines.forEach(function (o) {
        var a = motion[o.a];
        var b = motion[o.b];
        if (!a || !b) { return; }
        var pa = position(a, now);
        var pb = position(b, now);
        o.el.setAttribute('x1', f(pa[0]));
        o.el.setAttribute('y1', f(pa[1]));
        o.el.setAttribute('x2', f(pb[0]));
        o.el.setAttribute('y2', f(pb[1]));
      });
      return going;
    }
    function animate() {
      if (animating) { return; }
      animating = true;
      win.requestAnimationFrame(function frame() {
        if (settle(win.performance.now())) {
          win.requestAnimationFrame(frame);
        } else {
          animating = false;
        }
      });
    }
    function place(box) {
      var now = win.performance.now();
      // One update's time, by the rate the stream shares the world at.
      var duration = shares.world > 0 ? 1000 / shares.world : 0;
      var next = {};
      moving = [];
      Array.prototype.forEach.call(box.querySelectorAll('[data-unit]'), function (el) {
        var m = /translate\(([-\d.]+),([-\d.]+)\)/.exec(el.getAttribute('transform') || '');
        if (!m) { return; }
        var id = el.getAttribute('data-unit');
        next[id] = glide(motion[id], el.getAttribute('data-gen'), [Number(m[1]), Number(m[2])], now, duration);
        moving.push({ el: el, m: next[id] });
      });
      motion = next;
      lines = Array.prototype.map.call(box.querySelectorAll('line[data-a]'), function (el) {
        return { el: el, a: el.getAttribute('data-a'), b: el.getAttribute('data-b') };
      });
      settle(now);
      animate();
    }
    function draw() {
      queued = false;
      if (!state) { return; }
      var laneCounts = counts(state);
      var mapEl = doc.getElementById('map');
      mapEl.innerHTML = svg(state, data.names, laneCounts);
      place(mapEl);
      var L = layout(state);
      if (L) {
        overlay.setAttribute('viewBox', '0 0 ' + f(L.width) + ' ' + f(L.height));
        var attackers = {};
        Object.keys(laneCounts).forEach(function (s) { attackers[s] = laneCounts[s].ids; });
        var now = F.snapshot(state, attackers, kings(state));
        F.detect(seen, now).forEach(function (fx) { mark(fx, state, L, doc, overlay); });
        seen = now;
      }
      shown = P.render(doc.getElementById('side'), state, data, laneCounts, shown);
      showCard();
      var b = banner(state);
      var el = doc.getElementById('banner');
      el.textContent = b;
      el.hidden = !b;
    }
    function later() {
      if (!queued) {
        queued = true;
        win.requestAnimationFrame(draw);
      }
    }
    win.fetch('/names.json').then(function (r) { return r.json(); }).then(function (n) { data = n; later(); }).catch(function () {});
    doc.title = 'Game ' + id + ' - Game Viewer';
    var source = new win.EventSource('/game/' + id + '/events');
    var logs = doc.getElementById('logs');
    var streamBox = doc.getElementById('stream');
    var shares = { events: true, log: true, world: 1 };
    // The log box stays closed until opened, and remembers it in this browser.
    var open = false;
    try { open = win.localStorage.getItem('game-viewer.logs') === 'open'; } catch (err) { open = false; }
    streamBox.addEventListener('click', function (e) {
      if (!e.target.closest('[data-toggle-logs]')) { return; }
      open = !open;
      try { win.localStorage.setItem('game-viewer.logs', open ? 'open' : 'closed'); } catch (err) { /* private window */ }
      P.showShares(streamBox, logs, shares, open);
      if (open) { logs.scrollTop = logs.scrollHeight; }
    });
    source.onmessage = function (e) {
      var m = JSON.parse(e.data);
      if (m.type === 'next') {
        // A new game: this page follows it.
        win.location.replace('/game/' + encodeURIComponent(m.game));
        return;
      }
      if (m.type === 'shares') {
        shares = m.shares || {};
        P.showShares(streamBox, logs, shares, open);
        return;
      }
      if ((m.type === 'log' || m.type === 'logs') && !shares.log) { return; }
      if (m.type === 'log' || m.type === 'logs') {
        if (m.type === 'logs') {
          while (logs.firstChild) { logs.removeChild(logs.firstChild); }
        }
        P.addLogs(logs, m.type === 'logs' ? m.lines : [m], doc);
        return;
      }
      state = apply(state, m);
      later();
    };
  }

  return { card: card, countCard: countCard, echoCard: echoCard, playerCard: playerCard, rollLine: rollLine, glide: glide, position: position, workersOf: workersOf, frameSlices: frameSlices, rankFrame: rankFrame, kingHealth: kingHealth, floor: floor, laneTops: laneTops, shorten: shorten, apply: apply, banner: banner, svg: svg, counts: counts, layout: layout, start: start };
}());

if (typeof module !== 'undefined') { module.exports = GameViewer; }
