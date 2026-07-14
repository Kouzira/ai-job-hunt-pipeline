import type { Application, InboxEvent } from './types';

/** Bỏ dấu tiếng Việt + lowercase. "Vũ Thảo" -> "vu thao" */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export function extractDomain(from: string): string {
  const m = from.match(/@([^\s>]+)/);
  return m ? m[1].toLowerCase() : '';
}

/** Domain của các nhà cung cấp mail chung — không bao giờ dùng để match công ty. */
const PUBLIC_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
]);

export interface MatchContext {
  apps: Application[];
  /** app_id -> danh sách domain đã học được từ những lần map tay trước */
  domains: Map<number, string[]>;
}

/** Cách khớp được — độ tin cậy giảm dần từ trên xuống. detect.ts dùng để chấm điểm. */
export type MatchVia = 'recruiter-email' | 'learned-domain' | 'subject-name' | 'domain-name';

export interface Match {
  app: Application;
  via: MatchVia;
}

/** Bóc địa chỉ email trần từ "Tên <a@b.com>" hoặc "a@b.com". */
export function emailAddress(from: string): string {
  return (from.match(/[^\s<>]+@[^\s<>]+/)?.[0] ?? '').toLowerCase();
}

/**
 * Dừng ở match đầu tiên. Không đoán bừa — trả null thì email vào mục
 * "chưa gán" để người dùng map tay, và lần map đó dạy lại domain cho hệ thống.
 */
export function matchApplication(
  email: InboxEvent,
  ctx: MatchContext,
): Match | null {
  const fromAddr = emailAddress(email.from);
  const domain = extractDomain(email.from);

  // 0. đúng email recruiter đã lưu trên hồ sơ — chính xác nhất
  if (fromAddr) {
    const byRecruiter = ctx.apps.find(
      (a) => a.recruiter && a.recruiter.toLowerCase().includes(fromAddr),
    );
    if (byRecruiter) return { app: byRecruiter, via: 'recruiter-email' };
  }

  // 1. domain đã học
  if (domain && !PUBLIC_DOMAINS.has(domain)) {
    for (const app of ctx.apps) {
      if (ctx.domains.get(app.id)?.includes(domain)) return { app, via: 'learned-domain' };
    }
  }

  // 2. tên công ty nằm trong subject — ưu tiên tên dài nhất (cụ thể nhất)
  const subject = normalize(email.subject);
  const byName = ctx.apps
    .filter((a) => a.company.length >= 3 && subject.includes(normalize(a.company)))
    .sort((a, b) => b.company.length - a.company.length);
  if (byName.length) return { app: byName[0], via: 'subject-name' };

  // 3. tên công ty nằm trong domain: "wavesgroup.com.vn" chứa "wavesgroup"
  if (domain && !PUBLIC_DOMAINS.has(domain)) {
    const flat = domain.replace(/[.-]/g, '');
    const byDomainName = ctx.apps
      .filter((a) => {
        const c = normalize(a.company).replace(/[^a-z0-9]/g, '');
        return c.length >= 4 && flat.includes(c);
      })
      .sort((a, b) => b.company.length - a.company.length);
    if (byDomainName.length) return { app: byDomainName[0], via: 'domain-name' };
  }

  return null;
}
