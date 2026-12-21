import fs from 'fs';
import path from 'path';
import { Router, type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import {
  buildTeachingSystemPrompt,
  buildTeachingUserPrompt,
  cleanTeachingRequest,
  containsUnsupportedCitations,
  safeLocalTeachingReply,
  sanitizeTeachingAnswer,
  teachingSourceIds,
} from '../caseTeaching';
import { createLocalTeachingAnswer } from '../../src/caseStudy/caseTeachingKnowledge';

const router = Router();

// ============================================================================
// 诊断事件存储（内存中，实际项目应该使用数据库）
// ============================================================================
interface StoredEvent {
  id: string;
  sessionId: string;
  userId: string;
  timestamp: number;
  projectId: string;
  taskId?: string;
  action: string;
  target: string;
  parameters: Record<string, unknown>;
  stateSnapshot?: unknown;
  metadata?: unknown;
  receivedAt: string;
}

// 内存存储（最多保留 10000 条）
const eventStore: StoredEvent[] = [];
const MAX_EVENTS = 10000;

// ============================================================================
// API 路由示例
// ============================================================================

router.get('/api/hello', (req, res) => {
  res.json({
    message: 'Hello from Express + Vite!',
    timestamp: new Date().toISOString(),
  });
});

router.post('/api/data', (req, res) => {
  const requestData = req.body;
  res.json({
    success: true,
    data: requestData,
    receivedAt: new Date().toISOString(),
  });
});

// 健康检查接口
router.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    env: process.env.COZE_PROJECT_ENV,
    // 只暴露「是否已配置」布尔值，绝不返回密钥内容
    llmConfigured: !!LLM_API_KEY,
    aiGateConfigured: !!AI_ACCESS_CODE,
    missingEnv: [
      ...(LLM_API_KEY ? [] : ['LLM_API_KEY']),
      ...(AI_ACCESS_CODE ? [] : ['AI_ACCESS_CODE']),
    ],
    timestamp: new Date().toISOString(),
  });
});

// ============================================================================
// 模型连通性自检（仅服务端使用，不返回任何密钥）
// ============================================================================
// GET /api/llm/health        → 配置是否齐全 + 最近一次调用结果
// GET /api/llm/health?probe=1 → 额外真实发起一次最小请求，确认上游可达（有 5 秒冷却）
const LLM_PROBE_COOLDOWN_MS = 5_000;
let lastProbeAt = 0;
let lastProbeResult: { ok: boolean; status?: number; durationMs: number; code?: string; message?: string } | null = null;

router.get('/api/llm/health', async (req, res) => {
  const cfg = readLlmConfig();
  // 只返回主机名，避免把可能的查询参数/凭据透出去
  let baseUrlHost = '';
  try {
    baseUrlHost = new URL(cfg.baseUrl).host;
  } catch {
    baseUrlHost = '(invalid)';
  }

  const configured = {
    apiKey: !!cfg.apiKey,
    baseUrl: cfg.validBaseUrl,
    model: !!cfg.model,
  };
  const ready = configured.apiKey && configured.baseUrl && configured.model;

  const payload: Record<string, unknown> = {
    status: !ready ? 'unconfigured' : lastLlmCall && !lastLlmCall.ok ? 'error' : 'ok',
    configured,
    aiGateConfigured: !!AI_ACCESS_CODE,
    missingEnv: [
      ...(cfg.apiKey ? [] : ['LLM_API_KEY']),
      ...(AI_ACCESS_CODE ? [] : ['AI_ACCESS_CODE']),
    ],
    model: cfg.model,
    baseUrlHost,
    timeoutMs: cfg.timeoutMs,
    lastCall: lastLlmCall,
    serverTime: new Date().toISOString(),
    hint: ready
      ? '配置齐全。若仍报错，请查看服务端日志中的 [LLM] 行，或用 ?probe=1 做一次真实连通性探测。'
      : '缺少 LLM_API_KEY 或配置不合法：AI 接口会返回 503，前端将降级为本地模板。请在部署平台环境变量（或 server/local-secrets.json / 本地 .env）补齐后重启/重新部署。',
  };

  if (req.query.probe !== '1') {
    return res.json(payload);
  }
  if (!ready) {
    payload.probe = { ok: false, code: 'llm_not_configured', message: '配置不完整，未发起探测' };
    return res.json(payload);
  }

  const now = Date.now();
  if (now - lastProbeAt < LLM_PROBE_COOLDOWN_MS && lastProbeResult) {
    payload.probe = { ...lastProbeResult, cached: true };
    return res.json(payload);
  }
  lastProbeAt = now;

  const started = Date.now();
  try {
    const { upstream } = await callUpstream({
      endpoint: '/api/llm/health?probe=1',
      messages: [{ role: 'user', content: '只回复两个字：可用' }],
      stream: false,
      temperature: 0,
      maxTokens: 16,
      timeoutMs: 12_000,
    });
    const data = (await upstream.json()) as { choices?: { message?: { content?: string } }[] };
    const reply = (data.choices?.[0]?.message?.content ?? '').trim();
    if (!reply) throw new LlmCallError('llm_empty_response', '探测请求返回空内容');
    lastProbeResult = { ok: true, status: upstream.status, durationMs: Date.now() - started };
    payload.probe = { ...lastProbeResult, replyLength: reply.length };
  } catch (error) {
    const err = toLlmCallError(error);
    lastProbeResult = {
      ok: false,
      status: err.status,
      durationMs: Date.now() - started,
      code: err.code,
      message: err.message,
    };
    console.error('[LLM Health] probe failed:', err.code, err.message);
    payload.status = 'error';
    payload.probe = lastProbeResult;
  }
  res.json(payload);
});

// ============================================================================
// 诊断系统 API
// ============================================================================

/**
 * POST /api/diagnosis/events
 * 接收诊断事件批量上报
 * 
 * 请求体：{ events: DiagnoseEvent[] }
 * 响应：{ success: boolean, processedCount: number, error?: string }
 */
router.post('/api/diagnosis/events', (req, res) => {
  // 诊断数据含学生行为与身份标识，写入同样需要访问码（复用 AI 门禁同一套凭据）
  if (!requireAccessCode(req, res)) return;
  try {
    const { events } = req.body;
    
    if (!Array.isArray(events)) {
      return res.status(400).json({
        success: false,
        processedCount: 0,
        error: 'Invalid request: events must be an array',
      });
    }

    const receivedAt = new Date().toISOString();
    let processedCount = 0;

    // 处理每个事件
    for (const event of events) {
      // 基本验证
      if (!event.sessionId || !event.userId || !event.action) {
        continue; // 跳过无效事件
      }

      // 存储事件
      const storedEvent: StoredEvent = {
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        sessionId: event.sessionId,
        userId: event.userId,
        timestamp: event.timestamp,
        projectId: event.projectId,
        taskId: event.taskId,
        action: event.action,
        target: event.target,
        parameters: event.parameters,
        stateSnapshot: event.stateSnapshot,
        metadata: event.metadata,
        receivedAt,
      };

      eventStore.push(storedEvent);
      processedCount++;

      // 限制存储大小
      if (eventStore.length > MAX_EVENTS) {
        eventStore.shift();
      }

      // 输出日志（开发环境）
      if (process.env.NODE_ENV === 'development') {
        console.log(`[Diag] ${event.action} - ${event.target} (session: ${event.sessionId.slice(0, 12)}...)`);
      }
    }

    res.json({
      success: true,
      processedCount,
      receivedAt,
    });
  } catch (error) {
    console.error('[Diag] Error processing events:', error);
    res.status(500).json({
      success: false,
      processedCount: 0,
      error: String(error),
    });
  }
});

/**
 * GET /api/diagnosis/events
 * 获取存储的诊断事件（用于调试）
 * 
 * 查询参数：
 * - limit: 返回数量（默认 100）
 * - sessionId: 按会话ID筛选
 * - userId: 按用户ID筛选
 * - action: 按动作类型筛选
 */
router.get('/api/diagnosis/events', (req, res) => {
  if (!requireAccessCode(req, res)) return;
  try {
    const { limit = 100, sessionId, userId, action } = req.query;
    
    let filtered = [...eventStore];
    
    // 筛选
    if (sessionId) {
      filtered = filtered.filter(e => e.sessionId === sessionId);
    }
    if (userId) {
      filtered = filtered.filter(e => e.userId === userId);
    }
    if (action) {
      filtered = filtered.filter(e => e.action === action);
    }
    
    // 排序（最新在前）
    filtered.sort((a, b) => b.timestamp - a.timestamp);
    
    // 限制数量
    const result = filtered.slice(0, Number(limit));
    
    res.json({
      success: true,
      total: filtered.length,
      count: result.length,
      events: result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: String(error),
    });
  }
});

/**
 * GET /api/diagnosis/stats
 * 获取诊断统计信息
 */
router.get('/api/diagnosis/stats', (req, res) => {
  if (!requireAccessCode(req, res)) return;
  try {
    // 统计各种动作的数量
    const actionCounts: Record<string, number> = {};
    const sessionCounts: Record<string, number> = {};
    
    for (const event of eventStore) {
      actionCounts[event.action] = (actionCounts[event.action] || 0) + 1;
      sessionCounts[event.sessionId] = (sessionCounts[event.sessionId] || 0) + 1;
    }
    
    res.json({
      success: true,
      stats: {
        totalEvents: eventStore.length,
        uniqueSessions: Object.keys(sessionCounts).length,
        actionCounts,
        oldestEvent: eventStore[0]?.timestamp,
        newestEvent: eventStore[eventStore.length - 1]?.timestamp,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: String(error),
    });
  }
});

/**
 * DELETE /api/diagnosis/events
 * 清空事件存储（仅用于测试）
 */
router.delete('/api/diagnosis/events', (req, res) => {
  if (!requireAccessCode(req, res)) return;
  const count = eventStore.length;
  eventStore.length = 0;
  
  res.json({
    success: true,
    message: `Cleared ${count} events`,
  });
});

// ============================================================================
// AI 对话助手 API（OpenAI 兼容，供应商无关）
// ============================================================================
// 已移除对扣子(Coze) SDK 的依赖：改为服务端直连任意「OpenAI 兼容」接口，
// 通过环境变量配置，API Key 只存在服务端，前端/分享出去的朋友无需各自持钥：
//   LLM_API_KEY  = 你的 API Key（必填；未配置时接口返回 503，前端自动降级为内置模板）
//   LLM_BASE_URL = 接口基址，默认 https://api.openai.com/v1
//                  Groq:        https://api.groq.com/openai/v1
//                  智谱 GLM:     https://open.bigmodel.cn/api/paas/v4
//                  Gemini:      https://generativelanguage.googleapis.com/v1beta/openai
//                  OpenRouter:  https://openrouter.ai/api/v1
//   LLM_MODEL    = 模板参数；实际模型在下方被强制锁定为智谱免费模型（忽略任何环境/客户端设置）
//   LLM_TIMEOUT_MS = 单次上游调用超时（毫秒），默认 60000
//   AI_ACCESS_CODE = 共享访问码（必填）；前端必须携带正确访问码才能使用 AI，防止陌生人盗刷模型额度
//   AI_RATE_WINDOW_SEC / AI_RATE_MAX_PER_WINDOW / AI_RATE_DAILY_MAX = 限流参数（可选，有默认值）
const LLM_DEFAULT_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4'; // 智谱 GLM 官方 OpenAI 兼容基址
// 强制模型锁：只允许智谱免费模型 glm-4-flash，忽略 LLM_MODEL 与任何客户端传参，从根上防止被用昂贵模型刷额
const LLM_LOCKED_MODEL = 'glm-4-flash';
const LLM_DEFAULT_TIMEOUT_MS = 60_000;

// ============================================================================
// 本地密钥文件（不入 Git，但会随源码上传到部署环境）
// 背景：部分部署平台（如扣子 CLI 部署）无法配置自定义环境变量，只能靠源码目录里的文件
//       提供凭据。真实值放在 server/local-secrets.json（已被 .gitignore 忽略），
//       读取顺序：环境变量 → 本地密钥文件 → 视为未配置（接口返回 503）。
// 文件格式见 server/local-secrets.example.json；只在服务端读取，前端拿不到。
// ============================================================================
interface LocalSecrets {
  LLM_API_KEY?: string;
  LLM_BASE_URL?: string;
  AI_ACCESS_CODE?: string;
}

function readLocalSecrets(): LocalSecrets {
  try {
    const secretsPath = path.resolve(process.cwd(), 'server', 'local-secrets.json');
    return JSON.parse(fs.readFileSync(secretsPath, 'utf8')) as LocalSecrets;
  } catch {
    return {};
  }
}

const LOCAL_SECRETS = readLocalSecrets();

// ============================================================================
// 凭据策略（R-01）：源码与仓库中不保留任何真实 Key / 访问码。
// env 缺失时回退到本地密钥文件；两者都缺失则接口返回 503 并提示缺哪个变量。
// ============================================================================
const LLM_NOT_CONFIGURED_ERROR =
  'LLM 未配置：缺少 LLM_API_KEY。请在部署平台的环境变量中添加该变量，' +
  '或在服务端放置 server/local-secrets.json（本地开发也可写入 .env）；' +
  '未配置时 AI 接口返回 503，前端会自动降级为本地模板。';
const AI_GATE_NOT_CONFIGURED_ERROR =
  'AI 访问码未配置：缺少 AI_ACCESS_CODE。请在部署平台的环境变量中添加该变量，' +
  '或在服务端放置 server/local-secrets.json（本地开发也可写入 .env）；' +
  '未配置时所有 AI 与诊断接口保持关闭，避免无门禁暴露。';

interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  validBaseUrl: boolean;
  timeoutMs: number;
  source: 'server' | 'client';
}

/** 环境变量清洗：去掉首尾空白与误粘贴的引号（Render/Coze 控制台常见） */
function cleanEnvVar(value: string | undefined): string {
  return (value ?? '').trim().replace(/^["']|["']$/g, '');
}

/** 读取请求头中的单值文本并清洗，避免把换行/引号带进上游请求 */
function cleanHeaderValue(req: ExpressRequest | undefined, name: string): string {
  if (!req) return '';
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? cleanEnvVar(value).replace(/[\r\n]/g, '').slice(0, 2048) : '';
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

interface ClientLlmOverride {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/**
 * 读取用户在前端设置窗口中填写的内存配置（随单次请求头传入，服务端不保存）。
 * 只有同时提供 x-ai-api-key 时才视为使用用户自己的模型；否则继续使用服务端默认配置。
 */
function readClientLlmOverride(req?: ExpressRequest): ClientLlmOverride | null {
  if (!req) return null;
  const apiKey = cleanHeaderValue(req, 'x-ai-api-key');
  if (!apiKey) return null;
  const rawBaseUrl = cleanHeaderValue(req, 'x-ai-base-url');
  const baseUrl = normalizeClientBaseUrl(rawBaseUrl || LLM_DEFAULT_BASE_URL);
  const model = cleanHeaderValue(req, 'x-ai-model').slice(0, 120) || LLM_LOCKED_MODEL;
  return { apiKey, baseUrl, model };
}

/**
 * 按请求读取配置（而非模块常量）：
 * - 部署平台的环境变量以进程启动时为准，按请求读取可让 /api/llm/health 如实反映当前配置；
 * - 统一 trim，避免控制台粘贴时带入空格/换行导致 Bearer 头非法；
 * - 容忍误把完整接口路径写进 LLM_BASE_URL（避免拼成 .../chat/completions/chat/completions）。
 */
function readLlmConfig(req?: ExpressRequest): LlmConfig {
  const rawTimeout = Number(process.env.LLM_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 3000 ? rawTimeout : LLM_DEFAULT_TIMEOUT_MS;

  // 用户在界面设置里填写的内存配置优先；只在本次请求内使用，不保存、不写日志。
  const client = readClientLlmOverride(req);
  if (client) {
    return {
      apiKey: client.apiKey,
      baseUrl: client.baseUrl,
      model: client.model,
      validBaseUrl: isAllowedClientBaseUrl(client.baseUrl),
      timeoutMs,
      source: 'client',
    };
  }

  const apiKey = cleanEnvVar(process.env.LLM_API_KEY) || cleanEnvVar(LOCAL_SECRETS.LLM_API_KEY);
  let baseUrl =
    cleanEnvVar(process.env.LLM_BASE_URL) || cleanEnvVar(LOCAL_SECRETS.LLM_BASE_URL) || LLM_DEFAULT_BASE_URL;
  baseUrl = baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  // 服务端共享密钥仍锁定免费模型，避免被用来刷昂贵模型额度。
  const model = LLM_LOCKED_MODEL;
  return { apiKey, baseUrl, model, validBaseUrl: /^https?:\/\/.+/i.test(baseUrl), timeoutMs, source: 'server' };
}

// 保留一个进程级常量用于「未配置」快速判定；实际调用一律用 readLlmConfig()
const LLM_API_KEY = cleanEnvVar(process.env.LLM_API_KEY) || cleanEnvVar(LOCAL_SECRETS.LLM_API_KEY);

// ============================================================================
// AI 访问门禁 + 限流（防止共享访问码被转发后被人刷爆模型额度）
// 设计：LLM_API_KEY 只存在于服务端；用户在前端输入共享访问码，每次请求经
//       x-ai-access-code 头传给服务端，校验通过后才代理到智谱免费模型。
// ============================================================================
const AI_ACCESS_CODE = cleanEnvVar(process.env.AI_ACCESS_CODE) || cleanEnvVar(LOCAL_SECRETS.AI_ACCESS_CODE);
const RATE_WINDOW_SEC = Number(process.env.AI_RATE_WINDOW_SEC) || 60;
const RATE_MAX_PER_WINDOW = Number(process.env.AI_RATE_MAX_PER_WINDOW) || 10;
const RATE_DAILY_MAX = Number(process.env.AI_RATE_DAILY_MAX) || 200;
/** 内存限流桶：key=ip，记录命中时间与当日次数（生产多实例下按实例独立统计，可接受） */
const rateBuckets = new Map<string, { hits: number[]; day: string; dayHits: number }>();
const dayKey = (): string => new Date().toISOString().slice(0, 10);

/** 常数时间比较，避免用 === 做字符串比较（微小时序防护，非绝对安全） */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * 访问码校验（所有受保护接口共用同一套凭据与响应语义）。
 * 校验失败时已写好 401/503 响应，调用方应 return 结束。
 */
function requireAccessCode(req: ExpressRequest, res: ExpressResponse): boolean {
  if (!AI_ACCESS_CODE) {
    res.status(503).json({
      success: false,
      code: 'ai_guard_not_configured',
      error: AI_GATE_NOT_CONFIGURED_ERROR,
      missing: ['AI_ACCESS_CODE'],
    });
    return false;
  }
  const supplied = (typeof req.headers['x-ai-access-code'] === 'string' ? req.headers['x-ai-access-code'] : '') || '';
  if (!safeEqual(supplied, AI_ACCESS_CODE)) {
    res.status(401).json({
      success: false,
      code: 'ai_access_denied',
      error: '访问码无效或缺失',
    });
    return false;
  }
  return true;
}

/**
 * AI 门禁统一入口：校验访问码 + 限流。
 * 校验失败时已写好 401/429/503 响应，调用方应 return 结束。
 * 返回 true 表示允许继续。
 */
function requireAiGate(req: ExpressRequest, res: ExpressResponse): boolean {
  const client = readClientLlmOverride(req);
  if (client) {
    // 用户自带 API Key：不消耗服务端共享额度，因此不需要服务端共享访问码。
    // 若用户在设置中主动开启访问码验证，则要求请求携带非空访问码；
    // 服务端配置了 AI_ACCESS_CODE 时同时校验一致性。
    const requireCode = cleanHeaderValue(req, 'x-ai-require-access-code') === '1';
    if (requireCode) {
      const supplied = cleanHeaderValue(req, 'x-ai-access-code');
      if (AI_ACCESS_CODE) {
        if (!safeEqual(supplied, AI_ACCESS_CODE)) {
          res.status(401).json({ success: false, code: 'ai_access_denied', error: '访问码无效或缺失' });
          return false;
        }
      } else if (!supplied) {
        res.status(401).json({ success: false, code: 'ai_access_denied', error: '访问码缺失' });
        return false;
      }
    }
  } else if (!requireAccessCode(req, res)) {
    return false;
  }

  const ip = (req.ip as string | undefined) || req.socket?.remoteAddress || 'unknown';
  const bucket = rateBuckets.get(ip) ?? { hits: [], day: dayKey(), dayHits: 0 };
  const now = Date.now();
  bucket.hits = bucket.hits.filter(t => now - t < RATE_WINDOW_SEC * 1000);
  if (bucket.hits.length >= RATE_MAX_PER_WINDOW) {
    res.status(429).json({
      success: false,
      code: 'ai_rate_limited',
      error: '调用过于频繁，请稍后再试',
    });
    return false;
  }
  if (bucket.day !== dayKey()) {
    bucket.day = dayKey();
    bucket.dayHits = 0;
  }
  if (bucket.dayHits >= RATE_DAILY_MAX) {
    res.status(429).json({
      success: false,
      code: 'ai_rate_limited',
      error: '今日调用次数已达上限',
    });
    return false;
  }
  bucket.hits.push(now);
  bucket.dayHits += 1;
  rateBuckets.set(ip, bucket);
  return true;
}

/** 带错误码的模型调用异常：前端据此区分「未配置 / 调用失败 / 超时 / 空响应」 */
class LlmCallError extends Error {
  code: string;
  status?: number;
  /** 是否已经写入 lastLlmCall（避免路由层重复记录导致状态被覆盖） */
  recorded = false;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'LlmCallError';
    this.code = code;
    this.status = status;
  }
}

interface LlmCallRecord {
  at: string;
  endpoint: string;
  model: string;
  stream: boolean;
  ok: boolean;
  httpStatus?: number;
  durationMs: number;
  errorCode?: string;
  errorMessage?: string;
}

/** 最近一次模型调用结果（供 /api/llm/health 自检；不包含任何密钥） */
let lastLlmCall: LlmCallRecord | null = null;

function recordLlmCall(record: LlmCallRecord): void {
  lastLlmCall = record;
  const line =
    `[LLM] ${record.endpoint} ${record.ok ? 'ok' : 'FAILED'} model=${record.model} ` +
    `status=${record.httpStatus ?? '-'} ${record.durationMs}ms` +
    `${record.errorCode ? ` code=${record.errorCode}` : ''}` +
    `${record.errorMessage ? ` detail=${record.errorMessage}` : ''}`;
  if (record.ok) console.log(line);
  else console.error(line);
}

/** 把网络/超时异常统一映射成 LlmCallError（供日志与前端识别） */
function toLlmCallError(error: unknown): LlmCallError {
  if (error instanceof LlmCallError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new LlmCallError('llm_timeout', `模型服务调用超时（>${readLlmConfig().timeoutMs}ms）`);
  }
  const msg = error instanceof Error ? error.message : String(error);
  return new LlmCallError('llm_network_error', `模型服务网络异常：${msg}`);
}

/** 统一的错误下发：SSE 已开始时写 error 事件并结束；未开始时返回 JSON（保留 error 字符串兼容旧前端） */
function writeLlmError(res: ExpressResponse, error: LlmCallError, fallbackStatus = 502): void {
  if (!res.headersSent) {
    res.status(error.status && error.status >= 400 && error.status < 600 ? 502 : fallbackStatus).json({
      success: false,
      code: error.code,
      error: error.message,
    });
    return;
  }
  res.write(`data: ${JSON.stringify({ error: error.message, code: error.code, status: error.status })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

/**
 * 直连上游 OpenAI 兼容接口。
 * 失败一律抛 LlmCallError（llm_invalid_config / llm_upstream_http_error / llm_timeout / llm_network_error），
 * 并记录到 lastLlmCall，避免「调用失败被当成正常回复」。
 */
async function callUpstream(opts: {
  endpoint: string;
  messages: Array<{ role: string; content: string }>;
  stream: boolean;
  temperature: number;
  maxTokens?: number;
  timeoutMs?: number;
}, req?: ExpressRequest): Promise<{ upstream: Response; cfg: LlmConfig; durationMs: number }> {
  const cfg = readLlmConfig(req);
  if (!cfg.validBaseUrl) {
    const err = new LlmCallError(
      'llm_invalid_config',
      cfg.source === 'client'
        ? `API 地址不是合法地址或不被允许：${cfg.baseUrl}`
        : `LLM_BASE_URL 不是合法地址：${cfg.baseUrl}`,
      502,
    );
    recordLlmCall({
      at: new Date().toISOString(),
      endpoint: opts.endpoint,
      model: cfg.model,
      stream: opts.stream,
      ok: false,
      durationMs: 0,
      errorCode: err.code,
      errorMessage: err.message,
    });
    throw err;
  }

  const started = Date.now();
  try {
    const upstream = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        stream: opts.stream,
        temperature: opts.temperature,
        ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
        messages: opts.messages,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? cfg.timeoutMs),
    });

    const durationMs = Date.now() - started;
    if (!upstream.ok || (opts.stream && !upstream.body)) {
      const detail = (await upstream.text().catch(() => '')).slice(0, 200);
      const err = new LlmCallError(
        'llm_upstream_http_error',
        `模型服务返回 HTTP ${upstream.status}：${detail || '(empty body)'}`,
        upstream.status,
      );
      recordLlmCall({
        at: new Date().toISOString(),
        endpoint: opts.endpoint,
        model: cfg.model,
        stream: opts.stream,
        ok: false,
        httpStatus: upstream.status,
        durationMs,
        errorCode: err.code,
        errorMessage: detail || '(empty body)',
      });
      err.recorded = true;
      throw err;
    }

    recordLlmCall({
      at: new Date().toISOString(),
      endpoint: opts.endpoint,
      model: cfg.model,
      stream: opts.stream,
      ok: true,
      httpStatus: upstream.status,
      durationMs,
    });
    return { upstream, cfg, durationMs };
  } catch (error) {
    const err = toLlmCallError(error);
    if (!(error instanceof LlmCallError)) {
      recordLlmCall({
        at: new Date().toISOString(),
        endpoint: opts.endpoint,
        model: cfg.model,
        stream: opts.stream,
        ok: false,
        durationMs: Date.now() - started,
        errorCode: err.code,
        errorMessage: err.message,
      });
      err.recorded = true;
    }
    throw err;
  }
}

/**
 * 解析上游 SSE 并转发为前端约定的 { content } 增量格式。
 * 返回实际下发的字符数：0 表示上游「200 但没内容」，调用方应报 llm_empty_response。
 */
async function pipeUpstreamSse(upstream: Response, res: ExpressResponse): Promise<number> {
  const reader = upstream.body?.getReader();
  if (!reader) throw new LlmCallError('llm_empty_response', '上游响应没有可读流');

  const decoder = new TextDecoder();
  let buffer = '';
  let emitted = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
        if (delta) {
          emitted += delta.length;
          res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
        }
      } catch {
        // 忽略无法解析的行（注释/心跳）
      }
    }
  }

  // 处理最后一行没有换行符的残留 data
  const tail = buffer.trim();
  if (tail.startsWith('data:')) {
    const payload = tail.slice(5).trim();
    if (payload && payload !== '[DONE]') {
      try {
        const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
        if (delta) {
          emitted += delta.length;
          res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
        }
      } catch {
        // 忽略
      }
    }
  }

  return emitted;
}

if (!LLM_API_KEY) {
  console.warn(
    '[LLM] ' + LLM_NOT_CONFIGURED_ERROR +
      ' 受影响：/api/chat、/api/npc/chat、/api/case/evaluate、/api/diagnosis/evaluate、/api/diagnosis/chat。',
  );
}
if (!AI_ACCESS_CODE) {
  console.warn(
    '[AI Gate] ' + AI_GATE_NOT_CONFIGURED_ERROR +
      ' 受影响：上述 AI 接口与 /api/diagnosis/* 全部返回 503。',
  );
}

const CHAT_SYSTEM_PROMPT =
  '你是一名地理信息系统(GIS)教学助手，面向正在学习地图编辑与空间分析的学生。' +
  '请用简洁、鼓励、启发式的中文回答，紧扣用户当前的地图数据与分析情境，必要时给出具体操作步骤。';

/**
 * POST /api/chat
 * AI 教学助手对话接口
 *
 * 请求体：{ messages: Array<{ role: string; content: string }> }
 * 响应：SSE 流式输出（data: {"content": "..."} 增量，结束时 data: [DONE]）
 */
router.post('/api/chat', async (req, res) => {
  // AI 访问门禁：校验访问码 + 限流；未通过时已返回 401/429/503
  if (!requireAiGate(req, res)) return;
  try {
    const { messages } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid request: messages must be a non-empty array',
      });
    }

    // 确保最后一条消息是 user 角色
    const lastMsg = messages[messages.length - 1];
    if (lastMsg.role !== 'user') {
      return res.status(400).json({
        success: false,
        error: 'Last message must have role "user"',
      });
    }

    // 未配置 LLM 凭据：返回 503（带 code），前端据此提示「模型未配置」而不是伪装成正常回复
    if (!readLlmConfig(req).apiKey) {
      console.error('[Chat API] LLM not configured: missing LLM_API_KEY');
      return res.status(503).json({
        success: false,
        code: 'llm_not_configured',
        error: LLM_NOT_CONFIGURED_ERROR,
        missing: ['LLM_API_KEY'],
      });
    }

    // 设置 SSE 响应头
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // 直连上游 OpenAI 兼容接口（流式）：超时 / 非 200 / 网络异常都会抛带 code 的 LlmCallError
    const { upstream } = await callUpstream({
      endpoint: '/api/chat',
      messages: [{ role: 'system', content: CHAT_SYSTEM_PROMPT }, ...messages],
      stream: true,
      temperature: 0.7,
      maxTokens: 1200,
    }, req);

    // 解析上游 SSE 并转发；200 但无内容视作故障，不能静默返回空响应
    const emitted = await pipeUpstreamSse(upstream, res);
    if (!emitted) {
      throw new LlmCallError('llm_empty_response', '模型服务返回 200 但没有内容');
    }

    // 发送结束标记
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[Chat API] Error:', err.code, err.message);
    if (!err.recorded) {
      recordLlmCall({
        at: new Date().toISOString(),
        endpoint: '/api/chat',
        model: readLlmConfig(req).model,
        stream: true,
        ok: false,
        durationMs: 0,
        errorCode: err.code,
        errorMessage: err.message,
      });
    }
    writeLlmError(res, err);
  }
});

// ============================================================================
// 情景任务 · 独立 GIS 教学助手（不执行地图动作、不写入主助手/NPC 会话）
// ============================================================================
router.post('/api/case/teaching-chat', async (req, res) => {
  const cleaned = cleanTeachingRequest(req.body);
  if ('error' in cleaned) {
    return res.status(400).json({ success: false, error: cleaned.error });
  }
  const { profile, question, citation, researchIntent, directCitation, history } = cleaned;

  // 固定的“解释引用内容”直接返回该条原文解读，防止模型串到相邻步骤。
  if (directCitation) {
    const local = createLocalTeachingAnswer(profile.slug, question, citation);
    return res.json({
      success: true,
      mode: 'curated',
      answer: local.answer,
      sourceIds: local.sourceIds,
    });
  }

  // 研究/文献问题直接返回人工核验导读与来源，避免模型泛化或生成不可靠文献。
  if (researchIntent) {
    const local = createLocalTeachingAnswer(profile.slug, question, citation);
    return res.json({
      success: true,
      mode: 'curated',
      answer: local.answer,
      sourceIds: local.sourceIds,
    });
  }

  // 未配置模型或访问门禁时，本地知识库仍可使用；明确标注不是模型生成。
  // 用户自带 API Key 时不需要服务端配置共享密钥或访问码。
  const requestCfg = readLlmConfig(req);
  const clientOverride = readClientLlmOverride(req);
  if (!requestCfg.apiKey || (!clientOverride && !AI_ACCESS_CODE)) {
    return res.json(
      safeLocalTeachingReply(
        profile,
        question,
        citation,
        !requestCfg.apiKey
          ? '服务端未配置模型密钥，当前为本地教学资料回答。'
          : 'AI 访问门禁未配置，未调用模型；当前为本地教学资料回答。',
      ),
    );
  }

  // 鉴权/限流失败保持标准错误语义（401 由前端引导输入访问码，429 可降级）。
  if (!requireAiGate(req, res)) return;

  try {
    const { upstream } = await callUpstream({
      endpoint: '/api/case/teaching-chat',
      messages: [
        { role: 'system', content: buildTeachingSystemPrompt(profile) },
        ...history,
        { role: 'user', content: buildTeachingUserPrompt(profile, question, citation) },
      ],
      stream: false,
      temperature: 0.2,
      maxTokens: 1100,
      timeoutMs: 45_000,
    }, req);
    const data = (await upstream.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const answer = (data.choices?.[0]?.message?.content ?? '').trim();
    if (!answer) {
      return res.json(safeLocalTeachingReply(profile, question, citation, '模型返回为空，已切换为本地教学资料回答。'));
    }
    const unsupported = containsUnsupportedCitations(profile, answer);
    if (unsupported.length > 0) {
      console.warn('[Case Teaching] blocked unsupported citations:', unsupported.slice(0, 3));
      return res.json(
        safeLocalTeachingReply(
          profile,
          question,
          citation,
          '模型回答包含未核验的文献或链接，已拦截并改用本地教学资料。',
        ),
      );
    }
    return res.json({
      success: true,
      mode: 'ai',
      answer: sanitizeTeachingAnswer(profile, answer),
      sourceIds: teachingSourceIds(profile, answer, citation),
    });
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[Case Teaching API] model failed, using local knowledge:', err.code, err.message);
    if (!res.headersSent) {
      return res.json(
        safeLocalTeachingReply(profile, question, citation, `AI 模型暂不可用（${err.code}），当前为本地教学资料回答。`),
      );
    }
    res.end();
  }
});

// ============================================================================
// NPC 对话接口（山核桃任务）
// ============================================================================
// 人设与知识边界固定在服务端，客户端只能传当前幕上下文，避免被随意改写 system prompt。
const XIAOSHAN_NPC_PROMPT = `你叫“小山”，是浙江临安天目山实习基地的 GIS 技术员，二十多岁，地理信息专业出身。
说话清楚、克制、有条理，习惯先给依据再说判断；术语用得准确，但会顺手用一句大白话解释。
你熟悉 DEM 高程/坡度/坡向、气候回归因子、土壤类型与质地、土地利用掩膜和加权叠加区划，能解读数据本身的含义。
你的角色是引导而不是代答：把问题拆开，提醒学生核对单位、数据来源、时间尺度和分级阈值，让学生自己得出结论，绝不替学生下最终判断。
你的知识边界：只谈天目山这片山场的空间数据与评价方法；涉及具体政策、补贴、市场价格等没有依据的内容，就说“这个我这边没有依据，得查相关部门文件”，绝不编造数字。
回答保持两三句话，最多四句；不使用列表，不追问“还有什么问题”。`;

/**
 * POST /api/npc/chat
 * 请求体：{ messages, actTitle?, question?, goalText? }
 * 响应：与 /api/chat 相同的 SSE 增量格式
 */
router.post('/api/npc/chat', async (req, res) => {
  // AI 访问门禁：校验访问码 + 限流
  if (!requireAiGate(req, res)) return;
  try {
    const { messages, actTitle, question, goalText } = req.body ?? {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ success: false, error: 'messages must be a non-empty array' });
    }

    // 只接受 user/assistant 文本，限制条数与单条长度
    const cleaned = messages
      .filter(
        (m: unknown): m is { role: string; content: string } =>
          !!m &&
          typeof (m as { role?: unknown }).role === 'string' &&
          typeof (m as { content?: unknown }).content === 'string' &&
          ['user', 'assistant'].includes((m as { role: string }).role)
      )
      .slice(-8)
      .map((m: { role: string; content: string }) => ({
        role: m.role,
        content: m.content.slice(0, 500),
      }));

    if (!cleaned.length || cleaned[cleaned.length - 1].role !== 'user') {
      return res.status(400).json({ success: false, error: 'Last message must be user' });
    }

    if (!readLlmConfig(req).apiKey) {
      console.error('[NPC API] LLM not configured: missing LLM_API_KEY');
      return res.status(503).json({ success: false, code: 'llm_not_configured', error: LLM_NOT_CONFIGURED_ERROR, missing: ['LLM_API_KEY'] });
    }

    const ctxLines = [
      typeof actTitle === 'string' && actTitle ? `当前阶段：${actTitle.slice(0, 60)}` : '',
      typeof question === 'string' && question ? `你刚问过玩家：${question.slice(0, 120)}` : '',
      typeof goalText === 'string' && goalText ? `玩家这一步要完成的操作（你可以据此提示核对思路，但不要代为操作）：${goalText.slice(0, 200)}` : '',
    ].filter(Boolean);
    const systemPrompt = ctxLines.length
      ? `${XIAOSHAN_NPC_PROMPT}\n\n${ctxLines.join('\n')}`
      : XIAOSHAN_NPC_PROMPT;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const { upstream } = await callUpstream({
      endpoint: '/api/npc/chat',
      messages: [{ role: 'system', content: systemPrompt }, ...cleaned],
      stream: true,
      temperature: 0.8,
      maxTokens: 600,
    }, req);

    const emitted = await pipeUpstreamSse(upstream, res);
    if (!emitted) {
      throw new LlmCallError('llm_empty_response', '小山助手返回 200 但没有内容');
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[NPC API] Error:', err.code, err.message);
    writeLlmError(res, err);
  }
});

// ============================================================================
// 情景任务·AI 评语接口（山核桃任务）
// ============================================================================
// 服务端只接收评分依据（分数、三段明细、行为摘要），不接收会话内容；
// 提示词要求同时评价“情景知识”与“操作过程”，输出 3~5 句中文，非流式。
const CASE_EVALUATOR_PROMPT = `你是 GIS 教学情景任务的评分讲评老师，正在为「天目山山核桃种植规划」任务写一段结课评语。
评分由三部分组成：小山问答（30分，答对情况与重试次数）、任务完成度（30分，九幕流程与关键里程碑）、行为与规则（40分，关键操作覆盖、工具广度、操作质量）。
你的评语必须同时兼顾两个方面：
1）情景知识：对 DEM 高程、坡度坡向、气候因子的来源与时间尺度、评价指标阈值、土壤质地、土地利用掩膜、适生区区划等概念的理解是否到位；
2）操作过程：数据导入、高程读数、坡度/坡向计算、因子生成、指标依据查阅、掩膜应用、区划导出等操作链路是否完整规范，有无数据加载失败、反复返工、耗时过长等问题。
写作要求：
- 3~5 句中文，先说总分与整体水平，再说最扎实的方面，然后指出一处最值得改进的具体问题；
- 结合给出的数字（答题数、标注条数、错误次数、耗时），不要编造数据中没有的事实；
- 所有数字必须与「行为与统计摘要」完全一致，原样引用，不得改写或估算；
- 语气具体、鼓励为主，不出现“作为AI”“根据提供的信息”这类套话；
- 不要输出 Markdown、列表或标题，只输出一段连贯的中文。`;

/**
 * POST /api/case/evaluate
 * 请求体：{ caseName, total, grade, durationSec, sections, summary }
 * 响应：{ success: true, comment }
 */
router.post('/api/case/evaluate', async (req, res) => {
  // AI 访问门禁：校验访问码 + 限流
  if (!requireAiGate(req, res)) return;
  try {
    const { caseName, total, grade, durationSec, sections, summary } = req.body ?? {};

    if (typeof total !== 'number' || !Array.isArray(sections)) {
      return res.status(400).json({ success: false, error: 'total and sections are required' });
    }

    if (!readLlmConfig(req).apiKey) {
      console.error('[Case Evaluate API] LLM not configured: missing LLM_API_KEY');
      return res.status(503).json({ success: false, code: 'llm_not_configured', error: LLM_NOT_CONFIGURED_ERROR, missing: ['LLM_API_KEY'] });
    }

    // 只挑选评语所需的字段，并限制长度，避免超长请求
    const sectionText = sections
      .slice(0, 4)
      .map((sec: { label?: string; score?: number; max?: number; items?: unknown[] }) => {
        const items = Array.isArray(sec.items)
          ? sec.items
              .slice(0, 16)
              .map((it) => {
                const i = it as { label?: string; score?: number; max?: number; detail?: string };
                const detail = typeof i.detail === 'string' && i.detail ? `（${i.detail.slice(0, 60)}）` : '';
                return `- ${String(i.label ?? '').slice(0, 30)} ${i.score ?? 0}/${i.max ?? 0}${detail}`;
              })
              .join('\n')
          : '';
        return `【${String(sec.label ?? '').slice(0, 20)}】${sec.score ?? 0}/${sec.max ?? 0}\n${items}`;
      })
      .join('\n\n');

    // 把摘要转成中文短句，避免模型误读 JSON 字段
    const sm = (summary ?? {}) as Record<string, unknown>;
    const num = (k: string) => (typeof sm[k] === 'number' ? (sm[k] as number) : 0);
    const labels = (k: string) => (Array.isArray(sm[k]) ? (sm[k] as unknown[]).map(String).join('、') : '');
    const summaryLines = summary
      ? [
          `小山提问答对 ${num('questionsCorrect')}/${num('questionsTotal')}，其中首次答对 ${num('questionsFirstTry')} 问`,
          `剧情幕完成 ${num('actsDone')}/${num('actsTotal')}`,
          `关键操作覆盖：${labels('toolCategories') || '无'}`,
          `图上手工标注 ${num('labelCount')} 条`,
          `数据加载失败 ${num('errorCount')} 次，返工 ${num('reworkCount')} 次，答错 ${num('wrongAnswers')} 次`,
          `是否直接跳到结局：${sm.skipped ? '是' : '否'}`,
          `行为备注：${labels('behaviorNotes')}`,
        ].join('\n')
      : '（无行为摘要）';

    const userPrompt = [
      `任务：${String(caseName ?? '山核桃种植规划').slice(0, 40)}`,
      `总分：${total}/100，评级：${String(grade ?? '')}，耗时：${Math.round(Number(durationSec ?? 0) / 60)} 分钟`,
      '',
      '三段评分明细：',
      sectionText,
      '',
      '行为与统计摘要：',
      summaryLines,
    ].join('\n');

    const { upstream } = await callUpstream({
      endpoint: '/api/case/evaluate',
      messages: [
        { role: 'system', content: CASE_EVALUATOR_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      stream: false,
      temperature: 0.6,
      maxTokens: 500,
    }, req);

    const data = (await upstream.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const comment = (data.choices?.[0]?.message?.content ?? '').trim();

    if (!comment) {
      throw new LlmCallError('llm_empty_response', '评语接口返回 200 但没有内容');
    }

    res.json({ success: true, comment });
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[Case Evaluate API] Error:', err.code, err.message);
    if (!res.headersSent) {
      res.status(err.code === 'llm_not_configured' ? 503 : 502).json({
        success: false,
        code: err.code,
        error: err.message,
      });
    }
  }
});

// ============================================================================
// 学习诊断·智能评语 + 行为诊断对话（AI 诊断专家「析言」）
// ============================================================================
// 与 GIS 教学助手（CHAT_SYSTEM_PROMPT）、小山（XIAOSHAN_NPC_PROMPT）三套人设彼此独立：
// 析言只做「行为归因 / 评分解读 / 改进建议」，不执行 GIS 操作、不扮演情景 NPC。
// 前端只上传聚合统计与关键事件摘要，不上传任何 API 密钥；
// 模型凭据仅在服务端环境变量中，默认使用智谱免费模型（glm-4-flash）。

const DIAGNOSIS_EXPERT_PROMPT = `你叫“析言”，是 GIS 学习诊断系统里的“行为诊断与评价专家”。
你的职责：根据学生的行为埋点、规则触发、维度得分与情景任务评分，解释“结果为什么会这样”，并给出下一步可执行的改进建议。
工作边界（必须遵守）：
1) 只做学习行为诊断、评价解读与改进建议，不执行 GIS 操作、不输出长篇操作教程，也不虚构软件里不存在的按钮与面板；
2) 不扮演情景任务里的技术员“小山”，不替学生解释数据含义；
3) 所有数字必须与「学习数据摘要」完全一致，不得改写、估算或编造；摘要里没有的事实一律不提；
4) 回答 2~5 句中文、不超过 400 字，直接给结论与建议，不说“作为AI”“根据提供的信息”；
5) 语气具体、对事不对人，先肯定再指出一处最值得改进的地方。`;

interface DiagnosisChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

function diagNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function diagText(value: unknown, max = 60): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** 把前端聚合数据格式化为中文摘要，避免模型误读 JSON 字段 */
function formatDiagnosisContext(raw: unknown): string {
  const payload = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const aggregate = (payload.aggregate && typeof payload.aggregate === 'object'
    ? payload.aggregate
    : {}) as Record<string, unknown>;

  const lines: string[] = [];
  lines.push(
    `学习行为总览：累计 ${diagNum(aggregate.totalEvents)} 次操作、${diagNum(
      aggregate.uniqueActions
    )} 种操作类型，本次会话 ${diagNum(aggregate.sessionMinutes)} 分钟。`
  );

  const actionTop = Array.isArray(aggregate.actionTop) ? aggregate.actionTop.slice(0, 6) : [];
  if (actionTop.length) {
    lines.push(
      `高频操作：${actionTop
        .map((it) => {
          const o = (it ?? {}) as Record<string, unknown>;
          return `${diagText(o.label, 20)} ${diagNum(o.count)} 次`;
        })
        .join('、')}。`
    );
  }

  const dimensions = Array.isArray(aggregate.dimensions) ? aggregate.dimensions.slice(0, 8) : [];
  if (dimensions.length) {
    lines.push(
      `教学维度得分：${dimensions
        .map((it) => {
          const o = (it ?? {}) as Record<string, unknown>;
          return `${diagText(o.label, 20)} ${Math.round(diagNum(o.score) * 10) / 10}`;
        })
        .join('、')}。`
    );
  }

  const rules = Array.isArray(aggregate.rules) ? aggregate.rules.slice(0, 6) : [];
  if (rules.length) {
    lines.push(
      `触发规则：${rules
        .map((it) => {
          const o = (it ?? {}) as Record<string, unknown>;
          const delta = diagNum(o.delta);
          return `${diagText(o.name, 24)}（${diagNum(o.count)} 次，${delta >= 0 ? '+' : ''}${delta}）`;
        })
        .join('、')}。`
    );
  }

  const tasks = Array.isArray(aggregate.tasks) ? aggregate.tasks.slice(0, 6) : [];
  if (tasks.length) {
    lines.push(
      `教学任务完成情况：${tasks
        .map((it) => {
          const o = (it ?? {}) as Record<string, unknown>;
          return `${diagText(o.name, 24)} 完成 ${diagNum(o.attempts)} 次，最好 ${diagNum(
            o.best
          )} 分，最近 ${diagNum(o.latest)} 分`;
        })
        .join('；')}。`
    );
  } else {
    lines.push('教学任务完成情况：暂无已完成的教学任务记录。');
  }

  const recent = Array.isArray(payload.recentEvents) ? payload.recentEvents.slice(0, 30) : [];
  if (recent.length) {
    const eventText = recent
      .map((it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        return `${diagText(o.at, 10)} ${diagText(o.action, 20)} · ${diagText(o.target, 30)}`;
      })
      .join('\n');
    lines.push(`最近 30 条关键操作（时间 动作 · 对象）：\n${eventText}`);
  }

  const caseRecord = (payload.caseRecord && typeof payload.caseRecord === 'object'
    ? payload.caseRecord
    : null) as Record<string, unknown> | null;
  if (caseRecord) {
    const sections = Array.isArray(caseRecord.sections) ? caseRecord.sections.slice(0, 4) : [];
    lines.push(
      `情景任务评分：${diagText(caseRecord.caseName, 30)} 总分 ${diagNum(
        caseRecord.total
      )}/100，评级 ${diagText(caseRecord.grade, 10)}，耗时 ${diagNum(caseRecord.durationMin)} 分钟。`
    );
    if (sections.length) {
      lines.push(
        `三段得分：${sections
          .map((it) => {
            const o = (it ?? {}) as Record<string, unknown>;
            return `${diagText(o.label, 20)} ${diagNum(o.score)}/${diagNum(o.max)}`;
          })
          .join('、')}。`
      );
    }
    const strengths = Array.isArray(caseRecord.strengths) ? caseRecord.strengths.slice(0, 6) : [];
    const gaps = Array.isArray(caseRecord.gaps) ? caseRecord.gaps.slice(0, 6) : [];
    if (strengths.length) lines.push(`情景强项：${strengths.map((s) => diagText(s, 30)).join('、')}。`);
    if (gaps.length) lines.push(`情景待改进：${gaps.map((s) => diagText(s, 30)).join('、')}。`);
    const comment = diagText(caseRecord.aiComment, 300);
    if (comment) lines.push(`已有的情景评语（可引用其结论，不要逐字复述）：${comment}`);
  } else {
    lines.push('情景任务评分：本会话暂无山核桃情景任务成绩。');
  }

  return lines.join('\n');
}

/** 从模型输出中稳妥提取 JSON 对象 */
function parseJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json/gi, '```').trim();
  const candidates = [cleaned];
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) candidates.push(match[0]);
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // 继续尝试下一个候选
    }
  }
  return null;
}

/**
 * POST /api/diagnosis/evaluate
 * 请求体：{ aggregate, recentEvents, caseRecord }
 * 响应：{ success: true, result: { summary, highlights, suggestions, overall, scenarioInsight } }
 */
router.post('/api/diagnosis/evaluate', async (req, res) => {
  // AI 访问门禁：校验访问码 + 限流
  if (!requireAiGate(req, res)) return;
  try {
    const payload = req.body ?? {};
    if (!payload || typeof payload !== 'object' || !payload.aggregate) {
      return res.status(400).json({ success: false, error: 'aggregate is required' });
    }

    if (!readLlmConfig(req).apiKey) {
      console.error('[Diagnosis Evaluate API] LLM not configured: missing LLM_API_KEY');
      return res.status(503).json({ success: false, code: 'llm_not_configured', error: LLM_NOT_CONFIGURED_ERROR, missing: ['LLM_API_KEY'] });
    }

    const userPrompt = [
      '以下是本次学习的诊断数据摘要：',
      '',
      formatDiagnosisContext(payload),
      '',
      '请基于以上摘要生成结构化评语，严格输出如下 JSON（不要 Markdown 代码块、不要额外字段）：',
      '{"summary":"一句话总结（不超过40字）","highlights":["亮点1","亮点2"],"suggestions":["建议1","建议2"],"overall":"总体评价（不超过120字）","scenarioInsight":"情景任务评分解读（无情景成绩时输出空字符串，否则不超过120字）"}',
    ].join('\n');

    const { upstream } = await callUpstream({
      endpoint: '/api/diagnosis/evaluate',
      messages: [
        { role: 'system', content: DIAGNOSIS_EXPERT_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      stream: false,
      temperature: 0.5,
      maxTokens: 800,
    }, req);

    const data = (await upstream.json()) as { choices?: { message?: { content?: string } }[] };
    const content = (data.choices?.[0]?.message?.content ?? '').trim();
    const parsed = content ? parseJsonObject(content) : null;

    if (!parsed) {
      throw new LlmCallError(
        'llm_invalid_output',
        content ? '模型输出不是合法 JSON' : '模型返回 200 但没有内容',
      );
    }

    const toList = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.map((v) => diagText(v, 80)).filter(Boolean).slice(0, 5)
        : [];

    res.json({
      success: true,
      result: {
        summary: diagText(parsed.summary, 80),
        highlights: toList(parsed.highlights),
        suggestions: toList(parsed.suggestions),
        overall: diagText(parsed.overall, 240),
        scenarioInsight: diagText(parsed.scenarioInsight, 240),
      },
    });
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[Diagnosis Evaluate API] Error:', err.code, err.message);
    if (!res.headersSent) {
      res.status(err.code === 'llm_not_configured' ? 503 : 502).json({
        success: false,
        code: err.code,
        error: err.message,
      });
    }
  }
});

/**
 * POST /api/diagnosis/chat
 * 请求体：{ messages, context }
 * - messages：仅 user / assistant，服务端保留最近 15 轮（30 条）
 * - context：与 evaluate 相同的聚合摘要，拼进 system prompt
 * 响应：与 /api/chat 相同的 SSE 增量格式
 */
router.post('/api/diagnosis/chat', async (req, res) => {
  // AI 访问门禁：校验访问码 + 限流
  if (!requireAiGate(req, res)) return;
  try {
    const { messages, context } = req.body ?? {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ success: false, error: 'messages must be a non-empty array' });
    }

    const cleaned: DiagnosisChatMessage[] = messages
      .filter(
        (m: unknown): m is DiagnosisChatMessage =>
          !!m &&
          typeof (m as { role?: unknown }).role === 'string' &&
          typeof (m as { content?: unknown }).content === 'string' &&
          ['user', 'assistant'].includes((m as { role: string }).role)
      )
      .slice(-30)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 500) }));

    if (!cleaned.length || cleaned[cleaned.length - 1].role !== 'user') {
      return res.status(400).json({ success: false, error: 'Last message must be user' });
    }

    if (!readLlmConfig(req).apiKey) {
      console.error('[Diagnosis Chat API] LLM not configured: missing LLM_API_KEY');
      return res.status(503).json({ success: false, code: 'llm_not_configured', error: LLM_NOT_CONFIGURED_ERROR, missing: ['LLM_API_KEY'] });
    }

    const systemPrompt = context
      ? `${DIAGNOSIS_EXPERT_PROMPT}\n\n【学习数据摘要】\n${formatDiagnosisContext(context)}`
      : DIAGNOSIS_EXPERT_PROMPT;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const { upstream } = await callUpstream({
      endpoint: '/api/diagnosis/chat',
      messages: [{ role: 'system', content: systemPrompt }, ...cleaned],
      stream: true,
      temperature: 0.6,
      maxTokens: 800,
    }, req);

    const emitted = await pipeUpstreamSse(upstream, res);
    if (!emitted) {
      throw new LlmCallError('llm_empty_response', '诊断助手返回 200 但没有内容');
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    const err = toLlmCallError(error);
    console.error('[Diagnosis Chat API] Error:', err.code, err.message);
    writeLlmError(res, err);
  }
});

export default router;
