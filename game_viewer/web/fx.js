// The moments the page animates, found by comparing what it drew last with what it draws now: a
// wave starting, a lane leaking, a lane cleared of its attackers, a king hit.
var GameViewerFx = (function () {
  'use strict';

  // A king losing at least this share of its health in one frame pulses.
  var HIT = 0.004;

  // What the moments are found from: the phase, the wave, each player's leak and the ids of
  // the attackers on their lane, the living units, each team's king health share.
  function snapshot(state, attackers, kings) {
    var wave = String((state.game || {}).wave || 0);
    var leaked = {};
    (state.players || []).forEach(function (p) { leaked[p.slot] = ((p.leaked || {})[wave]) || 0; });
    var alive = {};
    (state.units || []).forEach(function (u) { if (u.alive) { alive[u.id] = true; } });
    return { phase: (state.game || {}).phase || '', wave: wave, leaked: leaked, attackers: attackers, alive: alive, kings: kings,
      cleared: {}, escaped: {} };
  }

  // The moments between two snapshots: [{kind: wave|leak|clear|hit, slot, team, value}]. A lane
  // is cleared when its last attackers died, once a wave, and never in a wave where one of its
  // attackers left it alive (it leaked); `next` carries both on.
  function detect(prev, next) {
    var out = [];
    if (!prev) { return out; }
    var same = prev.wave === next.wave;
    next.cleared = same ? Object.assign({}, prev.cleared) : {};
    next.escaped = same ? Object.assign({}, prev.escaped) : {};
    if (next.phase === 'fight' && prev.phase !== 'fight') { out.push({ kind: 'wave', value: next.wave }); }
    Object.keys(next.leaked).forEach(function (slot) {
      var before = same ? (prev.leaked[slot] || 0) : 0;
      var leaking = next.leaked[slot] > before + 1e-6;
      if (leaking) { out.push({ kind: 'leak', slot: Number(slot), value: next.leaked[slot] }); }
      var was = prev.attackers[slot] || [];
      var now = next.attackers[slot] || [];
      if (was.some(function (id) { return now.indexOf(id) < 0 && next.alive[id]; })) { next.escaped[slot] = true; }
      if (next.phase === 'fight' && prev.phase === 'fight' && !leaking && !next.cleared[slot] && !next.escaped[slot] &&
        was.length > 0 && now.length === 0) {
        next.cleared[slot] = true;
        out.push({ kind: 'clear', slot: Number(slot) });
      }
    });
    Object.keys(next.kings).forEach(function (team) {
      if (prev.kings[team] !== undefined && prev.kings[team] - next.kings[team] >= HIT) {
        out.push({ kind: 'hit', team: Number(team), value: next.kings[team] });
      }
    });
    return out;
  }

  return { snapshot: snapshot, detect: detect };
}());

if (typeof module !== 'undefined') { module.exports = GameViewerFx; }
