import {
  ADMIN_THEME_FOLLOW,
  loadSettings,
  normalizeAdminTheme,
  normalizeGithubTreeThemeUrl
} from '../utils/settings.js';
import {
  DEFAULT_SITE_TITLE,
  THEME_ASSET_CACHE_TTL_SECONDS,
  THEME_COMMIT_CACHE_TTL_SECONDS
} from '../utils/config.js';
import {
  parseCspOrigins,
  parseFrameAncestorOrigins,
  buildApiDomainsWithWs,
  buildCspHeader,
  buildBackgroundStyle,
  stripCspMeta,
  injectApiBase
} from '../utils/csp.js';
import { checkAuth } from '../middleware/auth.js';

const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const PREVIEW_COOKIE = 'cfsm_theme_preview';
const PREVIEW_ADMIN_COOKIE = 'cfsm_admin_theme_preview';
const PREVIEW_AUTH_COOKIE = 'cfsm_theme_preview_auth';

let filesCache = null;

async function loadFrontendFiles(env) {
  if (filesCache) return filesCache;

  try {
    const files = {};

    if (env.ASSETS) {
      try {
        const mainFiles = ['dashboard.html'];
        for (const filename of mainFiles) {
          try {
            const res = await env.ASSETS.fetch(new Request(`http://static/${filename}`));
            if (res.ok) {
              files[filename] = await res.text();
            }
          } catch (e) {
            // ignore missing asset binding files
          }
        }
      } catch (e) {
        console.log('[INFO] No ASSETS binding');
      }
    }

    filesCache = files;
    return filesCache;
  } catch (e) {
    console.error('[ERROR] Failed to load frontend files:', e);
    return {};
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function insertBeforeHeadClose(html, content) {
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${content}\n</head>`);
  }
  return `${content}\n${html}`;
}

function injectTitle(html, title) {
  const safeTitle = escapeHtml(title || DEFAULT_SITE_TITLE);
  if (/<title>.*?<\/title>/is.test(html)) {
    return html.replace(/<title>.*?<\/title>/is, `<title>${safeTitle}</title>`);
  }
  return insertBeforeHeadClose(html, `<title>${safeTitle}</title>`);
}

function injectFavicon(html, favicon) {
  const value = String(favicon || '').trim();
  if (!value) return html;

  const safeFavicon = escapeHtml(value);
  // iOS 添加到主屏幕只认 apple-touch-icon，且不支持 ico/svg，因此复用同一地址（应为 png）。
  const iconTag = `<link rel="icon" href="${safeFavicon}">`;
  const appleTouchIconTag = `<link rel="apple-touch-icon" href="${safeFavicon}">`;

  let hasIcon = false;
  let hasAppleTouchIcon = false;

  // 默认 index.html 自带 icon / apple-touch-icon 标签时就地替换；主题缺失对应标签时再补插到 </head> 前。
  let result = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const relMatch = tag.match(/(?:^|\s)rel\s*=\s*["']([^"']*)["']/i);
    if (!relMatch) return tag;

    const rel = relMatch[1].trim().toLowerCase().replace(/\s+/g, ' ');
    if (rel === 'icon' || rel === 'shortcut icon') {
      if (hasIcon) return '';
      hasIcon = true;
      return iconTag;
    }
    if (rel === 'apple-touch-icon' || rel === 'apple-touch-icon-precomposed') {
      if (hasAppleTouchIcon) return '';
      hasAppleTouchIcon = true;
      return appleTouchIconTag;
    }
    return tag;
  });

  const missing = [];
  if (!hasIcon) missing.push(iconTag);
  if (!hasAppleTouchIcon) missing.push(appleTouchIconTag);
  return missing.length ? insertBeforeHeadClose(result, missing.join('\n')) : result;
}

function getEnvApiBases(env) {
  return parseCspOrigins(env?.API_BASE || '');
}

function injectAppearanceSettings(html, settings, env = {}, { isAdmin = false } = {}) {
  let modifiedHtml = stripCspMeta(html);

  modifiedHtml = injectTitle(modifiedHtml, settings.site_title || DEFAULT_SITE_TITLE);
  modifiedHtml = injectFavicon(modifiedHtml, settings.favicon);

  const envApiBases = getEnvApiBases(env);
  modifiedHtml = injectApiBase(modifiedHtml, envApiBases);

  const cspStatic = settings.csp_static || '';
  const cspApi = settings.csp_api || '';
  const staticDomains = parseCspOrigins(cspStatic);
  const rawApiDomains = [
    ...envApiBases,
    ...parseCspOrigins(cspApi)
  ];
  const apiDomains = buildApiDomainsWithWs(rawApiDomains);
  const frameAncestors = parseFrameAncestorOrigins(
    isAdmin ? settings.csp_admin_frame_ancestors : settings.csp_frame_ancestors
  );
  const csp = buildCspHeader({ staticDomains, apiDomains, frameAncestors });

  if (settings.custom_head) {
    modifiedHtml = insertBeforeHeadClose(modifiedHtml, settings.custom_head);
  }

  if (settings.custom_script) {
    if (/<\/body>/i.test(modifiedHtml)) {
      modifiedHtml = modifiedHtml.replace(/<\/body>/i, `<script>${settings.custom_script}</script>\n</body>`);
    } else {
      modifiedHtml += `\n<script>${settings.custom_script}</script>`;
    }
  }

  if (settings.custom_bg || settings.custom_bg_mobile) {
    modifiedHtml = insertBeforeHeadClose(modifiedHtml, buildBackgroundStyle(settings.custom_bg, settings.custom_bg_mobile));
  }

  return {
    html: modifiedHtml,
    csp,
    allowFraming: frameAncestors.length > 0
  };
}

function getContentType(path) {
  const cleanPath = String(path || '').split('?')[0].toLowerCase();
  if (cleanPath.endsWith('.html')) return 'text/html;charset=UTF-8';
  if (cleanPath.endsWith('.js') || cleanPath.endsWith('.mjs')) return 'application/javascript;charset=UTF-8';
  if (cleanPath.endsWith('.css')) return 'text/css;charset=UTF-8';
  if (cleanPath.endsWith('.json')) return 'application/json;charset=UTF-8';
  if (cleanPath.endsWith('.svg')) return 'image/svg+xml';
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.webp') || cleanPath.endsWith('.webpg')) return 'image/webp';
  if (cleanPath.endsWith('.gif')) return 'image/gif';
  if (cleanPath.endsWith('.ico')) return 'image/x-icon';
  if (cleanPath.endsWith('.avif')) return 'image/avif';
  if (cleanPath.endsWith('.woff')) return 'font/woff';
  if (cleanPath.endsWith('.woff2')) return 'font/woff2';
  if (cleanPath.endsWith('.ttf')) return 'font/ttf';
  if (cleanPath.endsWith('.otf')) return 'font/otf';
  if (cleanPath.endsWith('.map')) return 'application/json;charset=UTF-8';
  return 'application/octet-stream';
}

function normalizeThemeUrl(value) {
  return normalizeGithubTreeThemeUrl(value);
}

export function resolveConfiguredAdminThemeUrl(settings = {}) {
  const adminTheme = normalizeAdminTheme(settings?.admin_theme);
  if (adminTheme === 'builtin') {
    return { themeUrl: '', requireAdminHtml: false };
  }
  if (adminTheme === ADMIN_THEME_FOLLOW) {
    return {
      themeUrl: normalizeThemeUrl(settings?.theme_url),
      requireAdminHtml: true
    };
  }
  return {
    themeUrl: normalizeThemeUrl(adminTheme),
    requireAdminHtml: false
  };
}

export function resolveConfiguredAdminThemeMode(settings = {}) {
  const resolved = resolveConfiguredAdminThemeUrl(settings);
  return resolved.themeUrl ? 'third_party' : 'builtin';
}

function parseThemeUrl(themeUrl) {
  const normalized = normalizeThemeUrl(themeUrl);
  if (!normalized) return null;

  const url = new URL(normalized);
  const parts = url.pathname.split('/').filter(Boolean);
  const owner = parts[0];
  const repo = parts[1];
  const ref = parts[3];
  const themePathParts = parts.slice(4);
  const encodedThemePath = [owner, repo, ref, ...themePathParts]
    .map(part => encodeURIComponent(part))
    .join('/');

  return {
    themeUrl: normalized,
    ref,
    rawBase: `https://raw.githubusercontent.com/${encodedThemePath}`,
    cacheBase: `https://cfsm-theme-cache.local/${encodedThemePath}`
  };
}

function isCommitRef(ref) {
  return /^[a-f0-9]{40}$/i.test(ref);
}

function getThemeWorkerCacheTtl(parsedTheme) {
  return isCommitRef(parsedTheme.ref) ? THEME_COMMIT_CACHE_TTL_SECONDS : THEME_ASSET_CACHE_TTL_SECONDS;
}

function getThemeAssetBrowserCacheControl(parsedTheme) {
  if (isCommitRef(parsedTheme.ref)) {
    return IMMUTABLE_ASSET_CACHE_CONTROL;
  }
  return `public, max-age=${THEME_ASSET_CACHE_TTL_SECONDS}`;
}

function getCookie(request, name) {
  const cookie = request.headers.get('Cookie') || '';
  for (const part of cookie.split(';')) {
    const [key, ...valueParts] = part.trim().split('=');
    if (key === name) {
      return valueParts.join('=');
    }
  }
  return '';
}

function getPreviewThemeUrlFromCookie(request) {
  const value = getCookie(request, PREVIEW_COOKIE);
  if (!value) return '';
  try {
    return normalizeThemeUrl(decodeURIComponent(value));
  } catch (_) {
    return '';
  }
}

function getAdminPreviewThemeUrlFromCookie(request) {
  const value = getCookie(request, PREVIEW_ADMIN_COOKIE);
  if (!value) return '';
  try {
    return normalizeThemeUrl(decodeURIComponent(value));
  } catch (_) {
    return '';
  }
}

function buildPreviewCookie(request, themeUrl, cookieName = PREVIEW_COOKIE) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${encodeURIComponent(themeUrl)}; Max-Age=${THEME_ASSET_CACHE_TTL_SECONDS}; Path=/; SameSite=Lax${secure}`;
}

function buildClearPreviewCookie(request, cookieName = PREVIEW_COOKIE) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
}

async function checkPreviewAuth(request, env, settings) {
  if (await checkAuth(request, env, settings)) {
    return true;
  }

  const token = getCookie(request, PREVIEW_AUTH_COOKIE);
  if (!token) return false;

  try {
    const authRequest = {
      headers: {
        get: (key) => {
          if (String(key).toLowerCase() === 'authorization') {
            return `Bearer ${decodeURIComponent(token)}`;
          }
          return request.headers.get(key);
        }
      }
    };
    return await checkAuth(authRequest, env, settings);
  } catch (_) {
    return false;
  }
}

function getPreviewThemeUrlFromQuery(url) {
  if (!url.searchParams.has('theme_url')) return '';
  return normalizeThemeUrl(url.searchParams.get('theme_url'));
}

function getAdminPreviewThemeUrlFromQuery(url) {
  if (!url.searchParams.has('admin_theme_url')) return '';
  return normalizeThemeUrl(url.searchParams.get('admin_theme_url'));
}

function normalizeAssetPath(pathname, prefix = '/assets/') {
  if (!pathname.startsWith(prefix)) return '';
  const raw = pathname.slice(prefix.length);
  if (!raw) return '';

  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.includes('\\')) return '';
    const parts = decoded.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some(part => part === '.' || part === '..')) return '';
    return parts.map(part => encodeURIComponent(part)).join('/');
  } catch (_) {
    return '';
  }
}

function normalizeThemeAssetUrls(html, assetPrefix = '/assets/') {
  return html.replace(/\b(src|href)=(["'])\.?\/?assets\//gi, `$1=$2${assetPrefix}`);
}

function stripBrowserCacheHeaders(response) {
  const headers = new Headers(response.headers);
  headers.delete('Cache-Control');
  headers.delete('CDN-Cache-Control');
  headers.delete('Pragma');
  headers.delete('Expires');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function fetchWithCache(rawUrl, contentType, workerCacheUrl, workerCacheTtl = THEME_ASSET_CACHE_TTL_SECONDS) {
  const cacheKey = new Request(workerCacheUrl || rawUrl, { method: 'GET' });
  const cache = typeof caches !== 'undefined' ? caches.default : null;

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return stripBrowserCacheHeaders(cached);
    }
  }

  const originResponse = await fetch(rawUrl, {
    headers: { 'User-Agent': 'CFSM-Theme-Proxy' }
  });

  if (!originResponse.ok) {
    return new Response('Theme file not found', {
      status: originResponse.status,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', `public, max-age=${workerCacheTtl}`);
  headers.set('CDN-Cache-Control', `public, max-age=${workerCacheTtl}`);
  headers.set('X-Content-Type-Options', 'nosniff');

  const etag = originResponse.headers.get('ETag');
  if (etag) headers.set('ETag', etag);

  const response = new Response(originResponse.body, {
    status: 200,
    headers
  });

  if (cache) {
    await cache.put(cacheKey, response.clone()).catch(() => {});
  }

  return stripBrowserCacheHeaders(response);
}

async function serveThemeAsset(request, themeUrl, prefix = '/assets/') {
  const parsedTheme = parseThemeUrl(themeUrl);
  const url = new URL(request.url);
  const assetPath = normalizeAssetPath(url.pathname, prefix);

  if (!parsedTheme || !assetPath) {
    return new Response('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        'X-CFSM-Theme-Asset': '1'
      }
    });
  }

  const contentType = getContentType(assetPath);
  const response = await fetchWithCache(
    `${parsedTheme.rawBase}/assets/${assetPath}`,
    contentType,
    `${parsedTheme.cacheBase}/assets/${assetPath}`,
    getThemeWorkerCacheTtl(parsedTheme)
  );
  const headers = new Headers(response.headers);
  headers.set('X-CFSM-Theme-Asset', '1');
  if (response.ok) {
    headers.set('Cache-Control', getThemeAssetBrowserCacheControl(parsedTheme));
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function loadThemeIndex(themeUrl) {
  const parsedTheme = parseThemeUrl(themeUrl);
  if (!parsedTheme) return null;

  const response = await fetchWithCache(
    `${parsedTheme.rawBase}/index.html`,
    'text/html;charset=UTF-8',
    `${parsedTheme.cacheBase}/index.html`,
    getThemeWorkerCacheTtl(parsedTheme)
  );

  if (!response.ok) return null;
  return normalizeThemeAssetUrls(await response.text(), '/assets/');
}

async function loadAdminThemeHtml(themeUrl, { requireAdminHtml = true, assetPrefix = '/assets/' } = {}) {
  const parsedTheme = parseThemeUrl(themeUrl);
  if (!parsedTheme) return null;

  const ttl = getThemeWorkerCacheTtl(parsedTheme);
  const adminRes = await fetchWithCache(
    `${parsedTheme.rawBase}/admin.html`,
    'text/html;charset=UTF-8',
    `${parsedTheme.cacheBase}/admin.html`,
    ttl
  );
  if (adminRes.ok) {
    return normalizeThemeAssetUrls(await adminRes.text(), assetPrefix);
  }

  if (requireAdminHtml) {
    return null;
  }

  const indexRes = await fetchWithCache(
    `${parsedTheme.rawBase}/index.html`,
    'text/html;charset=UTF-8',
    `${parsedTheme.cacheBase}/index.html`,
    ttl
  );
  if (!indexRes.ok) return null;
  return normalizeThemeAssetUrls(await indexRes.text(), assetPrefix);
}

function buildHtmlResponse(
  html,
  settings,
  request,
  env = {},
  previewThemeUrl = '',
  previewAdminThemeUrl = '',
  { isAdmin = false } = {}
) {
  const rendered = injectAppearanceSettings(html, settings, env, { isAdmin });
  const headers = new Headers({
    'Content-Type': 'text/html;charset=UTF-8',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': rendered.csp
  });
  if (!rendered.allowFraming) {
    headers.set('X-Frame-Options', 'DENY');
  }

  if (previewThemeUrl) {
    headers.append('Set-Cookie', buildPreviewCookie(request, previewThemeUrl, PREVIEW_COOKIE));
  } else if (getPreviewThemeUrlFromCookie(request)) {
    headers.append('Set-Cookie', buildClearPreviewCookie(request, PREVIEW_COOKIE));
  }

  if (previewAdminThemeUrl) {
    headers.append('Set-Cookie', buildPreviewCookie(request, previewAdminThemeUrl, PREVIEW_ADMIN_COOKIE));
  } else if (getAdminPreviewThemeUrlFromCookie(request)) {
    headers.append('Set-Cookie', buildClearPreviewCookie(request, PREVIEW_ADMIN_COOKIE));
  }

  return new Response(rendered.html, { headers });
}

function buildThemeIndexErrorResponse() {
  return new Response('Theme index.html is unavailable', {
    status: 502,
    headers: {
      'Content-Type': 'text/plain;charset=UTF-8',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function buildPreviewUnauthorizedResponse(request, isAsset = false) {
  const headers = new Headers({
    'Content-Type': 'text/plain;charset=UTF-8',
    'X-Content-Type-Options': 'nosniff',
    'Set-Cookie': buildClearPreviewCookie(request)
  });

  if (isAsset) {
    headers.set('X-CFSM-Theme-Asset', '1');
  }

  return new Response('Theme preview requires admin login', {
    status: 401,
    headers
  });
}

function resolveThemeUrlForAsset(request, settings) {
  const url = new URL(request.url);
  const queryThemeUrl = getPreviewThemeUrlFromQuery(url);
  if (queryThemeUrl) {
    return { themeUrl: queryThemeUrl, preview: true };
  }

  const cookieThemeUrl = getPreviewThemeUrlFromCookie(request);
  if (cookieThemeUrl) {
    return { themeUrl: cookieThemeUrl, preview: true };
  }

  return {
    themeUrl: normalizeThemeUrl(settings?.theme_url),
    preview: false
  };
}

function resolveAdminThemeForAsset(request, settings) {
  const url = new URL(request.url);
  const queryAdminThemeUrl = getAdminPreviewThemeUrlFromQuery(url);
  if (queryAdminThemeUrl) {
    return { themeUrl: queryAdminThemeUrl, preview: true };
  }

  const cookieAdminThemeUrl = getAdminPreviewThemeUrlFromCookie(request);
  if (cookieAdminThemeUrl) {
    return { themeUrl: cookieAdminThemeUrl, preview: true };
  }

  const configured = resolveConfiguredAdminThemeUrl(settings);
  return {
    themeUrl: configured.themeUrl,
    preview: false
  };
}

function shouldUseBuiltinFrontend(path) {
  return path === '/admin' || path.startsWith('/admin/');
}

export async function serveFrontend(request, env, settings = null) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!settings) {
    settings = await loadSettings(env.DB);
  }

  if (request.method === 'GET' && path.startsWith('/admin/assets/')) {
    const resolvedAdmin = resolveAdminThemeForAsset(request, settings);
    if (!resolvedAdmin.themeUrl) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
      });
    }
    if (resolvedAdmin.preview && !await checkPreviewAuth(request, env, settings)) {
      return buildPreviewUnauthorizedResponse(request, true);
    }
    return serveThemeAsset(request, resolvedAdmin.themeUrl, '/admin/assets/');
  }

  if (request.method === 'GET' && path.startsWith('/assets/')) {
    const resolvedTheme = resolveThemeUrlForAsset(request, settings);
    if (!resolvedTheme.themeUrl) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
      });
    }
    if (resolvedTheme.preview && !await checkPreviewAuth(request, env, settings)) {
      return buildPreviewUnauthorizedResponse(request, true);
    }
    return serveThemeAsset(request, resolvedTheme.themeUrl, '/assets/');
  }

  const configuredThemeUrl = normalizeThemeUrl(settings.theme_url);

  if (shouldUseBuiltinFrontend(path)) {
    const isEmergencyBypass = url.searchParams.get('adminTheme') === 'builtin';
    if (!isEmergencyBypass) {
      const previewAdminThemeUrl = getAdminPreviewThemeUrlFromQuery(url);
      if (previewAdminThemeUrl && !await checkPreviewAuth(request, env, settings)) {
        return buildPreviewUnauthorizedResponse(request);
      }

      const configuredAdmin = resolveConfiguredAdminThemeUrl(settings);
      const effectiveAdminUrl = previewAdminThemeUrl || configuredAdmin.themeUrl;
      const requireAdminHtml = previewAdminThemeUrl ? false : configuredAdmin.requireAdminHtml;

      if (effectiveAdminUrl) {
        const sharesVisitorAssets = !previewAdminThemeUrl && effectiveAdminUrl === configuredThemeUrl;
        const assetPrefix = sharesVisitorAssets ? '/assets/' : '/admin/assets/';
        const adminHtml = await loadAdminThemeHtml(effectiveAdminUrl, {
          requireAdminHtml,
          assetPrefix
        });
        if (adminHtml) {
          return buildHtmlResponse(adminHtml, settings, request, env, '', previewAdminThemeUrl, { isAdmin: true });
        }
      }
    }

    const files = await loadFrontendFiles(env);
    const html = files['dashboard.html'];
    if (html) {
      return buildHtmlResponse(html, settings, request, env, '', '', { isAdmin: true });
    }
    return new Response('Frontend not available. Please build the frontend first with `npm run build:frontend`.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
    });
  }

  const previewThemeUrl = getPreviewThemeUrlFromQuery(url);
  const effectiveThemeUrl = previewThemeUrl || configuredThemeUrl;

  if (previewThemeUrl && !await checkPreviewAuth(request, env, settings)) {
    return buildPreviewUnauthorizedResponse(request);
  }

  if (effectiveThemeUrl) {
    const themeHtml = await loadThemeIndex(effectiveThemeUrl);
    if (themeHtml) {
      return buildHtmlResponse(themeHtml, settings, request, env, previewThemeUrl);
    }
    return buildThemeIndexErrorResponse();
  }

  const files = await loadFrontendFiles(env);
  const html = files['dashboard.html'];

  if (html) {
    return buildHtmlResponse(html, settings, request, env);
  }

  return new Response('Frontend not available. Please build the frontend first with `npm run build:frontend`.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' }
  });
}
