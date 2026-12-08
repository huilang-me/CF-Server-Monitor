<template>
  <div class="settings-section ddns-section">
    <div class="section-header-row">
      <div class="section-title section-title-inline"><span>▸</span> {{ trans.cfDdnsTitle }}</div>
      <button type="button" class="btn btn-sm" :disabled="loading || syncingAll" @click="loadDdns">
        ↻ {{ trans.refresh }}
      </button>
    </div>

    <p class="ddns-hint">{{ trans.cfDdnsDesc }}</p>

    <div class="form-row">
      <div class="form-group flex-1 checkbox-item">
        <input type="checkbox" id="cfg_cf_dns_enabled" v-model="settings.cf_dns_enabled">
        <label for="cfg_cf_dns_enabled"><b>{{ trans.cfDdnsEnabled }}</b></label>
        <HelpTooltip :text="trans.cfDdnsEnabledTip" />
      </div>

      <div class="form-group flex-1 checkbox-item">
        <input type="checkbox" id="cfg_cf_dns_notify" v-model="settings.cf_dns_notify">
        <label for="cfg_cf_dns_notify">{{ trans.cfDdnsNotify }}</label>
      </div>

      <div class="form-group flex-1 checkbox-item">
        <input type="checkbox" id="cfg_cf_dns_reuse" v-model="settings.cf_dns_reuse_cf_token">
        <label for="cfg_cf_dns_reuse">{{ trans.cfDdnsReuseToken }}</label>
      </div>
    </div>

    <div class="form-row">
      <div class="form-group flex-1">
        <label class="form-label">
          {{ trans.cfDdnsToken }}
          <HelpTooltip :text="trans.cfDdnsTokenTip" />
        </label>
        <div class="password-input-wrapper">
          <input
            type="text"
            name="cf_dns_token"
            autocomplete="off"
            data-lpignore="true"
            data-1p-ignore="true"
            data-bwignore="true"
            data-form-type="other"
            v-model.trim="settings.cf_dns_token"
            :class="['form-input', { 'secret-input-masked': !passwordVisible.cfDnsToken }]"
            :placeholder="trans.cfDdnsTokenPlaceholder"
          >
          <button type="button" class="password-toggle" @click="$emit('toggle-password', 'cfDnsToken')">
            {{ passwordVisible.cfDnsToken ? '🙈' : '👁️' }}
          </button>
        </div>
      </div>

      <div class="form-group flex-1">
        <label class="form-label">
          {{ trans.cfDdnsZoneId }}
          <HelpTooltip :text="trans.cfDdnsZoneIdTip" />
        </label>
        <input
          type="text"
          name="cf_dns_zone_id"
          autocomplete="off"
          v-model.trim="settings.cf_dns_zone_id"
          class="form-input"
          :placeholder="trans.cfDdnsZoneIdPlaceholder"
        >
      </div>
    </div>

    <div class="ddns-global-actions">
      <button type="button" class="btn btn-sm" :disabled="testing" @click="testConnection">
        {{ testing ? '⏳' : '🔌' }} {{ trans.cfDdnsTestBtn }}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        :disabled="syncingAll || loading"
        :title="trans.cfDdnsSyncAllTip"
        @click="syncAll"
      >
        {{ syncingAll ? '⏳' : '🔄' }} {{ trans.cfDdnsSyncAllBtn }}
      </button>
      <input
        v-model.trim="searchQuery"
        type="text"
        class="form-input ddns-search-input"
        :placeholder="trans.cfDdnsSearchPlaceholder"
      >
    </div>

    <p v-if="notice" role="status" :class="['ddns-notice', noticeType === 'error' ? 'is-error' : 'is-success']">
      {{ notice }}
    </p>

    <div v-if="loading && rows.length === 0" class="ddns-hint">{{ trans.cfDdnsLoading }}...</div>
    <div v-else-if="filteredRows.length === 0" class="ddns-hint">{{ trans.cfDdnsEmpty }}</div>
    <div v-else class="ddns-table-wrap">
      <table class="ddns-table">
        <thead>
          <tr>
            <th>{{ trans.cfDdnsColEnable }}</th>
            <th>{{ trans.cfDdnsColServer }}</th>
            <th>{{ trans.cfDdnsColDomain }}</th>
            <th>{{ trans.cfDdnsColType }}</th>
            <th>{{ trans.cfDdnsColProxy }}</th>
            <th>TTL</th>
            <th>{{ trans.cfDdnsColStatus }}</th>
            <th>{{ trans.cfDdnsColActions }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in filteredRows" :key="row.server_id" :class="{ 'is-drifted': row.ip_drifted }">
            <td>
              <input type="checkbox" v-model="row.enabled" :aria-label="row.server_name">
            </td>
            <td class="ddns-server-cell">
              <div class="ddns-server-name">{{ row.server_name }}</div>
              <div class="ddns-ip-line">
                <code v-if="row.current_ipv4">v4: {{ row.current_ipv4 }}</code>
                <code v-if="row.current_ipv6">v6: {{ row.current_ipv6 }}</code>
                <span v-if="!row.current_ipv4 && !row.current_ipv6" class="text-muted">—</span>
                <span v-if="row.ip_drifted" class="ddns-badge is-drift">{{ trans.cfDdnsDrifted }}</span>
              </div>
            </td>
            <td>
              <input
                v-model.trim="row.domain"
                type="text"
                class="form-input ddns-domain-input"
                placeholder="node.example.com"
              >
            </td>
            <td>
              <select v-model="row.record_types" class="form-select ddns-compact-select">
                <option value="A">A</option>
                <option value="AAAA">AAAA</option>
                <option value="both">A+AAAA</option>
              </select>
            </td>
            <td class="ddns-center">
              <input type="checkbox" v-model="row.proxied" :title="trans.cfDdnsColProxy">
            </td>
            <td>
              <select v-model.number="row.ttl" class="form-select ddns-compact-select" :disabled="row.proxied">
                <option :value="1">Auto</option>
                <option :value="60">60s</option>
                <option :value="300">300s</option>
                <option :value="600">600s</option>
                <option :value="3600">3600s</option>
              </select>
            </td>
            <td class="ddns-status-cell">
              <div v-if="row.last_status" class="ddns-status-line">
                <span :class="['ddns-badge', row.last_status === 'error' ? 'is-error' : 'is-ok']">
                  {{ row.last_status === 'error' ? trans.cfDdnsStatusError : (row.last_status === 'unchanged' ? trans.cfDdnsStatusUnchanged : trans.cfDdnsStatusOk) }}
                </span>
                <span v-if="row.last_trigger" class="ddns-trigger-tag">
                  {{ row.last_trigger === 'manual' ? trans.cfDdnsTriggerManual : trans.cfDdnsTriggerAuto }}
                </span>
              </div>
              <small v-if="row.last_synced_ipv4 || row.last_synced_ipv6" class="ddns-synced-ip">
                {{ row.last_synced_ipv4 || row.last_synced_ipv6 }}
              </small>
              <small v-if="row.last_synced_at" class="ddns-synced-time">
                {{ formatTime(row.last_synced_at) }}
              </small>
              <small v-if="row.last_error" class="ddns-error-text" :title="row.last_error">
                {{ row.last_error }}
              </small>
              <span v-if="!row.last_status && !row.last_error" class="text-muted">—</span>
            </td>
            <td class="ddns-actions-cell">
              <button
                type="button"
                class="btn btn-sm"
                :disabled="rowBusy[row.server_id]"
                @click="saveRow(row)"
              >
                {{ rowBusy[row.server_id] === 'save' ? '⏳' : trans.save }}
              </button>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                :disabled="rowBusy[row.server_id] || !row.domain"
                @click="syncRow(row)"
              >
                {{ rowBusy[row.server_id] === 'sync' ? '⏳' : trans.cfDdnsSyncOneBtn }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup>
import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import HelpTooltip from '../../../components/HelpTooltip.vue'
import { http } from '../../../utils/http.js'

const props = defineProps({
  trans: { type: Object, required: true },
  settings: { type: Object, required: true },
  passwordVisible: { type: Object, required: true },
  apiIndex: { type: Number, default: 0 },
  active: { type: Boolean, default: false }
})

defineEmits(['toggle-password'])

const rows = ref([])
const loading = ref(false)
const testing = ref(false)
const syncingAll = ref(false)
const searchQuery = ref('')
const notice = ref('')
const noticeType = ref('success')
const rowBusy = reactive({})

let contextVersion = 0

const filteredRows = computed(() => {
  const q = searchQuery.value.toLowerCase()
  if (!q) return rows.value
  return rows.value.filter(r =>
    String(r.server_name || '').toLowerCase().includes(q) ||
    String(r.domain || '').toLowerCase().includes(q) ||
    String(r.current_ipv4 || '').includes(q)
  )
})

const resetState = () => {
  contextVersion++
  loading.value = false
  testing.value = false
  syncingAll.value = false
  notice.value = ''
  rows.value = []
}

onScopeDispose(resetState)

const request = (data) => http.postByIndex('/admin/api', data, props.apiIndex, { autoRedirect: false })

const formatTime = (value) => {
  if (!value) return ''
  const d = new Date(Number(value))
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString()
}

const showNotice = (text, type = 'success') => {
  noticeType.value = type
  notice.value = text
}

const loadDdns = async () => {
  if (!props.active) return
  loading.value = true
  const ver = contextVersion
  try {
    const res = await request({ action: 'ddns_list' })
    if (ver !== contextVersion) return
    if (!res.error && Array.isArray(res.data?.items)) {
      rows.value = res.data.items.map(item => ({ ...item }))
    }
  } finally {
    if (ver === contextVersion) loading.value = false
  }
}

watch(() => [props.active, props.apiIndex], ([active]) => {
  resetState()
  if (active) loadDdns()
}, { immediate: true })

const testConnection = async () => {
  if (testing.value) return
  testing.value = true
  notice.value = ''
  const ver = contextVersion
  try {
    const res = await request({
      action: 'ddns_test',
      cf_dns_token: String(props.settings.cf_dns_token || '').trim(),
      cloudflare_token: String(props.settings.cloudflare_token || '').trim(),
      cf_dns_reuse_cf_token: Boolean(props.settings.cf_dns_reuse_cf_token),
      cf_dns_zone_id: String(props.settings.cf_dns_zone_id || '').trim()
    })
    if (ver !== contextVersion) return
    if (res.error || !res.data?.success) {
      showNotice(props.trans[res.error] || res.error || props.trans.cfDdnsTestFailed, 'error')
      return
    }
    const zoneNames = (res.data.zones || []).map(z => z.name).join(', ')
    showNotice(`${props.trans.cfDdnsTestSuccess}: ${zoneNames}`, 'success')
  } finally {
    if (ver === contextVersion) testing.value = false
  }
}

const saveRow = async (row) => {
  if (rowBusy[row.server_id]) return
  rowBusy[row.server_id] = 'save'
  notice.value = ''
  const ver = contextVersion
  try {
    const res = await request({
      action: 'ddns_save',
      server_id: row.server_id,
      config: {
        enabled: row.enabled,
        domain: row.domain,
        record_types: row.record_types,
        proxied: row.proxied,
        ttl: Number(row.ttl) || 1,
        zone_id: row.zone_id || ''
      }
    })
    if (ver !== contextVersion) return
    if (res.error) {
      showNotice(props.trans[res.error] || res.error, 'error')
      return
    }
    showNotice(`${row.server_name}: ${props.trans.cfDdnsSaved}`, 'success')
    await loadDdns()
  } finally {
    delete rowBusy[row.server_id]
  }
}

const syncRow = async (row) => {
  if (rowBusy[row.server_id] || !row.domain) return
  rowBusy[row.server_id] = 'sync'
  notice.value = ''
  const ver = contextVersion
  try {
    // Save current row edits first before syncing so user doesn't have to click Save then Sync
    const saveRes = await request({
      action: 'ddns_save',
      server_id: row.server_id,
      config: {
        enabled: row.enabled,
        domain: row.domain,
        record_types: row.record_types,
        proxied: row.proxied,
        ttl: Number(row.ttl) || 1,
        zone_id: row.zone_id || ''
      }
    })
    if (ver !== contextVersion) return
    if (saveRes.error) {
      showNotice(props.trans[saveRes.error] || saveRes.error, 'error')
      return
    }

    const res = await request({
      action: 'ddns_sync',
      server_id: row.server_id,
      force: true
    })
    if (ver !== contextVersion) return
    const first = res.data?.results?.[0]
    if (res.error || !first?.ok) {
      showNotice(`${row.server_name}: ${first?.error || res.error || props.trans.cfDdnsSyncFailed}`, 'error')
    } else {
      showNotice(`${row.server_name} (${first.domain}): ${first.comment || props.trans.cfDdnsSynced}`, 'success')
    }
    await loadDdns()
  } finally {
    delete rowBusy[row.server_id]
  }
}

const syncAll = async () => {
  if (syncingAll.value) return
  const enabledCount = rows.value.filter(r => r.enabled && String(r.domain || '').trim()).length
  if (enabledCount === 0) {
    showNotice(props.trans.cfDdnsSyncAllNoEnabled, 'error')
    return
  }
  const confirmMsg = String(props.trans.cfDdnsSyncAllConfirm || '').replace('{count}', String(enabledCount))
  if (typeof window !== 'undefined' && confirmMsg && !window.confirm(confirmMsg)) {
    return
  }
  syncingAll.value = true
  notice.value = ''
  const ver = contextVersion
  try {
    const res = await request({ action: 'ddns_sync', force: true })
    if (ver !== contextVersion) return
    if (res.error) {
      showNotice(props.trans[res.error] || res.error || props.trans.cfDdnsSyncFailed, 'error')
      return
    }
    const { total = 0, succeeded = 0, failed = 0 } = res.data || {}
    showNotice(
      `${props.trans.cfDdnsSyncAllDone} (${succeeded}/${total}${failed ? `, ${failed} ${props.trans.cfDdnsStatusError}` : ''})`,
      failed > 0 ? 'error' : 'success'
    )
    await loadDdns()
  } finally {
    if (ver === contextVersion) syncingAll.value = false
  }
}
</script>

<style scoped>
.section-header-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.section-title-inline { margin-bottom: 0 !important; }
.ddns-hint { margin: 0 0 12px; font-size: 0.86em; opacity: 0.78; line-height: 1.5; }
.ddns-global-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 12px; }
.ddns-search-input { flex: 1; min-width: 180px; max-width: 300px; margin-left: auto; }
.ddns-notice { margin: 0 0 12px; padding: 8px 12px; border-radius: 6px; font-size: 0.86em; word-break: break-word; }
.ddns-notice.is-success { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; }
.ddns-notice.is-error { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); color: #f87171; }
.ddns-table-wrap { overflow-x: auto; border: 1px solid var(--border-color, #333); border-radius: 8px; }
.ddns-table { width: 100%; border-collapse: collapse; font-size: 0.84em; }
.ddns-table th, .ddns-table td { padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333); text-align: left; vertical-align: middle; }
.ddns-table th { font-weight: 600; opacity: 0.82; white-space: nowrap; }
.ddns-table tbody tr:last-child td { border-bottom: none; }
.ddns-table tbody tr.is-drifted { background: rgba(245, 158, 11, 0.08); }
.ddns-server-cell { min-width: 180px; max-width: 260px; }
.ddns-server-name { font-weight: 600; word-break: break-word; }
.ddns-ip-line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 3px; font-size: 0.88em; opacity: 0.82; }
.ddns-domain-input { min-width: 165px; }
.ddns-compact-select { min-width: 82px; }
.ddns-center { text-align: center !important; }
.ddns-status-cell { min-width: 135px; max-width: 210px; }
.ddns-status-line { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.ddns-badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 0.8em; font-weight: 600; }
.ddns-badge.is-ok { background: rgba(16, 185, 129, 0.16); color: #10b981; }
.ddns-badge.is-error { background: rgba(239, 68, 68, 0.16); color: #f87171; }
.ddns-badge.is-drift { background: rgba(245, 158, 11, 0.18); color: #f59e0b; }
.ddns-trigger-tag { font-size: 0.78em; opacity: 0.75; }
.ddns-synced-ip, .ddns-synced-time, .ddns-error-text { display: block; margin-top: 2px; font-size: 0.84em; }
.ddns-synced-time { opacity: 0.68; }
.ddns-error-text { color: #f87171; word-break: break-word; }
.ddns-actions-cell { white-space: nowrap; }
.ddns-actions-cell .btn + .btn { margin-left: 6px; }
</style>
