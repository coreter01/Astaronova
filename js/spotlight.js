/* ============================================================
   spotlight.js — "Tác phẩm chủ lực" ở trang chủ thành carousel:
   tự trượt sang trái mỗi 5 giây, lần lượt qua các truyện.
   - Truyện chủ lực luôn đứng đầu, rồi tới các truyện khác (tối đa 5).
   - Dừng khi rê chuột / focus bàn phím / ẩn tab; vuốt trái-phải trên điện thoại.
   - Người dùng bật "giảm chuyển động" thì không tự trượt (vẫn bấm chấm để chuyển).
   - Thanh tiến trình nằm ngay trong chấm; hết 5s (animationend) mới chuyển
     slide nên không cần setInterval và tự đồng bộ khi tạm dừng.
   Dùng: Spotlight.init(phanTuBoc, truyenChuLuc, duLieu)
   ============================================================ */
(function () {
  var MAX = 5;

  function resumeTarget(story, chs) {
    var rl = window.AstReader && AstReader.last(story.id);
    if (!rl) return null;
    var cur = chs.filter(function (c) { return c.n === rl.n; })[0];
    if (!cur) return null;
    return rl.pct >= 100 ? (chs.filter(function (c) { return c.n > cur.n; })[0] || null) : cur;
  }

  function slide(story, data, main) {
    var chs = Site.sortedChapters(story), last = chs[chs.length - 1], tgt = resumeTarget(story, chs);
    var href = tgt ? Site.chapterUrl(story, tgt) : Site.storyUrl(story);
    var badge = main ? '<i class="fa-solid fa-fire"></i> ĐANG HOT' : Site.esc(Site.status(story.status).label.toUpperCase());
    return '<a class="spotlight spot-slide" href="' + Site.esc(href) + '">' +
      '<div class="spot-cover">' +
        (story.cover ? '<img src="' + Site.esc(story.cover) + '" alt="' + Site.esc(story.title) + '" draggable="false">'
                     : '<div class="cover-placeholder"><i class="fa-solid fa-image"></i></div>') +
        '<span class="spot-badge">' + badge + '</span></div>' +
      '<div class="spot-info"><div class="spot-label mono">' + (main ? 'TÁC PHẨM CHỦ LỰC' : 'CÓ THỂ BẠN SẼ THÍCH') + '</div>' +
        '<h3>' + Site.esc(story.title) + '</h3>' +
        (last ? '<p class="mono">Mới nhất: Chương ' + Site.roman(last.n) + ' — ' + Site.esc(last.title) + '</p>' : '<p class="mono">Sắp ra mắt</p>') +
        '<span class="read-link">' + (tgt ? 'Đọc tiếp chương ' + Site.roman(tgt.n) : (last ? 'Đọc ngay' : 'Xem truyện')) +
        ' <i class="fa-solid fa-arrow-right"></i></span></div></a>';
  }

  function init(wrap, main, data) {
    if (!wrap || !main) return;
    var others = data.stories.filter(function (s) { return s.id !== main.id && s.chapters.length; }).slice(0, MAX - 1);
    var list = [main].concat(others), n = list.length;

    var html = list.map(function (s, i) { return slide(s, data, i === 0); }).join('');
    if (n > 1) html += slide(list[0], data, true);          // bản sao slide đầu để vòng lặp luôn trượt sang trái
    var dots = '';
    if (n > 1) {
      dots = '<div class="spot-dots">' + list.map(function (s, i) {
        return '<button type="button" class="spot-dot" aria-label="Truyện ' + (i + 1) + '/' + n + ': ' + Site.esc(s.title) + '">' +
               '<span class="bar"><i class="fill"></i></span></button>';
      }).join('') + '</div>';
    }
    wrap.className = 'spot-carousel';
    wrap.setAttribute('aria-roledescription', 'carousel');
    wrap.setAttribute('aria-label', 'Truyện nổi bật');
    wrap.innerHTML = '<div class="spot-viewport"><div class="spot-track">' + html + '</div></div>' + dots;
    wrap.hidden = false;
    if (n < 2) return;

    var track = wrap.querySelector('.spot-track'), view = wrap.querySelector('.spot-viewport');
    var slides = Array.prototype.slice.call(track.children);
    var dotEls = Array.prototype.slice.call(wrap.querySelectorAll('.spot-dot'));
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var i = 0, shownDot = -1, hover = false, focus = false, hidden = document.hidden, drag = false;

    slides[n].setAttribute('aria-hidden', 'true'); slides[n].tabIndex = -1;   // bản sao

    function sync() {
      var k = i % n;
      if (k !== shownDot) {
        shownDot = k;
        dotEls.forEach(function (d, j) { d.classList.toggle('on', j === k); d.setAttribute('aria-current', j === k ? 'true' : 'false'); });
      }
      for (var j = 0; j < n; j++) {
        var on = j === k;
        slides[j].setAttribute('aria-hidden', on ? 'false' : 'true');
        slides[j].tabIndex = on ? 0 : -1;
      }
    }
    function show(to) {
      i = to;
      track.style.transform = 'translateX(-' + (i * 100) + '%)';
      sync();
      if (i === n && reduce) snap();
    }
    function snap() {            // nhảy từ bản sao về slide thật đầu tiên, không hiệu ứng
      track.style.transition = 'none'; i = 0;
      track.style.transform = 'translateX(0)';
      void track.offsetWidth;
      track.style.transition = '';
      sync();
    }
    function next() { show(i < n - 1 ? i + 1 : n); }
    function prev() { if (i === n) snap(); show(i > 0 ? i - 1 : n - 1); }

    track.addEventListener('transitionend', function (e) { if (e.target === track && i === n) snap(); });
    dotEls.forEach(function (d, j) { d.addEventListener('click', function () { if (j !== i % n) show(j); }); });
    // hết 5 giây của chấm đang sáng -> sang slide kế
    wrap.addEventListener('animationend', function (e) {
      if (e.animationName === 'spotFill' && e.target.classList.contains('fill')) next();
    });

    function upd() { wrap.classList.toggle('paused', hover || focus || hidden || drag); }
    wrap.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') { hover = true; upd(); } });
    wrap.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { hover = false; upd(); } });
    wrap.addEventListener('focusin', function () { focus = true; upd(); });
    wrap.addEventListener('focusout', function () { focus = false; upd(); });
    document.addEventListener('visibilitychange', function () { hidden = document.hidden; upd(); });

    // vuốt ngang
    var x0 = null, swiped = false;
    view.addEventListener('pointerdown', function (e) { x0 = e.clientX; swiped = false; drag = true; upd(); });
    function end(e) {
      if (x0 === null) return;
      var dx = e.clientX - x0; x0 = null; drag = false; upd();
      if (Math.abs(dx) > 45) { swiped = true; if (dx < 0) next(); else prev(); }
    }
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', function () { x0 = null; drag = false; upd(); });
    view.addEventListener('click', function (e) { if (swiped) { e.preventDefault(); swiped = false; } }, true);
    view.addEventListener('dragstart', function (e) { e.preventDefault(); });

    sync();
  }

  window.Spotlight = { init: init };
})();
