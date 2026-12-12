# 灵犀 Chat

一个美观、轻量的 AI 聊天网站：**使用你自己的 API endpoint 和 key，无需注册**，对话只保存在你自己的浏览器里。

- 零依赖：只需要 Node.js 18+，不用 `npm install`
- 支持 **OpenAI 兼容接口**（OpenAI、DeepSeek、Gemini、通义千问/百炼、Kimi、智谱、硅基流动、OpenRouter、Ollama 等）和 **Anthropic 接口**
- 前端所有依赖都已内置在 `public/vendor/`，不依赖任何 CDN，内网也能用

## 功能

| 类别 | 功能 |
| --- | --- |
| 接口 | 多个 API 配置随时切换 · 一键填写常用服务地址 · 从接口拉取模型列表 · 服务器代理 / 浏览器直连两种连接方式 |
| 对话 | 流式输出 · 停止生成 · 重新生成 · 编辑后重发 · 删除单条消息 · 自动生成对话标题 |
| 渲染 | Markdown（GFM 表格、任务列表）· 代码高亮与一键复制 · KaTeX 数学公式 · 推理模型“思考过程”折叠展示（`reasoning_content` / `<think>` / Anthropic thinking） |
| 附件 | 图片（视觉模型，自动压缩到 2048px）· 文本 / 代码文件 · 支持粘贴截图和拖拽上传 |
| 管理 | 多会话 · 置顶 · 重命名 · 搜索 · 按日期分组 · 每个对话单独的系统提示词和角色预设 |
| 参数 | 温度 · max_tokens · 上下文消息数 · 默认系统提示词 · 流式开关 |
| 外观 | 浅色 / 深色 / 跟随系统 · 5 种主题色 · 3 档字号 · 移动端适配 |
| 数据 | 导出 Markdown / JSON · 全量备份与导入（不含 API Key）· 一键清空 |

## 快速开始

```bash
node server.js
# 打开 http://localhost:8000
```

想先在没有真实 API 的情况下体验界面，可以开启内置的演示接口：

```bash
DEMO=1 node server.js     # 或 npm run demo
```

然后在首页点击“先用演示接口体验”。

## 配置你的 API

打开 **设置 → API 配置**：

1. 点“快速填写常用服务”里的服务商，或手动填写 **API 地址（Base URL）**
2. 填入 **API Key**（Ollama 等本地模型可以留空）
3. 点 **从接口获取模型列表**，或手动输入模型名称后回车
4. 在顶部的模型下拉菜单里随时切换模型

API 地址的几种写法都可以，会被自动规范化：

| 你填写的 | 实际请求 |
| --- | --- |
| `https://api.openai.com/v1` | `https://api.openai.com/v1/chat/completions` |
| `https://api.deepseek.com` | `https://api.deepseek.com/v1/chat/completions`（只写域名时自动补 `/v1`） |
| `https://xxx.com/v1/chat/completions` | 原样使用 |
| `https://api.anthropic.com`（Anthropic 格式） | `https://api.anthropic.com/v1/messages` |

设置页里会实时显示“请求将发送到”的完整地址，方便核对。预置服务商地址仅为便捷填写，如有变化请以服务商文档为准。

### 两种连接方式

- **服务器代理（推荐）**：浏览器 → 本站服务器 → 你的 API。不受跨域（CORS）限制。Key 只在请求时经过本站服务器转发，服务器不保存、不记录。
- **浏览器直连**：浏览器直接请求你的 API，Key 不经过本站服务器，但要求接口允许跨域。适合把 `public/` 目录当纯静态网站部署（如 GitHub Pages、Nginx 静态目录）。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址，只想本机访问可设为 `127.0.0.1` |
| `ALLOWED_HOSTS` | 空（不限制） | 代理允许访问的主机名，逗号分隔，例如 `api.openai.com,api.deepseek.com` |
| `DEMO` | 关闭 | 设为 `1` 时启用演示接口 `/demo/v1` |

## 部署

**直接运行**（建议配合 pm2 / systemd 守护进程，前面加 Nginx 或 Caddy 提供 HTTPS）：

```bash
PORT=8000 ALLOWED_HOSTS=api.openai.com,api.deepseek.com node server.js
```

**Docker**：

```bash
docker build -t lingxi-chat .
docker run -d -p 8000:8000 -e ALLOWED_HOSTS=api.openai.com lingxi-chat
```

如果用 Nginx 反向代理，请关闭对 `/api/chat` 的缓冲，否则流式输出会变成一次性返回：

```nginx
location / {
  proxy_pass http://127.0.0.1:8000;
  proxy_buffering off;
  proxy_read_timeout 600s;
}
```

## 安全说明

- API Key 保存在浏览器的 `localStorage`，对话保存在 `IndexedDB`，都只在当前浏览器中；导出的备份文件不包含 Key。
- 服务器代理会把请求转发到用户填写的任意地址。**如果部署到公网，强烈建议设置 `ALLOWED_HOSTS`**，否则别人可以借助你的服务器访问其内网可达的地址（SSRF）。如需限制访问者，可以在反向代理上加一层密码认证。
- 模型输出经过 DOMPurify 清洗，模型返回的原始 HTML 一律按文本显示；页面设置了严格的 CSP（禁止内联脚本和外部脚本）。
- 请通过 HTTPS 访问，避免 Key 在网络中明文传输。

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Enter` / `Shift + Enter` | 发送 / 换行（可在设置中改为 `Ctrl + Enter` 发送） |
| `Esc` | 停止生成 / 关闭弹窗 |
| `Ctrl / ⌘ + Shift + O` | 新对话 |
| `Ctrl / ⌘ + K` | 搜索对话 |

## 目录结构

```
server.js            零依赖 Node 服务：静态托管 + 流式代理 + 演示接口
public/
  index.html         页面骨架
  styles.css         样式（主题变量、亮/暗色、响应式）
  favicon.svg
  js/
    app.js           主程序：会话、渲染、设置、附件、快捷键
    api.js           接口请求构造与流式（SSE）解析
    markdown.js      Markdown / 代码高亮 / 公式渲染与清洗
    store.js         localStorage 设置 + IndexedDB 对话存储
    icons.js         内联 SVG 图标
    theme-init.js    首屏主题初始化（防闪烁）
  vendor/            marked、DOMPurify、highlight.js、KaTeX（本地副本）
```

## 开源组件

[marked](https://github.com/markedjs/marked)（MIT）· [DOMPurify](https://github.com/cure53/DOMPurify)（Apache-2.0 / MPL-2.0）· [highlight.js](https://github.com/highlightjs/highlight.js)（BSD-3-Clause）· [KaTeX](https://github.com/KaTeX/KaTeX)（MIT）· 图标参考 [Lucide](https://lucide.dev)（ISC）
