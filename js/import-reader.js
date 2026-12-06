/* ImportReader — đọc file văn bản (txt, md, docx, odt, rtf, html, pdf, zip) ngay trên trình duyệt
   và tách thành các chương. Không gửi file đi đâu cả: chỉ khi bấm "Đăng" mới gửi văn bản đã chọn. */
(function () {
  'use strict';

  // ---------- giải mã chữ ----------
  function decodeText(buf) {
    var u = new Uint8Array(buf);
    if (u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF) return new TextDecoder('utf-8').decode(u.subarray(3));
    if (u[0] === 0xFF && u[1] === 0xFE) return new TextDecoder('utf-16le').decode(u.subarray(2));
    if (u[0] === 0xFE && u[1] === 0xFF) return new TextDecoder('utf-16be').decode(u.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u); }
    catch (e) { return new TextDecoder('windows-1258').decode(u); }        // file cũ của Windows (Notepad ANSI)
  }

  // ---------- zip tối giản (docx / odt / .zip nhiều chương) ----------
  async function inflateRaw(bytes) {
    var ds = new DecompressionStream('deflate-raw');
    var out = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }
  async function unzip(buf) {
    var u = new Uint8Array(buf), dv = new DataView(buf), i, eocd = -1;
    for (i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Không đọc được file nén (không phải zip hợp lệ).');
    var count = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true), files = {};
    if (count > 2000) throw new Error('File nén có quá nhiều mục.');
    for (var k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var flag = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var name = new TextDecoder((flag & 0x800) ? 'utf-8' : 'utf-8').decode(u.subarray(p + 46, p + 46 + nl));
      files[name] = { method: method, csize: csize, usize: usize, off: off };
      p += 46 + nl + el + cl;
    }
    return {
      names: Object.keys(files),
      read: async function (name) {
        var f = files[name]; if (!f) return null;
        if (f.usize > 40 * 1024 * 1024) throw new Error('Mục "' + name + '" quá lớn.');
        var lh = f.off, n2 = dv.getUint16(lh + 26, true), e2 = dv.getUint16(lh + 28, true), start = lh + 30 + n2 + e2;
        var data = u.subarray(start, start + f.csize);
        if (f.method === 0) return data;
        if (f.method === 8) return inflateRaw(data);
        throw new Error('Kiểu nén không hỗ trợ.');
      }
    };
  }

  // ---------- helpers ----------
  function tidy(t) {
    return String(t).replace(/\r\n?/g, '\n').replace(/[ \t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
  }
  function wrapMd(s, mark) {
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); if (!m[2]) return s;
    return m[1] + mark + m[2] + mark + m[3];
  }
  function xml(str) { return new DOMParser().parseFromString(str, 'application/xml'); }

  // ---------- docx ----------
  async function fromDocx(buf) {
    var z = await unzip(buf), raw = await z.read('word/document.xml');
    if (!raw) throw new Error('File .docx không có nội dung.');
    var doc = xml(new TextDecoder().decode(raw)), W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    var paras = doc.getElementsByTagNameNS(W, 'p'), out = [];
    for (var i = 0; i < paras.length; i++) {
      var p = paras[i], style = '', ps = p.getElementsByTagNameNS(W, 'pStyle')[0];
      if (ps) style = ps.getAttributeNS(W, 'val') || ps.getAttribute('w:val') || '';
      var line = '', runs = p.getElementsByTagNameNS(W, 'r');
      for (var j = 0; j < runs.length; j++) {
        var r = runs[j], txt = '';
        for (var c = r.firstChild; c; c = c.nextSibling) {
          if (c.localName === 't') txt += c.textContent;
          else if (c.localName === 'tab') txt += ' ';
          else if (c.localName === 'br') txt += '\n';
        }
        if (!txt) continue;
        var rp = r.getElementsByTagNameNS(W, 'rPr')[0];
        function on(tag) { var e = rp && rp.getElementsByTagNameNS(W, tag)[0]; if (!e) return false; var v = e.getAttributeNS(W, 'val') || e.getAttribute('w:val'); return v !== '0' && v !== 'false'; }
        if (rp && on('i') && !/\n/.test(txt)) txt = wrapMd(txt, '*');
        if (rp && on('b') && !/\n/.test(txt)) txt = wrapMd(txt, '**');
        line += txt;
      }
      line = line.replace(/\s+$/, '');
      if (/^(Heading|Tiêu\s?đề|Title)\s*1$|^Title$/i.test(style) && line) line = '## ' + line;
      else if (/^(Heading|Tiêu\s?đề)\s*[23]$/i.test(style) && line) line = '### ' + line;
      out.push(line);
    }
    return tidy(out.join('\n\n').replace(/\n{3,}/g, '\n\n'));
  }
  // ---------- odt ----------
  async function fromOdt(buf) {
    var z = await unzip(buf), raw = await z.read('content.xml');
    if (!raw) throw new Error('File .odt không có nội dung.');
    var doc = xml(new TextDecoder().decode(raw)), out = [];
    function walk(n) {
      var s = '';
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) s += c.nodeValue;
        else if (c.localName === 's') s += ' ';
        else if (c.localName === 'tab') s += ' ';
        else if (c.localName === 'line-break') s += '\n';
        else s += walk(c);
      }
      return s;
    }
    var all = doc.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.localName === 'h') out.push('## ' + walk(e).trim());
      else if (e.localName === 'p' && !(e.parentNode && e.parentNode.localName === 'h')) out.push(walk(e).trim());
    }
    return tidy(out.join('\n\n'));
  }
  // ---------- rtf ----------
  function fromRtf(buf) {
    var s = new TextDecoder('latin1').decode(new Uint8Array(buf)), out = '', i = 0, depth = 0, skip = -1, uc = 1, skipChars = 0;
    var SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|header|footer|footnote|\*)/;
    var cp1258 = new TextDecoder('windows-1258');
    while (i < s.length) {
      var ch = s[i];
      if (ch === '{') { depth++; i++; if (skip < 0 && SKIP.test(s.slice(i, i + 12).replace(/^\\/, ''))) skip = depth; continue; }
      if (ch === '}') { if (depth === skip) skip = -1; depth--; i++; continue; }
      if (ch === '\\') {
        var nx = s[i + 1];
        if (nx === "'") { var hex = s.substr(i + 2, 2); if (skip < 0 && skipChars === 0) out += cp1258.decode(new Uint8Array([parseInt(hex, 16)])); else if (skipChars) skipChars--; i += 4; continue; }
        if (nx === '\\' || nx === '{' || nx === '}') { if (skip < 0) out += nx; i += 2; continue; }
        if (nx === '~') { if (skip < 0) out += ' '; i += 2; continue; }
        var m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i, i + 40));
        if (m) {
          var w = m[1], v = m[2] != null ? parseInt(m[2], 10) : null;
          if (skip < 0) {
            if (w === 'par' || w === 'line') out += '\n';
            else if (w === 'tab') out += ' ';
            else if (w === 'u' && v != null) { out += String.fromCharCode(v < 0 ? v + 65536 : v); skipChars = uc; }
            else if (w === 'uc' && v != null) uc = v;
          }
          i += m[0].length; continue;
        }
        i += 2; continue;
      }
      if (ch === '\n' || ch === '\r') { i++; continue; }
      if (skipChars > 0) { skipChars--; i++; continue; }
      if (skip < 0) out += ch;
      i++;
    }
    return tidy(out.replace(/\n/g, '\n\n'));
  }
  // ---------- html ----------
  function fromHtml(text) {
    var doc = new DOMParser().parseFromString(text, 'text/html'), out = [];
    function inline(n) {
      var s = '';
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) s += c.nodeValue.replace(/\s+/g, ' ');
        else if (c.nodeType === 1) {
          var t = c.localName;
          if (t === 'script' || t === 'style') continue;
          if (t === 'br') s += '\n';
          else if (t === 'b' || t === 'strong') s += wrapMd(inline(c), '**');
          else if (t === 'i' || t === 'em') s += wrapMd(inline(c), '*');
          else s += inline(c);
        }
      }
      return s;
    }
    var root = doc.body || doc.documentElement;
    (function blocks(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var t = c.localName;
        if (t === 'script' || t === 'style' || t === 'head') continue;
        if (/^h[1-2]$/.test(t)) out.push('## ' + inline(c).trim());
        else if (/^h[3-6]$/.test(t)) out.push('### ' + inline(c).trim());
        else if (t === 'p' || t === 'li') out.push(inline(c).trim());
        else if (t === 'blockquote') out.push(inline(c).trim().split('\n').map(function (l) { return '> ' + l; }).join('\n'));
        else if (t === 'hr') out.push('---');
        else if (c.querySelector && c.querySelector('p,h1,h2,h3,h4,li,div')) blocks(c);
        else out.push(inline(c).trim());
      }
    })(root);
    return tidy(out.filter(Boolean).join('\n\n'));
  }
  // ---------- pdf ----------
  var pdfLib = null;
  async function loadPdf() {
    if (pdfLib) return pdfLib;
    var base = new URL('js/vendor/', document.baseURI).href;
    pdfLib = await import(base + 'pdf.min.mjs');
    pdfLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
    return pdfLib;
  }
  async function fromPdf(buf, onProgress) {
    var lib = await loadPdf();
    var pdf = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true }).promise;
    var paras = [], totalChars = 0;
    for (var pn = 1; pn <= pdf.numPages; pn++) {
      if (onProgress) onProgress(pn, pdf.numPages);
      var page = await pdf.getPage(pn), tc = await page.getTextContent();
      var lines = [], cur = null;
      tc.items.forEach(function (it) {
        if (!('str' in it)) return;
        var y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
        if (!cur || Math.abs(cur.y - y) > h * 0.5) { cur = { y: y, h: h, s: '' }; lines.push(cur); }
        cur.s += it.str;
        if (it.hasEOL) cur = null;
      });
      lines = lines.map(function (l) { l.s = l.s.replace(/\s+/g, ' ').trim(); return l; }).filter(function (l) { return l.s; });
      if (lines.length && /^\d{1,4}$/.test(lines[lines.length - 1].s)) lines.pop();     // số trang
      if (lines.length && /^\d{1,4}$/.test(lines[0].s)) lines.shift();
      var gaps = [];
      for (var k = 1; k < lines.length; k++) gaps.push(Math.abs(lines[k - 1].y - lines[k].y));
      gaps.sort(function (a, b) { return a - b; });
      var base = gaps.length ? gaps[Math.floor(gaps.length / 4)] : 0, para = '', maxLen = Math.max.apply(null, lines.map(function (x) { return x.s.length; }).concat([1]));
      for (var q = 0; q < lines.length; q++) {
        var gap = q ? Math.abs(lines[q - 1].y - lines[q].y) : 0;
        var endsSentence = /[.!?…:"”’)\]]$/.test(para);
        if (q && ((base && gap > base * 1.45) || (endsSentence && /^[A-ZÀ-Ỹ"“‘—–-]/.test(lines[q].s) && lines[q - 1].s.length < 0.6 * maxLen))) { paras.push(para); para = ''; }
        para += (para ? ' ' : '') + lines[q].s;
      }
      if (para) paras.push(para);
      lines.forEach(function (l) { totalChars += l.s.length; });
    }
    if (totalChars < 40 * Math.max(1, pdf.numPages) / 4) throw new Error('PDF này là ảnh chụp/scan (không có chữ để đọc). Cần chạy OCR trước rồi lưu lại, hoặc chép chữ ra .txt.');
    // nối đoạn bị ngắt giữa chừng khi sang trang
    var merged = [];
    paras.forEach(function (p) {
      var last = merged[merged.length - 1];
      if (last && !/[.!?…:"”’)\]]$/.test(last) && /^[a-zà-ỹ]/.test(p)) merged[merged.length - 1] = last + ' ' + p; else merged.push(p);
    });
    return tidy(merged.join('\n\n'));
  }

  // ---------- đọc 1 file bất kỳ ----------
  var EXT = /\.(txt|md|markdown|docx|odt|rtf|html?|pdf)$/i;
  async function readOne(name, buf, onProgress) {
    var ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [, ''])[1].toLowerCase(), text;
    if (ext === 'txt' || ext === 'md' || ext === 'markdown') text = tidy(decodeText(buf));
    else if (ext === 'docx') text = await fromDocx(buf);
    else if (ext === 'odt') text = await fromOdt(buf);
    else if (ext === 'rtf') text = fromRtf(buf);
    else if (ext === 'html' || ext === 'htm') text = fromHtml(decodeText(buf));
    else if (ext === 'pdf') text = await fromPdf(buf, onProgress);
    else if (ext === 'doc') throw new Error('Định dạng .doc cũ chưa đọc được — mở bằng Word rồi "Lưu thành" .docx hoặc .txt.');
    else throw new Error('Định dạng ".' + ext + '" chưa hỗ trợ.');
    return text;
  }
  // Trả về [{name, text}] — .zip được bung ra từng file
  async function readFile(file, onProgress) {
    var buf = await file.arrayBuffer(), name = file.name;
    if (/\.zip$/i.test(name)) {
      var z = await unzip(buf), items = [], names = z.names.filter(function (n) { return EXT.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n) && n.slice(-1) !== '/'; });
      names.sort(natural);
      if (!names.length) throw new Error('File .zip không chứa file văn bản nào đọc được.');
      for (var i = 0; i < names.length; i++) {
        var raw = await z.read(names[i]), b = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        try { items.push({ name: names[i].split('/').pop(), text: await readOne(names[i], b, onProgress) }); }
        catch (e) { items.push({ name: names[i].split('/').pop(), error: e.message }); }
      }
      return items;
    }
    return [{ name: name, text: await readOne(name, buf, onProgress) }];
  }
  function natural(a, b) { return String(a).localeCompare(String(b), 'vi', { numeric: true, sensitivity: 'base' }); }

  // ---------- số La Mã ----------
  function romanToInt(s) {
    var m = { I: 1, V: 5, X: 10, L: 50, C: 100 }, t = 0; s = s.toUpperCase();
    for (var i = 0; i < s.length; i++) { var v = m[s[i]], nx = m[s[i + 1]]; if (!v) return 0; t += nx > v ? -v : v; }
    return t;
  }
  // "Chương 12: Tên", "## Chapter IV - Name", "Hồi 3. Tên"
  var HEAD = /^\s*(?:#{1,3}\s*)?(?:\*\*)?\s*(?:chương|chuong|chapter|hồi|hoi|chap)\s+(\d{1,5}|[IVXLC]{1,8})\b\s*(?:[:.\-–—)]\s*)?(.*?)(?:\*\*)?\s*$/i;
  function headInfo(line) {
    var m = HEAD.exec(line); if (!m) return null;
    var n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : romanToInt(m[1]);
    return n > 0 ? { n: n, title: m[2].replace(/^[\s:.\-–—]+/, '').trim() } : null;
  }

  // Tách văn bản thành các chương theo dòng tiêu đề. Trả về [] nếu không thấy dòng "Chương N" nào.
  function splitChapters(text) {
    var lines = text.split('\n'), marks = [];
    lines.forEach(function (l, i) { var h = l.length < 160 && headInfo(l); if (h) marks.push({ i: i, h: h }); });
    if (!marks.length) return { items: [], preface: text };
    var items = [], preface = lines.slice(0, marks[0].i).join('\n').trim();
    marks.forEach(function (m, k) {
      var end = k + 1 < marks.length ? marks[k + 1].i : lines.length;
      items.push({ n: m.h.n, title: m.h.title, text: tidy(lines.slice(m.i + 1, end).join('\n')) });
    });
    return { items: items, preface: preface };
  }
  // 1 file = 1 chương: lấy số từ tên file hoặc dòng đầu, tiêu đề từ dòng đầu / tên file
  function singleChapter(name, text) {
    var lines = text.split('\n'), first = '', fi = 0;
    while (fi < lines.length && !lines[fi].trim()) fi++;
    first = (lines[fi] || '').trim();
    var info = first.length < 160 && headInfo(first), body = text, title = '', n = 0;
    if (info) { n = info.n; title = info.title; body = lines.slice(fi + 1).join('\n'); }
    else if (/^#{1,3}\s+/.test(first)) { title = first.replace(/^#{1,3}\s+/, '').trim(); body = lines.slice(fi + 1).join('\n'); }
    var base = name.replace(/\.[A-Za-z0-9]+$/, '');
    if (!n) { var mm = /(?:chuong|chương|chapter|chap|ch|c|hoi|hồi)?[\s_.-]*0*(\d{1,5})/i.exec(base); if (mm) n = parseInt(mm[1], 10); }
    if (!title) title = base.replace(/(?:chuong|chương|chapter|chap|ch|hoi|hồi)?[\s_.-]*0*\d{1,5}[\s_.:\-–—]*/i, '').replace(/[_]+/g, ' ').trim();
    return { n: n, title: title, text: tidy(body) };
  }

  window.ImportReader = { readFile: readFile, splitChapters: splitChapters, singleChapter: singleChapter, natural: natural, EXT: EXT };
})();
