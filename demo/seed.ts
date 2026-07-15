/**
 * Nạp dữ liệu GIẢ vào một database demo, để quay màn hình tracker mà không để
 * lộ hồ sơ thật (tên công ty thật, nội dung thư, mail nhà tuyển dụng).
 *
 * Chạy:
 *   DB_PATH=data/demo.db bun run demo/seed.ts
 *   DB_PATH=data/demo.db POLL_MINUTES=0 bun run src/server.ts
 *
 * Toàn bộ công ty, người và email dưới đây đều bịa.
 */
import { insertApp, insertOutbox, setStatus } from '../src/db';

// Chặn tuyệt đối việc seed đè lên database thật.
const DB_PATH = process.env.DB_PATH ?? 'data/tracker.db';
if (DB_PATH === 'data/tracker.db') {
  console.error('\n  \x1b[31mTừ chối chạy.\x1b[0m Chưa đặt DB_PATH — sẽ ghi đè database thật.\n');
  console.error('  Chạy lại:  DB_PATH=data/demo.db bun run demo/seed.ts\n');
  process.exit(1);
}

const ngay_truoc = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const HO_SO = [
  { company: 'Công ty CP Giải pháp Bán lẻ Minh Phát', role: 'AI Automation Engineer', channel: 'email' as const, cv_version: 'AI', match_score: 82, applied_at: ngay_truoc(21), status: 'offer' as const, salary: '25–32 triệu', recruiter: 'Trần Thu Hà', jd_url: 'https://example.com/jobs/1', notes: 'Luồng đối soát đơn Shopee ↔ kho.' },
  { company: 'Nền tảng Giáo dục EduBridge', role: 'AI Workflow Developer', channel: 'email' as const, cv_version: 'AI', match_score: 74, applied_at: ngay_truoc(14), status: 'interview' as const, salary: '20–28 triệu', recruiter: 'Nguyễn Minh Khoa', jd_url: 'https://example.com/jobs/2', notes: 'Chatbot tư vấn tuyển sinh + phân loại mail phụ huynh.' },
  { company: 'Chuỗi F&B Hạt Nắng', role: 'Automation Engineer (n8n)', channel: 'portal' as const, cv_version: 'AI', match_score: 68, applied_at: ngay_truoc(9), status: 'screening' as const, salary: null, recruiter: null, jd_url: 'https://example.com/jobs/3', notes: 'Nối POS ↔ Google Sheets ↔ Zalo OA.' },
  { company: 'Logistics Đông Dương', role: 'AI Engineer (RAG)', channel: 'email' as const, cv_version: 'AI', match_score: 61, applied_at: ngay_truoc(26), status: 'rejected' as const, salary: null, recruiter: 'Lê Quốc Bảo', jd_url: 'https://example.com/jobs/4', notes: 'Chốt: cần 3 năm kinh nghiệm.' },
  { company: 'Công ty TNHH Nội thất An Cư', role: 'Workflow Developer', channel: 'portal' as const, cv_version: 'AI', match_score: 57, applied_at: ngay_truoc(17), status: 'applied' as const, salary: null, recruiter: null, jd_url: 'https://example.com/jobs/5', notes: 'Chưa hồi âm — sẽ tự chuyển sang "im ắng" sau 10 ngày.' },
];

for (const h of HO_SO) {
  // insertApp luôn ghi mốc đầu là 'applied', rồi đẩy dần lên để events/funnel có thật.
  const duong_di: Record<string, string[]> = {
    offer: ['screening', 'interview', 'offer'],
    interview: ['screening', 'interview'],
    screening: ['screening'],
    rejected: ['rejected'],
    applied: [],
  };
  const id = insertApp({ ...h, status: 'applied' });
  for (const buoc of duong_di[h.status] ?? []) setStatus(id, buoc as never, 'manual');
}

insertOutbox({
  company: 'Công ty CP Thương mại Điện tử Sao Việt',
  role: 'AI Automation Engineer (Freelance)',
  channel: 'email',
  recruiter: 'Phạm Ngọc Anh',
  cv_file: 'cv/demo_cv.pdf',
  cv_version: 'AI',
  match_score: 79,
  jd_url: 'https://example.com/jobs/6',
  jd_text: 'Xây luồng tự động hoá: n8n, OpenAI API, Python, Webhooks, JSON. Docker là điểm cộng.',
  subject: '[Freelance AI Workflow] - Nguyen Van A',
  body: 'Thư đã soạn sẵn — chờ người xem lại và bấm gửi. Không có luồng nào tự gửi.',
  salary: '5–10 triệu/luồng',
  source: 'demo',
  notes: 'Bản nháp nằm chờ trong hàng đợi. Chỉ thành hồ sơ thật khi người bấm "Đã nộp".',
});

console.log(`\n  \x1b[32m✓\x1b[0m Đã nạp ${HO_SO.length} hồ sơ giả + 1 bản nháp vào \x1b[1m${DB_PATH}\x1b[0m\n`);
console.log(`  Bật tracker:  \x1b[1mDB_PATH=${DB_PATH} POLL_MINUTES=0 bun run src/server.ts\x1b[0m`);
console.log(`  \x1b[2mPOLL_MINUTES=0 để không đụng vào hộp thư thật.\x1b[0m\n`);
