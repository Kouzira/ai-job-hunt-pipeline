import type { InboxEvent, Signal, Status } from './types';

/**
 * Rules chạy tất cả, hit nào weight cao nhất thì thắng.
 * Thứ tự weight có chủ đích, không tuỳ tiện:
 *
 *  - rejected (10) > interview (8): câu "rất tiếc bạn chưa vượt qua vòng phỏng vấn"
 *    chứa cả hai từ khoá. Từ chối luôn phải thắng.
 *  - ack (7) chỉ đè screening (6), KHÔNG đè interview/final/offer/rejected:
 *    "cảm ơn đã ứng tuyển, đang xem xét" là mail tự động → bỏ qua; nhưng
 *    "cảm ơn đã ứng tuyển… mời bạn phỏng vấn" thì interview (8) phải thắng,
 *    nếu ack cao hơn sẽ nuốt mất một thư mời phỏng vấn thật.
 */
const RULES: Array<[RegExp, Status, number]> = [
  [
    /rất tiếc|đáng tiếc|chưa phù hợp|không phù hợp|chưa có duyên|regret to inform|unfortunately|not (be )?moving forward|other candidates|decided not to proceed/i,
    'rejected',
    10,
  ],
  [
    /thư mời (nhận )?việc|đề nghị tuyển dụng|offer letter|pleased to offer|we would like to offer/i,
    'offer',
    10,
  ],
  // ack tự động — chỉ để chặn screening giả, KHÔNG được đè interview/final/offer
  [
    /(cảm ơn|thank you for).{0,40}(ứng tuyển|applying|your application|your interest)|đã nhận được (hồ sơ|cv)|we (have )?received your application|application received/i,
    'applied',
    7,
  ],
  [
    /vòng cuối|vòng chung kết|final round|final interview|gặp (giám đốc|ban giám đốc|ban lãnh đạo)|meet (the )?(ceo|director)/i,
    'final',
    8,
  ],
  [
    /mời (bạn |anh |chị |em )?(tham gia |đến |dự )?phỏng vấn|thư mời phỏng vấn|lịch phỏng vấn|interview invitation|invite you to (an )?interview|schedule (an |a )?interview|technical (round|interview)|onsite interview/i,
    'interview',
    8,
  ],
  [
    /sàng lọc|screening (call|round)|trao đổi nhanh|short call|initial call|phone screen|bài test|bài kiểm tra|assessment|take-home/i,
    'screening',
    6,
  ],
];

// chỉ các weight có thể "thắng" và trả về status (ack=7 luôn về null nên bỏ qua)
const CONFIDENCE: Record<number, number> = {
  10: 0.95,
  8: 0.85,
  6: 0.7,
};

/** Trả null nghĩa là "không biết" — để tầng trên quyết định (LLM fallback hoặc bỏ qua). */
export function classify(email: InboxEvent): Signal | null {
  const text = `${email.subject}\n${email.snippet}`;

  const hits = RULES.filter(([re]) => re.test(text)).map(([, status, weight]) => ({
    status,
    weight,
  }));

  if (hits.length === 0) return null;

  hits.sort((a, b) => b.weight - a.weight);
  const top = hits[0];

  // 'applied' nghĩa là mail xác nhận tự động — không có gì để cập nhật
  if (top.status === 'applied') return null;

  return { status: top.status, confidence: CONFIDENCE[top.weight] ?? 0.6 };
}
