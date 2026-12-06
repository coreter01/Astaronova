/* ============================================================
   Site — nạp data/content.json và dựng card truyện / tag dùng chung
   cho index.html, stories.html, read.html, blog.html và các chương tĩnh.

   Nội dung (truyện, chương, bài viết, tag) nằm trong data/content.json
   + thư mục content/. admin.html ghi thẳng vào các file này qua GitHub
   API nên không cần tự dán file lên GitHub Pages nữa.
   ============================================================ */
(function () {
  var cache = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function norm(d) {
    d = d || {};
    d.tags = d.tags || [];
    d.tagGroups = d.tagGroups || [];
    d.stories = d.stories || [];
    d.posts = d.posts || [];
    d.modpacks = d.modpacks || [];
    d.profiles = (d.profiles && typeof d.profiles === 'object' && !Array.isArray(d.profiles)) ? d.profiles : {};
    d.modpacks.forEach(function (m) { m.tags = m.tags || []; m.downloads = m.downloads || []; });
    d.stories.forEach(function (s) { s.chapters = s.chapters || []; s.tags = s.tags || []; });
    return d;
  }

  function load(force) {
    if (!cache || force) {
      cache = fetch('data/content.json', { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(norm)
        .catch(function (e) { cache = null; throw e; });
    }
    return cache;
  }

  function roman(n) {
    var map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    var out = '';
    n = parseInt(n, 10) || 0;
    map.forEach(function (p) { while (n >= p[0]) { out += p[1]; n -= p[0]; } });
    return out || String(n);
  }

  function status(s) {
    if (s === 'completed') return { label: 'Hoàn thành', cls: '' };
    if (s === 'hiatus') return { label: 'Tạm ngưng', cls: '' };
    return { label: 'Đang viết', cls: 'ongoing' };
  }

  function sortedChapters(story) {
    return (story.chapters || []).slice().sort(function (a, b) { return a.n - b.n; });
  }

  function storyUrl(story) { return 'story.html?s=' + encodeURIComponent(story.id); }

  // <select> chọn nhanh chương; chọn xong chuyển trang. Mục cuối: về trang truyện.
  function chapterSelect(story, current) {
    var opts = sortedChapters(story).map(function (c) {
      return '<option value="' + esc(chapterUrl(story, c)) + '"' + (c.n === current ? ' selected' : '') + '>Chương ' + roman(c.n) + ' — ' + esc(c.title) + '</option>';
    }).join('');
    return '<select class="chapter-select" aria-label="Chọn chương">' + opts +
      '<option value="' + esc(storyUrl(story)) + '">☰ Trang truyện &amp; danh sách chương</option></select>';
  }

  function chapterUrl(story, ch) {
    return ch.url || ('read.html?s=' + encodeURIComponent(story.id) + '&c=' + ch.n);
  }

  function tagMap(data) {
    var m = {};
    data.tags.forEach(function (t) { m[t.id] = t; });
    return m;
  }

  function tagLabel(data, id) {
    var t = tagMap(data)[id];
    return t ? t.label : id;
  }

  function fmtDate(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function genreChips(story, data, max) {
    var tags = story.tags.slice(0, max || 3);
    return tags.map(function (id) {
      return '<a class="genre-tag" href="stories.html?tag=' + encodeURIComponent(id) + '">' + esc(tagLabel(data, id)) + '</a>';
    }).join(' ');
  }

  function storyCard(story, data) {
    var chs = sortedChapters(story);
    var st = status(story.status);
    var badge = story.badge || (story.tags[0] ? tagLabel(data, story.tags[0]) : '');
    var href = storyUrl(story);
    var count = chs.length + (story.totalChapters ? ' / ' + story.totalChapters : '') + ' chương';

    var cover = story.cover
      ? '<img src="' + esc(story.cover) + '" alt="' + esc(story.title) + '" loading="lazy">'
      : '<div class="cover-placeholder"><i class="fa-solid fa-image"></i><span>ẢNH BÌA</span></div>';

    var shown = story.tags.slice(0, 3).map(function (id) {
      return '<a class="story-tag" href="stories.html?tag=' + encodeURIComponent(id) + '" data-tag="' + esc(id) + '">' + esc(tagLabel(data, id)) + '</a>';
    }).join('');
    var more = story.tags.length > 3 ? '<span class="story-tag more">+' + (story.tags.length - 3) + '</span>' : '';

    return '<article class="story-card" data-id="' + esc(story.id) + '" data-tags="' + esc(story.tags.join(',')) + '"' +
      ' data-href="' + esc(href) + '"' + '>' +
      '<div class="story-cover">' + cover + (badge ? '<span class="genre-badge">' + esc(badge) + '</span>' : '') + '</div>' +
      '<div class="story-body">' +
      '<div class="story-meta"><span class="chapters"><i class="fa-solid fa-bookmark"></i> ' + esc(count) + '</span></div>' +
      '<h3 class="story-title">' + esc(story.title) + '</h3>' +
      '<p class="story-excerpt">' + esc(story.synopsis || '') + '</p>' +
      (shown ? '<div class="story-tags">' + shown + more + '</div>' : '') +
      '<div class="story-footer">' +
      '<a href="' + esc(href) + '" class="read-link">' + (chs.length ? 'Xem truyện' : 'Sắp ra mắt') + ' <i class="fa-solid fa-arrow-right"></i></a>' +
      '<span class="status ' + st.cls + '">' + st.label + '</span>' +
      '</div></div></article>';
  }

  // Bấm vào card truyện / card bài viết (ngoài link/tag bên trong) => mở trang tương ứng
  function bindCardClicks(root) {
    root.addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      var card = e.target.closest('.story-card[data-href], .post-card[data-href]');
      if (card) location.href = card.getAttribute('data-href');
    });
  }

  function postCard(p, data) {
    var tags = (p.tags || []).slice(0, 4).map(function (t) { return '<span class="story-tag">' + esc(t) + '</span>'; }).join('');
    return '<article class="post-card" data-href="blog.html?p=' + encodeURIComponent(p.slug) + '">' +
      '<div class="post-date mono"><i class="fa-regular fa-calendar"></i> ' + esc(fmtDate(p.date)) + (p.authorName ? ' · <i class="fa-solid fa-user-pen"></i> ' + esc(p.authorName) : '') + '</div>' +
      '<h3 class="post-title">' + esc(p.title) + '</h3>' +
      (p.summary ? '<p class="post-summary">' + esc(p.summary) + '</p>' : '') +
      (tags ? '<div class="story-tags">' + tags + '</div>' : '') +
      '<a class="read-link" href="blog.html?p=' + encodeURIComponent(p.slug) + '">Đọc bài <i class="fa-solid fa-arrow-right"></i></a>' +
      '</article>';
  }

  function sortedPosts(data) {
    return data.posts.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }

  var LOADERS = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt', other: 'Khác' };
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n ? n + ' B' : '';
  }
  function modpackUrl(m) { return 'modpack.html?m=' + encodeURIComponent(m.id); }
  function dlHref(d) { return d.file ? d.file : d.url; }
  function sortedModpacks(data) {
    return data.modpacks.slice().sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
  }
  function modpackCard(m) {
    var badges = '';
    if (m.mc) badges += '<span class="badge badge-mc"><i class="fa-solid fa-cube"></i>&nbsp; MC ' + esc(m.mc) + '</span>';
    if (m.loader && LOADERS[m.loader]) badges += '<span class="badge badge-mods"><i class="fa-solid fa-puzzle-piece"></i>&nbsp; ' + esc(LOADERS[m.loader]) + '</span>';
    if (m.version) badges += '<span class="badge badge-new">v' + esc(m.version) + '</span>';
    var first = m.downloads[0];
    var icon = m.cover ? '<img src="' + esc(m.cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<i class="fa-solid fa-cubes"></i>';
    return '<article class="modpack-card" data-modpack="' + esc(m.id) + '">' +
      '<div class="modpack-header"><div class="modpack-icon' + (m.cover ? ' has-img' : '') + '">' + icon + '</div>' +
      '<div class="modpack-info"><div class="label">' + esc(m.authorName || 'ASTARONOVA') + '</div>' +
      '<h3 class="modpack-name"><a href="' + esc(modpackUrl(m)) + '">' + esc(m.title) + '</a></h3>' +
      '<div class="modpack-badges">' + badges + '</div></div></div>' +
      '<p class="modpack-desc">' + esc(m.summary || '') + '</p>' +
      '<div class="modpack-footer"><div class="modpack-stats"><span class="stat"><i class="fa-solid fa-clock"></i> ' + esc(fmtDate(m.date)) + '</span>' +
      (first && first.size ? '<span class="stat"><i class="fa-solid fa-hard-drive"></i> ' + esc(fmtSize(first.size)) + '</span>' : '') + '</div>' +
      '<a href="' + esc(modpackUrl(m)) + '" class="btn-red"><i class="fa-solid fa-download"></i> Chi tiết</a></div></article>';
  }

  function authorUrl(id) { return 'author.html?a=' + encodeURIComponent(id); }
  // Tên tác giả dạng link tới trang hồ sơ (item.author = id tác giả; chưa có -> chỉ chữ)
  function authorLink(item) {
    if (!item || !item.authorName) return '';
    return item.author ? '<a class="author-link" href="' + esc(authorUrl(item.author)) + '">' + esc(item.authorName) + '</a>' : esc(item.authorName);
  }
  window.Site = {
    authorUrl: authorUrl, authorLink: authorLink,
    modpackCard: modpackCard, modpackUrl: modpackUrl, sortedModpacks: sortedModpacks, fmtSize: fmtSize, dlHref: dlHref, loaderLabel: function (l) { return LOADERS[l] || ''; },
    esc: esc, load: load, roman: roman, status: status,
    sortedChapters: sortedChapters, chapterUrl: chapterUrl, storyUrl: storyUrl, chapterSelect: chapterSelect,
    tagMap: tagMap, tagLabel: tagLabel, fmtDate: fmtDate,
    genreChips: genreChips, storyCard: storyCard, postCard: postCard,
    sortedPosts: sortedPosts, bindCardClicks: bindCardClicks
  };
})();
