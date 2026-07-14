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
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 30_000);
const MAX_RETRIES = Number(process.env.LLM_MAX_RETRIES ?? 2); // tổng ≤ 3 lần gọi

/** Lỗi mang mã HTTP + cờ có nên thử lại — để lớp retry quyết định. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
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
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === 'AbortError';
    throw new LlmError(
      timedOut
        ? `${label}: quá ${TIMEOUT_MS}ms không phản hồi`
        : `${label}: lỗi mạng — ${e instanceof Error ? e.message : String(e)}`,
      undefined,
      true, // timeout và lỗi mạng đều đáng thử lại
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new LlmError(`${label} ${res.status}: ${body}`, res.status, !isFatalStatus(res.status));
  }
  return res.json();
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
