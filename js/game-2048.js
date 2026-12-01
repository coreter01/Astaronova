/* ============================================================
   2048 — minigame thứ 4 của Beta.html (bản gốc tự viết, tông tối + đỏ)
   - Phím mũi tên / WASD, hoặc vuốt trên màn hình để trượt các ô.
   - Hai ô cùng số chạm nhau sẽ gộp; điểm = tổng giá trị các ô vừa gộp.
   - Kỷ lục được ghi khi hết nước đi HOẶC khi bấm "Ván mới" giữa chừng
     (nên chơi dở bỏ ngang cũng không mất điểm cao).
   - Mỗi ô là 1 phần tử DOM giữ nguyên (CSS transition) nên trượt mượt, không vẽ lại cả bàn.
   ============================================================ */
(function () {
  var box = document.getElementById('game-g2048');
  if (!box) return;
  var wrap = document.getElementById('g2048-wrap'),
      grid = document.getElementById('g2048-grid'),
      over = document.getElementById('g2048-over-text'),
      note = document.getElementById('g2048-over-note'),
      scoreEl = document.getElementById('g2048-score'),
      bestEl = document.getElementById('g2048-best'),
      msg = document.getElementById('g2048-msg'),
      T = window.AstTickets;

  var N = 4, SLIDE = 120;
  var tiles = [], score = 0, busy = false, finished = false, recorded = false, won = false, started = false;

  function isActive() { return box.classList.contains('active'); }
  function paintBest() { if (bestEl && T) bestEl.textContent = T.best('g2048'); }

  function cls(t) { return 'g2048-tile v' + Math.min(t.v, 4096) + ' d' + String(t.v).length; }
  function place(t) { t.el.style.setProperty('--r', t.r); t.el.style.setProperty('--c', t.c); }
  function make(r, c, v, extra) {
    var t = { r: r, c: c, v: v, el: document.createElement('div'), dead: false, merged: false, into: null };
    t.el.className = cls(t) + (extra ? ' ' + extra : ''); t.el.textContent = v;
    place(t); grid.appendChild(t.el); tiles.push(t); return t;
  }
  function spawn() {
    var taken = {}; tiles.forEach(function (t) { taken[t.r * N + t.c] = 1; });
    var free = []; for (var i = 0; i < N * N; i++) if (!taken[i]) free.push(i);
    if (!free.length) return;
    var k = free[Math.floor(Math.random() * free.length)];
    make(Math.floor(k / N), k % N, Math.random() < 0.9 ? 2 : 4, 'new');
  }

  // Ghi kỷ lục (một lần cho mỗi ván) và trả về câu thông báo
  function commit() {
    if (recorded || !T || score <= 0) { recorded = true; return ''; }
    recorded = true;
    var r = T.record('g2048', score);
    paintBest();
    return r.newBest ? 'KỶ LỤC MỚI: ' + score + (r.gained ? ' · +' + r.gained + ' vé gacha' : '') + (r.full ? ' (túi vé đã đầy)' : '') : '';
  }

  function newGame() {
    if (started && !finished) { var m = commit(); msg.textContent = m; }  // bỏ ván dở vẫn tính kỷ lục
    else if (!started) msg.textContent = '';
    grid.innerHTML = ''; tiles = []; score = 0; busy = false; finished = false; recorded = false; won = false; started = true;
    over.style.display = 'none'; note.textContent = ''; scoreEl.textContent = 0;
    spawn(); spawn(); paintBest();
  }

  function lineCoord(dir, i, k) {          // ô thứ k tính từ cạnh mà các ô sẽ dồn về
    if (dir === 'left') return [i, k];
    if (dir === 'right') return [i, N - 1 - k];
    if (dir === 'up') return [k, i];
    return [N - 1 - k, i];
  }
  function canMove() {
    if (tiles.length < N * N) return true;
    var m = {}; tiles.forEach(function (t) { m[t.r * N + t.c] = t.v; });
    for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
      var v = m[r * N + c];
      if ((c + 1 < N && m[r * N + c + 1] === v) || (r + 1 < N && m[(r + 1) * N + c] === v)) return true;
    }
    return false;
  }

  function move(dir) {
    if (busy || finished || !started) return;
    var moved = false, gain = 0, i, k;
    tiles.forEach(function (t) { t.merged = false; });
    for (i = 0; i < N; i++) {
      var line = [];
      for (k = 0; k < N; k++) {
        var rc = lineCoord(dir, i, k);
        var t = tiles.filter(function (x) { return x.r === rc[0] && x.c === rc[1] && !x.dead; })[0];
        if (t) line.push(t);
      }
      var out = [];
      line.forEach(function (t) {
        var lt = out[out.length - 1];
        if (lt && !lt.merged && lt.v === t.v) { lt.v *= 2; lt.merged = true; t.dead = true; t.into = lt; gain += lt.v; moved = true; }
        else out.push(t);
      });
      out.forEach(function (t, idx) {
        var p = lineCoord(dir, i, idx);
        if (t.r !== p[0] || t.c !== p[1]) { t.r = p[0]; t.c = p[1]; moved = true; }
      });
    }
    tiles.forEach(function (t) { if (t.dead) { t.r = t.into.r; t.c = t.into.c; } });
    if (!moved) return;
    busy = true;
    tiles.forEach(place);
    setTimeout(function () {
      tiles = tiles.filter(function (t) { if (t.dead) { t.el.remove(); return false; } return true; });
      tiles.forEach(function (t) {
        if (t.merged) { t.el.className = cls(t) + ' pop'; t.el.textContent = t.v; }
        if (t.v >= 2048 && !won) { won = true; msg.textContent = '🎉 Đã đạt 2048! Cứ chơi tiếp để phá kỷ lục.'; }
      });
      score += gain; scoreEl.textContent = score;
      spawn();
      if (!canMove()) {
        finished = true; var m = commit();
        note.textContent = m; over.style.display = 'flex';
      }
      busy = false;
    }, SLIDE);
  }

  var KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down' };
  document.addEventListener('keydown', function (e) {
    if (!isActive() || e.ctrlKey || e.metaKey || e.altKey) return;
    var d = KEYS[e.code]; if (!d) return;
    e.preventDefault(); move(d);
  });

  // vuốt
  var sx = null, sy = null;
  wrap.addEventListener('pointerdown', function (e) { sx = e.clientX; sy = e.clientY; });
  wrap.addEventListener('pointerup', function (e) {
    if (sx === null) return;
    var dx = e.clientX - sx, dy = e.clientY - sy; sx = sy = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  });
  wrap.addEventListener('pointercancel', function () { sx = sy = null; });

  document.getElementById('g2048-new').addEventListener('click', newGame);
  over.addEventListener('click', function (e) { e.stopPropagation(); newGame(); });
  window.addEventListener('ast:gameswitch', function (e) { if (e.detail === 'g2048' && !started) newGame(); });
  window.addEventListener('ast:tickets', paintBest);
  paintBest();
})();
