// Tạo key cho 1 tác giả:  node keygen.mjs <id> "<Tên hiển thị>" [owner|author]
// In ra: KEY (đưa cho tác giả) và dòng JSON (dán vào secret AUTHORS trên Cloudflare).
import { randomBytes, createHash } from 'node:crypto';
const [id, name, role] = process.argv.slice(2);
if (!id) { console.log('Dùng: node keygen.mjs <id> "<Tên>" [owner|author]'); process.exit(1); }
const key = 'ak_' + randomBytes(24).toString('base64url');
const hash = createHash('sha256').update(key).digest('hex');
console.log('KEY (gửi riêng cho người đó, chỉ hiện 1 lần):\n  ' + key);
console.log('\nDòng thêm vào secret AUTHORS (JSON):\n  ' + JSON.stringify(hash) + ': ' + JSON.stringify({ id, name: name || id, role: role === 'owner' ? 'owner' : 'author' }));
