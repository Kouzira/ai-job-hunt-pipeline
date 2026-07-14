import { ImapFlow } from 'imapflow';
import { classify, isAcknowledgement } from './classify';
import { matchApplication } from './match';
import { detectRecruiting } from './detect';
import {
  listApps,
  domainMap,
  addSuggestion,
  addUnassigned,
  seenMessage,
  getApp,
  markAcknowledged,
} from './db';
import { isValidTransition, type InboxEvent } from './types';

const HOST = 'imap.gmail.com';
const LOOKBACK_DAYS = Number(process.env.LOOKBACK_DAYS ?? 14);

function since(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

/** Cắt lấy phần đầu body. Chỉ tồn tại trong RAM, không bao giờ ghi xuống DB. */
function toSnippet(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 600)
    .trim();
}

export async function pollInbox(): Promise<{
  scanned: number;
  suggested: number;
  unassigned: number;
  acknowledged: number;
}> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) {
    throw new Error('Thiếu GMAIL_USER hoặc GMAIL_APP_PASSWORD trong .env');
  }

  const client = new ImapFlow({
    host: HOST,
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
  });

  await client.connect();

  let scanned = 0;
  let suggested = 0;
  let unassigned = 0;
  let acknowledged = 0;

  try {
    // readOnly: không đánh dấu \Seen, không đụng gì vào inbox thật
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });

    try {
      const apps = listApps();
      const ctx = { apps, domains: domainMap() };

      for await (const msg of client.fetch(
        { since: since(LOOKBACK_DAYS) },
        { envelope: true, bodyParts: ['1'], headers: ['list-unsubscribe', 'in-reply-to', 'references'] },
      )) {
        scanned++;

        const env = msg.envelope;
        if (!env?.messageId || seenMessage(env.messageId)) continue;
        const messageId = env.messageId;

        const fromAddr = env.from?.[0]?.address ?? '';
        const subject = env.subject ?? '';
        const receivedAt = (env.date ?? new Date()).toISOString();

        const bodyBuf = msg.bodyParts?.get('1');
        const snippet = bodyBuf ? toSnippet(bodyBuf.toString('utf8')) : '';

        const hdr = msg.headers ? msg.headers.toString('utf8') : '';
        const listUnsubscribe = /^list-unsubscribe:/im.test(hdr);
        const isReply = /^(in-reply-to|references):/im.test(hdr) || /^\s*re:/i.test(subject);

        const email: InboxEvent = {
          messageId, from: fromAddr, subject, snippet, receivedAt, listUnsubscribe, isReply,
        };

        // 1) match trước để lấy tín hiệu neo mạnh nhất
        const match = matchApplication(email, ctx);

        // 2) GATE: đây có phải email tuyển dụng không? (tách khỏi việc đoán status)
        const verdict = detectRecruiting(email, match);
        if (!verdict.recruiting) continue;

        // 3) tuyển dụng nhưng chưa gán được hồ sơ → để người dùng map tay
        if (!match) {
          addUnassigned({ messageId, fromAddr, subject, receivedAt });
          unassigned++;
          continue;
        }

        // 4) đoán status. Không rõ status → là mail của hồ sơ này nhưng chưa có
        //    gì để đề xuất; KHÔNG còn bị nuốt mất vô hình như trước.
        const signal = classify(email);
        if (!signal) {
          // Mail "cảm ơn đã ứng tuyển / đã nhận hồ sơ": không phải bước funnel,
          // nhưng là bằng chứng đơn đã tới nơi → đóng dấu để tách khỏi ghosted.
          if (isAcknowledgement(email) && markAcknowledged(match.app.id, receivedAt))
            acknowledged++;
          continue;
        }

        // chặn suggestion vô nghĩa: lùi status, hoặc hồ sơ đã đóng
        const current = getApp(match.app.id)?.status;
        if (!current || !isValidTransition(current, signal.status)) continue;

        if (
          addSuggestion({
            appId: match.app.id,
            proposedTo: signal.status,
            confidence: signal.confidence,
            messageId,
            fromAddr,
            subject,
            receivedAt,
          })
        ) {
          suggested++;
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout();
  }

  return { scanned, suggested, unassigned, acknowledged };
}

// Chạy trực tiếp: bun run src/inbox.ts
if (import.meta.main) {
  const r = await pollInbox();
  console.log(
    `quét ${r.scanned} mail → ${r.suggested} đề xuất, ${r.unassigned} chưa gán, ${r.acknowledged} đã nhận`,
  );
}
