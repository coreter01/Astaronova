/* ============================================================
   ast-tickets.js — "vé gacha" + điểm cao nhất của minigame (Beta.html).
   Dùng chung cho Beta.html (kiếm vé) và index.html (tiêu vé quay gacha).
   Tất cả lưu ở localStorage của người chơi, không đụng dữ liệu/key của site.

   Luật kiếm vé (chống cày): chỉ tính khi PHÁ KỶ LỤC cá nhân.
     số vé nhận = floor(kỷ lục mới / STEP) - floor(kỷ lục cũ / STEP)
     T-Rex: 1 vé / 10 điểm  ·  Balloon: 1 vé / 100m  ·  Flappy: 1 vé / 5 ống  ·  2048: 1 vé / 1000 điểm
   Ngoài ra: tặng sẵn 3 vé lần đầu, +1 vé mỗi ngày (đến khi đủ 10), tối đa giữ 10 vé.
   ============================================================ */
(function () {
  var TK = 'ast:tickets', BK = 'ast:best';
  var START = 3, CAP = 10, STEP = { dino: 10, balloon: 100, flappy: 5, g2048: 1000 };

  function get(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function today() { return new Date().toDateString(); }
  function notify() { try { window.dispatchEvent(new CustomEvent('ast:tickets')); } catch (e) {} }

  function load() {
    var t = get(TK, null);
    if (!t || typeof t.n !== 'number') t = { n: START, day: today() };
    else if (t.day !== today()) { t.day = today(); if (t.n < CAP) t.n = Math.min(CAP, t.n + 1); }
    set(TK, t);
    return t;
  }

  window.AstTickets = {
    CAP: CAP,
    step: function (game) { return STEP[game]; },
    count: function () { return load().n; },
    spend: function () {                // trừ 1 vé; false nếu hết
      var t = load(); if (t.n < 1) return false;
      t.n--; set(TK, t); notify(); return true;
    },
    best: function (game) { return (get(BK, {})[game]) || 0; },
    // gọi khi thua. Trả về { newBest, gained, best, full }
    record: function (game, score) {
      var b = get(BK, {}), old = b[game] || 0;
      if (!(score > old)) return { newBest: false, gained: 0, best: old, full: false };
      b[game] = score; set(BK, b);
      var gained = Math.floor(score / STEP[game]) - Math.floor(old / STEP[game]);
      var t = load(), room = Math.max(0, CAP - t.n), add = Math.min(gained, room);
      if (add > 0) { t.n += add; set(TK, t); }
      notify();
      return { newBest: true, gained: add, best: score, full: gained > add };
    }
  };
})();
