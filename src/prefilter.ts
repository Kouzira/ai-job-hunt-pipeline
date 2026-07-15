/**
 * Bộ lọc OFFLINE chạy TRƯỚC khi gọi LLM chấm điểm, để khỏi tốn một lần gọi LLM.
 *
 * Chặn được: JD KHÁC STACK — nêu rõ >= MIN_JD_TECH công nghệ mà CV không dính
 * cái nào (shop Java/PHP, iOS thuần Swift…).
 *
 * KHÔNG chặn được (và cố tình vậy): JD khác ngành hẳn — kế toán, bán hàng — vì
 * chúng không chứa token công nghệ nào, nên jd.size = 0 < MIN_JD_TECH và rơi vào
 * nhánh fail-open. Những JD đó vẫn tốn một lần gọi LLM. Đây là ĐÁNH ĐỔI CÓ CHỦ Ý,
 * không phải thiếu sót: "0 token công nghệ" KHÔNG đồng nghĩa "không liên quan" —
 * một JD tiếng Việt viết "kỹ sư trí tuệ nhân tạo, xây dựng mô hình học sâu" cũng
 * có 0 token, và skip theo tiêu chí đó sẽ giết đúng loại JD ta cần nhất.
 *
 * Nguyên tắc an toàn: THÀ bỏ sót (vẫn gọi LLM) còn hơn skip nhầm một JD hợp lệ.
 * Vì vậy chỉ skip khi CỰC rõ, và "fail open" — không chắc thì để LLM quyết.
 *
 * Ngôn ngữ-bất biến: chỉ so khớp "tech token" (tên ngôn ngữ / framework / công cụ).
 * Chúng viết y hệt trong JD tiếng Việt lẫn tiếng Anh (JD ở VN thường trộn 2 thứ
 * tiếng), nên bộ lọc KHÔNG misfire khi CV tiếng Anh mà JD tiếng Việt — điều mà
 * một bộ lọc so khớp từ ngữ tự nhiên chắc chắn mắc phải.
 */

// Chỉ gồm token định danh công nghệ KHÔNG nhập nhằng (bỏ 'cv','go','r','c'…).
// Thiếu sót ở đây chỉ khiến bộ lọc thận trọng hơn (fail open) — an toàn.
const TECH = new Set<string>([
  // ngôn ngữ
  'python', 'typescript', 'javascript', 'c++', 'c#', 'java', 'kotlin', 'swift',
  'scala', 'rust', 'golang', 'php', 'ruby', 'matlab', 'dart',
  // ML / DL
  'pytorch', 'tensorflow', 'keras', 'scikit-learn', 'sklearn', 'huggingface',
  'transformers', 'phobert', 'bert', 'gpt', 'yolo', 'opencv', 'mediapipe',
  'efficientnet', 'ultralytics', 'onnx', 'xgboost', 'lightgbm',
  // LLM / AI eng
  'llm', 'llms', 'rag', 'graphrag', 'nlp', 'langchain', 'llamaindex', 'openai',
  'gemini', 'anthropic', 'embeddings', 'bge-m3', 'faiss', 'milvus', 'qdrant',
  'pinecone', 'weaviate', 'chromadb',
  // web / backend
  'react', 'reactjs', 'nextjs', 'vue', 'vuejs', 'angular', 'svelte', 'nodejs',
  'node.js', 'express', 'fastapi', 'flask', 'django', 'spring', 'laravel',
  'dotnet', '.net', 'graphql', 'grpc', 'tailwind', 'webpack', 'vite',
  // data / db
  'sql', 'postgresql', 'postgres', 'mysql', 'mongodb', 'redis', 'sqlite',
  'elasticsearch', 'kafka', 'spark', 'hadoop', 'airflow', 'dbt', 'snowflake',
  'databricks', 'pandas', 'numpy', 'powerbi', 'tableau', 'looker',
  // devops / cloud
  'docker', 'kubernetes', 'k8s', 'aws', 'gcp', 'azure', 'terraform', 'ansible',
  'jenkins', 'gitlab', 'github', 'cicd', 'ci/cd', 'linux', 'nginx', 'mlops',
  // automation
  'n8n', 'playwright', 'selenium', 'zapier',
]);

/** Số tech token PHÂN BIỆT tối thiểu trong JD để dám kết luận "khác ngành". */
const MIN_JD_TECH = 4;

function techTokens(text: string): Set<string> {
  const found = new Set<string>();
  // giữ . + # - vì chúng nằm trong token thật: node.js, c++, c#, ci/cd, scikit-learn
  for (const raw of text.toLowerCase().match(/[a-z0-9][a-z0-9.+#/-]*/g) ?? []) {
    // gọt dấu câu ở rìa (. / -) nhưng GIỮ + # vì chúng thuộc token thật (c++, c#)
    const t = raw.replace(/^[./-]+|[./-]+$/g, '');
    if (TECH.has(t)) found.add(t);
  }
  return found;
}

export interface PrefilterResult {
  skip: boolean;
  reason: string;
  jdTech: string[]; // tech token thấy trong JD
  overlap: string[]; // tech token JD ∩ CV
}

/**
 * Trả skip=true CHỈ khi JD nêu >= MIN_JD_TECH công nghệ rõ ràng mà CV không dính
 * cái nào — dấu hiệu chắc chắn khác ngành. Mọi trường hợp còn lại: skip=false
 * (để LLM chấm), kể cả JD ít/không có tech token (không đủ cơ sở để loại).
 */
export function prefilter(cvText: string, jdText: string): PrefilterResult {
  const jd = techTokens(jdText);
  const cv = techTokens(cvText);
  const overlap = [...jd].filter((t) => cv.has(t));
  const skip = jd.size >= MIN_JD_TECH && overlap.length === 0;
  return {
    skip,
    reason: skip
      ? `JD nêu ${jd.size} công nghệ (${[...jd].slice(0, 6).join(', ')}${jd.size > 6 ? '…' : ''}) mà CV không có cái nào — nhiều khả năng khác ngành, bỏ qua để khỏi tốn LLM. Bấm chấm lại (force) nếu muốn LLM đánh giá.`
      : '',
    jdTech: [...jd],
    overlap,
  };
}
