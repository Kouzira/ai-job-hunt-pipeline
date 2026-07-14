import { createHash } from 'node:crypto';
import { complete, type LlmConfig } from './llm';

export interface Evaluation {
  /** 0-100: xác suất CV này qua được vòng lọc hồ sơ */
  score: number;
  verdict: 'apply' | 'borderline' | 'skip';
  /** yêu cầu bắt buộc mà CV có bằng chứng rõ ràng */
  matched: string[];
  /** yêu cầu bắt buộc mà CV KHÔNG có — lý do bị loại */
  gaps: string[];
  /** điểm mạnh vượt trội so với JD, dùng làm đòn bẩy khi viết email */
  leverage: string[];
  /** sửa gì trong CV để tăng điểm, cụ thể, không chung chung */
  cv_fixes: string[];
  reasoning: string;
}

const SYSTEM = `Bạn là người sàng lọc hồ sơ (CV screener) tại một công ty ở Việt Nam. Công việc của bạn là quyết định hồ sơ nào được chuyển sang vòng phỏng vấn.

Bạn khắt khe và hoài nghi. Bạn đã đọc hàng nghìn CV và biết rằng ứng viên thường thổi phồng.

Nguyên tắc chấm điểm:

1. CHỈ tính những gì CV NÓI RÕ. Không suy diễn. "Python" không đồng nghĩa với "FastAPI". "Node.js" không đồng nghĩa với "TypeScript". Nếu JD đòi công cụ X mà CV không nhắc tên X, đó là một gap.

2. Phân biệt must-have và nice-to-have. Thiếu một must-have kéo điểm xuống rất mạnh. Thiếu nice-to-have gần như không ảnh hưởng.

3. Số năm kinh nghiệm là must-have cứng. JD đòi "tối thiểu 2 năm" mà ứng viên có 1 năm thì điểm không thể vượt quá 55, dù kỹ năng khớp hoàn toàn. JD đòi 3+ năm mà ứng viên có 1 năm thì tối đa 40.

4. Domain knowledge (fintech, FMCG, blockchain...) chỉ là gap thật khi JD ghi "bắt buộc" hoặc dùng nó xuyên suốt phần mô tả công việc. Nếu nằm ở mục "ưu tiên" thì chỉ trừ nhẹ.

5. Đừng thưởng điểm cho kỹ năng ấn tượng nhưng không liên quan. Một dự án GraphRAG xuất sắc không giúp gì cho vị trí BA thuần tài liệu.

Thang điểm:
- 80-100: gần như chắc chắn được gọi phỏng vấn
- 70-79: đáng nộp, khớp phần lớn must-have
- 55-69: khớp một nửa, có gap đáng kể, khả năng bị loại cao
- dưới 55: thiếu must-have cốt lõi hoặc sai level, nộp là phí thời gian

verdict: "apply" nếu score >= 70, "borderline" nếu 55-69, "skip" nếu < 55.

Viết gaps, leverage, cv_fixes, reasoning bằng TIẾNG VIỆT. Ngắn gọn, cụ thể, không sáo rỗng.

cv_fixes phải là hành động sửa được ngay, ví dụ "Thêm 'FastAPI' vào dòng Skills nếu thực sự đã dùng" — KHÔNG viết kiểu "nên làm nổi bật kinh nghiệm hơn".

Nếu CV thiếu một thứ, đừng gợi ý bịa thêm vào. Chỉ gợi ý bổ sung khi hợp lý rằng ứng viên có mà quên ghi.

Chỉ trả về JSON, không markdown, không lời dẫn:
{"score":number,"verdict":"apply"|"borderline"|"skip","matched":string[],"gaps":string[],"leverage":string[],"cv_fixes":string[],"reasoning":string}`;

export const evalKey = (cvText: string, jdText: string, model: string): string =>
  createHash('sha256').update(`${model}\u0000${cvText}\u0000${jdText}`).digest('hex').slice(0, 32);

export async function evaluate(
  cfg: LlmConfig,
  cvText: string,
  jdText: string,
): Promise<Evaluation> {
  const user = `<job_description>\n${jdText.trim()}\n</job_description>\n\n<cv>\n${cvText.trim()}\n</cv>\n\nChấm điểm CV này cho vị trí trên.`;

  // Neo mốc thời gian: model có knowledge cutoff cũ sẽ tưởng mốc năm mới (vd 2026)
  // là "tương lai/bịa" và trừ điểm oan. Nói rõ hôm nay để nó tính kinh nghiệm đúng.
  const today = new Date().toISOString().slice(0, 10);
  const system = `${SYSTEM}\n\nBối cảnh thời gian: HÔM NAY là ${today}. Mọi mốc thời gian trong CV ≤ hôm nay là kinh nghiệm ĐÃ hoặc ĐANG diễn ra — tuyệt đối KHÔNG coi là tương lai, không nghi ngờ CV bịa chỉ vì năm trông mới. Chỉ mốc > hôm nay mới là tương lai.`;

  const r = await complete<Evaluation>(cfg, system, user);

  // đừng tin model tuyệt đối — kẹp lại cho an toàn
  r.score = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
  r.verdict = r.score >= 70 ? 'apply' : r.score >= 55 ? 'borderline' : 'skip';
  for (const k of ['matched', 'gaps', 'leverage', 'cv_fixes'] as const) {
    if (!Array.isArray(r[k])) r[k] = [];
  }
  return r;
}
