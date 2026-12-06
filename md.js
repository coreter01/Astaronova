/* ============================================================
   MiniMD — bộ chuyển "văn bản thường" sang HTML, dùng chung cho
   admin.html (xem trước) và read.html / blog.html (hiển thị).

   Luôn ESCAPE HTML trước rồi mới thêm thẻ, nên nội dung dán vào
   không thể chèn <script> hay thuộc tính on*= vào trang.

   Cú pháp (đơn giản, quen tay khi viết truyện):
     (dòng trống)        ngăn cách đoạn văn
     ## Tiêu đề phần     -> tiêu đề phần (I., II., ...) kiểu truyện
     ### Tiêu đề nhỏ     -> tiêu đề nhỏ (dùng cho bài viết)
     ---                 -> dấu ngăn cách  · · ·
     > Lời trích         -> khối trích dẫn; dòng cuối bắt đầu "— " là nguồn
     - mục danh sách     -> danh sách gạch đầu dòng
     **đậm**  *nghiêng*  [chữ](https://link)
     ![mô tả](https://link-ảnh)  -> ảnh (viết riêng 1 dòng; nhận https hoặc /uploads/... do máy chủ lưu)
   ============================================================ */
(function () {
  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Nhận chuỗi ĐÃ escape
  function inline(t) {
    t = t.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      var raw = url.replace(/&amp;/g, '&');
      var ok = /^(https?:|mailto:)/i.test(raw) || raw.indexOf(':') === -1; // chặn javascript:, data:...
      return ok ? '<a href="' + url + '" rel="noopener">' + label + '</a>' : m;
    });
    t = t.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    return t;
  }

  var CITE = /^(—|–|--)\s+/;

  function render(src) {
    var lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [], para = [], quote = [], list = [];

    function flushPara() {
      if (!para.length) return;
      out.push('<p>' + para.map(function (l) { return inline(esc(l)); }).join('<br>') + '</p>');
      para = [];
    }
    function flushList() {
      if (!list.length) return;
      out.push('<ul>' + list.map(function (l) { return '<li>' + inline(esc(l)) + '</li>'; }).join('') + '</ul>');
      list = [];
    }
    function flushQuote() {
      if (!quote.length) return;
      var paras = [], cur = [];
      quote.forEach(function (l) {
        if (l === '') { if (cur.length) { paras.push(cur); cur = []; } } else cur.push(l);
      });
      if (cur.length) paras.push(cur);
      var cite = '';
      var last = paras[paras.length - 1];
      if (last) {
        if (paras.length > 1 && CITE.test(last[0])) {
          cite = last.join(' ').replace(CITE, ''); paras.pop();
        } else if (last.length > 1 && CITE.test(last[last.length - 1])) {
          cite = last.pop().replace(CITE, '');
        }
      }
      out.push('<blockquote class="story-quote">' +
        paras.map(function (p) { return '<p>' + inline(esc(p.join(' '))) + '</p>'; }).join('') +
        (cite ? '<cite>— ' + inline(esc(cite)) + '</cite>' : '') + '</blockquote>');
      quote = [];
    }
    function flushAll() { flushPara(); flushList(); flushQuote(); }

    lines.forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      var m;

      if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); flushList(); quote.push(m[1].trim()); return; }
      if (quote.length) flushQuote();

      if ((m = line.trim().match(/^!\[([^\]\n]*)\]\(((?:https:\/\/|\/uploads\/)[^)\s]+)\)$/)) && m[2].indexOf('..') < 0) {
        flushAll();
        out.push('<figure class="story-figure"><img src="' + esc(m[2]) + '" alt="' + esc(m[1]) + '" loading="lazy" referrerpolicy="no-referrer">' +
          (m[1] ? '<figcaption>' + esc(m[1]) + '</figcaption>' : '') + '</figure>');
        return;
      }
      if (line.trim() === '') { flushPara(); flushList(); return; }
      if (/^(-{3,}|\*{3,}|·\s*·\s*·)$/.test(line.trim())) { flushAll(); out.push('<div class="section-break">· · ·</div>'); return; }
      if ((m = line.match(/^###\s+(.+)$/))) { flushAll(); out.push('<h3 class="sub-heading">' + inline(esc(m[1])) + '</h3>'); return; }
      if ((m = line.match(/^#{1,2}\s+(.+)$/))) { flushAll(); out.push('<h2 class="section-heading">' + inline(esc(m[1])) + '</h2>'); return; }
      if ((m = line.match(/^[-*]\s+(.+)$/))) { flushPara(); list.push(m[1]); return; }

      flushList();
      para.push(line);
    });
    flushAll();
    return out.join('\n');
  }

  function words(src) {
    var t = String(src || '').replace(/[#>*_\-\[\]()]/g, ' ').trim();
    return t ? t.split(/\s+/).length : 0;
  }

  window.MiniMD = { render: render, esc: esc, words: words };
})();
