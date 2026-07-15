import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isValidTransition, type Application, type OutboxDraft, type Status } from './types';

// DB_PATH cho phép trỏ sang một database khác (demo, test) mà không đụng vào dữ
// liệu thật — dữ liệu thật có PII (tên công ty, nội dung thư, mail nhà tuyển
// dụng) nên không được lên màn hình khi quay demo.
const DB_PATH = process.env.DB_PATH ?? 'data/tracker.db';

// SQLite chỉ tạo file, không tạo thư mục cha. data/ nằm trong .gitignore nên
// lần chạy đầu (hoặc sau khi clone) chưa tồn tại — tự tạo để không crash.
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH, { create: true });

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS applications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  company     TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT '',
  channel     TEXT NOT NULL DEFAULT '',
  cv_version  TEXT NOT NULL DEFAULT '',
  match_score INTEGER NOT NULL DEFAULT 0,
  applied_at  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'applied',
  salary      TEXT,
  recruiter   TEXT,
  jd_url      TEXT,
  notes       TEXT
);

-- domain học được từ những lần map tay. Lần sau tự khớp.
CREATE TABLE IF NOT EXISTS app_domains (
  app_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  PRIMARY KEY (app_id, domain)
);

-- nguồn thật của mọi analytics theo thời gian
CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id      INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('manual','email')),
  occurred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suggestions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id      INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  proposed_to TEXT NOT NULL,
  confidence  REAL NOT NULL,
  message_id  TEXT NOT NULL UNIQUE,   -- idempotency: mỗi mail xử lý đúng 1 lần
  from_addr   TEXT NOT NULL,
  subject     TEXT NOT NULL,          -- lưu subject để bạn thấy LÝ DO đề xuất
  received_at TEXT NOT NULL,
  resolved_at TEXT,
  accepted    INTEGER
);

-- mail đã đọc nhưng không match / không classify được.
-- KHÔNG lưu body, chỉ metadata.
CREATE TABLE IF NOT EXISTS unassigned (
  message_id  TEXT PRIMARY KEY,
  from_addr   TEXT NOT NULL,
  subject     TEXT NOT NULL,
  received_at TEXT NOT NULL,
  dismissed   INTEGER NOT NULL DEFAULT 0
);

-- hàng chờ "Sẵn sàng gửi": CV + email ứng tuyển đã soạn nhưng CHƯA gửi.
-- Bảng RIÊNG, không phải applications — draft chưa gửi không được tính vào
-- funnel analytics. Chỉ khi bấm Gửi mới sinh một applications row.
CREATE TABLE IF NOT EXISTS outbox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  company     TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT '',
  channel     TEXT NOT NULL DEFAULT 'email',  -- 'email' gửi được | 'portal' nộp tay
  recruiter   TEXT,                            -- email NTD để gửi tới (bắt buộc nếu channel=email)
  cv_file     TEXT NOT NULL DEFAULT '',        -- ĐƯỜNG DẪN PDF tailor để đính khi gửi
  cv_version  TEXT NOT NULL DEFAULT '',        -- tên bản CV nền đã dùng để chấm (provenance)
  match_score INTEGER NOT NULL DEFAULT 0,
  jd_url      TEXT,
  jd_text     TEXT,
  subject     TEXT NOT NULL DEFAULT '',        -- tiêu đề email ứng tuyển
  body        TEXT NOT NULL DEFAULT '',        -- nội dung email ứng tuyển
  salary      TEXT,
  source      TEXT,                            -- job board gốc: 'itviec' | 'vietnamworks' | ...
  notes       TEXT,
  created_at  TEXT NOT NULL,
  discarded   INTEGER NOT NULL DEFAULT 0,      -- pre-state 'discarded'
  sent_at     TEXT                             -- NULL = còn trong hàng chờ
);

CREATE TABLE IF NOT EXISTS cv_versions (
  name       TEXT PRIMARY KEY,   -- 'AI', 'BSA', 'BI', 'DS', 'CV'
  filename   TEXT NOT NULL,
  text       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- key API để local, không rời khỏi máy. data/ nằm trong .gitignore.
CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- cache kết quả chấm điểm: cùng CV + cùng JD + cùng model = không gọi lại API
CREATE TABLE IF NOT EXISTS evaluations (
  hash       TEXT PRIMARY KEY,
  app_id     INTEGER REFERENCES applications(id) ON DELETE CASCADE,
  cv_name    TEXT NOT NULL,
  result     TEXT NOT NULL,      -- JSON
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_app ON events(app_id);
CREATE INDEX IF NOT EXISTS idx_sugg_open  ON suggestions(resolved_at);
CREATE INDEX IF NOT EXISTS idx_eval_app   ON evaluations(app_id);
CREATE INDEX IF NOT EXISTS idx_outbox_open ON outbox(sent_at);
`);

// cột thêm sau — SQLite không có ADD COLUMN IF NOT EXISTS
const cols = db.query('PRAGMA table_info(applications)').all() as { name: string }[];
if (!cols.some((c) => c.name === 'jd_text')) {
  db.exec('ALTER TABLE applications ADD COLUMN jd_text TEXT');
}
if (!cols.some((c) => c.name === 'cv_file')) {
  db.exec('ALTER TABLE applications ADD COLUMN cv_file TEXT'); // PDF tailor đã nộp
}
if (!cols.some((c) => c.name === 'acknowledged_at')) {
  db.exec('ALTER TABLE applications ADD COLUMN acknowledged_at TEXT'); // nhãn "đã nhận hồ sơ"
}

// outbox thêm cột sau khi bảng đã tồn tại ở máy dev (tính năng chưa từng ghi dữ liệu thật)
const obCols = db.query('PRAGMA table_info(outbox)').all() as { name: string }[];
if (!obCols.some((c) => c.name === 'cv_file')) {
  db.exec("ALTER TABLE outbox ADD COLUMN cv_file TEXT NOT NULL DEFAULT ''");
}
if (!obCols.some((c) => c.name === 'source')) {
  db.exec('ALTER TABLE outbox ADD COLUMN source TEXT');
}
if (!obCols.some((c) => c.name === 'discarded')) {
  db.exec('ALTER TABLE outbox ADD COLUMN discarded INTEGER NOT NULL DEFAULT 0');
}

// ---------- applications ----------

export const listApps = () =>
  db.query('SELECT * FROM applications ORDER BY applied_at DESC').all() as Application[];

export const getApp = (id: number) =>
  db.query('SELECT * FROM applications WHERE id = ?').get(id) as Application | null;

export function insertApp(
  a: Omit<Application, 'id' | 'cv_file' | 'acknowledged_at'> & { cv_file?: string | null },
): number {
  const r = db
    .query(
      `INSERT INTO applications
       (company, role, channel, cv_version, match_score, applied_at, status, salary, recruiter, jd_url, notes, cv_file)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
    )
    .get(
      a.company, a.role, a.channel, a.cv_version, a.match_score,
      a.applied_at, a.status, a.salary, a.recruiter, a.jd_url, a.notes, a.cv_file ?? null,
    ) as { id: number };

  recordEvent(r.id, null, a.status, 'manual');
  return r.id;
}

export const deleteApp = (id: number) =>
  db.query('DELETE FROM applications WHERE id = ?').run(id);

/**
 * Đóng dấu "đã nhận hồ sơ". KHÔNG đổi status — chỉ là nhãn tracking. Giữ mốc
 * SỚM NHẤT (chỉ ghi khi đang null) vì mail ack đầu tiên mới là mốc có nghĩa.
 * Trả true nếu vừa đóng dấu (để đếm), false nếu đã có dấu từ trước.
 */
export function markAcknowledged(appId: number, at: string): boolean {
  const r = db
    .query('UPDATE applications SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL')
    .run(at, appId);
  return r.changes > 0;
}

// hồ sơ im ắng quá ngần này ngày (kể từ hoạt động gần nhất) → gợi ý follow-up
const STALE_DAYS = Number(process.env.STALE_DAYS ?? 10);
const ACTIVE_STATUS: Status[] = ['applied', 'screening', 'interview', 'final', 'offer'];

/**
 * Cờ DẪN XUẤT theo thời gian, không lưu trong DB, không đổi status. Với mỗi hồ
 * sơ: hoạt động gần nhất (event mới nhất, hoặc lúc nộp nếu chưa có event) và số
 * ngày im ắng. `stale` = còn trong funnel active NHƯNG đã im quá STALE_DAYS —
 * để người dùng tự quyết: follow-up hay đánh dấu ghosted. Đây là cách tracker
 * xử lý đơn "nộp xong không ai email lại" mà KHÔNG bịa ra status.
 */
export function activity(): Record<
  number,
  { last_activity: string; idle_days: number; stale: boolean }
> {
  const rows = db
    .query(
      `SELECT a.id, a.status,
              COALESCE(MAX(e.occurred_at), a.applied_at) AS last_activity
       FROM applications a
       LEFT JOIN events e ON e.app_id = a.id
       GROUP BY a.id`,
    )
    .all() as { id: number; status: Status; last_activity: string }[];

  const now = Date.now();
  const out: Record<number, { last_activity: string; idle_days: number; stale: boolean }> = {};
  for (const r of rows) {
    const idle = Math.max(0, Math.floor((now - Date.parse(r.last_activity)) / 86_400_000));
    out[r.id] = {
      last_activity: r.last_activity,
      idle_days: idle,
      stale: ACTIVE_STATUS.includes(r.status) && idle >= STALE_DAYS,
    };
  }
  return out;
}

/**
 * Đổi status + ghi event. Đường DUY NHẤT được phép đổi status, và nó tự chặn
 * lùi — bất biến "chỉ tiến" enforce ở ĐÂY, không phải chỉ lúc tạo suggestion.
 *
 * occurredAt: mốc thời gian THẬT của sự kiện. Mail dùng received_at của mail,
 * không phải lúc bấm accept — nếu không, analytics thời gian sẽ bị thổi phồng.
 */
export function setStatus(
  id: number,
  to: Status,
  source: 'manual' | 'email',
  occurredAt?: string,
): void {
  const app = getApp(id);
  if (!app) throw new Error(`application ${id} không tồn tại`);
  if (app.status === to) return;
  if (!isValidTransition(app.status, to))
    throw new Error(`không thể chuyển ${app.status} → ${to}`);

  db.transaction(() => {
    db.query('UPDATE applications SET status = ? WHERE id = ?').run(to, id);
    recordEvent(id, app.status, to, source, occurredAt);
  })();
}

function recordEvent(
  appId: number,
  from: Status | null,
  to: Status,
  source: 'manual' | 'email',
  occurredAt: string = new Date().toISOString(),
): void {
  db.query(
    `INSERT INTO events (app_id, from_status, to_status, source, occurred_at)
     VALUES (?,?,?,?,?)`,
  ).run(appId, from, to, source, occurredAt);
}

// ---------- domains ----------

export function learnDomain(appId: number, domain: string): void {
  if (!domain) return;
  db.query('INSERT OR IGNORE INTO app_domains (app_id, domain) VALUES (?,?)').run(
    appId,
    domain,
  );
}

export function domainMap(): Map<number, string[]> {
  const rows = db.query('SELECT app_id, domain FROM app_domains').all() as {
    app_id: number;
    domain: string;
  }[];
  const m = new Map<number, string[]>();
  for (const r of rows) {
    if (!m.has(r.app_id)) m.set(r.app_id, []);
    m.get(r.app_id)!.push(r.domain);
  }
  return m;
}

// ---------- suggestions ----------

/** Trả false nếu message_id đã xử lý rồi (idempotent). */
export function addSuggestion(s: {
  appId: number;
  proposedTo: Status;
  confidence: number;
  messageId: string;
  fromAddr: string;
  subject: string;
  receivedAt: string;
}): boolean {
  const r = db
    .query(
      `INSERT OR IGNORE INTO suggestions
       (app_id, proposed_to, confidence, message_id, from_addr, subject, received_at)
       VALUES (?,?,?,?,?,?,?)`,
    )
    .run(
      s.appId, s.proposedTo, s.confidence, s.messageId,
      s.fromAddr, s.subject, s.receivedAt,
    );
  return r.changes > 0;
}

export const openSuggestions = () =>
  db
    .query(
      `SELECT s.*, a.company, a.role, a.status AS current_status
       FROM suggestions s JOIN applications a ON a.id = s.app_id
       WHERE s.resolved_at IS NULL
       ORDER BY s.received_at DESC`,
    )
    .all() as any[];

export function resolveSuggestion(id: number, accept: boolean): void {
  const s = db.query('SELECT * FROM suggestions WHERE id = ?').get(id) as any;
  if (!s || s.resolved_at) return;

  db.transaction(() => {
    db.query(
      'UPDATE suggestions SET resolved_at = ?, accepted = ? WHERE id = ?',
    ).run(new Date().toISOString(), accept ? 1 : 0, id);

    if (accept) {
      // State có thể đã trôi kể từ lúc tạo đề xuất (bạn tự kéo status lên rồi).
      // Chỉ áp dụng nếu vẫn là bước tiến hợp lệ — đề xuất cũ KHÔNG được làm lùi.
      // Đề xuất vẫn được đánh resolved dù không áp dụng, để không kẹt ở danh sách.
      const app = getApp(s.app_id);
      if (app && isValidTransition(app.status, s.proposed_to as Status)) {
        setStatus(s.app_id, s.proposed_to as Status, 'email', s.received_at);
        learnDomain(s.app_id, s.from_addr.split('@')[1]?.toLowerCase() ?? '');
      }
    }
  })();
}

// ---------- unassigned ----------

export const addUnassigned = (u: {
  messageId: string;
  fromAddr: string;
  subject: string;
  receivedAt: string;
}) =>
  db
    .query(
      `INSERT OR IGNORE INTO unassigned (message_id, from_addr, subject, received_at)
       VALUES (?,?,?,?)`,
    )
    .run(u.messageId, u.fromAddr, u.subject, u.receivedAt);

export const listUnassigned = () =>
  db
    .query(
      'SELECT * FROM unassigned WHERE dismissed = 0 ORDER BY received_at DESC LIMIT 50',
    )
    .all() as any[];

export const seenMessage = (messageId: string): boolean => {
  const a = db.query('SELECT 1 FROM suggestions WHERE message_id = ?').get(messageId);
  const b = db.query('SELECT 1 FROM unassigned WHERE message_id = ?').get(messageId);
  return Boolean(a || b);
};

// ---------- analytics ----------

export function stats() {
  const total = (db.query('SELECT COUNT(*) n FROM applications').get() as any).n;

  const beyond = (statuses: Status[]) =>
    (
      db
        .query(
          `SELECT COUNT(DISTINCT app_id) n FROM events
           WHERE to_status IN (${statuses.map(() => '?').join(',')})`,
        )
        .get(...statuses) as any
    ).n;

  // Dùng events, không dùng status hiện tại: một hồ sơ bị từ chối SAU khi
  // phỏng vấn vẫn phải tính là đã phỏng vấn. Nếu không, tỉ lệ PV sẽ sai.
  const replied = beyond(['screening', 'interview', 'final', 'offer', 'rejected']);
  const interviewed = beyond(['interview', 'final', 'offer']);
  const offers = beyond(['offer']);

  // thời gian trung bình từ lúc nộp đến phản hồi đầu tiên, tách theo kênh.
  // Lấy MIN(occurred_at) mỗi hồ sơ trước (phản hồi ĐẦU TIÊN), rồi mới trung
  // bình theo kênh — nếu gộp mọi event email thì hồ sơ nhiều mail sẽ làm lệch.
  const ttfr = db
    .query(
      `SELECT channel, COUNT(*) n, ROUND(AVG(gap), 1) days
       FROM (
         SELECT a.channel AS channel,
                MIN(julianday(e.occurred_at)) - julianday(a.applied_at) AS gap
         FROM applications a
         JOIN events e ON e.app_id = a.id AND e.source = 'email'
         GROUP BY a.id
       )
       GROUP BY channel
       ORDER BY days ASC`,
    )
    .all() as any[];

  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

  return {
    total,
    replied,
    interviewed,
    offers,
    replyRate: pct(replied, total),
    interviewRate: pct(interviewed, total),
    interviewPerReply: pct(interviewed, replied),
    offerRate: pct(offers, total),
    timeToFirstResponse: ttfr,
  };
}

// ---------- cv versions ----------

export const listCvs = () =>
  db.query('SELECT name, filename, length(text) AS chars, updated_at FROM cv_versions ORDER BY name').all() as any[];

export const getCv = (name: string) =>
  db.query('SELECT * FROM cv_versions WHERE name = ?').get(name) as
    | { name: string; filename: string; text: string; updated_at: string }
    | null;

export const upsertCv = (name: string, filename: string, text: string) =>
  db
    .query(
      `INSERT INTO cv_versions (name, filename, text, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(name) DO UPDATE SET filename=excluded.filename, text=excluded.text, updated_at=excluded.updated_at`,
    )
    .run(name, filename, text, new Date().toISOString());

export const deleteCv = (name: string) =>
  db.query('DELETE FROM cv_versions WHERE name = ?').run(name);

// ---------- settings ----------

export const getSetting = (k: string): string | null => {
  const r = db.query('SELECT v FROM settings WHERE k = ?').get(k) as { v: string } | null;
  return r?.v ?? null;
};

export const setSetting = (k: string, v: string) =>
  db
    .query('INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
    .run(k, v);

// ---------- jd + evaluations ----------

export const setJd = (appId: number, jd: string) =>
  db.query('UPDATE applications SET jd_text = ? WHERE id = ?').run(jd, appId);

export const getEvaluation = (hash: string) => {
  const r = db.query('SELECT * FROM evaluations WHERE hash = ?').get(hash) as any;
  return r ? { ...r, result: JSON.parse(r.result) } : null;
};

export const saveEvaluation = (
  hash: string,
  appId: number | null,
  cvName: string,
  result: unknown,
) =>
  db
    .query(
      `INSERT OR REPLACE INTO evaluations (hash, app_id, cv_name, result, created_at)
       VALUES (?,?,?,?,?)`,
    )
    .run(hash, appId, cvName, JSON.stringify(result), new Date().toISOString());

/** Kết quả chấm gần nhất của mỗi hồ sơ, để hiển thị trong danh sách. */
export const latestEvaluations = () => {
  const rows = db
    .query(
      `SELECT app_id, cv_name, result FROM evaluations
       WHERE app_id IS NOT NULL
       GROUP BY app_id HAVING MAX(created_at)`,
    )
    .all() as any[];
  return Object.fromEntries(
    rows.map((r) => [r.app_id, { cv: r.cv_name, ...JSON.parse(r.result) }]),
  );
};

// ---------- outbox (hàng chờ "Sẵn sàng gửi") ----------

type OutboxInput = Omit<OutboxDraft, 'id' | 'created_at' | 'discarded' | 'sent_at'>;

export function insertOutbox(d: OutboxInput): number {
  const r = db
    .query(
      `INSERT INTO outbox
       (company, role, channel, recruiter, cv_file, cv_version, match_score,
        jd_url, jd_text, subject, body, salary, source, notes, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
    )
    .get(
      d.company, d.role, d.channel, d.recruiter, d.cv_file, d.cv_version, d.match_score,
      d.jd_url, d.jd_text, d.subject, d.body, d.salary, d.source, d.notes,
      new Date().toISOString(),
    ) as { id: number };
  return r.id;
}

/** Idempotency: cùng jd_url mà còn trong hàng chờ (chưa gửi, chưa bỏ) → trả id cũ. */
export const findOpenOutboxByJdUrl = (jdUrl: string): number | null => {
  const r = db
    .query('SELECT id FROM outbox WHERE jd_url = ? AND sent_at IS NULL AND discarded = 0')
    .get(jdUrl) as { id: number } | null;
  return r?.id ?? null;
};

export const listOutbox = () =>
  db
    .query('SELECT * FROM outbox WHERE sent_at IS NULL AND discarded = 0 ORDER BY created_at DESC')
    .all() as OutboxDraft[];

export const getOutbox = (id: number) =>
  db.query('SELECT * FROM outbox WHERE id = ?').get(id) as OutboxDraft | null;

export const discardOutbox = (id: number) =>
  db.query('UPDATE outbox SET discarded = 1 WHERE id = ?').run(id);

/**
 * Promote: draft đã nộp → sinh một Application (status 'applied'). Đây là chỗ
 * DUY NHẤT draft-world chảy sang tracking-world. Học luôn domain NTD để mail
 * phản hồi sau này tự match. Trả appId, hoặc null nếu draft không tồn tại/đã gửi.
 */
export function submitOutbox(id: number): number | null {
  const d = getOutbox(id);
  if (!d || d.sent_at) return null;

  return db.transaction(() => {
    const appId = insertApp({
      company: d.company,
      role: d.role,
      channel: d.channel,
      cv_version: d.cv_version,
      match_score: d.match_score,
      applied_at: new Date().toISOString().slice(0, 10),
      status: 'applied',
      salary: d.salary,
      recruiter: d.recruiter,
      jd_url: d.jd_url,
      notes: d.notes,
      cv_file: d.cv_file,
    });
    if (d.jd_text) setJd(appId, d.jd_text);
    if (d.recruiter) learnDomain(appId, d.recruiter.split('@')[1]?.toLowerCase() ?? '');
    db.query('UPDATE outbox SET sent_at = ? WHERE id = ?').run(new Date().toISOString(), id);
    return appId;
  })();
}
