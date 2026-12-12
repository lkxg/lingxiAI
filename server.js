#!/usr/bin/env node
// 灵犀 Chat 服务端：托管静态页面 + 把聊天请求流式代理到用户自己的 API endpoint。
// 零依赖，Node.js 18+ 即可运行：node server.js
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const PORT = Number(process.env.PORT) || 8000;
const HOST = process.env.HOST || '0.0.0.0';
const DEMO = /^(1|true|yes|on)$/i.test(process.env.DEMO || '');
// 逗号分隔的主机名白名单，例如 ALLOWED_HOSTS=api.openai.com,api.deepseek.com；留空表示不限制
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEMO_BASE_URL = `http://127.0.0.1:${PORT}/demo/v1`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // connect-src 放开 http/https，是为了支持“浏览器直连”模式
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' http: https:",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; '),
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, data) {
  if (res.headersSent) return res.end();
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: { message } });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, '请求体过大（上限 32MB），请减少附件大小'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new HttpError(400, '请求体不是合法的 JSON'));
      }
    });
    req.on('error', reject);
  });
}

// 接受 https://host、https://host/v1、https://host/v1/chat/completions 等写法，统一成 base URL
function normalizeBaseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new HttpError(400, 'API 地址格式不正确，应类似 https://api.example.com/v1');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'API 地址只支持 http:// 或 https://');
  }
  let p = url.pathname.replace(/\/+$/, '');
  p = p.replace(/\/(chat\/completions|messages|models)$/, '');
  url.pathname = p || '/v1';
  url.hash = '';
  return url;
}

function endpointUrl(baseUrl, suffix) {
  const url = normalizeBaseUrl(baseUrl);
  url.pathname = url.pathname.replace(/\/+$/, '') + suffix;
  const isDemo = DEMO && url.href.startsWith(DEMO_BASE_URL);
  if (!isDemo && ALLOWED_HOSTS.length) {
    const host = url.hostname.toLowerCase();
    if (!ALLOWED_HOSTS.includes(host) && !ALLOWED_HOSTS.includes(url.host.toLowerCase())) {
      throw new HttpError(403, `服务器未允许代理到 ${url.host}（请检查 ALLOWED_HOSTS 配置）`);
    }
  }
  return url;
}

function authHeaders(provider, apiKey) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const key = String(apiKey || '').trim();
  if (provider === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (key) headers['x-api-key'] = key;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function describeFetchError(err, url) {
  const cause = err && err.cause;
  const code = (cause && (cause.code || cause.message)) || err.message;
  return `无法连接到 ${url.host}（${code}）`;
}

async function proxyRequest(req, res, url, init) {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) return;
    return sendError(res, 502, describeFetchError(err, url));
  }

  res.writeHead(upstream.status, {
    ...SECURITY_HEADERS,
    'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  if (!upstream.body) return res.end();
  try {
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    // 客户端中断或上游断开，连接已关闭，无需处理
  }
}

async function handleChat(req, res) {
  const body = await readJson(req);
  const provider = body.provider === 'anthropic' ? 'anthropic' : 'openai';
  if (!body.payload || typeof body.payload !== 'object') throw new HttpError(400, '缺少 payload');
  const url = endpointUrl(body.baseUrl, provider === 'anthropic' ? '/messages' : '/chat/completions');
  await proxyRequest(req, res, url, {
    method: 'POST',
    headers: authHeaders(provider, body.apiKey),
    body: JSON.stringify(body.payload),
  });
}

async function handleModels(req, res) {
  const body = await readJson(req);
  const provider = body.provider === 'anthropic' ? 'anthropic' : 'openai';
  const url = endpointUrl(body.baseUrl, '/models');
  if (provider === 'anthropic') url.searchParams.set('limit', '1000');
  await proxyRequest(req, res, url, { method: 'GET', headers: authHeaders(provider, body.apiKey) });
}

// ---------- 演示接口（DEMO=1 时启用），用来在没有真实 API 时体验页面 ----------

const DEMO_REASONING =
  '用户发来了一条消息，想看看这个聊天页面的效果。请求已经通过服务器代理到达演示接口，' +
  '说明代理和流式输出都正常。我来组织一段回复：先复述用户的问题，再展示代码高亮、数学公式和表格，' +
  '最后提醒用户把 API 地址换成自己的 endpoint。';

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p.type === 'text' ? p.text : p.type === 'image_url' || p.type === 'image' ? '[图片]' : ''))
      .join(' ');
  }
  return '';
}

function demoAnswer(messages) {
  const lastUser = [...(messages || [])].reverse().find((m) => m.role === 'user');
  const said = textOf(lastUser && lastUser.content).replace(/\s+/g, ' ').trim().slice(0, 120) || '（空消息）';
  return [
    '这是来自**演示接口**的回复：服务器代理和流式输出都工作正常。',
    '',
    `> 你刚才说：「${said}」`,
    '',
    '在 **设置 → API 配置** 里把地址换成你自己的 endpoint 和 key，就能和真实模型对话了。下面展示一下页面支持的渲染效果：',
    '',
    '### 1. 代码高亮',
    '',
    '```python',
    'def fibonacci(n: int) -> list[int]:',
    '    """返回前 n 个斐波那契数"""',
    '    seq = [0, 1]',
    '    while len(seq) < n:',
    '        seq.append(seq[-1] + seq[-2])',
    '    return seq[:n]',
    '',
    'print(fibonacci(10))  # [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]',
    '```',
    '',
    '### 2. 数学公式',
    '',
    '行内公式 $E = mc^2$，以及块级公式：',
    '',
    '$$',
    '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
    '$$',
    '',
    '### 3. 表格与列表',
    '',
    '| 功能 | 说明 |',
    '| --- | --- |',
    '| 多会话 | 保存在浏览器本地 IndexedDB，无需注册 |',
    '| 多 API 配置 | OpenAI 兼容格式 / Anthropic 格式 |',
    '| 附件 | 图片（视觉模型）和文本 / 代码文件 |',
    '',
    '- 支持随时**停止**、**重新生成**、**编辑**后重发',
    '- 支持导出 Markdown / JSON 备份',
  ].join('\n');
}

function demoTitle(messages) {
  const all = (messages || []).map((m) => textOf(m.content)).join('\n');
  const m = all.match(/用户：(.+)/);
  const topic = (m ? m[1] : all).replace(/\s+/g, ' ').trim().slice(0, 12);
  return `演示：${topic || '新对话'}`;
}

function chunkText(text) {
  const out = [];
  for (let i = 0; i < text.length; ) {
    const n = 2 + Math.floor(Math.random() * 5);
    out.push(text.slice(i, i + n));
    i += n;
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function demoStream(res, pieces, toEvent) {
  let closed = false;
  res.on('close', () => (closed = true));
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  for (const piece of pieces) {
    if (closed) return;
    for (const ev of toEvent(piece)) res.write(ev);
    await sleep(14 + Math.random() * 22);
  }
}

async function handleDemo(req, res, pathname) {
  if (pathname === '/demo/v1/models') {
    return sendJson(res, 200, {
      object: 'list',
      data: [
        { id: 'demo-chat', object: 'model' },
        { id: 'demo-reasoner', object: 'model' },
      ],
    });
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Method Not Allowed');
  const payload = await readJson(req);
  const model = String(payload.model || 'demo-chat');
  const thinks = /reason|think/i.test(model);

  if (pathname === '/demo/v1/chat/completions') {
    if (!payload.stream) {
      return sendJson(res, 200, {
        id: 'demo',
        object: 'chat.completion',
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: demoTitle(payload.messages) }, finish_reason: 'stop' }],
      });
    }
    const pieces = [
      ...(thinks ? chunkText(DEMO_REASONING).map((t) => ({ reasoning: t })) : []),
      ...chunkText(demoAnswer(payload.messages)).map((t) => ({ content: t })),
    ];
    const frame = (delta, extra = {}) =>
      `data: ${JSON.stringify({ id: 'demo', object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, ...extra }] })}\n\n`;
    await demoStream(res, pieces, (p) => [
      frame(p.reasoning ? { reasoning_content: p.reasoning } : { content: p.content }),
    ]);
    if (!res.writableEnded) {
      res.write(frame({}, { finish_reason: 'stop' }));
      res.end('data: [DONE]\n\n');
    }
    return;
  }

  if (pathname === '/demo/v1/messages') {
    const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
    if (!payload.stream) {
      return sendJson(res, 200, {
        id: 'demo',
        type: 'message',
        role: 'assistant',
        model,
        content: [{ type: 'text', text: demoTitle(payload.messages) }],
        stop_reason: 'end_turn',
      });
    }
    const pieces = [];
    if (thinks) {
      pieces.push({ start: { index: 0, content_block: { type: 'thinking', thinking: '' } } });
      chunkText(DEMO_REASONING).forEach((t) => pieces.push({ delta: { index: 0, delta: { type: 'thinking_delta', thinking: t } } }));
      pieces.push({ stop: { index: 0 } });
    }
    const idx = thinks ? 1 : 0;
    pieces.push({ start: { index: idx, content_block: { type: 'text', text: '' } } });
    chunkText(demoAnswer(payload.messages)).forEach((t) => pieces.push({ delta: { index: idx, delta: { type: 'text_delta', text: t } } }));
    pieces.push({ stop: { index: idx } });

    await demoStream(res, [{ begin: true }, ...pieces], (p) => {
      if (p.begin) return [sse('message_start', { message: { id: 'demo', type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: 42, output_tokens: 0 } } })];
      if (p.start) return [sse('content_block_start', p.start)];
      if (p.delta) return [sse('content_block_delta', p.delta)];
      return [sse('content_block_stop', p.stop)];
    });
    if (!res.writableEnded) {
      res.write(sse('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 320 } }));
      res.end(sse('message_stop', {}));
    }
    return;
  }
  throw new HttpError(404, 'Not Found');
}

// ---------- 静态文件 ----------

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method Not Allowed');
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Bad Request');
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(403, 'Forbidden');

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': rel.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, demo: DEMO, demoBaseUrl: DEMO ? DEMO_BASE_URL : null });
    }
    if (pathname === '/api/chat') {
      if (req.method !== 'POST') throw new HttpError(405, 'Method Not Allowed');
      return await handleChat(req, res);
    }
    if (pathname === '/api/models') {
      if (req.method !== 'POST') throw new HttpError(405, 'Method Not Allowed');
      return await handleModels(req, res);
    }
    if (DEMO && pathname.startsWith('/demo/v1/')) return await handleDemo(req, res, pathname);
    return serveStatic(req, res, pathname);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    sendError(res, status, err.message || '服务器内部错误');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`灵犀 Chat 已启动：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/`);
  if (DEMO) console.log(`演示接口：${DEMO_BASE_URL}（任意 key 均可）`);
  if (ALLOWED_HOSTS.length) console.log(`仅允许代理到：${ALLOWED_HOSTS.join(', ')}`);
});
