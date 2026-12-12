// 灵犀 Chat — 主程序
import { icon, hydrateIcons } from './icons.js';
import { loadSettings, saveSettings, conversationStore } from './store.js';
import { renderMarkdown, enhanceRendered, splitThink, escapeHtml as esc } from './markdown.js';
import { chat, buildPayload, fetchModels, previewEndpoint } from './api.js';

const $ = (sel, root = document) => root.querySelector(sel);
const uid = () =>
  window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const pad = (n) => String(n).padStart(2, '0');
const isMobile = () => window.matchMedia('(max-width: 860px)').matches;
const isCoarse = () => window.matchMedia('(pointer: coarse)').matches;

function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

const el = {
  app: $('#app'),
  sidebar: $('#sidebar'),
  backdrop: $('#backdrop'),
  convList: $('#conv-list'),
  search: $('#search'),
  main: $('#main'),
  topbar: $('.topbar'),
  chat: $('#chat'),
  messages: $('#messages'),
  input: $('#input'),
  send: $('#btn-send'),
  attach: $('#btn-attach'),
  fileInput: $('#file-input'),
  attachments: $('#attachments'),
  modelPicker: $('#model-picker'),
  modelBtn: $('#btn-model'),
  title: $('#conv-title'),
  exportBtn: $('#btn-export'),
  scrollBottom: $('#btn-scroll-bottom'),
  dropOverlay: $('#drop-overlay'),
  themeBtn: $('#btn-theme'),
  hint: $('#composer-hint'),
  layer: $('#layer-root'),
  toastRoot: $('#toast-root'),
};

const state = {
  settings: loadSettings(),
  conversations: [],
  currentId: null,
  search: '',
  pending: [],
  draftSystemPrompt: '',
  running: new Map(),
  server: { available: true, demo: false, demoBaseUrl: null },
  stick: true,
  modals: [],
  popover: null,
  lightbox: null,
  editingProfileId: null,
  thinkPref: new Map(),
  dirty: new Map(),
  raf: 0,
  mdCache: new Map(),
};

// ---------- 常量 ----------

const PRESETS = [
  { name: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1' },
  { name: 'Anthropic', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  { name: 'DeepSeek', provider: 'openai', baseUrl: 'https://api.deepseek.com/v1' },
  { name: 'Google Gemini', provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'OpenRouter', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: '硅基流动', provider: 'openai', baseUrl: 'https://api.siliconflow.cn/v1' },
  { name: '阿里云百炼', provider: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { name: 'Moonshot', provider: 'openai', baseUrl: 'https://api.moonshot.cn/v1' },
  { name: '智谱 GLM', provider: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  { name: 'Ollama 本地', provider: 'openai', baseUrl: 'http://localhost:11434/v1' },
];

const ROLE_PRESETS = [
  { name: '通用助手', prompt: '' },
  {
    name: '编程专家',
    prompt: '你是一位资深软件工程师。回答时先给出结论，再给出简洁、可运行的代码，并说明关键的设计取舍和潜在的坑。',
  },
  {
    name: '翻译官',
    prompt: '你是专业的中英互译译者。用户输入中文时翻译成地道自然的英文，输入其他语言时翻译成流畅的中文。只输出译文，不要解释。',
  },
  {
    name: '写作润色',
    prompt: '你是一位细致的中文编辑。在保持原意的前提下润色用户的文字，使其更通顺、简洁、有感染力，并在最后简要列出主要修改点。',
  },
  {
    name: '苏格拉底导师',
    prompt: '你是一位采用苏格拉底式提问的导师。不要直接给出答案，而是通过循序渐进的问题，引导用户自己思考并得出结论。',
  },
  {
    name: '数据分析师',
    prompt: '你是一位数据分析专家，擅长 SQL 和 Python。回答时注重清晰的假设、可复现的步骤，以及对结果的业务解读。',
  },
];

const SUGGESTIONS = [
  { icon: 'lightbulb', c: 'c1', title: '解释一个概念', desc: '用通俗的语言讲清楚量子纠缠', prompt: '请用通俗易懂的语言解释一下什么是量子纠缠，并举一个生活中的类比。' },
  { icon: 'code', c: 'c2', title: '写一段代码', desc: 'Python 实现快速排序并分析复杂度', prompt: '用 Python 实现快速排序，加上注释，并分析它的时间复杂度和空间复杂度。' },
  { icon: 'languages', c: 'c3', title: '翻译与润色', desc: '把一段中文翻译成地道的英文', prompt: '请把下面这段话翻译成地道、自然的英文：\n\n' },
  { icon: 'pen', c: 'c4', title: '帮我写作', desc: '写一封得体的请假邮件', prompt: '帮我写一封得体的请假邮件：请假 2 天，原因是家里有事，语气礼貌简洁。' },
];

const ACCENTS = [
  { id: 'violet', name: '星紫', a: '#7c5cff', b: '#c056ff' },
  { id: 'blue', name: '海蓝', a: '#2f7bff', b: '#00b4d8' },
  { id: 'emerald', name: '翡翠', a: '#0fa47a', b: '#4cc35f' },
  { id: 'rose', name: '玫红', a: '#f0446c', b: '#ff8a3d' },
  { id: 'amber', name: '琥珀', a: '#e8900c', b: '#ef5a3c' },
];

const TEXT_EXT =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|scss|less|m?js|cjs|tsx?|jsx|vue|svelte|py|rb|go|rs|java|kts?|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|sql|r|lua|pl|dart|scala|exs?|erl|hs|clj|tex|gradle|env|conf|cfg|properties|graphql|proto|svg)$/i;

// ---------- 工具函数 ----------

function toast(message, type = 'info', ms = 2600) {
  const ic = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
  const t = h(`<div class="toast ${type}"><span class="ic">${icon(ic, 16)}</span><span></span></div>`);
  t.lastElementChild.textContent = message;
  el.toastRoot.appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 220);
  }, ms);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function download(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeFilename = (s) => String(s || '对话').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);

function fmtTime(ts) {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === new Date().toDateString()) return hm;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function commitSettings() {
  saveSettings(state.settings);
  renderModelButton();
  if (!currentConv() || !currentConv().messages.length) renderMessages();
}

const currentConv = () => state.conversations.find((c) => c.id === state.currentId) || null;
const activeProfile = () =>
  state.settings.profiles.find((p) => p.id === state.settings.activeProfileId) || state.settings.profiles[0] || null;

function activeModel() {
  const p = activeProfile();
  if (!p) return '';
  if (state.settings.activeProfileId === p.id && state.settings.activeModel) return state.settings.activeModel;
  return p.defaultModel || (p.models && p.models[0]) || '';
}

// 流式输出期间节流保存（最多每 800ms 一次），结束时立即保存
const saveTimers = new Map();
function persist(conv, immediate = false) {
  const run = () => {
    clearTimeout(saveTimers.get(conv.id));
    saveTimers.delete(conv.id);
    conversationStore.put(conv).catch((err) => {
      console.error(err);
      toast(`保存对话失败：${err.message}`, 'error');
    });
  };
  if (immediate) run();
  else if (!saveTimers.has(conv.id)) saveTimers.set(conv.id, setTimeout(run, 800));
}

// ---------- 主题与外观 ----------

function resolvedTheme() {
  const t = state.settings.theme;
  if (t === 'light' || t === 'dark') return t;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyAppearance() {
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme();
  root.dataset.accent = state.settings.accent;
  root.dataset.fontsize = state.settings.fontSize;
  const t = state.settings.theme;
  const meta = { light: ['sun', '浅色'], dark: ['moon', '深色'], system: ['monitor', '跟随系统'] }[t] || ['monitor', '跟随系统'];
  el.themeBtn.innerHTML = icon(meta[0], 18);
  el.themeBtn.title = `主题：${meta[1]}（点击切换）`;
}

// ---------- 侧栏 ----------

function groupLabel(ts) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const d = new Date(ts);
  const diff = Math.round((day(new Date()) - day(d)) / 86400000);
  if (diff <= 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff < 7) return '最近 7 天';
  if (diff < 30) return '最近 30 天';
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

function renderSidebar() {
  const q = state.search.trim().toLowerCase();
  let list = [...state.conversations];
  if (q) {
    list = list.filter(
      (c) => c.title.toLowerCase().includes(q) || c.messages.some((m) => (m.content || '').toLowerCase().includes(q))
    );
  }
  list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);

  if (!list.length) {
    el.convList.innerHTML = q
      ? `<div class="conv-empty"><div class="icon-wrap">${icon('search', 20)}</div><div>没有找到与「${esc(state.search.trim())}」相关的对话</div></div>`
      : `<div class="conv-empty"><div class="icon-wrap">${icon('message', 20)}</div><div>还没有对话<br>开始一段新对话吧</div></div>`;
    return;
  }

  let html = '';
  let lastGroup = '';
  for (const c of list) {
    const g = c.pinned ? '置顶' : groupLabel(c.updatedAt);
    if (g !== lastGroup) {
      html += `<div class="conv-group-label">${g === '置顶' ? icon('pin', 12) : ''}${g}</div>`;
      lastGroup = g;
    }
    html += `<div class="conv-item${c.id === state.currentId ? ' active' : ''}" data-id="${c.id}" role="button" tabindex="0" title="${esc(c.title)}">
      ${state.running.has(c.id) ? '<span class="live-dot"></span>' : ''}
      <span class="title">${esc(c.title)}</span>
      ${c.pinned ? `<span class="pin-mark">${icon('pin', 13)}</span>` : ''}
      <span class="actions">
        <button class="icon-btn sm" type="button" data-act="pin" title="${c.pinned ? '取消置顶' : '置顶'}">${icon('pin', 14)}</button>
        <button class="icon-btn sm" type="button" data-act="rename" title="重命名">${icon('pencil', 14)}</button>
        <button class="icon-btn sm danger" type="button" data-act="delete" title="删除">${icon('trash', 14)}</button>
      </span>
    </div>`;
  }
  el.convList.innerHTML = html;
}

function startRename(id) {
  const conv = state.conversations.find((c) => c.id === id);
  const item = el.convList.querySelector(`.conv-item[data-id="${id}"]`);
  if (!conv || !item) return;
  const titleEl = item.querySelector('.title');
  const input = h('<input class="rename" maxlength="80" />');
  input.value = conv.title;
  titleEl.replaceWith(input);
  item.querySelector('.actions').style.display = 'none';
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (save && v && v !== conv.title) {
      conv.title = v;
      conv.renamed = true;
      persist(conv, true);
    }
    renderSidebar();
    renderTopbar();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) finish(true);
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

async function deleteConversation(id) {
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;
  const ok = await confirmDialog({
    title: '删除对话？',
    message: `「${conv.title}」将被永久删除，无法恢复。`,
    okText: '删除',
    danger: true,
  });
  if (!ok) return;
  const run = state.running.get(id);
  if (run) run.controller.abort();
  state.conversations = state.conversations.filter((c) => c.id !== id);
  await conversationStore.remove(id).catch(() => {});
  if (state.currentId === id) newChat();
  else renderSidebar();
  toast('对话已删除', 'success');
}

function openConversation(id) {
  closePopover();
  state.currentId = id;
  state.pending = [];
  localStorage.setItem('lingxi.current', id);
  state.stick = true;
  renderAll();
  scrollToBottom();
  closeSidebarMobile();
  if (!isCoarse()) el.input.focus();
}

function newChat() {
  closePopover();
  state.currentId = null;
  state.pending = [];
  state.draftSystemPrompt = '';
  localStorage.removeItem('lingxi.current');
  renderAll();
  closeSidebarMobile();
  if (!isCoarse()) el.input.focus();
}

function closeSidebarMobile() {
  el.app.classList.remove('sidebar-open');
}

// ---------- 顶栏 ----------

function renderModelButton() {
  const p = activeProfile();
  const m = activeModel();
  el.modelBtn.classList.toggle('placeholder', !p || !m);
  el.modelBtn.innerHTML =
    `<span class="name">${esc(m || (p ? '选择模型' : '配置 API'))}</span>` +
    (p ? `<span class="profile">${esc(p.name || '未命名')}</span>` : '') +
    `<span class="chev">${icon('chevron-down', 16)}</span>`;
}

function renderTopbar() {
  const conv = currentConv();
  el.title.textContent = conv ? conv.title : '';
  document.title = conv ? `${conv.title} · 灵犀 Chat` : '灵犀 Chat';
  renderModelButton();
}

// ---------- 弹出菜单 ----------

function closePopover() {
  if (!state.popover) return;
  state.popover.el.remove();
  state.popover.anchor.classList.remove('open');
  state.popover = null;
}

function openPopover(anchor, pop) {
  closePopover();
  anchor.parentElement.appendChild(pop);
  anchor.classList.add('open');
  state.popover = { el: pop, anchor };
}

document.addEventListener('pointerdown', (e) => {
  if (state.popover && !state.popover.el.contains(e.target) && !state.popover.anchor.contains(e.target)) closePopover();
});

function selectModel(pid, model) {
  state.settings.activeProfileId = pid;
  state.settings.activeModel = model;
  commitSettings();
  closePopover();
}

function openModelMenu() {
  if (state.popover && state.popover.anchor === el.modelBtn) return closePopover();
  if (!state.settings.profiles.length) return openSettings('api');
  const pop = h(`<div class="popover" role="listbox" aria-label="选择模型">
    <div class="popover-search"><input type="text" placeholder="搜索模型…" autocomplete="off" /></div>
    <div class="popover-scroll"></div>
    <div class="popover-foot">
      <input type="text" data-role="custom" placeholder="输入其他模型名称，回车使用" autocomplete="off" spellcheck="false" />
      <button class="menu-item" type="button" data-act="manage">${icon('settings', 16)}<span class="grow">管理 API 配置</span></button>
    </div>
  </div>`);
  const list = pop.querySelector('.popover-scroll');
  const curP = activeProfile();
  const curM = activeModel();
  const renderList = (q = '') => {
    q = q.trim().toLowerCase();
    const html = state.settings.profiles
      .map((p) => {
        const models = (p.models || []).filter((m) => m.toLowerCase().includes(q));
        if (q && !models.length) return '';
        const head = `<div class="popover-group">${icon(p.mode === 'direct' ? 'globe' : 'server', 13)}${esc(p.name || '未命名')}<span class="badge">${p.provider === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}</span></div>`;
        if (!models.length) {
          return `${head}<button class="menu-item" type="button" data-act="manage" data-pid="${p.id}"><span class="grow">还没有模型，点击添加</span>${icon('chevron-right', 15)}</button>`;
        }
        return (
          head +
          models
            .map((m) => {
              const sel = curP && p.id === curP.id && m === curM;
              return `<button class="menu-item${sel ? ' selected' : ''}" type="button" role="option" data-pid="${p.id}" data-model="${esc(m)}"><span class="grow">${esc(m)}</span>${sel ? `<span class="check">${icon('check', 16)}</span>` : ''}</button>`;
            })
            .join('')
        );
      })
      .join('');
    list.innerHTML = html || '<div class="menu-empty">没有匹配的模型，可在下方直接输入模型名称</div>';
  };
  renderList();
  pop.querySelector('.popover-search input').addEventListener('input', (e) => renderList(e.target.value));
  pop.addEventListener('click', (e) => {
    const item = e.target.closest('[data-model]');
    if (item) return selectModel(item.dataset.pid, item.dataset.model);
    const manage = e.target.closest('[data-act="manage"]');
    if (manage) {
      if (manage.dataset.pid) state.editingProfileId = manage.dataset.pid;
      closePopover();
      openSettings('api');
    }
  });
  pop.querySelector('[data-role="custom"]').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const v = e.target.value.trim();
    const p = activeProfile();
    if (!v || !p) return;
    if (!p.models.includes(v)) p.models.push(v);
    selectModel(p.id, v);
    toast(`已切换到 ${v}`, 'success');
  });
  openPopover(el.modelBtn, pop);
  if (!isCoarse()) pop.querySelector('.popover-search input').focus();
  const selected = list.querySelector('.selected');
  if (selected) selected.scrollIntoView({ block: 'center' });
}

function openMoreMenu() {
  if (state.popover && state.popover.anchor === el.exportBtn) return closePopover();
  const conv = currentConv();
  const has = conv && conv.messages.length;
  const pop = h(`<div class="popover right" role="menu">
    <div class="popover-scroll">
      <button class="menu-item" type="button" data-act="md" ${has ? '' : 'disabled'}>${icon('download', 16)}<span class="grow">导出为 Markdown</span></button>
      <button class="menu-item" type="button" data-act="json" ${has ? '' : 'disabled'}>${icon('file-json', 16)}<span class="grow">导出为 JSON</span></button>
      <button class="menu-item" type="button" data-act="copy" ${has ? '' : 'disabled'}>${icon('copy', 16)}<span class="grow">复制全部内容</span></button>
      <div class="menu-sep"></div>
      <button class="menu-item" type="button" data-act="settings">${icon('settings', 16)}<span class="grow">设置</span></button>
      ${conv ? `<button class="menu-item danger" type="button" data-act="delete">${icon('trash', 16)}<span class="grow">删除此对话</span></button>` : ''}
    </div>
  </div>`);
  pop.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    closePopover();
    const act = b.dataset.act;
    if (act === 'md') download(`${safeFilename(conv.title)}.md`, toMarkdown(conv), 'text/markdown;charset=utf-8');
    if (act === 'json') download(`${safeFilename(conv.title)}.json`, JSON.stringify(conv, null, 2), 'application/json');
    if (act === 'copy') {
      const ok = await copyText(toMarkdown(conv));
      toast(ok ? '已复制到剪贴板' : '复制失败，请检查浏览器剪贴板权限', ok ? 'success' : 'error');
    }
    if (act === 'settings') openSettings();
    if (act === 'delete') deleteConversation(conv.id);
  });
  openPopover(el.exportBtn, pop);
}

function toMarkdown(conv) {
  const lines = [`# ${conv.title}`, '', `> 导出自 灵犀 Chat · ${new Date().toLocaleString()}`, ''];
  if (conv.systemPrompt) lines.push('**系统提示词：**', '', conv.systemPrompt, '');
  for (const m of conv.messages) {
    if (m.role === 'user') {
      lines.push('## 用户', '');
      if (m.attachments && m.attachments.length) {
        lines.push(m.attachments.map((a) => (a.type === 'image' ? `[图片：${a.name}]` : `[文件：${a.name}]`)).join(' '), '');
      }
      lines.push(m.content || '', '');
    } else {
      lines.push(`## 助手${m.model ? `（${m.model}）` : ''}`, '');
      if (m.reasoning) lines.push('<details><summary>思考过程</summary>', '', m.reasoning, '', '</details>', '');
      lines.push(m.content || (m.error ? `> 出错：${m.error}` : ''), '');
    }
  }
  return lines.join('\n');
}

// ---------- 消息渲染 ----------

function welcomeHtml() {
  const p = activeProfile();
  const m = activeModel();
  const hour = new Date().getHours();
  const greet = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const sub = p
    ? `当前模型 <b>${esc(m || '未选择')}</b><span class="badge accent">${esc(p.name || '未命名')}</span>`
    : '使用你自己的 API，无需注册，对话只保存在本地浏览器';
  const setup = p
    ? ''
    : `<div class="setup-card">
        <div class="ic">${icon('key', 20)}</div>
        <div>
          <h3>连接你自己的模型</h3>
          <p>填写 API 地址和 Key 即可开始。支持 OpenAI 兼容接口（OpenAI、DeepSeek、通义千问、Kimi、智谱、OpenRouter、Ollama 等）和 Anthropic 接口。</p>
          <div class="row">
            <button class="btn primary sm" type="button" data-act="setup">${icon('plus', 15)}添加 API 配置</button>
            ${state.server.demo ? `<button class="btn sm" type="button" data-act="demo">${icon('zap', 15)}先用演示接口体验</button>` : ''}
          </div>
        </div>
      </div>`;
  return `<div class="welcome">
    <div class="welcome-logo">${icon('sparkles', 30)}</div>
    <h1 class="welcome-title">${greet}，有什么可以帮你？</h1>
    <p class="welcome-sub">${sub}</p>
    ${setup}
    <div class="suggestions">
      ${SUGGESTIONS.map(
        (s, i) => `<button class="suggestion" type="button" data-suggest="${i}">
          <span class="ic ${s.c}">${icon(s.icon, 18)}</span>
          <span><b>${s.title}</b><span>${s.desc}</span></span>
        </button>`
      ).join('')}
    </div>
  </div>`;
}

function renderMessages() {
  const conv = currentConv();
  const empty = !conv || !conv.messages.length;
  el.main.classList.toggle('is-empty', empty);
  if (empty) {
    el.messages.innerHTML = welcomeHtml();
    return;
  }
  const frag = document.createDocumentFragment();
  conv.messages.forEach((m, i) => frag.appendChild(messageNode(conv, m, i === conv.messages.length - 1)));
  el.messages.replaceChildren(frag);
}

function attachmentsHtml(atts) {
  if (!atts || !atts.length) return '';
  return `<div class="bubble-atts">${atts
    .map((a) =>
      a.type === 'image'
        ? `<img src="${esc(a.dataUrl)}" alt="${esc(a.name)}" data-act="zoom" loading="lazy" />`
        : `<div class="file-chip"><span class="ic">${icon('file', 15)}</span><span><span class="nm">${esc(a.name)}</span><small>${fmtBytes(a.size || 0)}</small></span></div>`
    )
    .join('')}</div>`;
}

function messageNode(conv, m, isLast) {
  if (m.role === 'user') {
    return h(`<div class="msg user${isLast ? ' last' : ''}" data-id="${m.id}">
      <div class="user-col">
        ${attachmentsHtml(m.attachments)}
        ${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}
        <div class="msg-actions">
          <button class="icon-btn" type="button" data-act="copy" title="复制">${icon('copy', 15)}</button>
          <button class="icon-btn" type="button" data-act="edit" title="编辑后重新发送">${icon('pencil', 15)}</button>
          <button class="icon-btn danger" type="button" data-act="delete" title="删除">${icon('trash', 15)}</button>
        </div>
      </div>
    </div>`);
  }
  const node = h(`<div class="msg assistant${isLast ? ' last' : ''}" data-id="${m.id}">
    <div class="avatar">${icon('sparkles', 16)}</div>
    <div class="msg-body">
      <div class="msg-meta"><span class="model">${esc(m.model || 'AI')}</span><span class="dot"></span><span>${fmtTime(m.createdAt)}</span></div>
      <div class="msg-content"></div>
      <div class="msg-actions"></div>
    </div>
  </div>`);
  fillAssistant(node, conv, m);
  return node;
}

function markdownCached(m) {
  const hit = state.mdCache.get(m.id);
  if (hit && hit.src === m.content) return hit.html;
  const html = renderMarkdown(m.content);
  state.mdCache.set(m.id, { src: m.content, html });
  return html;
}

// 流式输出时临时补齐最后一段里未闭合的 ** 和 `，避免出现原始标记闪烁
function balanceStreaming(text) {
  if ((text.match(/^\s*```/gm) || []).length % 2) return text;
  const lastPara = text.slice(text.lastIndexOf('\n\n') + 1);
  let tail = '';
  if ((lastPara.replace(/```/g, '').match(/`/g) || []).length % 2) tail += '`';
  else if ((lastPara.match(/\*\*/g) || []).length % 2) tail += '**';
  return text + tail;
}

function appendCursor(root) {
  let node = root;
  const stop = '.katex, .math-block, .code-head, .table-wrap, br, hr, img, input';
  while (node.lastElementChild && !node.lastElementChild.matches(stop)) node = node.lastElementChild;
  node.insertAdjacentHTML('beforeend', '<span class="cursor"></span>');
}

function fillAssistant(node, conv, m) {
  const run = state.running.get(conv.id);
  const running = !!run && run.msgId === m.id;
  const content = node.querySelector('.msg-content');
  let html = '';

  if (m.reasoning) {
    const active = running && !m.content;
    const pref = state.thinkPref.get(m.id);
    const open = pref ?? active;
    const secs = m.thinkMs ? `（用时 ${(m.thinkMs / 1000).toFixed(1)} 秒）` : '';
    html += `<details class="think${active ? ' active' : ''}" data-think="${m.id}"${open ? ' open' : ''}>
      <summary>${icon('brain', 15)}<span class="label">${active ? '正在思考…' : `已深度思考${secs}`}</span><span class="chev">${icon('chevron-right', 14)}</span></summary>
      <div class="think-body">${esc(m.reasoning)}</div>
    </details>`;
  }
  if (m.content) html += `<div class="md">${running ? renderMarkdown(balanceStreaming(m.content)) : markdownCached(m)}</div>`;
  else if (running && !m.reasoning) html += '<div class="typing"><i></i><i></i><i></i></div>';
  if (m.stopped) html += `<div class="msg-stopped">${icon('stop', 12)}已停止生成</div>`;
  if (m.error) {
    html += `<div class="msg-error"><span class="ic">${icon('alert', 18)}</span><div class="grow">
      <b>请求失败</b><div class="detail"></div>
      <div class="row">
        <button class="btn sm" type="button" data-act="regen">${icon('refresh', 14)}重试</button>
        <button class="btn sm ghost" type="button" data-act="open-settings">${icon('settings', 14)}检查 API 配置</button>
      </div></div></div>`;
  }
  content.innerHTML = html;
  if (m.error) content.querySelector('.detail').textContent = m.error;
  const mdEl = content.querySelector('.md');
  if (mdEl) {
    enhanceRendered(mdEl);
    if (running) appendCursor(mdEl);
  }

  const actions = node.querySelector('.msg-actions');
  if (running) {
    actions.innerHTML = '';
    return;
  }
  const isLast = conv.messages[conv.messages.length - 1] === m;
  const stats = [];
  if (m.durationMs && !m.error) stats.push(`${(m.durationMs / 1000).toFixed(1)} 秒`);
  if (m.usage && m.usage.output) stats.push(`${m.usage.output} tokens`);
  actions.innerHTML = `
    ${m.content ? `<button class="icon-btn" type="button" data-act="copy" title="复制">${icon('copy', 15)}</button>` : ''}
    ${isLast && !m.error ? `<button class="icon-btn" type="button" data-act="regen" title="重新生成">${icon('refresh', 15)}</button>` : ''}
    <button class="icon-btn danger" type="button" data-act="delete" title="删除">${icon('trash', 15)}</button>
    ${stats.length ? `<span class="msg-stat">${stats.join(' · ')}</span>` : ''}`;
}

function replaceMessageNode(conv, m) {
  const old = el.messages.querySelector(`.msg[data-id="${m.id}"]`);
  if (!old) return;
  const isLast = conv.messages[conv.messages.length - 1] === m;
  old.replaceWith(messageNode(conv, m, isLast));
}

function scheduleRender(conv, m) {
  if (conv.id !== state.currentId) return;
  state.dirty.set(m.id, [conv, m]);
  if (state.raf) return;
  state.raf = requestAnimationFrame(() => {
    state.raf = 0;
    for (const [id, [c, msg]] of state.dirty) {
      const node = el.messages.querySelector(`.msg[data-id="${id}"]`);
      if (node && c.id === state.currentId) fillAssistant(node, c, msg);
    }
    state.dirty.clear();
    if (state.stick) scrollToBottom();
  });
}

function scrollToBottom(smooth = false) {
  if (smooth) el.chat.scrollTo({ top: el.chat.scrollHeight, behavior: 'smooth' });
  else el.chat.scrollTop = el.chat.scrollHeight;
}

// ---------- 输入框与附件 ----------

function autosize(ta = el.input) {
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight, window.innerHeight * 0.4)}px`;
}

function updateComposer() {
  const running = state.running.has(state.currentId);
  const canSend = !!el.input.value.trim() || state.pending.length > 0;
  el.send.classList.toggle('stop', running);
  el.send.disabled = !running && !canSend;
  el.send.innerHTML = icon(running ? 'stop' : 'arrow-up', running ? 18 : 19, 2.3);
  el.send.title = running ? '停止生成（Esc）' : '发送';
  el.hint.textContent =
    state.settings.sendKey === 'enter' ? 'Enter 发送 · Shift + Enter 换行' : 'Ctrl / ⌘ + Enter 发送 · Enter 换行';
}

function renderAttachments() {
  el.attachments.classList.toggle('has', state.pending.length > 0);
  el.attachments.innerHTML = state.pending
    .map(
      (a) => `<div class="att" data-id="${a.id}">
        ${
          a.type === 'image'
            ? `<img src="${esc(a.dataUrl)}" alt="${esc(a.name)}" />`
            : `<div class="file-chip"><span class="ic">${icon('file', 15)}</span><span><span class="nm">${esc(a.name)}</span><small>${fmtBytes(a.size)}</small></span></div>`
        }
        <button class="rm" type="button" data-rm="${a.id}" title="移除">${icon('x', 12, 2.6)}</button>
      </div>`
    )
    .join('');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片无法解析'));
    img.src = src;
  });
}

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

// 大图压缩到 2048px 以内，减少请求体积
async function readImage(file) {
  const dataUrl = await readAsDataURL(file);
  if (file.type === 'image/gif' && file.size < 5 * 1024 * 1024) return { dataUrl, mime: file.type };
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return { dataUrl, mime: file.type };
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), mime: 'image/jpeg' };
}

async function addFiles(files) {
  for (const f of files) {
    if (state.pending.length >= 10) {
      toast('一次最多添加 10 个附件', 'error');
      break;
    }
    try {
      const isText = f.type.startsWith('text/') || /json|xml|javascript|yaml|sql|svg/.test(f.type) || TEXT_EXT.test(f.name);
      if (f.type.startsWith('image/') && f.type !== 'image/svg+xml') {
        if (f.size > 20 * 1024 * 1024) throw new Error('图片不能超过 20MB');
        const { dataUrl, mime } = await readImage(f);
        state.pending.push({ id: uid(), type: 'image', name: f.name || '粘贴的图片', mime, dataUrl, size: f.size });
      } else if (isText) {
        if (f.size > 2 * 1024 * 1024) throw new Error('文本文件不能超过 2MB');
        state.pending.push({ id: uid(), type: 'file', name: f.name, size: f.size, text: await f.text() });
      } else {
        throw new Error('暂不支持该类型，可上传图片或文本 / 代码文件');
      }
    } catch (err) {
      toast(`${f.name || '文件'}：${err.message}`, 'error', 3600);
    }
  }
  renderAttachments();
  updateComposer();
}

// ---------- 发送与生成 ----------

function ensureReady() {
  const profile = activeProfile();
  if (!profile) {
    toast('请先添加一个 API 配置');
    openSettings('api');
    return null;
  }
  const model = activeModel();
  if (!model) {
    toast('请先添加或选择一个模型');
    state.editingProfileId = profile.id;
    openSettings('api');
    return null;
  }
  return { profile, model };
}

function titleFrom(text, atts) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 28 ? `${t.slice(0, 28)}…` : t;
  return atts && atts.some((a) => a.type === 'image') ? '图片对话' : '新对话';
}

function sendMessage() {
  const text = el.input.value.trim();
  if (!text && !state.pending.length) return;
  if (state.running.has(state.currentId)) return;
  if (!ensureReady()) return;

  let conv = currentConv();
  const attachments = state.pending.map(({ id, ...a }) => a);
  if (!conv) {
    const now = Date.now();
    conv = {
      id: uid(),
      title: titleFrom(text, attachments),
      createdAt: now,
      updatedAt: now,
      pinned: false,
      systemPrompt: state.draftSystemPrompt || '',
      messages: [],
    };
    state.conversations.push(conv);
    state.currentId = conv.id;
    localStorage.setItem('lingxi.current', conv.id);
  }
  conv.messages.push({ id: uid(), role: 'user', content: text, attachments, createdAt: Date.now() });
  state.pending = [];
  el.input.value = '';
  autosize();
  renderAttachments();
  state.stick = true;
  startReply(conv);
}

function startReply(conv) {
  const ready = ensureReady();
  if (!ready) {
    persist(conv, true);
    renderAll();
    return;
  }
  const { profile, model } = ready;
  const msg = {
    id: uid(),
    role: 'assistant',
    content: '',
    reasoning: '',
    model,
    profileName: profile.name,
    createdAt: Date.now(),
    pending: true,
  };
  conv.messages.push(msg);
  conv.updatedAt = Date.now();
  state.running.set(conv.id, { controller: new AbortController(), msgId: msg.id });
  persist(conv, true);
  renderAll();
  scrollToBottom();
  runCompletion(conv, msg, profile, model);
}

async function runCompletion(conv, msg, profile, model) {
  const run = state.running.get(conv.id);
  const idx = conv.messages.indexOf(msg);
  let history = conv.messages
    .slice(0, idx)
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content && !m.error));
  const limit = Number(state.settings.contextCount);
  if (limit > 0) history = history.slice(-limit);
  while (history.length && history[0].role !== 'user') history.shift();

  const system = (conv.systemPrompt || state.settings.systemPrompt || '').trim();
  const payload = buildPayload({ profile, model, system, history, params: state.settings, stream: state.settings.stream });
  const started = performance.now();
  let thinkStart = 0;

  try {
    const out = await chat({
      profile,
      payload,
      signal: run.controller.signal,
      onUpdate: (o) => {
        const split = splitThink(o.content);
        msg.reasoning = [o.reasoning, split.reasoning].filter(Boolean).join('\n\n');
        msg.content = split.content;
        if (msg.reasoning && !thinkStart) thinkStart = performance.now();
        if (thinkStart && !msg.thinkMs && msg.content) msg.thinkMs = Math.round(performance.now() - thinkStart);
        scheduleRender(conv, msg);
        persist(conv);
      },
    });
    msg.usage = out.usage || null;
    if (out.finish === 'length' || out.finish === 'max_tokens') {
      toast('回复因达到最大长度而被截断，可在设置中调大 max_tokens', 'info', 4000);
    }
    if (!msg.content && !msg.reasoning) msg.error = '模型没有返回任何内容，请检查模型名称或参数。';
  } catch (err) {
    if (err.name === 'AbortError') msg.stopped = true;
    else msg.error = err.message || String(err);
  }

  msg.durationMs = Math.round(performance.now() - started);
  if (thinkStart && !msg.thinkMs) msg.thinkMs = Math.round(performance.now() - thinkStart);
  delete msg.pending;
  state.running.delete(conv.id);
  state.dirty.delete(msg.id);
  conv.updatedAt = Date.now();
  persist(conv, true);
  if (conv.id === state.currentId) {
    replaceMessageNode(conv, msg);
    updateComposer();
    if (state.stick) scrollToBottom();
  }
  renderSidebar();

  const userTurns = conv.messages.filter((m) => m.role === 'user').length;
  if (!msg.error && !msg.stopped && msg.content && state.settings.autoTitle && !conv.renamed && !conv.titled && userTurns === 1) {
    autoTitle(conv, profile, model);
  }
}

async function autoTitle(conv, profile, model) {
  const user = conv.messages.find((m) => m.role === 'user');
  const asst = conv.messages.find((m) => m.role === 'assistant' && m.content);
  if (!user || !asst) return;
  const prompt =
    '请根据下面的对话内容，生成一个简短的中文标题（不超过 15 个字）。只输出标题本身，不要加引号、句号或任何解释。\n\n' +
    `用户：${(user.content || '[附件]').slice(0, 500)}\n助手：${asst.content.slice(0, 500)}`;
  try {
    const payload = buildPayload({
      profile,
      model,
      system: '',
      history: [{ role: 'user', content: prompt }],
      params: { useTemperature: false, maxTokens: profile.provider === 'anthropic' ? 64 : '' },
      stream: false,
    });
    const signal = AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined;
    const out = await chat({ profile, payload, signal });
    let title = splitThink(out.content).content.split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
    title = title
      .replace(/^标题[:：]\s*/, '')
      .replace(/^["'“”‘’「」《》#*\s]+|["'“”‘’「」《》。.!！?？*\s]+$/g, '')
      .slice(0, 30);
    if (title && !conv.renamed) {
      conv.title = title;
      conv.titled = true;
      persist(conv, true);
      renderSidebar();
      if (conv.id === state.currentId) renderTopbar();
    }
  } catch {
    // 标题生成失败不影响正常使用，保留默认标题
  }
}

function stopGeneration(convId = state.currentId) {
  const run = state.running.get(convId);
  if (run) run.controller.abort();
}

function regenerate(conv, msgId) {
  if (state.running.has(conv.id)) return;
  const i = conv.messages.findIndex((m) => m.id === msgId);
  if (i < 0) return;
  conv.messages.splice(i);
  state.thinkPref.delete(msgId);
  state.stick = true;
  startReply(conv);
}

function editMessage(conv, msgId) {
  if (state.running.has(conv.id)) return toast('请先停止当前的生成');
  const idx = conv.messages.findIndex((m) => m.id === msgId);
  const msg = conv.messages[idx];
  const node = el.messages.querySelector(`.msg[data-id="${msgId}"]`);
  if (!msg || !node) return;
  const after = conv.messages.length - 1 - idx;
  const col = node.querySelector('.user-col');
  const box = h(`<div class="edit-box">
    <textarea rows="2"></textarea>
    <div class="row">
      ${after ? `<small>发送后将重新生成回复，并移除此后的 ${after} 条消息</small>` : ''}
      <button class="btn sm ghost" type="button" data-edit="cancel">取消</button>
      <button class="btn sm primary" type="button" data-edit="save">发送</button>
    </div>
  </div>`);
  const ta = box.querySelector('textarea');
  ta.value = msg.content;
  const keep = col.querySelector('.bubble-atts');
  col.replaceChildren(...(keep ? [keep] : []), box);
  autosize(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  const save = () => {
    const v = ta.value.trim();
    if (!v && !(msg.attachments && msg.attachments.length)) return toast('消息不能为空');
    msg.content = v;
    conv.messages.splice(idx + 1);
    state.stick = true;
    startReply(conv);
  };
  const cancel = () => replaceMessageNode(conv, msg);
  ta.addEventListener('input', () => autosize(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isCoarse()) {
      e.preventDefault();
      save();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit]');
    if (!b) return;
    if (b.dataset.edit === 'save') save();
    else cancel();
  });
}

function deleteMessage(conv, msgId) {
  const run = state.running.get(conv.id);
  if (run && run.msgId === msgId) run.controller.abort();
  conv.messages = conv.messages.filter((m) => m.id !== msgId);
  state.mdCache.delete(msgId);
  conv.updatedAt = Date.now();
  persist(conv, true);
  renderMessages();
  renderSidebar();
}

function flashCopied(btn) {
  const prev = btn.innerHTML;
  btn.innerHTML = icon('check', 15);
  btn.classList.add('ok');
  setTimeout(() => {
    btn.innerHTML = prev;
    btn.classList.remove('ok');
  }, 1400);
}

function openLightbox(src) {
  const lb = h('<div class="lightbox" role="dialog" aria-label="图片预览"><img alt="" /></div>');
  lb.querySelector('img').src = src;
  lb.addEventListener('click', () => {
    lb.remove();
    state.lightbox = null;
  });
  el.layer.appendChild(lb);
  state.lightbox = lb;
}

function useDemoProfile() {
  if (!state.server.demo) return;
  let p = state.settings.profiles.find((x) => x.baseUrl === state.server.demoBaseUrl);
  if (!p) {
    p = {
      id: uid(),
      name: '演示接口',
      provider: 'openai',
      baseUrl: state.server.demoBaseUrl,
      apiKey: 'demo',
      models: ['demo-chat', 'demo-reasoner'],
      defaultModel: 'demo-chat',
      mode: 'proxy',
    };
    state.settings.profiles.push(p);
  }
  state.settings.activeProfileId = p.id;
  state.settings.activeModel = p.defaultModel;
  state.editingProfileId = p.id;
  commitSettings();
  toast('已启用演示接口，发条消息试试吧', 'success');
}

// ---------- 弹窗 ----------

function openModal(html, { onClose } = {}) {
  const backdrop = h(`<div class="modal-backdrop">${html}</div>`);
  const modal = backdrop.firstElementChild;
  let downOnBackdrop = false;
  const api = {
    modal,
    close() {
      if (!backdrop.isConnected) return;
      backdrop.remove();
      state.modals = state.modals.filter((x) => x !== api);
      if (onClose) onClose();
    },
  };
  backdrop.addEventListener('pointerdown', (e) => (downOnBackdrop = e.target === backdrop));
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop && downOnBackdrop) api.close();
  });
  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) api.close();
  });
  el.layer.appendChild(backdrop);
  state.modals.push(api);
  closePopover();
  return api;
}

function confirmDialog({ title, message, okText = '确定', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const m = openModal(
      `<div class="modal sm" role="alertdialog" aria-modal="true">
        <div class="modal-body"><h2 class="confirm-title"></h2><p class="confirm-msg"></p></div>
        <div class="modal-foot">
          <button class="btn ghost" type="button" data-close>取消</button>
          <button class="btn ${danger ? 'danger-solid' : 'primary'}" type="button" data-ok>${esc(okText)}</button>
        </div>
      </div>`,
      { onClose: () => resolve(result) }
    );
    m.modal.querySelector('.confirm-title').textContent = title;
    m.modal.querySelector('.confirm-msg').textContent = message;
    const ok = m.modal.querySelector('[data-ok]');
    ok.addEventListener('click', () => {
      result = true;
      m.close();
    });
    ok.focus();
  });
}

function openConvSettings() {
  const conv = currentConv();
  const m = openModal(`<div class="modal md" role="dialog" aria-modal="true" aria-label="对话设置">
    <div class="modal-head"><h2>对话设置</h2><button class="icon-btn" type="button" data-close title="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field">
        <label for="cs-title">对话标题</label>
        <input class="input" id="cs-title" maxlength="80" ${conv ? '' : 'disabled placeholder="发送第一条消息后即可修改"'} />
      </div>
      <div class="field">
        <div class="field-label">角色预设</div>
        <div class="presets">${ROLE_PRESETS.map((r, i) => `<button class="chip" type="button" data-role="${i}">${esc(r.name)}</button>`).join('')}</div>
      </div>
      <div class="field">
        <label for="cs-system">系统提示词</label>
        <textarea class="textarea" id="cs-system" rows="7" placeholder="留空则使用默认系统提示词（设置 → 对话参数）"></textarea>
        <div class="help">系统提示词会在每次请求时作为 system 消息发送给模型，用于设定角色、语气和回答规则，仅对当前对话生效。</div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn ghost" type="button" data-close>取消</button>
      <button class="btn primary" type="button" data-save>保存</button>
    </div>
  </div>`);
  const titleInput = m.modal.querySelector('#cs-title');
  const sys = m.modal.querySelector('#cs-system');
  if (conv) titleInput.value = conv.title;
  sys.value = conv ? conv.systemPrompt || '' : state.draftSystemPrompt;
  const markRole = () =>
    m.modal.querySelectorAll('[data-role]').forEach((b) => {
      b.classList.toggle('on', ROLE_PRESETS[b.dataset.role].prompt === sys.value.trim());
    });
  markRole();
  sys.addEventListener('input', markRole);
  m.modal.addEventListener('click', (e) => {
    const r = e.target.closest('[data-role]');
    if (r) {
      sys.value = ROLE_PRESETS[r.dataset.role].prompt;
      markRole();
    }
    if (e.target.closest('[data-save]')) {
      if (conv) {
        const t = titleInput.value.trim();
        if (t && t !== conv.title) {
          conv.title = t;
          conv.renamed = true;
        }
        conv.systemPrompt = sys.value.trim();
        persist(conv, true);
        renderSidebar();
        renderTopbar();
      } else {
        state.draftSystemPrompt = sys.value.trim();
      }
      m.close();
      toast('对话设置已保存', 'success');
    }
  });
}

// ---------- 设置 ----------

const SETTINGS_TABS = [
  { id: 'api', icon: 'key', label: 'API 配置' },
  { id: 'chat', icon: 'sliders', label: '对话参数' },
  { id: 'look', icon: 'palette', label: '外观' },
  { id: 'data', icon: 'database', label: '数据管理' },
];

function newProfile() {
  return {
    id: uid(),
    name: '新配置',
    provider: 'openai',
    baseUrl: '',
    apiKey: '',
    models: [],
    defaultModel: '',
    mode: state.server.available ? 'proxy' : 'direct',
  };
}

function openSettings(tab = 'api') {
  const m = openModal(
    `<div class="modal" role="dialog" aria-modal="true" aria-label="设置">
      <div class="modal-head"><h2>设置</h2><button class="icon-btn" type="button" data-close title="关闭">${icon('x')}</button></div>
      <div class="settings">
        <nav class="settings-nav">${SETTINGS_TABS.map((t) => `<button type="button" data-tab="${t.id}">${icon(t.icon, 17)}<span>${t.label}</span></button>`).join('')}</nav>
        <div class="settings-panel"></div>
      </div>
    </div>`,
    {
      onClose: () => {
        commitSettings();
        renderTopbar();
      },
    }
  );
  const panel = m.modal.querySelector('.settings-panel');
  const show = (id) => {
    m.modal.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
    panel.scrollTop = 0;
    ({ api: renderApiPanel, chat: renderChatPanel, look: renderLookPanel, data: renderDataPanel })[id](panel);
  };
  m.modal.querySelector('.settings-nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) show(b.dataset.tab);
  });
  show(tab);
}

function renderApiPanel(panel) {
  const s = state.settings;
  const p = s.profiles.find((x) => x.id === state.editingProfileId) || activeProfile();
  state.editingProfileId = p ? p.id : null;

  const tabs = `<div class="profile-tabs">
    ${s.profiles
      .map(
        (x) =>
          `<button class="profile-tab${p && x.id === p.id ? ' on' : ''}" type="button" data-pid="${x.id}" title="${x.id === activeProfile().id ? '正在使用' : ''}"><i class="dot${x.id === activeProfile().id ? ' live' : ''}"></i><span>${esc(x.name || '未命名')}</span></button>`
      )
      .join('')}
    <button class="profile-tab add" type="button" data-act="add-profile">${icon('plus', 15)}<span>新增配置</span></button>
  </div>`;
  const serverNotice = state.server.available
    ? ''
    : `<div class="notice warn"><span class="ic">${icon('alert', 16)}</span><div>未检测到本站服务器（可能以纯静态方式部署），只能使用“浏览器直连”，这要求你的接口允许跨域访问（CORS）。</div></div>`;
  const head = `<h3 class="panel-title">API 配置</h3>
    <p class="panel-desc">可以添加多个配置并随时切换。配置只保存在本浏览器中；使用“服务器代理”时，Key 仅在请求时经由本站服务器转发，不会被记录。</p>`;
  const presets = `<div class="field"><div class="field-label">快速填写常用服务</div><div class="presets">
      ${PRESETS.map((x, i) => `<button class="chip" type="button" data-preset="${i}">${esc(x.name)}</button>`).join('')}
      ${state.server.demo ? `<button class="chip" type="button" data-act="demo">${icon('zap', 13)}演示接口</button>` : ''}
    </div></div>`;

  if (!p) {
    panel.innerHTML = `${head}${serverNotice}${tabs}
      <div class="notice"><span class="ic">${icon('info', 16)}</span><div>还没有任何 API 配置。点击上方“新增配置”，或直接选择下面的常用服务开始。</div></div>
      ${presets}`;
    bindApiPanel(panel, null);
    return;
  }

  const isActive = p.id === activeProfile().id;
  panel.innerHTML = `${head}${serverNotice}${tabs}${presets}
    <div class="row-2">
      <div class="field">
        <label for="pf-name">配置名称</label>
        <input class="input" id="pf-name" maxlength="40" placeholder="例如：我的 OpenAI" />
      </div>
      <div class="field">
        <div class="field-label">接口格式</div>
        <div class="segmented" data-seg="provider">
          <button type="button" data-v="openai" class="${p.provider !== 'anthropic' ? 'on' : ''}">OpenAI 兼容</button>
          <button type="button" data-v="anthropic" class="${p.provider === 'anthropic' ? 'on' : ''}">Anthropic</button>
        </div>
      </div>
    </div>
    <div class="field">
      <label for="pf-url">API 地址（Base URL）</label>
      <input class="input" id="pf-url" placeholder="https://api.openai.com/v1" spellcheck="false" autocomplete="off" />
      <div class="help" id="pf-url-help"></div>
    </div>
    <div class="field">
      <label for="pf-key">API Key</label>
      <div class="input-wrap">
        <input class="input" id="pf-key" type="password" placeholder="sk-…（本地模型可留空）" spellcheck="false" autocomplete="off" />
        <button class="icon-btn" type="button" data-act="toggle-key" title="显示 / 隐藏">${icon('eye', 17)}</button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">连接方式</div>
      <div class="segmented" data-seg="mode">
        <button type="button" data-v="proxy" class="${p.mode !== 'direct' ? 'on' : ''}" ${state.server.available ? '' : 'disabled'}>${icon('server', 14)}服务器代理</button>
        <button type="button" data-v="direct" class="${p.mode === 'direct' ? 'on' : ''}">${icon('globe', 14)}浏览器直连</button>
      </div>
      <div class="help">服务器代理：由本站服务器转发请求，不受跨域限制，推荐使用。浏览器直连：浏览器直接请求接口，Key 不经过本站服务器，但要求接口支持 CORS。</div>
    </div>
    <div class="field">
      <div class="field-label"><span class="grow">模型列表</span></div>
      <div class="model-chips" id="pf-models"></div>
      <div class="field-actions">
        <button class="btn sm" type="button" data-act="fetch-models">${icon('refresh', 15)}从接口获取模型列表</button>
        <button class="btn sm ghost" type="button" data-act="clear-models" ${p.models.length ? '' : 'hidden'}>清空</button>
        <span class="help" id="pf-status">点击模型可设为默认，输入名称后按回车添加</span>
      </div>
    </div>
    <div class="field-actions profile-foot">
      <button class="btn sm ${isActive ? '' : 'primary'}" type="button" data-act="use-profile" ${isActive ? 'disabled' : ''}>${isActive ? `${icon('check', 15)}正在使用此配置` : '使用此配置'}</button>
      <span class="grow"></span>
      <button class="btn sm danger" type="button" data-act="delete-profile">${icon('trash', 15)}删除此配置</button>
    </div>`;

  panel.querySelector('#pf-name').value = p.name;
  panel.querySelector('#pf-url').value = p.baseUrl;
  panel.querySelector('#pf-key').value = p.apiKey;
  renderModelChips(panel, p);
  updateUrlHelp(panel, p);
  bindApiPanel(panel, p);
}

function updateUrlHelp(panel, p) {
  const help = panel.querySelector('#pf-url-help');
  if (!help) return;
  if (!p.baseUrl.trim()) {
    help.innerHTML = '例如 <code>https://api.openai.com/v1</code>、<code>https://api.deepseek.com</code>、<code>http://localhost:11434/v1</code>';
    return;
  }
  const url = previewEndpoint(p);
  help.innerHTML = url ? `请求将发送到 <code></code>` : '<span class="err">地址格式不正确，应以 http:// 或 https:// 开头</span>';
  if (url) help.querySelector('code').textContent = url;
}

function renderModelChips(panel, p) {
  const box = panel.querySelector('#pf-models');
  if (!box) return;
  const def = p.defaultModel || p.models[0];
  box.innerHTML =
    p.models
      .map(
        (m) =>
          `<span class="chip${m === def ? ' default' : ''}" data-model="${esc(m)}" title="${m === def ? '默认模型' : '点击设为默认'}">${m === def ? icon('check', 12) : ''}${esc(m)}<button type="button" data-rm-model="${esc(m)}" title="移除">${icon('x', 12)}</button></span>`
      )
      .join('') +
    `<input id="pf-model-input" placeholder="${p.models.length ? '添加模型…' : '输入模型名称后回车，或点击下方按钮从接口获取'}" spellcheck="false" autocomplete="off" />`;
  const clear = panel.querySelector('[data-act="clear-models"]');
  if (clear) clear.hidden = !p.models.length;
}

function bindApiPanel(panel, p) {
  const s = state.settings;
  const rerender = () => renderApiPanel(panel);
  const save = () => saveSettings(s);
  panel.onchange = null;

  panel.onclick = async (e) => {
    const t = e.target;
    const tab = t.closest('[data-pid]');
    if (tab) {
      state.editingProfileId = tab.dataset.pid;
      return rerender();
    }
    const preset = t.closest('[data-preset]');
    if (preset) {
      const x = PRESETS[preset.dataset.preset];
      let target = p;
      if (!target || target.baseUrl) {
        target = newProfile();
        s.profiles.push(target);
        if (s.profiles.length === 1) s.activeProfileId = target.id;
      }
      Object.assign(target, { name: x.name, provider: x.provider, baseUrl: x.baseUrl });
      state.editingProfileId = target.id;
      save();
      rerender();
      const key = panel.querySelector('#pf-key');
      if (key) key.focus();
      return;
    }
    const segBtn = t.closest('[data-seg] button');
    if (segBtn && p && !segBtn.disabled) {
      p[segBtn.parentElement.dataset.seg] = segBtn.dataset.v;
      save();
      return rerender();
    }
    const rm = t.closest('[data-rm-model]');
    if (rm && p) {
      p.models = p.models.filter((m) => m !== rm.dataset.rmModel);
      if (p.defaultModel === rm.dataset.rmModel) p.defaultModel = p.models[0] || '';
      if (s.activeProfileId === p.id && s.activeModel === rm.dataset.rmModel) s.activeModel = p.defaultModel;
      save();
      return renderModelChips(panel, p);
    }
    const chip = t.closest('#pf-models [data-model]');
    if (chip && p) {
      p.defaultModel = chip.dataset.model;
      if (s.activeProfileId === p.id || !s.activeProfileId) s.activeModel = p.defaultModel;
      save();
      return renderModelChips(panel, p);
    }
    if (t.closest('#pf-models') && !chip) {
      const input = panel.querySelector('#pf-model-input');
      if (input && t !== input) input.focus();
    }
    const act = t.closest('[data-act]');
    if (!act) return;
    switch (act.dataset.act) {
      case 'add-profile': {
        const np = newProfile();
        s.profiles.push(np);
        if (s.profiles.length === 1) s.activeProfileId = np.id;
        state.editingProfileId = np.id;
        save();
        rerender();
        panel.querySelector('#pf-name').select();
        break;
      }
      case 'demo':
        useDemoProfile();
        rerender();
        break;
      case 'toggle-key': {
        const k = panel.querySelector('#pf-key');
        k.type = k.type === 'password' ? 'text' : 'password';
        act.innerHTML = icon(k.type === 'password' ? 'eye' : 'eye-off', 17);
        break;
      }
      case 'fetch-models': {
        const status = panel.querySelector('#pf-status');
        if (!p.baseUrl.trim()) {
          status.textContent = '请先填写 API 地址';
          return;
        }
        act.disabled = true;
        status.textContent = '正在获取…';
        try {
          const list = await fetchModels(p);
          if (!list.length) throw new Error('接口没有返回任何模型');
          p.models = [...new Set([...p.models, ...list])];
          if (!p.defaultModel) p.defaultModel = p.models[0];
          if (s.activeProfileId === p.id && !s.activeModel) s.activeModel = p.defaultModel;
          save();
          if (panel.isConnected) renderModelChips(panel, p);
          status.textContent = `获取到 ${list.length} 个模型`;
          toast(`连接成功，获取到 ${list.length} 个模型`, 'success');
        } catch (err) {
          status.textContent = '获取失败';
          toast(`获取模型列表失败：${err.message.split('\n')[0]}`, 'error', 5000);
        } finally {
          act.disabled = false;
        }
        break;
      }
      case 'clear-models':
        p.models = [];
        p.defaultModel = '';
        if (s.activeProfileId === p.id) s.activeModel = '';
        save();
        renderModelChips(panel, p);
        break;
      case 'use-profile':
        s.activeProfileId = p.id;
        s.activeModel = p.defaultModel || p.models[0] || '';
        save();
        renderModelButton();
        rerender();
        toast(`已切换到「${p.name}」`, 'success');
        break;
      case 'delete-profile': {
        const ok = await confirmDialog({ title: '删除此配置？', message: `「${p.name}」及其中保存的 API Key 将被删除。`, okText: '删除', danger: true });
        if (!ok) return;
        s.profiles = s.profiles.filter((x) => x.id !== p.id);
        if (s.activeProfileId === p.id) {
          s.activeProfileId = s.profiles[0] ? s.profiles[0].id : null;
          s.activeModel = s.profiles[0] ? s.profiles[0].defaultModel || s.profiles[0].models[0] || '' : '';
        }
        state.editingProfileId = null;
        save();
        rerender();
        break;
      }
      default:
    }
  };

  panel.oninput = (e) => {
    if (!p) return;
    const t = e.target;
    if (t.id === 'pf-name') {
      p.name = t.value;
      const tabLabel = panel.querySelector(`.profile-tab[data-pid="${p.id}"] span`);
      if (tabLabel) tabLabel.textContent = t.value || '未命名';
    } else if (t.id === 'pf-url') {
      p.baseUrl = t.value.trim();
      updateUrlHelp(panel, p);
    } else if (t.id === 'pf-key') {
      p.apiKey = t.value.trim();
    } else return;
    save();
  };

  panel.onkeydown = (e) => {
    if (!p || e.target.id !== 'pf-model-input') return;
    const input = e.target;
    if ((e.key === 'Enter' || e.key === ',') && !e.isComposing) {
      e.preventDefault();
      const names = input.value.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
      if (!names.length) return;
      for (const n of names) if (!p.models.includes(n)) p.models.push(n);
      if (!p.defaultModel) p.defaultModel = p.models[0];
      if (s.activeProfileId === p.id && !s.activeModel) s.activeModel = p.defaultModel;
      save();
      renderModelChips(panel, p);
      panel.querySelector('#pf-model-input').focus();
    } else if (e.key === 'Backspace' && !input.value && p.models.length) {
      const last = p.models.pop();
      if (p.defaultModel === last) p.defaultModel = p.models[0] || '';
      save();
      renderModelChips(panel, p);
      panel.querySelector('#pf-model-input').focus();
    }
  };
}

function switchRow(key, title, desc) {
  return `<div class="switch-row"><div class="txt"><b>${title}</b><small>${desc}</small></div>
    <label class="switch"><input type="checkbox" data-key="${key}" ${state.settings[key] ? 'checked' : ''} aria-label="${title}" /><span></span></label></div>`;
}

function renderChatPanel(panel) {
  const s = state.settings;
  panel.innerHTML = `<h3 class="panel-title">对话参数</h3>
    <p class="panel-desc">这些参数会应用到之后的每一次请求。</p>
    ${switchRow('stream', '流式输出', '边生成边显示，体验更流畅；若接口不支持可关闭')}
    ${switchRow('autoTitle', '自动生成标题', '第一轮对话结束后，用当前模型为对话起一个简短的标题')}
    ${switchRow('useTemperature', '自定义温度（temperature）', '关闭时使用模型默认值；部分推理模型不支持该参数')}
    <div class="field" id="temp-field" ${s.useTemperature ? '' : 'hidden'}>
      <div class="range-row"><input type="range" min="0" max="2" step="0.1" data-key="temperature" value="${s.temperature}" aria-label="温度" /><output>${Number(s.temperature).toFixed(1)}</output></div>
      <div class="help">越低越严谨稳定，越高越发散有创意。Anthropic 接口最大为 1。</div>
    </div>
    <div class="row-2" style="margin-top:16px">
      <div class="field">
        <label for="cp-max">最大输出长度（max_tokens）</label>
        <input class="input" id="cp-max" type="number" min="1" step="1" data-key="maxTokens" placeholder="留空使用默认值" value="${esc(s.maxTokens)}" />
        <div class="help">Anthropic 格式留空时默认使用 4096</div>
      </div>
      <div class="field">
        <label>携带的上下文消息数</label>
        <div class="range-row"><input type="range" min="0" max="50" step="1" data-key="contextCount" value="${s.contextCount}" aria-label="上下文消息数" /><output>${Number(s.contextCount) === 0 ? '不限' : s.contextCount}</output></div>
        <div class="help">每次请求最多附带最近 N 条历史消息，0 表示不限制</div>
      </div>
    </div>
    <div class="field">
      <label for="cp-sys">默认系统提示词</label>
      <textarea class="textarea" id="cp-sys" data-key="systemPrompt" rows="5" placeholder="例如：你是一个乐于助人的助手，回答准确、简洁，必要时使用 Markdown 排版。"></textarea>
      <div class="help">对所有对话生效；在“对话设置”中单独设置的提示词优先。</div>
    </div>`;
  panel.querySelector('#cp-sys').value = s.systemPrompt;
  panel.oninput = panel.onchange = (e) => {
    const t = e.target;
    const key = t.dataset.key;
    if (!key) return;
    if (t.type === 'checkbox') s[key] = t.checked;
    else if (t.type === 'range') {
      s[key] = Number(t.value);
      t.nextElementSibling.textContent = key === 'contextCount' && s[key] === 0 ? '不限' : key === 'temperature' ? s[key].toFixed(1) : s[key];
    } else s[key] = t.value;
    if (key === 'useTemperature') panel.querySelector('#temp-field').hidden = !s.useTemperature;
    saveSettings(s);
  };
  panel.onclick = panel.onkeydown = null;
}

function renderLookPanel(panel) {
  const s = state.settings;
  const themes = [
    { id: 'light', label: '浅色', ic: 'sun' },
    { id: 'dark', label: '深色', ic: 'moon' },
    { id: 'system', label: '跟随系统', ic: 'monitor' },
  ];
  panel.innerHTML = `<h3 class="panel-title">外观</h3>
    <p class="panel-desc">选择你喜欢的主题、主题色和字号。</p>
    <div class="field">
      <div class="field-label">主题</div>
      <div class="theme-cards">${themes
        .map(
          (t) => `<button class="theme-card${s.theme === t.id ? ' on' : ''}" type="button" data-theme-opt="${t.id}">
          <div class="pv ${t.id}"><i class="s"></i><i class="m"><b></b><b class="a"></b><b></b></i></div>
          <div class="lbl">${icon(t.ic, 15)}${t.label}</div></button>`
        )
        .join('')}</div>
    </div>
    <div class="field">
      <div class="field-label">主题色</div>
      <div class="swatches">${ACCENTS.map(
        (a) => `<button class="swatch${s.accent === a.id ? ' on' : ''}" type="button" data-accent="${a.id}" title="${a.name}" style="--sw:${a.a};background:linear-gradient(135deg,${a.a},${a.b})">${s.accent === a.id ? icon('check', 16, 2.6) : ''}</button>`
      ).join('')}</div>
    </div>
    <div class="row-2">
      <div class="field">
        <div class="field-label">消息字号</div>
        <div class="segmented" data-seg="fontSize">
          ${[['sm', '小'], ['md', '标准'], ['lg', '大']].map(([v, l]) => `<button type="button" data-v="${v}" class="${s.fontSize === v ? 'on' : ''}">${l}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <div class="field-label">发送快捷键</div>
        <div class="segmented" data-seg="sendKey">
          <button type="button" data-v="enter" class="${s.sendKey === 'enter' ? 'on' : ''}">Enter</button>
          <button type="button" data-v="ctrlEnter" class="${s.sendKey === 'ctrlEnter' ? 'on' : ''}">Ctrl / ⌘ + Enter</button>
        </div>
      </div>
    </div>`;
  panel.onclick = (e) => {
    const th = e.target.closest('[data-theme-opt]');
    const ac = e.target.closest('[data-accent]');
    const seg = e.target.closest('[data-seg] button');
    if (th) s.theme = th.dataset.themeOpt;
    else if (ac) s.accent = ac.dataset.accent;
    else if (seg) s[seg.parentElement.dataset.seg] = seg.dataset.v;
    else return;
    saveSettings(s);
    applyAppearance();
    updateComposer();
    renderLookPanel(panel);
  };
  panel.oninput = panel.onchange = panel.onkeydown = null;
}

async function renderDataPanel(panel) {
  const convs = state.conversations.length;
  const msgs = state.conversations.reduce((n, c) => n + c.messages.length, 0);
  panel.innerHTML = `<h3 class="panel-title">数据管理</h3>
    <p class="panel-desc">所有对话都只保存在当前浏览器的 IndexedDB 中。清除浏览器数据或更换设备前，记得先导出备份。</p>
    ${conversationStore.isPersistent ? '' : `<div class="notice warn"><span class="ic">${icon('alert', 16)}</span><div>当前浏览器不支持 IndexedDB（可能处于隐私模式），对话仅保存在内存中，刷新后会丢失。</div></div>`}
    <div class="stat-cards">
      <div class="stat-card"><b>${convs}</b><small>个对话</small></div>
      <div class="stat-card"><b>${msgs}</b><small>条消息</small></div>
      <div class="stat-card"><b id="dp-usage">—</b><small>本地存储占用</small></div>
    </div>
    <div class="field">
      <div class="field-label">备份与恢复</div>
      <div class="field-actions">
        <button class="btn sm" type="button" data-act="export-all" ${convs ? '' : 'disabled'}>${icon('download', 15)}导出全部对话</button>
        <button class="btn sm" type="button" data-act="import">${icon('upload', 15)}导入备份</button>
        <input type="file" accept=".json,application/json" hidden id="dp-import" />
      </div>
      <div class="help">备份文件包含全部对话和偏好设置；出于安全考虑，<b>不包含 API Key</b>。导入时会与现有对话合并。</div>
    </div>
    <div class="danger-zone">
      <div class="txt"><b>清空所有对话</b><small>删除本浏览器中保存的全部对话记录，API 配置会保留。</small></div>
      <button class="btn sm danger" type="button" data-act="clear-all" ${convs ? '' : 'disabled'}>${icon('trash', 15)}清空</button>
    </div>
    <p class="help" style="margin-top:22px">灵犀 Chat · 开源组件：marked、DOMPurify、highlight.js、KaTeX</p>`;

  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((est) => {
      const u = panel.querySelector('#dp-usage');
      if (u && est.usage != null) u.textContent = fmtBytes(est.usage);
    });
  }

  const fileInput = panel.querySelector('#dp-import');
  fileInput.onchange = async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const list = Array.isArray(data) ? data : data.conversations || (data.messages ? [data] : []);
      const valid = list.filter((c) => c && c.id && Array.isArray(c.messages));
      if (!valid.length) throw new Error('文件中没有可导入的对话');
      for (const c of valid) {
        c.title = c.title || '导入的对话';
        c.createdAt = c.createdAt || Date.now();
        c.updatedAt = c.updatedAt || c.createdAt;
        const i = state.conversations.findIndex((x) => x.id === c.id);
        if (i >= 0) state.conversations[i] = c;
        else state.conversations.push(c);
        await conversationStore.put(c);
      }
      if (data.settings && typeof data.settings === 'object') {
        const { profiles = [], ...prefs } = data.settings;
        for (const k of ['stream', 'useTemperature', 'temperature', 'maxTokens', 'contextCount', 'systemPrompt', 'autoTitle', 'theme', 'accent', 'fontSize', 'sendKey']) {
          if (k in prefs) state.settings[k] = prefs[k];
        }
        for (const p of profiles) {
          if (p && p.id && !state.settings.profiles.some((x) => x.id === p.id)) state.settings.profiles.push({ ...p, apiKey: '' });
        }
        saveSettings(state.settings);
        applyAppearance();
      }
      renderSidebar();
      renderDataPanel(panel);
      toast(`已导入 ${valid.length} 个对话`, 'success');
    } catch (err) {
      toast(`导入失败：${err.message}`, 'error', 4000);
    }
  };

  panel.onclick = async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act || act.disabled) return;
    if (act.dataset.act === 'import') fileInput.click();
    if (act.dataset.act === 'export-all') {
      const settings = { ...state.settings, profiles: state.settings.profiles.map((p) => ({ ...p, apiKey: '' })) };
      const d = new Date();
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
      download(
        `lingxi-chat-backup-${stamp}.json`,
        JSON.stringify({ app: 'lingxi-chat', version: 1, exportedAt: d.toISOString(), settings, conversations: state.conversations }, null, 2),
        'application/json'
      );
    }
    if (act.dataset.act === 'clear-all') {
      const ok = await confirmDialog({
        title: '清空所有对话？',
        message: `将永久删除全部 ${state.conversations.length} 个对话，此操作无法撤销。建议先导出备份。`,
        okText: '全部清空',
        danger: true,
      });
      if (!ok) return;
      for (const run of state.running.values()) run.controller.abort();
      state.conversations = [];
      state.mdCache.clear();
      await conversationStore.clear();
      newChat();
      renderDataPanel(panel);
      toast('已清空所有对话', 'success');
    }
  };
  panel.oninput = panel.onchange = panel.onkeydown = null;
}

// ---------- 总渲染 ----------

function renderAll() {
  renderSidebar();
  renderTopbar();
  renderMessages();
  renderAttachments();
  updateComposer();
}

// ---------- 事件绑定 ----------

function bindEvents() {
  el.input.addEventListener('input', () => {
    autosize();
    updateComposer();
  });
  el.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    const mod = e.ctrlKey || e.metaKey;
    const shouldSend = state.settings.sendKey === 'enter' ? !e.shiftKey && !mod && !isCoarse() : mod;
    if (!shouldSend) return;
    e.preventDefault();
    if (!state.running.has(state.currentId)) sendMessage();
  });
  el.input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (files.length && !e.clipboardData.getData('text/plain')) {
      e.preventDefault();
      addFiles(files);
    }
  });
  el.send.addEventListener('click', () => {
    if (state.running.has(state.currentId)) stopGeneration();
    else sendMessage();
  });
  el.attach.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => {
    addFiles([...el.fileInput.files]);
    el.fileInput.value = '';
  });
  el.attachments.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      state.pending = state.pending.filter((a) => a.id !== rm.dataset.rm);
      renderAttachments();
      updateComposer();
      return;
    }
    const img = e.target.closest('img');
    if (img) openLightbox(img.src);
  });

  // 拖拽上传
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  el.main.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.add('visible');
  });
  el.main.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  el.main.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) el.dropOverlay.classList.remove('visible');
  });
  el.main.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove('visible');
    addFiles([...e.dataTransfer.files]);
  });

  // 侧栏
  $('#btn-new').addEventListener('click', newChat);
  $('#btn-new-top').addEventListener('click', newChat);
  $('#btn-settings').addEventListener('click', () => openSettings());
  $('#btn-collapse').addEventListener('click', () => {
    state.settings.sidebarCollapsed = true;
    el.app.classList.add('sidebar-collapsed');
    saveSettings(state.settings);
  });
  $('#btn-sidebar').addEventListener('click', () => {
    if (isMobile()) {
      el.app.classList.toggle('sidebar-open');
    } else {
      state.settings.sidebarCollapsed = false;
      el.app.classList.remove('sidebar-collapsed');
      saveSettings(state.settings);
    }
  });
  el.backdrop.addEventListener('click', closeSidebarMobile);
  el.themeBtn.addEventListener('click', () => {
    const order = ['light', 'dark', 'system'];
    state.settings.theme = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    saveSettings(state.settings);
    applyAppearance();
    toast(`主题：${{ light: '浅色', dark: '深色', system: '跟随系统' }[state.settings.theme]}`);
  });
  el.search.addEventListener('input', () => {
    state.search = el.search.value;
    renderSidebar();
  });
  el.convList.addEventListener('click', (e) => {
    const item = e.target.closest('.conv-item');
    if (!item) return;
    const act = e.target.closest('[data-act]');
    const id = item.dataset.id;
    if (!act) return openConversation(id);
    e.stopPropagation();
    const conv = state.conversations.find((c) => c.id === id);
    if (act.dataset.act === 'pin') {
      conv.pinned = !conv.pinned;
      persist(conv, true);
      renderSidebar();
    } else if (act.dataset.act === 'rename') startRename(id);
    else if (act.dataset.act === 'delete') deleteConversation(id);
  });
  el.convList.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.classList.contains('conv-item')) openConversation(e.target.dataset.id);
  });

  // 顶栏
  el.modelBtn.addEventListener('click', openModelMenu);
  el.exportBtn.addEventListener('click', openMoreMenu);
  $('#btn-conv-settings').addEventListener('click', openConvSettings);
  el.title.addEventListener('dblclick', () => currentConv() && openConvSettings());

  // 消息区域
  el.messages.addEventListener('click', async (e) => {
    const t = e.target;
    const codeCopy = t.closest('[data-action="copy-code"]');
    if (codeCopy) {
      const code = codeCopy.closest('.code-block').querySelector('code').innerText;
      if (await copyText(code)) {
        codeCopy.classList.add('ok');
        codeCopy.innerHTML = `${icon('check', 14)}<span>已复制</span>`;
        setTimeout(() => {
          codeCopy.classList.remove('ok');
          codeCopy.innerHTML = `${icon('copy', 14)}<span>复制</span>`;
        }, 1500);
      }
      return;
    }
    const summary = t.closest('.think summary');
    if (summary) {
      const details = summary.parentElement;
      setTimeout(() => state.thinkPref.set(details.dataset.think, details.open), 0);
      return;
    }
    const sug = t.closest('[data-suggest]');
    if (sug) {
      el.input.value = SUGGESTIONS[sug.dataset.suggest].prompt;
      autosize();
      updateComposer();
      el.input.focus();
      el.input.setSelectionRange(el.input.value.length, el.input.value.length);
      return;
    }
    const act = t.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'setup') {
      state.editingProfileId = null;
      if (!state.settings.profiles.length) {
        const np = newProfile();
        state.settings.profiles.push(np);
        state.settings.activeProfileId = np.id;
        state.editingProfileId = np.id;
        saveSettings(state.settings);
      }
      return openSettings('api');
    }
    if (a === 'demo') return useDemoProfile();
    if (a === 'open-settings') return openSettings('api');
    if (a === 'zoom') return openLightbox(act.src);
    const conv = currentConv();
    const msgNode = act.closest('.msg');
    if (!conv || !msgNode) return;
    const msg = conv.messages.find((m) => m.id === msgNode.dataset.id);
    if (!msg) return;
    if (a === 'copy' && (await copyText(msg.content))) flashCopied(act);
    if (a === 'regen') regenerate(conv, msg.id);
    if (a === 'edit') editMessage(conv, msg.id);
    if (a === 'delete') deleteMessage(conv, msg.id);
  });

  el.chat.addEventListener(
    'scroll',
    () => {
      const gap = el.chat.scrollHeight - el.chat.scrollTop - el.chat.clientHeight;
      state.stick = gap < 80;
      el.scrollBottom.classList.toggle('visible', gap > 240);
      el.topbar.classList.toggle('scrolled', el.chat.scrollTop > 4);
    },
    { passive: true }
  );
  el.scrollBottom.addEventListener('click', () => {
    state.stick = true;
    scrollToBottom(true);
  });

  // 全局快捷键
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (state.lightbox) {
        state.lightbox.remove();
        state.lightbox = null;
      } else if (state.modals.length) state.modals[state.modals.length - 1].close();
      else if (state.popover) closePopover();
      else if (el.app.classList.contains('sidebar-open')) closeSidebarMobile();
      else if (state.running.has(state.currentId)) stopGeneration();
      return;
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      newChat();
    } else if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (isMobile()) el.app.classList.add('sidebar-open');
      else if (state.settings.sidebarCollapsed) $('#btn-sidebar').click();
      el.search.focus();
    }
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.settings.theme === 'system') applyAppearance();
  });
  window.matchMedia('(max-width: 860px)').addEventListener('change', () => closeSidebarMobile());
  window.addEventListener('beforeunload', () => {
    for (const conv of state.conversations) if (saveTimers.has(conv.id)) persist(conv, true);
  });
}

// ---------- 启动 ----------

async function init() {
  hydrateIcons();
  applyAppearance();
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('#kbd-new').textContent = '⌘ ⇧ O';
  if (state.settings.sidebarCollapsed && !isMobile()) el.app.classList.add('sidebar-collapsed');
  bindEvents();

  try {
    state.conversations = (await conversationStore.all()) || [];
  } catch (err) {
    console.error(err);
    toast('读取本地对话失败', 'error');
  }
  // 上次页面关闭时仍在生成的消息，标记为已停止
  for (const c of state.conversations) {
    for (const m of c.messages) {
      if (m.pending) {
        delete m.pending;
        m.stopped = true;
      }
    }
  }
  const last = localStorage.getItem('lingxi.current');
  if (last && state.conversations.some((c) => c.id === last)) state.currentId = last;
  renderAll();
  scrollToBottom();

  try {
    const res = await fetch('api/health', { cache: 'no-store' });
    const data = await res.json();
    state.server = { available: !!data.ok, demo: !!data.demo, demoBaseUrl: data.demoBaseUrl };
  } catch {
    state.server = { available: false, demo: false, demoBaseUrl: null };
  }
  if (!currentConv()) renderMessages();
  if (!isCoarse()) el.input.focus();
}

init();
