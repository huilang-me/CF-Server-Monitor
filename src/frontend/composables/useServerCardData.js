import { computed } from 'vue'
import { formatBytes, getFlagRegionCode, isServerOnline } from '../utils/api'
import { getPublicAssetUrl } from '../utils/config'
import { currentLang, useTranslation } from '../utils/i18n'
import { getThreeNetPanelCount } from '../utils/themeOptions'
import { LATENCY_WINDOW, PING } from '../utils/constants'
import { formatBillingPrice } from '../utils/server.js'

export const DEFAULT_SERVER_CARD_CONFIG = {
  show_price: true,
  show_expire: true,
  show_tf: true,
  show_three_net_details: true,
  latency_window: {
    points: LATENCY_WINDOW.POINTS,
    hours: LATENCY_WINDOW.HOURS
  },
  display_mode: 'bar'
}

// 首页三网面板的候选节点，按展示优先级排列；loss 末条为 false（后台设为 0）时跳过。
const THREE_NET_DEFS = [
  { key: 'ct', pingField: 'ping_ct', lossField: 'loss_ct', nameKey: 'custom_ct_name', labelKey: 'customCt', fallbackLabel: 'CT' },
  { key: 'cu', pingField: 'ping_cu', lossField: 'loss_cu', nameKey: 'custom_cu_name', labelKey: 'customCu', fallbackLabel: 'CU' },
  { key: 'cm', pingField: 'ping_cm', lossField: 'loss_cm', nameKey: 'custom_cm_name', labelKey: 'customCm', fallbackLabel: 'CM' },
  { key: 'bd', pingField: 'ping_bd', lossField: 'loss_bd', nameKey: 'custom_bd_name', labelKey: null, fallbackLabel: 'BGP' },
  { key: 'node_1', pingField: 'ping_node_1', lossField: 'loss_node_1', nameKey: 'node_1_name', labelKey: null, fallbackLabel: 'Node 1' },
  { key: 'node_2', pingField: 'ping_node_2', lossField: 'loss_node_2', nameKey: 'node_2_name', labelKey: null, fallbackLabel: 'Node 2' },
  { key: 'node_3', pingField: 'ping_node_3', lossField: 'loss_node_3', nameKey: 'node_3_name', labelKey: null, fallbackLabel: 'Node 3' },
  { key: 'node_4', pingField: 'ping_node_4', lossField: 'loss_node_4', nameKey: 'node_4_name', labelKey: null, fallbackLabel: 'Node 4' }
]

const DEFAULT_THREE_NET_POINT_COUNT = LATENCY_WINDOW.POINTS

const normalizeLatencyTimestamp = (value, fallback = 0) => {
  const timestamp = Number(value)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return fallback
  return timestamp < 10000000000 ? timestamp * 1000 : timestamp
}

const normalizeProbeMetricValue = (value) => {
  if (value === false || value === 'false') return false
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const formatPercentValue = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return '--'
  return `${Number.isInteger(number) ? number : number.toFixed(1)}%`
}

const trimFixed = (value, digits = 1) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  return number.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1')
}

const formatCount = (value) => {
  const number = Number.parseInt(value, 10)
  if (!Number.isFinite(number) || number < 0) return '0'
  return number.toLocaleString('en-US')
}

export const getTrafficUsageBytes = (server) => {
  const rx = parseFloat(server.net_rx_monthly) || 0
  const tx = parseFloat(server.net_tx_monthly) || 0
  const calcType = server.traffic_calc_type || 'total'
  if (calcType === 'dl') return rx
  if (calcType === 'ul') return tx
  if (calcType === 'max') return Math.max(rx, tx)
  return rx + tx
}

export const calcTrafficUsagePercent = (server) => {
  const limit = parseFloat(server.traffic_limit) || 0
  if (limit <= 0) return 0
  const limitBytes = limit * 1024 * 1024 * 1024
  const usedBytes = getTrafficUsageBytes(server)
  return (usedBytes / limitBytes) * 100
}

const clampPercent = (value) => {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.max(0, Math.min(100, num))
}

export const getUsageColor = (percent) => {
  const p = clampPercent(percent)
  if (p >= 95) return 'var(--accent-red)'
  if (p >= 80) return 'var(--accent-yellow)'
  if (p >= 50) return 'var(--accent-blue)'
  return 'var(--accent-green)'
}

export function useServerCardData(props) {
  const trans = useTranslation()

  const currentTime = computed(() => {
    const ts = Number(props.server.current_timestamp)
    if (Number.isFinite(ts) && ts > 0) {
      return ts < 10000000000 ? ts * 1000 : ts
    }
    return Date.now()
  })

  const regionCode = computed(() => getFlagRegionCode(props.server.region))
  const isOnline = computed(() => isServerOnline(props.server, currentTime.value))
  const statusColor = computed(() => isOnline.value ? 'var(--accent-green)' : 'var(--accent-red)')
  const statusText = computed(() => isOnline.value ? trans.value.online : trans.value.offline)

  const cpuPercent = computed(() => clampPercent(Number.parseFloat(props.server.cpu || 0) || 0))
  const cpuCores = computed(() => parseInt(props.server.cpu_cores) || 0)
  const ramPercent = computed(() => {
    const total = Number.parseFloat(props.server.ram_total) || 0
    if (total > 0) {
      return clampPercent(((Number.parseFloat(props.server.ram_used) || 0) / total) * 100)
    }
    return 0
  })
  const swapTotal = computed(() => Number.parseFloat(props.server.swap_total) || 0)
  const swapUsed = computed(() => Number.parseFloat(props.server.swap_used) || 0)
  const hasSwapData = computed(() => swapTotal.value > 0)
  const swapPercent = computed(() => hasSwapData.value ? clampPercent((swapUsed.value / swapTotal.value) * 100) : 0)
  const diskPercent = computed(() => {
    const total = Number.parseFloat(props.server.disk_total) || 0
    if (total > 0) {
      return clampPercent(((Number.parseFloat(props.server.disk_used) || 0) / total) * 100)
    }
    return 0
  })

  const trafficLimitSummary = computed(() => {
    const limitGb = Number.parseFloat(props.server.traffic_limit) || 0
    if (limitGb <= 0) return null
    const limitBytes = limitGb * 1024 * 1024 * 1024
    const usedBytes = getTrafficUsageBytes(props.server)
    return {
      usedBytes,
      limitBytes,
      percent: (usedBytes / limitBytes) * 100
    }
  })

  const trafficUsagePercent = computed(() => trafficLimitSummary.value ? trafficLimitSummary.value.percent : 0)
  const trafficUsagePercentText = computed(() => trafficUsagePercent.value.toFixed(2))
  const trafficLimitPercentText = computed(() => {
    if (!trafficLimitSummary.value) return '0.0'
    return trafficUsagePercent.value.toFixed(1)
  })
  const trafficLimitText = computed(() => {
    if (trafficLimitSummary.value){
      return `${formatBytes(trafficLimitSummary.value.usedBytes)} / ${formatBytes(trafficLimitSummary.value.limitBytes)}`
    }else{
      return `↓ ${totalRxMonthly.value} ↑ ${totalTxMonthly.value}`
    }
  })

  const tagList = computed(() => String(props.server.tags || '')
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)
  )
  const tagColorClass = (index) => `tag-color-${index % 6}`
  const hasPublicIPv4 = computed(() => String(props.server.ip_v4 ?? '').trim() === '1')
  const hasPublicIPv6 = computed(() => String(props.server.ip_v6 ?? '').trim() === '1')

  const netInSpeed = computed(() => formatBytes(props.server.net_in_speed))
  const netOutSpeed = computed(() => formatBytes(props.server.net_out_speed))
  const tcpConn = computed(() => formatCount(props.server.tcp_conn))
  const udpConn = computed(() => formatCount(props.server.udp_conn))
  const connPair = computed(() => `${tcpConn.value} / ${udpConn.value}`)
  const totalRx = computed(() => formatBytes(props.server.net_rx))
  const totalTx = computed(() => formatBytes(props.server.net_tx))
  const totalRxMonthly = computed(() => formatBytes(props.server.net_rx_monthly))
  const totalTxMonthly = computed(() => formatBytes(props.server.net_tx_monthly))
  const priceText = computed(() => formatBillingPrice(props.server, currentLang.value))

  const formatDateOnly = (value) => {
    const raw = String(value || '').trim()
    if (!raw) return ''
    const dateOnly = raw.match(/^(\d{4}-\d{2}-\d{2})/)?.[1]
    if (dateOnly) return dateOnly

    const date = new Date(raw)
    if (Number.isNaN(date.getTime())) return ''
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-')
  }

  const expireDateTitle = computed(() => {
    const expireDate = formatDateOnly(props.server.expire_date)
    return expireDate ? `${trans.value.expirationDate || 'Expiration Date'}: ${expireDate}` : ''
  })

  const loadAvg = computed(() => {
    const raw = String(props.server.load_avg || '').trim()
    if (!raw) return [0, 0, 0]
    const parts = raw.split(/\s+/)
    return [parseFloat(parts[0]) || 0, parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0]
  })

  const formatUptime = (bootTime, nowTs = Date.now()) => {
    if (!bootTime) return 'N/A'

    let bootTimeMs = null
    if (typeof bootTime === 'string' && !/^\d+$/.test(bootTime)) {
      const parsed = new Date(bootTime)
      if (!Number.isNaN(parsed.getTime())) {
        bootTimeMs = parsed.getTime()
      }
    } else {
      const timestamp = Number.parseInt(bootTime)
      if (Number.isFinite(timestamp)) {
        bootTimeMs = timestamp < 1000000000000 ? timestamp * 1000 : timestamp
      }
    }

    if (!bootTimeMs) return 'N/A'

    const diffMs = nowTs - bootTimeMs
    if (diffMs < 0) return 'N/A'

    const totalSeconds = Math.floor(diffMs / 1000)
    const days = Math.floor(totalSeconds / 86400)
    const hours = Math.floor((totalSeconds % 86400) / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60
    const zh = currentLang.value.startsWith('zh')
    const parts = []

    if (days > 0) parts.push(zh ? `${days}天` : `${days}d`)
    if (hours > 0) parts.push(zh ? `${hours}小时` : `${hours}h`)
    if (minutes > 0) parts.push(zh ? `${minutes}分` : `${minutes}m`)
    if (seconds > 0 || parts.length === 0) parts.push(zh ? `${seconds}秒` : `${seconds}s`)

    return parts.slice(0, 3).join(' ')
  }

  const uptimeText = computed(() => formatUptime(props.server.boot_time, currentTime.value))

  const formatMetricUsage = (used, total) => `${formatBytes((Number(used) || 0) * 1024 * 1024)} / ${formatBytes((Number(total) || 0) * 1024 * 1024)}`
  const ramUsageText = computed(() => formatMetricUsage(props.server.ram_used, props.server.ram_total))
  const diskUsageText = computed(() => formatMetricUsage(props.server.disk_used, props.server.disk_total))

  const isExpired = computed(() => {
    const expTime = new Date(props.server.expire_date).getTime()
    return !isNaN(expTime) && expTime < currentTime.value
  })

  const expireText = computed(() => {
    const expTime = new Date(props.server.expire_date).getTime()
    if (isNaN(expTime)) return ''
    const diff = expTime - currentTime.value
    const days = Math.ceil(diff / (1000 * 3600 * 24))
    return days > 0 ? `${days}${trans.value.expireDays}` : trans.value.expired
  })

  const getRingStyle = (value, color) => ({
    '--ring-value': `${clampPercent(value)}`,
    '--ring-color': color
  })

  const getMemoryRingStyle = (ramValue, ramColor, swapValue, swapColor) => ({
    ...getRingStyle(ramValue, ramColor),
    '--swap-ring-value': `${clampPercent(swapValue)}`,
    '--swap-ring-color': swapColor
  })

  const roundedPercent = (value) => Math.round(clampPercent(value))

  const isPingValid = (ping) => {
    if (isPingDisabled(ping)) return false
    if (ping === null || ping === undefined || ping === '' || ping === '0') {
      return false
    }
    const val = parseInt(ping)
    return val > 0
  }

  const isPingDisabled = (ping) => ping === false || ping === 'false'
  const noSampleText = computed(() => trans.value.noSamples)
  const neutralProbeColor = 'rgba(255, 255, 255, 0.08)'
  const isMissingProbeMetric = (value) => value === null || value === undefined || value === ''
  const hasPositiveLoss = (value) => {
    const normalized = normalizeProbeMetricValue(value)
    return typeof normalized === 'number' && Number.isFinite(normalized) && normalized > 0
  }
  const getProbeStatus = (ping, loss) => {
    if (isPingDisabled(ping) && isPingDisabled(loss)) return 'disabled'
    if (isPingValid(ping)) return 'value'
    if (isMissingProbeMetric(ping) && !hasPositiveLoss(loss)) return 'no-sample'
    return 'timeout'
  }

  const getPingColor = (ping, loss = null) => {
    if (getProbeStatus(ping, loss) === 'no-sample') return neutralProbeColor
    if (!isPingValid(ping)) return 'var(--accent-red)'
    const val = parseInt(ping)
    if (val < PING.GOOD_THRESHOLD) return 'var(--accent-green)'
    if (val < PING.WARNING_THRESHOLD) return 'var(--accent-blue)'
    if (val < PING.CRITICAL_THRESHOLD) return 'var(--accent-yellow)'
    return 'var(--accent-red)'
  }

  const getLossColor = (loss) => {
    const value = normalizeProbeMetricValue(loss)
    if (value === null || value === false) return neutralProbeColor
    if (value <= 0) return 'var(--accent-green)'
    if (value < 5) return 'var(--accent-blue)'
    if (value < 20) return 'var(--accent-yellow)'
    return 'var(--accent-red)'
  }

  const formatPingValue = (value, loss = null) => {
    const status = getProbeStatus(value, loss)
    if (status === 'value') return `${Math.round(Number(value))}ms`
    if (status === 'no-sample' || status === 'disabled') return noSampleText.value
    return trans.value.timeout
  }

  const formatLossValue = (value, ping = null) => {
    const normalized = normalizeProbeMetricValue(value)
    if (typeof normalized === 'number' && Number.isFinite(normalized)) return formatPercentValue(normalized)
    if (isMissingProbeMetric(value) || isPingDisabled(value)) return noSampleText.value
    return trans.value.timeout
  }

  const formatLatencyTimeText = (timestamp) => {
    const startTs = normalizeLatencyTimestamp(timestamp, 0)
    if (!startTs) return ''
    const date = new Date(startTs)
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  }

  const formatBucketTooltip = (timestamp, summary) => {
    const timeText = formatLatencyTimeText(timestamp)
    return timeText ? `${timeText} · ${summary}` : summary
  }

  const formatPingBucketSummary = (hasPing, ping, loss, offline) => {
    if (offline) return trans.value.offline
    if (hasPing) return `${trimFixed(ping, 1)} ms`
    if (hasPositiveLoss(loss)) return trans.value.timeout
    return noSampleText.value
  }

  const formatLossBucketSummary = (hasLoss, loss, offline) => {
    if (offline) return trans.value.offline
    if (hasLoss) return `${trimFixed(loss, 1)}%`
    return noSampleText.value
  }

  const getLatencySeries = (seriesName, key) => {
    const source = Array.isArray(props.server[seriesName]) ? props.server[seriesName] : []
    return source
      .map(point => {
        if (!point || typeof point !== 'object') return null
        const ts = normalizeLatencyTimestamp(point.ts ?? point.timestamp, 0)
        if (!ts) return null
        return { ts, value: normalizeProbeMetricValue(point[key]) }
      })
      // Keep failed probes as positional placeholders so later samples stay
      // aligned with their original time buckets in the latency chart.
      .filter(point => point)
      .sort((a, b) => a.ts - b.ts)
  }

  const getLatestSeriesValue = (series, fallback) => {
    for (let index = series.length - 1; index >= 0; index -= 1) {
      if (series[index].value !== null && series[index].value !== false) return series[index].value
    }
    const value = normalizeProbeMetricValue(fallback)
    return value === false ? null : value
  }

  const getAverageSeriesValue = (series, fallback) => {
    const values = series
      .map(point => normalizeProbeMetricValue(point.value))
      .filter(value => typeof value === 'number' && Number.isFinite(value))
    if (values.length > 0) {
      return values.reduce((sum, value) => sum + value, 0) / values.length
    }
    const value = normalizeProbeMetricValue(fallback)
    return value === false ? null : value
  }

  const getLatencyWindowConfigPointCount = () => {
    const points = Number(props.sysConfig?.latency_window?.points)
    return Number.isInteger(points) && points > 0 ? points : DEFAULT_THREE_NET_POINT_COUNT
  }

  const getLatencyWindowPointCount = () => {
    const pingCount = Array.isArray(props.server.ping) ? props.server.ping.length : 0
    const lossCount = Array.isArray(props.server.loss) ? props.server.loss.length : 0
    return Math.max(pingCount, lossCount, getLatencyWindowConfigPointCount())
  }

  // 判定“后台把该节点设成了 0（不使用该节点）”：优先用实时上报的 loss 标量（秒级生效），
  // 缺失时回退到 loss 窗口的最后一条（最多滞后一个缓存周期）。只认 false，数值 0 是合法的 0% 丢包。
  const isDisabledByLatestLoss = (key) => {
    const realtime = normalizeProbeMetricValue(props.server[`loss_${key}`])
    if (realtime === false) return true
    if (realtime !== null) return false

    const loss = Array.isArray(props.server.loss) ? props.server.loss : []
    if (loss.length === 0) return false
    const last = loss[loss.length - 1]
    if (!last || typeof last !== 'object') return false
    return normalizeProbeMetricValue(last[key]) === false
  }

  const buildThreeNetRow = (def) => {
    const customName = props.sysConfig?.[def.nameKey]
    const label = String(customName || trans.value[def.labelKey] || def.fallbackLabel)
    const pingSeries = getLatencySeries('ping', def.key)
    const lossSeries = getLatencySeries('loss', def.key)
    const pointCount = Math.max(pingSeries.length, lossSeries.length, getLatencyWindowPointCount())
    const points = Array.from({ length: pointCount }, (_, index) => {
      const pingPoint = pingSeries[index] ?? null
      const lossPoint = lossSeries[index] ?? null
      const ping = pingPoint?.value ?? null
      const loss = lossPoint?.value ?? null
      const timestamp = pingPoint?.ts ?? lossPoint?.ts ?? null
      const hasPing = typeof ping === 'number' && Number.isFinite(ping) && ping >= 0
      const hasLoss = typeof loss === 'number' && Number.isFinite(loss)
      const pingSummary = formatPingBucketSummary(hasPing, ping, loss, false)
      const lossSummary = formatLossBucketSummary(hasLoss, loss, false)
      return {
        ping,
        loss,
        pingHeight: hasPing ? 84 : 25,
        lossHeight: hasLoss ? 84 : 25,
        pingColor: hasPing ? getPingColor(ping, loss) : (hasPositiveLoss(loss) ? 'var(--accent-red)' : neutralProbeColor),
        lossColor: hasLoss ? getLossColor(loss) : neutralProbeColor,
        pingOpacity: hasPing ? 0.94 : 0.52,
        lossOpacity: hasLoss ? 0.94 : 0.42,
        pingTooltip: formatBucketTooltip(timestamp, pingSummary),
        lossTooltip: formatBucketTooltip(timestamp, lossSummary)
      }
    })
    const hasMeasuredPoint = points.some(point => (
      (typeof point.ping === 'number' && Number.isFinite(point.ping)) ||
      (typeof point.loss === 'number' && Number.isFinite(point.loss))
    ))

    return {
      ...def,
      label,
      latestPing: getLatestSeriesValue(pingSeries, props.server[def.pingField]),
      averageLoss: getAverageSeriesValue(lossSeries, props.server[def.lossField]),
      title: hasMeasuredPoint ? '' : `${label} ${noSampleText.value}`,
      points
    }
  }

  const threeNetPanelCount = computed(() => getThreeNetPanelCount(props.sysConfig?.theme_options))

  const threeNetDetails = computed(() => {
    const enabled = []
    const disabled = []
    for (const def of THREE_NET_DEFS) {
      (isDisabledByLatestLoss(def.key) ? disabled : enabled).push(def)
    }
    // 启用的节点优先且保持原顺序；不足配置条数时用禁用节点按原顺序补位
    return [...enabled, ...disabled].slice(0, threeNetPanelCount.value).map(buildThreeNetRow)
  })

  const hasThreeNetDetails = computed(() => threeNetDetails.value.length > 0)

  const pingList = computed(() => [
    { label: 'CT', value: props.server.ping_ct, loss: props.server.loss_ct },
    { label: 'CU', value: props.server.ping_cu, loss: props.server.loss_cu },
    { label: 'CM', value: props.server.ping_cm, loss: props.server.loss_cm },
    { label: 'BGP', value: props.server.ping_bd, loss: props.server.loss_bd },
    { label: props.server.node_1_name || 'Node 1', value: props.server.ping_node_1, loss: props.server.loss_node_1 },
    { label: props.server.node_2_name || 'Node 2', value: props.server.ping_node_2, loss: props.server.loss_node_2 },
    { label: props.server.node_3_name || 'Node 3', value: props.server.ping_node_3, loss: props.server.loss_node_3 },
    { label: props.server.node_4_name || 'Node 4', value: props.server.ping_node_4, loss: props.server.loss_node_4 }
  ].filter(ping => !isPingDisabled(ping.value)))

  const hasPingData = computed(() => pingList.value.length > 0)

  return {
    trans,
    currentTime,
    regionCode,
    isOnline,
    statusColor,
    statusText,
    cpuPercent,
    cpuCores,
    ramPercent,
    swapPercent,
    hasSwapData,
    diskPercent,
    trafficLimitSummary,
    trafficUsagePercent,
    trafficUsagePercentText,
    trafficLimitPercentText,
    trafficLimitText,
    tagList,
    tagColorClass,
    hasPublicIPv4,
    hasPublicIPv6,
    netInSpeed,
    netOutSpeed,
    tcpConn,
    udpConn,
    connPair,
    totalRx,
    totalTx,
    totalRxMonthly,
    totalTxMonthly,
    priceText,
    expireDateTitle,
    loadAvg,
    uptimeText,
    ramUsageText,
    diskUsageText,
    isExpired,
    expireText,
    getUsageColor,
    getRingStyle,
    getMemoryRingStyle,
    roundedPercent,
    isPingValid,
    isPingDisabled,
    getPingColor,
    getLossColor,
    formatPingValue,
    formatLossValue,
    pingList,
    hasPingData,
    threeNetDetails,
    hasThreeNetDetails,
    threeNetPanelCount,
    getPublicAssetUrl,
    formatBytes
  }
}
