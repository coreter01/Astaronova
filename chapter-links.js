/* ============================================================
   Nối các chương viết tay (iron-outlaws-chuong-1.html, ...) với dữ liệu
   chung: tự đặt link "Chương trước / Chương tiếp" theo data/content.json
   (kể cả chương mới đăng từ admin) và hiện đúng tag của truyện.

   Cần trên <body>:  data-story="iron-outlaws" data-chapter="2"
   và trên 2 link điều hướng: data-nav="prev" / data-nav="next".
   Nếu không tải được dữ liệu (mở file trực tiếp), trang vẫn dùng link tĩnh.
   ============================================================ */
(function () {
  var sid = document.body.getAttribute('data-story');
  var n = parseInt(document.body.getAttribute('data-chapter'), 10);
  if (!sid || !n || !window.Site) return;

  function setNav(which, story, ch) {
    var a = document.querySelector('[data-nav="' + which + '"]');
    if (!a) return;
    if (ch) { a.setAttribute('href', Site.chapterUrl(story, ch)); a.classList.remove('disabled'); }
    else { a.removeAttribute('href'); a.classList.add('disabled'); }
  }

  function bindSelect() {
    var sel = document.querySelector('.chapter-select');
    if (sel) sel.addEventListener('change', function () { location.href = sel.value; });
  }

  Site.load().then(function (data) {
    var story = data.stories.filter(function (s) { return s.id === sid; })[0];
    if (!story) return;
    var chs = Site.sortedChapters(story);
    var i = -1;
    chs.forEach(function (c, idx) { if (c.n === n) i = idx; });
    if (i < 0) return;

    setNav('prev', story, i > 0 ? chs[i - 1] : null);
    setNav('next', story, i < chs.length - 1 ? chs[i + 1] : null);

    // Menu chọn chương thay cho nút "Danh sách truyện" + breadcrumb có link về trang truyện
    var mid = document.querySelector('.chapter-nav .back-to-list');
    if (mid) { mid.outerHTML = Site.chapterSelect(story, n); bindSelect(); }
    var cur = document.querySelector('.breadcrumb .current');
    if (cur) {
      cur.insertAdjacentHTML('beforebegin', '<a href="' + Site.esc(Site.storyUrl(story)) + '">' + Site.esc(story.title) + '</a><i class="fa-solid fa-chevron-right"></i>');
      cur.textContent = 'Chương ' + Site.roman(n);
    }

    var g = document.querySelector('.story-meta-bar .genre-tag');
    if (g && story.tags.length) g.outerHTML = Site.genreChips(story, data, 3);
  }).catch(function () { /* giữ link tĩnh */ });
})();
