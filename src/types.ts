export type Status =
  // funnel active — chỉ tiến một chiều
  | 'applied'
  | 'screening'
  | 'interview'
  | 'final'
  | 'offer'
  // terminal — đóng đơn, không có đường ra
  | 'rejected'
  | 'ghosted' // im lặng quá lâu, người dùng cho dừng (không có email nào báo)
  | 'withdrawn' // tự rút
  | 'accepted' // nhận việc (từ offer)
  | 'declined'; // từ chối offer (từ offer)

export const STAGE: Record<Status, number> = {
  applied: 0,
  screening: 1,
  interview: 2,
  final: 3,
  offer: 4,
  rejected: -1,
  ghosted: -1,
  withdrawn: -1,
  accepted: -1,
  declined: -1,
};

const TERMINAL = new Set<Status>([
  'rejected',
  'ghosted',
  'withdrawn',
  'accepted',
  'declined',
]);

/**
 * Chỉ cho phép tiến. Từ mọi active → rejected/ghosted/withdrawn (đóng đơn).
 * Từ offer → accepted/declined (kết cục cuối). Terminal thì bịt kín.
 */
export function isValidTransition(from: Status, to: Status): boolean {
  if (from === to) return false;
  if (TERMINAL.has(from)) return false; // terminal không có đường ra
  if (to === 'rejected' || to === 'ghosted' || to === 'withdrawn') return true;
  if (to === 'accepted' || to === 'declined') return from === 'offer';
  if (to === 'applied') return false; // không bao giờ lùi về applied
  return STAGE[to] > STAGE[from]; // trong funnel: chỉ tiến
}

export interface Application {
  id: number;
  company: string;
  role: string;
  channel: string;
  cv_version: string;
  match_score: number;
  applied_at: string; // YYYY-MM-DD
  status: Status;
  salary: string | null;
  recruiter: string | null;
  jd_url: string | null;
  notes: string | null;
  cv_file: string | null; // đường dẫn PDF tailor đã nộp (audit)
  acknowledged_at: string | null; // mốc mail "đã nhận hồ sơ" — nhãn, không phải status
}

/**
 * Một draft đã soạn xong nhưng CHƯA nộp. Sống ở bảng `outbox` riêng — draft chưa
 * nộp KHÔNG được tính vào funnel analytics. Chỉ khi bấm "Đã nộp" mới sinh
 * một Application. `cv_file` là ĐƯỜNG DẪN tới PDF tailor để đính khi gửi.
 */
export interface OutboxDraft {
  id: number;
  company: string;
  role: string;
  channel: 'email' | 'portal'; // email → tracking mạnh; portal → tracking yếu
  recruiter: string | null; // email NTD — bắt buộc nếu channel=email
  cv_file: string; // đường dẫn PDF tailor (KHÔNG phải tên bản CV nền)
  cv_version: string; // tên bản CV nền đã dùng để chấm (provenance)
  match_score: number;
  jd_url: string | null;
  jd_text: string | null;
  subject: string; // tiêu đề email ứng tuyển (khi channel=email)
  body: string; // nội dung email ứng tuyển (khi channel=email)
  salary: string | null;
  source: string | null; // job board gốc: 'itviec' | 'vietnamworks' | ...
  notes: string | null;
  created_at: string;
  discarded: number; // 0/1 — pre-state 'discarded'
  sent_at: string | null; // NULL = còn trong hàng chờ
}

/** Một email đã chuẩn hoá. Nguồn nào đẩy vào cũng phải khớp shape này. */
export interface InboxEvent {
  messageId: string; // header Message-ID — dùng làm khoá idempotency
  from: string; // địa chỉ người gửi
  subject: string;
  snippet: string; // chỉ giữ trong RAM, không ghi xuống DB
  receivedAt: string; // ISO
  listUnsubscribe?: boolean; // có header List-Unsubscribe → nhiều khả năng bulk/newsletter
  isReply?: boolean; // subject "Re:" hoặc có In-Reply-To/References
}

export interface Signal {
  status: Status;
  confidence: number;
}
