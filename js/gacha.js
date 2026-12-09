/* ============================================================
   gacha.js — nút "Quay gacha" ở trang chủ: rút ngẫu nhiên 1 nhân vật.
   - Hạng F → SSR do tác giả đặt khi nạp nhân vật (admin.html#character).
   - Tỉ lệ ra từng hạng ở bảng RAR bên dưới (w = trọng số, tổng 100). Chỉnh ở đây.
   - SSR không ra lại trong vòng SSR_GAP lượt kể từ lần SSR trước.
   - Hạng vừa quay trúng chưa có nhân vật nào thì rơi xuống hạng thấp hơn gần nhất.
   - Chưa có nhân vật nào trên web thì rút truyện như bản cũ.
   - Số lượt, hạng cao nhất, lần SSR gần nhất, bộ sưu tập lưu ở trình duyệt người chơi (localStorage).
   - Có focus trap, Esc để đóng, và bỏ hiệu ứng quay nếu bật "giảm chuyển động".
   ============================================================ */
(function () {
  var btn = document.getElementById('gacha-btn');
  if (!btn || !window.Site) return;

  var RAR = [
    { id: 'F',   w: 26, name: 'VÔ DANH' },
    { id: 'E',   w: 21, name: 'PHỔ THÔNG' },
    { id: 'D',   w: 16, name: 'QUEN MẶT' },
    { id: 'C',   w: 12, name: 'ĐÁNG NHỚ' },
    { id: 'B',   w: 9,  name: 'NỔI BẬT' },
    { id: 'A',   w: 7,  name: 'XUẤT SẮC' },
    { id: 'S',   w: 4,  name: 'ĐỈNH CAO' },
    { id: 'SR',  w: 3,  name: 'SIÊU HIẾM' },
    { id: 'SSR', w: 2,  name: 'HUYỀN THOẠI' }
  ];
  var SSR_IDX = RAR.length - 1, SSR_GAP = 30;
  var KEY = 'ast:gacha', KEY_COL = 'ast:gacha:col';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function rnd() {
    try { var a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; } catch (e) { return Math.random(); }
  }
  function stats() {
    var s = null; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    s = s || {};
    // bản cũ lưu best theo thang N/R/SR/SSR (0-3): đặt lại cho khỏi lệch hạng
    if (s.v !== 2) s = { v: 2, pulls: s.pulls || 0, best: -1, lastSSR: 0 };
    return s;
  }
  function saveStats(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  function collection() { try { return JSON.parse(localStorage.getItem(KEY_COL)) || {}; } catch (e) { return {}; } }
  function saveCollection(c) { try { localStorage.setItem(KEY_COL, JSON.stringify(c)); } catch (e) {} }

  // SSR bị khóa nếu lượt này cách lần SSR trước chưa đủ SSR_GAP lượt
  function ssrLockLeft(s) {
    if (!s.lastSSR) return 0;
    return Math.max(0, SSR_GAP - ((s.pulls + 1) - s.lastSSR));
  }
  function rollRank(canSSR) {
    var tot = 0, i;
    for (i = 0; i < RAR.length; i++) tot += (i === SSR_IDX && !canSSR) ? 0 : RAR[i].w;
    var r = rnd() * tot, acc = 0;
    for (i = 0; i < RAR.length; i++) {
      acc += (i === SSR_IDX && !canSSR) ? 0 : RAR[i].w;
      if (r < acc) return i;
    }
    return 0;
  }

  var data = null, box, card, again, read, foot, sr, spinning = false, lastFocus = null, timer = 0, lastId = null, infoOpen = false;

  function build() {
    box = document.createElement('div');
    box.className = 'gacha-overlay'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Gacha nhân vật');
    box.innerHTML =
      '<div class="gacha-box">' +
        '<button type="button" class="gacha-x" aria-label="Đóng">&times;</button>' +
        '<div class="gacha-label mono"><i class="fa-solid fa-dice"></i>&nbsp; GACHA.EXE — RÚT NHÂN VẬT NGẪU NHIÊN</div>' +
        '<div class="gacha-card" id="gacha-card"></div>' +
        '<div class="gacha-actions">' +
          '<a class="btn-red" id="gacha-read" href="#" hidden><i class="fa-solid fa-book-open"></i> Xem truyện</a>' +
          '<button type="button" class="btn-outline" id="gacha-again"><i class="fa-solid fa-rotate"></i> Quay tiếp</button>' +
        '</div>' +
        '<div class="gacha-tools"><button type="button" class="btn-outline" id="gacha-info"><i class="fa-solid fa-layer-group"></i> Bộ sưu tập &amp; tỉ lệ</button></div>' +
        '<div class="gacha-foot mono" id="gacha-foot"></div>' +
        '<div class="sr-only" id="gacha-sr" aria-live="assertive"></div>' +
      '</div>';
    document.body.appendChild(box);
    card = box.querySelector('#gacha-card'); again = box.querySelector('#gacha-again');
    read = box.querySelector('#gacha-read'); foot = box.querySelector('#gacha-foot'); sr = box.querySelector('#gacha-sr');

    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    box.querySelector('.gacha-x').addEventListener('click', close);
    box.querySelector('#gacha-info').addEventListener('click', showInfo);
    again.addEventListener('click', pull);
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(box.querySelectorAll('button, a[href]'), function (el) { return !el.hidden && !el.disabled; });
      if (!f.length) return;
      var first = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); first.focus(); }
    });
  }

  function imgHtml(url) {
    return url ? '<img src="' + Site.esc(url) + '" alt="" draggable="false" referrerpolicy="no-referrer">' : '<div class="cover-placeholder"><i class="fa-solid fa-image"></i></div>';
  }
  function storyOf(c) { return c.story ? data.stories.filter(function (s) { return s.id === c.story; })[0] : null; }

  // Chọn nhân vật theo hạng đã quay. Hạng đó trống thì xuống hạng thấp hơn gần nhất, rồi mới lên cao.
  function pickCharacter(ri, canSSR) {
    var by = RAR.map(function () { return []; });
    data.characters.forEach(function (c) { var i = Site.rankIdx(c.rank); if (i >= 0) by[i].push(c); });
    var order = [], i;
    for (i = ri; i >= 0; i--) order.push(i);
    for (i = ri + 1; i < RAR.length; i++) order.push(i);
    for (var k = 0; k < order.length; k++) {
      var idx = order[k];
      if (idx === SSR_IDX && !canSSR) continue;
      var p = by[idx];
      if (!p.length) continue;
      var nl = p.filter(function (c) { return c.id !== lastId; });
      p = nl.length ? nl : p;
      return { c: p[Math.floor(rnd() * p.length)], ri: idx };
    }
    return null;
  }
  function pickStory() {
    var all = data.stories.filter(function (s) { return s.chapters.length; });
    if (!all.length) all = data.stories.slice();
    var fresh = all.filter(function (s) {
      return !s.chapters.some(function (c) { return window.AstReader && AstReader.isRead(s.id, c.n); });
    });
    var p = fresh.length ? fresh : all;
    var nl = p.filter(function (s) { return s.id !== lastId; });
    p = nl.length ? nl : p;
    return p.length ? p[Math.floor(rnd() * p.length)] : null;
  }

  function ticketText() { return window.AstTickets ? ' (' + AstTickets.count() + ' vé)' : ''; }
  function paintBtn() { btn.innerHTML = '<i class="fa-solid fa-dice"></i> Quay gacha' + ticketText(); }
  function footText() {
    var s = stats(), t = 'Lượt quay: ' + s.pulls;
    if (s.best >= 0) t += ' · Hiếm nhất từng ra: ' + RAR[s.best].id;
    if (data && data.characters.length) {
      var col = collection(), have = data.characters.filter(function (c) { return col[c.id]; }).length;
      t += ' · Sưu tầm: ' + have + '/' + data.characters.length;
    }
    if (window.AstTickets) t += ' · Vé còn: ' + AstTickets.count();
    return t;
  }

  // Ghi nhận một lượt: số lượt, hạng cao nhất, lần SSR gần nhất, bộ sưu tập
  function record(ri, id) {
    var s = stats(); s.pulls++;
    if (ri > s.best) s.best = ri;
    if (ri === SSR_IDX) s.lastSSR = s.pulls;
    saveStats(s);
    if (id) { var col = collection(); col[id] = (col[id] || 0) + 1; saveCollection(col); }
  }

  function revealCharacter(c, ri) {
    var rar = RAR[ri], st = storyOf(c);
    var facts = (c.facts || []).slice(0, 4).map(function (f) { return '<li>' + Site.esc(f) + '</li>'; }).join('');
    infoOpen = false;
    card.className = 'gacha-card revealed rar-' + rar.id;
    card.innerHTML =
      '<div class="gacha-cover char">' + imgHtml(c.image) + '</div>' +
      '<div class="gacha-rar mono">' + rar.id + ' · ' + rar.name + '</div>' +
      '<h3 class="gacha-title">' + Site.esc(c.name) + '</h3>' +
      (c.title ? '<div class="gacha-sub mono">' + Site.esc(c.title) + '</div>' : '') +
      (c.quote ? '<p class="gacha-quote">“' + Site.esc(c.quote) + '”</p>' : '') +
      (facts ? '<ul class="gacha-facts">' + facts + '</ul>' : '') +
      '<div class="gacha-meta mono">' + (st ? Site.esc(st.title) : '') + (st && c.authorName ? ' · ' : '') + (c.authorName ? 'tác giả ' + Site.esc(c.authorName) : '') + '</div>';
    if (st) { read.href = Site.storyUrl(st); read.innerHTML = '<i class="fa-solid fa-book-open"></i> Xem truyện'; read.hidden = false; }
    else if (c.author) { read.href = Site.authorUrl(c.author); read.innerHTML = '<i class="fa-solid fa-user"></i> Xem tác giả'; read.hidden = false; }
    else read.hidden = true;
    lastId = c.id;
    record(ri, c.id);
    done('Bạn rút được ' + c.name + ', hạng ' + rar.id + '.');
  }
  function revealStory(story, ri) {
    var rar = RAR[ri], chs = Site.sortedChapters(story);
    var tags = story.tags.slice(0, 3).map(function (id) { return '<span class="genre-tag">' + Site.esc(Site.tagLabel(data, id)) + '</span>'; }).join('');
    infoOpen = false;
    card.className = 'gacha-card revealed rar-' + rar.id;
    card.innerHTML =
      '<div class="gacha-cover">' + imgHtml(story.cover) + '</div>' +
      '<div class="gacha-rar mono">' + rar.id + ' · ' + rar.name + '</div>' +
      '<h3 class="gacha-title">' + Site.esc(story.title) + '</h3>' +
      '<div class="gacha-tags">' + tags + '</div>' +
      '<p class="gacha-syn">' + Site.esc(story.synopsis || '') + '</p>' +
      '<div class="gacha-meta mono">' + chs.length + ' chương · ' + Site.esc(Site.status(story.status).label) + '</div>';
    read.href = Site.storyUrl(story); read.innerHTML = '<i class="fa-solid fa-book-open"></i> Xem truyện'; read.hidden = false;
    lastId = story.id;
    record(ri, null);
    done('Bạn rút được ' + story.title + ', hạng ' + rar.id + '.');
  }
  function done(msg) {
    again.disabled = false; spinning = false;
    foot.textContent = footText(); paintBtn(); sr.textContent = msg; read.hidden ? again.focus() : read.focus();
  }

  function pull() {
    if (spinning || !data) return;
    if (window.AstTickets && !AstTickets.spend()) {            // hết vé
      infoOpen = false;
      card.className = 'gacha-card';
      card.innerHTML = '<div class="gacha-empty"><i class="fa-solid fa-ticket"></i><h3 class="gacha-title">Hết vé rồi</h3>' +
        '<p class="gacha-syn">Mỗi ngày được tặng 1 vé, hoặc phá kỷ lục ở trang Beta (T-Rex, Balloon) để nhận thêm.</p></div>';
      read.href = 'Beta.html'; read.innerHTML = '<i class="fa-solid fa-gamepad"></i> Đi kiếm vé'; read.hidden = false;
      again.disabled = true; foot.textContent = 'Vé: 0'; paintBtn();
      return;
    }
    var s = stats(), canSSR = ssrLockLeft(s) === 0, ri = rollRank(canSSR), result = null, story = null;
    if (data.characters.length) result = pickCharacter(ri, canSSR);
    if (result) ri = result.ri;
    else { story = pickStory(); }
    if (!result && !story) { card.className = 'gacha-card'; card.innerHTML = '<p class="mono">Chưa có nhân vật hay truyện nào để quay.</p>'; return; }
    read.hidden = true; again.disabled = true; spinning = true; infoOpen = false;
    var finish = function () { if (result) revealCharacter(result.c, ri); else revealStory(story, ri); };
    var spinList = result ? data.characters : data.stories;
    if (reduce || spinList.length < 2) { finish(); return; }

    var step = 0, total = 16;
    card.className = 'gacha-card spinning';
    (function tick() {
      var x = spinList[Math.floor(rnd() * spinList.length)];
      card.innerHTML = '<div class="gacha-cover' + (result ? ' char' : '') + '">' + imgHtml(result ? x.image : x.cover) + '</div><h3 class="gacha-title">' + Site.esc(result ? x.name : x.title) + '</h3>';
      step++;
      if (step >= total) { finish(); return; }
      timer = setTimeout(tick, 70 + step * step * 1.4);      // chậm dần như guồng quay
    })();
  }

  // Bộ sưu tập + bảng tỉ lệ + luật SSR
  function showInfo() {
    if (spinning || !data) return;
    var s = stats(), col = collection(), left = ssrLockLeft(s);
    var chars = data.characters.slice().sort(function (a, b) { return Site.rankIdx(b.rank) - Site.rankIdx(a.rank); });
    var tiles = chars.map(function (c) {
      return col[c.id]
        ? '<div class="gacha-col-it rk-' + Site.esc(c.rank) + '" title="' + Site.esc(c.name + ' · ' + c.rank + ' · ×' + col[c.id]) + '">' + (c.image ? '<img src="' + Site.esc(c.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') + '<b>' + Site.esc(c.name) + '</b></div>'
        : '<div class="gacha-col-it lock rk-' + Site.esc(c.rank) + '" title="Chưa rút được">' + Site.esc(c.rank) + '</div>';
    }).join('');
    var have = chars.filter(function (c) { return col[c.id]; }).length;
    var rates = RAR.slice().reverse().map(function (r) {
      return '<tr><td class="rk-' + r.id + '">' + r.id + '</td><td>' + r.name + '</td><td>' + r.w + '%</td></tr>';
    }).join('');
    infoOpen = true;
    card.className = 'gacha-card';
    card.innerHTML = '<div class="gacha-info">' +
      '<h4>Bộ sưu tập' + (chars.length ? ' · ' + have + '/' + chars.length : '') + '</h4>' +
      (chars.length ? '<div class="gacha-col">' + tiles + '</div>' : '<p class="gacha-rule">Chưa có nhân vật nào trên web.</p>') +
      '<h4>Tỉ lệ</h4><table class="gacha-rates">' + rates + '</table>' +
      '<p class="gacha-rule">SSR không ra 2 lần trong vòng ' + SSR_GAP + ' lượt. ' + (left ? 'Còn khóa ' + left + ' lượt nữa.' : 'Hiện đang mở.') + ' Hạng chưa có nhân vật nào sẽ rơi xuống hạng thấp hơn.</p>' +
      '</div>';
    read.hidden = true;
    foot.textContent = footText();
  }

  function open() {
    if (!box) build();
    lastFocus = document.activeElement;
    box.querySelector('.gacha-label').innerHTML = '<i class="fa-solid fa-dice"></i>&nbsp; GACHA.EXE — RÚT ' + (data.characters.length ? 'NHÂN VẬT' : 'TRUYỆN') + ' NGẪU NHIÊN';
    box.hidden = false; document.body.style.overflow = 'hidden';
    foot.textContent = stats().pulls ? footText() : '';
    again.focus();
    pull();
  }
  window.addEventListener('ast:tickets', paintBtn);
  window.addEventListener('pageshow', paintBtn);
  paintBtn();
  // link index.html#gacha (từ trang Beta) mở thẳng gacha
  if (location.hash === '#gacha') setTimeout(function () { btn.click(); }, 300);
  function close() {
    clearTimeout(timer); spinning = false;
    box.hidden = true; document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  btn.addEventListener('click', function () {
    if (data) { open(); return; }
    btn.disabled = true;
    Site.load().then(function (d) { data = d; btn.disabled = false; open(); })
      .catch(function () { btn.disabled = false; btn.textContent = 'Không tải được dữ liệu'; });
  });
})();
