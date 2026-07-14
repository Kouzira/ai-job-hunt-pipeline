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
  const res = await fetch('https://api.anthropic.com/v1/messages', {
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
  });

  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as any;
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

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as any;
  return data.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
}

export async function complete<T>(
  cfg: LlmConfig,
  system: string,
  user: string,
): Promise<T> {
  const raw =
    cfg.provider === 'anthropic'
      ? await callAnthropic(cfg, system, user)
      : await callGemini(cfg, system, user);
  return parseJson<T>(raw);
}
