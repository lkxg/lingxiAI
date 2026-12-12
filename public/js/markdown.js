// Markdown 渲染：marked（GFM）+ highlight.js 代码高亮 + KaTeX 数学公式 + DOMPurify 清洗
import { icon } from './icons.js';

const { marked, DOMPurify, hljs, katex } = window;

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderTex(tex, displayMode) {
  try {
    return katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html', strict: 'ignore' });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

const mathExtension = {
  extensions: [
    {
      name: 'blockMath',
      level: 'block',
      start(src) {
        const i = src.indexOf('$$');
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
        if (m) return { type: 'blockMath', raw: m[0], text: m[1].trim() };
      },
      renderer: (token) => `<div class="math-block">${renderTex(token.text, true)}</div>`,
    },
    {
      name: 'inlineMath',
      level: 'inline',
      start(src) {
        const i = src.indexOf('$');
        return i < 0 ? undefined : i;
      },
      tokenizer(src) {
        let m = /^\$\$([^$]+?)\$\$/.exec(src);
        if (m) return { type: 'inlineMath', raw: m[0], text: m[1].trim(), display: true };
        // 要求 $ 内侧不紧挨空格、右侧 $ 后不跟数字，避免把 "$5 和 $10" 之类的金额误判为公式
        m = /^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/.exec(src);
        if (m) return { type: 'inlineMath', raw: m[0], text: m[1], display: false };
      },
      renderer: (token) => renderTex(token.text, token.display),
    },
  ],
};

const md = new marked.Marked({ gfm: true, breaks: true });
md.use(mathExtension);
md.use({
  renderer: {
    code({ text, lang }) {
      const language = String(lang || '').trim().split(/\s+/)[0].toLowerCase();
      let html = '';
      if (language && hljs.getLanguage(language)) {
        try {
          html = hljs.highlight(text, { language, ignoreIllegals: true }).value;
        } catch {
          html = '';
        }
      }
      if (!html) html = escapeHtml(text);
      return (
        `<div class="code-block"><div class="code-head"><span>${escapeHtml(language || 'text')}</span>` +
        `<button type="button" class="code-copy" data-action="copy-code">${icon('copy', 14)}<span>复制</span></button></div>` +
        `<pre><code class="hljs">${html}</code></pre></div>`
      );
    },
    // 模型输出里的原始 HTML 一律按文本显示（<br> 除外，表格单元格里经常用到）
    html({ text }) {
      if (/^\s*<br\s*\/?>\s*$/i.test(text)) return '<br>';
      return escapeHtml(text);
    },
  },
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

// 把 \( \) 和 \[ \] 转成 $ / $$，跳过代码块与行内代码
function normalizeMath(src) {
  return src
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => `$$${tex}$$`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => `$${tex}$`)
    )
    .join('');
}

export function renderMarkdown(text) {
  const html = md.parse(normalizeMath(String(text || '')));
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form'] });
}

// 渲染后的 DOM 处理：表格外包一层可横向滚动的容器
export function enhanceRendered(container) {
  container.querySelectorAll('table').forEach((table) => {
    if (table.parentElement.classList.contains('table-wrap')) return;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.replaceWith(wrap);
    wrap.appendChild(table);
  });
}

// 部分模型（如 DeepSeek-R1 经第三方转发、QwQ 等）把思考过程放在 <think> 标签里
export function splitThink(text) {
  const m = /^\s*<think>([\s\S]*?)(<\/think>|$)/.exec(text || '');
  if (!m) return { reasoning: '', content: text || '', open: false };
  return { reasoning: m[1].trim(), content: text.slice(m[0].length).replace(/^\s+/, ''), open: !m[2] };
}
