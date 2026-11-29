/* ============================================================
   THANH TIẾN TRÌNH ĐỌC (read-progress bar)
   Dùng chung cho mọi trang đọc (id="read-progress" + id="story-body").

   - Chặn chia cho 0 / giá trị âm khi bài ngắn hơn màn hình.
   - Cập nhật ngay khi tải trang (trình duyệt có thể khôi phục vị trí cuộn).
   - Throttle bằng requestAnimationFrame, listener scroll dạng passive.
   - Tìm phần tử ở mỗi lần cập nhật + có ReaderProgress.refresh(), vì các
     trang đọc động (read.html, blog.html) đổ nội dung vào #story-body SAU
     khi tải xong dữ liệu.
   ============================================================ */
(function () {
  var ticking = false;

  function updateProgress() {
    ticking = false;
    var bar = document.getElementById('read-progress');
    var body = document.getElementById('story-body');
    if (!bar || !body) return;

    var rect = body.getBoundingClientRect();
    var total = body.offsetHeight - window.innerHeight;

    if (total <= 0) { bar.style.width = '100%'; return; }

    var scrolled = Math.max(0, -rect.top);
    var pct = Math.max(0, Math.min(100, (scrolled / total) * 100));
    bar.style.width = pct + '%';
  }

  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(updateProgress); }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  document.addEventListener('DOMContentLoaded', updateProgress);
  updateProgress();

  window.ReaderProgress = { refresh: onScroll };
})();
