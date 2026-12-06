/* Comments — khung bình luận + đăng nhập Discord. Chỉ hoạt động khi chạy trên máy chủ riêng đã bật tính năng;
   trên GitHub Pages (không có /api) khung này tự biến mất. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function api(path, opt) {
    opt = opt || {};
    var h = { 'X-Requested-With': 'astaronova' };
    if (opt.body) h['Content-Type'] = 'application/json';
    return fetch('/api' + path, { method: opt.method || 'GET', headers: h, body: opt.body ? JSON.stringify(opt.body) : undefined, credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || ('Lỗi ' + r.status)); e.status = r.status; throw e; } return j; }); });
  }
  function ago(ts) {
    var s = Math.max(1, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return 'vừa xong';
    if (s < 3600) return Math.round(s / 60) + ' phút trước';
    if (s < 86400) return Math.round(s / 3600) + ' giờ trước';
    if (s < 30 * 86400) return Math.round(s / 86400) + ' ngày trước';
    return new Date(ts).toLocaleDateString('vi-VN');
  }
  function avatar(u, cls) {
    var ini = esc((u.name || '?').trim().charAt(0).toUpperCase() || '?');
    return '<span class="cm-avatar ' + (cls || '') + '">' + (u.avatar ? '<img src="' + esc(u.avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : ini) + '</span>';
  }
  function userLink(u) { return u.id ? '<a class="cm-name" href="reader.html?u=' + encodeURIComponent(u.id) + '">' + esc(u.name) + '</a>' : '<span class="cm-name">' + esc(u.name) + '</span>'; }

  function mount(el, target) {
    if (!el) return;
    api('/auth/config').then(function (c) { if (!c.enabled) throw new Error('off'); return start(el, target); }).catch(function () { el.remove(); });
  }
  async function start(el, target) {
    var me = (await api('/reader/me')).user, offset = 0, PAGE = 50, items = [], total = 0;
    var next = location.pathname.replace(/^\//, '/') + location.search;
    var flag = new URLSearchParams(location.search).get('login');
    el.className = 'comments-box';
    el.innerHTML = '<h2 class="cm-title"><i class="fa-regular fa-comments"></i> Bình luận <span class="cm-count mono" id="cm-count"></span></h2>' +
      (flag === 'err' ? '<p class="cm-note err">Đăng nhập Discord không thành công — thử lại nhé.</p>' : '') +
      '<div id="cm-form"></div><div id="cm-list"></div><div class="btn-row"><button type="button" class="btn-outline small" id="cm-more" hidden>Xem thêm</button></div>';
    var $ = function (id) { return el.querySelector('#' + id); };

    function drawForm() {
      if (!me) {
        $('cm-form').innerHTML = '<div class="cm-login"><p>Đăng nhập để bình luận. Chỉ lấy tên và ảnh đại diện Discord của bạn — không đọc tin nhắn, không có quyền gì khác.</p>' +
          '<a class="btn-red" href="/api/auth/discord/login?next=' + encodeURIComponent(next) + '"><i class="fa-brands fa-discord"></i> Đăng nhập bằng Discord</a></div>';
        return;
      }
      $('cm-form').innerHTML = '<div class="cm-me">' + avatar(me) + '<span>Bạn đang đăng nhập là <a class="cm-name" href="reader.html?u=' + encodeURIComponent(me.id) + '">' + esc(me.name) + '</a></span>' +
        '<button type="button" class="btn-outline small" id="cm-out">Đăng xuất</button></div>' +
        '<textarea id="cm-text" rows="3" maxlength="1500" placeholder="Viết bình luận… (tối đa 1500 ký tự)"></textarea>' +
        '<div class="cm-actions"><span class="mono dim-text" id="cm-len">0/1500</span><button type="button" class="btn-red" id="cm-send"><i class="fa-solid fa-paper-plane"></i> Gửi</button></div><p class="cm-note" id="cm-msg"></p>';
      var ta = $('cm-text');
      ta.addEventListener('input', function () { $('cm-len').textContent = ta.value.length + '/1500'; });
      $('cm-out').addEventListener('click', function () { api('/auth/logout', { method: 'POST' }).then(function () { me = null; drawForm(); drawList(); }); });
      $('cm-send').addEventListener('click', function () {
        var btn = $('cm-send'), msg = $('cm-msg'); msg.textContent = ''; msg.className = 'cm-note';
        if (!ta.value.trim()) return;
        btn.disabled = true;
        api('/comments', { method: 'POST', body: { t: target, text: ta.value } }).then(function (j) { ta.value = ''; $('cm-len').textContent = '0/1500'; items.unshift(j.comment); total++; drawList(); })
          .catch(function (e) { msg.textContent = e.message; msg.className = 'cm-note err'; if (e.status === 401) { me = null; drawForm(); } })
          .then(function () { btn.disabled = false; });
      });
    }
    function drawList() {
      $('cm-count').textContent = total ? '(' + total + ')' : '';
      $('cm-list').innerHTML = items.length ? items.map(function (c) {
        return '<div class="cm-item" data-id="' + esc(c.id) + '">' + avatar(c.user) + '<div class="cm-body"><div class="cm-head">' + userLink(c.user) + ' <span class="cm-time mono">' + esc(ago(c.ts)) + '</span>' +
          (me && c.user.id === me.id ? ' <button type="button" class="cm-del" data-del="' + esc(c.id) + '" title="Xóa bình luận">Xóa</button>' : '') + '</div>' +
          '<div class="cm-text">' + esc(c.text) + '</div></div></div>';
      }).join('') : '<p class="dim-text">Chưa có bình luận nào. Hãy là người đầu tiên!</p>';
      $('cm-more').hidden = items.length >= total;
    }
    function load() {
      return api('/comments?t=' + encodeURIComponent(target) + '&offset=' + offset + '&limit=' + PAGE).then(function (j) { total = j.total; items = items.concat(j.comments); offset = items.length; drawList(); });
    }
    $('cm-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-del]'); if (!b || !confirm('Xóa bình luận này?')) return;
      api('/comments/' + b.getAttribute('data-del'), { method: 'DELETE' }).then(function () { items = items.filter(function (c) { return c.id !== b.getAttribute('data-del'); }); total--; offset = items.length; drawList(); }).catch(function (er) { alert(er.message); });
    });
    $('cm-more').addEventListener('click', load);
    drawForm(); drawList(); load().catch(function () { $('cm-list').innerHTML = '<p class="dim-text">Không tải được bình luận.</p>'; });
  }
  window.Comments = { mount: mount, api: api, ago: ago, esc: esc, avatar: avatar };
})();
