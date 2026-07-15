/**
 * DEMO: tối ưu chi phí token — bộ lọc offline chạy TRƯỚC khi gọi LLM.
 *
 * Chạy:  bun run demo/cost-control.ts
 *
 * Không đọc database, không gọi mạng, không cần API key. An toàn để quay màn hình.
 *
 * Demo này cố tình gồm cả ca bộ lọc KHÔNG chặn (JD kế toán) — xem docstring
 * trong src/prefilter.ts: đó là đánh đổi có chủ ý, không phải bug.
 */
import { prefilter } from '../src/prefilter';

// Hồ sơ rút gọn — chỉ danh sách công nghệ, không có thông tin cá nhân.
const CV = `
Python, TypeScript, C++. PyTorch, Hugging Face Transformers, PhoBERT.
LLM, RAG, GraphRAG, Gemini API, OpenAI API, prompt engineering, tool-calling.
FAISS, bge-m3 embeddings. OpenCV, YOLO, EfficientNet, MediaPipe.
n8n, Playwright, Docker, Linux, SQL, PostgreSQL, Next.js, Node.js.
`;

const JDS: Array<{ nhan: string; text: string }> = [
  {
    nhan: 'AI Automation Engineer',
    text: `Xây dựng luồng tự động hoá cho doanh nghiệp. Yêu cầu: thành thạo n8n
      hoặc Zapier, tích hợp OpenAI API vào workflow, viết Python để xử lý dữ liệu,
      hiểu Webhooks / REST API / JSON. Biết Docker là điểm cộng.`,
  },
  {
    nhan: 'Senior Java Backend',
    text: `Phát triển hệ thống backend cho ngân hàng. Yêu cầu: Java 11+, Spring
      Boot, Kotlin, Laravel, PHP, MySQL, Oracle. Kinh nghiệm Jenkins là lợi thế.`,
  },
  {
    nhan: 'Kế toán trưởng',
    text: `Phụ trách kế toán tổng hợp, lập báo cáo tài chính theo quý. Yêu cầu:
      thành thạo MISA, Fast Accounting, Excel nâng cao, chứng chỉ CPA, nắm vững
      Thông tư 200 và luật thuế hiện hành.`,
  },
];

const USD_PER_CALL = 0.002; // tham chiếu gemini-2.5-flash, chỉ để ước lượng bậc độ lớn

// Làm nóng JIT — lần gọi đầu của Bun tốn ~18ms, không đại diện cho chi phí thật.
prefilter(CV, 'python docker');

console.log('\n  BỘ LỌC OFFLINE — chặn bớt JD TRƯỚC khi tốn một lần gọi LLM\n');
console.log('  ' + '─'.repeat(74));

let goiLLM = 0;
let chan = 0;
const dsMs: number[] = [];

for (const { nhan, text } of JDS) {
  const t0 = performance.now();
  const r = prefilter(CV, text);
  const ms = performance.now() - t0;
  dsMs.push(ms);
  r.skip ? chan++ : goiLLM++;

  const ket_qua = r.skip
    ? '\x1b[31m✗ CHẶN\x1b[0m    → 0 token, không gọi API'
    : '\x1b[32m✓ CHO QUA\x1b[0m → tốn 1 lần gọi LLM';

  console.log(`\n  ${nhan.padEnd(24)} ${ket_qua}   \x1b[2m${ms.toFixed(2)}ms\x1b[0m`);
  console.log(
    `  ${' '.repeat(24)} JD nêu ${r.jdTech.length} công nghệ${r.jdTech.length ? ': ' + r.jdTech.slice(0, 6).join(', ') : ''}`,
  );
  console.log(
    `  ${' '.repeat(24)} trùng hồ sơ: ${r.overlap.length ? '\x1b[32m' + r.overlap.join(', ') + '\x1b[0m' : '\x1b[2m(không có)\x1b[0m'}`,
  );
}

const tb = dsMs.reduce((a, b) => a + b, 0) / dsMs.length;
console.log('\n  ' + '─'.repeat(74));
console.log(`\n  ${JDS.length} JD  →  chặn offline ${chan}, gọi LLM ${goiLLM}`);
console.log(`  Bộ lọc mất trung bình \x1b[1m${tb.toFixed(2)}ms\x1b[0m/JD — rẻ hơn một lần gọi API (~25s, ~$${USD_PER_CALL}) khoảng 4 bậc độ lớn.\n`);

console.log('  \x1b[1mĐiều bộ lọc KHÔNG làm — và vì sao tôi để vậy:\x1b[0m');
console.log('  JD "Kế toán trưởng" \x1b[33mvẫn lọt qua\x1b[0m và vẫn tốn 1 lần gọi LLM, vì nó không chứa');
console.log('  token công nghệ nào để mà đối chiếu. Tôi \x1b[1mkhông\x1b[0m thêm luật "0 token → chặn":');
console.log('  một JD tiếng Việt viết "kỹ sư trí tuệ nhân tạo, xây dựng mô hình học sâu"');
console.log('  cũng có 0 token — luật đó sẽ giết đúng loại JD cần nhất.\n');
console.log('  \x1b[2mFail open: chặn nhầm 1 JD hợp lệ đắt hơn nhiều so với thừa 1 lần gọi API $0.002.');
console.log('  Chỉ so khớp tên công nghệ nên bộ lọc bất biến ngôn ngữ — JD Việt, hồ sơ Anh vẫn khớp.\x1b[0m\n');
