// 与模型接口通信：支持 OpenAI 兼容格式与 Anthropic 格式，支持“服务器代理”与“浏览器直连”

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// 与服务端 normalizeBaseUrl 保持一致
export function normalizeBaseUrl(raw) {
  const url = new URL(String(raw || '').trim());
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('API 地址只支持 http:// 或 https://');
  let p = url.pathname.replace(/\/+$/, '');
  p = p.replace(/\/(chat\/completions|messages|models)$/, '');
  url.pathname = p || '/v1';
  url.hash = '';
  return url;
}

function endpoint(baseUrl, suffix) {
  const url = normalizeBaseUrl(baseUrl);
  url.pathname = url.pathname.replace(/\/+$/, '') + suffix;
  return url.toString();
}

export function previewEndpoint(profile) {
  try {
    return endpoint(profile.baseUrl, profile.provider === 'anthropic' ? '/messages' : '/chat/completions');
  } catch {
    return '';
  }
}

function directHeaders(provider, apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  const key = String(apiKey || '').trim();
  if (provider === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    if (key) headers['x-api-key'] = key;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

const STATUS_HINTS = {
  400: '请求参数有误，可能是模型名称不对或该模型不支持某些参数（如图片、温度）',
  401: 'API Key 无效或缺失',
  403: '没有访问权限，请检查 Key 的权限或账户状态',
  404: '接口地址或模型不存在，请检查 API 地址和模型名称',
  413: '请求内容过大，请减少附件或上下文',
  429: '请求过于频繁或额度不足',
  500: '服务端内部错误',
  502: '网关错误，无法连接到上游接口',
  503: '服务暂时不可用',
};

async function readError(res) {
  const text = await res.text().catch(() => '');
  let detail = text;
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j.message ?? j.detail ?? j;
    detail = typeof e === 'string' ? e : e.message || JSON.stringify(e);
  } catch {
    /* 非 JSON 响应，直接使用原文 */
  }
  detail = String(detail || '').trim().slice(0, 600);
  const hint = STATUS_HINTS[res.status];
  const head = `HTTP ${res.status}${hint ? ` · ${hint}` : ''}`;
  return new ApiError(detail ? `${head}\n${detail}` : head, res.status);
}

async function send(profile, kind, payload, signal) {
  const provider = profile.provider === 'anthropic' ? 'anthropic' : 'openai';
  try {
    if (profile.mode === 'direct') {
      if (kind === 'models') {
        return await fetch(endpoint(profile.baseUrl, '/models'), { headers: directHeaders(provider, profile.apiKey), signal });
      }
      return await fetch(endpoint(profile.baseUrl, provider === 'anthropic' ? '/messages' : '/chat/completions'), {
        method: 'POST',
        headers: directHeaders(provider, profile.apiKey),
        body: JSON.stringify(payload),
        signal,
      });
    }
    return await fetch(kind === 'models' ? 'api/models' : 'api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey, payload }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    if (profile.mode === 'direct') {
      throw new ApiError('浏览器直连失败：接口可能不允许跨域访问（CORS），或地址无法访问。可以在设置中改用“服务器代理”。');
    }
    throw new ApiError(`无法连接到本站服务器：${err.message}`);
  }
}

export async function fetchModels(profile) {
  const res = await send(profile, 'models');
  if (!res.ok) throw await readError(res);
  const data = await res.json();
  const list = Array.isArray(data) ? data : data.data || data.models || [];
  const ids = list
    .map((m) => (typeof m === 'string' ? m : m.id || m.name))
    .filter(Boolean)
    .map((s) => String(s).replace(/^models\//, ''));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

// ---------- 请求体构造 ----------

function textWithFiles(msg) {
  let text = msg.content || '';
  for (const f of msg.attachments || []) {
    if (f.type === 'file') text += `\n\n<file name="${f.name}">\n${f.text}\n</file>`;
  }
  return text;
}

function openaiContent(msg) {
  const text = textWithFiles(msg);
  const images = (msg.attachments || []).filter((a) => a.type === 'image');
  if (msg.role !== 'user' || !images.length) return text;
  return [
    ...(text ? [{ type: 'text', text }] : []),
    ...images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
  ];
}

function anthropicContent(msg) {
  const text = textWithFiles(msg);
  const images = (msg.attachments || []).filter((a) => a.type === 'image');
  if (msg.role !== 'user' || !images.length) return text;
  return [
    ...images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mime, data: img.dataUrl.slice(img.dataUrl.indexOf(',') + 1) },
    })),
    ...(text ? [{ type: 'text', text }] : []),
  ];
}

export function buildPayload({ profile, model, system, history, params, stream }) {
  const maxTokens = Number(params.maxTokens) > 0 ? Math.floor(Number(params.maxTokens)) : 0;
  if (profile.provider === 'anthropic') {
    // Anthropic 要求 user / assistant 交替出现，合并相邻的同角色消息
    const messages = [];
    for (const m of history) {
      const content = anthropicContent(m);
      const prev = messages[messages.length - 1];
      if (prev && prev.role === m.role && typeof prev.content === 'string' && typeof content === 'string') {
        prev.content += `\n\n${content}`;
      } else {
        messages.push({ role: m.role, content });
      }
    }
    const payload = { model, messages, max_tokens: maxTokens || 4096, stream };
    if (system) payload.system = system;
    if (params.useTemperature) payload.temperature = Math.min(1, Number(params.temperature));
    return payload;
  }
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  for (const m of history) messages.push({ role: m.role, content: openaiContent(m) });
  const payload = { model, messages, stream };
  if (params.useTemperature) payload.temperature = Number(params.temperature);
  if (maxTokens) payload.max_tokens = maxTokens;
  return payload;
}

// ---------- 响应解析 ----------

function applyOpenAI(j, out) {
  if (j.error) throw new ApiError(typeof j.error === 'string' ? j.error : j.error.message || JSON.stringify(j.error));
  const choice = j.choices && j.choices[0];
  if (choice) {
    const d = choice.delta || choice.message || {};
    const reasoning = d.reasoning_content ?? (typeof d.reasoning === 'string' ? d.reasoning : null);
    if (reasoning) out.reasoning += reasoning;
    if (typeof d.content === 'string') out.content += d.content;
    if (choice.finish_reason) out.finish = choice.finish_reason;
  }
  if (j.usage) out.usage = { input: j.usage.prompt_tokens, output: j.usage.completion_tokens };
}

function applyAnthropic(j, out) {
  switch (j.type) {
    case 'error':
      throw new ApiError((j.error && j.error.message) || 'Anthropic 接口返回错误');
    case 'message_start':
      if (j.message && j.message.usage) out.usage = { input: j.message.usage.input_tokens, output: 0 };
      break;
    case 'content_block_delta':
      if (j.delta.type === 'text_delta') out.content += j.delta.text;
      else if (j.delta.type === 'thinking_delta') out.reasoning += j.delta.thinking;
      break;
    case 'message_delta':
      if (j.usage) out.usage = { ...(out.usage || {}), output: j.usage.output_tokens };
      if (j.delta && j.delta.stop_reason) out.finish = j.delta.stop_reason;
      break;
    case 'message': // 非流式响应
      for (const block of j.content || []) {
        if (block.type === 'text') out.content += block.text;
        else if (block.type === 'thinking') out.reasoning += block.thinking;
      }
      if (j.usage) out.usage = { input: j.usage.input_tokens, output: j.usage.output_tokens };
      out.finish = j.stop_reason;
      break;
    default:
  }
}

export async function chat({ profile, payload, signal, onUpdate }) {
  const res = await send(profile, 'chat', payload, signal);
  if (!res.ok) throw await readError(res);
  const apply = profile.provider === 'anthropic' ? applyAnthropic : applyOpenAI;
  const out = { content: '', reasoning: '', usage: null, finish: null };

  const handleLine = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    apply(json, out);
  };

  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('event-stream') || !res.body) {
    const text = await res.text();
    if (/^\s*(data|event):/.test(text)) {
      text.split(/\r?\n/).forEach(handleLine);
    } else {
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new ApiError(`接口返回了无法解析的内容：${text.slice(0, 300)}`);
      }
      apply(json, out);
    }
    onUpdate && onUpdate(out);
    return out;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        handleLine(buffer.slice(0, nl).replace(/\r$/, ''));
        buffer = buffer.slice(nl + 1);
      }
      onUpdate && onUpdate(out);
    }
    buffer += decoder.decode();
    if (buffer) handleLine(buffer.trim());
  } catch (err) {
    reader.cancel().catch(() => {});
    throw err;
  }
  onUpdate && onUpdate(out);
  return out;
}
