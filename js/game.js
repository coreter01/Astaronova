/* ============================================================
   OFFLINE GAME STATION — T-Rex Runner & Hot Air Balloon
   (Beta.html)

   File này trước đây chứa nhầm một đoạn HTML của js-dos/DOOM dán
   lộn vào (không phải code JS, và cũng không trang nào gọi tới
   file này) — đã thay bằng logic 2 minigame thật, tách ra khỏi
   Beta.html cho gọn, kèm vài chỗ tối ưu/so với bản inline cũ:

   1. Tốc độ game trước đây tính theo "số px mỗi frame", nên trên
      màn hình 120Hz/144Hz game sẽ chạy nhanh gấp 2-2.5 lần so với
      màn 60Hz. Giờ tính theo thời gian thực (delta time) nên tốc
      độ ổn định trên mọi loại màn hình.
   2. Việc kiểm tra va chạm của T-Rex trước đây đọc
      getComputedStyle() mỗi frame để lấy vị trí nhân vật đang
      nhảy — việc này ép trình duyệt tính lại layout (forced
      reflow) liên tục, khá tốn trên máy yếu. Giờ tự tính độ cao
      cú nhảy bằng thời gian trôi qua, không cần đọc style nữa.
   3. Tốc độ khởi tạo và tốc độ sau khi reset của Hot Air Balloon
      trước đây lệch nhau (3 so với 4) — giờ thống nhất.
   4. Phím mũi tên của Hot Air Balloon trước đây vẫn di chuyển
      được nhân vật ngay cả khi đã thua (chưa bấm chơi lại) — đã
      chặn lại.
   5. Thêm "touchstart" bên cạnh "click" để phản hồi nhảy/né mượt
      hơn trên điện thoại (đúng với hint "chạm màn hình để nhảy/né"
      đã có sẵn trong Beta.html).
   ============================================================ */
(function () {

  // ==================== CHUYỂN ĐỔI QUA LẠI GIỮA CÁC GAME ====================
  window.switchGame = function (e, gameType) {
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    e.currentTarget.classList.add('active');

    document.querySelectorAll('.game-box').forEach(box => box.classList.remove('active'));
    document.getElementById(`game-${gameType}`).classList.add('active');

    resetDino();
    resetBalloon();
    // báo cho các game thêm sau (Flappy, 2048...) biết tab nào vừa được mở
    window.dispatchEvent(new CustomEvent('ast:gameswitch', { detail: gameType }));
  };

  // Bấm/chạm 1 lần cho cả 2 thao tác "click" và "chạm" mà không bị gọi đúp
  // (touchstart sẽ preventDefault để trình duyệt không bắn thêm "click" ảo sau đó)
  function onTapOrClick(el, handler) {
    el.addEventListener('click', handler);
    el.addEventListener('touchstart', (e) => { e.preventDefault(); handler(e); }, { passive: false });
  }

  // ==================== KỶ LỤC + VÉ GACHA (ast-tickets.js) ====================
  // Thua thì ghi kỷ lục; phá kỷ lục sẽ được thưởng vé gacha. Thiếu ast-tickets.js thì game vẫn chạy bình thường.
  const T = window.AstTickets;
  function paintBest() {
    if (!T) return;
    document.getElementById('dino-best').innerText = T.best('dino');
    document.getElementById('balloon-best').innerText = T.best('balloon');
    const line = document.getElementById('ticket-line');
    if (line) { line.hidden = false; document.getElementById('ticket-n').innerText = T.count(); }
  }
  function endRun(kind, score, noteEl) {
    if (!T) return;
    const r = T.record(kind, score);
    noteEl.textContent = !r.newBest ? '' :
      'KỶ LỤC MỚI: ' + score + (kind === 'balloon' ? 'm' : '') +
      (r.gained ? ' · +' + r.gained + ' vé gacha' : '') + (r.full ? ' (túi vé đã đầy)' : '');
    paintBest();
  }
  window.addEventListener('ast:tickets', paintBest);

  // ==================== LOGIC GAME 1: T-REX RUNNER ====================
  const dPlayer = document.getElementById('dino-player');
  const dObstacle = document.getElementById('dino-obstacle');
  const dScoreText = document.getElementById('dino-score');
  const dOverScreen = document.getElementById('dino-over-text');
  const dContainer = document.getElementById('dino-container');

  const DINO_BASE_SPEED = 300; // px/giây thay vì px/frame, để không phụ thuộc tần số quét màn hình
  const JUMP_DURATION = 450;   // ms, khớp với .jump-anim trong style.css

  let dScore = 0, dIsAlive = true, dSpeed = DINO_BASE_SPEED, dObstacleLeft = 600;
  let dJumping = false, dJumpStart = 0;
  let dinoLoopId, dLastTime = 0;

  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space' && document.getElementById('game-dino').classList.contains('active')) {
      e.preventDefault(); // Tránh bị cuộn trang khi bấm Space chơi game
      dinoJump();
    }
  });

  window.dinoJump = function () {
    if (!dIsAlive) { resetDino(); return; }
    if (!dJumping) {
      dJumping = true;
      dJumpStart = performance.now();
      dPlayer.classList.add('jump-anim');
      setTimeout(() => { dPlayer.classList.remove('jump-anim'); dJumping = false; }, JUMP_DURATION);
    }
  };
  onTapOrClick(dContainer, window.dinoJump);

  function dinoJumpHeight(now) {
    if (!dJumping) return 0;
    // Xấp xỉ đường cong của @keyframes dinoJumpLoop (0 -> 85px -> 0) bằng sin,
    // tính thẳng từ thời gian trôi qua thay vì đọc lại computed style mỗi frame.
    const t = Math.min(1, (now - dJumpStart) / JUMP_DURATION);
    return Math.sin(t * Math.PI) * 85;
  }

  function runDinoGame(now) {
    if (!dIsAlive) return; // dừng hẳn vòng lặp khi thua, resetDino() sẽ khởi động lại

    if (!dLastTime) dLastTime = now;
    const dt = Math.min(0.05, (now - dLastTime) / 1000); // giây, giới hạn tránh "nhảy" khi đổi tab
    dLastTime = now;

    dObstacleLeft -= dSpeed * dt;
    if (dObstacleLeft < -20) {
      dObstacleLeft = dContainer.offsetWidth || 600;
      dScore++;
      dScoreText.innerText = dScore;
      if (dScore % 5 === 0) dSpeed += 42; // tăng dần độ khó, vẫn theo đơn vị px/giây
    }
    dObstacle.style.left = dObstacleLeft + 'px';

    const pBottom = dinoJumpHeight(now);

    if (dObstacleLeft > 50 && dObstacleLeft < 75 && pBottom <= 30) {
      dIsAlive = false;
      dOverScreen.style.display = 'flex';
      endRun('dino', dScore, document.getElementById('dino-over-note'));
    }
    dinoLoopId = requestAnimationFrame(runDinoGame);
  }

  function resetDino() {
    cancelAnimationFrame(dinoLoopId);
    dScore = 0; dSpeed = DINO_BASE_SPEED; dObstacleLeft = dContainer.offsetWidth || 600;
    dIsAlive = true; dJumping = false; dLastTime = 0;
    dPlayer.classList.remove('jump-anim');
    dScoreText.innerText = dScore; dOverScreen.style.display = 'none';
    if (document.getElementById('game-dino').classList.contains('active')) {
      dinoLoopId = requestAnimationFrame(runDinoGame);
    }
  }
  onTapOrClick(dOverScreen, (e) => { e.stopPropagation(); resetDino(); });

  // ==================== LOGIC GAME 2: HOT AIR BALLOON ====================
  const bPlayer = document.getElementById('balloon-player');
  const bObstacle = document.getElementById('balloon-obstacle');
  const bScoreText = document.getElementById('balloon-score');
  const bOverScreen = document.getElementById('balloon-over-text');
  const bContainer = document.getElementById('balloon-container');

  const BALLOON_BASE_SPEED = 180; // px/giây
  const BALLOON_MOVE_STEP = 8;    // % mỗi lần bấm phím

  let bScore = 0, bIsAlive = true, bSpeed = BALLOON_BASE_SPEED, bX = 50;
  let obsTop = -40, obsX = 50;
  let balloonLoopId, bLastTime = 0;

  document.addEventListener('keydown', function (e) {
    if (!bIsAlive) return;
    if (!document.getElementById('game-balloon').classList.contains('active')) return;
    if (e.key === 'ArrowLeft' && bX > 5) bX -= BALLOON_MOVE_STEP;
    if (e.key === 'ArrowRight' && bX < 95) bX += BALLOON_MOVE_STEP;
    bPlayer.style.left = bX + '%';
  });

  function handleBalloonTap(e) {
    if (!bIsAlive) { resetBalloon(); return; }
    const rect = bContainer.getBoundingClientRect();
    const clientX = (e.touches && e.touches[0]) ? e.touches[0].clientX : e.clientX;
    const tapX = clientX - rect.left;
    if (tapX < rect.width / 2 && bX > 10) bX -= 15;
    else if (tapX >= rect.width / 2 && bX < 90) bX += 15;
    bPlayer.style.left = bX + '%';
  }
  onTapOrClick(bContainer, handleBalloonTap);

  function runBalloonGame(now) {
    if (!bIsAlive) return; // dừng hẳn vòng lặp khi thua, resetBalloon() sẽ khởi động lại

    if (!bLastTime) bLastTime = now;
    const dt = Math.min(0.05, (now - bLastTime) / 1000);
    bLastTime = now;

    obsTop += bSpeed * dt;
    if (obsTop > bContainer.offsetHeight) {
      obsTop = -40;
      obsX = Math.floor(Math.random() * 80) + 10;
      bObstacle.style.left = obsX + '%';
      bScore += 10;
      bScoreText.innerText = bScore;
      if (bScore % 50 === 0) bSpeed += 30;
    }
    bObstacle.style.top = obsTop + 'px';

    const pLeftPx = bPlayer.offsetLeft;
    const oLeftPx = bObstacle.offsetLeft;
    const oTopPx = bObstacle.offsetTop;
    const pTopPx = bPlayer.offsetTop;

    if (Math.abs(pLeftPx - oLeftPx) < 25 && Math.abs(pTopPx - oTopPx) < 30) {
      bIsAlive = false;
      bOverScreen.style.display = 'flex';
      endRun('balloon', bScore, document.getElementById('balloon-over-note'));
    }
    balloonLoopId = requestAnimationFrame(runBalloonGame);
  }

  function resetBalloon() {
    cancelAnimationFrame(balloonLoopId);
    bScore = 0; bSpeed = BALLOON_BASE_SPEED; obsTop = -40; bX = 50; bIsAlive = true; bLastTime = 0;
    bPlayer.style.left = '50%';
    bScoreText.innerText = bScore; bOverScreen.style.display = 'none';
    if (document.getElementById('game-balloon').classList.contains('active')) {
      balloonLoopId = requestAnimationFrame(runBalloonGame);
    }
  }
  onTapOrClick(bOverScreen, (e) => { e.stopPropagation(); resetBalloon(); });

  // Khởi động game khủng long trước tiên
  paintBest();
  resetDino();

})();
