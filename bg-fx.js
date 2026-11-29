/* ============================================================
   bg-fx.js — vài đốm lửa đỏ bay lên chậm phía sau nội dung.
   Là lớp trang trí nhẹ cho nền (xem khối "NỀN SINH ĐỘNG" trong style.css):
   - ~22 hạt trên điện thoại, ~46 hạt trên máy tính; giới hạn ~30 khung/giây.
   - Dừng khi tab bị ẩn; nếu bật "giảm chuyển động" thì chỉ vẽ 1 khung tĩnh.
   - Canvas nằm sau nội dung (z-index -1) và không bắt chuột.
   ============================================================ */
(function () {
  if (document.getElementById('bg-fx')) return;
  var canvas = document.createElement('canvas');
  canvas.id = 'bg-fx';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);

  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var w = 0, h = 0, parts = [], last = 0, running = false, t0 = performance.now();

  function spawn(anywhere) {
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : h + 12,
      r: 0.6 + Math.random() * 1.5,
      vy: 9 + Math.random() * 20,        // px/giây, bay lên
      vx: (Math.random() - 0.5) * 8,
      a: 0.18 + Math.random() * 0.4,
      ph: Math.random() * 6.28,
      sw: 6 + Math.random() * 12
    };
  }

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    var count = w < 700 ? 22 : 46;
    parts = [];
    for (var i = 0; i < count; i++) parts.push(spawn(true));
    draw(0);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);
    var t = (performance.now() - t0) / 1000;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      p.y -= p.vy * dt;
      p.x += p.vx * dt + Math.sin(t * 0.6 + p.ph) * p.sw * dt * 0.35;
      if (p.y < -12 || p.x < -12 || p.x > w + 12) { parts[i] = p = spawn(false); }
      var fade = Math.min(1, p.y / (h * 0.3));          // mờ dần khi lên cao
      var alpha = p.a * Math.max(0, Math.min(1, fade));
      ctx.fillStyle = 'rgba(229,0,0,' + (alpha * 0.18).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3.2, 0, 6.2832); ctx.fill();   // quầng
      ctx.fillStyle = 'rgba(255,70,50,' + alpha.toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill();         // lõi
    }
  }

  function frame(now) {
    if (!running) return;
    var dt = (now - last) / 1000;
    if (dt >= 0.032) {                                  // ~30fps
      draw(Math.min(dt, 0.1));
      last = now;
    }
    requestAnimationFrame(frame);
  }

  function start() {
    if (running || reduce) return;
    running = true; last = performance.now();
    requestAnimationFrame(frame);
  }
  function stop() { running = false; }

  var rt;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(resize, 200); });
  document.addEventListener('visibilitychange', function () { document.hidden ? stop() : start(); });

  resize();
  start();
})();
