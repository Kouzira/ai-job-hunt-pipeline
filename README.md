# ai-job-hunt-pipeline

Một pipeline đi từ tin tuyển dụng đến kết quả được theo dõi, chạy hoàn toàn trên máy cá nhân: scrape các portal việc làm Việt Nam → chấm CV với JD → sinh sẵn CV và thư ứng tuyển → theo dõi hồ sơ qua Gmail.

**Không bao giờ tự gửi gì cho nhà tuyển dụng.** Máy dừng lại đúng một bước trước khi gửi.

## Kiến trúc: hai thế giới, một điểm nối

Repo này là hai nửa được gộp lại, chia nhau ở **ranh giới nộp hồ sơ**:

```
DRAFT-WORLD  (search/)                    TRACKING-WORLD  (src/)
scrape → rank → /apply                    /api/score · SQLite · Gmail IMAP
  tìm việc, chấm fit, soạn CV+thư    ──►   POST /api/outbox  ──►  "Sẵn sàng gửi"
                                                                        │
                                                        bạn bấm "Đã nộp" ▼
                                                              applications (status='applied')
                                                                        │
                                          📧 Gmail tự động · ⏱ stale suy ra · ✍ tay
```

Chỉ có **một** handoff duy nhất: `POST /api/outbox`. Draft nằm ở bảng riêng và chỉ trở thành một hồ sơ được theo dõi khi con người bấm "Đã nộp" — nên funnel analytics không bị bẩn bởi draft chưa gửi.

Handoff là HTTP chứ không phải gọi hàm, dù chung một repo: `/apply` chạy trong tiến trình Claude Code còn tracker là process server riêng. Gọi hàm trực tiếp nghĩa là hai writer trên cùng một file SQLite.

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

Phần draft-world chạy qua Claude Code **từ chính thư mục gốc này** (không phải từ `search/`), vì `.claude/commands` nằm ở gốc:

```bash
# tìm việc: scraper zero-dep, chạy thẳng bằng bun
bun run search/.agents/skills/itviec-search/cli/src/cli.ts search -q "ai engineer" -l "Ho Chi Minh" --jobage 14 --format table

# rồi trong Claude Code, với tracker đang chạy:
/apply <url>       # chấm fit → soạn CV+thư → đẩy vào hàng "Sẵn sàng gửi"
```

Sinh CV/thư cần LaTeX (**lualatex** cho CV, **xelatex** cho thư). Không có thì `/apply` vẫn chạy hết phần chấm điểm và soạn `.tex`, chỉ không ra được PDF.

> **Cảnh báo, thư tiếng Việt:** font Lato/Raleway bundled trong `search/cover_letters/OpenFonts/` là của repo gốc (thị trường Đan Mạch, chỉ cần æ/ø/å) và **thiếu phần lớn dấu tiếng Việt** — Lato-Lig thiếu 24/32 ký tự thường dùng, kể cả `đ`; Raleway-Medium thiếu 21/32. xelatex **không báo lỗi**: nó vẫn in `Output written (1 page)`, exit 0, rồi lặng lẽ nuốt ký tự, nên "Nguyễn Vũ" ra "Nguyn V". Luôn mở PDF ra nhìn, đừng tin exit code.
>
> Cách vá: `cover.cls` hardcode `Raleway-Medium` ngay bên trong `\lettercontent` (dòng 97), `\closing` (99) và `\signature` (101), nên `\setmainfont` **không** với tới thân thư. Phải `\renewcommand` cả ba macro sang một font có đủ bảng chữ tiếng Việt, và ép font trong đối số của `\namesection`.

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

**Cache.** Hash `sha256(model + cvText + jdText)`. Cùng CV, cùng JD, cùng model thì không gọi lại API. Chấm lại 30 JD không tốn thêm đồng nào. Cache hit ~7ms.

**Lọc offline trước khi tốn tiền.** `src/prefilter.ts` đối chiếu tech token giữa CV và JD *trước* khi gọi LLM. Token cố ý chọn loại bất biến ngôn ngữ (`pytorch`, `fastapi`, `k8s`) vì JD tiếng Việt còn CV tiếng Anh; các token mơ hồ như `cv`, `go`, `r` bị loại khỏi từ điển. JD nêu ≥4 công nghệ mà CV không dính cái nào → trả `skip` trong ~5ms, không tốn một token nào. Fail-open: JD quá ngắn hoặc không parse được thì vẫn cho qua LLM. `force: true` để bỏ qua bộ lọc.

**Guardrail.** `src/llm.ts` không dùng SDK nên tự lo: timeout có trần, retry có trần, và phân biệt lỗi chết (400/401/403/404 — gọi lại chỉ tốn thêm tiền) với lỗi tạm (429/5xx/timeout). Timeout mặc định 90s là **đo** chứ không đoán: trên `gemini-2.5-flash`, JD 4.3k ký tự mất ~25s, JD 8.3k ký tự mất ~33s. Timeout có ngân sách retry riêng và ít hơn, vì request chậm vì model đang sinh thì lần sau vẫn chậm y hệt.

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
TRACKING-WORLD
  src/types.ts      Status, state machine, InboxEvent
  src/classify.ts   regex có trọng số → Signal | null
  src/match.ts      email → application | null
  src/db.ts         SQLite thuần, không ORM
  src/inbox.ts      IMAP poll (readOnly)
  src/cv.ts         LaTeX/md/txt -> text
  src/prefilter.ts  lọc offline trước LLM
  src/llm.ts        Anthropic + Gemini, fetch thuần, không SDK
  src/score.ts      prompt chấm điểm + cache
  src/server.ts     Bun.serve, bind 127.0.0.1
  public/index.html

DRAFT-WORLD
  search/job_scraper/          scraper ITviec/VietnamWorks/TopDev/LinkedIn
  search/.agents/skills/       CLI tìm việc, dựng trên _scraper-core dùng chung
  search/cover_letters/        template LaTeX (cover.cls)
  search/templates/            template CV / thư đã đăng ký
  .claude/commands/            /apply /rank /outcome /setup /interview ...
  .claude/skills/              định nghĩa skill cho Claude Code
```

`setStatus()` trong `db.ts` là **đường duy nhất** được phép đổi status, và nó luôn ghi kèm một `event`. Không update `applications.status` trực tiếp ở bất kỳ đâu khác.

`.claude/` nằm ở gốc chứ không ở trong `search/` vì Claude Code chỉ đọc `<root>/.claude` và không đệ quy xuống thư mục con.

## Ghi công

`search/` bắt nguồn từ [MadsLorentzen/ai-job-search](https://github.com/MadsLorentzen/ai-job-search) (giấy phép MIT, xem `search/LICENSE`), được fork và sửa cho thị trường Việt Nam: 4 scraper portal VN gộp lên một `_scraper-core` dùng chung, khớp từ khoá song ngữ (trí tuệ nhân tạo↔AI), lương tháng 13 là mặt bằng chứ không phải phúc lợi, và quick-apply qua email cho các portal không có luồng cover letter chính thức. Phần tracker (`src/`, `public/`) là code gốc của repo này.
