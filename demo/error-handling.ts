/**
 * DEMO: guardrail khi API bên thứ ba hỏng.
 *
 * Chạy:  bun run demo/error-handling.ts
 *
 * Tiêm lỗi giả vào ĐÚNG hàm withRetry() mà production dùng — không gọi mạng,
 * không cần API key, không tốn tiền, và chạy lại lần nào cũng ra y hệt.
 * An toàn để quay màn hình.
 */
import { LlmError, withRetry } from '../src/llm';

const OK = '\x1b[32m', LOI = '\x1b[31m', VANG = '\x1b[33m', MO = '\x1b[2m', HET = '\x1b[0m';

interface Kich_ban {
  ten: string;
  giai_thich: string;
  loi: () => LlmError;
  thanh_cong_o_lan?: number; // lần gọi thứ mấy thì thành công
}

const KICH_BAN: Kich_ban[] = [
  {
    ten: 'API key sai (401)',
    giai_thich: 'Lỗi FATAL → dừng ngay, KHÔNG thử lại',
    loi: () => new LlmError('gemini 401: API key not valid', 401, false),
  },
  {
    ten: 'Bị chặn tốc độ (429)',
    giai_thich: 'Lỗi RETRYABLE → thử lại có trần, backoff luỹ thừa',
    loi: () => new LlmError('gemini 429: quota exceeded', 429, true),
  },
  {
    ten: 'Hết giờ (timeout)',
    giai_thich: 'Retryable nhưng có NGÂN SÁCH RIÊNG, ít lần hơn 429',
    loi: () => new LlmError('gemini: quá 90000ms không phản hồi', undefined, true, true),
  },
  {
    ten: 'Server lỗi tạm (503) rồi hồi',
    giai_thich: 'Thử lại và thành công ở lần 2 — luồng không chết',
    loi: () => new LlmError('gemini 503: service unavailable', 503, true),
    thanh_cong_o_lan: 2,
  },
];

console.log(`\n  GUARDRAIL — API bên thứ ba SẼ hỏng, luồng không được chết theo\n`);
console.log('  ' + '─'.repeat(76));

for (const kb of KICH_BAN) {
  let so_lan = 0;
  const t0 = performance.now();

  console.log(`\n  ${kb.ten.padEnd(26)} ${MO}${kb.giai_thich}${HET}`);

  try {
    const kq = await withRetry(async () => {
      so_lan++;
      const moc = (performance.now() - t0).toFixed(0).padStart(4);
      if (kb.thanh_cong_o_lan && so_lan >= kb.thanh_cong_o_lan) {
        console.log(`    ${MO}+${moc}ms${HET}  lần ${so_lan} → ${OK}200 OK${HET}`);
        return { diem: 72 };
      }
      console.log(`    ${MO}+${moc}ms${HET}  lần ${so_lan} → ${LOI}hỏng${HET}`);
      throw kb.loi();
    });
    console.log(`    ${OK}✓ Hồi phục${HET} sau ${so_lan} lần gọi — trả về ${JSON.stringify(kq)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.log(`    ${VANG}⊘ Bỏ cuộc${HET} sau ${so_lan} lần gọi — báo lỗi sạch, không crash`);
    console.log(`    ${MO}"${msg.slice(0, 62)}"${HET}`);
  }
}

console.log('\n  ' + '─'.repeat(76));
console.log(`\n  ${'\x1b[1m'}Ba quyết định đằng sau bảng trên:${HET}\n`);
console.log(`  1. ${'\x1b[1m'}401 không thử lại.${HET} Key sai thì gọi 3 lần vẫn sai — chỉ tốn thêm thời gian`);
console.log(`     và vẫn có thể bị tính tiền. Fatal: 400, 401, 402, 403, 404.`);
console.log(`  2. ${'\x1b[1m'}Timeout có ngân sách riêng, ít hơn 429.${HET} Request chậm vì model đang sinh`);
console.log(`     output dài sẽ chậm y hệt lần sau — thử lại 3 lần chỉ nhân ba thời gian chờ.`);
console.log(`  3. ${'\x1b[1m'}Bỏ cuộc là một kết cục hợp lệ.${HET} Luồng trả lỗi sạch cho tầng trên quyết,`);
console.log(`     không nuốt lỗi và không giả vờ có kết quả.\n`);
console.log(`  ${MO}Trần cứng: tối đa ${process.env.LLM_MAX_RETRIES ?? 2} lần thử lại. Không có vòng lặp nào chạy vô hạn.${HET}\n`);
