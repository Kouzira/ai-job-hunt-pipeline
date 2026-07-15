# demo/

Ba script chạy độc lập để xem cơ chế bên trong pipeline mà **không cần** API key,
**không** gọi mạng và **không** chạm vào database thật.

**Windows:** nhấp đúp `demo.bat` ở thư mục gốc — có menu, không cần gõ lệnh.

```bash
bun run demo/cost-control.ts     # bộ lọc offline: chặn bớt JD trước khi tốn token
bun run demo/email-triage.ts     # phân loại mail nhà tuyển dụng bằng luật, 0 token
bun run demo/error-handling.ts   # guardrail khi API bên thứ ba hỏng
```

Toàn bộ dữ liệu trong đây là **bịa**. Chúng import đúng các hàm production
(`src/prefilter.ts`, `src/classify.ts`, `src/llm.ts`) chứ không mô phỏng lại —
nên nếu hành vi đổi, demo đổi theo.

`error-handling.ts` tiêm lỗi giả vào chính `withRetry()` thay vì chọc API thật:
chạy lại lần nào cũng ra y hệt, và không tốn tiền.

## Chạy tracker với database riêng

`DB_PATH` trỏ server sang một database khác, để dữ liệu thật (tên công ty, nội
dung thư, mail nhà tuyển dụng) không lên màn hình:

```bash
DB_PATH=data/demo.db POLL_MINUTES=0 bun run src/server.ts
```

`POLL_MINUTES=0` tắt luôn vòng lặp đọc Gmail.
