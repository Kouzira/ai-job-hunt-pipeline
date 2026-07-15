/**
 * DEMO: phân loại email nhà tuyển dụng bằng luật — 0 lần gọi LLM.
 *
 * Chạy:  bun run demo/email-triage.ts
 *
 * Toàn bộ email dưới đây là BỊA để demo. Không đọc hộp thư thật, không chạm
 * database, không gọi mạng. An toàn để quay màn hình.
 */
import { classify, isAcknowledgement } from '../src/classify';
import type { InboxEvent } from '../src/types';

const mail = (subject: string, snippet: string): InboxEvent => ({
  messageId: `<demo-${Math.random().toString(36).slice(2)}@example.com>`,
  from: 'hr@example.com',
  subject,
  snippet,
  receivedAt: new Date().toISOString(),
});

const HOP_THU: Array<{ ghi_chu: string; email: InboxEvent }> = [
  {
    ghi_chu: 'Mời phỏng vấn — thẳng thắn',
    email: mail('Thư mời phỏng vấn vị trí AI Engineer', 'Chúng tôi mời bạn tham gia phỏng vấn vào 14h thứ Năm.'),
  },
  {
    ghi_chu: 'BẪY: từ chối có chứa chữ "phỏng vấn"',
    email: mail('Kết quả ứng tuyển', 'Rất tiếc, bạn chưa vượt qua vòng phỏng vấn kỹ thuật lần này.'),
  },
  {
    ghi_chu: 'BẪY: mail tự động + lời mời thật trong cùng một thư',
    email: mail('Cảm ơn bạn đã ứng tuyển', 'Cảm ơn đã ứng tuyển. Chúng tôi muốn mời bạn dự phỏng vấn tuần sau.'),
  },
  {
    ghi_chu: 'Mail tự động thuần tuý',
    email: mail('Cảm ơn bạn đã ứng tuyển', 'Chúng tôi đã nhận được hồ sơ và đang xem xét. Vui lòng chờ phản hồi.'),
  },
  {
    ghi_chu: 'Offer',
    email: mail('Thư mời nhận việc', 'Chúng tôi vui mừng gửi bạn thư mời nhận việc vị trí AI Engineer.'),
  },
  {
    ghi_chu: 'Không rõ — newsletter',
    email: mail('Bản tin việc làm tuần này', '20 vị trí mới ngành CNTT đang chờ bạn khám phá.'),
  },
];

const MAU: Record<string, string> = {
  rejected: '\x1b[31m',
  offer: '\x1b[32m',
  interview: '\x1b[36m',
  final: '\x1b[35m',
  screening: '\x1b[33m',
};

console.log('\n  PHÂN LOẠI EMAIL BẰNG LUẬT — không token, không gọi API\n');
console.log('  ' + '─'.repeat(76));

let tu_quyet = 0;
let chuyen_nguoi = 0;
const t0 = performance.now();

for (const { ghi_chu, email } of HOP_THU) {
  const sig = classify(email);
  const ack = isAcknowledgement(email);

  // classify() trả null cho HAI tình huống khác hẳn nhau — isAcknowledgement()
  // là thứ phân biệt: mail tự động = "không có gì để làm" (xong, im lặng),
  // còn lại = "tôi không biết" (phải đẩy cho người).
  let ket_qua: string;
  if (sig) {
    ket_qua = `${MAU[sig.status] ?? ''}${sig.status.toUpperCase().padEnd(10)}\x1b[0m tin cậy ${sig.confidence}`;
    tu_quyet++;
  } else if (ack) {
    ket_qua = `\x1b[2mmail tự động — không đổi trạng thái\x1b[0m`;
    tu_quyet++;
  } else {
    ket_qua = `\x1b[33m(không biết)\x1b[0m → đẩy cho người xem`;
    chuyen_nguoi++;
  }

  console.log(`\n  \x1b[2m${ghi_chu}\x1b[0m`);
  console.log(`  "${email.subject}"`);
  console.log(`  → ${ket_qua}${ack ? '   \x1b[2m[+ đóng dấu đã-nhận-hồ-sơ]\x1b[0m' : ''}`);
}

const ms = performance.now() - t0;
console.log('\n  ' + '─'.repeat(76));
console.log(`\n  ${HOP_THU.length} email  →  tự quyết ${tu_quyet}, chuyển người ${chuyen_nguoi}   \x1b[2mtổng ${ms.toFixed(2)}ms, 0 token\x1b[0m\n`);

console.log('  \x1b[1mHai cái bẫy ở trên là lý do tôi dùng luật có trọng số, không phải if/else:\x1b[0m');
console.log('  • "rất tiếc… chưa vượt qua vòng \x1b[4mphỏng vấn\x1b[0m" dính CẢ hai luật.');
console.log('    từ-chối (10) > phỏng-vấn (8) → ra \x1b[31mREJECTED\x1b[0m. Đúng.');
console.log('  • "cảm ơn đã ứng tuyển… \x1b[4mmời bạn dự phỏng vấn\x1b[0m" cũng dính cả hai.');
console.log('    mail-tự-động (7) < phỏng-vấn (8) → ra \x1b[36mINTERVIEW\x1b[0m. Nếu xếp ngược,');
console.log('    hệ thống sẽ \x1b[31mnuốt mất một thư mời phỏng vấn thật\x1b[0m.\n');
console.log('  \x1b[1mVà "không phân loại được" được tách làm hai nghĩa:\x1b[0m');
console.log('  • mail tự động → \x1b[2mkhông có gì để làm\x1b[0m, im lặng, chỉ đóng dấu đã-nhận-hồ-sơ.');
console.log('  • newsletter   → \x1b[33mkhông biết\x1b[0m, đẩy cho người. Không đoán bừa.');
console.log('  \x1b[2mGộp hai cái này làm một là cách nhanh nhất để hệ thống vừa ồn vừa bỏ sót.\x1b[0m\n');
