/**
 * Gate "email này CÓ PHẢI tuyển dụng không" — tách hẳn khỏi việc đoán status
 * (đó là việc của classify.ts). Rules-only, deterministic, offline, test được.
 *
 * Ngưỡng CAO, ưu tiên chính xác: chỉ mail gần như chắc chắn là tuyển dụng mới
 * qua. Một từ khoá lạc lõng KHÔNG đủ. Độ chính xác đến từ việc neo vào chính
 * application set của bạn (match.ts), không phải đoán ngữ nghĩa chung chung.
 */
import type { InboxEvent } from './types';
import type { Match } from './match';
import { extractDomain } from './match';

// ATS / nền tảng tuyển dụng — mail từ đây gần như chắc chắn là tuyển dụng.
const ATS_DOMAINS = [
  'greenhouse.io', 'lever.co', 'myworkday.com', 'workday.com', 'smartrecruiters.com',
  'successfactors.com', 'sapsf.com', 'icims.com', 'taleo.net', 'jobvite.com',
  'ashbyhq.com', 'teamtailor.com', 'workable.com', 'recruitee.com', 'bamboohr.com',
  'breezy.hr', 'gem.com',
  // Việt Nam
  'topcv.vn', 'vietnamworks.com', 'itviec.com', 'careerbuilder.vn', 'careerlink.vn',
  'jobsgo.vn', '123job.vn', 'careerviet.vn',
];

const isAtsDomain = (domain: string): boolean =>
  !!domain && ATS_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d));

// localpart điển hình của HR/recruiter. Có boundary để "hr@" khớp mà "hruby@" thì không.
const ROLE_LOCALPART =
  /^(recruit(er|ing)?|talent|hr|careers?|jobs?|hiring|tuyendung|tuyen[._-]?dung|nhansu|nhan[._-]?su|apply)(?=$|[._+\-]|\d)/i;

// từ vựng tuyển dụng — chỉ để BỒI tín hiệu, một mình không vượt ngưỡng.
const VOCAB =
  /ứng tuyển|hồ sơ|vị trí|tuyển dụng|phỏng vấn|nhà tuyển dụng|vòng (phỏng vấn|sơ loại|loại)|thư mời|job application|your application|the position|the role|interview|candidate|talent acquisition|hiring|recruit/i;

// dấu hiệu newsletter/marketing — trừ điểm mạnh để loại bản tin của công ty bạn đã nộp.
const PROMO =
  /khuyến mãi|ưu đãi|giảm giá|flash sale|\bsale\b|newsletter|bản tin|mã giảm|voucher|\bdeal\b|đăng ký nhận tin|hủy đăng ký|unsubscribe/i;

export interface RecruitVerdict {
  recruiting: boolean;
  score: number;
  reasons: string[];
}

/** Ngưỡng cao = ưu tiên chính xác. Sửa 1 chỗ này nếu muốn nới/siết. */
const THRESHOLD = 0.6;

export function detectRecruiting(email: InboxEvent, match: Match | null): RecruitVerdict {
  const reasons: string[] = [];
  let s = 0;
  const add = (w: number, why: string) => {
    s += w;
    reasons.push(`${w > 0 ? '+' : ''}${w.toFixed(2)} ${why}`);
  };

  const domain = extractDomain(email.from);
  const local = (email.from.split('@')[0] ?? '').toLowerCase();
  const text = `${email.subject}\n${email.snippet}`;

  // --- neo vào hồ sơ của bạn (chính xác nhất) ---
  if (match?.via === 'recruiter-email') add(0.9, `đúng email recruiter đã lưu (${match.app.company})`);
  else if (match?.via === 'learned-domain') add(0.8, `domain đã học (${match.app.company})`);
  else if (match) add(0.45, `khớp tên công ty (${match.app.company})`); // yếu hơn → cần bồi thêm

  // --- nguồn gửi ---
  if (isAtsDomain(domain)) add(0.6, `ATS/nền tảng tuyển dụng (${domain})`);
  if (ROLE_LOCALPART.test(local)) add(0.4, `địa chỉ HR/recruiter (${local}@)`);
  if (email.isReply && match) add(0.25, 'reply trong thread đã gắn hồ sơ');

  // --- nội dung (bồi, không tự đứng một mình) ---
  if (VOCAB.test(text)) add(0.35, 'từ vựng tuyển dụng');

  // --- âm: marketing/newsletter ---
  if (PROMO.test(text) || email.listUnsubscribe) add(-0.5, 'dấu hiệu newsletter/marketing');

  s = Math.max(0, Math.min(1, s));
  return { recruiting: s >= THRESHOLD, score: Number(s.toFixed(2)), reasons };
}
