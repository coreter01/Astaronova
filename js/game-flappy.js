/* ============================================================
   FLAPPY — minigame thứ 3 của Beta.html (canvas, bản gốc tự vẽ)
   - Bấm Space / ↑ / W hoặc chạm màn hình để vỗ cánh, bay qua khe hở giữa các ống.
   - Tốc độ tính theo thời gian thực (dt) như 2 game cũ nên mượt trên mọi màn hình.
   - Phá kỷ lục cá nhân thì nhận vé gacha (luật ở ast-tickets.js).
   - Chỉ chạy vòng lặp khi tab Flappy đang mở (game.js phát sự kiện 'ast:gameswitch').
   ============================================================ */
(function () {
  var box = document.getElementById('game-flappy');
  if (!box) return;
  var cont = document.getElementById('flappy-container'),
      cv = document.getElementById('flappy-canvas'),
      over = document.getElementById('flappy-over-text'),
      note = document.getElementById('flappy-over-note'),
      scoreEl = document.getElementById('flappy-score'),
      bestEl = document.getElementById('flappy-best'),
      ctx = cv.getContext('2d'),
      T = window.AstTickets;

  var W = 320, H = 480, GROUND = 36, BX = 90, R = 12;
  var GRAV = 1500, FLAP = -420, GAP = 140, SPACING = 190, PW = 52, BASE = 130, MAXV = 220;
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  var state = 'ready', y, vy, pipes, score, speed, deadAt = 0, running = false, last = 0;

  function isActive() { return box.classList.contains('active'); }
  function paintBest() { if (bestEl && T) bestEl.textContent = T.best('flappy'); }

  function reset() {
    state = 'ready'; y = H / 2 - 30; vy = 0; pipes = []; score = 0; speed = BASE;
    over.style.display = 'none'; scoreEl.textContent = 0; note.textContent = '';
  }
  function spawn(x) { pipes.push({ x: x, top: 60 + Math.random() * (H - GROUND - GAP - 120), passed: false }); }

  function flap() {
    if (state === 'over') { if (performance.now() - deadAt > 450) reset(); return; }  // chặn bấm dồn làm bắt đầu lại ngay
    if (state === 'ready') { state = 'play'; spawn(W + 60); spawn(W + 60 + SPACING); }
    vy = FLAP;
  }

  function die() {
    state = 'over'; deadAt = performance.now(); over.style.display = 'flex';
    if (T) {
      var r = T.record('flappy', score);
      note.textContent = r.newBest ? 'KỶ LỤC MỚI: ' + score + (r.gained ? ' · +' + r.gained + ' vé gacha' : '') + (r.full ? ' (túi vé đã đầy)' : '') : '';
    }
    paintBest();
  }

  function step(dt) {
    vy += GRAV * dt; y += vy * dt;
    if (y - R < 0) { y = R; vy = 0; }
    pipes.forEach(function (p) { p.x -= speed * dt; });
    if (pipes.length && pipes[0].x + PW < -5) pipes.shift();
    var lp = pipes[pipes.length - 1];
    if (lp && lp.x < W - SPACING + 20) spawn(lp.x + SPACING);
    for (var i = 0; i < pipes.length; i++) {
      var p = pipes[i];
      if (!p.passed && p.x + PW < BX - R) { p.passed = true; score++; scoreEl.textContent = score; speed = Math.min(MAXV, BASE + score * 3); }
      if (BX + R > p.x && BX - R < p.x + PW && (y - R < p.top || y + R > p.top + GAP)) { die(); return; }
    }
    if (y + R > H - GROUND) { y = H - GROUND - R; die(); }
  }

  function draw(now) {
    ctx.fillStyle = '#050505'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,.04)'; ctx.lineWidth = 1;
    for (var gy = 40; gy < H; gy += 40) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }
    pipes.forEach(function (p) {
      ctx.fillStyle = '#140808'; ctx.strokeStyle = '#ff4a4a'; ctx.lineWidth = 2;
      ctx.fillRect(p.x, 0, PW, p.top); ctx.strokeRect(p.x, -2, PW, p.top + 2);
      var by = p.top + GAP;
      ctx.fillRect(p.x, by, PW, H - GROUND - by); ctx.strokeRect(p.x, by, PW, H - GROUND - by + 2);
      ctx.fillStyle = '#ff4a4a'; ctx.fillRect(p.x - 3, p.top - 8, PW + 6, 8); ctx.fillRect(p.x - 3, by, PW + 6, 8);
    });
    ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, H - GROUND, W, GROUND);
    ctx.fillStyle = '#ff4a4a'; ctx.fillRect(0, H - GROUND, W, 2);

    var by2 = state === 'ready' ? y + Math.sin(now / 280) * 6 : y;
    var ang = state === 'ready' ? 0 : Math.max(-0.5, Math.min(0.9, vy / 700));
    ctx.save(); ctx.translate(BX, by2); ctx.rotate(ang);
    ctx.font = '26px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🐦', 0, 1); ctx.restore();

    ctx.fillStyle = '#fff'; ctx.font = '700 34px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    if (state !== 'ready') ctx.fillText(String(score), W / 2, 56);
    else { ctx.font = '14px monospace'; ctx.fillStyle = '#9a9a9a'; ctx.fillText('Chạm / Space để bắt đầu', W / 2, H / 2 + 60); }
  }

  function frame(now) {
    if (!isActive()) { running = false; return; }
    var dt = Math.min(0.05, (now - last) / 1000 || 0); last = now;
    if (state === 'play') step(dt);
    draw(now);
    requestAnimationFrame(frame);
  }
  function start() { if (running) return; running = true; last = performance.now(); requestAnimationFrame(frame); }

  document.addEventListener('keydown', function (e) {
    if (!isActive() || e.repeat) return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); flap(); }
  });
  cont.addEventListener('pointerdown', function () { flap(); });
  window.addEventListener('ast:gameswitch', function (e) { if (e.detail === 'flappy') { reset(); paintBest(); start(); } });
  window.addEventListener('ast:tickets', paintBest);
  reset(); paintBest();
})();
