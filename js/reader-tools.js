/* ============================================================
   reader-tools.js — tiện ích trải nghiệm đọc, dùng chung cho
   read.html, các chương viết tay (iron-outlaws-chuong-*.html),
   blog.html (bài viết) và story.html (đánh dấu đã đọc).

   Không đụng tới dữ liệu / GitHub / key: mọi thứ lưu ở localStorage
   của người đọc trong trình duyệt của họ.

   Tính năng (chỉ bật trên trang có #story-body):
   1. Nút "Aa": cỡ chữ, giãn dòng, font (sans / serif), độ rộng cột,
      căn đều / căn trái, nền (tối / đen tuyền / giấy).
   2. Nhớ vị trí đọc từng chương + toast "Tiếp tục từ chỗ đã đọc".
   3. Đánh dấu chương đã đọc (>= 90%) để story.html hiện dấu ✓
      và nút "Đọc tiếp".
   4. Phím ← / → chuyển chương, phím J / K cuộn nhẹ.
   5. Thanh menu tự ẩn khi cuộn xuống, hiện lại khi cuộn lên.
   6. Nút lên đầu trang + % đã đọc.
   7. Nạp trước chương kế tiếp khi gần đọc xong.

   API cho trang khác:  AstReader.isRead(sid, n), AstReader.last(sid)
   ============================================================ */
(function () {
  var LS = window.localStorage;

  function lsGet(k, d) {
    try { var v = LS.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
  }
  function lsSet(k, v) { try { LS.setItem(k, JSON.stringify(v)); } catch (e) { /* đầy / bị chặn: bỏ qua */ } }

  /* ---------- dữ liệu đã đọc (dùng được ở mọi trang) ---------- */
  var READ_KEY = 'ast:read';   // { sid: { n: 1 } }
  var LAST_KEY = 'ast:last';   // { sid: { n, pct, t } }

  function isRead(sid, n) { var r = lsGet(READ_KEY, {}); return !!(r[sid] && r[sid][n]); }
  function last(sid) { var l = lsGet(LAST_KEY, {}); return l[sid] || null; }
  function markRead(sid, n) {
    var r = lsGet(READ_KEY, {}); r[sid] = r[sid] || {}; r[sid][n] = 1; lsSet(READ_KEY, r);
  }
  function setLast(sid, n, pct) {
    var l = lsGet(LAST_KEY, {}); l[sid] = { n: n, pct: pct, t: Date.now() }; lsSet(LAST_KEY, l);
  }

  window.AstReader = { isRead: isRead, last: last };

  /* ---------- từ đây chỉ chạy trên trang đọc ---------- */
  var SETTINGS_KEY = 'ast:reader';
  var DEFAULTS = { size: 100, lh: 195, font: 'sans', width: 780, align: 'justify', theme: 'dark' };
  var st = (function () {
    var s = lsGet(SETTINGS_KEY, {}), o = {};
    for (var k in DEFAULTS) o[k] = (s && s[k] != null) ? s[k] : DEFAULTS[k];
    return o;
  })();

  var root = document.documentElement;
  function applySettings() {
    root.style.setProperty('--r-scale', (st.size / 100).toString());
    root.style.setProperty('--r-lh', (st.lh / 100).toString());
    root.style.setProperty('--r-width', st.width + 'px');
    root.setAttribute('data-rfont', st.font);
    root.setAttribute('data-ralign', st.align);
    // chỉ đổi nền ở trang đọc (có #story-body); story.html/index giữ giao diện gốc
    if (document.getElementById('story-body')) root.setAttribute('data-rtheme', st.theme);
  }
  function saveSettings() { lsSet(SETTINGS_KEY, st); }
  // áp dụng sớm nhất có thể (tránh nháy theme) — kể cả trang không phải trang đọc
  applySettings();

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn();
  }

  ready(function () {
    var body = document.getElementById('story-body');
    if (!body) { return; }   // story.html, index... chỉ cần API ở trên

    // Trang chủ/story.html không có #story-body nên không bị ảnh hưởng theme: gỡ thuộc tính
    var isChapter = false;   // đã biết là chương của truyện (có sid + n) hay chưa
    var sid = null, chN = null;

    var bodyAttr = document.body;
    if (bodyAttr.getAttribute('data-story') && bodyAttr.getAttribute('data-chapter')) {
      sid = bodyAttr.getAttribute('data-story');
      chN = parseInt(bodyAttr.getAttribute('data-chapter'), 10);
    } else {
      var q = new URLSearchParams(location.search);
      if (q.get('s') && q.get('c')) { sid = q.get('s'); chN = parseInt(q.get('c'), 10); }
    }
    isChapter = !!(sid && chN);
    var posKey = isChapter ? 'ast:pos:' + sid + ':' + chN : null;

    /* ===== 1. Bảng tuỳ chỉnh "Aa" ===== */
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'rt-fab rt-aa'; btn.id = 'rt-aa';
    btn.setAttribute('aria-label', 'Tuỳ chỉnh đọc'); btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<span>A<small>a</small></span>';
    btn.hidden = true;   // chỉ hiện khi đã có nội dung (blog.html có chế độ danh sách)

    var panel = document.createElement('div');
    panel.className = 'rt-panel'; panel.id = 'rt-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Tuỳ chỉnh đọc');
    panel.innerHTML =
      '<div class="rt-row"><label>Cỡ chữ</label><div class="rt-step">' +
        '<button type="button" data-k="size" data-d="-5" aria-label="Giảm cỡ chữ">A−</button>' +
        '<output id="rt-size"></output>' +
        '<button type="button" data-k="size" data-d="5" aria-label="Tăng cỡ chữ">A+</button></div></div>' +
      '<div class="rt-row"><label>Giãn dòng</label><div class="rt-step">' +
        '<button type="button" data-k="lh" data-d="-10" aria-label="Giảm giãn dòng">−</button>' +
        '<output id="rt-lh"></output>' +
        '<button type="button" data-k="lh" data-d="10" aria-label="Tăng giãn dòng">+</button></div></div>' +
      '<div class="rt-row"><label>Độ rộng cột</label><div class="rt-step">' +
        '<button type="button" data-k="width" data-d="-60" aria-label="Thu hẹp cột">−</button>' +
        '<output id="rt-width"></output>' +
        '<button type="button" data-k="width" data-d="60" aria-label="Mở rộng cột">+</button></div></div>' +
      '<div class="rt-row"><label>Font</label><div class="rt-seg" data-k="font">' +
        '<button type="button" data-v="sans">Sans</button><button type="button" data-v="serif">Serif</button></div></div>' +
      '<div class="rt-row"><label>Căn lề</label><div class="rt-seg" data-k="align">' +
        '<button type="button" data-v="justify">Đều</button><button type="button" data-v="left">Trái</button></div></div>' +
      '<div class="rt-row"><label>Nền</label><div class="rt-seg" data-k="theme">' +
        '<button type="button" data-v="dark">Tối</button><button type="button" data-v="black">Đen</button><button type="button" data-v="paper">Giấy</button></div></div>' +
      '<button type="button" class="rt-reset" id="rt-reset">Đặt lại mặc định</button>';

    var top = document.createElement('button');
    top.type = 'button'; top.className = 'rt-fab rt-top'; top.id = 'rt-top'; top.hidden = true;
    top.setAttribute('aria-label', 'Lên đầu trang');
    top.innerHTML = '<i class="fa-solid fa-arrow-up"></i><b class="mono" id="rt-pct">0%</b>';

    document.body.appendChild(panel);
    document.body.appendChild(btn);
    document.body.appendChild(top);

    function paintPanel() {
      panel.querySelector('#rt-size').textContent = st.size + '%';
      panel.querySelector('#rt-lh').textContent = (st.lh / 100).toFixed(2).replace(/0$/, '');
      panel.querySelector('#rt-width').textContent = st.width + 'px';
      panel.querySelectorAll('.rt-seg').forEach(function (g) {
        var k = g.getAttribute('data-k');
        g.querySelectorAll('button').forEach(function (b) {
          var on = b.getAttribute('data-v') === st[k];
          b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    }
    function clamp(k, v) {
      var lim = { size: [80, 160], lh: [150, 240], width: [600, 960] }[k];
      return lim ? Math.max(lim[0], Math.min(lim[1], v)) : v;
    }
    function change() { applySettings(); saveSettings(); paintPanel(); if (window.ReaderProgress) ReaderProgress.refresh(); }

    panel.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'rt-reset') { for (var k in DEFAULTS) st[k] = DEFAULTS[k]; change(); return; }
      var key = b.getAttribute('data-k');
      if (key) { st[key] = clamp(key, st[key] + parseInt(b.getAttribute('data-d'), 10)); change(); return; }
      var seg = b.closest('.rt-seg');
      if (seg) { st[seg.getAttribute('data-k')] = b.getAttribute('data-v'); change(); }
    });

    function togglePanel(open) {
      panel.hidden = !open; btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    btn.addEventListener('click', function (e) { e.stopPropagation(); togglePanel(panel.hidden); });
    document.addEventListener('click', function (e) {
      if (!panel.hidden && !panel.contains(e.target) && e.target !== btn && !btn.contains(e.target)) togglePanel(false);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { togglePanel(false); btn.focus(); } });
    paintPanel();

    /* ===== 2/3. Nhớ vị trí + đánh dấu đã đọc + nút lên đầu ===== */
    function pctNow() {
      var total = body.offsetHeight - window.innerHeight;
      if (total <= 0) return 100;
      var r = body.getBoundingClientRect();
      return Math.max(0, Math.min(100, (-r.top / total) * 100));
    }
    function hasContent() { return body.textContent.replace(/\s+/g, ' ').trim().length > 120 && !body.querySelector('.reader-state'); }

    var saveT = 0, marked = false, contentSeen = false;
    function onScroll() {
      if (!contentSeen) return;
      var p = pctNow();
      top.hidden = window.scrollY < 600;
      var pc = document.getElementById('rt-pct'); if (pc) pc.textContent = Math.round(p) + '%';
      if (!isChapter) return;
      clearTimeout(saveT);
      saveT = setTimeout(function () {
        var pp = pctNow();
        if (pp >= 90) { if (!marked) { markRead(sid, chN); marked = true; } setLast(sid, chN, 100); }
        else if (pp > 1) { setLast(sid, chN, Math.round(pp)); lsSet(posKey, { pct: pp, t: Date.now() }); }
      }, 400);
      if (p > 70) prefetchNext();
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    top.addEventListener('click', function () {
      var smooth = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
      window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
    });

    var restored = false;
    function toast(html) {
      var t = document.createElement('div'); t.className = 'rt-toast'; t.innerHTML = html;
      document.body.appendChild(t);
      setTimeout(function () { t.classList.add('out'); setTimeout(function () { t.remove(); }, 400); }, 6000);
      return t;
    }
    function restore() {
      if (restored || !posKey) return; restored = true;
      var saved = lsGet(posKey, null);
      if (!saved || saved.pct < 3 || saved.pct > 92) return;
      if (location.hash) return;                         // đang trỏ tới neo cụ thể
      var total = body.offsetHeight - window.innerHeight;
      if (total <= 0) return;
      var y = body.getBoundingClientRect().top + window.scrollY + total * (saved.pct / 100);
      window.scrollTo(0, y);
      var t = toast('<i class="fa-solid fa-bookmark"></i> Tiếp tục từ chỗ bạn đã đọc (' + Math.round(saved.pct) + '%) <button type="button">Đọc từ đầu</button>');
      t.querySelector('button').addEventListener('click', function () {
        window.scrollTo(0, 0); lsSet(posKey, { pct: 0, t: Date.now() }); t.remove();
      });
    }

    function onContent() {
      if (contentSeen) return;
      if (!hasContent()) return;
      contentSeen = true; btn.hidden = false;
      // đợi layout (ảnh/font) ổn định một nhịp rồi mới khôi phục vị trí
      requestAnimationFrame(function () { setTimeout(function () { restore(); onScroll(); }, 60); });
      if (mo) mo.disconnect();
    }
    var mo = null;
    if (hasContent()) onContent();
    else {
      mo = new MutationObserver(onContent);
      mo.observe(body, { childList: true, subtree: true, characterData: true });
      window.addEventListener('load', onContent);   // chương tĩnh nạp chậm
    }

    /* ===== 4. Phím tắt ===== */
    function navLink(which) {
      return document.querySelector('[data-nav="' + which + '"]') ||
        document.getElementById(which === 'prev' ? 'nav-prev' : 'nav-next');
    }
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      var tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (!panel.hidden) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var a = navLink(e.key === 'ArrowLeft' ? 'prev' : 'next');
        if (a && a.getAttribute('href') && !a.classList.contains('disabled')) { location.href = a.getAttribute('href'); }
      } else if (e.key === 'j' || e.key === 'J') {
        window.scrollBy({ top: window.innerHeight * 0.8, behavior: 'smooth' });
      } else if (e.key === 'k' || e.key === 'K') {
        window.scrollBy({ top: -window.innerHeight * 0.8, behavior: 'smooth' });
      }
    });

    /* ===== 5. Ẩn thanh menu khi cuộn xuống ===== */
    var hdr = document.querySelector('body > header');
    if (hdr) {
      var lastY = window.scrollY, hideTick = false;
      window.addEventListener('scroll', function () {
        if (hideTick) return; hideTick = true;
        requestAnimationFrame(function () {
          hideTick = false;
          var y = window.scrollY, dy = y - lastY;
          if (Math.abs(dy) < 8) return;
          var menuOpen = document.getElementById('navMenu') && document.getElementById('navMenu').classList.contains('open');
          hdr.classList.toggle('rt-hide', dy > 0 && y > 240 && !menuOpen);
          lastY = y;
        });
      }, { passive: true });
    }

    /* ===== 7. Nạp trước chương kế tiếp ===== */
    var prefetched = false;
    function prefetchNext() {
      if (prefetched) return;
      var a = navLink('next');
      var href = a && a.getAttribute('href');
      if (!href || a.classList.contains('disabled')) return;
      prefetched = true;
      var l = document.createElement('link'); l.rel = 'prefetch'; l.href = href; document.head.appendChild(l);
    }
  });
})();
