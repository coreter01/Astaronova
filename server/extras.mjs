/* extras.mjs — nén gzip, thẻ xem trước khi chia sẻ (Open Graph), RSS, báo Discord (webhook) và cảnh báo sự cố. */
import zlib from 'node:zlib';
import fsp from 'node:fs/promises';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const HOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;

export function createExtras({ SITE, readContent, TRUST_PROXY }) {
  const PUBLIC = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  const ANY = process.env.WEBHOOK_ALLOW_ANY === '1';           // chỉ dùng khi test
  const hookOk = (u) => !!u && (HOOK_RE.test(u) || (ANY && /^https?:\/\//.test(u)));
  const HOOK = process.env.DISCORD_WEBHOOK_URL || '', ALERT = process.env.ALERT_WEBHOOK_URL || '';

  // ---------- gzip có nhớ đệm ----------
  const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.svg', '.xml']);
  const cache = new Map(); let cacheBytes = 0;
  const wantsGzip = (req) => /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  async function gzipCached(key, bufFn) {
    const hit = cache.get(key); if (hit) return hit;
    const gz = await new Promise((res, rej) => zlib.gzip(bufFn, { level: 6 }, (e, b) => e ? rej(e) : res(b)));
    if (cacheBytes + gz.length > 64 * 1024 * 1024) { cache.clear(); cacheBytes = 0; }
    cache.set(key, gz); cacheBytes += gz.length; return gz;
  }
  function gzipJson(req, buf) {                                  // JSON của API: nén khi > 2KB
    if (buf.length < 2048 || !req || !wantsGzip(req)) return null;
    return zlib.gzipSync(buf, { level: 5 });
  }

  // ---------- địa chỉ gốc ----------
  function baseUrl(req) {
    if (PUBLIC) return PUBLIC;
    const proto = TRUST_PROXY && req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0].trim() : 'http';
    const host = String(req.headers.host || 'localhost').replace(/[^A-Za-z0-9.:\-\[\]]/g, '');
    return proto + '://' + host;
  }
  const absUrl = (base, u) => !u ? '' : /^https:\/\//i.test(u) ? u : u.startsWith('/') ? base + u : base + '/' + u;

  // ---------- thẻ Open Graph cho trang động ----------
  const OG_PAGES = new Set(['/read.html', '/story.html', '/blog.html', '/modpack.html', '/author.html']);
  async function pageMeta(pathname, params) {
    if (!OG_PAGES.has(pathname)) return null;
    let c; try { c = JSON.parse((await readContent()).text); } catch (e) { return null; }
    if (pathname === '/read.html' || pathname === '/story.html') {
      const s = (c.stories || []).find((x) => x.id === params.get('s')); if (!s) return null;
      if (pathname === '/story.html') return { title: s.title, desc: s.synopsis, image: s.cover, type: 'book' };
      const n = parseInt(params.get('c'), 10), ch = (s.chapters || []).find((x) => x.n === n); if (!ch) return null;
      return { title: s.title + ' — Chương ' + n + ': ' + ch.title, desc: s.synopsis, image: s.cover, type: 'article' };
    }
    if (pathname === '/blog.html') { const p = (c.posts || []).find((x) => x.slug === params.get('p')); return p ? { title: p.title, desc: p.summary || '', image: p.cover, type: 'article' } : null; }
    if (pathname === '/modpack.html') { const m = (c.modpacks || []).find((x) => x.id === params.get('m')); return m ? { title: m.title, desc: m.summary || m.description, image: m.cover, type: 'website' } : null; }
    const id = params.get('a'), pr = (c.profiles || {})[id] || {};
    const any = [].concat(c.posts || [], c.modpacks || [], ...(c.stories || []).map((s) => [s])).find((x) => x.author === id);
    if (!pr.name && !any) return null;
    return { title: (pr.name || any.authorName || id) + ' — Tác giả', desc: pr.bio, image: pr.avatar, type: 'profile' };
  }
  async function injectOg(req, url, html) {
    const m = await pageMeta(url.pathname, url.searchParams); if (!m) return html;
    const base = baseUrl(req), img = absUrl(base, m.image), title = clip(m.title, 120) + ' — Astaronova.BLOG', desc = clip(m.desc, 200) || 'Truyện, blog và modpack Minecraft của Astaronova.';
    const tags = [
      ['property', 'og:site_name', 'Astaronova.BLOG'], ['property', 'og:type', m.type], ['property', 'og:title', title], ['property', 'og:description', desc],
      ['property', 'og:url', base + url.pathname + url.search], ['name', 'description', desc], ['name', 'twitter:card', img ? 'summary_large_image' : 'summary'],
      ['name', 'twitter:title', title], ['name', 'twitter:description', desc]
    ];
    if (img) { tags.push(['property', 'og:image', img], ['name', 'twitter:image', img]); }
    const meta = tags.map((t) => '  <meta ' + t[0] + '="' + t[1] + '" content="' + esc(t[2]) + '" />').join('\n') + '\n';
    return html.replace(/<meta name="description"[^>]*>\s*/i, '').replace('</head>', meta + '</head>');
  }

  // ---------- RSS ----------
  async function rss(req) {
    const c = JSON.parse((await readContent()).text), base = baseUrl(req), items = [];
    (c.stories || []).forEach((s) => (s.chapters || []).forEach((ch) => {
      if (!ch.date) return;
      items.push({ t: s.title + ' — Chương ' + ch.n + ': ' + ch.title, l: ch.url ? absUrl(base, ch.url) : base + '/read.html?s=' + encodeURIComponent(s.id) + '&c=' + ch.n, d: ch.date, a: ch.authorName || s.authorName, s: s.synopsis });
    }));
    (c.posts || []).forEach((p) => items.push({ t: 'Blog: ' + p.title, l: base + '/blog.html?p=' + encodeURIComponent(p.slug), d: p.date, a: p.authorName, s: p.summary }));
    (c.modpacks || []).forEach((m) => items.push({ t: 'Modpack: ' + m.title, l: base + '/modpack.html?m=' + encodeURIComponent(m.id), d: m.date, a: m.authorName, s: m.summary }));
    items.sort((a, b) => new Date(b.d) - new Date(a.d));
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Astaronova.BLOG</title><link>' + esc(base) + '/</link><description>Truyện, blog và modpack mới nhất</description><language>vi</language>' +
      items.filter((i) => !isNaN(new Date(i.d))).slice(0, 30).map((i) => '<item><title>' + esc(i.t) + '</title><link>' + esc(i.l) + '</link><guid isPermaLink="true">' + esc(i.l) + '</guid><pubDate>' + new Date(i.d).toUTCString() + '</pubDate>' +
        (i.a ? '<author>' + esc(i.a) + '</author>' : '') + (i.s ? '<description>' + esc(clip(i.s, 300)) + '</description>' : '') + '</item>').join('') + '</channel></rss>\n';
    return xml;
  }

  // ---------- sitemap.xml (luôn mới theo content.json) ----------
  async function sitemap(req) {
    const c = JSON.parse((await readContent()).text), base = baseUrl(req), rows = [];
    const add = (loc, pri, date) => { const d = date && !isNaN(new Date(date)) ? new Date(date).toISOString().slice(0, 10) : ''; rows.push('<url><loc>' + esc(loc) + '</loc>' + (d ? '<lastmod>' + d + '</lastmod>' : '') + '<priority>' + pri + '</priority></url>'); };
    [['index.html', '1.0'], ['stories.html', '0.9'], ['modpacks.html', '0.9'], ['blog.html', '0.8'], ['contact.html', '0.5'], ['Beta.html', '0.4']].forEach((p) => add(base + '/' + p[0], p[1]));
    (c.stories || []).forEach((s) => {
      add(base + '/story.html?s=' + encodeURIComponent(s.id), '0.8');
      (s.chapters || []).forEach((ch) => add(ch.url ? absUrl(base, ch.url) : base + '/read.html?s=' + encodeURIComponent(s.id) + '&c=' + ch.n, '0.7', ch.date));
    });
    (c.posts || []).forEach((p) => add(base + '/blog.html?p=' + encodeURIComponent(p.slug), '0.6', p.date));
    (c.modpacks || []).forEach((m) => add(base + '/modpack.html?m=' + encodeURIComponent(m.id), '0.6', m.date));
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + rows.join('') + '</urlset>\n';
  }

  // ---------- webhook ----------
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ username: 'Astaronova.BLOG', allowed_mentions: { parse: [] } }, body)), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('webhook ' + r.status);
  }
  // So sánh dữ liệu cũ/mới, báo mục MỚI (chương mới, bài mới, modpack mới, truyện mới). Sửa/ghi đè không báo.
  async function announce(oldD, newD) {
    if (!HOOK) return;
    if (!hookOk(HOOK)) return console.error('[webhook] DISCORD_WEBHOOK_URL không đúng dạng https://discord.com/api/webhooks/…');
    if (!PUBLIC && !ANY) return console.error('[webhook] cần PUBLIC_URL để gắn link vào thông báo.');
    const base = PUBLIC || 'http://localhost', embeds = [];
    const oldS = new Map((oldD.stories || []).map((s) => [s.id, s]));
    for (const s of newD.stories || []) {
      const o = oldS.get(s.id), had = new Set(((o && o.chapters) || []).map((c) => c.n));
      const fresh = (s.chapters || []).filter((c) => !had.has(c.n) && !c.url).sort((a, b) => a.n - b.n);
      if (!o) embeds.push({ title: '📖 Truyện mới: ' + clip(s.title, 200), url: base + '/story.html?s=' + encodeURIComponent(s.id), description: clip(s.synopsis, 300), color: 0xe50000, author: s.authorName ? { name: s.authorName } : undefined, thumbnail: s.cover ? { url: absUrl(base, s.cover) } : undefined });
      if (!fresh.length) continue;
      const one = fresh.length === 1, last = fresh[fresh.length - 1];
      embeds.push({ title: (one ? '📗 Chương mới: ' : '📚 ' + fresh.length + ' chương mới: ') + clip(s.title, 150) + (one ? ' — Chương ' + last.n + ': ' + clip(last.title, 100) : ' (chương ' + fresh[0].n + '–' + last.n + ')'),
        url: base + (one ? '/read.html?s=' + encodeURIComponent(s.id) + '&c=' + last.n : '/story.html?s=' + encodeURIComponent(s.id)), description: clip(s.synopsis, 250), color: 0xe50000,
        author: (last.authorName || s.authorName) ? { name: last.authorName || s.authorName } : undefined, thumbnail: s.cover ? { url: absUrl(base, s.cover) } : undefined });
    }
    const oldP = new Set((oldD.posts || []).map((p) => p.slug));
    for (const p of newD.posts || []) if (!oldP.has(p.slug)) embeds.push({ title: '📝 Bài viết mới: ' + clip(p.title, 200), url: base + '/blog.html?p=' + encodeURIComponent(p.slug), description: clip(p.summary, 300), color: 0x3b82f6, author: p.authorName ? { name: p.authorName } : undefined });
    const oldM = new Set((oldD.modpacks || []).map((m) => m.id));
    for (const m of newD.modpacks || []) if (!oldM.has(m.id)) embeds.push({ title: '🧩 Modpack mới: ' + clip(m.title, 200) + (m.mc ? ' (MC ' + m.mc + ')' : ''), url: base + '/modpack.html?m=' + encodeURIComponent(m.id), description: clip(m.summary, 300), color: 0x22c55e, author: m.authorName ? { name: m.authorName } : undefined, thumbnail: m.cover ? { url: absUrl(base, m.cover) } : undefined });
    for (let i = 0; i < embeds.length; i += 10) await post(HOOK, { embeds: embeds.slice(i, i + 10) });
  }
  // Cảnh báo sự cố vào kênh riêng (ALERT_WEBHOOK_URL); mỗi loại tối đa 1 lần/giờ
  const lastAlert = new Map();
  async function alert(kind, text) {
    if (!ALERT || !hookOk(ALERT)) return;
    const now = Date.now(); if (kind !== 'start' && now - (lastAlert.get(kind) || 0) < 3600 * 1000) return;
    lastAlert.set(kind, now);
    try { await post(ALERT, { content: clip(text, 1800) }); } catch (e) { console.error('[alert]', e.message); }
  }
  return { COMPRESSIBLE, wantsGzip, gzipCached, gzipJson, injectOg, rss, sitemap, announce, alert, hookOk, baseUrl };
}
