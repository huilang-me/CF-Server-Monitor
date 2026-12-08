<template>
  <details class="asset-meta-section ddns-modal-section" :open="isOpen" @toggle="onToggle">
    <summary class="asset-meta-summary">
      <span>▸ {{ trans.cfDdnsTitle }}</span>
      <small class="asset-meta-hint">
        <template v-if="form.domain">
          {{ form.domain }} ({{ form.enabled ? trans.cfDdnsStatusOk : trans.cfDdnsColEnable }})
        </template>
        <template v-else>
          {{ trans.cfDdnsModalHint }}
        </template>
      </small>
    </summary>

    <div class="asset-meta-body">
      <div v-if="loading" class="ddns-modal-hint">{{ trans.cfDdnsLoading }}...</div>
      <template v-else>
        <div class="form-row mobile-two-row">
          <div class="form-group flex-1">
            <label class="form-label">{{ trans.cfDdnsColDomain }}</label>
            <input
              v-model.trim="form.domain"
              type="text"
              autocomplete="off"
              class="form-input"
              placeholder="node.example.com"
            >
          </div>
          <div class="form-group flex-1">
            <label class="form-label">{{ trans.cfDdnsColType }}</label>
            <select v-model="form.record_types" class="form-select">
              <option value="A">A</option>
              <option value="AAAA">AAAA</option>
              <option value="both">A+AAAA</option>
            </select>
          </div>
          <div class="form-group flex-1">
            <label class="form-label">TTL</label>
            <select v-model.number="form.ttl" class="form-select" :disabled="form.proxied">
              <option :value="1">Auto</option>
              <option :value="60">60s</option>
              <option :value="300">300s</option>
              <option :value="600">600s</option>
              <option :value="3600">3600s</option>
            </select>
          </div>
        </div>

        <div class="form-row mobile-two-row">
          <div class="form-group flex-1">
            <label class="form-label">{{ trans.cfDdnsZoneId }}</label>
            <input
              v-model.trim="form.zone_id"
              type="text"
              autocomplete="off"
              class="form-input"
              :placeholder="trans.cfDdnsZoneIdPlaceholder"
            >
          </div>
          <div class="form-group flex-1 ddns-modal-checks">
            <div class="checkbox-item no-margin">
              <input type="checkbox" :id="`modal_ddns_enabled_${serverId}`" v-model="form.enabled">
              <label :for="`modal_ddns_enabled_${serverId}`"><b>{{ trans.cfDdnsColEnable }}</b></label>
            </div>
            <div class="checkbox-item no-margin">
              <input type="checkbox" :id="`modal_ddns_proxied_${serverId}`" v-model="form.proxied">
              <label :for="`modal_ddns_proxied_${serverId}`">{{ trans.cfDdnsColProxy }}</label>
            </div>
          </div>
        </div>

        <div v-if="statusMeta.current_ipv4 || statusMeta.current_ipv6 || statusMeta.last_status" class="ddns-modal-meta">
          <span v-if="statusMeta.current_ipv4"><code>v4: {{ statusMeta.current_ipv4 }}</code></span>
          <span v-if="statusMeta.current_ipv6"><code>v6: {{ statusMeta.current_ipv6 }}</code></span>
          <span v-if="statusMeta.last_status" :class="['ddns-modal-badge', statusMeta.last_status === 'error' ? 'is-error' : 'is-ok']">
            {{ statusMeta.last_status === 'error' ? trans.cfDdnsStatusError : (statusMeta.last_status === 'unchanged' ? trans.cfDdnsStatusUnchanged : trans.cfDdnsStatusOk) }}
          </span>
          <span v-if="statusMeta.last_error" class="ddns-modal-err">{{ statusMeta.last_error }}</span>
        </div>

        <p v-if="notice" role="status" :class="['ddns-modal-notice', noticeType === 'error' ? 'is-error' : 'is-success']">
          {{ notice }}
        </p>

        <div class="ddns-modal-actions">
          <button type="button" class="btn btn-sm" :disabled="busy" @click="saveConfig">
            {{ busy === 'save' ? '⏳' : trans.save }}
          </button>
          <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !form.domain" @click="syncNow">
            {{ busy === 'sync' ? '⏳' : trans.cfDdnsSyncOneBtn }}
          </button>
        </div>
      </template>
    </div>
  </details>
</template>

<script setup>
import { reactive, ref, watch } from 'vue'
import { http } from '../../../utils/http.js'

const props = defineProps({
  trans: { type: Object, required: true },
  show: { type: Boolean, default: false },
  serverId: { type: String, default: '' },
  apiIndex: { type: Number, default: 0 }
})

const loading = ref(false)
const busy = ref('')
const notice = ref('')
const noticeType = ref('success')
const isOpen = ref(false)

const form = reactive({
  enabled: false,
  domain: '',
  record_types: 'A',
  proxied: false,
  ttl: 1,
  zone_id: ''
})

const statusMeta = reactive({
  current_ipv4: '',
  current_ipv6: '',
  last_status: '',
  last_error: ''
})

let requestVersion = 0

const resetForm = () => {
  form.enabled = false
  form.domain = ''
  form.record_types = 'A'
  form.proxied = false
  form.ttl = 1
  form.zone_id = ''
  statusMeta.current_ipv4 = ''
  statusMeta.current_ipv6 = ''
  statusMeta.last_status = ''
  statusMeta.last_error = ''
  notice.value = ''
  isOpen.value = false
}

const request = (data) => http.postByIndex('/admin/api', data, props.apiIndex, { autoRedirect: false })

const loadForServer = async () => {
  if (!props.show || !props.serverId) return
  loading.value = true
  notice.value = ''
  const ver = ++requestVersion
  try {
    const res = await request({ action: 'ddns_list' })
    if (ver !== requestVersion) return
    const item = Array.isArray(res.data?.items)
      ? res.data.items.find(x => String(x.server_id) === String(props.serverId))
      : null
    if (item) {
      form.enabled = Boolean(item.enabled)
      form.domain = item.domain || ''
      form.record_types = item.record_types || 'A'
      form.proxied = Boolean(item.proxied)
      form.ttl = Number(item.ttl) || 1
      form.zone_id = item.zone_id || ''
      statusMeta.current_ipv4 = item.current_ipv4 || ''
      statusMeta.current_ipv6 = item.current_ipv6 || ''
      statusMeta.last_status = item.last_status || ''
      statusMeta.last_error = item.last_error || ''
      isOpen.value = Boolean(item.domain || item.enabled)
    } else {
      resetForm()
    }
  } finally {
    if (ver === requestVersion) loading.value = false
  }
}

watch(
  () => [props.show, props.serverId, props.apiIndex],
  ([show, serverId]) => {
    if (show && serverId) {
      loadForServer()
    } else {
      requestVersion++
      resetForm()
    }
  },
  { immediate: true }
)

const onToggle = (event) => {
  isOpen.value = Boolean(event?.target?.open)
}

const showNotice = (text, type = 'success') => {
  noticeType.value = type
  notice.value = text
}

const saveConfig = async () => {
  if (busy.value || !props.serverId) return
  busy.value = 'save'
  notice.value = ''
  const ver = requestVersion
  try {
    const res = await request({
      action: 'ddns_save',
      server_id: props.serverId,
      config: {
        enabled: form.enabled,
        domain: form.domain,
        record_types: form.record_types,
        proxied: form.proxied,
        ttl: Number(form.ttl) || 1,
        zone_id: form.zone_id
      }
    })
    if (ver !== requestVersion) return
    if (res.error) {
      showNotice(props.trans[res.error] || res.error, 'error')
      return
    }
    showNotice(props.trans.cfDdnsSaved, 'success')
  } finally {
    busy.value = ''
  }
}

const syncNow = async () => {
  if (busy.value || !props.serverId || !form.domain) return
  busy.value = 'sync'
  notice.value = ''
  const ver = requestVersion
  try {
    const saveRes = await request({
      action: 'ddns_save',
      server_id: props.serverId,
      config: {
        enabled: form.enabled,
        domain: form.domain,
        record_types: form.record_types,
        proxied: form.proxied,
        ttl: Number(form.ttl) || 1,
        zone_id: form.zone_id
      }
    })
    if (ver !== requestVersion) return
    if (saveRes.error) {
      showNotice(props.trans[saveRes.error] || saveRes.error, 'error')
      return
    }
    const res = await request({
      action: 'ddns_sync',
      server_id: props.serverId,
      force: true
    })
    if (ver !== requestVersion) return
    const first = res.data?.results?.[0]
    if (res.error || !first?.ok) {
      showNotice(first?.error || res.error || props.trans.cfDdnsSyncFailed, 'error')
    } else {
      showNotice(first.comment || props.trans.cfDdnsSynced, 'success')
    }
    await loadForServer()
  } finally {
    busy.value = ''
  }
}
</script>

<style scoped>
.asset-meta-section { margin: 12px 0; padding: 10px 12px; border: 1px solid var(--border-color, rgba(128, 128, 128, 0.25)); border-radius: 6px; }
.asset-meta-summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 600; font-size: 0.92em; user-select: none; }
.asset-meta-hint { font-weight: 400; opacity: 0.7; font-size: 0.85em; }
.asset-meta-body { margin-top: 12px; }
.ddns-modal-hint { font-size: 0.86em; opacity: 0.75; }
.ddns-modal-checks { display: flex; align-items: flex-end; gap: 16px; padding-bottom: 6px; }
.ddns-modal-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 4px 0 10px; font-size: 0.84em; }
.ddns-modal-badge { padding: 1px 6px; border-radius: 4px; font-weight: 600; }
.ddns-modal-badge.is-ok { background: rgba(16, 185, 129, 0.16); color: #10b981; }
.ddns-modal-badge.is-error { background: rgba(239, 68, 68, 0.16); color: #f87171; }
.ddns-modal-err { color: #f87171; word-break: break-word; }
.ddns-modal-notice { margin: 6px 0 10px; padding: 6px 10px; border-radius: 6px; font-size: 0.84em; word-break: break-word; }
.ddns-modal-notice.is-success { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); color: #10b981; }
.ddns-modal-notice.is-error { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); color: #f87171; }
.ddns-modal-actions { display: flex; gap: 8px; justify-content: flex-end; }
</style>
