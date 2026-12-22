(function () {
  'use strict';

  var DATA = window.LEADERBOARD_DATA || { items: [], categories: [], historyDays: 0 };
  var items = DATA.items || [];
  var cats = DATA.categories || [];
  var hasGrowth = (DATA.historyDays || 0) >= 1;

  var state = {
    cat: 'all',
    sort: hasGrowth ? 'd7' : 'stars',
    q: '',
    lang: '',
    limit: 50,
  };

  var WINDOW_LABEL = { d1: '24 小时新增', d7: '7 日新增', d30: '30 日新增', stars: '总星标' };
  var SORT_ARROW = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) {
    if (n == null) return '—';
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 10000) return (n / 1000).toFixed(0) + 'k';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  };
  var val = function (it, k) { return k === 'stars' ? it.stars : (it[k] == null ? -1 : it[k]); };
  var today = DATA.date || new Date().toISOString().slice(0, 10);
  var nowBj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  function rel(date) {
    if (!date) return '';
    var d = Math.round((Date.parse(today) - Date.parse(date)) / 86400000);
    if (d <= 0) return '今天';
    if (d === 1) return '昨天';
    if (d < 30) return d + ' 天前';
    if (d < 365) return Math.round(d / 30) + ' 个月前';
    return Math.round(d / 365) + ' 年前';
  }

  var LANG_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16'];
  function langColor(name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
    return LANG_COLORS[h % LANG_COLORS.length];
  }

  function sortList(list) {
    var k = state.sort;
    return list.slice().sort(function (a, b) {
      return val(b, k) - val(a, k) || b.stars - a.stars;
    });
  }

  function baseList() {
    if (state.cat === 'all') return items;
    if (state.cat === 'rising') return items.filter(function (it) { return it.isNew; });
    return items.filter(function (it) { return it.cat === state.cat; });
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return baseList().filter(function (it) {
      if (state.lang && it.lang !== state.lang) return false;
      if (q && (it.id.toLowerCase().indexOf(q) === -1) &&
        (it.desc || '').toLowerCase().indexOf(q) === -1 &&
        (it.descZh || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function renderTabs() {
    var counts = { all: items.length, rising: items.filter(function (it) { return it.isNew; }).length };
    cats.forEach(function (c) { counts[c.id] = items.filter(function (it) { return it.cat === c.id; }).length; });

    var html = '';
    html += tab('all', '总榜', counts.all);
    html += tab('rising', '新秀榜', counts.rising);
    html += '<span class="tab-sep"></span>';
    cats.forEach(function (c) { html += tab(c.id, c.name, counts[c.id]); });
    $('tabs').innerHTML = html;
  }

  function tab(id, name, n) {
    return '<button class="tab' + (state.cat === id ? ' active' : '') + '" data-cat="' + id + '">' +
      esc(name) + '<span class="n">' + n + '</span></button>';
  }

  function renderBoard() {
    var list = filtered();
    var sorted = sortList(list);
    var rows = sorted.slice(0, state.limit);

    var catObj = cats.filter(function (c) { return c.id === state.cat; })[0];
    var title = state.cat === 'all' ? '总榜' : state.cat === 'rising' ? '新秀榜' : catObj.name;
    $('board-title').textContent = title;
    var sub = list.length + ' 个项目 · 按' + WINDOW_LABEL[state.sort] + '排序';
    if (catObj) sub = catObj.desc + ' · ' + sub;
    $('board-sub').textContent = sub;

    var deltaTh = $('th-delta');
    var deltaLabel = state.sort === 'd1' ? '24 小时新增' : state.sort === 'd30' ? '30 日新增' : '7 日新增';
    deltaTh.firstChild.nodeValue = deltaLabel;
    var ths = document.querySelectorAll('.board-table th');
    ths.forEach(function (th) {
      var btn = th.querySelector('button');
      if (!btn) return;
      var active = btn.dataset.k === state.sort;
      th.classList.toggle('sorted', active);
      if (active && !btn.querySelector('svg')) btn.insertAdjacentHTML('beforeend', SORT_ARROW);
      if (!active) { var svg = btn.querySelector('svg'); if (svg) svg.remove(); }
    });

    var html = '';
    rows.forEach(function (it, i) {
      var rank = i + 1;
      var d = state.sort === 'stars' ? it.d7 : it[state.sort];
      var deltaHtml;
      if (d == null) {
        deltaHtml = '<span class="delta zero">—</span>';
      } else if (d <= 0) {
        deltaHtml = '<span class="delta zero">0</span>';
      } else {
        deltaHtml = '<span class="delta" title="较快照增长"><span class="arrow">▲</span>+' + fmt(d) + '</span>';
      }
      if (d > 0 && DATA.historyDays < (state.sort === 'd1' ? 1 : state.sort === 'd7' ? 7 : 30)) {
        deltaHtml = '<span class="delta"><span class="arrow">▲</span>+' + fmt(d) + '<span class="est" title="按已有快照天数折算的预估值">估</span></span>';
      }

      html += '<tr>' +
        '<td class="col-rank"><span class="rank' + (rank <= 3 ? ' rank-' + rank : '') + '">' + rank + '</span></td>' +
        '<td class="col-name"><div class="proj">' +
          '<img loading="lazy" src="https://github.com/' + encodeURIComponent(it.owner) + '.png?size=64" alt="" width="36" height="36">' +
          '<div class="proj-body">' +
            '<div class="proj-name"><a href="https://github.com/' + esc(it.id) + '" target="_blank" rel="noopener">' + esc(it.id.split('/')[1]) + '</a>' +
              '<span class="proj-owner">' + esc(it.owner) + '</span>' +
              (it.isNew ? '<span class="tag-new">新</span>' : '') +
            '</div>' +
            '<p class="proj-desc"' + (it.descZh && it.desc && it.descZh !== it.desc ? ' title="' + esc(it.desc) + '"' : '') + '>' +
              esc(it.descZh || it.desc || '暂无描述') + '</p>' +
          '</div>' +
        '</div></td>' +
        '<td class="col-num num">' + fmt(it.stars) + '</td>' +
        '<td class="col-num">' + deltaHtml + '</td>' +
        '<td class="col-lang hide-sm">' + (it.lang ? '<span class="lang"><i style="background:' + langColor(it.lang) + '"></i>' + esc(it.lang) + '</span>' : '<span class="lic">—</span>') + '</td>' +
        '<td class="col-lic hide-md"><span class="lic">' + esc(it.license || '—') + '</span></td>' +
        '<td class="col-lic hide-md"><span class="lic">' + esc(rel(it.pushed)) + '</span></td>' +
      '</tr>';
    });
    $('rows').innerHTML = html;
    $('empty').hidden = rows.length > 0;
    $('more').hidden = sorted.length <= state.limit;
    $('more').textContent = '显示更多（还有 ' + Math.max(0, sorted.length - state.limit) + ' 个）';
  }

  function renderHeader() {
    var d = DATA.generatedAt ? new Date(DATA.generatedAt) : new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var text = '更新于 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    $('update-text').textContent = text;
    if (DATA.date && DATA.date !== nowBj) $('update-pill').classList.add('stale');

    var stats = [
      { num: items.length, label: '收录项目' },
      { num: cats.length, label: '技术方向' },
      { num: (DATA.stats && DATA.stats.pool) || items.length, label: '候选池' },
    ];
    $('hero-desc').textContent = '覆盖 ' + cats.length + ' 个技术方向，按近 7 日新增星标排序，每天凌晨自动更新。';
    $('hero-stats').innerHTML = stats.map(function (s) {
      return '<div class="stat"><span class="stat-num">' + fmt(s.num) + '</span><span class="stat-label">' + s.label + '</span></div>';
    }).join('');

    var notice = $('notice');
    if (!hasGrowth) {
      notice.hidden = false;
      notice.textContent = '首次上线，暂无历史快照，榜单暂按总星标排序。从明天起会显示新增星标，并自动切换为按近 7 日新增排序。';
    } else if (DATA.historyDays < 7) {
      notice.hidden = false;
      notice.textContent = '数据积累中（已积累 ' + DATA.historyDays + ' 天），7 日新增为按已有天数折算的预估值。';
    } else {
      notice.hidden = true;
    }

    var btns = $('window').querySelectorAll('button');
    btns.forEach(function (b) {
      var k = b.dataset.k;
      if (k !== 'stars' && !hasGrowth) b.disabled = true;
      b.classList.toggle('active', k === state.sort);
    });
  }

  function renderLang() {
    var langs = {};
    baseList().forEach(function (it) { if (it.lang) langs[it.lang] = (langs[it.lang] || 0) + 1; });
    var names = Object.keys(langs).sort(function (a, b) { return langs[b] - langs[a]; }).slice(0, 25);
    var html = '<option value="">全部语言</option>';
    names.forEach(function (n) { html += '<option value="' + esc(n) + '"' + (state.lang === n ? ' selected' : '') + '>' + esc(n) + '</option>'; });
    $('lang').innerHTML = html;
  }

  function renderAll() {
    renderTabs();
    renderLang();
    renderHeader();
    renderBoard();
  }

  $('tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    state.cat = btn.dataset.cat;
    state.limit = 50;
    state.lang = '';
    renderAll();
  });

  $('window').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    state.sort = btn.dataset.k;
    state.limit = 50;
    renderHeader();
    renderBoard();
  });

  document.querySelector('.board-table thead').addEventListener('click', function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.k !== 'stars' && !hasGrowth) return;
    state.sort = btn.dataset.k;
    state.limit = 50;
    renderHeader();
    renderBoard();
  });

  var timer = null;
  $('search').addEventListener('input', function (e) {
    clearTimeout(timer);
    var v = e.target.value;
    timer = setTimeout(function () {
      state.q = v;
      state.limit = 50;
      renderBoard();
    }, 120);
  });

  $('lang').addEventListener('change', function (e) {
    state.lang = e.target.value;
    state.limit = 50;
    renderBoard();
  });

  $('more').addEventListener('click', function () {
    state.limit += 50;
    renderBoard();
  });

  $('theme-toggle').addEventListener('click', function () {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('oss-theme', next); } catch (e) {}
  });

  renderAll();
})();
