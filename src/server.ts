import {
  listApps, insertApp, deleteApp, setStatus,
  openSuggestions, resolveSuggestion,
  listUnassigned, learnDomain, stats, db,
  listCvs, getCv, upsertCv, deleteCv,
  getSetting, setSetting,
  setJd, getEvaluation, saveEvaluation, latestEvaluations,
  insertOutbox, listOutbox, findOpenOutboxByJdUrl, submitOutbox, discardOutbox,
  activity,
} from './db';
import { pollInbox } from './inbox';
import { extract } from './cv';
import { evaluate, evalKey } from './score';
import { prefilter } from './prefilter';
import { DEFAULT_MODEL, type Provider, type LlmConfig } from './llm';
import type { Status } from './types';

const PORT = Number(process.env.PORT ?? 4321);
const POLL_MINUTES = Number(process.env.POLL_MINUTES ?? 30);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

/** .env thắng DB. Ai không muốn ghi key xuống đĩa thì đặt trong .env. */
const llmKey = (): string => process.env.LLM_API_KEY || getSetting('llm_api_key') || '';

const server = Bun.serve({
  port: PORT,
  hostname: '127.0.0.1', // local-only. Không bao giờ bind 0.0.0.0.

  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (p === '/' ) return new Response(Bun.file('public/index.html'));

    if (p === '/api/state') {
      return json({
        applications: listApps(),
        suggestions: openSuggestions(),
        unassigned: listUnassigned(),
        outbox: listOutbox(),
        activity: activity(),
        stats: stats(),
        cvs: listCvs(),
        evaluations: latestEvaluations(),
        llm: {
          provider: getSetting('llm_provider') ?? 'anthropic',
          model: getSetting('llm_model') ?? '',
          hasKey: Boolean(llmKey()),
        },
      });
    }

    // ---- cấu hình LLM ----
    if (p === '/api/settings/llm' && req.method === 'POST') {
      const b = (await req.json()) as any;
      if (b.provider) setSetting('llm_provider', b.provider);
      if (b.model !== undefined) setSetting('llm_model', b.model);
      if (b.apiKey) setSetting('llm_api_key', b.apiKey);
      if (b.apiKey === '') setSetting('llm_api_key', '');
      return json({ ok: true });
    }

    // ---- CV ----
    if (p === '/api/cv' && req.method === 'POST') {
      const b = (await req.json()) as { name: string; filename: string; content: string };
      if (!b.name?.trim() || !b.content?.trim())
        return json({ error: 'Thiếu tên phiên bản hoặc nội dung file' }, 400);
      const text = extract(b.filename ?? '', b.content);
      if (text.length < 200)
        return json({ error: `Chỉ trích được ${text.length} ký tự — file có đúng định dạng không?` }, 400);
      upsertCv(b.name.trim(), b.filename ?? '', text);
      return json({ ok: true, chars: text.length });
    }

    const cvMatch = p.match(/^\/api\/cv\/([^/]+)$/);
    if (cvMatch) {
      const name = decodeURIComponent(cvMatch[1]);
      if (req.method === 'DELETE') { deleteCv(name); return json({ ok: true }); }
      if (req.method === 'GET') {
        const cv = getCv(name);
        return cv ? json(cv) : json({ error: 'Không tìm thấy' }, 404);
      }
    }

    // ---- chấm điểm CV vs JD ----
    if (p === '/api/score' && req.method === 'POST') {
      const b = (await req.json()) as {
        app_id?: number; cv_name: string; jd_text: string; force?: boolean;
      };

      const key = llmKey();
      if (!key) return json({ error: 'Chưa nhập API key. Mở phần Cài đặt AI.' }, 400);

      const cv = getCv(b.cv_name);
      if (!cv) return json({ error: `Chưa import CV "${b.cv_name}"` }, 400);
      if (!b.jd_text?.trim()) return json({ error: 'Thiếu nội dung JD' }, 400);

      const provider = (getSetting('llm_provider') ?? 'anthropic') as Provider;
      const model = getSetting('llm_model') || DEFAULT_MODEL[provider];
      const cfg: LlmConfig = { provider, apiKey: key, model };

      const hash = evalKey(cv.text, b.jd_text, model);
      if (!b.force) {
        const cached = getEvaluation(hash);
        if (cached) return json({ ...cached.result, cached: true });

        // lọc offline: JD khác ngành hẳn → skip mà KHÔNG tốn LLM (force để bỏ qua)
        const pf = prefilter(cv.text, b.jd_text);
        if (pf.skip) {
          return json({
            score: 0, verdict: 'skip',
            matched: [], gaps: [pf.reason], leverage: [], cv_fixes: [],
            reasoning: pf.reason,
            prefiltered: true, cached: false,
          });
        }
      }

      try {
        const result = await evaluate(cfg, cv.text, b.jd_text);
        saveEvaluation(hash, b.app_id ?? null, b.cv_name, result);
        if (b.app_id) {
          setJd(b.app_id, b.jd_text);
          db.query('UPDATE applications SET match_score = ? WHERE id = ?').run(result.score, b.app_id);
        }
        return json({ ...result, cached: false });
      } catch (e) {
        return json({ error: String(e instanceof Error ? e.message : e) }, 502);
      }
    }

    if (p === '/api/applications' && req.method === 'POST') {
      const b = (await req.json()) as any;
      if (!b.company?.trim()) return json({ error: 'Thiếu tên công ty' }, 400);
      const id = insertApp({
        company: b.company.trim(),
        role: b.role ?? '',
        channel: b.channel ?? '',
        cv_version: b.cv_version ?? '',
        match_score: Number(b.match_score) || 0,
        applied_at: b.applied_at ?? new Date().toISOString().slice(0, 10),
        status: (b.status ?? 'applied') as Status,
        salary: b.salary ?? null,
        recruiter: b.recruiter ?? null,
        jd_url: b.jd_url ?? null,
        notes: b.notes ?? null,
      });
      return json({ id }, 201);
    }

    const appMatch = p.match(/^\/api\/applications\/(\d+)$/);
    if (appMatch) {
      const id = Number(appMatch[1]);
      if (req.method === 'DELETE') { deleteApp(id); return json({ ok: true }); }
      if (req.method === 'PATCH') {
        const b = (await req.json()) as { status: Status };
        try { setStatus(id, b.status, 'manual'); }
        catch (e) { return json({ error: String(e) }, 400); }
        return json({ ok: true });
      }
    }

    const sugMatch = p.match(/^\/api\/suggestions\/(\d+)\/(accept|dismiss)$/);
    if (sugMatch && req.method === 'POST') {
      resolveSuggestion(Number(sugMatch[1]), sugMatch[2] === 'accept');
      return json({ ok: true });
    }

    // gán tay một email chưa match → hệ thống học domain cho lần sau
    if (p === '/api/unassigned/assign' && req.method === 'POST') {
      const b = (await req.json()) as { message_id: string; app_id: number };
      const row = db
        .query('SELECT from_addr FROM unassigned WHERE message_id = ?')
        .get(b.message_id) as { from_addr: string } | null;
      if (!row) return json({ error: 'Không tìm thấy email' }, 404);

      learnDomain(b.app_id, row.from_addr.split('@')[1]?.toLowerCase() ?? '');
      db.query('UPDATE unassigned SET dismissed = 1 WHERE message_id = ?').run(b.message_id);
      return json({ ok: true });
    }

    // ---- outbox: hàng chờ "Sẵn sàng gửi" ----
    // Đây là bề mặt DUY NHẤT mà draft-world (ai-job-search-vn) chảy vào.
    if (p === '/api/outbox' && req.method === 'POST') {
      const b = (await req.json()) as any;
      if (!b.company?.trim()) return json({ error: 'Thiếu company' }, 400);
      if (!b.cv_file?.trim()) return json({ error: 'Thiếu cv_file (đường dẫn PDF tailor)' }, 400);
      const channel = b.channel === 'portal' ? 'portal' : b.channel === 'email' ? 'email' : null;
      if (!channel) return json({ error: "channel phải là 'email' hoặc 'portal'" }, 400);
      if (channel === 'email' && (!b.recruiter?.trim() || !b.subject?.trim() || !b.body?.trim()))
        return json({ error: 'channel=email cần recruiter + subject + body' }, 400);

      // idempotency: /apply chạy lại cùng JD → không tạo draft đôi
      if (b.jd_url) {
        const dup = findOpenOutboxByJdUrl(b.jd_url);
        if (dup) return json({ id: dup, deduped: true });
      }

      const id = insertOutbox({
        company: b.company.trim(),
        role: b.role ?? '',
        channel,
        recruiter: b.recruiter ?? null,
        cv_file: b.cv_file,
        cv_version: b.cv_version ?? '',
        match_score: Number(b.match_score) || 0,
        jd_url: b.jd_url ?? null,
        jd_text: b.jd_text ?? null,
        subject: b.subject ?? '',
        body: b.body ?? '',
        salary: b.salary ?? null,
        source: b.source ?? null,
        notes: b.notes ?? null,
      });
      return json({ id }, 201);
    }

    const obMatch = p.match(/^\/api\/outbox\/(\d+)\/(submit|discard)$/);
    if (obMatch && req.method === 'POST') {
      const id = Number(obMatch[1]);
      if (obMatch[2] === 'discard') { discardOutbox(id); return json({ ok: true }); }
      const appId = submitOutbox(id);
      if (appId === null) return json({ error: 'Draft không tồn tại hoặc đã nộp' }, 400);
      return json({ ok: true, appId });
    }

    if (p === '/api/poll' && req.method === 'POST') {
      try { return json(await pollInbox()); }
      catch (e) { return json({ error: String(e) }, 500); }
    }

    return new Response('Not found', { status: 404 });
  },
});

console.log(`▸ tracker chạy tại http://127.0.0.1:${server.port}`);

if (process.env.GMAIL_USER && POLL_MINUTES > 0) {
  const tick = async () => {
    try {
      const r = await pollInbox();
      if (r.suggested || r.unassigned || r.acknowledged)
        console.log(`  mail: ${r.suggested} đề xuất, ${r.unassigned} chưa gán, ${r.acknowledged} đã nhận`);
    } catch (e) {
      console.error('  poll lỗi:', String(e));
    }
  };
  setInterval(tick, POLL_MINUTES * 60_000);
  tick();
  console.log(`▸ đọc mail mỗi ${POLL_MINUTES} phút`);
} else {
  console.log('▸ chưa cấu hình Gmail — chạy ở chế độ nhập tay');
}
