# Máy chủ riêng cho Astaronova

Thay cổng Cloudflare Worker bằng một chương trình Node chạy trên máy nhà (Ubuntu Server).
Một chương trình làm hai việc: **phục vụ web** (HTML/CSS/JS, `data/content.json`, `content/**`) và **cổng đăng bài** (`/api/...`) cho `admin.html`.

- Không cần cài thư viện nào, chỉ cần Node.js **18 trở lên**.
- `admin.html` và toàn bộ giao diện web **giữ nguyên**: cổng mới có đúng 4 đường như Worker (`/me`, `/content`, `/file`, `/commit`) cộng thêm quản lý key.
- Bộ luật quyền giống hệt Worker (`validate.mjs`): tác giả chỉ sửa/xóa bài của mình, chỉ ghi vào `data/content.json` và `content/**`.
- Key lưu trên máy chủ (chỉ lưu mã băm), **thêm/thu hồi ngay trong admin** (mục "Tác giả"), không phải sửa cấu hình Cloudflare nữa.
- Mỗi lần đăng = 1 commit git (có tên tác giả) → xem lịch sử, hoàn tác bằng `git revert`. Tuỳ chọn tự `git push` lên GitHub làm bản sao lưu ngoài máy.
- Sao lưu hằng ngày sang ổ khác (ổ HDD 250GB của bạn), giữ 30 ngày.

```
Trình duyệt ──► (Cloudflare Tunnel / Tailscale Funnel) ──► Node 127.0.0.1:8080 ──► thư mục web + git
                                                                    └─► sao lưu hằng ngày ──► ổ HDD
```

## 1. Chuẩn bị máy (Ubuntu Server)

```bash
sudo apt update && sudo apt install -y git curl ufw unattended-upgrades
# Node 22 (apt mặc định của Ubuntu quá cũ):
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs
node --version            # phải >= 18

# Tường lửa: chỉ cho SSH vào. Web đi ra qua Tunnel nên KHÔNG cần mở cổng 80/443 trên router.
sudo ufw allow OpenSSH && sudo ufw enable
```

Nên đăng nhập SSH bằng khóa (không dùng mật khẩu): `PasswordAuthentication no` trong `/etc/ssh/sshd_config`.

## 2. Lấy mã nguồn + nội dung hiện tại về máy

```bash
sudo useradd -r -m -d /srv/astaronova -s /usr/sbin/nologin astaronova
sudo -u astaronova git clone https://github.com/coreter01/Astaronova.git /srv/astaronova/site
```

Thư mục `server/` phải có trong repo (upload cùng các file code lên GitHub, rồi `git pull` trên máy chủ).
Clone về là có luôn **toàn bộ truyện + bài hiện có** (`data/`, `content/`).

Gắn ổ HDD sao lưu (ví dụ vào `/mnt/backup`) và tạo thư mục:

```bash
sudo mkdir -p /mnt/backup/astaronova && sudo chown astaronova /mnt/backup/astaronova
```

## 3. Tạo key

Chạy bằng đúng user của dịch vụ để file key có đúng chủ:

```bash
cd /srv/astaronova/site
export PRIVATE_DIR=/srv/astaronova/private
# Key của chính bạn (chủ web):
sudo -E -u astaronova node server/server.mjs keys create astaronova "Astaronova" owner
# Tác giả khác (cũng làm được trong admin sau này):
sudo -E -u astaronova node server/server.mjs keys create mei "Mei" author
```

Key chỉ hiện **một lần** — gửi riêng cho từng người.

**Muốn giữ key cũ đang dùng trên Cloudflare?** Secret `AUTHORS` trên Cloudflare không xem lại được; nếu bạn còn lưu bản JSON đó,
lưu thành `authors.json` rồi: `sudo -E -u astaronova node server/server.mjs keys import authors.json`. Không còn thì tạo key mới cho mọi người.

## 4. Chạy thử

```bash
cd /srv/astaronova/site
sudo -u astaronova env PORT=8080 PRIVATE_DIR=/srv/astaronova/private node server/server.mjs
# máy khác trong nhà mở http://<IP-máy-chủ>:8080 — nhưng HOST mặc định 127.0.0.1 nên thử bằng: curl localhost:8080/api/health
```

Thử trên chính máy chủ: `curl -s localhost:8080/api/health` → `{"ok":true}`.
Muốn xem từ máy khác trong mạng nhà khi test, tạm đặt `HOST=0.0.0.0`.

## 5. Chạy thường trực (systemd)

```bash
sudo cp server/astaronova.service /etc/systemd/system/
sudo nano /etc/systemd/system/astaronova.service     # chỉnh đường dẫn nếu khác
sudo systemctl daemon-reload && sudo systemctl enable --now astaronova
sudo systemctl status astaronova                     # xem log: journalctl -u astaronova -f
```

## 6. Đưa ra internet

Chọn **một** trong hai (đều không cần mở cổng router, đều có HTTPS):

**A. Cloudflare Tunnel — cần có tên miền** (mua ~10 USD/năm, đưa DNS về Cloudflare). Địa chỉ ổn định, đẹp (`truyen.tenmien.com`).
Cài `cloudflared`, rồi: `cloudflared tunnel login` → `cloudflared tunnel create astaronova` →
`cloudflared tunnel route dns astaronova truyen.tenmien.com` → file cấu hình trỏ `service: http://localhost:8080` → chạy dạng dịch vụ.

**B. Tailscale Funnel — không cần mua tên miền.** Cài Tailscale, bật Funnel cho cổng 8080 → được địa chỉ cố định dạng `ten-may.tên-mạng.ts.net`. Miễn phí, hơi xấu địa chỉ.

> Không nên dùng `trycloudflare.com` (đường hầm nhanh): địa chỉ đổi mỗi lần chạy lại.

Khi đã chạy sau Tunnel, giữ `TRUST_PROXY=1` (để chống dò key tính theo IP thật của người dùng, không phải IP của Tunnel).

## 7. Chuyển hẳn

1. Kiểm tra: vào địa chỉ mới → đọc truyện → `/admin.html` → đăng nhập bằng key → đăng thử 1 chương → xóa nó.
2. Cập nhật link trang web ở nơi bạn đang quảng bá (Facebook, Discord…).
3. Giữ **GitHub Pages làm bản dự phòng chỉ-đọc**: bật `GIT_PUSH=1` để máy chủ tự đẩy nội dung mới lên GitHub; nếu máy nhà sập, bản Pages vẫn cho đọc.
   Cần cấp quyền push cho user `astaronova` (deploy key hoặc token) — xem mục dưới.
4. Tắt Worker trên Cloudflare (hoặc xóa) khi không dùng nữa. **Đừng để cả Worker và máy chủ cùng ghi** vào repo — hai bên sẽ giẫm chân nhau.

### Cho máy chủ tự push lên GitHub (tuỳ chọn)

```bash
sudo -u astaronova ssh-keygen -t ed25519 -f /srv/astaronova/.ssh/id_ed25519 -N ""
sudo -u astaronova cat /srv/astaronova/.ssh/id_ed25519.pub     # dán vào GitHub → Repo → Settings → Deploy keys (✔ Allow write access)
sudo -u astaronova git -C /srv/astaronova/site remote set-url origin git@github.com:coreter01/Astaronova.git
sudo -u astaronova ssh -o StrictHostKeyChecking=accept-new -T git@github.com    # chấp nhận khóa 1 lần
```

Rồi bỏ dấu `#` ở dòng `GIT_PUSH=1` trong file service và `sudo systemctl restart astaronova`.

## Cập nhật code về sau

Bạn sửa code (HTML/JS/CSS) và đẩy lên GitHub như bình thường, rồi trên máy chủ:

```bash
sudo -u astaronova git -C /srv/astaronova/site pull --rebase
```

Không cần khởi động lại (trừ khi sửa `server/`: `sudo systemctl restart astaronova`).

## Khi có sự cố

| Việc | Cách làm |
|---|---|
| Người đăng làm bậy | Admin → Tác giả → **Thu hồi** key (chết ngay). Khôi phục nội dung: `git -C /srv/astaronova/site log` rồi `git revert <mã>` |
| Lộ key | Thu hồi key cũ, cấp key mới |
| Mất key chủ web | `node server/server.mjs keys create ... owner` trên máy chủ (cần SSH) |
| Xem key | `node server/server.mjs keys list` |
| Máy chủ sập / mất điện | Nếu bật `GIT_PUSH=1`: bản GitHub Pages vẫn cho đọc. Bật máy lại, dịch vụ tự chạy (`Restart=always`, `enable`) |
| Ổ SSD hỏng | Cài lại máy → clone repo → chép `keys.json` từ `BACKUP_DIR/<ngày>/` về `PRIVATE_DIR` |
| Trang báo "Thử sai quá nhiều lần" | Nhập sai key ≥10 lần → khóa IP 10 phút. Đợi hoặc restart dịch vụ |

## Biến cấu hình

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` / `HOST` | `8080` / `127.0.0.1` | Cổng và địa chỉ lắng nghe. Sau Tunnel giữ `127.0.0.1` |
| `SITE_DIR` | thư mục cha của `server/` | Thư mục web |
| `PRIVATE_DIR` | `<SITE_DIR>/../astaronova-private` | Chứa `keys.json` — **nằm ngoài thư mục web** |
| `BACKUP_DIR` | (tắt) | Thư mục sao lưu hằng ngày (giữ 30 ngày) |
| `GIT` / `GIT_PUSH` | tắt | Tự commit / tự push sau mỗi lần đăng |
| `TRUST_PROXY` | tắt | Bật khi chạy sau Tunnel để lấy IP thật |
| `MAX_IMAGE_MB` | `5` | Ảnh tải lên tối đa |
| `MAX_UPLOAD_MB` | `300` | File modpack tải lên tối đa (mỗi file) |
| `AUTHOR_IMAGE_MB` | `500` | Hạn mức ảnh của mỗi tác giả thường (chủ web không giới hạn) |
| `MAX_TOTAL_MB` | `20480` | Tổng dung lượng `uploads/` + `downloads/` |
| `DISCORD_WEBHOOK_URL` | (tắt) | Tự báo chương/bài/modpack mới lên 1 kênh Discord |
| `ALERT_WEBHOOK_URL` | (tắt) | Cảnh báo sự cố (sao lưu/push lỗi, ổ đầy, khởi động) vào kênh riêng |
| `BACKUP_SKIP_SECRETS` | tắt | `1` = sao lưu không chép key + dữ liệu thành viên (ổ vfat/Samba) |

## Máy chủ này **không** làm gì (cố ý)

- Không có tài khoản độc giả, bình luận, thống kê — đó là bước sau, có thể thêm trên nền này.
- `server/`, `worker/`, `.git`, `keys.json` **không bao giờ** được phục vụ ra web (đã có test chặn).

## Tải ảnh và đăng modpack

- **Ảnh**: trong admin có nút **Tải ảnh lên** ở Đăng chương / Đăng bài và ở ảnh bìa truyện/modpack. Ảnh lớn được thu nhỏ (≤1920px) ngay trên trình duyệt; máy chủ chỉ nhận PNG/JPG/GIF/WebP (kiểm tra nội dung thật, **không nhận SVG**), tối đa 5MB, lưu ở `uploads/<id-tác-giả>/`.
- **Modpack**: mục **Đăng modpack** — nhập thông tin, tải file `.zip .mrpack .jar .7z .rar` lên (lưu ở `downloads/<id-modpack>/`) và/hoặc thêm link ngoài (Modrinth, CurseForge…). Trang hiển thị: `modpacks.html` (danh sách) và `modpack.html?m=<id>` (chi tiết).
- Quyền: tác giả chỉ sửa/xóa modpack và ảnh của mình; chủ web sửa được tất cả. Xóa modpack hoặc gỡ file khỏi modpack → file trên đĩa tự bị dọn; file tải lên mà không bao giờ được đăng bị xóa sau 24 giờ.
- File tải về luôn ở dạng `attachment` (không chạy trong trình duyệt), hỗ trợ tải tiếp khi đứt mạng (Range).
- `uploads/` và `downloads/` **không** vào git (có `.gitignore`) mà được sao lưu sang `BACKUP_DIR/files/`. Bản GitHub Pages dự phòng sẽ **không** có ảnh/file tải lên.
- Băng thông: người ngoài tải file qua Tailscale Funnel sẽ chạy bằng đường mạng nhà bạn (và Funnel có giới hạn băng thông). File modpack lớn (hàng trăm MB) nên ưu tiên để ở Modrinth/CurseForge/GitHub Releases rồi dán link; tải thẳng lên máy chủ hợp với file nhỏ–vừa.

## Nhập hàng loạt chương

Admin → **Nhập hàng loạt**: kéo thả nhiều file (hoặc 1 file `.zip`) vào, xem bảng, sửa số chương/tiêu đề rồi bấm đăng — cả loạt được đăng theo lô 40 chương/lần.

- Đọc được: `.txt .md .docx .odt .rtf .html .pdf` và `.zip` chứa các file đó. Việc đọc file chạy **ngay trên trình duyệt**, nên dùng được cả khi chạy bằng Cloudflare Worker.
- Một file có nhiều dòng như `Chương 12: Tên`, `# Chapter IV - Name`, `Hồi 3. Tên` sẽ được tách thành nhiều chương. File một chương lấy số từ tên file hoặc dòng đầu.
- Chương trùng số với chương đã có: mặc định **bỏ qua**, đổi sang **ghi đè** nếu muốn.
- PDF dạng ảnh chụp/scan không có chữ để đọc → báo lỗi, cần OCR trước. Định dạng `.doc` cũ → mở bằng Word, lưu thành `.docx`.
- Đọc PDF dùng thư viện pdf.js (Apache-2.0) đặt ở `js/vendor/`, chỉ tải khi bạn thật sự chọn file PDF.

## Tạo key có trộn ảnh camera (tuỳ chọn)

Nếu cài `ffmpeg` và đặt biến `ENTROPY_RTSP_URL`, mỗi key mới được băm từ **khung hình camera + 64 byte ngẫu nhiên của hệ điều hành + thời gian**. Camera lỗi/treo quá 4 giây thì tự bỏ qua, key vẫn được tạo bằng ngẫu nhiên của hệ điều hành. Vì luôn có phần của hệ điều hành, key **không bao giờ yếu hơn** mặc định (nhưng camera cũng không làm nó mạnh hơn đáng kể).

```bash
sudo apt install -y ffmpeg
sudo install -m 600 -o astaronova /dev/null /srv/astaronova/private/camera.env
sudo nano /srv/astaronova/private/camera.env     # 1 dòng: ENTROPY_RTSP_URL=rtsp://TÀI_KHOẢN:MẬT_KHẨU@192.168.1.12:554/stream2
# trong /etc/systemd/system/astaronova.service bỏ dấu # ở dòng EnvironmentFile=..., rồi:
sudo systemctl daemon-reload && sudo systemctl restart astaronova
```

Dùng **file riêng quyền 600** thay vì ghi mật khẩu vào file service (file service ai trên máy cũng đọc được, `systemctl show` cũng lộ). Nên tạo riêng một tài khoản camera chỉ có quyền xem.

## Hồ sơ tác giả

Mỗi tác giả có thể điền **Hồ sơ của tôi** trong admin (tên hiển thị, giới thiệu, ảnh đại diện, tối đa 6 link). Trang công khai: `author.html?a=<id>` — liệt kê truyện, bài viết, modpack của người đó; tên tác giả dưới mỗi truyện/bài/modpack bấm vào được. Mỗi người chỉ sửa được hồ sơ của mình (chủ web sửa được tất cả). Dữ liệu nằm trong `data/content.json` (mục `profiles`).

## Khóa đăng nhập bằng mật khẩu SSH (an toàn)

```bash
# 1. Trước tiên chắc chắn đăng nhập bằng KHÓA đã chạy được (mở 1 cửa sổ mới thử, giữ nguyên cửa sổ cũ)
# 2. Tạo file cấu hình — tên bắt đầu bằng 00- để thắng các file khác (như 50-cloud-init.conf):
echo 'PasswordAuthentication no' | sudo tee /etc/ssh/sshd_config.d/00-no-password.conf
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -i passwordauthentication     # phải ra: passwordauthentication no
# 3. Từ cửa sổ mới thử: ssh -o PubkeyAuthentication=no server  → phải bị từ chối
```

## Bình luận + hồ sơ thành viên (đăng nhập Discord)

Độc giả đăng nhập bằng Discord để bình luận dưới **chương truyện, bài blog, modpack**. Mỗi người có trang hồ sơ công khai `reader.html?u=<id>` (tên + ảnh Discord, giới thiệu ≤300 ký tự, các bình luận gần đây). Máy chủ **không lưu mật khẩu**, chỉ xin quyền `identify` (tên + ảnh đại diện), không đọc được tin nhắn hay máy chủ Discord của họ.

**Bật tính năng (làm 1 lần):**
1. Vào <https://discord.com/developers/applications> → **New Application** → tab **OAuth2**.
2. Mục **Redirects** → *Add Redirect* → dán `https://<địa-chỉ-Funnel-của-bạn>/api/auth/discord/callback` → Save.
3. Chép **Client ID**, bấm **Reset Secret** để lấy **Client Secret**.
4. Tạo file bí mật (quyền 600) rồi bật dòng `EnvironmentFile` trong file service:
   ```bash
   sudo install -m 600 -o astaronova /dev/null /srv/astaronova/private/discord.env
   sudo nano /srv/astaronova/private/discord.env
   #   PUBLIC_URL=https://<địa-chỉ-Funnel-của-bạn>
   #   DISCORD_CLIENT_ID=...
   #   DISCORD_CLIENT_SECRET=...
   sudo nano /etc/systemd/system/astaronova.service     # bỏ dấu # ở dòng EnvironmentFile=.../discord.env
   sudo systemctl daemon-reload && sudo systemctl restart astaronova
   ```
Thiếu 1 trong 3 biến thì tính năng tự tắt (khung bình luận không hiện), web vẫn chạy như cũ. Trên GitHub Pages cũng không có bình luận.

**Chống spam / lạm dụng:** đăng nhập mới được bình luận; tối đa 5 bình luận/2 phút và 60/ngày mỗi người; tối đa 1500 ký tự, 2 đường link; chặn gửi trùng nội dung; yêu cầu ghi chỉ chấp nhận từ chính trang web (header + Origin + cookie SameSite). Bình luận hiển thị dưới dạng chữ thuần (không chạy mã).

**Quản lý:** admin → **Bình luận**. Tác giả xóa được bình luận dưới truyện/bài/modpack **của mình**; chủ web xóa được tất cả và bấm **Cấm + xóa hết** với người quấy rối (người bị cấm không bình luận lại được kể cả đăng nhập lại). Mỗi người cũng tự xóa được bình luận của mình.

**Dữ liệu** nằm ở `PRIVATE_DIR/community/` (ngoài thư mục web, không vào git) và được chép vào thư mục sao lưu hằng ngày. Nên báo trong trang/điều khoản rằng web lưu tên + ảnh Discord và nội dung bình luận của thành viên.

## Kiểm tra sức khỏe: `doctor`

```bash
cd /srv/astaronova/site
sudo -E -u astaronova env $(sudo cat /srv/astaronova/private/*.env | xargs) PRIVATE_DIR=/srv/astaronova/private BACKUP_DIR=/mnt/backup/astaronova GIT=1 GIT_PUSH=1 TRUST_PROXY=1 node server/server.mjs doctor
```
Báo ✔ / ⚠ / ✘ cho: key chủ web, quyền thư mục bí mật, ổ sao lưu (ghi được? là `vfat` không phân quyền?), dung lượng đĩa, git + kết nối GitHub, cấu hình Discord/webhook. Mã thoát 1 nếu có ✘. Chạy sau mỗi lần đổi cấu hình.

## Tự báo lên Discord khi có bài mới

Discord → kênh muốn nhận tin → **Chỉnh sửa kênh → Tích hợp → Webhook → Webhook mới → Sao chép URL**. Đặt `DISCORD_WEBHOOK_URL=<url>` (và `PUBLIC_URL`) vào file `.env` bí mật như phần trên rồi restart. Máy chủ báo khi có **truyện mới, chương mới (đăng nhiều chương cùng lúc gộp thành 1 tin), bài blog mới, modpack mới**; sửa bài cũ thì không báo. Tin không @ai được (đã chặn `@everyone`).
Làm thêm 1 webhook ở kênh riêng của bạn cho `ALERT_WEBHOOK_URL` để nhận cảnh báo sự cố (mỗi loại tối đa 1 lần/giờ).

## Xem trước khi chia sẻ link, RSS, nén

- Dán link chương/truyện/bài/modpack/tác giả vào Facebook hoặc Discord sẽ hiện **ảnh bìa + tiêu đề + mô tả** riêng cho từng trang (máy chủ chèn thẻ Open Graph). Nên đặt `PUBLIC_URL` để link ảnh/đường dẫn luôn đúng. Facebook nhớ bản cũ: dùng <https://developers.facebook.com/tools/debug/> bấm *Scrape Again* nếu cần làm mới.
- **RSS**: `https://<địa-chỉ>/feed.xml` (30 mục mới nhất: chương, bài, modpack).
- Trang, CSS, JS và JSON được **nén gzip** (Tailscale Funnel không tự nén) → tải nhanh hơn, nhất là trên 4G. Bản GitHub Pages thì GitHub tự nén.

## Trang chủ: card "Tác giả hoạt động"

Hiện tối đa 6 tác giả đăng gần đây nhất (chương/bài/modpack), kèm ảnh, nội dung vừa đăng và thời gian; chấm xanh = đăng trong 7 ngày qua. Tên và ảnh lấy từ **Hồ sơ của tôi**. Chỉ tính các mục đã được gán tác giả (đăng qua admin); truyện cũ viết tay chưa có tác giả sẽ không tính.

## Nhân vật & gacha

Gacha ở trang chủ rút **nhân vật** (khi web chưa có nhân vật nào thì rút truyện như trước).

- **Nạp nhân vật**: `admin.html` → *Nhân vật (gacha)*. Mỗi nhân vật có tên, hạng (F, E, D, C, B, A, S, SR, SSR), danh hiệu, truyện liên quan, ảnh, câu thoại và tối đa 8 fact. Tác giả chỉ sửa/xóa được nhân vật của mình; chủ web sửa/xóa được tất cả.
- **Nạp từ file**: cùng trang đó, mục *Nạp nhiều nhân vật từ file* nhận `.md`/`.txt` (mỗi nhân vật mở đầu bằng `## Tên`, rồi các dòng `Hạng:`, `Danh hiệu:`, `Truyện:`, `Ảnh:`, `Thoại:`, dòng bắt đầu bằng `- ` là fact) hoặc `.json` (mảng đối tượng). File mẫu: `seed/nhan-vat-chuong-001.md`.
- **Xóa nhân vật thử nghiệm**: nút *Xóa* trên từng dòng, hoặc *Xóa tất cả nhân vật của tôi* ở cùng trang (cũng có trong *Bài của tôi*).
- **Giới hạn SSR**: mỗi tác giả chỉ được 1 SSR cho mỗi 10 nhân vật của chính mình (10 nhân vật → 1 SSR, 20 → 2…). Máy chủ (`server/validate.mjs`) và Worker (`worker/worker.js`) cùng chặn, nên không lách được bằng cách sửa request.
- **Tỉ lệ & luật quay** nằm ở đầu `js/gacha.js` (bảng `RAR`, hằng `SSR_GAP`). Mặc định: F 26% · E 21% · D 16% · C 12% · B 9% · A 7% · S 4% · SR 3% · SSR 2%. SSR không ra 2 lần trong vòng 30 lượt, nên tỉ lệ SSR thực tế khoảng 1,2%. Hạng chưa có nhân vật nào sẽ rơi xuống hạng thấp hơn gần nhất.
- Số lượt, bộ sưu tập và lần SSR gần nhất lưu ở trình duyệt người chơi (localStorage), nên xóa dữ liệu trình duyệt là đặt lại.
- Trang tác giả hiện thêm mục *Nhân vật*; card *Tác giả hoạt động* ở trang chủ tính cả nhân vật.

## Trang chủ: modpack thật

Mục *Modpacks* ở trang chủ hiện tối đa 3 modpack mới nhất lấy từ `data/content.json` (ẩn nếu chưa có modpack nào). Dòng `modding` ở terminal đầu trang cũng lấy theo modpack mới nhất.
