/* ============================================================
   Astaronova server — phục vụ web + cổng đăng bài trên máy chủ riêng.
   Không cần cài thư viện nào (chỉ Node.js 18+).

   Chạy:        node server/server.mjs
   Tạo key:     node server/server.mjs keys create <id> "<Tên>" [owner|author]
   Xem key:     node server/server.mjs keys list
   Thu hồi key: node server/server.mjs keys revoke <kid>
   Nhập key từ Cloudflare:  node server/server.mjs keys import authors.json

   Cấu hình (biến môi trường, tất cả tuỳ chọn):
     PORT=8080            cổng lắng nghe (mặc định 8080)
     HOST=127.0.0.1       chỉ nghe nội bộ (đặt 0.0.0.0 nếu không dùng Tunnel)
     SITE_DIR=<thư mục>   thư mục web (mặc định: thư mục cha của server/)
     PRIVATE_DIR=<thư mục> nơi lưu keys.json (mặc định: ../astaronova-private, NGOÀI thư mục web)
     BACKUP_DIR=<thư mục> nếu đặt: mỗi ngày chép data/ content/ keys.json vào đây (vd ổ HDD)
     GIT=1                mỗi lần đăng tự `git commit` (nếu SITE_DIR là repo git)
     GIT_PUSH=1           sau commit tự `git push` lên GitHub (bản sao lưu ngoài máy)
     TRUST_PROXY=1        tin header của Cloudflare Tunnel / Tailscale để lấy IP người dùng
     MAX_IMAGE_MB=5       ảnh tải lên tối đa (mặc định 5)
     MAX_UPLOAD_MB=300    file modpack tải lên tối đa (mặc định 300)
     AUTHOR_IMAGE_MB=500  hạn mức ảnh mỗi tác giả thường (chủ web không giới hạn)
     MAX_TOTAL_MB=20480   tổng dung lượng uploads/ + downloads/ (mặc định 20GB)
     PUBLIC_URL, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET   bật đăng nhập Discord + bình luận (xem README)
   ============================================================ */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate, HttpError, DL_FILE } from './validate.mjs';
import { createCommunity } from './community.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(process.env.SITE_DIR || path.join(HERE, '..'));
const PRIVATE = path.resolve(process.env.PRIVATE_DIR || path.join(SITE, '..', 'astaronova-private'));
const BACKUP = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : '';
const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '127.0.0.1';
const USE_GIT = process.env.GIT === '1';
const GIT_PUSH = process.env.GIT_PUSH === '1';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const KEYS_FILE = path.join(PRIVATE, 'keys.json');
const MB = 1024 * 1024;
const MAX_IMG = (+process.env.MAX_IMAGE_MB || 5) * MB;
const MAX_UP = (+process.env.MAX_UPLOAD_MB || 300) * MB;
const AUTHOR_IMG_QUOTA = (+process.env.AUTHOR_IMAGE_MB || 500) * MB;
const MAX_TOTAL = (+process.env.MAX_TOTAL_MB || 20480) * MB;
const UPLOADS = path.join(SITE, 'uploads');
const DOWNLOADS = path.join(SITE, 'downloads');
const CONTENT_JSON = path.join(SITE, 'data', 'content.json');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const bad = (m) => new HttpError(400, m);

// ================================================================ Key (tác giả)
// keys.json: { keys: [ { kid, id, name, role, hash, created, lastUsed } ] } — chỉ lưu MÃ BĂM, không lưu key gốc.
let keyCache = { mtime: 0, keys: [] };
function loadKeys() {
  try {
    const st = fs.statSync(KEYS_FILE);
    if (st.mtimeMs !== keyCache.mtime) { keyCache = { mtime: st.mtimeMs, keys: JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')).keys || [] }; }
  } catch (e) { if (e.code === 'ENOENT') keyCache = { mtime: 0, keys: [] }; else throw e; }
  return keyCache.keys;
}
function saveKeys(keys) {
  fs.mkdirSync(PRIVATE, { recursive: true, mode: 0o700 });
  const tmp = KEYS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ keys }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, KEYS_FILE);
  keyCache = { mtime: fs.statSync(KEYS_FILE).mtimeMs, keys };
}
// Tuỳ chọn: trộn thêm 1 khung hình camera (ENTROPY_RTSP_URL) vào bytes ngẫu nhiên của key.
// Luôn trộn cùng crypto.randomBytes của hệ điều hành nên KHÔNG thể yếu hơn mặc định; camera lỗi -> bỏ qua êm.
function grabFrame() {
  const url = process.env.ENTROPY_RTSP_URL;
  if (!url) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve) => {
    const chunks = []; let n = 0, done = false;
    const fin = () => { if (!done) { done = true; clearTimeout(timer); resolve(Buffer.concat(chunks)); } };
    let p; try { p = spawn('ffmpeg', ['-loglevel', 'quiet', '-rtsp_transport', 'tcp', '-i', url, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return resolve(Buffer.alloc(0)); }
    const timer = setTimeout(() => { p.kill('SIGKILL'); p.stdout.destroy(); chunks.length = 0; fin(); }, 4000);
    p.stdout.on('data', (c) => { n += c.length; if (n <= 8 * 1024 * 1024) chunks.push(c); });
    p.on('error', () => { chunks.length = 0; fin(); });
    p.on('close', (code) => { if (code !== 0) chunks.length = 0; fin(); });
  });
}
async function randomKeyBytes(len) {
  const frame = await grabFrame();
  return crypto.createHash('sha512').update(crypto.randomBytes(64)).update(frame).update(String(process.hrtime.bigint())).digest().subarray(0, len);
}
async function newKey(id, name, role) {
  const key = 'ak_' + (await randomKeyBytes(24)).toString('base64url');
  const rec = { kid: crypto.randomBytes(4).toString('hex'), id, name: name || id, role: role === 'owner' ? 'owner' : 'author', hash: sha256(key), created: new Date().toISOString(), lastUsed: null };
  return { key, rec };
}
const ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

// ================================================================ Chống dò key
const fails = new Map();
function clientIp(req) {
  if (TRUST_PROXY) {
    const cf = req.headers['cf-connecting-ip']; if (cf) return String(cf);
    const xf = req.headers['x-forwarded-for']; if (xf) return String(xf).split(',')[0].trim();
  }
  return req.socket.remoteAddress || '?';
}
function checkBlocked(ip) {
  const f = fails.get(ip);
  if (f && f.until > Date.now()) throw new HttpError(429, 'Thử sai quá nhiều lần — đợi vài phút rồi thử lại.');
}
function noteFail(ip) {
  const now = Date.now(); let f = fails.get(ip);
  if (!f || f.reset < now) f = { n: 0, reset: now + 10 * 60 * 1000, until: 0 };
  f.n++; if (f.n >= 10) f.until = now + 10 * 60 * 1000;
  fails.set(ip, f);
}
setInterval(() => { const n = Date.now(); for (const [k, v] of fails) if (v.reset < n && v.until < n) fails.delete(k); }, 60 * 1000).unref();

let dirtyUsed = false;
function authenticate(req) {
  const ip = clientIp(req);
  checkBlocked(ip);
  const key = String(req.headers['x-author-key'] || '').trim();
  const rec = key.length >= 16 ? loadKeys().find(k => k.hash === sha256(key)) : null;
  if (!rec) { noteFail(ip); throw new HttpError(401, key.length < 16 ? 'Key không hợp lệ.' : 'Key sai hoặc đã bị thu hồi.'); }
  rec.lastUsed = new Date().toISOString(); dirtyUsed = true;
  return { id: rec.id, name: rec.name || rec.id, role: rec.role === 'owner' ? 'owner' : 'author', kid: rec.kid };
}
function tryAuthor(req) {                     // như authenticate nhưng trả null khi không có key (dùng cho API công khai)
  if (!String(req.headers['x-author-key'] || '').trim()) return null;
  try { return authenticate(req); } catch (e) { if (e instanceof HttpError && e.status === 429) throw e; return null; }
}
setInterval(() => { if (dirtyUsed) { dirtyUsed = false; try { saveKeys(loadKeys()); } catch (e) { /* bỏ qua */ } } }, 60 * 1000).unref();

// ================================================================ Đọc / ghi nội dung
const contentSha = (text) => sha256(text);
async function readContent() { const text = await fsp.readFile(CONTENT_JSON, 'utf8'); return { text, sha: contentSha(text) }; }

async function writeAtomic(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fsp.writeFile(tmp, text, 'utf8');
  await fsp.rename(tmp, file);
}
const safeJoin = (rel) => {
  const full = path.resolve(SITE, rel);
  if (full !== SITE && !full.startsWith(SITE + path.sep)) throw new HttpError(400, 'Đường dẫn không hợp lệ.');
  return full;
};

let lock = Promise.resolve();                      // mỗi lần ghi chạy lần lượt, không giẫm chân nhau
const exclusive = (fn) => { const run = lock.then(fn, fn); lock = run.catch(() => {}); return run; };

let gitQueue = Promise.resolve();
function git(args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', SITE, '-c', 'user.name=Astaronova Server', '-c', 'user.email=server@localhost', ...args], { timeout: 60000 }, (err, so, se) => {
      const nothing = err && args[0] === 'commit' && /nothing (added )?to commit|no changes added/.test(String(so) + String(se));   // commit trước đã gom luôn thay đổi này
      if (err && !nothing) console.error('[git]', args[0], String(se || so || err.message).trim().slice(0, 300));
      resolve(!err);
    });
  });
}

async function doCommit(me, body) {
  const message = String(body.message || 'Cập nhật nội dung').replace(/[\r\n]+/g, ' ').slice(0, 200);
  const cur = await readContent();
  if (body.baseSha !== cur.sha) throw new HttpError(409, 'Dữ liệu vừa được người khác thay đổi — tải lại rồi thử lại.');
  const oldD = JSON.parse(cur.text);
  const newD = body.data;
  const files = body.files || [];
  validate(me, oldD, newD, files, { uploads: true });
  for (const m of newD.modpacks || []) for (const d of m.downloads || []) {
    if (!d.file) continue;
    let st = null; try { st = await fsp.stat(safeJoin(d.file)); } catch (e) { /* thiếu */ }
    if (!st || !st.isFile()) throw bad('File "' + d.label + '" chưa được tải lên máy chủ — tải lại rồi đăng.');
  }
  const json = JSON.stringify(newD, null, 2) + '\n';
  if (json.length > 1500 * 1024) throw new HttpError(413, 'content.json quá lớn.');

  // chụp lại bản cũ để hoàn tác nếu ghi dở dang
  const undo = [];
  try {
    for (const f of files) {
      const full = safeJoin(f.path);
      let old = null; try { old = await fsp.readFile(full, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      undo.push({ full, old });
      if (f.content === null) { await fsp.rm(full, { force: true }); try { await fsp.rmdir(path.dirname(full)); } catch (e) { /* còn file khác */ } }
      else await writeAtomic(full, f.content);
    }
    undo.push({ full: CONTENT_JSON, old: cur.text });
    await writeAtomic(CONTENT_JSON, json);                       // ghi cuối cùng: có file rồi mới "công bố"
  } catch (e) {
    for (const u of undo.reverse()) { try { if (u.old === null) await fsp.rm(u.full, { force: true }); else await writeAtomic(u.full, u.old); } catch (e2) { /* cố hết sức */ } }
    throw new HttpError(500, 'Ghi file thất bại, đã hoàn tác.');
  }

  if (USE_GIT) {
    gitQueue = gitQueue.then(async () => {            // git chạy lần lượt để không tranh khóa index
      await git(['add', '-A', '--', 'data', 'content']);
      const ok = await git(['commit', '-q', '-m', '[' + me.name + '] ' + message]);
      if (ok && GIT_PUSH) await git(['push', '-q']);
    }).catch(() => {});
  }
  gcModpackFiles(oldD, newD).catch(e => console.error('[gc]', e.message));
  backupSoon();
  return { ok: true, sha: contentSha(json) };
}

// ================================================================ Sao lưu mỗi ngày
let lastBackupDay = '';
let backupTimer = null;
function backupSoon() { if (backupTimer) return; backupTimer = setTimeout(() => { backupTimer = null; backupNow().catch(e => console.error('[backup]', e.message)); }, 2000); backupTimer.unref(); }
async function backupNow() {
  if (!BACKUP) return;
  const day = new Date().toISOString().slice(0, 10);
  const dest = path.join(BACKUP, day);
  await fsp.mkdir(dest, { recursive: true });                   // chép lại mỗi lần đăng trong ngày -> luôn mới nhất của ngày đó
  await fsp.cp(path.join(SITE, 'data'), path.join(dest, 'data'), { recursive: true });
  await fsp.cp(path.join(SITE, 'content'), path.join(dest, 'content'), { recursive: true });
  for (const d of ['uploads', 'downloads']) {              // file lớn không đổi tên -> chỉ chép file còn thiếu, không nhân bản theo ngày
    try { await fsp.cp(path.join(SITE, d), path.join(BACKUP, 'files', d), { recursive: true, force: false, errorOnExist: false, filter: (s) => !s.includes(path.sep + '.tmp') }); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  await community.backupTo(dest);
  try { await fsp.copyFile(KEYS_FILE, path.join(dest, 'keys.json')); await fsp.chmod(path.join(dest, 'keys.json'), 0o600); } catch (e) { /* chưa có key */ }
  if (day !== lastBackupDay) {
    lastBackupDay = day;
    const dirs = (await fsp.readdir(BACKUP)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    for (const d of dirs.slice(0, Math.max(0, dirs.length - 30))) await fsp.rm(path.join(BACKUP, d), { recursive: true, force: true });   // giữ 30 ngày
  }
}

// ================================================================ Tải file lên (ảnh + file modpack)
let activeUploads = 0;
async function dirSize(dir) {
  let n = 0, ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += await dirSize(p);
    else if (e.isFile()) { try { n += (await fsp.stat(p)).size; } catch (e2) { /* bỏ qua */ } }
  }
  return n;
}
function sniffImage(b) {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  const h6 = b.subarray(0, 6).toString('latin1'); if (h6 === 'GIF87a' || h6 === 'GIF89a') return 'gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
function sniffArchive(b, ext) {
  if (ext === 'zip' || ext === 'mrpack' || ext === 'jar') return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);
  if (ext === '7z') return b.length >= 6 && b.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]));
  if (ext === 'rar') return b.subarray(0, 4).toString('latin1') === 'Rar!';
  return false;
}
function safeName(n) {
  n = String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  n = path.basename(n.replace(/\\/g, '/'));
  return n.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(-100).replace(/^[-.]+/, '');
}
async function receiveToTmp(req, max) {
  const len = parseInt(req.headers['content-length'] || '0', 10);
  if (!len) throw new HttpError(411, 'Thiếu Content-Length (file rỗng?).');
  if (len > max) throw new HttpError(413, 'File quá lớn (tối đa ' + Math.round(max / MB) + 'MB).');
  await fsp.mkdir(path.join(UPLOADS, '.tmp'), { recursive: true });
  const tmp = path.join(UPLOADS, '.tmp', crypto.randomBytes(8).toString('hex'));
  const ws = fs.createWriteStream(tmp), hash = crypto.createHash('sha256');
  let n = 0, head = Buffer.alloc(0);
  try {
    await new Promise((resolve, reject) => {
      req.on('data', (c) => {
        n += c.length;
        if (n > max) { reject(new HttpError(413, 'File quá lớn.')); req.destroy(); return; }
        if (head.length < 16) head = Buffer.concat([head, c]).subarray(0, 16);
        hash.update(c);
        if (!ws.write(c)) { req.pause(); ws.once('drain', () => req.resume()); }
      });
      req.on('end', () => ws.end(resolve));
      req.on('error', reject); req.on('aborted', () => reject(new HttpError(400, 'Kết nối bị ngắt giữa chừng.')));
      ws.on('error', reject);
    });
  } catch (e) { ws.destroy(); await fsp.rm(tmp, { force: true }); throw e; }
  if (n !== len) { await fsp.rm(tmp, { force: true }); throw bad('Dữ liệu tải lên không đầy đủ.'); }
  return { tmp, size: n, head, sha: hash.digest('hex') };
}
async function checkSpace(extra) {
  if ((await dirSize(UPLOADS)) + (await dirSize(DOWNLOADS)) + extra > MAX_TOTAL) throw new HttpError(507, 'Máy chủ đã đạt hạn mức dung lượng tải lên.');
  if (fsp.statfs) { try { const s = await fsp.statfs(SITE); if (s.bavail * s.bsize - extra < 2 * 1024 * MB) throw new HttpError(507, 'Ổ đĩa máy chủ sắp đầy.'); } catch (e) { if (e instanceof HttpError) throw e; } }
}
async function handleUpload(req, res, url, me) {
  if (req.method !== 'POST') throw new HttpError(405, 'Dùng POST.');
  if (activeUploads >= 3) throw new HttpError(429, 'Đang có quá nhiều lượt tải lên, thử lại sau ít phút.');
  const kind = url.searchParams.get('kind');
  activeUploads++;
  let up = null;
  try {
    if (kind === 'image') {
      const len = parseInt(req.headers['content-length'] || '0', 10);
      if (me.role !== 'owner' && (await dirSize(path.join(UPLOADS, me.id))) + len > AUTHOR_IMG_QUOTA) throw new HttpError(413, 'Bạn đã dùng hết hạn mức ảnh (' + Math.round(AUTHOR_IMG_QUOTA / MB) + 'MB).');
      await checkSpace(len);
      up = await receiveToTmp(req, MAX_IMG);
      const ext = sniffImage(up.head);
      if (!ext) throw bad('Chỉ nhận ảnh PNG, JPG, GIF hoặc WebP (nội dung file không phải ảnh).');
      const ym = new Date().toISOString().slice(0, 7).replace('-', '');
      const rel = 'uploads/' + me.id + '/' + ym + '-' + up.sha.slice(0, 10) + '.' + ext;
      await fsp.mkdir(path.dirname(safeJoin(rel)), { recursive: true });
      await fsp.rename(up.tmp, safeJoin(rel)); up = null;
      backupSoon();
      return send(res, 200, { url: '/' + rel });
    }
    if (kind === 'file') {
      const id = url.searchParams.get('mp') || '';
      if (!ID_RE.test(id)) throw bad('Mã modpack không hợp lệ (chữ thường không dấu, số, gạch ngang).');
      const name = safeName(url.searchParams.get('name'));
      const ext = (/\.([A-Za-z0-9]+)$/.exec(name) || [])[1];
      if (!ext || !['zip', 'mrpack', 'jar', '7z', 'rar'].includes(ext.toLowerCase())) throw bad('Chỉ nhận file .zip, .mrpack, .jar, .7z, .rar.');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)) throw bad('Tên file không hợp lệ.');
      // quyền: modpack đã có thì phải là của mình; chưa có thì thư mục chờ phải do mình đặt chỗ
      const cur = JSON.parse((await readContent()).text);
      const ex = (cur.modpacks || []).find(m => m.id === id);
      if (ex && me.role !== 'owner' && ex.author !== me.id) throw new HttpError(403, 'Modpack này thuộc người khác.');
      const dir = safeJoin('downloads/' + id), marker = path.join(dir, '.owner');
      let holder = null; try { holder = (await fsp.readFile(marker, 'utf8')).trim(); } catch (e) { /* chưa có */ }
      if (!ex && holder && holder !== me.id && me.role !== 'owner') throw new HttpError(403, 'Mã modpack "' + id + '" đang được người khác dùng.');
      if (!ex && !holder && fs.existsSync(dir)) { /* thư mục cũ do chủ tạo tay */ if (me.role !== 'owner') throw new HttpError(403, 'Mã modpack không dùng được.'); }
      const len = parseInt(req.headers['content-length'] || '0', 10);
      await checkSpace(len);
      up = await receiveToTmp(req, MAX_UP);
      if (!sniffArchive(up.head, ext.toLowerCase())) throw bad('Nội dung file không đúng định dạng .' + ext + '.');
      await fsp.mkdir(dir, { recursive: true });
      if (!holder && !ex) await fsp.writeFile(marker, me.id + '\n');
      const count = (await fsp.readdir(dir)).filter(f => !f.startsWith('.')).length;
      if (count >= 20 && !fs.existsSync(path.join(dir, name))) throw bad('Mỗi modpack tối đa 20 file.');
      const info = { file: 'downloads/' + id + '/' + name, size: up.size, sha256: up.sha };
      await fsp.rename(up.tmp, path.join(dir, name)); up = null;
      backupSoon();
      return send(res, 200, info);
    }
    throw bad('kind phải là image hoặc file.');
  } finally { activeUploads--; if (up) await fsp.rm(up.tmp, { force: true }); }
}

// Dọn file modpack không còn được tham chiếu
async function gcModpackFiles(oldD, newD) {
  const keep = new Set();
  (newD.modpacks || []).forEach(m => (m.downloads || []).forEach(d => d.file && keep.add(d.file)));
  const newIds = new Set((newD.modpacks || []).map(m => m.id));
  for (const m of oldD.modpacks || []) {
    if (!newIds.has(m.id) && DL_FILE.test('downloads/' + m.id + '/x.zip')) { await fsp.rm(safeJoin('downloads/' + m.id), { recursive: true, force: true }); continue; }
    for (const d of m.downloads || []) if (d.file && DL_FILE.test(d.file) && !keep.has(d.file)) await fsp.rm(safeJoin(d.file), { force: true });
  }
}
// Mỗi ngày: xóa file tải lên mà chưa bao giờ được đăng (quá 24 giờ)
async function sweepOrphans() {
  let cur; try { cur = JSON.parse((await readContent()).text); } catch (e) { return; }
  const keep = new Set(); (cur.modpacks || []).forEach(m => (m.downloads || []).forEach(d => d.file && keep.add(d.file)));
  const ids = new Set((cur.modpacks || []).map(m => m.id));
  let dirs = []; try { dirs = await fsp.readdir(DOWNLOADS); } catch (e) { return; }
  const old = (st) => Date.now() - st.mtimeMs > 24 * 3600 * 1000;
  for (const id of dirs) {
    const dir = path.join(DOWNLOADS, id); let files = [];
    try { files = await fsp.readdir(dir); } catch (e) { continue; }
    for (const f of files) {
      if (f.startsWith('.') || keep.has('downloads/' + id + '/' + f)) continue;
      const st = await fsp.stat(path.join(dir, f)); if (old(st)) await fsp.rm(path.join(dir, f), { force: true });
    }
    const left = (await fsp.readdir(dir)).filter(f => !f.startsWith('.'));
    if (!left.length && !ids.has(id)) { const st = await fsp.stat(dir); if (old(st)) await fsp.rm(dir, { recursive: true, force: true }); }
  }
  try { for (const f of await fsp.readdir(path.join(UPLOADS, '.tmp'))) { const st = await fsp.stat(path.join(UPLOADS, '.tmp', f)); if (old(st)) await fsp.rm(path.join(UPLOADS, '.tmp', f), { force: true }); } } catch (e) { /* không có */ }
}

// ================================================================ API
const CH_PATH = /^content\/[a-z0-9][a-z0-9-]{0,59}\/\d{3}\.md$/;
const POST_PATH = /^content\/posts\/[a-z0-9][a-z0-9-]{0,59}\.md$/;

async function readBody(req, max) {
  const chunks = []; let n = 0;
  const timer = setTimeout(() => req.destroy(), 60 * 1000);       // chống gửi chậm giữ kết nối
  try { for await (const c of req) { n += c.length; if (n > max) throw new HttpError(413, 'Yêu cầu quá lớn.'); chunks.push(c); } }
  finally { clearTimeout(timer); }
  return Buffer.concat(chunks).toString('utf8');
}
function requireOwner(me) { if (me.role !== 'owner') throw new HttpError(403, 'Chỉ chủ web mới làm được việc này.'); }

async function api(req, res, url) {
  const route = url.pathname.replace(/^\/api/, '') || '/';
  if (route === '/health') return send(res, 200, { ok: true });
  if (await community.handle(req, res, url, route)) return;
  const me = authenticate(req);

  if (route === '/upload') return await handleUpload(req, res, url, me);
  if (route === '/me' && req.method === 'GET') return send(res, 200, { me: pub(me), server: true });

  if (route === '/content' && req.method === 'GET') {
    const c = await readContent();
    return send(res, 200, { sha: c.sha, data: JSON.parse(c.text), me: pub(me), server: true });
  }

  if (route === '/file' && req.method === 'GET') {
    const p = url.searchParams.get('path') || '';
    if (!CH_PATH.test(p) && !POST_PATH.test(p)) throw bad('Đường dẫn không được phép.');
    try { return sendText(res, await fsp.readFile(safeJoin(p), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') throw new HttpError(404, 'Không thấy file.'); throw e; }
  }

  if (route === '/commit' && req.method === 'POST') {
    let body; try { body = JSON.parse(await readBody(req, 4 * 1024 * 1024)); } catch (e) { if (e instanceof HttpError) throw e; throw bad('JSON không hợp lệ.'); }
    return send(res, 200, await exclusive(() => doCommit(me, body)));
  }

  // ---- Quản lý key (chủ web)
  if (route === '/keys' && req.method === 'GET') {
    requireOwner(me);
    return send(res, 200, { keys: loadKeys().map(k => ({ kid: k.kid, id: k.id, name: k.name, role: k.role, created: k.created, lastUsed: k.lastUsed, current: k.kid === me.kid })) });
  }
  if (route === '/keys' && req.method === 'POST') {
    requireOwner(me);
    let b; try { b = JSON.parse(await readBody(req, 4096)); } catch (e) { throw bad('JSON không hợp lệ.'); }
    const id = String(b.id || '').trim();
    if (!ID_RE.test(id)) throw bad('Mã tác giả chỉ gồm chữ thường không dấu, số, gạch ngang.');
    const name = String(b.name || id).trim().slice(0, 60) || id;
    const { key, rec } = await newKey(id, name, b.role);
    saveKeys(loadKeys().concat([rec]));
    return send(res, 200, { key, kid: rec.kid });
  }
  let m;
  if ((m = /^\/keys\/([0-9a-f]{8})$/.exec(route)) && req.method === 'DELETE') {
    requireOwner(me);
    const keys = loadKeys(), k = keys.find(x => x.kid === m[1]);
    if (!k) throw new HttpError(404, 'Không có key này.');
    if (k.role === 'owner' && keys.filter(x => x.role === 'owner').length <= 1) throw new HttpError(400, 'Không thể thu hồi key chủ web cuối cùng.');
    saveKeys(keys.filter(x => x.kid !== m[1]));
    return send(res, 200, { ok: true });
  }
  throw new HttpError(404, 'Không có đường dẫn này.');
}
const pub = (me) => ({ id: me.id, name: me.name, role: me.role });

function send(res, status, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length });
  res.end(b);
}
function sendText(res, text) {
  const b = Buffer.from(text);
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length });
  res.end(b);
}

// ================================================================ File tĩnh
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.zip': 'application/zip', '.mrpack': 'application/octet-stream', '.jar': 'application/octet-stream', '.7z': 'application/octet-stream', '.rar': 'application/octet-stream'
};
const ARCHIVE_EXT = new Set(['.zip', '.mrpack', '.jar', '.7z', '.rar']);
const HIDDEN_DIRS = new Set(['server', 'worker', 'node_modules', 'astaronova-private']);

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (rel.includes('\0')) { res.writeHead(400); return res.end(); }
  if (rel.endsWith('/')) rel += 'index.html';
  if (rel === '/admin-config.js') {              // máy chủ riêng: admin luôn gọi /api của chính nó, bất kể file trong repo ghi gì
    const b = Buffer.from("window.ADMIN_API = '/api';\n");
    res.writeHead(200, { 'Content-Type': MIME['.js'], 'Content-Length': b.length, 'Cache-Control': 'no-cache' });
    return res.end(req.method === 'HEAD' ? undefined : b);
  }
  const segs = rel.split('/').filter(Boolean);
  if (segs.some(s => s.startsWith('.') || HIDDEN_DIRS.has(s))) return notFound(res);
  const ext = path.extname(rel).toLowerCase();
  if (!MIME[ext]) return notFound(res);
  if (ARCHIVE_EXT.has(ext) && segs[0] !== 'downloads') return notFound(res);     // file nén chỉ phục vụ trong downloads/
  let full;
  try { full = safeJoin('.' + rel); } catch (e) { return notFound(res); }
  let st;
  try { st = await fsp.stat(full); } catch (e) { return notFound(res); }
  if (!st.isFile()) return notFound(res);
  const etag = 'W/"' + st.size + '-' + Math.floor(st.mtimeMs) + '"';
  const volatile = ext === '.html' || ext === '.md' || rel.endsWith('/data/content.json');
  const headers = {
    'Content-Type': MIME[ext], 'Content-Length': st.size, 'ETag': etag, 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': volatile ? 'no-cache' : 'public, max-age=300'
  };
  if (segs[0] === 'downloads') headers['Content-Disposition'] = 'attachment; filename="' + path.basename(full).replace(/[^A-Za-z0-9._-]/g, '_') + '"';
  if (segs[0] === 'downloads' || segs[0] === 'uploads') headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  headers['Accept-Ranges'] = 'bytes';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  let start = 0, end = st.size - 1, status = 200;
  const rg = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (rg && req.method === 'GET') {                       // tải tiếp khi đứt mạng (file modpack lớn)
    if (rg[1] === '' && rg[2] !== '') { start = Math.max(0, st.size - Number(rg[2])); }
    else if (rg[1] !== '') { start = Number(rg[1]); if (rg[2] !== '') end = Math.min(end, Number(rg[2])); }
    if (!(start <= end) || start >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    status = 206; headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size; headers['Content-Length'] = end - start + 1;
  }
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full, { start, end }).on('error', () => res.destroy()).pipe(res);
}
function notFound(res) {
  const b = Buffer.from('<!doctype html><meta charset="utf-8"><title>404</title><body style="font-family:sans-serif;background:#0a0a0a;color:#ddd;text-align:center;padding-top:15vh"><h1>404</h1><p>Không tìm thấy trang.</p><a style="color:#e50000" href="/">Về trang chủ</a>');
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': b.length });
  res.end(b);
}

const community = createCommunity({ PRIVATE, HttpError, send, readBody, clientIp, readContent, tryAuthor });

// ================================================================ Khởi động
function makeServer() {
  const srv = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await api(req, res, url);
      return await serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError) { if (!res.headersSent) return send(res, e.status, { error: e.message }); return res.end(); }
      console.error('[lỗi]', e);
      if (!res.headersSent) return send(res, 500, { error: 'Lỗi máy chủ.' });
      res.end();
    }
  });
  srv.requestTimeout = 30 * 60 * 1000;      // cho phép tải file lớn qua mạng chậm (tối đa 30 phút/yêu cầu)
  srv.headersTimeout = 30 * 1000;
  return srv;
}

async function cli(args) {
  const [cmd, sub, a, b, c] = args;
  if (cmd !== 'keys') return false;
  if (sub === 'create') {
    if (!ID_RE.test(a || '')) { console.log('Dùng: keys create <id> "<Tên>" [owner|author]   (id: chữ thường không dấu, số, gạch ngang)'); process.exit(1); }
    const { key, rec } = await newKey(a, b, c); saveKeys(loadKeys().concat([rec]));
    console.log('Đã tạo key (kid ' + rec.kid + ') cho ' + rec.name + ' [' + rec.role + '].\nKEY — gửi riêng cho người đó, chỉ hiện lần này:\n  ' + key);
  } else if (sub === 'list') {
    const ks = loadKeys(); if (!ks.length) console.log('(chưa có key nào)');
    ks.forEach(k => console.log(k.kid + '  ' + k.role.padEnd(6) + ' ' + k.id + ' — ' + k.name + '  (tạo ' + (k.created || '?').slice(0, 10) + ', dùng lần cuối ' + (k.lastUsed ? k.lastUsed.slice(0, 16).replace('T', ' ') : 'chưa') + ')'));
  } else if (sub === 'revoke') {
    const ks = loadKeys(); if (!ks.some(k => k.kid === a)) { console.log('Không có kid "' + a + '". Xem: keys list'); process.exit(1); }
    saveKeys(ks.filter(k => k.kid !== a)); console.log('Đã thu hồi ' + a + '.');
  } else if (sub === 'import') {
    let j; try { j = JSON.parse(fs.readFileSync(a, 'utf8')); } catch (e) { console.log('Không đọc được file ' + a); process.exit(1); }
    const ks = loadKeys(); let n = 0;
    for (const [hash, v] of Object.entries(j)) {
      if (!/^[0-9a-f]{64}$/.test(hash) || !v || !ID_RE.test(v.id || '') || ks.some(k => k.hash === hash)) continue;
      ks.push({ kid: crypto.randomBytes(4).toString('hex'), id: v.id, name: v.name || v.id, role: v.role === 'owner' ? 'owner' : 'author', hash, created: new Date().toISOString(), lastUsed: null }); n++;
    }
    saveKeys(ks); console.log('Đã nhập ' + n + ' key (key cũ trên Cloudflare dùng tiếp được).');
  } else { console.log('Lệnh: keys create | list | revoke | import'); process.exit(1); }
  return true;
}

export { makeServer };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!(await cli(process.argv.slice(2)))) {
    if (!fs.existsSync(CONTENT_JSON)) { console.error('Không thấy ' + CONTENT_JSON + ' — đặt SITE_DIR đúng thư mục web.'); process.exit(1); }
    if (!loadKeys().length) console.warn('⚠ Chưa có key nào: node server/server.mjs keys create <id> "<Tên>" owner');
    if (USE_GIT && !fs.existsSync(path.join(SITE, '.git'))) console.warn('⚠ GIT=1 nhưng ' + SITE + ' không phải repo git — bỏ qua commit.');
    setTimeout(() => sweepOrphans().catch(() => {}), 60 * 1000).unref(); setInterval(() => sweepOrphans().catch(() => {}), 6 * 3600 * 1000).unref();
    makeServer().listen(PORT, HOST, () => console.log('Astaronova chạy tại http://' + HOST + ':' + PORT + '  (web: ' + SITE + ')'));
    process.on('SIGTERM', () => process.exit(0));
  }
}
