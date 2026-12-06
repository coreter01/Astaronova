/* Lối vào trang đăng bài: link "Dành cho tác giả" ở chân trang mọi trang (dễ thấy cho người không rành công nghệ).
   Vẫn giữ cách cũ: bấm nhanh 5 lần vào dòng "© 2026 Astaronova". Trang admin luôn đòi key. */
(function () {
  var inner = document.querySelector('.footer-inner');
  if (inner && !inner.querySelector('.footer-admin')) {
    var a = document.createElement('a');
    a.className = 'footer-admin'; a.href = 'admin.html';
    a.innerHTML = '<i class="fa-solid fa-pen-nib"></i> Dành cho tác giả — đăng nhập để đăng bài';
    inner.appendChild(a);
  }
  var el = document.querySelector('.footer-copy');
  if (!el) return;
  var n = 0, t = 0;
  el.addEventListener('click', function () {
    var now = Date.now();
    n = (now - t < 1200) ? n + 1 : 1; t = now;
    if (n >= 5) { n = 0; location.href = 'admin.html'; }
  });
})();
