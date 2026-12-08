import {
  DEFAULT_SITE_TITLE,
  JWT_SECRET_MIN_LENGTH,
  SITE_SETTINGS_CACHE_TTL_MS
} from './config.js';
import { normalizePct } from './traffic.js';
import {
  AUTO_LANGUAGE,
  DEFAULT_NOTIFICATION_LANGUAGE,
  normalizeLanguagePreference,
  normalizeNotificationLanguagePreference
} from '../shared/languages.js';

export const APPEARANCE_FIELDS = ['site_title', 'custom_bg', 'custom_bg_mobile', 'favicon', 'custom_head', 'custom_script', 'csp_static', 'csp_api', 'csp_frame_ancestors', 'csp_admin_frame_ancestors', 'display_mode', 'preferred_theme', 'default_language', 'admin_theme', 'theme_options'];

export const BUILTIN_ADMIN_THEMES = ['builtin'];
export const ADMIN_THEME_FOLLOW = 'follow';

export const SITE_FIELDS = ['auto_discovery', 'is_public', 'show_price', 'show_expire', 'show_tf', 'show_three_net_details', 'wss_report_enabled', 'wss_report_hours', 'frontend_ws_timeout_minutes', 'long_history_points', 'tg_notify', 'tg_bot_token', 'tg_chat_id', 'notification_timezone', 'notification_language', 'expire_notification_time', 'notification_webhook_enabled', 'notification_webhook_url', 'notification_webhook_method', 'notification_webhook_format', 'notification_webhook_headers', 'notification_webhook_body', 'notification_template', 'turnstile_enabled', 'turnstile_login_enabled', 'turnstile_site_key', 'turnstile_secret_key', 'jwt_secret', 'username', 'password', 'cloudflare_account_id', 'cloudflare_token', 'cf_dns_enabled', 'cf_dns_token', 'cf_dns_reuse_cf_token', 'cf_dns_zone_id', 'cf_dns_notify', 'custom_ct', 'custom_cu', 'custom_cm', 'custom_bd', 'node_1', 'node_2', 'node_3', 'node_4', 'custom_ct_name', 'custom_cu_name', 'custom_cm_name', 'custom_bd_name', 'node_1_name', 'node_2_name', 'node_3_name', 'node_4_name', 'expire_reminder', 'resource_alert_rules', 'traffic_alert_threshold', 'theme_url', 'servers_optimized', 'ua', 'app_password'];

// 导出/导入服务器时一并迁移站点与外观设置。以下字段与当前部署的环境强绑定，
// 直接覆盖会让目标站点无法登录、探针失联或告警错位，因此既不导出也不导入：
// - username/password/jwt_secret：覆盖后旧凭据失效，当前登录会被强制退出
// - turnstile_*：站点密钥绑定域名白名单，覆盖后未加白的新域名会直接不可访问
// - ua：自定义 UA 通常配套域名防护规则，覆盖后上报全部失败，机器全部掉线
// - app_password：第三方 App 的共享口令，覆盖后旧口令立即失效、新口令扩散到别的站点
// - resource_alert_rules：规则里存的是服务器 ID，跨站点覆盖后 ID 对不上
// - csp_static/csp_api：CSP 白名单按域名配置，跨站点覆盖会拦掉本站静态资源与接口
// - servers_optimized：历史分区迁移完成标记，跨库覆盖会让目标库重排 history_partition_id
// Cloudflare 账号/令牌按需求保留在导入导出内（同账号迁移时需要一起带走）。
export const SETTINGS_EXCLUDED_FIELDS = [
  'username',
  'password',
  'jwt_secret',
  'turnstile_enabled',
  'turnstile_login_enabled',
  'turnstile_site_key',
  'turnstile_secret_key',
  'ua',
  'app_password',
  'cf_dns_token',
  'resource_alert_rules',
  'csp_static',
  'csp_api',
  'csp_frame_ancestors',
  'csp_admin_frame_ancestors',
  'servers_optimized'
];

export const IMPORTABLE_SITE_FIELDS = SITE_FIELDS.filter((field) => !SETTINGS_EXCLUDED_FIELDS.includes(field));
export const IMPORTABLE_APPEARANCE_FIELDS = APPEARANCE_FIELDS.filter((field) => !SETTINGS_EXCLUDED_FIELDS.includes(field));

export const DEFAULT_USER_AGENT = 'cfsm';
export const USER_AGENT_MAX_LENGTH = 100;
export const APP_PASSWORD_MIN_LENGTH = 16;
export const APP_PASSWORD_MAX_LENGTH = 32;
export const TG_NOTIFY_MINUTES_MIN = 2;
export const TG_NOTIFY_MINUTES_MAX = 30;
export const TG_NOTIFY_LEGACY_TRUE_MINUTES = 5;
export const EXPIRE_REMINDER_DAYS_MAX = 365;
export const LONG_HISTORY_POINT_OPTIONS = [60, 120, 180, 240];
export const DEFAULT_LONG_HISTORY_POINTS = 120;
export const FRONTEND_WS_TIMEOUT_MINUTES_MAX = 1440;
export const DEFAULT_NOTIFICATION_TIMEZONE = 'UTC';
export { DEFAULT_NOTIFICATION_LANGUAGE };
export const DEFAULT_EXPIRE_NOTIFICATION_TIME = '12';
export const ALL_WSS_REPORT_HOURS = Object.freeze(Array.from({ length: 24 }, (_, hour) => hour));
export const RESOURCE_ALERT_WINDOW_MIN = 5;
export const RESOURCE_ALERT_WINDOW_MAX = 10;
export const RESOURCE_ALERT_MODE_CONTINUOUS = 'continuous';
export const RESOURCE_ALERT_MODE_AVERAGE = 'average';
export const RESOURCE_ALERT_RULES_MAX = 20;
export const DEFAULT_NOTIFICATION_TEMPLATE = '{{emoji}}【CF Server Monitor】{{event}}\n\n{{message}}\n\n{{time}}';
export const DEFAULT_NOTIFICATION_WEBHOOK_BODY = '{\n  "title": "{{emoji}} {{event}}",\n  "content": "{{notification}}"\n}';
const LEGACY_DEFAULT_NOTIFICATION_TEMPLATES = [
  '{{emoji}}【CF Server Monitor】{{event}}\n\n{{message}}\n\n时间: {{time}}',
  '{{emoji}}【CF Server Monitor】{{event}}\n服务器: {{client}}\n详情:\n{{message}}\n时间: {{time}}',
  '事件: {{event}}\n服务名: {{client}}\n消息: {{message}}\n时间: {{time}}',
  '【CF Server Monitor】{{event}}\n服务器: {{client}}\n数量: {{count}}\n详情:\n{{message}}\n时间: {{time}}',
  '{{emoji}}【CF Server Monitor】{{event}}\n服务器: {{client}}\n数量: {{count}}\n详情:\n{{message}}\n时间: {{time}}'
];
const LEGACY_DEFAULT_NOTIFICATION_WEBHOOK_BODIES = [
  '{\n  "event": "{{event}}",\n  "client": "{{client}}",\n  "message": "{{message}}",\n  "time": "{{time}}"\n}',
  '{\n  "title": "{{title}}",\n  "event": "{{event}}",\n  "client": "{{client}}",\n  "clients": "{{clients}}",\n  "count": "{{count}}",\n  "message": "{{message}}",\n  "notification": "{{notification}}",\n  "time": "{{time}}"\n}',
  '{\n  "title": "{{event}}",\n  "content": "{{notification}}"\n}'
];
export const NOTIFICATION_WEBHOOK_METHODS = ['GET', 'POST'];
export const NOTIFICATION_WEBHOOK_FORMATS = ['json', 'form', 'text'];
export const RESOURCE_ALERT_METRIC_CPU = 'cpu';
export const RESOURCE_ALERT_METRIC_RAM = 'ram';
export const RESOURCE_ALERT_METRIC_DISK = 'disk';
export const RESOURCE_ALERT_METRIC_NET_IN = 'netIn';
export const RESOURCE_ALERT_METRIC_NET_OUT = 'netOut';
export const RESOURCE_ALERT_METRIC_TCP_CONN = 'tcpConn';
export const RESOURCE_ALERT_METRIC_UDP_CONN = 'udpConn';
export const RESOURCE_ALERT_METRICS = [
  RESOURCE_ALERT_METRIC_CPU,
  RESOURCE_ALERT_METRIC_RAM,
  RESOURCE_ALERT_METRIC_DISK,
  RESOURCE_ALERT_METRIC_NET_IN,
  RESOURCE_ALERT_METRIC_NET_OUT,
  RESOURCE_ALERT_METRIC_TCP_CONN,
  RESOURCE_ALERT_METRIC_UDP_CONN
];
// 连接数类指标的阈值是绝对数量，不是百分比或 Mbps。
const RESOURCE_ALERT_CONNECTION_METRICS = [
  RESOURCE_ALERT_METRIC_TCP_CONN,
  RESOURCE_ALERT_METRIC_UDP_CONN
];
const RESOURCE_ALERT_CONNECTION_THRESHOLD_MAX = 10000000;
const BYTES_PER_MEGABIT = 1000 * 1000 / 8;
let cachedSiteSettings = null;
let siteSettingsCacheExpiry = 0;
let cachedAppearanceOptions = null;
let appearanceOptionsCacheExpiry = 0;

const defaults = {
  site_title: DEFAULT_SITE_TITLE,
  custom_bg: '',
  custom_bg_mobile: '',
  favicon: '',
  custom_head: '',
  custom_script: '',
  csp_static: '',
  csp_api: '',
  csp_frame_ancestors: '',
  csp_admin_frame_ancestors: '',
  display_mode: 'ring',
  preferred_theme: 'auto',
  default_language: 'auto',
  admin_theme: 'builtin',
  theme_options: {},
  auto_discovery: 'false',
  is_public: 'true',
  show_price: 'true',
  show_expire: 'true',
  show_tf: 'true',
  show_three_net_details: 'true',
  wss_report_enabled: 'true',
  wss_report_hours: [...ALL_WSS_REPORT_HOURS],
  frontend_ws_timeout_minutes: '0',
  long_history_points: String(DEFAULT_LONG_HISTORY_POINTS),
  tg_notify: '0',
  tg_bot_token: '',
  tg_chat_id: '',
  notification_timezone: DEFAULT_NOTIFICATION_TIMEZONE,
  notification_language: DEFAULT_NOTIFICATION_LANGUAGE,
  expire_notification_time: DEFAULT_EXPIRE_NOTIFICATION_TIME,
  notification_webhook_enabled: 'false',
  notification_webhook_url: '',
  notification_webhook_method: 'POST',
  notification_webhook_format: 'json',
  notification_webhook_headers: '',
  notification_webhook_body: DEFAULT_NOTIFICATION_WEBHOOK_BODY,
  notification_template: DEFAULT_NOTIFICATION_TEMPLATE,
  turnstile_enabled: 'false',
  turnstile_login_enabled: 'false',
  turnstile_site_key: '',
  turnstile_secret_key: '',
  jwt_secret: '',
  cloudflare_account_id: '',
  cloudflare_token: '',
  cf_dns_enabled: 'false',
  cf_dns_token: '',
  cf_dns_reuse_cf_token: 'false',
  cf_dns_zone_id: '',
  cf_dns_notify: 'true',
  custom_ct: 'gd-ct-dualstack.ip.zstaticcdn.com',
  custom_cu: 'gd-cu-dualstack.ip.zstaticcdn.com',
  custom_cm: 'gd-cm-dualstack.ip.zstaticcdn.com',
  custom_bd: '',
  node_1: '',
  node_2: '',
  node_3: '',
  node_4: '',
  custom_ct_name: '电信',
  custom_cu_name: '联通',
  custom_cm_name: '移动',
  custom_bd_name: 'BGP',
  node_1_name: 'Node 1',
  node_2_name: 'Node 2',
  node_3_name: 'Node 3',
  node_4_name: 'Node 4',
  expire_reminder: '0',
  resource_alert_rules: [],
  traffic_alert_threshold: '0',
  theme_url: '',
  servers_optimized: 'false',
  ua: DEFAULT_USER_AGENT,
  app_password: ''
};

export function normalizeLongHistoryPoints(value) {
  const points = Number(value);
  return String(
    LONG_HISTORY_POINT_OPTIONS.includes(points)
      ? points
      : DEFAULT_LONG_HISTORY_POINTS
  );
}

// 自定义 UA 会同时出现在四个载体上：上报请求头、/update 响应头、agent 的 config.conf、
// 安装命令（shell / PowerShell / docker -e）。因此只放行一套在所有载体上都安全的字符：
// 字母、数字、空格，以及 . _ - / , : ; ( ) + = @ # * ? ~
// 排除项及其原因：引号和反斜杠破坏 KV 格式；单引号破坏 shell 引号；反引号/$/&/|/<>/^ 破坏
// shell 语义；% 会被误当转义；! 在部分 shell 有历史展开；非 ASCII 会让 header 写入直接报错。
const USER_AGENT_ALLOWED_RE = /^[A-Za-z0-9 _.\-/,:;()+=@#*?~]+$/;

export function validateUserAgent(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { valid: true, value: DEFAULT_USER_AGENT };
  if (raw.length > USER_AGENT_MAX_LENGTH) return { valid: false, value: DEFAULT_USER_AGENT };
  if (!USER_AGENT_ALLOWED_RE.test(raw)) {
    return { valid: false, value: DEFAULT_USER_AGENT };
  }
  return { valid: true, value: raw };
}

export function sanitizeUserAgent(value) {
  const result = validateUserAgent(value);
  return result.valid ? result.value : DEFAULT_USER_AGENT;
}

// 第三方 App / iOS 小组件使用的共享口令：留空表示不启用，启用时必须 16-32 位。
// 只允许可见 ASCII 且不含空格，保证能原样放进请求头。
const APP_PASSWORD_ALLOWED_RE = /^[\x21-\x7E]+$/;

export function validateAppPassword(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { valid: true, value: '' };
  if (raw.length < APP_PASSWORD_MIN_LENGTH || raw.length > APP_PASSWORD_MAX_LENGTH) {
    return { valid: false, value: '' };
  }
  if (!APP_PASSWORD_ALLOWED_RE.test(raw)) {
    return { valid: false, value: '' };
  }
  return { valid: true, value: raw };
}

// 读到非法值（例如手改库、旧数据）时按未启用处理，避免带着异常值继续放行。
export function normalizeAppPassword(value) {
  const result = validateAppPassword(value);
  return result.valid ? result.value : '';
}

export function normalizeFrontendWsTimeoutMinutes(value) {
  const minutes = Number(value);
  return String(
    Number.isInteger(minutes) && minutes >= 0 && minutes <= FRONTEND_WS_TIMEOUT_MINUTES_MAX
      ? minutes
      : 0
  );
}

export function normalizeTgNotify(value) {
  if (value === true || value === 'true') return String(TG_NOTIFY_LEGACY_TRUE_MINUTES);
  if (
    value === false ||
    value === 'false' ||
    value === undefined ||
    value === null ||
    value === ''
  ) {
    return '0';
  }

  const minutes = Number(value);
  if (
    Number.isInteger(minutes) &&
    (minutes === 0 || (minutes >= TG_NOTIFY_MINUTES_MIN && minutes <= TG_NOTIFY_MINUTES_MAX))
  ) {
    return String(minutes);
  }

  return '0';
}

export function getTgNotifyMinutes(value) {
  return Number(normalizeTgNotify(value));
}

export function normalizeExpireReminder(value) {
  if (value === true || value === 'true') return String(EXPIRE_REMINDER_DAYS_MAX);
  if (
    value === false ||
    value === 'false' ||
    value === undefined ||
    value === null ||
    value === ''
  ) {
    return '0';
  }

  const days = Number(value);
  if (Number.isInteger(days) && days >= 0 && days <= EXPIRE_REMINDER_DAYS_MAX) {
    return String(days);
  }

  return '0';
}

export function getExpireReminderDays(value) {
  return Number(normalizeExpireReminder(value));
}

// 月流量告警全局阈值：百分比整数，夹 0..100（'0'/''=关闭），以字符串存储与其它数值设置一致
export function normalizeTrafficAlertThreshold(value) {
  return String(normalizePct(value));
}

export function normalizeNotificationTimezone(value) {
  const timezone = String(value || '').trim();
  if (!timezone || timezone.length > 64) return DEFAULT_NOTIFICATION_TIMEZONE;

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date(0));
    return timezone;
  } catch (_) {
    return DEFAULT_NOTIFICATION_TIMEZONE;
  }
}

export function normalizeExpireNotificationTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return DEFAULT_EXPIRE_NOTIFICATION_TIME;
  const legacyTimeMatch = raw.match(/^([01]?\d|2[0-3]):[0-5]\d$/);
  const hour = Number(legacyTimeMatch ? legacyTimeMatch[1] : raw);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23
    ? String(hour)
    : DEFAULT_EXPIRE_NOTIFICATION_TIME;
}

export function normalizeNotificationWebhookMethod(value) {
  const method = String(value || '').trim().toUpperCase();
  return NOTIFICATION_WEBHOOK_METHODS.includes(method) ? method : 'POST';
}

export function normalizeNotificationWebhookFormat(value) {
  const format = String(value || '').trim().toLowerCase();
  return NOTIFICATION_WEBHOOK_FORMATS.includes(format) ? format : 'json';
}

export function normalizeNotificationWebhookHeaders(value) {
  return String(value || '').slice(0, 4000);
}

export function normalizeNotificationWebhookBody(value) {
  const body = String(value || '').trim();
  if (LEGACY_DEFAULT_NOTIFICATION_WEBHOOK_BODIES.includes(body)) {
    return DEFAULT_NOTIFICATION_WEBHOOK_BODY;
  }
  return (body || DEFAULT_NOTIFICATION_WEBHOOK_BODY).slice(0, 8000);
}

export function normalizeNotificationTemplate(value) {
  const template = String(value || '').trim();
  if (LEGACY_DEFAULT_NOTIFICATION_TEMPLATES.includes(template)) {
    return DEFAULT_NOTIFICATION_TEMPLATE;
  }
  return (template || DEFAULT_NOTIFICATION_TEMPLATE).slice(0, 4000);
}

export function normalizeResourceAlertWindowMinutes(value) {
  const minutes = Number(value);
  if (
    Number.isInteger(minutes) &&
    (minutes === 0 || (minutes >= RESOURCE_ALERT_WINDOW_MIN && minutes <= RESOURCE_ALERT_WINDOW_MAX))
  ) {
    return String(minutes);
  }
  return '0';
}

export function normalizeResourceAlertIntervalMinutes(value) {
  const normalized = normalizeResourceAlertWindowMinutes(value);
  return normalized === '0' ? String(RESOURCE_ALERT_WINDOW_MIN) : normalized;
}

export function normalizeResourceAlertPercent(value) {
  if (value === undefined || value === null || value === '') return '0';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100) return '0';
  return String(Math.round(number * 100) / 100);
}

export function normalizeResourceAlertMbps(value) {
  if (value === undefined || value === null || value === '') return '0';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100000) return '0';
  return String(Math.round(number * 100) / 100);
}

function normalizeResourceAlertConnectionCount(value) {
  if (value === undefined || value === null || value === '') return '0';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > RESOURCE_ALERT_CONNECTION_THRESHOLD_MAX) return '0';
  return String(Math.round(number));
}

function isResourceAlertConnectionMetric(metric) {
  return RESOURCE_ALERT_CONNECTION_METRICS.includes(metric);
}

export function normalizeResourceAlertMode(value) {
  const mode = String(value || '').trim().toLowerCase();
  return mode === RESOURCE_ALERT_MODE_CONTINUOUS
    ? RESOURCE_ALERT_MODE_CONTINUOUS
    : RESOURCE_ALERT_MODE_AVERAGE;
}

export function normalizeResourceAlertMetric(value) {
  const metric = String(value || '').trim();
  return RESOURCE_ALERT_METRICS.includes(metric) ? metric : RESOURCE_ALERT_METRIC_CPU;
}

function parseResourceAlertRulesValue(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function hasExplicitResourceAlertRulesValue(value) {
  if (Array.isArray(value)) return true;
  return typeof value === 'string' && value.trim() !== '';
}

function normalizeResourceAlertRuleId(value, index) {
  const id = String(value || '').trim().replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 64);
  return id || `rule_${index + 1}`;
}

function normalizeResourceAlertRuleName(value, metric, index) {
  const name = String(value || '').trim().slice(0, 80);
  if (name) return name;
  const labels = {
    [RESOURCE_ALERT_METRIC_CPU]: 'CPU',
    [RESOURCE_ALERT_METRIC_RAM]: 'RAM',
    [RESOURCE_ALERT_METRIC_DISK]: 'DISK',
    [RESOURCE_ALERT_METRIC_NET_IN]: 'NET In',
    [RESOURCE_ALERT_METRIC_NET_OUT]: 'NET Out',
    [RESOURCE_ALERT_METRIC_TCP_CONN]: 'TCP Conn',
    [RESOURCE_ALERT_METRIC_UDP_CONN]: 'UDP Conn'
  };
  return `${labels[metric] || 'Resource'} Alert ${index + 1}`;
}

function normalizeResourceAlertServers(value) {
  const source = Array.isArray(value)
    ? value
    : (Array.isArray(value?.servers) ? value.servers : []);
  const seen = new Set();
  const servers = [];
  for (const item of source) {
    const id = String(item || '').trim();
    if (!id || id.length > 64 || !/^[A-Za-z0-9._:-]+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    servers.push(id);
  }
  return servers.slice(0, 1000);
}

function getDefaultResourceAlertThreshold(metric) {
  if (isResourceAlertConnectionMetric(metric)) return '1000';
  return metric === RESOURCE_ALERT_METRIC_NET_IN || metric === RESOURCE_ALERT_METRIC_NET_OUT
    ? '100'
    : '80';
}

export function normalizeResourceAlertThreshold(value, metric) {
  const fallback = getDefaultResourceAlertThreshold(metric);
  let normalized;
  if (isResourceAlertConnectionMetric(metric)) {
    normalized = normalizeResourceAlertConnectionCount(value);
  } else if (metric === RESOURCE_ALERT_METRIC_NET_IN || metric === RESOURCE_ALERT_METRIC_NET_OUT) {
    normalized = normalizeResourceAlertMbps(value);
  } else {
    normalized = normalizeResourceAlertPercent(value);
  }
  return Number(normalized) > 0 ? normalized : fallback;
}

export function normalizeResourceAlertRule(rule, index = 0) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return null;
  const metric = normalizeResourceAlertMetric(rule.metric);
  const intervalMinutes = normalizeResourceAlertIntervalMinutes(
    rule.intervalMinutes ?? rule.windowMinutes ?? rule.interval ?? rule.minutes
  );

  return {
    id: normalizeResourceAlertRuleId(rule.id, index),
    name: normalizeResourceAlertRuleName(rule.name, metric, index),
    metric,
    threshold: normalizeResourceAlertThreshold(rule.threshold, metric),
    servers: normalizeResourceAlertServers(rule.servers ?? rule.serverIds),
    intervalMinutes,
    mode: normalizeResourceAlertMode(rule.mode)
  };
}

export function normalizeResourceAlertRules(value) {
  const explicitRulesValue = hasExplicitResourceAlertRulesValue(value);
  const source = parseResourceAlertRulesValue(value);
  const seenIds = new Set();
  const rules = source
    .slice(0, RESOURCE_ALERT_RULES_MAX)
    .map((rule, index) => normalizeResourceAlertRule(rule, index))
    .filter(Boolean)
    .map((rule, index) => {
      let id = rule.id;
      if (seenIds.has(id)) {
        const suffix = `_${index + 1}`;
        id = `${id.slice(0, Math.max(0, 64 - suffix.length))}${suffix}`;
        let attempt = index + 1;
        while (seenIds.has(id)) {
          attempt += 1;
          const nextSuffix = `_${attempt}`;
          id = `${rule.id.slice(0, Math.max(0, 64 - nextSuffix.length))}${nextSuffix}`;
        }
      }
      seenIds.add(id);
      return { ...rule, id };
    });

  if (rules.length > 0 || explicitRulesValue) return rules;
  return [];
}

export function getResourceAlertRuleThresholds(rule) {
  const metric = normalizeResourceAlertMetric(rule?.metric);
  const threshold = Number(normalizeResourceAlertThreshold(rule?.threshold, metric));
  return {
    cpuPercent: metric === RESOURCE_ALERT_METRIC_CPU ? threshold : 0,
    ramPercent: metric === RESOURCE_ALERT_METRIC_RAM ? threshold : 0,
    diskPercent: metric === RESOURCE_ALERT_METRIC_DISK ? threshold : 0,
    netInBps: metric === RESOURCE_ALERT_METRIC_NET_IN ? threshold * BYTES_PER_MEGABIT : 0,
    netOutBps: metric === RESOURCE_ALERT_METRIC_NET_OUT ? threshold * BYTES_PER_MEGABIT : 0,
    netTotalBps: 0,
    tcpConn: metric === RESOURCE_ALERT_METRIC_TCP_CONN ? threshold : 0,
    udpConn: metric === RESOURCE_ALERT_METRIC_UDP_CONN ? threshold : 0
  };
}

export function getResourceAlertConfig(settings = {}) {
  const rules = normalizeResourceAlertRules(settings.resource_alert_rules, settings);

  return {
    enabled: rules.length > 0,
    rules,
    hasRules: rules.length > 0
  };
}

export function generateRandomSecret(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let result = '';
  for (const byte of bytes) {
    result += byte.toString(16).padStart(2, '0');
  }
  return result;
}

export function isValidJwtSecret(secret) {
  return typeof secret === 'string' && secret.length >= JWT_SECRET_MIN_LENGTH;
}

function tryParseJSON(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch (e) {
    return null;
  }
}

function copyFields(target, source, fields) {
  if (!source || typeof source !== 'object') return;
  for (const field of fields) {
    if (source[field] !== undefined) {
      target[field] = source[field];
    }
  }
}

export function normalizeDisplayMode(value, fallback = 'bar') {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'list') return 'table';
  if (mode === 'bar' || mode === 'ring' || mode === 'table') return mode;
  return fallback === 'ring' || fallback === 'table' ? fallback : 'bar';
}

export function normalizePreferredTheme(value, fallback = 'auto') {
  const theme = String(value || '').trim().toLowerCase();
  if (theme === 'dark' || theme === 'light' || theme === 'auto') return theme;
  return fallback === 'dark' || fallback === 'light' ? fallback : 'auto';
}

export function normalizeGithubTreeThemeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';

  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return '';
    if (url.username || url.password || url.search || url.hash) return '';

    const parts = url.pathname.split('/').filter(Boolean);
    const ref = parts[3];
    if (
      parts.length < 4 ||
      parts[2] !== 'tree' ||
      !/^[A-Za-z0-9._-]+$/.test(parts[0]) ||
      !/^[A-Za-z0-9._-]+$/.test(parts[1]) ||
      !/^[A-Za-z0-9._-]+$/.test(ref) ||
      parts.some(part => part === '.' || part === '..' || /[%\\]/.test(part))
    ) {
      return '';
    }

    return `https://github.com/${parts.join('/')}`;
  } catch (_) {
    return '';
  }
}

export function validateAdminTheme(value) {
  if (value === undefined || value === null) return 'builtin';
  const raw = String(value).trim();
  if (!raw) return 'builtin';
  const lower = raw.toLowerCase();
  if (lower === 'builtin' || lower === ADMIN_THEME_FOLLOW) {
    return lower;
  }
  const normalizedUrl = normalizeGithubTreeThemeUrl(raw);
  return normalizedUrl || null;
}

export function normalizeAdminTheme(value, fallback = 'builtin') {
  const validated = validateAdminTheme(value);
  return validated !== null ? validated : fallback;
}

export function normalizeDefaultLanguage(value, fallback = AUTO_LANGUAGE) {
  return normalizeLanguagePreference(value, fallback);
}

export function normalizeNotificationLanguage(value) {
  return normalizeNotificationLanguagePreference(value);
}

export function normalizeBooleanSetting(value, fallback = 'false') {
  if (value === true || value === 1) return 'true';
  if (value === false || value === 0) return 'false';
  if (value === null || value === undefined || value === '') {
    return fallback === 'true' ? 'true' : 'false';
  }

  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return 'true';
  if (['false', '0', 'no', 'off'].includes(normalized)) return 'false';
  return fallback === 'true' ? 'true' : 'false';
}

export function normalizeWssReportHours(value) {
  if (value === undefined || value === null || value === '') {
    return [...ALL_WSS_REPORT_HOURS];
  }

  let source = value;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch (_) {
      source = source.split(',').map(item => item.trim()).filter(Boolean);
    }
  }
  if (!Array.isArray(source)) return [...ALL_WSS_REPORT_HOURS];

  return Array.from(new Set(source
    .map(hour => {
      if (typeof hour === 'number') return hour;
      if (typeof hour === 'string' && /^\d{1,2}$/.test(hour.trim())) return Number(hour);
      return NaN;
    })
    .filter(hour => Number.isInteger(hour) && hour >= 0 && hour <= 23)))
    .sort((a, b) => a - b);
}

export function isWssReportConfigured(settings = {}) {
  return normalizeBooleanSetting(settings?.wss_report_enabled) === 'true';
}

export function getWssReportScheduleState(settings = {}, now = Date.now()) {
  const date = now instanceof Date ? now : new Date(now);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;

  if (!isWssReportConfigured(settings)) {
    return {
      configured: false,
      active: false,
      mode: 'disabled',
      reason: 'wss_disabled'
    };
  }

  const hours = normalizeWssReportHours(settings?.wss_report_hours);
  if (hours.length === 0) {
    return {
      configured: true,
      active: false,
      mode: 'inactive',
      reason: 'wss_schedule_empty'
    };
  }

  const currentHour = safeDate.getUTCHours();
  if (hours.includes(currentHour)) {
    return {
      configured: true,
      active: true,
      mode: 'active',
      reason: 'wss_schedule_active'
    };
  }

  return {
    configured: true,
    active: false,
    mode: 'inactive',
    reason: 'wss_schedule_inactive'
  };
}

export function isWssReportEnabled(settings = {}, now = Date.now()) {
  return getWssReportScheduleState(settings, now).active;
}

// 这些字段是在旧版「逐 key 存 settings」方案废弃之后才加入的，库里不可能存在对应的旧行，
// 因此缺失时直接回退默认值即可。把它们排除在 hasMissingFields 之外，避免老部署每次
// 刷新设置缓存都多做一次 SELECT * FROM settings 的兼容查询。
const LEGACY_FALLBACK_EXEMPT_FIELDS = new Set(['ua', 'app_password']);

function hasMissingFields(source, fields) {
  if (!source || typeof source !== 'object') return true;
  return fields.some(field => source[field] === undefined && !LEGACY_FALLBACK_EXEMPT_FIELDS.has(field));
}

async function loadLegacySettings(db, fields) {
  const legacy = {};
  const fieldSet = new Set(fields);
  const { results } = await db.prepare('SELECT * FROM settings').all();
  if (results && results.length > 0) {
    results.forEach(r => {
      if (fieldSet.has(r.key)) {
        legacy[r.key] = r.value;
      }
    });
  }
  return legacy;
}

async function saveJwtSecretIfMissing(db, secret) {
  await db.prepare(`
    INSERT INTO settings (key, value)
    VALUES ('site_options', json_object('jwt_secret', ?))
    ON CONFLICT(key) DO UPDATE SET value = CASE
      WHEN json_valid(value)
        AND typeof(json_extract(value, '$.jwt_secret')) = 'text'
        AND length(json_extract(value, '$.jwt_secret')) >= ?
      THEN value
      WHEN json_valid(value)
      THEN json_set(value, '$.jwt_secret', ?)
      ELSE json_object('jwt_secret', ?)
    END
  `).bind(secret, JWT_SECRET_MIN_LENGTH, secret, secret).run();

  const siteRow = await db.prepare(
    "SELECT value FROM settings WHERE key = 'site_options'"
  ).first();
  const siteOptions = siteRow && siteRow.value
    ? tryParseJSON(siteRow.value)
    : null;

  return isValidJwtSecret(siteOptions?.jwt_secret) ? siteOptions.jwt_secret : secret;
}

async function ensurePersistedJwtSecret(db, result, siteOptions) {
  if (isValidJwtSecret(siteOptions?.jwt_secret)) {
    return siteOptions.jwt_secret;
  }

  const secret = isValidJwtSecret(result.jwt_secret)
    ? result.jwt_secret
    : generateRandomSecret(32);

  return saveJwtSecretIfMissing(db, secret);
}

export async function loadSiteSettings(db, options = {}) {
  const forceRefresh = options === true || Boolean(options && options.forceRefresh);
  const now = Date.now();
  if (!forceRefresh && cachedSiteSettings && now < siteSettingsCacheExpiry) {
    debug('Settings缓存命中');
    return cachedSiteSettings;
  }
  debug('Settings缓存更新');

  const result = { ...defaults };
  let siteOptions = null;

  try {
    const siteRow = await db.prepare(
      "SELECT value FROM settings WHERE key = 'site_options'"
    ).first();
    if (siteRow) {
      const parsed = tryParseJSON(siteRow.value);
      if (parsed) {
        siteOptions = parsed;
      }
    }

    if (hasMissingFields(siteOptions, SITE_FIELDS)) {
      copyFields(result, await loadLegacySettings(db, SITE_FIELDS), SITE_FIELDS);
    }
    copyFields(result, siteOptions, SITE_FIELDS);

    if (!isValidJwtSecret(siteOptions?.jwt_secret) || !isValidJwtSecret(result.jwt_secret)) {
      result.jwt_secret = await ensurePersistedJwtSecret(db, result, siteOptions);
    }
    result.tg_notify = normalizeTgNotify(result.tg_notify);
    result.expire_reminder = normalizeExpireReminder(result.expire_reminder);
    result.long_history_points = normalizeLongHistoryPoints(result.long_history_points);
    result.resource_alert_rules = normalizeResourceAlertRules(result.resource_alert_rules);
    result.auto_discovery = normalizeBooleanSetting(result.auto_discovery);
    result.show_three_net_details = normalizeBooleanSetting(result.show_three_net_details, defaults.show_three_net_details);
    result.wss_report_enabled = normalizeBooleanSetting(result.wss_report_enabled, defaults.wss_report_enabled);
    result.wss_report_hours = normalizeWssReportHours(result.wss_report_hours);
    result.frontend_ws_timeout_minutes = normalizeFrontendWsTimeoutMinutes(result.frontend_ws_timeout_minutes);
    result.notification_webhook_enabled = normalizeBooleanSetting(result.notification_webhook_enabled);
    result.notification_webhook_method = normalizeNotificationWebhookMethod(result.notification_webhook_method);
    result.notification_webhook_format = normalizeNotificationWebhookFormat(result.notification_webhook_format);
    result.notification_webhook_headers = normalizeNotificationWebhookHeaders(result.notification_webhook_headers);
    result.notification_webhook_body = normalizeNotificationWebhookBody(result.notification_webhook_body);
    result.notification_template = normalizeNotificationTemplate(result.notification_template);
    result.notification_timezone = normalizeNotificationTimezone(result.notification_timezone);
    result.notification_language = normalizeNotificationLanguage(result.notification_language);
    result.expire_notification_time = normalizeExpireNotificationTime(result.expire_notification_time);
    result.traffic_alert_threshold = normalizeTrafficAlertThreshold(result.traffic_alert_threshold);
    result.ua = sanitizeUserAgent(result.ua);
    result.app_password = normalizeAppPassword(result.app_password);
    result.cf_dns_enabled = normalizeBooleanSetting(result.cf_dns_enabled, defaults.cf_dns_enabled);
    result.cf_dns_reuse_cf_token = normalizeBooleanSetting(result.cf_dns_reuse_cf_token, defaults.cf_dns_reuse_cf_token);
    result.cf_dns_notify = normalizeBooleanSetting(result.cf_dns_notify, defaults.cf_dns_notify);
    result.cf_dns_token = String(result.cf_dns_token ?? '').trim();
    result.cf_dns_zone_id = String(result.cf_dns_zone_id ?? '').trim();
  } catch (e) {
    console.error('加载站点设置失败:', e);
    if (cachedSiteSettings) {
      // 保留上次配置，避免 D1 抖动把通知等设置重置为默认值。
      // 沿用 120s 刷新间隔，防止缓存过期后每次请求都重试 D1；强制刷新仍可提前恢复。
      siteSettingsCacheExpiry = now + SITE_SETTINGS_CACHE_TTL_MS;
      return cachedSiteSettings;
    }
  }

  cachedSiteSettings = result;
  siteSettingsCacheExpiry = now + SITE_SETTINGS_CACHE_TTL_MS;
  return result;
}

export function clearSiteSettingsCache() {
  cachedSiteSettings = null;
  siteSettingsCacheExpiry = 0;
}

// 外观设置的公共归一化。只处理实际存在的字段：老库可能还靠 legacy 单键存这几项，
// 凭空补默认值会把原设置覆盖掉。
export function normalizeAppearanceOptions(options = {}) {
  if (!isValidThemeOptions(options.theme_options)) {
    delete options.theme_options;
  }
  if ('display_mode' in options) {
    options.display_mode = normalizeDisplayMode(options.display_mode, defaults.display_mode);
  }
  if ('preferred_theme' in options) {
    options.preferred_theme = normalizePreferredTheme(options.preferred_theme);
  }
  if ('default_language' in options) {
    options.default_language = normalizeDefaultLanguage(options.default_language);
  }
  if ('admin_theme' in options) {
    options.admin_theme = normalizeAdminTheme(options.admin_theme, defaults.admin_theme);
  }
  return options;
}

export async function loadAppearanceOptions(db) {
  const now = Date.now();
  if (cachedAppearanceOptions && now < appearanceOptionsCacheExpiry) {
    debug('Appearance缓存命中');
    return cachedAppearanceOptions;
  }
  debug('Appearance缓存更新');

  const result = {};
  copyFields(result, defaults, APPEARANCE_FIELDS);
  let appearanceOptions = null;

  try {
    const appearanceRow = await db.prepare(
      "SELECT value FROM settings WHERE key = 'appearance_options'"
    ).first();
    if (appearanceRow) {
      const parsed = tryParseJSON(appearanceRow.value);
      if (parsed) {
        appearanceOptions = parsed;
      }
    }

    const needsLegacyAppearance = hasMissingFields(appearanceOptions, APPEARANCE_FIELDS);
    if (needsLegacyAppearance) {
      const legacy = await loadLegacySettings(db, APPEARANCE_FIELDS);
      copyFields(result, legacy, APPEARANCE_FIELDS);
    }
    copyFields(result, appearanceOptions, APPEARANCE_FIELDS);
    normalizeAppearanceOptions(result);
  } catch (e) {
    console.error('加载外观设置失败:', e);
  }

  cachedAppearanceOptions = result;
  appearanceOptionsCacheExpiry = now + SITE_SETTINGS_CACHE_TTL_MS;
  return result;
}

export function clearAppearanceSettingsCache() {
  cachedAppearanceOptions = null;
  appearanceOptionsCacheExpiry = 0;
}

export function isValidThemeOptions(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function saveThemeOptions(db, themeOptions) {
  await db.prepare(
    `INSERT INTO settings (key, value)
     VALUES ('appearance_options', json_object('theme_options', json(?)))
     ON CONFLICT(key) DO UPDATE SET value = CASE
       WHEN json_valid(value) THEN CASE
         WHEN json_type(value) = 'object' THEN json_set(value, '$.theme_options', json(?))
         ELSE json_object('theme_options', json(?))
       END
       ELSE json_object('theme_options', json(?))
     END`
  ).bind(
    JSON.stringify(themeOptions),
    JSON.stringify(themeOptions),
    JSON.stringify(themeOptions),
    JSON.stringify(themeOptions)
  ).run();

  clearAppearanceSettingsCache();
  return themeOptions;
}

// 导入外观设置时按字段合并写入，避免只带部分字段的备份把未涉及的字段清空。
export async function saveAppearanceOptions(db, updates = {}) {
  const row = await db.prepare(
    "SELECT value FROM settings WHERE key = 'appearance_options'"
  ).first();
  const existing = row && row.value ? tryParseJSON(row.value) || {} : {};

  const merged = { ...existing, ...updates };
  const appearanceOptions = {};
  for (const field of APPEARANCE_FIELDS) {
    if (field in merged) appearanceOptions[field] = merged[field];
  }
  normalizeAppearanceOptions(appearanceOptions);

  await db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind('appearance_options', JSON.stringify(appearanceOptions)).run();

  clearAppearanceSettingsCache();
  return appearanceOptions;
}

export async function loadSettings(db) {
  const [siteSettings, appearanceOptions] = await Promise.all([
    loadSiteSettings(db),
    loadAppearanceOptions(db)
  ]);
  return { ...defaults, ...siteSettings, ...appearanceOptions };
}

export async function saveSiteOptions(db, updates) {
  const siteRow = await db.prepare(
    "SELECT value FROM settings WHERE key = 'site_options'"
  ).first();
  
  const existingSiteOptions = siteRow && siteRow.value
    ? tryParseJSON(siteRow.value) || {}
    : {};
  const legacySiteOptions = hasMissingFields(existingSiteOptions, SITE_FIELDS)
    ? await loadLegacySettings(db, SITE_FIELDS)
    : {};
  
  const merged = { ...legacySiteOptions, ...existingSiteOptions, ...updates };
  const siteOptions = {};
  for (const field of SITE_FIELDS) {
    if (field in merged) siteOptions[field] = merged[field];
  }
  siteOptions.tg_notify = normalizeTgNotify(siteOptions.tg_notify);
  siteOptions.expire_reminder = normalizeExpireReminder(siteOptions.expire_reminder);
  siteOptions.long_history_points = normalizeLongHistoryPoints(siteOptions.long_history_points);
  siteOptions.resource_alert_rules = normalizeResourceAlertRules(siteOptions.resource_alert_rules);
  siteOptions.auto_discovery = normalizeBooleanSetting(siteOptions.auto_discovery);
  siteOptions.show_three_net_details = normalizeBooleanSetting(siteOptions.show_three_net_details, defaults.show_three_net_details);
  siteOptions.wss_report_enabled = normalizeBooleanSetting(siteOptions.wss_report_enabled, defaults.wss_report_enabled);
  siteOptions.wss_report_hours = normalizeWssReportHours(siteOptions.wss_report_hours);
  siteOptions.frontend_ws_timeout_minutes = normalizeFrontendWsTimeoutMinutes(siteOptions.frontend_ws_timeout_minutes);
  siteOptions.notification_webhook_enabled = normalizeBooleanSetting(siteOptions.notification_webhook_enabled);
  siteOptions.notification_webhook_method = normalizeNotificationWebhookMethod(siteOptions.notification_webhook_method);
  siteOptions.notification_webhook_format = normalizeNotificationWebhookFormat(siteOptions.notification_webhook_format);
  siteOptions.notification_webhook_headers = normalizeNotificationWebhookHeaders(siteOptions.notification_webhook_headers);
  siteOptions.notification_webhook_body = normalizeNotificationWebhookBody(siteOptions.notification_webhook_body);
  siteOptions.notification_template = normalizeNotificationTemplate(siteOptions.notification_template);
  siteOptions.notification_timezone = normalizeNotificationTimezone(siteOptions.notification_timezone);
  siteOptions.notification_language = normalizeNotificationLanguage(siteOptions.notification_language);
  siteOptions.expire_notification_time = normalizeExpireNotificationTime(siteOptions.expire_notification_time);
  siteOptions.traffic_alert_threshold = normalizeTrafficAlertThreshold(siteOptions.traffic_alert_threshold);
  siteOptions.ua = sanitizeUserAgent(siteOptions.ua);
  siteOptions.app_password = normalizeAppPassword(siteOptions.app_password);
  siteOptions.cf_dns_enabled = normalizeBooleanSetting(siteOptions.cf_dns_enabled, defaults.cf_dns_enabled);
  siteOptions.cf_dns_reuse_cf_token = normalizeBooleanSetting(siteOptions.cf_dns_reuse_cf_token, defaults.cf_dns_reuse_cf_token);
  siteOptions.cf_dns_notify = normalizeBooleanSetting(siteOptions.cf_dns_notify, defaults.cf_dns_notify);
  siteOptions.cf_dns_token = String(siteOptions.cf_dns_token ?? '').trim();
  siteOptions.cf_dns_zone_id = String(siteOptions.cf_dns_zone_id ?? '').trim();
  
  await db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).bind('site_options', JSON.stringify(siteOptions)).run();
  
  clearSiteSettingsCache();
  return siteOptions;
}

export async function getSettingByKey(db, key, returnBoolean = false) {
  const settings = await loadSiteSettings(db);
  if(returnBoolean){
    const value = String(settings[key] ?? '').trim().toLowerCase();
    if(['true', '1', 'yes', 'on'].includes(value)) return true;
    if(['false', '0', 'no', 'off', ''].includes(value)) return false;
  }
  return settings[key];
}

let isDebugEnabled = false;

export function setDebug(debug) {
  isDebugEnabled = debug === 1 || debug === '1' || debug === true;
  if(isDebugEnabled) console.log('DEBUG模式:', isDebugEnabled);
}

export function debug(...args) {
  if (isDebugEnabled) {
    console.debug('[DEBUG]', ...args);
  }
}
