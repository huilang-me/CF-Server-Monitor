// Sidecar D1 storage for AI Agent Harness capabilities:
//   1. api_tokens        — SHA-256 hashed personal/agent API tokens (full | read)
//   2. server_asset_meta — Private CMDB metadata per server (never exposed publicly)
//   3. api_audit_logs    — Ring-buffered mutation audit trail (max 500 entries)
//
// Cloudflare Free Plan optimizations:
//   - Zero-DDL read path: SELECTs never run CREATE TABLE IF NOT EXISTS on cold start;
//     missing tables resolve to empty state in memory until the first actual write.
//   - 120s per-DB WeakMap memory cache for tokens and CMDB metadata.
//   - 60-minute throttle on api_tokens.last_used_at writes (<= 24 writes/day/token).
//   - O(1) primary-key range pruning on api_audit_logs via meta.last_row_id.

export const HARNESS_CACHE_TTL_MS = 120 * 1000;
export const API_TOKEN_TOUCH_THROTTLE_MS = 60 * 60 * 1000;
export const API_TOKEN_MAX_COUNT = 50;
export const API_TOKEN_PREFIX = 'cfsm_';
export const AUDIT_LOG_MAX_ROWS = 500;
export const AUDIT_LOG_PRUNE_EVERY = 20;
export const ASSET_EXTRA_MAX_BYTES = 16 * 1024;

const VALID_SCOPES = new Set(['full', 'read']);
const initializedDbs = new WeakSet();
const dbStateMap = new WeakMap();

function getDbState(db) {
  let state = dbStateMap.get(db);
  if (!state) {
    state = {
      tokens: null,
      tokensLoadedAt: 0,
      assetMetaMap: null,
      assetMetaLoadedAt: 0,
      ddnsMap: null,
      ddnsLoadedAt: 0
    };
    dbStateMap.set(db, state);
  }
  return state;
}

export function clearHarnessCaches(db) {
  if (!db) return;
  initializedDbs.delete(db);
  dbStateMap.delete(db);
}

export function invalidateApiTokensCache(db) {
  if (!db) return;
  const state = dbStateMap.get(db);
  if (state) {
    state.tokens = null;
    state.tokensLoadedAt = 0;
  }
}

export function invalidateAssetMetaCache(db) {
  if (!db) return;
  const state = dbStateMap.get(db);
  if (state) {
    state.assetMetaMap = null;
    state.assetMetaLoadedAt = 0;
  }
}

export function invalidateDdnsCache(db) {
  if (!db) return;
  const state = dbStateMap.get(db);
  if (state) {
    state.ddnsMap = null;
    state.ddnsLoadedAt = 0;
  }
}

function isMissingTableError(error) {
  const msg = String(error?.message || error || '');
  return /no such table/i.test(msg);
}

export async function ensureHarnessTables(db) {
  if (!db || initializedDbs.has(db)) return;
  const statements = [
    db.prepare(`
      CREATE TABLE IF NOT EXISTS api_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scope TEXT NOT NULL DEFAULT 'full',
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        last_used_ip TEXT DEFAULT ''
      )
    `),
    // token_hash already has an implicit UNIQUE index; clean up legacy duplicate index if present
    db.prepare('DROP INDEX IF EXISTS idx_api_tokens_hash'),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS server_asset_meta (
        server_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT '',
        instance_id TEXT NOT NULL DEFAULT '',
        ssh_alias TEXT NOT NULL DEFAULT '',
        ssh_host TEXT NOT NULL DEFAULT '',
        ssh_port INTEGER NOT NULL DEFAULT 22,
        ssh_user TEXT NOT NULL DEFAULT '',
        panel_url TEXT NOT NULL DEFAULT '',
        renewal_url TEXT NOT NULL DEFAULT '',
        purpose TEXT NOT NULL DEFAULT '',
        extra_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS api_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        actor_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT ''
      )
    `),
    // Audit log queries order by id DESC; drop unused timestamp index to avoid write amplification
    db.prepare('DROP INDEX IF EXISTS idx_api_audit_logs_ts'),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS oauth_codes (
        code_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS server_ddns_configs (
        server_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        domain TEXT NOT NULL DEFAULT '',
        record_types TEXT NOT NULL DEFAULT 'A',
        proxied INTEGER NOT NULL DEFAULT 0,
        ttl INTEGER NOT NULL DEFAULT 1,
        zone_id TEXT NOT NULL DEFAULT '',
        last_synced_ipv4 TEXT NOT NULL DEFAULT '',
        last_synced_ipv6 TEXT NOT NULL DEFAULT '',
        last_synced_at INTEGER NOT NULL DEFAULT 0,
        last_trigger TEXT NOT NULL DEFAULT '',
        last_status TEXT NOT NULL DEFAULT '',
        last_error TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL DEFAULT 0
      )
    `)
  ];

  if (typeof db.batch === 'function') {
    await db.batch(statements);
  } else {
    for (const stmt of statements) {
      await stmt.run();
    }
  }
  initializedDbs.add(db);
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function constantTimeSecretMatch(provided, expected) {
  const a = String(provided ?? '');
  const b = String(expected ?? '');
  if (!a || !b) return false;
  const [hashA, hashB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  // Also fold length comparison so hash collision edge cases never alter semantics
  let diff = a.length ^ b.length;
  for (let i = 0; i < hashA.length; i++) {
    diff |= hashA.charCodeAt(i) ^ hashB.charCodeAt(i);
  }
  return diff === 0;
}

function stripControlChars(value, maxLength) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLength);
}

// ============================================================================
// 1. API Tokens
// ============================================================================

async function loadCachedApiTokens(db, now = Date.now()) {
  const state = getDbState(db);
  if (state.tokens && (now - state.tokensLoadedAt) < HARNESS_CACHE_TTL_MS) {
    return state.tokens;
  }

  try {
    const res = await db.prepare(
      'SELECT id, name, token_prefix, token_hash, scope, expires_at, created_at, last_used_at, last_used_ip FROM api_tokens ORDER BY created_at DESC'
    ).all();
    const rows = Array.isArray(res?.results) ? res.results.map(r => ({
      id: String(r.id),
      name: String(r.name || ''),
      token_prefix: String(r.token_prefix || ''),
      token_hash: String(r.token_hash || ''),
      scope: VALID_SCOPES.has(r.scope) ? r.scope : 'read',
      expires_at: r.expires_at !== null && r.expires_at !== undefined ? Number(r.expires_at) : null,
      created_at: Number(r.created_at) || 0,
      last_used_at: r.last_used_at !== null && r.last_used_at !== undefined ? Number(r.last_used_at) : null,
      last_used_ip: String(r.last_used_ip || '')
    })) : [];
    state.tokens = rows;
    state.tokensLoadedAt = now;
    return rows;
  } catch (e) {
    if (isMissingTableError(e)) {
      state.tokens = [];
      state.tokensLoadedAt = now;
      return [];
    }
    throw e;
  }
}

export function toPublicApiTokenView(row) {
  return {
    id: row.id,
    name: row.name,
    token_prefix: row.token_prefix,
    scope: row.scope,
    expires_at: row.expires_at,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    last_used_ip: row.last_used_ip
  };
}

export async function listApiTokens(db) {
  const rows = await loadCachedApiTokens(db);
  return rows.map(toPublicApiTokenView);
}

export async function createApiToken(db, {
  name,
  scope = 'full',
  expiresInDays = null,
  expiresAt = null,
  now = Date.now()
} = {}) {
  const cleanName = stripControlChars(name, 80);
  if (!cleanName) {
    return { ok: false, error: 'tokenNameRequired' };
  }
  if (!VALID_SCOPES.has(scope)) {
    return { ok: false, error: 'invalidTokenScope' };
  }

  let resolvedExpiresAt = null;
  if (expiresAt !== null && expiresAt !== undefined && expiresAt !== '') {
    const ts = Number(expiresAt);
    if (!Number.isFinite(ts) || ts <= now) {
      return { ok: false, error: 'invalidTokenExpiry' };
    }
    resolvedExpiresAt = Math.floor(ts);
  } else if (expiresInDays !== null && expiresInDays !== undefined && expiresInDays !== '' && Number(expiresInDays) > 0) {
    const days = Number(expiresInDays);
    if (!Number.isFinite(days) || days <= 0 || days > 3650) {
      return { ok: false, error: 'invalidTokenExpiry' };
    }
    resolvedExpiresAt = Math.floor(now + days * 86400 * 1000);
  }

  await ensureHarnessTables(db);
  const existing = await loadCachedApiTokens(db, now);
  if (existing.length >= API_TOKEN_MAX_COUNT) {
    return { ok: false, error: 'tokenLimitExceeded' };
  }

  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const rawToken = `${API_TOKEN_PREFIX}${toBase64Url(randomBytes)}`;
  const tokenPrefix = `${rawToken.slice(0, 12)}...`;
  const tokenHash = await sha256Hex(rawToken);
  const id = crypto.randomUUID();

  await db.prepare(`
    INSERT INTO api_tokens (id, name, token_prefix, token_hash, scope, expires_at, created_at, last_used_at, last_used_ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, '')
  `).bind(id, cleanName, tokenPrefix, tokenHash, scope, resolvedExpiresAt, now).run();

  invalidateApiTokensCache(db);

  return {
    ok: true,
    token: rawToken,
    record: {
      id,
      name: cleanName,
      token_prefix: tokenPrefix,
      scope,
      expires_at: resolvedExpiresAt,
      created_at: now,
      last_used_at: null,
      last_used_ip: ''
    }
  };
}

export async function deleteApiToken(db, id) {
  const cleanId = stripControlChars(id, 64);
  if (!cleanId) return { ok: false, error: 'invalidTokenId' };

  await ensureHarnessTables(db);
  const res = await db.prepare('DELETE FROM api_tokens WHERE id = ?').bind(cleanId).run();
  invalidateApiTokensCache(db);
  const deleted = res?.meta?.changes === undefined ? true : Number(res.meta.changes) > 0;
  return { ok: deleted, error: deleted ? null : 'tokenNotFound' };
}

export async function findValidApiTokenByRaw(db, rawToken, now = Date.now()) {
  const raw = String(rawToken || '').trim();
  if (!raw.startsWith(API_TOKEN_PREFIX) || raw.length < 24 || raw.length > 128) {
    return null;
  }

  const hash = await sha256Hex(raw);
  const tokens = await loadCachedApiTokens(db, now);
  const matched = tokens.find(t => t.token_hash === hash);
  if (!matched) return null;
  if (matched.expires_at !== null && now >= matched.expires_at) {
    return null;
  }
  return matched;
}

export async function findValidApiTokenById(db, id, now = Date.now()) {
  const cleanId = stripControlChars(id, 64);
  if (!cleanId) return null;
  const tokens = await loadCachedApiTokens(db, now);
  const matched = tokens.find(t => t.id === cleanId);
  if (!matched) return null;
  if (matched.expires_at !== null && now >= matched.expires_at) {
    return null;
  }
  return matched;
}

export async function storeOAuthAuthorizationCode(db, codeHash, expiresAt, now = Date.now()) {
  const cleanHash = stripControlChars(codeHash, 128);
  if (!cleanHash || !Number.isFinite(expiresAt)) return false;
  await ensureHarnessTables(db);
  const statements = [
    db.prepare('DELETE FROM oauth_codes WHERE expires_at <= ?').bind(now),
    db.prepare(
      'INSERT INTO oauth_codes (code_hash, expires_at, consumed_at) VALUES (?, ?, NULL)'
    ).bind(cleanHash, Math.floor(expiresAt))
  ];
  if (typeof db.batch === 'function') {
    await db.batch(statements);
  } else {
    for (const stmt of statements) {
      await stmt.run();
    }
  }
  return true;
}

export async function consumeOAuthAuthorizationCode(db, codeHash, now = Date.now()) {
  const cleanHash = stripControlChars(codeHash, 128);
  if (!cleanHash) return false;
  try {
    const res = await db.prepare(
      'UPDATE oauth_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?'
    ).bind(now, cleanHash, now).run();
    const changes = res?.meta?.changes;
    return changes !== undefined ? Number(changes) > 0 : false;
  } catch (e) {
    if (isMissingTableError(e)) return false;
    throw e;
  }
}

export function touchApiTokenUsage(db, ctx, tokenRow, clientIp = '', now = Date.now()) {
  if (!db || !tokenRow?.id) return;
  if (tokenRow.last_used_at && (now - tokenRow.last_used_at) < API_TOKEN_TOUCH_THROTTLE_MS) {
    return;
  }

  const safeIp = stripControlChars(clientIp, 64);
  tokenRow.last_used_at = now;
  tokenRow.last_used_ip = safeIp;

  const updatePromise = db.prepare(
    'UPDATE api_tokens SET last_used_at = ?, last_used_ip = ? WHERE id = ?'
  ).bind(now, safeIp, tokenRow.id).run().catch(() => {});

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(updatePromise);
  }
}

// ============================================================================
// 2. Private CMDB Asset Metadata (server_asset_meta)
// ============================================================================

export function createEmptyAssetMeta() {
  return {
    provider: '',
    instance_id: '',
    ssh_alias: '',
    ssh_host: '',
    ssh_port: 22,
    ssh_user: '',
    panel_url: '',
    renewal_url: '',
    purpose: '',
    extra: {},
    updated_at: 0
  };
}

export function isAssetMetaEmpty(meta) {
  if (!meta || typeof meta !== 'object') return true;
  const extraKeys = meta.extra && typeof meta.extra === 'object' && !Array.isArray(meta.extra)
    ? Object.keys(meta.extra).length
    : 0;
  return (
    !meta.provider &&
    !meta.instance_id &&
    !meta.ssh_alias &&
    !meta.ssh_host &&
    (Number(meta.ssh_port) === 22 || !meta.ssh_port) &&
    !meta.ssh_user &&
    !meta.panel_url &&
    !meta.renewal_url &&
    !meta.purpose &&
    extraKeys === 0
  );
}

function validateSafeHttpUrl(raw, maxLen = 512) {
  const clean = stripControlChars(raw, maxLen + 10);
  if (!clean) return { valid: true, value: '' };
  if (clean.length > maxLen) return { valid: false, value: '' };
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, value: '' };
    }
    return { valid: true, value: clean };
  } catch (_) {
    return { valid: false, value: '' };
  }
}

function parseExtraJson(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function rowToAssetMeta(row) {
  if (!row) return createEmptyAssetMeta();
  const port = Number(row.ssh_port);
  return {
    provider: String(row.provider || ''),
    instance_id: String(row.instance_id || ''),
    ssh_alias: String(row.ssh_alias || ''),
    ssh_host: String(row.ssh_host || ''),
    ssh_port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 22,
    ssh_user: String(row.ssh_user || ''),
    panel_url: String(row.panel_url || ''),
    renewal_url: String(row.renewal_url || ''),
    purpose: String(row.purpose || ''),
    extra: parseExtraJson(row.extra_json),
    updated_at: Number(row.updated_at) || 0
  };
}

export function mergeAndValidateAssetMeta(existingMeta, patchInput) {
  if (patchInput === undefined || patchInput === null) {
    return { valid: true, changed: false, meta: existingMeta || createEmptyAssetMeta() };
  }
  if (typeof patchInput !== 'object' || Array.isArray(patchInput)) {
    return { valid: false, error: 'invalidAssetMetaFormat' };
  }

  const base = existingMeta ? { ...existingMeta, extra: { ...(existingMeta.extra || {}) } } : createEmptyAssetMeta();
  const next = { ...base };

  if (patchInput.provider !== undefined) next.provider = stripControlChars(patchInput.provider, 64);
  if (patchInput.instance_id !== undefined) next.instance_id = stripControlChars(patchInput.instance_id, 128);
  if (patchInput.ssh_alias !== undefined) next.ssh_alias = stripControlChars(patchInput.ssh_alias, 64);
  if (patchInput.ssh_host !== undefined) next.ssh_host = stripControlChars(patchInput.ssh_host, 255);
  if (patchInput.ssh_user !== undefined) next.ssh_user = stripControlChars(patchInput.ssh_user, 64);
  if (patchInput.purpose !== undefined) next.purpose = stripControlChars(patchInput.purpose, 200);

  if (patchInput.ssh_port !== undefined) {
    if (patchInput.ssh_port === '' || patchInput.ssh_port === null) {
      next.ssh_port = 22;
    } else {
      const port = Number(patchInput.ssh_port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { valid: false, error: 'invalidAssetSshPort' };
      }
      next.ssh_port = port;
    }
  }

  if (patchInput.panel_url !== undefined) {
    const res = validateSafeHttpUrl(patchInput.panel_url);
    if (!res.valid) return { valid: false, error: 'invalidAssetPanelUrl' };
    next.panel_url = res.value;
  }

  if (patchInput.renewal_url !== undefined) {
    const res = validateSafeHttpUrl(patchInput.renewal_url);
    if (!res.valid) return { valid: false, error: 'invalidAssetRenewalUrl' };
    next.renewal_url = res.value;
  }

  if (patchInput.extra !== undefined) {
    let extraObj = patchInput.extra;
    if (typeof extraObj === 'string') {
      const trimmed = extraObj.trim();
      if (!trimmed) {
        extraObj = {};
      } else {
        try {
          extraObj = JSON.parse(trimmed);
        } catch (_) {
          return { valid: false, error: 'invalidAssetExtraJson' };
        }
      }
    }
    if (extraObj === null) {
      next.extra = {};
    } else if (typeof extraObj !== 'object' || Array.isArray(extraObj)) {
      return { valid: false, error: 'invalidAssetExtraJson' };
    } else if (patchInput.replace_extra === true) {
      const cleaned = {};
      for (const [k, v] of Object.entries(extraObj)) {
        const cleanKey = stripControlChars(k, 64);
        if (cleanKey && v !== null && v !== undefined) cleaned[cleanKey] = v;
      }
      next.extra = cleaned;
    } else {
      const mergedExtra = { ...(base.extra || {}) };
      for (const [k, v] of Object.entries(extraObj)) {
        const cleanKey = stripControlChars(k, 64);
        if (!cleanKey) continue;
        if (v === null) {
          delete mergedExtra[cleanKey];
        } else if (v !== undefined) {
          mergedExtra[cleanKey] = v;
        }
      }
      next.extra = mergedExtra;
    }
  }

  const extraJson = JSON.stringify(next.extra || {});
  if (new TextEncoder().encode(extraJson).byteLength > ASSET_EXTRA_MAX_BYTES) {
    return { valid: false, error: 'assetExtraTooLarge' };
  }

  return {
    valid: true,
    changed: true,
    meta: next,
    extraJson
  };
}

async function loadCachedAssetMetaMap(db, now = Date.now()) {
  const state = getDbState(db);
  if (state.assetMetaMap && (now - state.assetMetaLoadedAt) < HARNESS_CACHE_TTL_MS) {
    return state.assetMetaMap;
  }

  const map = new Map();
  try {
    const res = await db.prepare('SELECT * FROM server_asset_meta').all();
    for (const row of res?.results || []) {
      if (row?.server_id) {
        map.set(String(row.server_id), rowToAssetMeta(row));
      }
    }
    state.assetMetaMap = map;
    state.assetMetaLoadedAt = now;
    return map;
  } catch (e) {
    if (isMissingTableError(e)) {
      state.assetMetaMap = map;
      state.assetMetaLoadedAt = now;
      return map;
    }
    throw e;
  }
}

export async function getAssetMetaMap(db) {
  return await loadCachedAssetMetaMap(db);
}

export async function getAssetMeta(db, serverId) {
  if (!serverId) return createEmptyAssetMeta();
  const map = await loadCachedAssetMetaMap(db);
  const found = map.get(String(serverId));
  return found ? { ...found, extra: { ...(found.extra || {}) } } : createEmptyAssetMeta();
}

export function buildAssetMetaStatement(db, serverId, validatedMeta, extraJson, now = Date.now()) {
  if (isAssetMetaEmpty(validatedMeta)) {
    return db.prepare('DELETE FROM server_asset_meta WHERE server_id = ?').bind(serverId);
  }
  return db.prepare(`
    INSERT INTO server_asset_meta (
      server_id, provider, instance_id, ssh_alias, ssh_host, ssh_port, ssh_user,
      panel_url, renewal_url, purpose, extra_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET
      provider = excluded.provider,
      instance_id = excluded.instance_id,
      ssh_alias = excluded.ssh_alias,
      ssh_host = excluded.ssh_host,
      ssh_port = excluded.ssh_port,
      ssh_user = excluded.ssh_user,
      panel_url = excluded.panel_url,
      renewal_url = excluded.renewal_url,
      purpose = excluded.purpose,
      extra_json = excluded.extra_json,
      updated_at = excluded.updated_at
  `).bind(
    serverId,
    validatedMeta.provider,
    validatedMeta.instance_id,
    validatedMeta.ssh_alias,
    validatedMeta.ssh_host,
    validatedMeta.ssh_port,
    validatedMeta.ssh_user,
    validatedMeta.panel_url,
    validatedMeta.renewal_url,
    validatedMeta.purpose,
    extraJson,
    now
  );
}

export async function upsertAssetMeta(db, serverId, patchInput, now = Date.now()) {
  if (!serverId) return { ok: false, error: 'invalidServerId' };
  const map = await loadCachedAssetMetaMap(db, now);
  const existing = map.get(String(serverId));
  const merged = mergeAndValidateAssetMeta(existing, patchInput);
  if (!merged.valid) {
    return { ok: false, error: merged.error };
  }
  if (!merged.changed) {
    return { ok: true, meta: merged.meta };
  }

  if (isAssetMetaEmpty(merged.meta) && !existing) {
    return { ok: true, meta: createEmptyAssetMeta() };
  }

  await ensureHarnessTables(db);
  await buildAssetMetaStatement(db, serverId, merged.meta, merged.extraJson, now).run();
  invalidateAssetMetaCache(db);
  return { ok: true, meta: { ...merged.meta, updated_at: isAssetMetaEmpty(merged.meta) ? 0 : now } };
}

export async function deleteAssetMeta(db, ids) {
  const idList = (Array.isArray(ids) ? ids : [ids]).map(v => String(v || '').trim()).filter(Boolean);
  if (idList.length === 0) return;

  try {
    if (idList.length === 1) {
      await db.prepare('DELETE FROM server_asset_meta WHERE server_id = ?').bind(idList[0]).run();
    } else {
      const placeholders = idList.map(() => '?').join(', ');
      await db.prepare(`DELETE FROM server_asset_meta WHERE server_id IN (${placeholders})`).bind(...idList).run();
    }
  } catch (e) {
    if (!isMissingTableError(e)) throw e;
  } finally {
    invalidateAssetMetaCache(db);
  }
}

export async function exportAllAssetMeta(db, validServerIds = null) {
  const map = await loadCachedAssetMetaMap(db);
  const validSet = validServerIds ? new Set(validServerIds.map(String)) : null;
  const out = {};
  for (const [serverId, meta] of map.entries()) {
    if (validSet && !validSet.has(serverId)) continue;
    if (isAssetMetaEmpty(meta)) continue;
    out[serverId] = { ...meta, extra: { ...(meta.extra || {}) } };
  }
  return out;
}

// ============================================================================
// 3. Operation Audit Logs (api_audit_logs)
// ============================================================================

export async function recordAuditLog(db, {
  actorType = 'api_token',
  actorId = '',
  actorName = '',
  action = '',
  targetType = '',
  targetId = '',
  summary = '',
  ip = '',
  now = Date.now()
} = {}) {
  if (!db || !action) return;
  try {
    await ensureHarnessTables(db);
    const res = await db.prepare(`
      INSERT INTO api_audit_logs (
        timestamp, actor_type, actor_id, actor_name, action, target_type, target_id, summary, ip
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      now,
      stripControlChars(actorType, 32),
      stripControlChars(actorId, 64),
      stripControlChars(actorName, 80),
      stripControlChars(action, 64),
      stripControlChars(targetType, 32),
      stripControlChars(targetId, 128),
      stripControlChars(summary, 500),
      stripControlChars(ip, 64)
    ).run();

    const lastRowId = Number(res?.meta?.last_row_id || 0);
    if (lastRowId > AUDIT_LOG_MAX_ROWS && lastRowId % AUDIT_LOG_PRUNE_EVERY === 0) {
      await db.prepare('DELETE FROM api_audit_logs WHERE id <= ?')
        .bind(lastRowId - AUDIT_LOG_MAX_ROWS)
        .run();
    } else if (!res?.meta?.last_row_id) {
      // Fallback for test environments whose D1 mock omits meta.last_row_id
      await db.prepare(`
        DELETE FROM api_audit_logs
        WHERE id NOT IN (SELECT id FROM api_audit_logs ORDER BY id DESC LIMIT ?)
      `).bind(AUDIT_LOG_MAX_ROWS).run();
    }
  } catch (e) {
    console.warn('[HarnessAudit] Failed to record audit log:', e?.message || e);
  }
}

export async function listAuditLogs(db, { limit = 50, action = '', targetType = '' } = {}) {
  const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 50));
  const cleanAction = stripControlChars(action, 64);
  const cleanTargetType = stripControlChars(targetType, 32);

  const conditions = [];
  const binds = [];
  if (cleanAction) {
    conditions.push('action = ?');
    binds.push(cleanAction);
  }
  if (cleanTargetType) {
    conditions.push('target_type = ?');
    binds.push(cleanTargetType);
  }
  binds.push(safeLimit);

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  try {
    const res = await db.prepare(
      `SELECT id, timestamp, actor_type, actor_id, actor_name, action, target_type, target_id, summary, ip
       FROM api_audit_logs ${whereSql}
       ORDER BY id DESC LIMIT ?`
    ).bind(...binds).all();
    return Array.isArray(res?.results) ? res.results : [];
  } catch (e) {
    if (isMissingTableError(e)) return [];
    throw e;
  }
}

// ============================================================================
// 4. Cloudflare DDNS Per-Server Configs (server_ddns_configs)
// ============================================================================

const VALID_DDNS_RECORD_TYPES = new Set(['A', 'AAAA', 'both']);

export function createEmptyDdnsConfig(serverId = '') {
  return {
    server_id: String(serverId || ''),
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
}

function normalizeDdnsRecordTypes(raw, fallback = 'both') {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  const upper = s.toUpperCase();
  if (upper === 'A') return 'A';
  if (upper === 'AAAA') return 'AAAA';
  if (upper === 'BOTH' || upper === 'A,AAAA' || upper === 'AAAA,A' || upper === 'A+AAAA') return 'both';
  return VALID_DDNS_RECORD_TYPES.has(s) ? s : null;
}

function normalizeSingleFqdn(raw) {
  const cleaned = stripControlChars(raw, 253).toLowerCase().replace(/\.$/, '');
  if (!cleaned) return { valid: true, value: '' };
  if (cleaned.length > 253 || !cleaned.includes('.')) {
    return { valid: false, value: '' };
  }
  const labels = cleaned.split('.');
  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
      return { valid: false, value: '' };
    }
  }
  return { valid: true, value: cleaned };
}

export function parseDdnsDomains(raw) {
  if (Array.isArray(raw)) {
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      for (const part of parseDdnsDomains(item)) {
        if (!seen.has(part)) {
          seen.add(part);
          out.push(part);
        }
      }
    }
    return out;
  }
  const text = String(raw || '').trim();
  if (!text) return [];
  const parts = text.split(/[,;\n\r\t ]+/).map(s => s.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    if (!seen.has(part)) {
      seen.add(part);
      out.push(part);
    }
  }
  return out;
}

function rowToDdnsConfig(row) {
  if (!row) return createEmptyDdnsConfig();
  const rt = normalizeDdnsRecordTypes(row.record_types, 'both') || 'both';
  const ttlNum = Number.parseInt(row.ttl, 10);
  const domains = parseDdnsDomains(row.domain);
  return {
    server_id: String(row.server_id || ''),
    enabled: Number(row.enabled) === 1 || row.enabled === true,
    domain: domains.join(','),
    domains,
    record_types: rt,
    proxied: Number(row.proxied) === 1 || row.proxied === true,
    ttl: Number.isFinite(ttlNum) && (ttlNum === 1 || (ttlNum >= 60 && ttlNum <= 86400)) ? ttlNum : 1,
    zone_id: String(row.zone_id || ''),
    last_synced_ipv4: String(row.last_synced_ipv4 || ''),
    last_synced_ipv6: String(row.last_synced_ipv6 || ''),
    last_synced_at: Number(row.last_synced_at) || 0,
    last_trigger: String(row.last_trigger || ''),
    last_status: String(row.last_status || ''),
    last_error: String(row.last_error || ''),
    updated_at: Number(row.updated_at) || 0
  };
}

export function normalizeDdnsDomain(raw) {
  const parts = parseDdnsDomains(raw);
  if (parts.length === 0) return { valid: true, value: '', domains: [] };
  if (parts.length > 20) return { valid: false, value: '', domains: [] };
  const validDomains = [];
  for (const item of parts) {
    const check = normalizeSingleFqdn(item);
    if (!check.valid || !check.value) {
      return { valid: false, value: '', domains: [] };
    }
    validDomains.push(check.value);
  }
  return { valid: true, value: validDomains.join(','), domains: validDomains };
}

export async function loadCachedDdnsMap(db, now = Date.now()) {
  const state = getDbState(db);
  if (state.ddnsMap && (now - state.ddnsLoadedAt) < HARNESS_CACHE_TTL_MS) {
    return state.ddnsMap;
  }

  try {
    const res = await db.prepare(
      `SELECT server_id, enabled, domain, record_types, proxied, ttl, zone_id,
              last_synced_ipv4, last_synced_ipv6, last_synced_at,
              last_trigger, last_status, last_error, updated_at
       FROM server_ddns_configs`
    ).all();
    const map = new Map();
    if (Array.isArray(res?.results)) {
      for (const row of res.results) {
        const cfg = rowToDdnsConfig(row);
        if (cfg.server_id) map.set(cfg.server_id, cfg);
      }
    }
    state.ddnsMap = map;
    state.ddnsLoadedAt = now;
    return map;
  } catch (e) {
    if (isMissingTableError(e)) {
      const empty = new Map();
      state.ddnsMap = empty;
      state.ddnsLoadedAt = now;
      return empty;
    }
    throw e;
  }
}

export async function getServerDdnsConfig(db, serverId) {
  const id = stripControlChars(serverId, 64);
  if (!id) return createEmptyDdnsConfig();
  const map = await loadCachedDdnsMap(db);
  const found = map.get(id);
  return found ? { ...found } : createEmptyDdnsConfig(id);
}

export async function listServerDdnsConfigs(db) {
  const map = await loadCachedDdnsMap(db);
  return Array.from(map.values()).map(item => ({ ...item }));
}

export async function upsertServerDdnsConfig(db, serverId, patch = {}, now = Date.now()) {
  const id = stripControlChars(serverId, 64);
  if (!id) return { ok: false, error: 'invalidServerId' };
  const existing = await getServerDdnsConfig(db, id);

  const next = { ...existing, server_id: id, updated_at: now };

  if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
    next.enabled = Boolean(patch.enabled && patch.enabled !== 'false' && patch.enabled !== '0');
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'domains') || Object.prototype.hasOwnProperty.call(patch, 'domain')) {
    const rawDomainInput = Object.prototype.hasOwnProperty.call(patch, 'domains') ? patch.domains : patch.domain;
    const check = normalizeDdnsDomain(rawDomainInput);
    if (!check.valid) return { ok: false, error: 'invalidDdnsDomain' };
    if (check.value !== existing.domain) {
      // Domain list changed: clear previous sync watermark so next sync writes to all domains
      next.last_synced_ipv4 = '';
      next.last_synced_ipv6 = '';
      next.last_status = '';
      next.last_error = '';
    }
    next.domain = check.value;
    next.domains = check.domains;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'record_types')) {
    const rt = normalizeDdnsRecordTypes(patch.record_types, null);
    if (!rt) return { ok: false, error: 'invalidDdnsRecordType' };
    next.record_types = rt;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'proxied')) {
    next.proxied = Boolean(patch.proxied && patch.proxied !== 'false' && patch.proxied !== '0');
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'ttl')) {
    const ttlNum = Number.parseInt(patch.ttl, 10);
    if (!Number.isFinite(ttlNum) || (ttlNum !== 1 && (ttlNum < 60 || ttlNum > 86400))) {
      return { ok: false, error: 'invalidDdnsTtl' };
    }
    next.ttl = ttlNum;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'zone_id')) {
    next.zone_id = stripControlChars(patch.zone_id, 64);
  }
  if (next.enabled && !next.domain) {
    return { ok: false, error: 'ddnsDomainRequired' };
  }

  await ensureHarnessTables(db);
  await db.prepare(`
    INSERT INTO server_ddns_configs (
      server_id, enabled, domain, record_types, proxied, ttl, zone_id,
      last_synced_ipv4, last_synced_ipv6, last_synced_at,
      last_trigger, last_status, last_error, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET
      enabled = excluded.enabled,
      domain = excluded.domain,
      record_types = excluded.record_types,
      proxied = excluded.proxied,
      ttl = excluded.ttl,
      zone_id = excluded.zone_id,
      last_synced_ipv4 = excluded.last_synced_ipv4,
      last_synced_ipv6 = excluded.last_synced_ipv6,
      last_synced_at = excluded.last_synced_at,
      last_trigger = excluded.last_trigger,
      last_status = excluded.last_status,
      last_error = excluded.last_error,
      updated_at = excluded.updated_at
  `).bind(
    id,
    next.enabled ? 1 : 0,
    next.domain,
    next.record_types,
    next.proxied ? 1 : 0,
    next.ttl,
    next.zone_id,
    next.last_synced_ipv4,
    next.last_synced_ipv6,
    next.last_synced_at,
    next.last_trigger,
    next.last_status,
    next.last_error,
    now
  ).run();

  invalidateDdnsCache(db);
  return { ok: true, config: next };
}

export async function updateServerDdnsSyncState(db, serverId, statePatch = {}, now = Date.now()) {
  const id = stripControlChars(serverId, 64);
  if (!id) return false;
  const existing = await getServerDdnsConfig(db, id);
  const next = {
    ...existing,
    server_id: id,
    last_synced_ipv4: statePatch.last_synced_ipv4 !== undefined ? stripControlChars(statePatch.last_synced_ipv4, 64) : existing.last_synced_ipv4,
    last_synced_ipv6: statePatch.last_synced_ipv6 !== undefined ? stripControlChars(statePatch.last_synced_ipv6, 64) : existing.last_synced_ipv6,
    last_synced_at: statePatch.last_synced_at !== undefined ? Number(statePatch.last_synced_at) || now : existing.last_synced_at,
    last_trigger: statePatch.last_trigger !== undefined ? stripControlChars(statePatch.last_trigger, 16) : existing.last_trigger,
    last_status: statePatch.last_status !== undefined ? stripControlChars(statePatch.last_status, 24) : existing.last_status,
    last_error: statePatch.last_error !== undefined ? stripControlChars(statePatch.last_error, 400) : existing.last_error,
    updated_at: now
  };

  await ensureHarnessTables(db);
  await db.prepare(`
    UPDATE server_ddns_configs
    SET last_synced_ipv4 = ?, last_synced_ipv6 = ?, last_synced_at = ?,
        last_trigger = ?, last_status = ?, last_error = ?, updated_at = ?
    WHERE server_id = ?
  `).bind(
    next.last_synced_ipv4,
    next.last_synced_ipv6,
    next.last_synced_at,
    next.last_trigger,
    next.last_status,
    next.last_error,
    now,
    id
  ).run();

  const state = getDbState(db);
  if (state.ddnsMap) {
    state.ddnsMap.set(id, next);
  }
  return true;
}

export async function deleteServerDdnsConfig(db, serverId) {
  const id = stripControlChars(serverId, 64);
  if (!id) return;
  try {
    await db.prepare('DELETE FROM server_ddns_configs WHERE server_id = ?').bind(id).run();
    invalidateDdnsCache(db);
  } catch (e) {
    if (!isMissingTableError(e)) throw e;
  }
}
