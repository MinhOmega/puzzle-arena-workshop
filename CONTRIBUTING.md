<!-- SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Đóng góp game · Contributing a game

## Tiếng Việt

Cảm ơn bạn đã muốn đưa game của mình vào Puzzle Arena. Mỗi game là một module nhỏ, chạy cả trong trình duyệt
người chơi lẫn trên máy chủ (để chống gian lận). Vì vậy mọi phiên bản đều được kiểm tra tự động và được người
duyệt đọc kỹ trước khi ai đó có thể cài.

### 1. Chuẩn bị
- Đọc hướng dẫn SDK (`docs/GAME-SDK.md` trong repo SDK). Bắt đầu từ game mẫu `games/example--home-tiles/` hoặc
  `npm run game:new` trong SDK.
- Chọn id dạng `<namespace>--<tên-game>`, viết thường, nối bằng gạch ngang, ví dụ `lan-nguyen--qua-song`.
  Namespace là tên bạn hoặc nhóm của bạn. Id không bao giờ đổi.
- Game phải là thiết kế **của bạn**. Dùng cơ chế của một thể loại thì được (xếp màu, trượt khối, nối hình…).
  Làm lại một game có thương hiệu thì không: tên, nhân vật, hình ảnh, âm thanh, màn chơi.

### 2. Cấu trúc thư mục `games/<id>/`
| file | nội dung |
|---|---|
| `engine.ts`, `meta.ts`, `View.tsx`, `index.ts` | mã game theo hợp đồng của SDK |
| `DIFFICULTY.md` | các nút chỉnh độ khó, cách đảm bảo luôn giải được, cách đo thời gian giải, nguồn tham khảo |
| `engine.test.ts` | test riêng của game |
| `game.json` | thông tin hiển thị trong gallery (xem bên dưới) |
| `assets/` | ảnh chụp màn hình và tài nguyên nhỏ của bạn. Ghi nguồn và giấy phép trong `assets/LICENSE.md` |

`game.json`:
```json
{
  "id": "lan-nguyen--qua-song",
  "name": "Qua Sông",
  "description": "Một hai câu giới thiệu game bằng tiếng Việt.",
  "author": "Nguyễn Lan",
  "github": "lan-nguyen",
  "license": "MIT",
  "screenshots": ["assets/screenshot-phone.png"],
  "sdkVersion": 1
}
```
- `license` (**bắt buộc**): đúng một mã SPDX được OSI phê duyệt, ví dụ MIT, Apache-2.0, BSD-3-Clause (danh sách:
  https://opensource.org/licenses). Thiếu `license` hoặc dùng giấy phép không thuộc OSI (CC-BY-NC, "All rights
  reserved", giấy phép tự viết…) thì CI từ chối. Giấy phép copyleft (GPL, MPL…) vẫn được nhận nhưng có cảnh báo:
  người cài phải tuân thủ điều khoản chia sẻ mã nguồn. Nếu bạn bắt đầu từ template của SDK (Apache-2.0), hãy giữ
  nguyên dòng SPDX ở đầu file và thêm dòng bản quyền của bạn. Đơn giản nhất là dùng luôn Apache-2.0 cho cả game.
- `screenshots`: 1–6 ảnh png/webp/jpg chụp thật, ảnh dọc điện thoại đặt trước.

### 3. Kiểm tra trên máy
```sh
npm run game:check -- games/<id>        # trong checkout SDK hoặc Puzzle Arena
```
Phải ra `RESULT: PASS` (chạy đầy đủ, không dùng `--quick`).

### 4. Gửi pull request
- **Mỗi PR chỉ thay đổi đúng một thư mục `games/<id>/`.** PR đụng vào `registry/`, `.github/`, `scripts/` hoặc
  một game khác sẽ bị CI từ chối.
- CI chạy `game:check` và đăng báo cáo trong phần Summary của job.
- Người duyệt (xem `reviewers.json`) đọc mã theo [REVIEW-CHECKLIST.md](REVIEW-CHECKLIST.md). Sau khi PR được
  merge, người duyệt chạy quy trình duyệt và phiên bản đó mới cài được.
- **Cập nhật game**: tăng `engine.version` trong `engine.ts`, rồi mở PR mới. Mỗi phiên bản đều được duyệt lại
  từ đầu. Số phiên bản đã dùng thì không dùng lại, kể cả khi đã bị thu hồi.

### 5. Cam kết
Khi gửi PR, bạn xác nhận:
- bạn có quyền phát hành mã và tài nguyên theo giấy phép đã khai;
- game không thu thập dữ liệu, không gọi mạng, không chứa mã ẩn.

Game vi phạm sẽ bị thu hồi ([SECURITY.md](SECURITY.md)).

---

## English summary

- A game is one folder `games/<namespace>--<game>/` with the SDK's six files, a `game.json` and `assets/`.
  Start from `games/example--home-tiles/`.
- `game.json`: `id`, `name` (Vietnamese), `description`, `author`, `github` (your handle), `license` (**required**:
  exactly one OSI-approved SPDX id; MIT/Apache-2.0/BSD-3-Clause recommended, copyleft accepted with a warning;
  missing or non-OSI licences are rejected by CI; files started from the Apache-2.0 SDK template keep its SPDX
  header, so Apache-2.0 is the simplest choice), `screenshots`
  (1–6 real captures under `assets/`), `sdkVersion`.
- Run `npm run game:check -- games/<id>` until it passes (full run).
- **One game per PR, nothing outside `games/<id>/`.** CI enforces this and posts the validator report as the job
  summary.
- After review and merge, an approver runs the approval workflow. Only approved versions can be installed. An
  update = bump `engine.version` + a new PR; every version is reviewed. Version numbers are never reused.
- Original designs only: genre mechanics are fine, recreations of branded games are not. You must have the
  right to license everything you submit. Malicious or infringing games are revoked.
