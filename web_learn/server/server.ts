/**
 * 教学站服务端（独立进程，端口 5174）
 *
 * 职责边界：
 *   1. 托管前端（开发期 Vite middleware，生产期 dist 静态文件）；
 *   2. /api/chat：把前端对话转发到智谱 OpenAI 兼容接口。
 *      —— 密钥只从本工程 .env 读取，永不下发前端；
 *      —— 模型锁定 glm-4-flash，与 MiniGIS 现有配置保持一致；
 *      —— 以 SSE 逐段回传，前端只调本机 /api/chat。
 *   3. /api/ai-status：告知前端服务端是否已配置模型与访问码（不泄露任何值）。
 *
 * 本文件不引用 MiniGIS 的任何源码或路径，两边可独立安装、独立启动。
 */
import express from 'express';
import type { Request, Response } from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTeachingSystemPrompt, type ChapterContext } from './teachingPrompt.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env') });

const PORT = Number(process.env.LEARN_PORT || 5174);
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';

/** 与 MiniGIS 侧一致的端点清洗：去掉尾部斜杠与误粘贴的 /chat/completions */
const cleanEnv = (v: string | undefined): string => (v ?? '').trim().replace(/^["']|["']$/g, '');
const BASE_URL = (cleanEnv(process.env.LLM_BASE_URL) || 'https://open.bigmodel.cn/api/paas/v4')
  .replace(/\/+$/, '')
  .replace(/\/chat\/completions$/i, '');
/** 模型锁：教学站只调用 MiniGIS 现用的免费模型，忽略任何客户端传参 */
const LOCKED_MODEL = 'glm-4-flash';
const TIMEOUT_MS = (() => {
  const n = Number(process.env.LLM_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 3000 ? n : 60_000;
})();

function readApiKey(): string {
  return cleanEnv(process.env.LLM_API_KEY);
}
function readAccessCode(): string {
  return cleanEnv(process.env.AI_ACCESS_CODE);
}

function cleanHeader(req: Request, name: string): string {
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? cleanEnv(value).replace(/[\r\n]/g, '').slice(0, 2048) : '';
}

function normalizeClientBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
}

/** 阻止浏览器内存配置把本机服务端当作内网/本机代理（基础 SSRF 防护）；本地模型可显式设 ALLOW_PRIVATE_AI_BASE_URL=1 */
function isPrivateOrLocalHost(hostname: string): boolean {
  if (process.env.ALLOW_PRIVATE_AI_BASE_URL === '1') return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1' || host === '0.0.0.0') return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(host)) return true;
  const m = host.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  if (/^(fc|fd|fe80:)/i.test(host)) return true;
  return false;
}

function isAllowedClientBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.username || url.password) return false;
    return !isPrivateOrLocalHost(url.hostname);
  } catch {
    return false;
  }
}

interface ClientLlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** 用户前端设置窗口填写的内存配置（随单次请求头传入，服务端不保存） */
function readClientLlmConfig(req: Request): ClientLlmConfig | null {
  const apiKey = cleanHeader(req, 'x-ai-api-key');
  if (!apiKey) return null;
  const rawBaseUrl = cleanHeader(req, 'x-ai-base-url');
  const baseUrl = normalizeClientBaseUrl(rawBaseUrl || BASE_URL);
  const model = cleanHeader(req, 'x-ai-model').slice(0, 120) || LOCKED_MODEL;
  return { apiKey, baseUrl, model };
}

/* ------------------------------------------------------------------ */
/* 轻量限流：同一 IP 每分钟 20 次，防止课堂外被转发刷额度              */
/* ------------------------------------------------------------------ */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = Number(process.env.LEARN_AI_RATE_MAX) || 20;
const buckets = new Map<string, number[]>();
function allow(ip: string): boolean {
  const now = Date.now();
  const hits = (buckets.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    buckets.set(ip, hits);
    return false;
  }
  hits.push(now);
  buckets.set(ip, hits);
  return true;
}

const app = express();
app.use(express.json({ limit: '512kb' }));

app.get('/api/ai-status', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    configured: Boolean(readApiKey()),
    gate: Boolean(readAccessCode()),
    model: LOCKED_MODEL,
  });
});

/**
 * POST /api/chat
 * body: { messages: {role:'user'|'assistant', content:string}[], context?: ChapterContext }
 * 返回 text/event-stream：
 *   data: {"type":"delta","text":"..."}
 *   data: {"type":"done"}
 *   data: {"type":"error","code":"...","message":"..."}
 */
app.post('/api/chat', async (req: Request, res: Response) => {
  const client = readClientLlmConfig(req);
  const usingClient = Boolean(client);
  const apiKey = client?.apiKey ?? readApiKey();
  const baseUrl = client?.baseUrl ?? BASE_URL;
  const model = client?.model ?? LOCKED_MODEL;
  if (!apiKey) {
    res.status(503).json({
      success: false,
      code: 'llm_not_configured',
      error: '服务端未配置模型密钥（LLM_API_KEY），AI 问答暂不可用。',
    });
    return;
  }

  if (usingClient) {
    if (!isAllowedClientBaseUrl(baseUrl)) {
      res.status(400).json({
        success: false,
        code: 'llm_invalid_config',
        error: 'API 地址格式不正确或不被允许。',
      });
      return;
    }
    // 用户自带 API Key：不消耗服务端共享额度，默认跳过服务端访问码；
    // 若用户在设置中主动开启访问码验证，则要求请求携带访问码。
    const requireCode = cleanHeader(req, 'x-ai-require-access-code') === '1';
    if (requireCode) {
      const supplied = cleanHeader(req, 'x-ai-access-code');
      const gate = readAccessCode();
      if (gate) {
        if (supplied !== gate) {
          res.status(401).json({ success: false, code: 'ai_access_denied', error: '访问码无效或缺失' });
          return;
        }
      } else if (!supplied) {
        res.status(401).json({ success: false, code: 'ai_access_denied', error: '访问码缺失' });
        return;
      }
    }
  } else {
    const gate = readAccessCode();
    if (gate) {
      const supplied = typeof req.headers['x-ai-access-code'] === 'string' ? req.headers['x-ai-access-code'] : '';
      if (supplied !== gate) {
        res.status(401).json({ success: false, code: 'ai_access_denied', error: '访问码无效或缺失' });
        return;
      }
    }
  }

  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!allow(ip)) {
    res.status(429).json({ success: false, code: 'ai_rate_limited', error: '提问过于频繁，请稍后再试' });
    return;
  }

  const body = req.body as {
    messages?: { role?: string; content?: string }[];
    context?: ChapterContext;
  } | null;
  const history = (body?.messages ?? [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content!.slice(0, 4000) }));

  if (history.length === 0) {
    res.status(400).json({ success: false, code: 'empty_messages', error: '没有收到问题内容' });
    return;
  }

  const systemPrompt = buildTeachingSystemPrompt(body?.context);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  // 注意：不能监听 req 的 close，请求体解析完成后它就会触发并误中止上游请求；
  // 仅在响应尚未写完时监听 res 关闭，代表客户端提前断开。
  const onResponseClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onResponseClose);

  try {
    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.5,
        messages: [{ role: 'system', content: systemPrompt }, ...history],
      }),
      signal: controller.signal,
    });

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '');
      console.error('[learn] 上游模型调用失败', upstream.status, text.slice(0, 300));
      send({ type: 'error', code: 'llm_upstream_error', message: `模型服务返回 ${upstream.status}` });
      send({ type: 'done' });
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let answer = '';

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as {
            choices?: { delta?: { content?: string } }[];
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            answer += delta;
            send({ type: 'delta', text: delta });
          }
        } catch {
          /* 上游偶发非 JSON 行，忽略不影响流 */
        }
      }
    }

    if (!answer.trim()) {
      send({ type: 'error', code: 'llm_empty', message: '模型没有返回内容，请重试' });
    }
    send({ type: 'done' });
    res.end();
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    console.error('[learn] 对话异常', aborted ? 'timeout' : error);
    send({
      type: 'error',
      code: aborted ? 'llm_timeout' : 'llm_network_error',
      message: aborted ? '模型响应超时，请重试' : '模型服务网络异常',
    });
    send({ type: 'done' });
    res.end();
  } finally {
    clearTimeout(timer);
    res.off('close', onResponseClose);
  }
});

/* ------------------------------------------------------------------ */
/* 前端托管                                                            */
/* ------------------------------------------------------------------ */
async function bootstrap(): Promise<void> {
  if (isProd) {
    const dist = path.join(root, 'dist');
    if (!fs.existsSync(dist)) {
      console.error('[learn] 未找到 dist，请先执行 npm run build');
      process.exit(1);
    }
    app.use(express.static(dist));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root,
      server: { middlewareMode: true, strictPort: true, port: PORT },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, () => {
    console.log(`[learn] 教学站已启动：http://localhost:${PORT}  (${isProd ? 'production' : 'development'})`);
    console.log(`[learn] 模型：${LOCKED_MODEL}  网关：${BASE_URL}  密钥：${readApiKey() ? '已配置' : '未配置'}`);
  });
}

void bootstrap();
