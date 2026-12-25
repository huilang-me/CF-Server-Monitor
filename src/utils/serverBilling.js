const BILLING_CYCLES = Object.freeze([
  { value: 'week', days: 7, labelZh: '周', labelEn: 'Weekly', shortLabelZh: '周', shortLabelEn: 'W' },
  { value: 'month', months: 1, labelZh: '月', labelEn: 'Monthly', shortLabelZh: '月', shortLabelEn: 'M' },
  { value: 'quarter', months: 3, labelZh: '季', labelEn: 'Quarterly', shortLabelZh: '季', shortLabelEn: 'Q' },
  { value: 'half_year', months: 6, labelZh: '半年', labelEn: 'Half-yearly', shortLabelZh: '半年', shortLabelEn: 'HY' },
  { value: 'year', months: 12, labelZh: '年', labelEn: 'Yearly', shortLabelZh: '年', shortLabelEn: 'Y' },
  { value: 'two_years', months: 24, labelZh: '两年', labelEn: 'Two years', shortLabelZh: '2年', shortLabelEn: '2Y' },
  { value: 'three_years', months: 36, labelZh: '三年', labelEn: 'Three years', shortLabelZh: '3年', shortLabelEn: '3Y' },
  { value: 'four_years', months: 48, labelZh: '四年', labelEn: 'Four years', shortLabelZh: '4年', shortLabelEn: '4Y' },
  { value: 'five_years', months: 60, labelZh: '五年', labelEn: 'Five years', shortLabelZh: '5年', shortLabelEn: '5Y' },
  { value: 'thirty_days', days: 30, labelZh: '30天', labelEn: '30 days', shortLabelZh: '30天', shortLabelEn: '30D' }
]);

const CURRENCY_OPTIONS = Object.freeze([
  // 主流货币
  { symbol: '$', nameZh: '美元', nameEn: 'US Dollar' },
  { symbol: '¥', nameZh: '人民币', nameEn: 'Chinese Yuan' },
  { symbol: '€', nameZh: '欧元', nameEn: 'Euro' },
  { symbol: '£', nameZh: '英镑', nameEn: 'British Pound' },
  { symbol: '¥JPY', nameZh: '日元', nameEn: 'Japanese Yen' },
  { symbol: 'HK$', nameZh: '港币', nameEn: 'Hong Kong Dollar' },
  { symbol: 'A$', nameZh: '澳元', nameEn: 'Australian Dollar' },
  { symbol: 'C$', nameZh: '加拿大元', nameEn: 'Canadian Dollar' },
  { symbol: 'S$', nameZh: '新加坡元', nameEn: 'Singapore Dollar' },
  { symbol: 'NZ$', nameZh: '新西兰元', nameEn: 'New Zealand Dollar' },
  { symbol: '₣', nameZh: '瑞士法郎', nameEn: 'Swiss Franc' },
  { symbol: '₩', nameZh: '韩元', nameEn: 'Korean Won' },
  { symbol: '₹', nameZh: '印度卢比', nameEn: 'Indian Rupee' },
  // 亚太货币
  { symbol: '฿', nameZh: '泰铢', nameEn: 'Thai Baht' },
  { symbol: '₫', nameZh: '越南盾', nameEn: 'Vietnamese Dong' },
  { symbol: '₱', nameZh: '菲律宾比索', nameEn: 'Philippine Peso' },
  { symbol: 'Rp', nameZh: '印尼盾', nameEn: 'Indonesian Rupiah' },
  { symbol: 'RM', nameZh: '马来西亚林吉特', nameEn: 'Malaysian Ringgit' },
  { symbol: '₺', nameZh: '土耳其里拉', nameEn: 'Turkish Lira' },
  { symbol: '₪', nameZh: '以色列新谢克尔', nameEn: 'Israeli Shekel' },
  { symbol: '৳', nameZh: '孟加拉塔卡', nameEn: 'Bangladeshi Taka' },
  { symbol: '₨', nameZh: '巴基斯坦卢比', nameEn: 'Pakistani Rupee' },
  { symbol: 'LKR', nameZh: '斯里兰卡卢比', nameEn: 'Sri Lankan Rupee' },
  { symbol: '₮', nameZh: '蒙古图格里克', nameEn: 'Mongolian Tugrik' },
  // 其他地区
  { symbol: '₽', nameZh: '卢布', nameEn: 'Russian Ruble' },
  { symbol: 'R$', nameZh: '巴西雷亚尔', nameEn: 'Brazilian Real' },
  { symbol: 'kr', nameZh: '克朗', nameEn: 'Krona (SEK/NOK/DKK)' },
  { symbol: 'zł', nameZh: '波兰兹罗提', nameEn: 'Polish Zloty' },
  { symbol: '₴', nameZh: '乌克兰格里夫纳', nameEn: 'Ukrainian Hryvnia' },
  { symbol: '₸', nameZh: '哈萨克坦戈', nameEn: 'Kazakhstani Tenge' },
  { symbol: 'R', nameZh: '南非兰特', nameEn: 'South African Rand' },
  { symbol: '₦', nameZh: '尼日利亚奈拉', nameEn: 'Nigerian Naira' },
  { symbol: 'EGP', nameZh: '埃及镑', nameEn: 'Egyptian Pound' },
  { symbol: 'د.إ', nameZh: '阿联酋迪拉姆', nameEn: 'UAE Dirham' },
  { symbol: '﷼', nameZh: '沙特里亚尔', nameEn: 'Saudi Riyal' },
  { symbol: 'Q', nameZh: '危地马拉格查尔', nameEn: 'Guatemalan Quetzal' }
]);

const CYCLE_ALIASES = new Map([
  ['月', 'month'],
  ['monthly', 'month'],
  ['month', 'month'],
  ['mo', 'month'],
  ['周', 'week'],
  ['週', 'week'],
  ['星期', 'week'],
  ['week', 'week'],
  ['weekly', 'week'],
  ['wk', 'week'],
  ['7天', 'week'],
  ['7 days', 'week'],
  ['30天', 'thirty_days'],
  ['30日', 'thirty_days'],
  ['thirty_days', 'thirty_days'],
  ['30 days', 'thirty_days'],
  ['30 day', 'thirty_days'],
  ['30d', 'thirty_days'],
  ['季', 'quarter'],
  ['季度', 'quarter'],
  ['quarter', 'quarter'],
  ['quarterly', 'quarter'],
  ['半年', 'half_year'],
  ['halfyear', 'half_year'],
  ['half_year', 'half_year'],
  ['half-yearly', 'half_year'],
  ['年', 'year'],
  ['一年', 'year'],
  ['year', 'year'],
  ['yearly', 'year'],
  ['annual', 'year'],
  ['两年', 'two_years'],
  ['二年', 'two_years'],
  ['two_years', 'two_years'],
  ['2 years', 'two_years'],
  ['三年', 'three_years'],
  ['three_years', 'three_years'],
  ['3 years', 'three_years'],
  ['四年', 'four_years'],
  ['four_years', 'four_years'],
  ['4 years', 'four_years'],
  ['五年', 'five_years'],
  ['five_years', 'five_years'],
  ['5 years', 'five_years']
]);

const NORMALIZED_CURRENCIES = new Set(CURRENCY_OPTIONS.map(item => item.symbol));

export function normalizePrice(value) {
  if (value === null || value === undefined) return '';

  const raw = String(value).trim();
  if (!raw) return '';

  const numberText = raw.match(/-?[\d.,]+/)?.[0];
  if (!numberText) return '';

  const normalized = numberText.replace(/,/g, '');
  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num)) return '';
  if (num === -1) return '-1';
  if (num < 0) return '';

  return num.toFixed(2);
}

export function normalizeCurrency(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';

  // Normalize common variants
  const normalized = raw === '￥' ? '¥' : raw;

  // Try matching multi-char symbols first (HK$, A$, C$, S$, NZ$, R$, RM, zł)
  for (const item of CURRENCY_OPTIONS) {
    if (item.symbol.length > 1 && normalized.startsWith(item.symbol)) {
      return item.symbol;
    }
  }

  // Fallback to single-char match
  const symbol = normalized[0];
  return NORMALIZED_CURRENCIES.has(symbol) ? symbol : '';
}

export function detectCurrencySymbol(value) {
  const raw = String(value || '');
  if (!raw) return '';
  if (raw.includes('￥')) return '¥';

  // Try matching multi-char symbols first (HK$, A$, C$, S$, NZ$, R$, RM, zł)
  for (const item of CURRENCY_OPTIONS) {
    if (item.symbol.length > 1 && raw.includes(item.symbol)) {
      return item.symbol;
    }
  }

  // Fallback to single-char match
  return CURRENCY_OPTIONS.find(item => item.symbol.length === 1 && raw.includes(item.symbol))?.symbol || '';
}

export function detectBillingCycle(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';

  if (/30\s*(d|day|days)|30天|30日/i.test(raw)) return 'thirty_days';
  if (/周|週|星期|week|weekly|wk\b|7\s*(d|day|days)|7天/i.test(raw)) return 'week';
  if (/五年|5\s*(y|yr|yrs|year|years)/i.test(raw)) return 'five_years';
  if (/四年|4\s*(y|yr|yrs|year|years)/i.test(raw)) return 'four_years';
  if (/三年|3\s*(y|yr|yrs|year|years)/i.test(raw)) return 'three_years';
  if (/(两年|二年)|2\s*(y|yr|yrs|year|years)/i.test(raw)) return 'two_years';
  if (/半年|half[-_\s]?year/i.test(raw)) return 'half_year';
  if (/季|quarter|\/q\b/i.test(raw)) return 'quarter';
  if (/年|annual|year|yr\b|\/y\b/i.test(raw)) return 'year';
  if (/月|monthly|month|mo\b|\/m\b/i.test(raw)) return 'month';

  return '';
}

export function normalizeBillingCycle(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'month';

  const direct = BILLING_CYCLES.find(item => item.value === raw);
  if (direct) return direct.value;

  return CYCLE_ALIASES.get(raw.toLowerCase()) || 'month';
}

function getBillingCycleOption(value) {
  const normalized = normalizeBillingCycle(value);
  return BILLING_CYCLES.find(item => item.value === normalized) || BILLING_CYCLES.find(item => item.value === 'month');
}

export function isEnabledFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function parseDateOnly(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function daysInUtcMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toDateString(year, month, day) {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0')
  ].join('-');
}

function addBillingCycleToDate(dateString, billingCycle) {
  const parsed = parseDateOnly(dateString);
  if (!parsed) return String(dateString || '').trim();

  const option = getBillingCycleOption(billingCycle);
  if (option.days) {
    const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + option.days));
    return toDateString(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  const monthsToAdd = option.months;
  const zeroBasedMonth = parsed.month - 1 + monthsToAdd;
  const year = parsed.year + Math.floor(zeroBasedMonth / 12);
  const month = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const day = Math.min(parsed.day, daysInUtcMonth(year, month));

  return toDateString(year, month, day);
}

function utcDateStringWithOffset(now = Date.now(), offsetDays = 0) {
  const date = new Date(now + (Number(offsetDays) || 0) * 86400000);
  return toDateString(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function renewExpireDateIfNeeded(expireDate, billingCycle, autoRenewal, now = Date.now(), renewBeforeDays = 0) {
  const original = String(expireDate || '').trim();
  if (!original || !parseDateOnly(original) || !isEnabledFlag(autoRenewal)) {
    return { expire_date: original, renewed: false };
  }

  let nextDate = original;
  const renewalDate = utcDateStringWithOffset(now, renewBeforeDays);
  let renewed = false;
  let guard = 0;

  while (nextDate <= renewalDate && guard < 10000) {
    nextDate = addBillingCycleToDate(nextDate, billingCycle);
    renewed = true;
    guard++;
  }

  return { expire_date: nextDate, renewed };
}
