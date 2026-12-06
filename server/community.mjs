/* community.mjs — tài khoản độc giả (đăng nhập bằng Discord), hồ sơ độc giả và bình luận.
   Dữ liệu nằm trong PRIVATE_DIR/community/ (ngoài thư mục web, không vào git, được sao lưu cùng keys.json):
     users.json     { users: { "<uid>": { id, did, name, avatar, bio, joined, banned } } }
     sessions.json  { "<sha256 của token cookie>": { uid, exp } }
     comments.json  { comments: [ { id, t, uid, text, ts } ] }
   Bật bằng: PUBLIC_URL, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET (xem README). Thiếu 1 trong 3 → tính năng tắt, web chạy như cũ. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const SESSION_DAYS = 30;
const MAX_COMMENT = 1500, MAX_BIO = 300, MAX_PER_TARGET = 5000;

export function createCommunity(deps) {
  const { PRIVATE, HttpError, send, readBody, clientIp, readContent, tryAuthor } = deps;
  const PUBLIC_URL = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  const CID = process.env.DISCORD_CLIENT_ID || '', CSECRET = process.env.DISCORD_CLIENT_SECRET || '';
  const DISCORD = String(process.env.DISCORD_BASE || 'https://discord.com').replace(/\/+$/, '');
  const CDN = String(process.env.DISCORD_CDN || 'https://cdn.discordapp.com').replace(/\/+$/, '');
  const enabled = !!(PUBLIC_URL && CID && CSECRET);
  const secure = /^https:/i.test(PUBLIC_URL);
  const DIR = path.join(PRIVATE, 'community');
  const bad = (m) => new HttpError(400, m);

  // ---------- lưu trữ (nạp vào RAM, ghi nguyên tử) ----------
  let db = null, chain = Promise.resolve();
  function load() {
    if (db) return db;
    const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch (e) { return d; } };
    db = { users: (rd('users.json', {}).users) || {}, sessions: rd('sessions.json', {}), comments: (rd('comments.json', {}).comments) || [] };
    return db;
  }
  function save(which) {
    const d = load();
    const files = { users: ['users.json', { users: d.users }], sessions: ['sessions.json', d.sessions], comments: ['comments.json', { comments: d.comments }] };
    chain = chain.then(async () => {
      await fsp.mkdir(DIR, { recursive: true, mode: 0o700 });
      for (const w of [].concat(which)) {
        const [f, obj] = files[w], tmp = path.join(DIR, f + '.tmp');
        await fsp.writeFile(tmp, JSON.stringify(obj), { mode: 0o600 });
        await fsp.rename(tmp, path.join(DIR, f));
      }
    }).catch((e) => console.error('[community]', e.message));
    return chain;
  }
  async function backupTo(dest) {
    if (!enabled) return;
    await chain;
    try { await fsp.cp(DIR, path.join(dest, 'community'), { recursive: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }

  // ---------- giới hạn tốc độ ----------
  const hits = new Map();
  function limit(key, max, ms, msg) {
    const now = Date.now(); let h = hits.get(key);
    if (!h || h.reset < now) h = { n: 0, reset: now + ms };
    h.n++; hits.set(key, h);
    if (h.n > max) throw new HttpError(429, msg || 'Thao tác quá nhanh — thử lại sau ít phút.');
  }
  setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (v.reset < n) hits.delete(k); }, 60 * 1000).unref();

  // ---------- phiên đăng nhập ----------
  function cookies(req) {
    const o = {}; String(req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
    return o;
  }
  const cookieStr = (name, val, maxAge) => name + '=' + val + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '');
  function sessionUser(req) {
    const tok = cookies(req).ast_sid; if (!tok || tok.length < 20) return null;
    const d = load(), s = d.sessions[sha256(tok)];
    if (!s) return null;
    if (s.exp < Date.now()) { delete d.sessions[sha256(tok)]; save('sessions'); return null; }
    return d.users[s.uid] || null;
  }
  function csrf(req) {                         // chỉ cho phép yêu cầu ghi từ chính trang web này
    if (req.headers['x-requested-with'] !== 'astaronova') throw new HttpError(403, 'Yêu cầu không hợp lệ.');
    const o = req.headers.origin;
    if (o && PUBLIC_URL && o !== PUBLIC_URL && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) throw new HttpError(403, 'Yêu cầu từ nguồn lạ.');
  }
  const pubUser = (u) => u && { id: u.id, name: u.name, avatar: u.avatar || '', bio: u.bio || '', joined: u.joined };
  const safeNext = (n) => (typeof n === 'string' && /^\/[A-Za-z0-9_\-./?=&%#:+~]*$/.test(n) && !n.startsWith('//') && !n.includes('..') && !n.startsWith('/api')) ? n : '/';
  const states = new Map();

  // ---------- đích bình luận ----------
  // ch:<truyện>:<số chương> | post:<slug> | mp:<id modpack>  →  { author } nếu tồn tại
  async function targetInfo(t) {
    const m = /^(ch|post|mp):([a-z0-9][a-z0-9-]{0,59})(?::(\d{1,5}))?$/.exec(String(t || ''));
    if (!m || (m[1] === 'ch') !== (m[3] !== undefined)) throw bad('Nơi bình luận không hợp lệ.');
    const c = JSON.parse((await readContent()).text);
    if (m[1] === 'ch') { const s = (c.stories || []).find((x) => x.id === m[2]); if (!s || !(s.chapters || []).some((x) => x.n === +m[3])) throw new HttpError(404, 'Không có chương này.'); return { author: s.author || '' }; }
    if (m[1] === 'post') { const p = (c.posts || []).find((x) => x.slug === m[2]); if (!p) throw new HttpError(404, 'Không có bài này.'); return { author: p.author || '' }; }
    const mp = (c.modpacks || []).find((x) => x.id === m[2]); if (!mp) throw new HttpError(404, 'Không có modpack này.'); return { author: mp.author || '' };
  }
  async function authorOf(t) { try { return (await targetInfo(t)).author; } catch (e) { return ''; } }
  const pubComment = (c, d) => { const u = d.users[c.uid]; return { id: c.id, t: c.t, text: c.text, ts: c.ts, user: u ? { id: u.id, name: u.name, avatar: u.avatar || '' } : { id: '', name: 'Đã xóa tài khoản', avatar: '' } }; };
  async function json(req, max) { try { return JSON.parse(await readBody(req, max || 8192)); } catch (e) { if (e instanceof HttpError) throw e; throw bad('JSON không hợp lệ.'); } }

  // ---------- đường dẫn ----------
  // Trả về true nếu đã xử lý (route thuộc cộng đồng), false nếu không phải của module này.
  async function handle(req, res, url, route) {
    const mine = route === '/auth/config' || route.startsWith('/auth/') || route.startsWith('/reader') || route.startsWith('/comments') || route.startsWith('/mod/');
    if (!mine) return false;
    if (route === '/auth/config') { send(res, 200, { enabled }); return true; }
    if (!enabled) throw new HttpError(404, 'Tính năng tài khoản độc giả chưa được bật trên máy chủ này.');
    const ip = clientIp(req), d = load();

    // ---- Discord OAuth
    if (route === '/auth/discord/login' && req.method === 'GET') {
      limit('login:' + ip, 30, 10 * 60 * 1000);
      const st = crypto.randomBytes(16).toString('hex');
      states.set(st, { next: safeNext(url.searchParams.get('next')), exp: Date.now() + 10 * 60 * 1000 });
      if (states.size > 2000) for (const [k, v] of states) if (v.exp < Date.now()) states.delete(k);
      const q = new URLSearchParams({ client_id: CID, redirect_uri: PUBLIC_URL + '/api/auth/discord/callback', response_type: 'code', scope: 'identify', state: st, prompt: 'none' });
      res.writeHead(302, { Location: DISCORD + '/oauth2/authorize?' + q, 'Set-Cookie': cookieStr('ast_st', st, 600), 'Cache-Control': 'no-store' }); res.end(); return true;
    }
    if (route === '/auth/discord/callback' && req.method === 'GET') {
      limit('cb:' + ip, 30, 10 * 60 * 1000);
      const st = url.searchParams.get('state') || '', rec = states.get(st); states.delete(st);
      const back = (next, flag) => { res.writeHead(302, { Location: next + (next.includes('?') ? '&' : '?') + 'login=' + flag, 'Cache-Control': 'no-store' }); res.end(); return true; };
      if (!rec || rec.exp < Date.now() || cookies(req).ast_st !== st) return back('/', 'err');
      const code = url.searchParams.get('code');
      if (!code) return back(rec.next, 'cancel');
      let prof;
      try {
        const tr = await fetch(DISCORD + '/api/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000),
          body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: PUBLIC_URL + '/api/auth/discord/callback', client_id: CID, client_secret: CSECRET }) });
        if (!tr.ok) throw new Error('token ' + tr.status);
        const tok = (await tr.json()).access_token;
        const ur = await fetch(DISCORD + '/api/users/@me', { headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(10000) });
        if (!ur.ok) throw new Error('user ' + ur.status);
        prof = await ur.json();
        if (!prof || !/^\d{5,25}$/.test(String(prof.id))) throw new Error('hồ sơ Discord lạ');
      } catch (e) { console.error('[discord]', e.message); return back(rec.next, 'err'); }
      const did = String(prof.id), name = String(prof.global_name || prof.username || 'Độc giả').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || 'Độc giả';
      const avatar = prof.avatar && /^[a-z0-9_]{1,64}$/i.test(String(prof.avatar)) ? CDN + '/avatars/' + did + '/' + prof.avatar + '.png?size=128' : '';
      let u = Object.values(d.users).find((x) => x.did === did);
      if (!u) { u = { id: 'u' + crypto.randomBytes(5).toString('hex'), did, name, avatar, bio: '', joined: new Date().toISOString(), banned: false }; d.users[u.id] = u; } else { u.name = name; u.avatar = avatar; }
      const token = crypto.randomBytes(32).toString('base64url');
      d.sessions[sha256(token)] = { uid: u.id, exp: Date.now() + SESSION_DAYS * 86400000 };
      for (const [k, v] of Object.entries(d.sessions)) if (v.exp < Date.now()) delete d.sessions[k];
      await save(['users', 'sessions']);
      res.writeHead(302, { Location: rec.next, 'Set-Cookie': [cookieStr('ast_sid', token, SESSION_DAYS * 86400), cookieStr('ast_st', '', 0)], 'Cache-Control': 'no-store' }); res.end(); return true;
    }
    if (route === '/auth/logout' && req.method === 'POST') {
      csrf(req); const tok = cookies(req).ast_sid;
      if (tok && d.sessions[sha256(tok)]) { delete d.sessions[sha256(tok)]; await save('sessions'); }
      res.setHeader('Set-Cookie', cookieStr('ast_sid', '', 0)); send(res, 200, { ok: true }); return true;
    }

    // ---- hồ sơ độc giả
    if (route === '/reader/me' && req.method === 'GET') { send(res, 200, { user: pubUser(sessionUser(req)) }); return true; }
    if (route === '/reader/me' && req.method === 'PUT') {
      csrf(req); const u = sessionUser(req); if (!u) throw new HttpError(401, 'Bạn chưa đăng nhập.');
      limit('prof:' + u.id, 20, 10 * 60 * 1000);
      const b = await json(req); if (typeof b.bio !== 'string' || b.bio.length > MAX_BIO) throw bad('Giới thiệu tối đa ' + MAX_BIO + ' ký tự.');
      u.bio = b.bio.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim(); await save('users'); send(res, 200, { user: pubUser(u) }); return true;
    }
    let m;
    if ((m = /^\/readers\/(u[0-9a-f]{10})$/.exec(route)) && req.method === 'GET') {
      const u = d.users[m[1]]; if (!u) throw new HttpError(404, 'Không có thành viên này.');
      const list = d.comments.filter((c) => c.uid === u.id);
      send(res, 200, { user: Object.assign(pubUser(u), { commentCount: list.length }), comments: list.slice(-30).reverse().map((c) => ({ id: c.id, t: c.t, text: c.text, ts: c.ts })) }); return true;
    }

    // ---- bình luận
    if (route === '/comments' && req.method === 'GET') {
      const t = url.searchParams.get('t'); await targetInfo(t);
      const off = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0), lim = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
      const all = d.comments.filter((c) => c.t === t).reverse();
      send(res, 200, { total: all.length, comments: all.slice(off, off + lim).map((c) => pubComment(c, d)) }); return true;
    }
    if (route === '/comments' && req.method === 'POST') {
      csrf(req); const u = sessionUser(req); if (!u) throw new HttpError(401, 'Bạn cần đăng nhập để bình luận.');
      if (u.banned) throw new HttpError(403, 'Tài khoản của bạn đã bị cấm bình luận.');
      const b = await json(req, 16384); await targetInfo(b.t);
      let text = typeof b.text === 'string' ? b.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim() : '';
      if (!text) throw bad('Bình luận trống.'); if (text.length > MAX_COMMENT) throw bad('Bình luận tối đa ' + MAX_COMMENT + ' ký tự.');
      if ((text.match(/https?:\/\//gi) || []).length > 2) throw bad('Bình luận có quá nhiều đường link.');
      limit('c2:' + u.id, 5, 2 * 60 * 1000, 'Bạn bình luận quá nhanh — đợi một chút.'); limit('cd:' + u.id, 60, 86400000, 'Hôm nay bạn đã bình luận quá nhiều.');
      const last = [...d.comments].reverse().find((c) => c.uid === u.id);
      if (last && last.text === text && Date.now() - last.ts < 10 * 60 * 1000) throw bad('Bạn vừa gửi đúng nội dung này.');
      if (d.comments.filter((c) => c.t === b.t).length >= MAX_PER_TARGET) throw bad('Mục này đã đạt giới hạn bình luận.');
      const c = { id: crypto.randomBytes(5).toString('hex'), t: b.t, uid: u.id, text, ts: Date.now() };
      d.comments.push(c); await save('comments'); send(res, 200, { comment: pubComment(c, d) }); return true;
    }
    if ((m = /^\/comments\/([0-9a-f]{10})$/.exec(route)) && req.method === 'DELETE') {
      const c = d.comments.find((x) => x.id === m[1]); if (!c) throw new HttpError(404, 'Không có bình luận này.');
      let allowed = false;
      if (req.headers['x-author-key']) { const me = tryAuthor(req); allowed = !!me && (me.role === 'owner' || (await authorOf(c.t)) === me.id); }
      if (!allowed) { const u = sessionUser(req); if (u) { csrf(req); allowed = c.uid === u.id; } }
      if (!allowed) throw new HttpError(403, 'Bạn không có quyền xóa bình luận này.');
      d.comments = d.comments.filter((x) => x !== c); await save('comments'); send(res, 200, { ok: true }); return true;
    }

    // ---- quản lý (dùng key tác giả): tác giả thấy bình luận dưới bài của mình, chủ web thấy tất cả
    if (route === '/mod/comments' && req.method === 'GET') {
      const me = tryAuthor(req); if (!me) throw new HttpError(401, 'Cần key tác giả.');
      const out = [];
      for (const c of [...d.comments].reverse()) {
        if (out.length >= 100) break;
        if (me.role === 'owner' || (await authorOf(c.t)) === me.id) { const u = d.users[c.uid]; out.push(Object.assign(pubComment(c, d), { banned: !!(u && u.banned) })); }
      }
      send(res, 200, { comments: out }); return true;
    }
    if (route === '/mod/ban' && req.method === 'POST') {
      const me = tryAuthor(req); if (!me || me.role !== 'owner') throw new HttpError(403, 'Chỉ chủ web mới cấm được.');
      const b = await json(req); const u = d.users[String(b.uid || '')]; if (!u) throw new HttpError(404, 'Không có thành viên này.');
      u.banned = !!b.banned;
      if (b.banned && b.purge) d.comments = d.comments.filter((c) => c.uid !== u.id);
      if (b.banned) for (const [k, v] of Object.entries(d.sessions)) if (v.uid === u.id) delete d.sessions[k];
      await save(['users', 'comments', 'sessions']); send(res, 200, { ok: true }); return true;
    }
    throw new HttpError(404, 'Không có đường dẫn này.');
  }
  return { handle, enabled, backupTo };
}
