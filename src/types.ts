export type Status =
  | 'applied'
  | 'screening'
  | 'interview'
  | 'final'
  | 'offer'
  | 'rejected';

export const STAGE: Record<Status, number> = {
  applied: 0,
  screening: 1,
  interview: 2,
  final: 3,
  offer: 4,
  rejected: -1,
};

/** Chỉ cho phép tiến. `rejected` là terminal từ bất kỳ đâu trừ offer. */
export function isValidTransition(from: Status, to: Status): boolean {
  if (from === to) return false;
  if (from === 'rejected' || from === 'offer') return false;
  if (to === 'rejected') return true;
  if (to === 'applied') return false;
  return STAGE[to] > STAGE[from];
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
