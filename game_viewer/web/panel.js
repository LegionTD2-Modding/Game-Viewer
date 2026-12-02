// The panel beside the map: the wave, each team's players and king, the sends of the wave, and
// the stream's log lines. It is rebuilt when its rows change (a new wave, a send) and otherwise
// updates its values in place, so a value that changes can flash.
var GameViewerPanel = (function () {
  'use strict';

  var COLUMNS = [
    ['gold', 'Gold', 'Gold'], ['mythium', 'Mythium', 'Mythium'], ['income', 'Income', 'Income'],
    ['workers', 'Worker', 'Workers'], ['value', 'Value', 'Fighter value'], ['leak', 'Leaked', 'Leaked this wave'],
    ['lane', 'Attacker', 'On the lane: attackers / defenders'], ['king', 'KingUpgrade', 'King upgrades bought'],
  ];
  var LOG_LINES = 300;

  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function senderColor(slot) {
    return typeof GameViewerUnits !== 'undefined' ? GameViewerUnits.senderColor(slot) : '#f0a020';
  }

  function kingShare(state, team) {
    var t = (state.teams || []).find(function (x) { return x.id === team; });
    var king = t && (state.units || []).find(function (u) { return u.id === t.king; });
    return king && king.max_hp > 0 ? king.hp / king.max_hp : null;
  }

  function teamLevels(state, team) {
    var levels = { attack: 0, regen: 0, spell: 0 };
    (state.players || []).forEach(function (p) {
      if (p.team !== team) { return; }
      Object.keys(levels).forEach(function (k) { levels[k] += (p.king_upgrades || {})[k] || 0; });
    });
    return levels;
  }

  // A player's legion as the page shows it: the mastermind they play, else their legion.
  function legionOf(p) { return p.mastermind || p.legion || ''; }

  // Every value the panel shows, by key: `p1.gold`, `t1.king`, `wave`...
  function values(state, counts) {
    var wave = String((state.game || {}).wave || 0);
    var enemies = (state.game || {}).enemies || {};
    var out = { wave: (state.game || {}).wave || 0, countdown: (state.game || {}).countdown || 0,
      'enemies.west': enemies.west || 0, 'enemies.east': enemies.east || 0 };
    (state.players || []).forEach(function (p) {
      var k = 'p' + p.slot + '.';
      var up = p.king_upgrades || {};
      // The game keeps an enemy's economy from its players: the stream sends it as null.
      ['gold', 'mythium', 'income', 'workers', 'value'].forEach(function (f) { out[k + f] = p[f] === null ? null : (p[f] || 0); });
      out[k + 'leak'] = Math.round(((p.leaked || {})[wave]) || 0);
      out[k + 'king'] = (up.attack || 0) + (up.regen || 0) + (up.spell || 0);
      var c = (counts || {})[p.slot] || { attackers: 0, defenders: 0 };
      out[k + 'lane'] = c.unseen ? '? / ?' : c.attackers + ' / ' + c.defenders;
    });
    (state.teams || []).forEach(function (t) {
      var share = kingShare(state, t.id);
      out['t' + t.id + '.king'] = share === null ? 0 : Math.round(share * 100);
      var levels = teamLevels(state, t.id);
      Object.keys(levels).forEach(function (u) { out['t' + t.id + '.' + u] = levels[u]; });
    });
    return out;
  }

  // Which numbers went up and which went down between two sets of values.
  function changes(before, after) {
    var out = {};
    Object.keys(after).forEach(function (k) {
      // The countdown changes every second and the enemies left at every kill: they never flash.
      if (k === 'countdown' || k.indexOf('enemies.') === 0) { return; }
      if (before && typeof after[k] === 'number' && typeof before[k] === 'number' && after[k] !== before[k]) {
        out[k] = after[k] > before[k] ? 'up' : 'down';
      }
    });
    return out;
  }

  // Seconds as the game's timer shows them: 1:05, 0:09.
  function clock(seconds) {
    var s = Math.max(0, Math.round(seconds));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  function show(k, v) {
    if (v === null) { return '?'; }
    if (k === 'countdown') { return clock(v); }
    if (/\.(leak)$/.test(k)) { return v + '%'; }
    if (/\.(income)$/.test(k)) { return '+' + v; }
    if (/^t\d+\.king$/.test(k)) { return v + '%'; }
    return String(v);
  }

  function counted(list) {
    var order = [];
    var count = {};
    list.forEach(function (t) {
      if (!count[t]) { order.push(t); }
      count[t] = (count[t] || 0) + 1;
    });
    return order.map(function (t) { return [t, count[t]]; });
  }

  // The panel's rows as HTML: rebuilt only when this changes.
  function html(state, data) {
    var names = (data && data.names) || {};
    var waves = (data && data.waves) || {};
    var number = (state.game || {}).wave || 0;
    var phase = (state.game || {}).phase || '';
    var wave = waves[String(number)];
    var next = waves[String(number + 1)];
    var rows = ['<section class="card head">'];
    rows.push(wave ? '<img class="wave-icon" src="/icon/' + encodeURIComponent(wave.unit) + '" alt="">' : '<div class="wave-icon"></div>');
    rows.push('<div class="wave-text"><div class="wave-title">Wave <b data-v="wave">' + esc(number) + '</b>' +
      (phase ? ' <span class="phase ' + esc(phase) + '">' + esc(phase) + '</span>' : '') + '</div>' +
      '<div class="wave-name">' + esc(wave ? wave.name + (wave.amount ? ' x' + wave.amount : '') : '') + '</div></div>');
    // The time left in a build phase; in a fight, the enemies left on each side, as the game's
    // top bar shows them.
    if (phase === 'fight') {
      rows.push('<div class="clock fight" title="Enemies left on each side"><span class="side1"><b data-v="enemies.west"></b></span>' +
        '<i>vs</i><span class="side2"><b data-v="enemies.east"></b></span><span class="label">enemies left</span></div>');
    } else {
      rows.push('<div class="clock' + ((state.game || {}).paused ? ' paused' : '') + '" title="' + ((state.game || {}).paused ? 'Timer paused' : 'Time left') +
        '"><b data-v="countdown"></b>' + ((state.game || {}).paused ? '<span class="label">paused</span>' : '') + '</div>');
    }
    if (next) {
      rows.push('<div class="next" title="Next wave"><span>next</span><img src="/icon/' + encodeURIComponent(next.unit) + '" alt=""><span>' +
        esc(next.name) + '</span></div>');
    }
    rows.push('</section>');
    var teams = {};
    (state.players || []).forEach(function (p) { (teams[p.team] = teams[p.team] || []).push(p); });
    Object.keys(teams).sort(function (a, b) { return a - b; }).forEach(function (t, i) {
      rows.push('<section class="card team team' + (i + 1) + '"><div class="team-head"><span class="team-name">Team ' + (i + 1) + '</span>' +
        '<span class="king-hp"><span class="bar"><i data-bar="t' + esc(t) + '.king"></i></span><b data-v="t' + esc(t) + '.king"></b></span>' +
        '<span class="upgrades">' + ['attack', 'spell', 'regen'].map(function (u) {
          return '<span class="lvl ' + u + '" title="King ' + u + '"><img src="/icon/king_' + u + '_research_id" alt=""><b data-v="t' + esc(t) + '.' + u + '"></b></span>';
        }).join('') + '</span></div>');
      rows.push('<table><thead><tr><th></th>' + COLUMNS.map(function (c) {
        return '<th title="' + esc(c[2]) + '"><img src="/hud/' + c[1] + '.png" alt="' + esc(c[2]) + '"></th>';
      }).join('') + '</tr></thead><tbody>');
      teams[t].sort(function (a, b) { return a.slot - b.slot; }).forEach(function (p) {
        rows.push('<tr><td class="who"><i class="dot" style="background:' + senderColor(p.slot) + '"></i>' +
          (legionOf(p) ? '<img class="legion" src="/icon/' + encodeURIComponent(legionOf(p)) + '" alt="" title="' + esc(names[legionOf(p)] || legionOf(p)) + '">' : '') +
          '<span class="name">P' + esc(p.slot) + ' ' + esc(p.name) + '</span>' +
          (p.attacking ? '<span class="to" title="Sends to"><i class="dot" style="background:' + senderColor(p.attacking) + '"></i>P' + esc(p.attacking) + '</span>' : '') + '</td>' +
          COLUMNS.map(function (c) { return '<td class="num" data-v="p' + esc(p.slot) + '.' + c[0] + '"></td>'; }).join('') + '</tr>');
      });
      rows.push('</tbody></table></section>');
    });
    var w = String(number);
    var sends = (state.players || []).map(function (p) {
      return { p: p, list: ((p.sent || {})[w] || []).concat((p.king_sent || {})[w] || []) };
    }).filter(function (s) { return s.list.length > 0; });
    if (sends.length > 0) {
      rows.push('<section class="card sends"><div class="title">Sent this wave</div>');
      sends.forEach(function (s) {
        rows.push('<div class="send"><i class="dot" style="background:' + senderColor(s.p.slot) + '"></i><span class="route">P' + esc(s.p.slot) +
          ' to P' + esc(s.p.attacking) + '</span>' + counted(s.list).map(function (e) {
          return '<span class="sent" title="' + esc(names[e[0]] || e[0]) + '"><img src="/icon/' + encodeURIComponent(e[0]) + '" alt="">' +
            (e[1] > 1 ? '<b>' + e[1] + '</b>' : '') + '</span>';
        }).join('') + '</div>');
      });
      rows.push('</section>');
    }
    return rows.join('');
  }

  // Draws the panel into `root`: rebuilt when its rows change, else its values updated, each
  // changed number flashing up (green) or down (red). Returns the values shown.
  function render(root, state, data, counts, before) {
    var markup = html(state, data);
    if (root.dataset.markup !== markup) {
      root.innerHTML = markup;
      root.dataset.markup = markup;
      before = null;
    }
    var now = values(state, counts);
    var moved = changes(before, now);
    Array.prototype.forEach.call(root.querySelectorAll('[data-v]'), function (el) {
      var k = el.getAttribute('data-v');
      if (!(k in now)) { return; }
      var text = show(k, now[k]);
      if (el.textContent !== text) { el.textContent = text; }
      if (moved[k]) {
        el.classList.remove('up', 'down');
        void el.offsetWidth;            // starts the animation again
        el.classList.add(moved[k]);
      }
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-bar]'), function (el) {
      var k = el.getAttribute('data-bar');
      el.style.width = (now[k] || 0) + '%';
    });
    return now;
  }

  // A log line as the box shows it: "18:00:01 info core: message".
  function logLine(m) {
    var time = String(m.time || '');
    var clock = time.length >= 19 ? time.slice(11, 19) : time;
    return clock + ' ' + (m.level || '') + ' ' + (m.source || '') + ': ' + (m.message || '');
  }

  // Appends lines to the log box, keeping the last LOG_LINES, and follows the newest one unless
  // the reader scrolled up.
  function addLogs(box, lines, doc) {
    var atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    lines.forEach(function (m) {
      var el = doc.createElement('div');
      el.className = String(m.level || '');
      el.textContent = logLine(m);
      box.appendChild(el);
    });
    while (box.childNodes.length > LOG_LINES) { box.removeChild(box.firstChild); }
    if (atEnd) { box.scrollTop = box.scrollHeight; }
  }

  // The stream's shares as the panel shows them: [label, on, detail] for events, log lines and
  // the world with its rate.
  function shareChips(shares) {
    var world = Number((shares || {}).world) || 0;
    return [
      ['Events', !!(shares || {}).events, ''],
      ['Log lines', !!(shares || {}).log, ''],
      ['World', world > 0, world > 0 ? world + ' a second' : ''],
    ];
  }

  // Shows what the stream shares and, while it shares log lines, a button opening the log box
  // (`open`). The box shows only while both hold.
  function showShares(box, logs, shares, open) {
    box.hidden = false;
    box.innerHTML = '<span class="title">Stream</span>' + shareChips(shares).map(function (c) {
      return '<span class="chip ' + (c[1] ? 'on' : 'off') + '">' + esc(c[0]) + (c[2] ? ' <i>' + esc(c[2]) + '</i>' : '') + '</span>';
    }).join('') + (shares.log ? '<button class="toggle" data-toggle-logs>' + (open ? 'Hide logs' : 'Show logs') + '</button>' : '');
    if (!shares.log) {
      while (logs.firstChild) { logs.removeChild(logs.firstChild); }
    }
    logs.hidden = !(shares.log && open);
  }

  return { clock: clock, shareChips: shareChips, showShares: showShares, values: values, changes: changes, show: show, legionOf: legionOf, html: html, render: render, logLine: logLine, addLogs: addLogs, counted: counted };
}());

if (typeof module !== 'undefined') { module.exports = GameViewerPanel; }
