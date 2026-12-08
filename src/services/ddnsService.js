// Cloudflare DNS Auto-Update (DDNS) Service
//
// Features:
//   - Automatically updates Cloudflare A / AAAA records when agent reports a changed public IP.
//   - Supports manual single-server or fleet-wide sync from Admin Settings, REST API v1, and MCP.
//   - Writes Cloudflare native record comments formatted to exact seconds in the configured timezone:
//       Auto:   #CFSM 自动修改,于[YYYY-MM-DD HH:mm:ss]
//       Manual: #CFSM 手动修改,于[YYYY-MM-DD HH:mm:ss]
//   - Auto-discovers Zone ID by domain suffix (cached per isolate) with optional explicit Zone ID override.
//   - Creates missing DNS records automatically via POST, updates existing ones via PUT.
//   - Cloudflare Free Plan safe: zero D1 reads on /update hot path (120s cache), 60s per-server cooldown.

import { loadSiteSettings, DEFAULT_NOTIFICATION_TIMEZONE } from '../utils/settings.js';
import { sendNotification } from './notification.js';
import { getLatestMetrics, getLatestMetricsForAllServers } from '../database/schema.js';
import { getAllServers } from '../utils/cache.js';
import {
  getServerDdnsConfig,
  loadCachedDdnsMap,
  normalizeDdnsDomain,
  parseDdnsDomains,
  recordAuditLog,
  updateServerDdnsSyncState
} from './harnessStorage.js';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const ZONE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AUTO_SYNC_COOLDOWN_MS = 60 * 1000;  // 60 seconds per server
const MAX_ZONE_CACHE_ENTRIES = 256;
const MAX_COOLDOWN_ENTRIES = 1024;

const zoneIdCache = new Map();       // `${tokenScope}:${domainSuffix}` -> { zoneId, name, expiresAt }
const autoSyncCooldowns = new Map(); // serverId -> lastAttemptMs

export function clearDdnsRuntimeCaches() {
  zoneIdCache.clear();
  autoSyncCooldowns.clear();
}

export function getDdnsRuntimeCacheStats() {
  return {
    zoneIdCacheSize: zoneIdCache.size,
    autoSyncCooldownsSize: autoSyncCooldowns.size
  };
}

function pruneZoneIdCache(now) {
  for (const [key, entry] of zoneIdCache) {
    if (!entry || entry.expiresAt <= now) {
      zoneIdCache.delete(key);
    }
  }
  while (zoneIdCache.size >= MAX_ZONE_CACHE_ENTRIES) {
    const oldestKey = zoneIdCache.keys().next().value;
    if (oldestKey === undefined) break;
    zoneIdCache.delete(oldestKey);
  }
}

function pruneAutoSyncCooldowns(now) {
  for (const [key, lastAttempt] of autoSyncCooldowns) {
    if ((now - lastAttempt) >= AUTO_SYNC_COOLDOWN_MS) {
      autoSyncCooldowns.delete(key);
    }
  }
  while (autoSyncCooldowns.size >= MAX_COOLDOWN_ENTRIES) {
    const oldestKey = autoSyncCooldowns.keys().next().value;
    if (oldestKey === undefined) break;
    autoSyncCooldowns.delete(oldestKey);
  }
}

async function getTokenCacheScope(token) {
  const normalized = String(token || '').trim();
  if (!normalized) return 'empty';
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 12))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isValidIpv4(ip) {
  const s = String(ip || '').trim();
  if (!s || s === '0') return false;
  const parts = s.split('.');
  if (parts.length !== 4) return false;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

export function isValidIpv6(ip) {
  const s = String(ip || '').trim();
  if (!s || s === '0' || !s.includes(':') || s.length > 45) return false;
  return /^[0-9a-fA-F:.]+$/.test(s);
}

export function formatTimestampInTimezone(ms = Date.now(), timezone = DEFAULT_NOTIFICATION_TIMEZONE) {
  const tz = String(timezone || DEFAULT_NOTIFICATION_TIMEZONE).trim() || DEFAULT_NOTIFICATION_TIMEZONE;
  const date = new Date(Number(ms) || Date.now());
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const parts = {};
    for (const part of formatter.formatToParts(date)) {
      parts[part.type] = part.value;
    }
    const hour = parts.hour === '24' ? '00' : (parts.hour || '00');
    return `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second}`;
  } catch (_) {
    const iso = date.toISOString();
    return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
  }
}

export function buildDdnsComment(trigger = 'auto', timezone = DEFAULT_NOTIFICATION_TIMEZONE, now = Date.now()) {
  const modeLabel = trigger === 'manual' ? '手动修改' : '自动修改';
  const formattedTime = formatTimestampInTimezone(now, timezone);
  return `#CFSM ${modeLabel},于[${formattedTime}]`;
}

export function resolveDdnsToken(siteSettings = {}, overrideToken = '') {
  const explicitOverride = String(overrideToken || '').trim();
  if (explicitOverride) return explicitOverride;
  const dedicated = String(siteSettings?.cf_dns_token || '').trim();
  if (dedicated) return dedicated;
  const reuseRaw = siteSettings?.cf_dns_reuse_cf_token;
  const reuseEnabled = reuseRaw === true || String(reuseRaw || '').trim().toLowerCase() === 'true';
  if (reuseEnabled) {
    return String(siteSettings?.cloudflare_token || '').trim();
  }
  return '';
}

async function cfApiRequest(path, token, { method = 'GET', body = null, fetchImpl = fetch } = {}) {
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json'
  };
  const init = { method, headers };
  if (body !== null && method !== 'GET') {
    init.body = JSON.stringify(body);
  }
  const res = await fetchImpl(`${CF_API_BASE}${path}`, init);
  let json = null;
  try {
    json = await res.json();
  } catch (_) {
    json = null;
  }
  if (!res.ok || !json || json.success === false) {
    const cfMsg = json?.errors?.map(e => e.message || e.code).filter(Boolean).join('; ');
    const err = new Error(cfMsg || `Cloudflare API HTTP ${res.status}`);
    err.status = res.status;
    err.cfErrors = json?.errors || [];
    throw err;
  }
  return json;
}

export async function resolveZoneIdForDomain(domain, token, preferredZoneId = '', { fetchImpl = fetch, now = Date.now() } = {}) {
  const direct = String(preferredZoneId || '').trim();
  if (direct) return direct;

  const clean = normalizeDdnsDomain(domain);
  if (!clean.valid || !clean.value) {
    throw new Error('Invalid DDNS domain');
  }

  const labels = clean.value.split('.');
  // Try candidate zone names from longest suffix down to 2 labels (e.g. a.b.example.com -> b.example.com -> example.com)
  const candidates = [];
  for (let i = 0; i <= labels.length - 2; i += 1) {
    candidates.push(labels.slice(i).join('.'));
  }

  const tokenScope = await getTokenCacheScope(token);

  // Check in-memory cache first (scoped by token digest to prevent cross-account contamination)
  for (const candidate of candidates) {
    const cacheKey = `${tokenScope}:${candidate}`;
    const cached = zoneIdCache.get(cacheKey);
    if (!cached) continue;
    if (cached.expiresAt > now) {
      // Refresh insertion order for LRU eviction
      zoneIdCache.delete(cacheKey);
      zoneIdCache.set(cacheKey, cached);
      return cached.zoneId;
    }
    zoneIdCache.delete(cacheKey);
  }

  for (const candidate of candidates) {
    const query = `/zones?name=${encodeURIComponent(candidate)}&status=active&per_page=1`;
    const json = await cfApiRequest(query, token, { fetchImpl });
    const zone = Array.isArray(json.result) && json.result[0];
    if (zone?.id) {
      pruneZoneIdCache(now);
      zoneIdCache.set(`${tokenScope}:${candidate}`, {
        zoneId: String(zone.id),
        name: String(zone.name || candidate),
        expiresAt: now + ZONE_CACHE_TTL_MS
      });
      return String(zone.id);
    }
  }

  throw new Error(`No active Cloudflare zone found for domain "${clean.value}"`);
}

export async function testCloudflareDdnsConnection(siteSettings, {
  tokenOverride = '',
  zoneIdOverride = '',
  fetchImpl = fetch
} = {}) {
  const token = resolveDdnsToken(siteSettings, tokenOverride);
  if (!token) {
    return { ok: false, error: 'missingCloudflareDnsToken', message: 'Cloudflare DNS API Token is not configured' };
  }

  const targetZoneId = String(zoneIdOverride || siteSettings?.cf_dns_zone_id || '').trim();
  try {
    if (targetZoneId) {
      const zoneRes = await cfApiRequest(`/zones/${encodeURIComponent(targetZoneId)}`, token, { fetchImpl });
      const zone = zoneRes.result || {};
      // Also test DNS read permission on that zone
      await cfApiRequest(`/zones/${encodeURIComponent(targetZoneId)}/dns_records?per_page=1`, token, { fetchImpl });
      return {
        ok: true,
        zones: [{ id: String(zone.id || targetZoneId), name: String(zone.name || targetZoneId), status: String(zone.status || 'active') }]
      };
    }

    const listRes = await cfApiRequest('/zones?status=active&per_page=50', token, { fetchImpl });
    const zones = (Array.isArray(listRes.result) ? listRes.result : []).map(z => ({
      id: String(z.id),
      name: String(z.name),
      status: String(z.status || 'active')
    }));
    if (zones.length === 0) {
      return { ok: false, error: 'noAccessibleZones', message: 'Token valid but no active Cloudflare zones accessible (ensure Zone:Zone:Read & Zone:DNS:Edit)' };
    }
    return { ok: true, zones };
  } catch (e) {
    return { ok: false, error: 'cloudflareDnsTestFailed', message: e?.message || String(e) };
  }
}

async function upsertSingleDnsRecord({
  zoneId,
  domain,
  recordType,
  ip,
  proxied,
  ttl,
  comment,
  token,
  force = false,
  fetchImpl = fetch
}) {
  const listPath = `/zones/${encodeURIComponent(zoneId)}/dns_records?type=${encodeURIComponent(recordType)}&name=${encodeURIComponent(domain)}&per_page=1`;
  const existingRes = await cfApiRequest(listPath, token, { fetchImpl });
  const existing = Array.isArray(existingRes.result) && existingRes.result[0] ? existingRes.result[0] : null;

  const effectiveTtl = proxied ? 1 : ttl;
  const payload = {
    type: recordType,
    name: domain,
    content: ip,
    ttl: effectiveTtl,
    proxied: Boolean(proxied),
    comment
  };

  if (existing?.id) {
    const ipSame = String(existing.content || '').trim() === ip;
    const proxiedSame = Boolean(existing.proxied) === Boolean(proxied);
    const ttlSame = proxied || Number(existing.ttl) === effectiveTtl;
    if (!force && ipSame && proxiedSame && ttlSame) {
      return {
        type: recordType,
        action: 'unchanged',
        record_id: String(existing.id),
        previous_ip: String(existing.content || ''),
        ip,
        comment: String(existing.comment || '')
      };
    }

    const updateRes = await cfApiRequest(
      `/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(existing.id)}`,
      token,
      { method: 'PUT', body: payload, fetchImpl }
    );
    return {
      type: recordType,
      action: 'updated',
      record_id: String(updateRes.result?.id || existing.id),
      previous_ip: String(existing.content || ''),
      ip,
      comment
    };
  }

  const createRes = await cfApiRequest(
    `/zones/${encodeURIComponent(zoneId)}/dns_records`,
    token,
    { method: 'POST', body: payload, fetchImpl }
  );
  return {
    type: recordType,
    action: 'created',
    record_id: String(createRes.result?.id || ''),
    previous_ip: '',
    ip,
    comment
  };
}

export async function syncServerDdns(env, server, ddnsConfig, {
  trigger = 'manual',
  force = false,
  siteSettings = null,
  currentIpv4 = '',
  currentIpv6 = '',
  actor = null,
  fetchImpl = fetch,
  now = Date.now()
} = {}) {
  const settings = siteSettings || await loadSiteSettings(env.DB);
  const config = ddnsConfig || await getServerDdnsConfig(env.DB, server.id);

  const domains = parseDdnsDomains(config.domains?.length ? config.domains : config.domain);
  if (domains.length === 0) {
    return { ok: false, server_id: server.id, server_name: server.name || server.id, status: 'skipped', error: 'No DDNS domain configured' };
  }
  const canonicalDomainStr = domains.join(',');

  const token = resolveDdnsToken(settings);
  if (!token) {
    const errMsg = 'Cloudflare DNS API Token is not configured';
    await updateServerDdnsSyncState(env.DB, server.id, {
      last_synced_at: now,
      last_trigger: trigger,
      last_status: 'error',
      last_error: errMsg
    }, now);
    return { ok: false, server_id: server.id, server_name: server.name || server.id, domain: canonicalDomainStr, domains, status: 'error', error: errMsg };
  }

  const ipv4 = isValidIpv4(currentIpv4) ? String(currentIpv4).trim() : '';
  const ipv6 = isValidIpv6(currentIpv6) ? String(currentIpv6).trim() : '';

  const targets = [];
  if ((config.record_types === 'A' || config.record_types === 'both') && ipv4) {
    targets.push({ type: 'A', ip: ipv4 });
  }
  if ((config.record_types === 'AAAA' || config.record_types === 'both') && ipv6) {
    targets.push({ type: 'AAAA', ip: ipv6 });
  }

  if (targets.length === 0) {
    const errMsg = `No valid ${config.record_types} IP reported for server`;
    await updateServerDdnsSyncState(env.DB, server.id, {
      last_synced_at: now,
      last_trigger: trigger,
      last_status: 'error',
      last_error: errMsg
    }, now);
    return { ok: false, server_id: server.id, server_name: server.name || server.id, domain: canonicalDomainStr, domains, status: 'error', error: errMsg };
  }

  const timezone = settings?.notification_timezone || DEFAULT_NOTIFICATION_TIMEZONE;
  const comment = buildDdnsComment(trigger, timezone, now);

  try {
    const results = [];
    const zoneIds = new Set();
    for (const fqdn of domains) {
      const zoneId = await resolveZoneIdForDomain(
        fqdn,
        token,
        config.zone_id || settings?.cf_dns_zone_id || '',
        { fetchImpl, now }
      );
      zoneIds.add(zoneId);
      for (const target of targets) {
        const r = await upsertSingleDnsRecord({
          zoneId,
          domain: fqdn,
          recordType: target.type,
          ip: target.ip,
          proxied: config.proxied,
          ttl: config.ttl,
          comment,
          token,
          force,
          fetchImpl
        });
        results.push({ domain: fqdn, zone_id: zoneId, ...r });
      }
    }

    const changedResults = results.filter(r => r.action === 'created' || r.action === 'updated');
    const overallStatus = changedResults.length > 0 ? 'ok' : 'unchanged';

    const nextIpv4 = targets.some(t => t.type === 'A') ? ipv4 : config.last_synced_ipv4;
    const nextIpv6 = targets.some(t => t.type === 'AAAA') ? ipv6 : config.last_synced_ipv6;

    await updateServerDdnsSyncState(env.DB, server.id, {
      last_synced_ipv4: nextIpv4,
      last_synced_ipv6: nextIpv6,
      last_synced_at: now,
      last_trigger: trigger,
      last_status: overallStatus,
      last_error: ''
    }, now);

    if (changedResults.length > 0) {
      const summaryLines = changedResults.map(r =>
        `${r.type} ${r.domain}: ${r.previous_ip ? `${r.previous_ip} -> ` : '(new) '}${r.ip}`
      ).join('; ');

      await recordAuditLog(env.DB, {
        actorType: actor?.kind || (trigger === 'auto' ? 'ddns_auto' : 'admin_session'),
        actorId: actor?.id || (trigger === 'auto' ? 'ddns' : 'admin'),
        actorName: actor?.name || (trigger === 'auto' ? 'CF DDNS Auto' : 'admin'),
        action: trigger === 'auto' ? 'ddns.auto_sync' : 'ddns.manual_sync',
        targetType: 'ddns',
        targetId: server.id,
        summary: `${server.name || server.id} (${summaryLines})`,
        ip: actor?.ip || ''
      });

      if (String(settings?.cf_dns_notify ?? 'true') === 'true') {
        const modeText = trigger === 'manual' ? '手动' : '自动';
        const notifMsg = [
          `服务器: ${server.name || server.id}`,
          `域名: ${domains.join(', ')}`,
          ...changedResults.map(r => `${r.type} ${r.domain} (${r.action === 'created' ? '新建' : '更新'}): ${r.previous_ip ? `${r.previous_ip} → ` : ''}${r.ip}`),
          `备注: ${comment}`
        ].join('\n');
        await sendNotification(settings, notifMsg, {
          emoji: '🌐',
          event: `Cloudflare DNS ${modeText}更新成功`,
          client: server.name || server.id
        }).catch(err => console.warn('[DDNS] Notification failed:', err?.message || err));
      }
    }

    return {
      ok: true,
      server_id: server.id,
      server_name: server.name || server.id,
      domain: canonicalDomainStr,
      domains,
      zone_id: Array.from(zoneIds)[0] || '',
      zone_ids: Array.from(zoneIds),
      trigger,
      status: overallStatus,
      comment,
      records: results
    };
  } catch (e) {
    const errMsg = e?.message || String(e);
    await updateServerDdnsSyncState(env.DB, server.id, {
      last_synced_at: now,
      last_trigger: trigger,
      last_status: 'error',
      last_error: errMsg
    }, now);

    if (String(settings?.cf_dns_notify ?? 'true') === 'true') {
      const modeText = trigger === 'manual' ? '手动' : '自动';
      const notifMsg = [
        `服务器: ${server.name || server.id}`,
        `域名: ${config.domain}`,
        `错误: ${errMsg}`
      ].join('\n');
      await sendNotification(settings, notifMsg, {
        emoji: '⚠️',
        event: `Cloudflare DNS ${modeText}更新失败`,
        client: server.name || server.id
      }).catch(err => console.warn('[DDNS] Failure notification failed:', err?.message || err));
    }

    return {
      ok: false,
      server_id: server.id,
      server_name: server.name || server.id,
      domain: config.domain,
      trigger,
      status: 'error',
      error: errMsg
    };
  }
}

export async function maybeAutoSyncServerDdns(env, serverDetail, historyMetrics, {
  siteSettings = null,
  fetchImpl = fetch,
  now = Date.now()
} = {}) {
  try {
    if (!env?.DB || !serverDetail?.id || !historyMetrics) return null;

    const settings = siteSettings || await loadSiteSettings(env.DB);
    if (String(settings?.cf_dns_enabled || 'false') !== 'true') return null;

    const ddnsMap = await loadCachedDdnsMap(env.DB, now);
    const config = ddnsMap.get(String(serverDetail.id));
    if (!config || !config.enabled || !config.domain) return null;

    const reportedIpv4 = isValidIpv4(historyMetrics.ip_v4) ? String(historyMetrics.ip_v4).trim() : '';
    const reportedIpv6 = isValidIpv6(historyMetrics.ip_v6) ? String(historyMetrics.ip_v6).trim() : '';

    const needsIpv4Sync = (config.record_types === 'A' || config.record_types === 'both') &&
      Boolean(reportedIpv4) &&
      reportedIpv4 !== config.last_synced_ipv4;
    const needsIpv6Sync = (config.record_types === 'AAAA' || config.record_types === 'both') &&
      Boolean(reportedIpv6) &&
      reportedIpv6 !== config.last_synced_ipv6;

    if (!needsIpv4Sync && !needsIpv6Sync) {
      return null;
    }

    const lastAttempt = autoSyncCooldowns.get(serverDetail.id) || 0;
    if ((now - lastAttempt) < AUTO_SYNC_COOLDOWN_MS) {
      return null;
    }
    pruneAutoSyncCooldowns(now);
    autoSyncCooldowns.delete(serverDetail.id);
    autoSyncCooldowns.set(serverDetail.id, now);

    return await syncServerDdns(env, serverDetail, config, {
      trigger: 'auto',
      force: false,
      siteSettings: settings,
      currentIpv4: reportedIpv4,
      currentIpv6: reportedIpv6,
      fetchImpl,
      now
    });
  } catch (e) {
    console.warn('[DDNS] Auto-sync error:', e?.message || e);
    return null;
  }
}

export async function listDdnsOverview(env, siteSettings = null) {
  const settings = siteSettings || await loadSiteSettings(env.DB);
  const [servers, ddnsMap, latestMap] = await Promise.all([
    getAllServers(env.DB),
    loadCachedDdnsMap(env.DB),
    getLatestMetricsForAllServers(env.DB).catch(() => new Map())
  ]);

  const items = (servers || []).map(server => {
    const cfg = ddnsMap.get(String(server.id)) || {
      server_id: String(server.id),
      enabled: false,
      domain: '',
      domains: [],
      record_types: 'both',
      proxied: false,
      ttl: 1,
      zone_id: '',
      last_synced_ipv4: '',
      last_synced_ipv6: '',
      last_synced_at: 0,
      last_trigger: '',
      last_status: '',
      last_error: '',
      updated_at: 0
    };
    const latest = latestMap?.get?.(server.id) || {};
    const currentIpv4 = isValidIpv4(latest.ip_v4) ? String(latest.ip_v4).trim() : '';
    const currentIpv6 = isValidIpv6(latest.ip_v6) ? String(latest.ip_v6).trim() : '';

    const ipv4Drifted = Boolean(
      cfg.enabled && cfg.domain &&
      (cfg.record_types === 'A' || cfg.record_types === 'both') &&
      currentIpv4 && currentIpv4 !== cfg.last_synced_ipv4
    );
    const ipv6Drifted = Boolean(
      cfg.enabled && cfg.domain &&
      (cfg.record_types === 'AAAA' || cfg.record_types === 'both') &&
      currentIpv6 && currentIpv6 !== cfg.last_synced_ipv6
    );

    return {
      server_id: String(server.id),
      server_name: String(server.name || ''),
      server_group: String(server.server_group || 'Default'),
      current_ipv4: currentIpv4,
      current_ipv6: currentIpv6,
      enabled: Boolean(cfg.enabled),
      domain: cfg.domain,
      domains: parseDdnsDomains(cfg.domains?.length ? cfg.domains : cfg.domain),
      record_types: cfg.record_types,
      proxied: Boolean(cfg.proxied),
      ttl: cfg.ttl,
      zone_id: cfg.zone_id,
      last_synced_ipv4: cfg.last_synced_ipv4,
      last_synced_ipv6: cfg.last_synced_ipv6,
      last_synced_at: cfg.last_synced_at,
      last_trigger: cfg.last_trigger,
      last_status: cfg.last_status,
      last_error: cfg.last_error,
      ip_drifted: ipv4Drifted || ipv6Drifted
    };
  });

  return {
    global_enabled: String(settings?.cf_dns_enabled || 'false') === 'true',
    token_configured: Boolean(resolveDdnsToken(settings)),
    default_zone_id: String(settings?.cf_dns_zone_id || ''),
    notify_enabled: String(settings?.cf_dns_notify ?? 'true') === 'true',
    timezone: String(settings?.notification_timezone || DEFAULT_NOTIFICATION_TIMEZONE),
    items
  };
}

export async function syncDdnsTargets(env, {
  serverId = '',
  trigger = 'manual',
  force = undefined,
  siteSettings = null,
  actor = null,
  fetchImpl = fetch,
  now = Date.now()
} = {}) {
  const effectiveForce = force !== undefined ? Boolean(force) : Boolean(serverId);
  const settings = siteSettings || await loadSiteSettings(env.DB);
  const [servers, ddnsMap, latestMap] = await Promise.all([
    getAllServers(env.DB),
    loadCachedDdnsMap(env.DB, now),
    getLatestMetricsForAllServers(env.DB).catch(() => new Map())
  ]);

  const targetServers = serverId
    ? (servers || []).filter(s => String(s.id) === String(serverId))
    : (servers || []).filter(s => {
        const cfg = ddnsMap.get(String(s.id));
        return Boolean(cfg && cfg.enabled && cfg.domain);
      });

  if (serverId && targetServers.length === 0) {
    return { ok: false, error: 'serverNotFound', results: [] };
  }

  const results = [];
  for (const server of targetServers) {
    const cfg = ddnsMap.get(String(server.id));
    let latest = latestMap?.get?.(server.id) || null;
    if (!latest || (!isValidIpv4(latest.ip_v4) && !isValidIpv6(latest.ip_v6))) {
      latest = await getLatestMetrics(env.DB, server.id, server).catch(() => null) || latest || {};
    }
    const res = await syncServerDdns(env, server, cfg, {
      trigger,
      force: effectiveForce,
      siteSettings: settings,
      currentIpv4: latest.ip_v4 || '',
      currentIpv6: latest.ip_v6 || '',
      actor,
      fetchImpl,
      now
    });
    results.push(res);
  }

  return {
    ok: results.every(r => r.ok),
    total: results.length,
    succeeded: results.filter(r => r.ok).length,
    failed: results.filter(r => !r.ok).length,
    results
  };
}
