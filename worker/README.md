# Cổng đăng bài (Cloudflare Worker)

Cho phép vài người cùng đăng truyện / blog mà **không ai phải cầm token GitHub**.
Mỗi tác giả có 1 *key* riêng; Worker kiểm tra key rồi mới ghi lên GitHub bằng token của chủ web.

```
Tác giả ── key ──► admin.html ──► Worker (giữ token GitHub) ──► GitHub repo ──► GitHub Pages
```

Tác giả chỉ sửa/xóa được **bài của chính mình**, chỉ ghi được vào `data/content.json` và `content/**`
(không đụng được code web), được thêm tag mới nhưng không sửa/xóa tag cũ. Thu hồi key = xóa 1 dòng.
Mọi thay đổi đều nằm trong lịch sử commit (tên tác giả ở đầu mỗi commit) nên luôn khôi phục được.

## Cài đặt (làm 1 lần, ~10 phút)

1. **Token GitHub:** GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
   Chỉ chọn repo của blog, quyền *Contents: Read and write*, hạn dùng dài (vd 1 năm). Copy token.
2. **Tạo Worker:** đăng ký miễn phí tại cloudflare.com → *Workers & Pages* → *Create* → *Create Worker*
   → đặt tên (vd `astaronova-api`) → *Deploy* → *Edit code* → xóa code mẫu, dán toàn bộ `worker.js` → *Deploy*.
3. **Biến cấu hình:** Worker → *Settings → Variables and Secrets*:
   | Tên | Loại | Giá trị |
   |---|---|---|
   | `GITHUB_TOKEN` | Secret | token ở bước 1 |
   | `OWNER` | Text | tên tài khoản GitHub, vd `coreter01` |
   | `REPO` | Text | tên repo, vd `Astaronova` |
   | `BRANCH` | Text | `main` |
   | `ALLOWED_ORIGINS` | Text | `https://coreter01.github.io` (khuyến nghị) |
   | `AUTHORS` | Secret | xem bước 4 |
4. **Tạo key đầu tiên (cho chính bạn, vai trò `owner`):** mở `admin.html` → *"Tôi là chủ web — tạo key mới"*
   (hoặc `node keygen.mjs astaronova "Astaronova" owner`). Gửi **KEY** cho đúng người; dán dòng JSON vào `AUTHORS`:
   ```json
   {
     "<sha256 của key>": { "id": "astaronova", "name": "Astaronova", "role": "owner" },
     "<sha256 của key>": { "id": "minh", "name": "Minh", "role": "author" }
   }
   ```
   Thêm tác giả mới = tạo key mới rồi thêm 1 dòng. **Secret chỉ lưu mã băm**, nên lộ cấu hình cũng không lộ key.
5. **Nối admin với Worker:** mở `admin-config.js` ở thư mục gốc site, dán địa chỉ Worker
   (dạng `https://astaronova-api.xxx.workers.dev`), commit lên GitHub.

## Nên bật thêm
- Cloudflare → Security → *Rate limiting rules* cho Worker (vd tối đa 30 yêu cầu / phút / IP) để chống dò key.
- Key đủ dài (24 byte ngẫu nhiên) nên dò gần như không thể, nhưng giới hạn tốc độ vẫn nên có.
- Đặt hạn cho token GitHub và nhớ gia hạn.

## Khi có sự cố
- **Người đăng làm bậy:** xóa dòng của họ trong `AUTHORS` (key chết ngay). Khôi phục nội dung bằng *Revert* commit trên GitHub.
- **Lộ key:** tạo key mới cho người đó, thay dòng cũ.
- **Lộ token GitHub:** GitHub → xóa token, tạo token mới, cập nhật secret `GITHUB_TOKEN`.
