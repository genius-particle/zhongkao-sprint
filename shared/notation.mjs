import katex from 'katex';

const delimiters = [['$$', '$$', true], ['$', '$', false], ['\\(', '\\)', false], ['\\[', '\\]', true]];

/** @returns {Array<{text:string, html?:string, block?:boolean}>} */
export function notation(text) {
  const parts = [];
  let literal = '';
  for (let i = 0; i < text.length;) {
    if (text.startsWith('\\$', i)) {
      literal += '$';
      i += 2;
      continue;
    }
    const pair = delimiters.find(([open]) => text.startsWith(open, i));
    if (!pair) {
      literal += text[i++];
      continue;
    }
    if (literal) parts.push({ text: literal });
    literal = '';
    const [open, close, block] = pair;
    const start = i + open.length;
    i = start;
    while (i < text.length && !text.startsWith(close, i)) i += text[i] === '\\' ? 2 : 1;
    const source = text.slice(start, i).trim();
    if (i >= text.length || !source || source.length > 2048) throw new Error('公式为空、过长或未闭合');
    if (/\\(?:href|url|includegraphics|html\w+|def|gdef|newcommand|require)\b/.test(source)) {
      throw new Error('公式不能加载外部资源或自定义命令');
    }
    const html = katex.renderToString(source, {
      displayMode: block, trust: false, throwOnError: true, strict: 'ignore',
      maxExpand: 256, maxSize: 12,
    });
    parts.push({ text: source, block, html });
    i += close.length;
  }
  if (literal) parts.push({ text: literal });
  return parts;
}
