/* ============================================================
   Astaronova API — cổng đăng bài (Cloudflare Worker)

   Tác giả nhập "key" riêng trong admin.html -> admin gọi Worker này ->
   Worker kiểm tra key + quyền rồi mới ghi lên GitHub bằng token của CHỦ WEB.
   Token GitHub chỉ nằm ở đây (secret), không bao giờ tới trình duyệt.

   Cấu hình trong Cloudflare (Settings → Variables and Secrets):
     GITHUB_TOKEN    (secret) Fine-grained token, repo này, Contents: Read and write
     AUTHORS         (secret) JSON: { "<sha256 của key>": { "id":"minh", "name":"Minh", "role":"author" } }
                              role = "owner" (chủ web, sửa được mọi thứ) hoặc "author"
     OWNER, REPO     (text)   vd coreter01 / Astaronova
     BRANCH          (text)   mặc định main
     ALLOWED_ORIGINS (text)   tuỳ chọn, vd https://coreter01.github.io (nhiều giá trị cách nhau bằng dấu phẩy)

   Quy tắc cho role "author":
     - chỉ ghi vào data/content.json và content/**  (không đụng được code web)
     - chỉ sửa/xóa truyện & bài viết có "author" = chính mình
     - được thêm tag mới, không sửa/xóa tag cũ
   ============================================================ */

const MAX_FILE = 500 * 1024;          // 1 chương tối đa ~500KB
const MAX_JSON = 1500 * 1024;
const MAX_FILES = 60;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
const RESERVED_IDS = ['posts'];
const CH_PATH = /^content\/([a-z0-9][a-z0-9-]{0,59})\/(\d{3})\.md$/;
const POST_PATH = /^content\/posts\/([a-z0-9][a-z0-9-]{0,59})\.md$/;
const KNOWN_KEYS = ['tags', 'tagGroups', 'stories', 'posts', 'modpacks', 'profiles', 'characters'];
const RANKS = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SR', 'SSR'];       // hạng nhân vật gacha, thấp -> cao
const UP_IMG = /^\/uploads\/[a-z0-9][a-z0-9-]{0,59}\/[A-Za-z0-9._-]{1,100}$/;      // ảnh tải lên máy chủ riêng
const DL_FILE = /^downloads\/([a-z0-9][a-z0-9-]{0,59})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
const DL_EXT = /\.(zip|mrpack|jar|7z|rar)$/i;
const LOADERS = ['', 'forge', 'neoforge', 'fabric', 'quilt', 'other'];
function okImg(u, opts) { return isStr(u, 500) && (/^https:\/\/\S+$/i.test(u) || (!!opts.uploads && UP_IMG.test(u))); }

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m);
const deny = (m) => new HttpError(403, m);

function same(a, b) { return JSON.stringify(canon(a)) === JSON.stringify(canon(b)); }
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort().forEach(k => { o[k] = canon(v[k]); }); return o; }
  return v;
}
const pad3 = (n) => String(n).padStart(3, '0');
const isStr = (s, max) => typeof s === 'string' && s.length <= max;

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function b64utf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

// ---------------------------------------------------------------- GitHub
function ghBase(env) { return '/repos/' + encodeURIComponent(env.OWNER) + '/' + encodeURIComponent(env.REPO); }
async function gh(env, path, init, raw) {
  init = init || {};
  const res = await fetch('https://api.github.com' + path, {
    method: init.method || 'GET',
    headers: Object.assign({
      'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
      'Accept': raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'astaronova-api'
    }, init.body ? { 'Content-Type': 'application/json' } : {}),
    body: init.body
  });
  if (!res.ok) { const e = new Error('GitHub ' + res.status); e.gh = res.status; throw e; }
  return raw ? res.text() : res.json();
}
const branch = (env) => env.BRANCH || 'main';

async function readContent(env, ref) {
  const j = await gh(env, ghBase(env) + '/contents/data/content.json?ref=' + encodeURIComponent(ref));
  return { sha: j.sha, text: b64utf8(j.content) };
}

// ---------------------------------------------------------------- Xác thực
async function authenticate(request, env) {
  const key = (request.headers.get('X-Author-Key') || '').trim();
  if (key.length < 16) throw new HttpError(401, 'Key không hợp lệ.');
  let authors; try { authors = JSON.parse(env.AUTHORS || '{}'); } catch (e) { throw new HttpError(500, 'Cấu hình AUTHORS bị lỗi JSON.'); }
  const a = authors[await sha256hex(key)];
  if (!a || !a.id) throw new HttpError(401, 'Key sai hoặc đã bị thu hồi.');
  return { id: String(a.id), name: String(a.name || a.id), role: a.role === 'owner' ? 'owner' : 'author' };
}

// ---------------------------------------------------------------- Kiểm tra thay đổi
function validate(me, oldD, newD, files, opts) {
  opts = opts || {};
  const owner = me.role === 'owner';
  if (!newD || typeof newD !== 'object' || Array.isArray(newD)) throw bad('content.json không hợp lệ.');
  ['tags', 'tagGroups', 'stories', 'posts'].forEach(k => { if (!Array.isArray(newD[k])) throw bad('Thiếu mảng "' + k + '".'); });

  const oStories = new Map(oldD.stories.map(s => [s.id, s]));
  const oPosts = new Map(oldD.posts.map(p => [p.slug, p]));

  // tác giả của mục cũ không đổi được; mục mới gán cho người đăng
  const seenS = new Set();
  newD.stories.forEach(s => {
    if (!s || !isStr(s.id, 60) || !ID_RE.test(s.id) || RESERVED_IDS.includes(s.id)) throw bad('Mã truyện không hợp lệ.');
    if (seenS.has(s.id)) throw bad('Trùng mã truyện "' + s.id + '".'); seenS.add(s.id);
    if (!isStr(s.title, 200) || !s.title.trim()) throw bad('Truyện cần có tên (≤200 ký tự).');
    if (s.synopsis != null && !isStr(s.synopsis, 3000)) throw bad('Giới thiệu quá dài.');
    if (s.cover && !okImg(s.cover, opts)) throw bad('Link ảnh bìa phải bắt đầu bằng https://' + (opts.uploads ? ' (hoặc ảnh đã tải lên)' : ''));
    if (!Array.isArray(s.chapters) || !Array.isArray(s.tags)) throw bad('Truyện thiếu chapters/tags.');
    const old = oStories.get(s.id);
    if (old) { setAuthor(s, old); } else { s.author = me.id; s.authorName = me.name; }
    const ns = new Set();
    s.chapters.forEach(c => {
      const n = c && c.n;
      if (!Number.isInteger(n) || n < 1 || n > 9999) throw bad('Số chương không hợp lệ.');
      if (ns.has(n)) throw bad('Trùng số chương ' + n + '.'); ns.add(n);
      if (!isStr(c.title, 200) || !c.title.trim()) throw bad('Chương ' + n + ' thiếu tiêu đề.');
      if (c.file) {
        if (c.file !== 'content/' + s.id + '/' + pad3(n) + '.md') throw bad('Đường dẫn file chương không hợp lệ.');
      } else if (c.url) {
        const oc = old && old.chapters.find(x => x.n === n);
        if (!owner && !(oc && oc.url === c.url)) throw deny('Chỉ chủ web mới được gắn chương là trang HTML viết tay.');
      } else throw bad('Chương ' + n + ' thiếu file.');
    });
  });
  const seenP = new Set();
  newD.posts.forEach(p => {
    if (!p || !isStr(p.slug, 60) || !ID_RE.test(p.slug)) throw bad('Slug bài viết không hợp lệ.');
    if (seenP.has(p.slug)) throw bad('Trùng slug "' + p.slug + '".'); seenP.add(p.slug);
    if (!isStr(p.title, 200) || !p.title.trim()) throw bad('Bài viết cần có tiêu đề.');
    if (p.summary != null && !isStr(p.summary, 500)) throw bad('Tóm tắt quá dài.');
    const old = oPosts.get(p.slug);
    if (old) setAuthor(p, old); else { p.author = me.id; p.authorName = me.name; }
  });
  // ---- modpack
  if (oldD.modpacks === undefined) oldD.modpacks = [];
  if (newD.modpacks === undefined) newD.modpacks = [];
  if (!Array.isArray(newD.modpacks) || !Array.isArray(oldD.modpacks)) throw bad('"modpacks" phải là mảng.');
  // ---- hồ sơ tác giả: profiles = { "<id tác giả>": { name, bio, avatar, links:[{label,url}] } }
  const oP = (oldD.profiles && typeof oldD.profiles === 'object' && !Array.isArray(oldD.profiles)) ? oldD.profiles : {};
  const nP = newD.profiles === undefined ? {} : newD.profiles;
  if (!nP || typeof nP !== 'object' || Array.isArray(nP)) throw bad('"profiles" phải là đối tượng.');
  if (Object.keys(nP).length > 300) throw bad('Quá nhiều hồ sơ.');
  Object.keys(nP).forEach(id => {
    const pr = nP[id];
    if (!ID_RE.test(id)) throw bad('Mã hồ sơ không hợp lệ.');
    if (!owner && id !== me.id) { if (!same(oP[id], pr)) throw deny('Không được sửa hồ sơ của người khác.'); return; }
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) throw bad('Hồ sơ không hợp lệ.');
    Object.keys(pr).forEach(k => { if (!['name', 'bio', 'avatar', 'links'].includes(k)) throw bad('Hồ sơ có trường lạ: ' + k); });
    if (pr.name !== undefined && !isStr(pr.name, 60)) throw bad('Tên hiển thị tối đa 60 ký tự.');
    if (pr.bio !== undefined && !isStr(pr.bio, 600)) throw bad('Giới thiệu bản thân tối đa 600 ký tự.');
    if (pr.avatar !== undefined && pr.avatar !== '' && !okImg(pr.avatar, opts)) throw bad('Ảnh đại diện phải là link https://' + (opts.uploads ? ' (hoặc ảnh đã tải lên).' : '.'));
    if (pr.links !== undefined) {
      if (!Array.isArray(pr.links) || pr.links.length > 6) throw bad('Tối đa 6 liên kết.');
      pr.links.forEach(l => { if (!l || !isStr(l.label, 40) || !l.label.trim() || !isStr(l.url, 300) || !/^https:\/\/\S+$/i.test(l.url)) throw bad('Liên kết hồ sơ không hợp lệ (cần tên + link https).'); });
    }
  });
  Object.keys(oP).forEach(id => { if (!owner && id !== me.id && !same(oP[id], nP[id])) throw deny('Không được sửa/xóa hồ sơ của người khác.'); });
  const oMods = new Map(oldD.modpacks.map(m => [m.id, m]));
  const seenM = new Set();
  newD.modpacks.forEach(m => {
    if (!m || !isStr(m.id, 60) || !ID_RE.test(m.id)) throw bad('Mã modpack không hợp lệ.');
    if (seenM.has(m.id)) throw bad('Trùng mã modpack "' + m.id + '".'); seenM.add(m.id);
    if (!isStr(m.title, 120) || !m.title.trim()) throw bad('Modpack cần có tên (≤120 ký tự).');
    ['version', 'mc'].forEach(k => { if (m[k] != null && !isStr(m[k], 40)) throw bad('Trường "' + k + '" của modpack quá dài.'); });
    if (m.loader != null && !LOADERS.includes(m.loader)) throw bad('Loader không hợp lệ.');
    if (m.summary != null && !isStr(m.summary, 500)) throw bad('Tóm tắt modpack quá dài.');
    if (m.description != null && !isStr(m.description, 6000)) throw bad('Mô tả modpack quá dài (tối đa 6000 ký tự).');
    if (m.cover && !okImg(m.cover, opts)) throw bad('Ảnh bìa modpack phải là link https:// ' + (opts.uploads ? '(hoặc ảnh đã tải lên).' : '.'));
    if (m.tags != null && (!Array.isArray(m.tags) || m.tags.length > 8 || m.tags.some(x => !isStr(x, 40)))) throw bad('Tag modpack không hợp lệ.');
    if (!Array.isArray(m.downloads) || m.downloads.length > 20) throw bad('Danh sách tải về không hợp lệ (tối đa 20).');
    m.downloads.forEach(d => {
      if (!d || !isStr(d.label, 100) || !d.label.trim()) throw bad('Mỗi bản tải cần có nhãn.');
      if (d.size != null && !(Number.isInteger(d.size) && d.size >= 0)) throw bad('Dung lượng file không hợp lệ.');
      const hasUrl = !!d.url, hasFile = !!d.file;
      if (hasUrl === hasFile) throw bad('Mỗi bản tải cần đúng một trong hai: link ngoài hoặc file tải lên.');
      if (hasUrl && !(isStr(d.url, 500) && /^https:\/\/\S+$/i.test(d.url))) throw bad('Link tải phải bắt đầu bằng https://');
      if (hasFile) {
        if (!opts.uploads) throw bad('Cổng này không hỗ trợ tải file lên — hãy dùng link ngoài.');
        const fm = DL_FILE.exec(String(d.file));
        if (!fm || fm[1] !== m.id || !DL_EXT.test(fm[2])) throw bad('Đường dẫn file tải về không hợp lệ.');
      }
    });
    const old = oMods.get(m.id);
    if (old) setAuthor(m, old); else { m.author = me.id; m.authorName = me.name; }
  });
  // ---- nhân vật gacha: characters = [{ id, name, rank, title, story, image, quote, facts[], author, authorName, date }]
  if (oldD.characters === undefined) oldD.characters = [];
  if (newD.characters === undefined) newD.characters = [];
  if (!Array.isArray(newD.characters) || !Array.isArray(oldD.characters)) throw bad('"characters" phải là mảng.');
  if (newD.characters.length > 500) throw bad('Tối đa 500 nhân vật.');
  const oChars = new Map(oldD.characters.map(c => [c.id, c]));
  const seenC = new Set();
  newD.characters.forEach(c => {
    if (!c || !isStr(c.id, 60) || !ID_RE.test(c.id)) throw bad('Mã nhân vật không hợp lệ (chữ thường không dấu, số, gạch ngang).');
    if (seenC.has(c.id)) throw bad('Trùng mã nhân vật "' + c.id + '".'); seenC.add(c.id);
    if (!isStr(c.name, 80) || !c.name.trim()) throw bad('Nhân vật cần có tên (≤80 ký tự).');
    if (!RANKS.includes(c.rank)) throw bad('Hạng nhân vật phải là một trong: ' + RANKS.join(', ') + '.');
    if (c.title != null && !isStr(c.title, 80)) throw bad('Danh hiệu nhân vật tối đa 80 ký tự.');
    if (c.quote != null && !isStr(c.quote, 300)) throw bad('Câu thoại tối đa 300 ký tự.');
    if (c.story != null && c.story !== '' && !(isStr(c.story, 60) && ID_RE.test(c.story))) throw bad('Mã truyện của nhân vật không hợp lệ.');
    if (c.image && !okImg(c.image, opts)) throw bad('Ảnh nhân vật phải là link https://' + (opts.uploads ? ' (hoặc ảnh đã tải lên).' : '.'));
    if (c.facts != null && (!Array.isArray(c.facts) || c.facts.length > 8 || c.facts.some(x => !isStr(x, 240) || !x.trim()))) throw bad('Fact nhân vật: tối đa 8 dòng, mỗi dòng ≤240 ký tự.');
    const old = oChars.get(c.id);
    if (old) setAuthor(c, old); else { c.author = me.id; c.authorName = me.name; }
  });
  // SSR: mỗi tác giả chỉ được 1 SSR trên mỗi 10 nhân vật của chính mình (chỉ chặn khi số SSR tăng lên)
  const tally = (list) => { const m = {}; list.forEach(c => { const a = (m[c.author] = m[c.author] || { n: 0, ssr: 0 }); a.n++; if (c.rank === 'SSR') a.ssr++; }); return m; };
  const nTally = tally(newD.characters), oTally = tally(oldD.characters);
  Object.keys(nTally).forEach(a => {
    const q = nTally[a], before = (oTally[a] || { ssr: 0 }).ssr;
    if (q.ssr > before && q.ssr > Math.floor(q.n / 10)) throw bad('Hạng SSR giới hạn 1 nhân vật cho mỗi 10 nhân vật của cùng tác giả (hiện ' + q.n + ' nhân vật, ' + q.ssr + ' SSR). Thêm nhân vật khác hoặc hạ bớt một SSR.');
  });
  const nMods = new Map(newD.modpacks.map(m => [m.id, m]));
  const nChars = new Map(newD.characters.map(c => [c.id, c]));
  const nStories = new Map(newD.stories.map(s => [s.id, s]));
  const nPosts = new Map(newD.posts.map(p => [p.slug, p]));
  const canTouch = (item) => owner || (item && item.author === me.id);

  // mục cũ của người khác phải còn nguyên
  oldD.stories.forEach(o => { if (!canTouch(o) && !same(o, nStories.get(o.id))) throw deny('Không được sửa/xóa truyện của người khác ("' + o.title + '").'); });
  oldD.posts.forEach(o => { if (!canTouch(o) && !same(o, nPosts.get(o.slug))) throw deny('Không được sửa/xóa bài của người khác ("' + o.title + '").'); });
  oldD.modpacks.forEach(o => { if (!canTouch(o) && !same(o, nMods.get(o.id))) throw deny('Không được sửa/xóa modpack của người khác ("' + o.title + '").'); });
  oldD.characters.forEach(o => { if (!canTouch(o) && !same(o, nChars.get(o.id))) throw deny('Không được sửa/xóa nhân vật của người khác ("' + o.name + '").'); });

  if (!owner) {
    Object.keys(oldD).concat(Object.keys(newD)).forEach(k => {
      if (!KNOWN_KEYS.includes(k) && !same(oldD[k], newD[k])) throw deny('Không được sửa trường "' + k + '".');
    });
    // tag: chỉ thêm
    const nTags = new Map(newD.tags.map(t => [t.id, t]));
    oldD.tags.forEach(t => { if (!same(t, nTags.get(t.id))) throw deny('Không được sửa/xóa tag có sẵn.'); });
    const added = newD.tags.filter(t => !oldD.tags.some(o => o.id === t.id));
    if (added.length > 10) throw bad('Thêm quá nhiều tag một lần.');
    added.forEach(t => { if (!isStr(t.id, 60) || !ID_RE.test(t.id) || !isStr(t.label, 80) || !t.label.trim()) throw bad('Tag mới không hợp lệ.'); });
    const nGroups = new Map(newD.tagGroups.map(g => [g.id, g]));
    oldD.tagGroups.forEach(g => {
      const ng = nGroups.get(g.id);
      if (!ng) throw deny('Không được xóa nhóm tag.');
      if (g.id === 'other') {
        if (!same(Object.assign({}, g, { tags: 0 }), Object.assign({}, ng, { tags: 0 })) || !g.tags.every(t => ng.tags.includes(t))) throw deny('Nhóm "Khác" chỉ được thêm tag.');
      } else if (!same(g, ng)) throw deny('Không được sửa nhóm tag "' + g.label + '".');
    });
    newD.tagGroups.forEach(g => { if (!oldD.tagGroups.some(o => o.id === g.id) && g.id !== 'other') throw deny('Không được tạo nhóm tag mới.'); });
  }
  const tagIds = new Set(newD.tags.map(t => t.id));
  newD.stories.forEach(s => s.tags.forEach(t => { if (!tagIds.has(t)) throw bad('Truyện dùng tag không tồn tại: ' + t); }));

  // file
  if (!Array.isArray(files) || files.length > MAX_FILES) throw bad('Danh sách file không hợp lệ.');
  const referenced = (path) => {
    for (const s of newD.stories) if (s.chapters.some(c => c.file === path)) return true;
    for (const p of newD.posts) if ('content/posts/' + p.slug + '.md' === path) return true;
    return false;
  };
  const existedBefore = (path) => {
    for (const s of oldD.stories) if (s.chapters.some(c => c.file === path)) return true;
    for (const p of oldD.posts) if ('content/posts/' + p.slug + '.md' === path) return true;
    return false;
  };
  const seenF = new Set();
  files.forEach(f => {
    if (!f || typeof f.path !== 'string') throw bad('File thiếu đường dẫn.');
    if (seenF.has(f.path)) throw bad('Trùng file ' + f.path); seenF.add(f.path);
    let item, m;
    if ((m = CH_PATH.exec(f.path)) && !RESERVED_IDS.includes(m[1])) item = nStories.get(m[1]) || oStories.get(m[1]);
    else if ((m = POST_PATH.exec(f.path))) item = nPosts.get(m[1]) || oPosts.get(m[1]);
    else throw deny('Đường dẫn không được phép: ' + f.path);
    if (!item) throw bad('File ' + f.path + ' không thuộc truyện/bài nào.');
    if (!canTouch(item)) throw deny('Không được ghi vào nội dung của người khác.');
    if (f.content === null) {
      if (referenced(f.path)) throw bad('Không thể xóa file còn được dùng: ' + f.path);
      if (!existedBefore(f.path)) throw bad('File cần xóa không tồn tại: ' + f.path);
    } else {
      if (typeof f.content !== 'string' || f.content.length > MAX_FILE) throw bad('Nội dung file quá lớn (tối đa ~500KB).');
      if (!referenced(f.path)) throw bad('File ' + f.path + ' chưa được khai báo trong content.json.');
    }
  });
  // mọi chương/bài mới hoặc đổi tên file phải có file đi kèm
  newD.stories.forEach(s => s.chapters.forEach(c => {
    if (c.file && !existedBefore(c.file) && !files.some(f => f.path === c.file && f.content !== null)) throw bad('Chương ' + c.n + ' mới nhưng thiếu nội dung.');
  }));
  newD.posts.forEach(p => {
    const path = 'content/posts/' + p.slug + '.md';
    if (!existedBefore(path) && !files.some(f => f.path === path && f.content !== null)) throw bad('Bài "' + p.title + '" mới nhưng thiếu nội dung.');
  });
}
function setAuthor(item, old) {
  if (old.author === undefined) delete item.author; else item.author = old.author;
  if (old.authorName === undefined) delete item.authorName; else item.authorName = old.authorName;
}

// ---------------------------------------------------------------- Handler
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Author-Key', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
  const list = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && list.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

async function route(request, env) {
  const url = new URL(request.url);
  const me = await authenticate(request, env);

  if (url.pathname === '/me' && request.method === 'GET') return { me };

  if (url.pathname === '/content' && request.method === 'GET') {
    const head = (await gh(env, ghBase(env) + '/git/ref/heads/' + encodeURI(branch(env)))).object.sha;
    const c = await readContent(env, head);
    return { sha: c.sha, data: JSON.parse(c.text), me };
  }

  if (url.pathname === '/file' && request.method === 'GET') {
    const p = url.searchParams.get('path') || '';
    if (!CH_PATH.test(p) && !POST_PATH.test(p)) throw bad('Đường dẫn không được phép.');
    try { return { text: await gh(env, ghBase(env) + '/contents/' + encodeURI(p) + '?ref=' + encodeURIComponent(branch(env)), null, true) }; }
    catch (e) { if (e.gh === 404) throw new HttpError(404, 'Không thấy file.'); throw e; }
  }

  if (url.pathname === '/commit' && request.method === 'POST') {
    const raw = await request.text();
    if (raw.length > 4 * 1024 * 1024) throw new HttpError(413, 'Yêu cầu quá lớn.');
    let body; try { body = JSON.parse(raw); } catch (e) { throw bad('JSON không hợp lệ.'); }
    const message = String(body.message || 'Cập nhật nội dung').replace(/[\r\n]+/g, ' ').slice(0, 200);

    const headSha = (await gh(env, ghBase(env) + '/git/ref/heads/' + encodeURI(branch(env)))).object.sha;
    const cur = await readContent(env, headSha);
    if (body.baseSha !== cur.sha) throw new HttpError(409, 'Dữ liệu vừa được người khác thay đổi — tải lại rồi thử lại.');
    const oldD = JSON.parse(cur.text);

    const newD = body.data;
    validate(me, oldD, newD, body.files || []);
    const json = JSON.stringify(newD, null, 2) + '\n';
    if (json.length > MAX_JSON) throw new HttpError(413, 'content.json quá lớn.');

    const head = await gh(env, ghBase(env) + '/git/commits/' + headSha);
    const entries = (body.files || []).map(f => f.content === null
      ? { path: f.path, mode: '100644', type: 'blob', sha: null }
      : { path: f.path, mode: '100644', type: 'blob', content: f.content });
    entries.push({ path: 'data/content.json', mode: '100644', type: 'blob', content: json });
    const tree = await gh(env, ghBase(env) + '/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: head.tree.sha, tree: entries }) });
    const commit = await gh(env, ghBase(env) + '/git/commits', { method: 'POST', body: JSON.stringify({ message: '[' + me.name + '] ' + message, tree: tree.sha, parents: [headSha] }) });
    try { await gh(env, ghBase(env) + '/git/refs/heads/' + encodeURI(branch(env)), { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) }); }
    catch (e) { if (e.gh === 422 || e.gh === 409) throw new HttpError(409, 'Dữ liệu vừa được người khác thay đổi — thử lại.'); throw e; }
    return { ok: true, commit: commit.sha };
  }
  throw new HttpError(404, 'Không có đường dẫn này.');
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors) });
    try {
      const out = await route(request, env);
      if (out.text !== undefined) return new Response(out.text, { status: 200, headers: Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, cors) });
      return json(out);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      return json({ error: e.gh ? 'GitHub báo lỗi ' + e.gh + ' — kiểm tra GITHUB_TOKEN, OWNER, REPO.' : 'Lỗi máy chủ.' }, 502);
    }
  }
};
