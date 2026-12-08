import { initDatabase, weeklyCleanup, getMetricsHistory, clearHistory } from './database/schema.js';
import { checkOfflineNodes, checkExpiringServers, checkResourceAlerts } from './services/notification.js';
import { updateDatabase } from './database/updateDatabase.js';
import { handleAdminAPI } from './handlers/admin.js';
import { handleApiV1Request } from './handlers/apiV1.js';
import { handleMcpIconRequest, handleMcpRequest } from './handlers/mcp.js';
import {
  applyMcpOAuthCors,
  createMcpOAuthOptionsResponse,
  handleOAuthRequest,
  isOAuthRoute
} from './handlers/oauth.js';
import { resolveConfiguredAdminThemeMode, serveFrontend } from './handlers/frontend.js';
import { handleUpdate, handleWebSocketUpgrade, handleUpdateWebSocketUpgrade } from './handlers/update.js';
import { handleServerAPI, handleServersAPI } from './handlers/dashboard.js';
import { handleTheme } from './handlers/theme.js';
import { isValidThemeOptions, loadSettings, loadSiteSettings, loadAppearanceOptions, normalizeAdminTheme, normalizeFrontendWsTimeoutMinutes, normalizeLongHistoryPoints, saveThemeOptions, setDebug, debug } from './utils/settings.js';
import { omitNullLossProbeFields } from './handlers/dashboard.js';
import { checkAuth, hasAppPasswordAccess, simpleAuthResponse } from './middleware/auth.js';
import { getServerDetail, getMetricsHistoryCache, setMetricsHistoryCache, getCacheDuration } from './utils/cache.js';
import { AppError, createSuccessResponse, createUnauthorizedResponse, createBadRequestResponse, createNotFoundResponse, createErrorResponse } from './utils/errors.js';
import { verifyTurnstileToken } from './utils/common.js';
import { getCorsAllowedOrigins, createOptionsResponse, applyCors } from './utils/cors.js';
import { parseFrameAncestorOrigins } from './utils/csp.js';
import { getRemoteVersion } from './utils/version.js';
import {
  HISTORY_ALL_QUERY_COLUMNS
} from './utils/historyFields.js';
import {
  CURRENT_VERSION,
  DASHBOARD_LATENCY_WINDOW_HOURS,
  DASHBOARD_LATENCY_WINDOW_POINTS
} from './utils/config.js';
// Durable Objects: 实时指标广播
// 显式 import + extends，确保 wrangler 静态分析器能在入口文件直接识别此 DO 类
import { MetricsBroadcaster as _MetricsBroadcaster }
  from './durable/MetricsBroadcaster.js';

export class MetricsBroadcaster extends _MetricsBroadcaster {}

function cleanThemeAssetResponse(response) {
  const headers = new Headers(response.headers);
  headers.delete('X-CFSM-Theme-Asset');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function getEncryptionKey(env, sys) {
  let secret = (sys && sys.jwt_secret) || env.TURNSTILE_SECRET_KEY || env.API_SECRET || 'default_secret_key_for_turnstile_encryption';
  secret += '_turnstile';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(hash).slice(0, 32),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
  return keyMaterial;
}

async function encryptTurnstileData(data, env, sys) {
  const key = await getEncryptionKey(env, sys);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const encodedData = encoder.encode(JSON.stringify(data));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv },
    key,
    encodedData
  );
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return btoa(String.fromCharCode(...combined));
}

async function decryptTurnstileData(encoded, env, sys) {
  try {
    const key = await getEncryptionKey(env, sys);
    const decoded = new Uint8Array(atob(encoded).split('').map(c => c.charCodeAt(0)));
    const iv = decoded.slice(0, 12);
    const ciphertext = decoded.slice(12);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      ciphertext
    );
    const encoder = new TextDecoder();
    return JSON.parse(encoder.decode(decrypted));
  } catch (e) {
    debug('Cookie decryption error:', e);
    return null;
  }
}

async function isTurnstileVerified(request, env, sys) {
  const verifiedHeader = request.headers.get('X-Turnstile-Verified');
  
  if (!verifiedHeader) return false;
  
  try {
    const decrypted = await decryptTurnstileData(verifiedHeader, env, sys);
    return decrypted && decrypted.expires && Date.now() < decrypted.expires * 1000;
  } catch {
    return false;
  }
}

async function fetchHistoryData(env, request, id, hours, columns, sys = null) {
  if (!id) return createBadRequestResponse('Missing ID');

  const ALLOWED_HOURS = [0.167, 0.5, 1, 6, 12, 24, 48, 96, 168];
  if (!ALLOWED_HOURS.includes(hours)) {
    return createBadRequestResponse('Invalid hours parameter');
  }
  
  if (!sys) {
    sys = await loadSiteSettings(env.DB);
  }
  const isLoggedIn = await checkAuth(request, env, sys);
  // App 口令与登录态等价，只放宽只读范围：私有站点、隐藏服务器与超过 24 小时的历史。
  const canViewPrivate = isLoggedIn || hasAppPasswordAccess(request, sys);
  
  if (sys.is_public !== 'true' && !canViewPrivate) {
    return simpleAuthResponse();
  }
  
  if (hours > 24 && !canViewPrivate) {
    return createUnauthorizedResponse();
  }
  
  const server = await getServerDetail(env.DB, id, canViewPrivate);
  if (!server) return createNotFoundResponse();
  
  // 最多查询7天数据
  const clampedHours = Math.min(hours, 168);
  const cacheDuration = getCacheDuration(clampedHours);
  const longHistoryPoints = clampedHours > 1
    ? Number(normalizeLongHistoryPoints(sys.long_history_points))
    : null;

  const cached = getMetricsHistoryCache(id, clampedHours, columns, longHistoryPoints);
  if (cached && Date.now() - cached.timestamp < cacheDuration) {
    const cachedData = Array.isArray(cached.data)
      ? cached.data.map(omitNullLossProbeFields)
      : cached.data;
    return createSuccessResponse(cachedData, { 'X-Cache': 'HIT' });
  }
  
  let data;
  try {
    data = await getMetricsHistory(
      env.DB,
      id,
      clampedHours,
      columns,
      server,
      longHistoryPoints
    );
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    if (/invalid history partition id/i.test(message)) {
      debug('[History] 服务器未分配历史分区，无法按主键范围查询:', message);
      return new Response(JSON.stringify({
        message: 'historyPartitionNotAssigned'
      }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (/no such column/i.test(message)) {
      debug('[History] 数据库字段缺失，可能尚未升级数据库:', message);
      return new Response(JSON.stringify({
        message: 'databaseUpgradeRequired'
      }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw e;
  }
  
  const sanitizedData = Array.isArray(data)
    ? data.map(omitNullLossProbeFields)
    : data;
  setMetricsHistoryCache(id, clampedHours, columns, sanitizedData, longHistoryPoints);
  
  return createSuccessResponse(sanitizedData, { 'X-Cache': 'MISS' });
}

export default {
  async fetch(request, env, ctx) {
    setDebug(env.DEBUG);

    const url = new URL(request.url);
    const method = request.method;
    const path = url.pathname;

    const corsAllowedOrigins = getCorsAllowedOrigins(env);
    
    if (!env.API_SECRET || env.API_SECRET.length === 0) {
      const response = createBadRequestResponse('API_SECRET is required');
      return applyCors(response, request, corsAllowedOrigins);
    }
    
    if (method === 'OPTIONS') {
      if (isOAuthRoute(path) || path === '/mcp' || path === '/api/mcp') {
        return createMcpOAuthOptionsResponse(request);
      }
      return createOptionsResponse(request, corsAllowedOrigins);
    }

    if (path === '/mcp/icon.svg' || path === '/api/mcp/icon.svg') {
      return handleMcpIconRequest(request);
    }

    if (isOAuthRoute(path)) {
      return handleOAuthRequest(request, env, null);
    }

    if (method === 'GET' && path === '/admin/') {
      const target = new URL(request.url);
      const search = target.search;
      target.pathname = '/admin';
      target.search = '';
      // 与前端入口地址统一为 #/admin 形式；旧式 #admin 由前端归一化兼容
      target.hash = `/admin${search}`;
      return Response.redirect(target.toString(), 302);
    }

    if (method === 'GET' && (path.startsWith('/assets/') || path.startsWith('/admin/assets/'))) {
      try {
        const themeAssetResponse = await serveFrontend(request, env, await loadSettings(env.DB));
        if (themeAssetResponse.headers.get('X-CFSM-Theme-Asset') === '1') {
          return applyCors(cleanThemeAssetResponse(themeAssetResponse), request, corsAllowedOrigins);
        }
      } catch (e) {
      }
    }

    const bypassTurnstilePaths = [
      '/admin/api',
      '/api/ws',
      '/mcp',
      '/api/mcp',
    ];

    const isApiRequest = path.startsWith('/api/') || path.startsWith('/admin/api') || path === '/mcp';
    if (path === '/api/config' || path === '/api/theme_options' || path === '/clearHistory') {
      await initDatabase(env.DB);
    }

    // /api/config 在不带 X-Turnstile-Token 且不带 X-Turnstile-Verified 时仍然 bypass（用于初始化判断是否需要验证），
    // 带 token 或 verified header 时则走完整验证流程，以便复用 verified 字段返回验证结果
    const isTurnstileBypassed = (reqPath) => {
      if (bypassTurnstilePaths.includes(reqPath)) return true;
      if (reqPath === '/api/v1' || reqPath.startsWith('/api/v1/')) return true;
      if (reqPath === '/api/config' && !request.headers.get('X-Turnstile-Token') && !request.headers.get('X-Turnstile-Verified')) return true;
      return false;
    };

    let setTurnstileVerified = false;
    let sys = null;

    if (isApiRequest && !isTurnstileBypassed(path)) {
      sys = await loadSiteSettings(env.DB);
      const turnstileEnabled = sys.turnstile_enabled === 'true';
      const turnstileSecretKey = sys.turnstile_secret_key || '';
      
      // 全局 Turnstile 验证：仅 turnstile_enabled 开启时拦截所有 API 请求
      // turnstile_login_enabled 仅在登录时验证，不在此处拦截
      // 携带正确 App 访问口令的第三方客户端放行；登录处的 Turnstile 校验同样可由 App 口令绕过。
      if (turnstileEnabled && !hasAppPasswordAccess(request, sys)) {
        const hasValidCookie = await isTurnstileVerified(request, env, sys);
        
        if (!hasValidCookie) {
          const turnstileToken = request.headers.get('X-Turnstile-Token');
          const isVerified = await verifyTurnstileToken(turnstileToken, turnstileSecretKey);
          
          if (!isVerified) {
            const response = createErrorResponse(new AppError('Turnstile verification failed', 403));
            return applyCors(response, request, corsAllowedOrigins);
          }
          
          setTurnstileVerified = true;
        }
      }
    }

    async function ensureSiteSettings() {
      if (!sys) {
        sys = await loadSiteSettings(env.DB);
      }
      return sys;
    }

    async function ensureFullSettings() {
      sys = await loadSettings(env.DB);
      return sys;
    }

    if (path === '/mcp' || path === '/api/mcp') {
      const mcpResponse = await handleMcpRequest(request, env, sys, ctx);
      return applyMcpOAuthCors(applyCors(mcpResponse, request, corsAllowedOrigins));
    }

    if (path === '/api/v1' || path.startsWith('/api/v1/')) {
      const apiV1Response = await handleApiV1Request(request, env, sys, ctx);
      return applyCors(apiV1Response, request, corsAllowedOrigins);
    }

    const routes = [
      { method: 'POST', path: '/update', handler: () => handleUpdate(request, env, ctx) },
      { method: 'GET', path: '/update', handler: () => handleUpdateWebSocketUpgrade(request, env) },
      { method: 'GET', path: '/__do/health', handler: async () => {
        if (!env.METRICS_BROADCASTER) {
          return createSuccessResponse({ ok: false, reason: 'DO not bound' });
        }
        try {
          const id = env.METRICS_BROADCASTER.idFromName('global');
          const stub = env.METRICS_BROADCASTER.get(id);
          return await stub.fetch('http://internal/health');
        } catch (e) {
          return createSuccessResponse({ ok: false, reason: e.message });
        }
      }},
      { method: 'GET', path: '/api/config', handler: async () => {
        await ensureSiteSettings();
        const appearanceOptions = await loadAppearanceOptions(env.DB);
        const turnstileEnabled = sys.turnstile_enabled === 'true';
        const turnstileLoginEnabled = sys.turnstile_login_enabled === 'true';
        let verified = false;
        let turnstileVerified = null;

        if (turnstileEnabled) {
          verified = await isTurnstileVerified(request, env, sys);
          if (setTurnstileVerified) {
            verified = true;
            const expires = Math.floor(Date.now() / 1000) + 3600;
            const cookieData = { expires, verified: true, timestamp: Date.now() };
            turnstileVerified = await encryptTurnstileData(cookieData, env, sys);
          }
        }

        const isLoggedIn = await checkAuth(request, env, sys);
        const remoteVersion = isLoggedIn ? await getRemoteVersion() : null;

        const normalizedAdminTheme = normalizeAdminTheme(appearanceOptions.admin_theme);
        const adminThemeMode = resolveConfiguredAdminThemeMode({ ...sys, ...appearanceOptions });
        const publicAdminTheme = isLoggedIn
          ? normalizedAdminTheme
          : (['builtin', 'follow'].includes(normalizedAdminTheme) ? normalizedAdminTheme : 'external');

        return createSuccessResponse({
          version: CURRENT_VERSION,
          ...(isLoggedIn ? {
            last_workers_version: remoteVersion?.workers || null,
            last_agent_version: remoteVersion?.agent || null
          } : {}),
          is_public: sys.is_public === 'true',
          authorization: isLoggedIn,
          turnstile_enabled: turnstileEnabled,
          turnstile_login_enabled: turnstileEnabled || turnstileLoginEnabled,
          turnstile_site_key: sys.turnstile_site_key || '',
          custom_ct_name: sys.custom_ct_name || '电信',
          custom_cu_name: sys.custom_cu_name || '联通',
          custom_cm_name: sys.custom_cm_name || '移动',
          custom_bd_name: sys.custom_bd_name || 'BGP',
          node_1_name: sys.node_1_name || 'Node 1',
          node_2_name: sys.node_2_name || 'Node 2',
          node_3_name: sys.node_3_name || 'Node 3',
          node_4_name: sys.node_4_name || 'Node 4',
          site_title: appearanceOptions.site_title || '',
          display_mode: appearanceOptions.display_mode || 'bar',
          preferred_theme: appearanceOptions.preferred_theme || 'auto',
          default_language: appearanceOptions.default_language || 'auto',
          admin_theme: publicAdminTheme,
          admin_theme_mode: adminThemeMode,
          theme_options: appearanceOptions.theme_options || {},
          embed_allowed_origins: parseFrameAncestorOrigins(appearanceOptions.csp_frame_ancestors),
          admin_embed_allowed_origins: parseFrameAncestorOrigins(appearanceOptions.csp_admin_frame_ancestors),
          verified: verified,
          turnstile_verified: turnstileVerified,
          frontend_ws_timeout_minutes: Number(normalizeFrontendWsTimeoutMinutes(sys.frontend_ws_timeout_minutes)),
          long_history_points: Number(normalizeLongHistoryPoints(sys.long_history_points)),
          latency_window: {
            points: DASHBOARD_LATENCY_WINDOW_POINTS,
            hours: DASHBOARD_LATENCY_WINDOW_HOURS
          }
        });
      }},
      { method: 'GET', path: '/theme', handler: async () => {
        const themeResult = await handleTheme()
        if (!themeResult.ok) {
          return new Response(JSON.stringify({
            error: themeResult.error || 'themeStoreProxyFailed',
            code: 502,
            fallback: 'client'
          }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' }
          })
        }

        return createSuccessResponse(themeResult.themeStore, {
          'X-CFSM-Theme-Source': themeResult.cached ? 'cache' : 'raw'
        })
      }},
      { method: 'POST', path: '/api/theme_options', handler: async () => {
        await ensureSiteSettings();
        if (!await checkAuth(request, env, sys)) {
          return simpleAuthResponse();
        }

        let data;
        try {
          data = await request.json();
        } catch (_) {
          return createBadRequestResponse('invalidJson');
        }

        const themeOptions = data?.theme_options;
        if (!isValidThemeOptions(themeOptions)) {
          return createBadRequestResponse('invalidThemeOptionsFormat');
        }

        await saveThemeOptions(env.DB, themeOptions);
        sys.theme_options = themeOptions;
        return createSuccessResponse({
          success: true,
          theme_options: themeOptions,
          message: 'updateSuccess'
        });
      }},
      { method: 'GET', path: '/api/server', handler: async () => {
        await ensureSiteSettings();
        return handleServerAPI(request, env, sys);
      }},
      { method: 'GET', path: '/api/servers', handler: async () => {
        await ensureFullSettings();
        return handleServersAPI(request, env, sys);
      }},
      { method: 'GET', path: '/api/ws', handler: async () => handleWebSocketUpgrade(request, env) },

      { method: 'GET', path: '/api/history/all', handler: async () => {
        await ensureSiteSettings();
        const id = url.searchParams.get('id');
        const hours = parseFloat(url.searchParams.get('hours') || '24');
        const allColumns = HISTORY_ALL_QUERY_COLUMNS.join(', ');
        // 后续版本可以删掉region 字段，用于升级数据库提示
        return fetchHistoryData(env, request, id, hours, allColumns, sys);
      }},
      { method: 'POST', path: '/admin/api', handler: async () => {
        await ensureSiteSettings();
        return handleAdminAPI(request, env, sys, ensureFullSettings, ctx);
      }},
      { method: 'POST', path: '/updateDatabase', handler: async () => {
        await ensureSiteSettings();
        if (!await checkAuth(request, env, sys)) {
          return simpleAuthResponse();
        }
        const result = await updateDatabase(env.DB);
        return createSuccessResponse(result);
      }},
      { method: 'POST', path: '/clearHistory', handler: async () => {
        await ensureSiteSettings();
        if (!await checkAuth(request, env, sys)) {
          return simpleAuthResponse();
        }
        const result = await clearHistory(env.DB);
        return createSuccessResponse(result);
      }}
    ];

    for (const route of routes) {
      if (route.method === method && route.path === path) {
        const response = await route.handler();

        // WebSocket 升级响应直接原样返回，不能修改 response 对象
        if (response.status === 101) {
          return response;
        }

        if (setTurnstileVerified) {
          const finalHeaders = new Headers(response.headers);
          finalHeaders.set('Access-Control-Allow-Origin', request.headers.get('Origin') || '');
          finalHeaders.set('Access-Control-Allow-Credentials', 'true');
          finalHeaders.set('Vary', 'Origin');

          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: finalHeaders
          });
        }

        return applyCors(response, request, corsAllowedOrigins);
      }
    }

    const fullSettings = await loadSettings(env.DB);
    const frontendResponse = await serveFrontend(request, env, fullSettings);
    return applyCors(frontendResponse, request, corsAllowedOrigins);
  },

  async scheduled(event, env, ctx) {
    const cron = event.cron;
    debug(`[Cron] 定时任务触发: ${cron}`);

    const now = new Date();
    const day = now.getUTCDay();
    const hour = now.getUTCHours();
    const minute = now.getUTCMinutes();
    
    if (cron === '*/1 * * * *') {
      if (day === 0 && hour === 0 && minute < 5) {
        debug('[Cron] 每周日0:00-0:05表轮换期间，跳过离线节点检测');
      } else {
        // 两项检测共用本轮设置，避免偶数分钟再次强制刷新。
        const siteSettings = await loadSiteSettings(env.DB, {
          forceRefresh: !!env.METRICS_BROADCASTER && minute % 2 === 0
        });
        debug('[Cron] 开始执行离线节点检测');
        await checkOfflineNodes(env.DB, { siteSettings });
        debug('[Cron] 离线节点检测完成');
        debug('[Cron] 开始执行资源负载告警检测');
        await checkResourceAlerts(env, { siteSettings });
        debug('[Cron] 资源负载告警检测完成');
      }
    } else if (cron === '0 * * * *') {
      if (day === 0 && hour === 0) {
        debug('[Cron] 开始执行每周数据清理任务（表轮换）');
        await weeklyCleanup(env.DB);
        debug('[Cron] 每周数据清理任务完成');
      }
      debug('[Cron] 检查是否到达服务器到期检测时间');
      await checkExpiringServers(env.DB, { scheduled: true, now: now.getTime() });
    }else if(env.DEBUG == 1){
      if (cron === '0 0 * * 0') {
        debug('[Cron DEBUG] 开始执行每周数据清理任务（表轮换）');
        await weeklyCleanup(env.DB);
        debug('[Cron DEBUG] 每周数据清理任务完成');
      } else if (cron === '0 12 * * *') {
        debug('[Cron DEBUG] 开始执行服务器到期检测');
        await checkExpiringServers(env.DB);
        debug('[Cron DEBUG] 服务器到期检测完成');
      }
    }
  }
};
