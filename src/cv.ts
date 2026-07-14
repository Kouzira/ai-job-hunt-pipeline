/**
 * Trích text từ CV. Hỗ trợ .tex (chính), .md, .txt.
 * Không dùng thư viện PDF: CV gốc là LaTeX, parse thẳng nguồn cho sạch.
 */

/** Tên môi trường / lệnh còn sót lại sau khi bóc macro — bỏ hẳn dòng. */
const NOISE = new Set([
  'center', 'document', 'itemize', 'enumerate', 'highlights',
  'tabularx', 'tabular', 'flushleft', 'flushright', 'primaryColor',
]);

export function texToText(src: string): string {
  let s = src;

  // comment (giữ \% escaped)
  s = s.replace(/(^|[^\\])%.*$/gm, '$1');

  // chỉ lấy phần thân
  const body = s.match(/\\begin\{document\}([\s\S]*)\\end\{document\}/);
  if (body) s = body[1];

  // môi trường + tham số tuỳ chọn: \begin{tabularx}{\textwidth}{@{}lX@{}}
  s = s.replace(/\\(begin|end)\{[^}]*\}(\{[^{}]*\})*(\[[^\]]*\])*/g, '\n');

  s = s.replace(/\\href\{[^}]*\}\{([^}]*)\}/g, '$1');
  s = s.replace(/\\(section|subsection|textbf|textit|textnormal|emph)\*?\{([^}]*)\}/g, '$2');

  // macro nhiều tham số: \experienceitem{a}{b}{c}{d} -> "a · b · c · d"
  s = s.replace(/\\[a-zA-Z]+\*?((?:\{[^{}]*\})+)/g, (_m, args: string) =>
    args.slice(1, -1).split('}{').join(' · '),
  );

  s = s.replace(/\\item\b/g, '\n- ');
  s = s.replace(/\\\\/g, '\n');

  // "\&" là ký tự & thật, khác hẳn "&" ngăn cột. Giấu nó đi trước khi đụng tới &.
  s = s.replace(/\\&/g, '\u0000');
  s = s.replace(/\\[a-zA-Z]+\b/g, ' ');   // macro trần: \vspace, \faPhone…
  s = s.replace(/\\([%#_$])/g, '$1');     // ký tự escaped -> ký tự thật
  s = s.replace(/\\/g, ' ');

  // đặc tả cột / khoảng cách: [4pt]  {@{}>{\bfseries}lX@{}}  2pt
  s = s.replace(/\[\s*-?[\d.]+\s*(pt|cm|mm|em|ex|in)\s*\]/g, ' ');
  s = s.replace(/^\s*-?[\d.]+(pt|cm|mm|em|ex|in)\s*$/gm, '');
  s = s.replace(/[@>]\s*\{[^}]*\}/g, ' ');
  s = s.replace(/[{}$~^]/g, ' ');
  s = s.replace(/&/g, ': ');              // cột bảng -> "Nhãn: giá trị"
  s = s.replace(/\u0000/g, '&');          // trả lại & thật

  return s
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').replace(/^[:·\-\s]+|[·\s]+$/g, '').trim())
    .filter(
      (l) =>
        l.length > 1 &&
        !NOISE.has(l) &&
        !/^[\W\d]+$/.test(l) &&              // chỉ ký hiệu / số
        !/^[a-zA-Z]{1,3}$/.test(l),          // đặc tả cột còn sót: "lX", "rl"
    )
    .join('\n');
}

export function extract(filename: string, content: string): string {
  const f = filename.toLowerCase();
  if (f.endsWith('.tex')) return texToText(content);
  if (f.endsWith('.md')) {
    return content.replace(/^#+\s*/gm, '').replace(/[*_`]/g, '').trim();
  }
  return content.trim();
}
