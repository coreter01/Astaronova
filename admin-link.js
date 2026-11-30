/* Lối tắt vào trang đăng bài: bấm nhanh 5 lần vào dòng "© 2026 Astaronova" ở chân trang.
   Chỉ là cho tiện — trang admin vẫn đòi key, người lạ vào được cũng không đăng được gì. */
(function () {
  var el = document.querySelector('.footer-copy');
  if (!el) return;
  var n = 0, t = 0;
  el.addEventListener('click', function () {
    var now = Date.now();
    n = (now - t < 1200) ? n + 1 : 1; t = now;
    if (n >= 5) { n = 0; location.href = 'admin.html'; }
  });
})();
