# job-tracker

Theo dõi hồ sơ ứng tuyển, chạy hoàn toàn trên máy cá nhân. Đọc Gmail qua IMAP để **đề xuất** cập nhật trạng thái — không bao giờ tự đổi.

## Vì sao local-only

Gmail API dùng `gmail.readonly` là **restricted scope**: app truy cập dữ liệu này từ server phải qua đánh giá bảo mật CASA hằng năm bởi bên thứ ba do Google chỉ định, chi phí vài trăm đến vài nghìn USD/năm. Ngoại lệ chỉ áp dụng cho personal use / development.

Chạy local bằng **IMAP + App Password** thì bỏ qua toàn bộ: không Google Cloud project, không OAuth consent screen, không CASA, không token hết hạn sau 7 ngày.

Nếu sau này mở cho người khác dùng, đừng đụng vào Gmail API — chuyển sang **email forwarding** (mỗi user một địa chỉ `u_xxx@inbox.domain`, họ tự tạo filter forward). Interface `InboxEvent` giữ nguyên, `classify` và `match` không phải sửa một dòng.

## Cài đặt

```bash
bun install
cp .env.example .env
```

Tạo App Password: bật 2FA cho tài khoản Google → https://myaccount.google.com/apppasswords → dán vào `.env`.

```bash
bun start          # http://127.0.0.1:4321
bun run poll       # đọc mail một lần, in kết quả ra terminal
```

Server chỉ bind `127.0.0.1`. Không truy cập được từ máy khác trong LAN.

## Nguyên tắc thiết kế

**Đề xuất, không tự động.** Email đến sinh ra một `suggestion`, hiện banner vàng ở đầu trang, bạn bấm xác nhận. False positive rất đắt: mail "cảm ơn đã ứng tuyển, sẽ liên hệ nếu phù hợp" mà bị đọc thành `interview` khiến bạn ngừng follow-up. Mail mời phỏng vấn vòng 2 bị đọc thành `rejected` thì mất hẳn cơ hội. Một cú click rẻ hơn nhiều so với một cơ hội mất.

**Rules trước, không LLM.** `src/classify.ts` bắt được ~85% mail thật với regex có trọng số. Deterministic, test được, chạy offline, không tốn token. Thứ tự trọng số có chủ đích:

| Loại | Weight | Lý do |
|---|---|---|
| `rejected` | 10 | "rất tiếc bạn chưa vượt qua vòng **phỏng vấn**" — phải thắng `interview` |
| `offer` | 10 | |
| ack tự động | 9 | "cảm ơn đã ứng tuyển, hồ sơ đang được **đánh giá**" — phải thắng `screening` |
| `final` | 8 | |
| `interview` | 8 | |
| `screening` | 6 | |

Không match rule nào → trả `null`, bỏ qua. Muốn thêm LLM fallback thì cắm vào đúng chỗ đó, chỉ tạo suggestion khi `confidence > 0.8`.

**Không đoán bừa khi match.** `src/match.ts` thử theo thứ tự: domain đã học → tên công ty trong subject → tên công ty trong domain. Không match được thì đẩy vào mục "chưa gán", bạn gán tay một lần, hệ thống ghi lại domain đó (`app_domains`) và lần sau tự nhận.

**State machine chỉ tiến.** `isValidTransition` chặn lùi status và chặn hồ sơ đã đóng. Mail follow-up cũ về muộn không làm hỏng dữ liệu.

**Không lưu nội dung email.** Chỉ lưu `message_id`, `from`, `subject`, `received_at`. Snippet chỉ tồn tại trong RAM lúc classify. Subject được lưu vì đó là *lý do* của đề xuất — bạn cần thấy nó để quyết định.

**IMAP mở readOnly.** Không đánh dấu `\Seen`, inbox thật không bị đụng vào.

## Chấm CV với JD bằng LLM

Import CV (`.tex` / `.md` / `.txt`) → dán JD → LLM chấm điểm 0-100 và chỉ ra chính xác thiếu gì.

CV LaTeX được parse thẳng từ nguồn (`src/cv.ts`), không cần thư viện PDF.

**BYOK.** Key do bạn nhập, lưu ở `data/tracker.db` trên máy bạn. Không muốn ghi xuống đĩa thì đặt `LLM_API_KEY` trong `.env` — `.env` luôn được ưu tiên. Hỗ trợ Anthropic và Gemini, gọi bằng `fetch` thuần, không SDK.

**Cache.** Hash `sha256(model + cvText + jdText)`. Cùng CV, cùng JD, cùng model thì không gọi lại API. Chấm lại 30 JD không tốn thêm đồng nào.

### Prompt được viết để khắt khe

Mặc định LLM chấm rất hào phóng. `src/score.ts` chống lại điều đó:

- **Chỉ tính thứ CV nói rõ.** "Python" không suy ra "FastAPI". "Node.js" không suy ra "TypeScript".
- **Số năm kinh nghiệm là trần cứng.** JD đòi 2+ năm mà bạn có 1 năm → điểm không vượt quá 55, dù skill khớp hoàn toàn. JD đòi 3+ năm → trần 40.
- **Không thưởng điểm cho kỹ năng ấn tượng nhưng lạc đề.** GraphRAG không giúp gì cho một vị trí BA thuần tài liệu.
- **`verdict` được tính lại ở code, không tin model.** `score >= 70` → apply. Model không thể vừa chấm 50 vừa bảo "nên nộp".
- **`cv_fixes` phải sửa được ngay** — "Thêm 'FastAPI' vào Skills nếu thực sự đã dùng", không phải "nên làm nổi bật kinh nghiệm hơn". Và không gợi ý bịa thêm thứ bạn không có.

Chấm xong, nếu gán vào một hồ sơ thì `match_score` và `jd_text` được ghi lại — về sau đối chiếu được: **điểm AI chấm có tương quan với việc thực sự được gọi phỏng vấn không?** Sau 30 hồ sơ, đó là câu trả lời cho việc ngưỡng 70% của bạn đúng hay sai.

## Analytics

Tính từ bảng `events`, không phải từ `status` hiện tại. Quan trọng: một hồ sơ bị từ chối *sau khi* phỏng vấn vẫn phải tính là đã phỏng vấn — nếu tính theo status hiện tại thì tỉ lệ PV sẽ sai.

Chỉ số đáng nhìn nhất là **PV / phản hồi**. Nó tách bạch hai vấn đề khác nhau:

- Tỉ lệ phản hồi thấp → **CV không qua được vòng lọc**. Sửa CV, sửa keyword.
- PV/phản hồi thấp → **CV qua được nhưng phỏng vấn chưa tốt**. Luyện phỏng vấn.

`timeToFirstResponse` tách theo kênh nộp. Sau một tháng bạn biết Email trực tiếp hay Portal cho phản hồi nhanh hơn — dữ liệu đó đáng giá hơn phần còn lại của tracker.

## Cấu trúc

```
src/types.ts     Status, state machine, InboxEvent
src/classify.ts  regex có trọng số → Signal | null
src/match.ts     email → application | null
src/db.ts        SQLite thuần, không ORM
src/inbox.ts     IMAP poll (readOnly)
src/cv.ts        LaTeX/md/txt -> text
src/llm.ts       Anthropic + Gemini, fetch thuần, không SDK
src/score.ts     prompt chấm điểm + cache
src/server.ts    Bun.serve, bind 127.0.0.1
public/index.html
```

`setStatus()` trong `db.ts` là **đường duy nhất** được phép đổi status, và nó luôn ghi kèm một `event`. Không update `applications.status` trực tiếp ở bất kỳ đâu khác.

## Merge vào ai-job-search-vn

Đổi `bun:sqlite` sang Postgres, giữ nguyên schema. `InboxEvent` là ranh giới — scraper đẩy job vào, inbox đẩy mail vào, cùng một pipeline `match → classify → suggest`.
