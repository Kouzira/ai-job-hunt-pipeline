/**
 * Tầng gọi LLM. Không dùng SDK — chỉ fetch + JSON.
 * Key do người dùng tự nhập, lưu local, không bao giờ rời khỏi máy.
 */

export type Provider = 'anthropic' | 'gemini';

export interface LlmConfig {
  provider: Provider;
  apiKey: string;
  model: string;
}

export const DEFAULT_MODEL: Record<Provider, string> = {
  anthropic: 'claude-sonnet-5',
  gemini: 'gemini-2.5-flash',
};

// Không có SDK nên tự lo guardrail: cuộc gọi phải có trần thời gian và số lần thử.
// 90s vì đo thật trên gemini-2.5-flash: JD 4.3k ký tự mất ~25s, JD 8.3k ký tự
// vượt 30s. Thời gian ở đây do model SINH output dài (matched/gaps/leverage/
// cv_fixes/reasoning bằng tiếng Việt), không phải do mạng — nên phải nới theo
// độ dài JD thật của thị trường VN, đừng đoán.
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 90_000);
const MAX_RETRIES = Number(process.env.LLM_MAX_RETRIES ?? 2); // tổng ≤ 3 lần gọi
// Timeout thì thử lại tối đa 1 lần: request chậm vì model đang sinh sẽ chậm y
// hệt lần sau, thử lại chỉ nhân đôi thời gian chờ và có thể bị tính token 2 lần.
// (429/5xx vẫn dùng trọn MAX_RETRIES vì đó là lỗi nhất thời thật.)
const TIMEOUT_RETRIES = Number(process.env.LLM_TIMEOUT_RETRIES ?? 1);

/** Lỗi mang mã HTTP + cờ có nên thử lại — để lớp retry quyết định. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
    /** Hết giờ (khác với 429/5xx) — lớp retry cấp ngân sách riêng, ít hơn. */
    readonly timedOut = false,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

// Thử lại KHÔNG cứu được: sai key (401), hết tiền/quota (402), bị chặn (403),
// sai model/endpoint (404), request hỏng (400). Gọi lại chỉ tốn thêm tiền.
const isFatalStatus = (s: number) => s === 400 || s === 401 || s === 402 || s === 403 || s === 404;

/** fetch có trần thời gian, trả JSON. Timeout/lỗi mạng/5xx/429 → đáng thử lại. */
export async function fetchJson(url: string, init: RequestInit, label: string): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: ctrl.signal });
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError')
        throw new LlmError(`${label}: quá ${TIMEOUT_MS}ms không phản hồi`, undefined, true, true);
      // Bun fetch trên Windows KHÔNG kết nối được vài host (vd *.googleapis.com —
      // Gemini) dù OS resolver + curl tới được. Thử lại qua curl trước khi bỏ cuộc.
      return await curlJson(url, init, label, e);
    }
    if (!res.ok) {
      const body = await res.text();
      throw new LlmError(`${label} ${res.status}: ${body}`, res.status, !isFatalStatus(res.status));
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Transport dự phòng: chạy `curl` khi `fetch` của Bun không kết nối được host.
 * curl có sẵn trên Windows 10+/macOS/Linux và dùng OS resolver nên vượt được lỗi
 * DNS nội bộ của Bun. Chỉ chạy khi native fetch đã ném lỗi kết nối.
 */
async function curlJson(
  url: string,
  init: RequestInit,
  label: string,
  nativeErr: unknown,
): Promise<any> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = (init.headers ?? {}) as Record<string, string>;
  const args = ['-sS', '--max-time', String(Math.ceil(TIMEOUT_MS / 1000)), '-X', method];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (init.body != null) args.push('--data-binary', '@-'); // body qua stdin, né giới hạn/escaping argv
  args.push('-w', '\n%{http_code}', url);

  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(['curl', ...args], {
      stdin: init.body != null ? 'pipe' : 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
  } catch {
    // không có curl → trả về lỗi mạng gốc của fetch
    throw new LlmError(
      `${label}: lỗi mạng — ${nativeErr instanceof Error ? nativeErr.message : String(nativeErr)} (curl fallback không khả dụng)`,
      undefined,
      true,
    );
  }

  if (init.body != null) {
    const sink = proc.stdin as import('bun').FileSink;
    sink.write(init.body as string);
    await sink.end();
  }
  const out = await new Response(proc.stdout as ReadableStream).text();
  const errText = await new Response(proc.stderr as ReadableStream).text();
  const code = await proc.exited;

  // 28 = curl OPERATION_TIMEDOUT (chạm --max-time), khác với lỗi mạng thường.
  if (code !== 0)
    throw new LlmError(`${label}: curl lỗi (${code}) ${errText.trim()}`, undefined, true, code === 28);

  const nl = out.lastIndexOf('\n');
  const status = Number(out.slice(nl + 1).trim());
  const body = out.slice(0, Math.max(0, nl));
  if (!(status >= 200 && status < 300))
    throw new LlmError(`${label} ${status}: ${body}`, status, !isFatalStatus(status));
  return JSON.parse(body);
}

/** Thử lại có trần + backoff, CHỈ với lỗi retryable. Lỗi fatal ném ngay. */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const retryable = e instanceof LlmError && e.retryable;
      if (!retryable || attempt === MAX_RETRIES) break;
      // Timeout có ngân sách riêng, ít hơn: chờ 3×90s rồi vẫn hỏng là vô ích.
      if (e instanceof LlmError && e.timedOut && attempt >= TIMEOUT_RETRIES) break;
      await new Promise((r) => setTimeout(r, 600 * 3 ** attempt)); // 0.6s, 1.8s
    }
  }
  throw lastErr;
}

/** Gỡ ```json fence nếu model trả kèm. */
function parseJson<T>(raw: string): T {
  const cleaned = raw
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // đôi khi model chèn lời dẫn — bắt object ngoài cùng
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]) as T;
    throw new Error('LLM không trả về JSON hợp lệ');
  }
}

async function callAnthropic(
  cfg: LlmConfig,
  system: string,
  user: string,
): Promise<string> {
  const data = await fetchJson(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 2000,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    },
    'Anthropic',
  );
  return data.content
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text)
    .join('\n');
}

async function callGemini(
  cfg: LlmConfig,
  system: string,
  user: string,
): Promise<string> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`;

  const data = await fetchJson(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
      }),
    },
    'Gemini',
  );
  return data.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
}

export async function complete<T>(
  cfg: LlmConfig,
  system: string,
  user: string,
): Promise<T> {
  // retry chỉ bọc cuộc gọi mạng; parseJson để NGOÀI — JSON hỏng từ 200 gọi lại
  // cũng vô ích, chỉ tốn thêm tiền.
  const raw = await withRetry(() =>
    cfg.provider === 'anthropic'
      ? callAnthropic(cfg, system, user)
      : callGemini(cfg, system, user),
  );
  return parseJson<T>(raw);
}
