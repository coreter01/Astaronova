/* ============================================================
   gacha.js — nút "Quay gacha" ở trang chủ: rút ngẫu nhiên 1 truyện.
   - Độ hiếm (N / R / SR / SSR) chỉ để vui, KHÔNG liên quan chất lượng truyện.
   - Ưu tiên truyện chưa đọc chương nào (nếu có) để lần quay nào cũng có cái mới.
   - Số lượt quay + độ hiếm cao nhất lưu ở trình duyệt người chơi (localStorage).
   - Có focus trap, Esc để đóng, và bỏ hiệu ứng quay nếu bật "giảm chuyển động".
   ============================================================ */
(function () {
  var btn = document.getElementById('gacha-btn');
  if (!btn || !window.Site) return;

  var RAR = [
    { id: 'N',   w: 60, name: 'THƯỜNG' },
    { id: 'R',   w: 25, name: 'HIẾM' },
    { id: 'SR',  w: 12, name: 'SIÊU HIẾM' },
    { id: 'SSR', w: 3,  name: 'HUYỀN THOẠI' }
  ];
  var KEY = 'ast:gacha';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function rnd() {
    try { var a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; } catch (e) { return Math.random(); }
  }
  function stats() { try { return JSON.parse(localStorage.getItem(KEY)) || { pulls: 0, best: 0 }; } catch (e) { return { pulls: 0, best: 0 }; } }
  function saveStats(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }

  function rollRarity() {
    var r = rnd() * 100, acc = 0;
    for (var i = 0; i < RAR.length; i++) { acc += RAR[i].w; if (r < acc) return i; }
    return 0;
  }

  var data = null, box, card, again, read, foot, sr, spinning = false, lastFocus = null, timer = 0, lastId = null;

  function build() {
    box = document.createElement('div');
    box.className = 'gacha-overlay'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Gacha truyện');
    box.innerHTML =
      '<div class="gacha-box">' +
        '<button type="button" class="gacha-x" aria-label="Đóng">&times;</button>' +
        '<div class="gacha-label mono"><i class="fa-solid fa-dice"></i>&nbsp; GACHA.EXE — RÚT TRUYỆN NGẪU NHIÊN</div>' +
        '<div class="gacha-card" id="gacha-card"></div>' +
        '<div class="gacha-actions">' +
          '<a class="btn-red" id="gacha-read" href="#" hidden><i class="fa-solid fa-book-open"></i> Xem truyện</a>' +
          '<button type="button" class="btn-outline" id="gacha-again"><i class="fa-solid fa-rotate"></i> Quay tiếp</button>' +
        '</div>' +
        '<div class="gacha-foot mono" id="gacha-foot"></div>' +
        '<div class="sr-only" id="gacha-sr" aria-live="assertive"></div>' +
      '</div>';
    document.body.appendChild(box);
    card = box.querySelector('#gacha-card'); again = box.querySelector('#gacha-again');
    read = box.querySelector('#gacha-read'); foot = box.querySelector('#gacha-foot'); sr = box.querySelector('#gacha-sr');

    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    box.querySelector('.gacha-x').addEventListener('click', close);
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

  function coverHtml(s) {
    return s.cover ? '<img src="' + Site.esc(s.cover) + '" alt="" draggable="false">' : '<div class="cover-placeholder"><i class="fa-solid fa-image"></i></div>';
  }
  function pool() {
    var all = data.stories.filter(function (s) { return s.chapters.length; });
    if (!all.length) all = data.stories.slice();
    // ưu tiên truyện chưa đọc chương nào; bỏ truyện vừa ra để khỏi lặp (nếu còn lựa chọn khác)
    var fresh = all.filter(function (s) {
      return !s.chapters.some(function (c) { return window.AstReader && AstReader.isRead(s.id, c.n); });
    });
    var p = fresh.length ? fresh : all;
    var nl = p.filter(function (s) { return s.id !== lastId; });
    return nl.length ? nl : p;
  }

  function reveal(story, ri) {
    var rar = RAR[ri], chs = Site.sortedChapters(story);
    var tags = story.tags.slice(0, 3).map(function (id) { return '<span class="genre-tag">' + Site.esc(Site.tagLabel(data, id)) + '</span>'; }).join('');
    card.className = 'gacha-card revealed rar-' + rar.id;
    card.innerHTML =
      '<div class="gacha-cover">' + coverHtml(story) + '</div>' +
      '<div class="gacha-rar mono">' + rar.id + ' · ' + rar.name + '</div>' +
      '<h3 class="gacha-title">' + Site.esc(story.title) + '</h3>' +
      '<div class="gacha-tags">' + tags + '</div>' +
      '<p class="gacha-syn">' + Site.esc(story.synopsis || '') + '</p>' +
      '<div class="gacha-meta mono">' + chs.length + ' chương · ' + Site.esc(Site.status(story.status).label) + '</div>';
    read.href = Site.storyUrl(story); read.hidden = false;
    again.disabled = false; spinning = false; lastId = story.id;
    var s = stats(); s.pulls++; if (ri > s.best) s.best = ri; saveStats(s);
    foot.textContent = 'Lượt quay: ' + s.pulls + ' · Hiếm nhất từng ra: ' + RAR[s.best].id + ticketText().replace(/^ \((.*)\)$/, ' · Vé còn: $1');
    paintBtn();
    sr.textContent = 'Bạn rút được ' + story.title + ', độ hiếm ' + rar.id + '.';
    read.focus();
  }

  function ticketText() { return window.AstTickets ? ' (' + AstTickets.count() + ' vé)' : ''; }
  function paintBtn() { btn.innerHTML = '<i class="fa-solid fa-dice"></i> Quay gacha' + ticketText(); }

  function pull() {
    if (spinning || !data) return;
    if (window.AstTickets && !AstTickets.spend()) {            // hết vé
      card.className = 'gacha-card';
      card.innerHTML = '<div class="gacha-empty"><i class="fa-solid fa-ticket"></i><h3 class="gacha-title">Hết vé rồi</h3>' +
        '<p class="gacha-syn">Mỗi ngày được tặng 1 vé, hoặc phá kỷ lục ở trang Beta (T-Rex, Balloon) để nhận thêm.</p></div>';
      read.href = 'Beta.html'; read.innerHTML = '<i class="fa-solid fa-gamepad"></i> Đi kiếm vé'; read.hidden = false;
      again.disabled = true; foot.textContent = 'Vé: 0'; paintBtn();
      return;
    }
    read.innerHTML = '<i class="fa-solid fa-book-open"></i> Xem truyện';
    var p = pool();
    if (!p.length) { card.className = 'gacha-card'; card.innerHTML = '<p class="mono">Chưa có truyện nào để quay.</p>'; return; }
    var story = p[Math.floor(rnd() * p.length)], ri = rollRarity();
    read.hidden = true; again.disabled = true; spinning = true;
    if (reduce || data.stories.length < 2) { reveal(story, ri); return; }

    var step = 0, total = 16;
    card.className = 'gacha-card spinning';
    (function tick() {
      var s = data.stories[Math.floor(rnd() * data.stories.length)];
      card.innerHTML = '<div class="gacha-cover">' + coverHtml(s) + '</div><h3 class="gacha-title">' + Site.esc(s.title) + '</h3>';
      step++;
      if (step >= total) { reveal(story, ri); return; }
      timer = setTimeout(tick, 70 + step * step * 1.4);      // chậm dần như guồng quay
    })();
  }

  function open() {
    if (!box) build();
    lastFocus = document.activeElement;
    box.hidden = false; document.body.style.overflow = 'hidden';
    var s = stats();
    foot.textContent = s.pulls ? 'Lượt quay: ' + s.pulls + ' · Hiếm nhất từng ra: ' + RAR[s.best].id : '';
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
