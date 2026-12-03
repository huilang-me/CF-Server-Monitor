<template>
  <details class="asset-meta-section" :open="hasAnyValue">
    <summary class="asset-meta-summary">
      <span>▸ {{ trans.assetMetaTitle }}</span>
      <small class="asset-meta-hint">{{ trans.assetMetaHint }}</small>
    </summary>

    <div class="asset-meta-body">
      <div class="form-row mobile-two-row">
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaProvider }}</label>
          <input type="text" v-model.trim="model.provider" class="form-input" maxlength="64" placeholder="e.g. GCP / AWS / DMIT">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaInstanceId }}</label>
          <input type="text" v-model.trim="model.instance_id" class="form-input" maxlength="128" placeholder="e.g. i-0a1b2c3d4e">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaPurpose }}</label>
          <input type="text" v-model.trim="model.purpose" class="form-input" maxlength="200" placeholder="e.g. Reverse Proxy / K3s">
        </div>
      </div>

      <div class="form-row mobile-two-row">
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaSshAlias }}</label>
          <input type="text" v-model.trim="model.ssh_alias" class="form-input" maxlength="64" placeholder="e.g. hk-edge-01">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaSshHost }}</label>
          <input type="text" v-model.trim="model.ssh_host" class="form-input" maxlength="255" placeholder="e.g. 203.0.113.10">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaSshPort }}</label>
          <input type="number" v-model.number="model.ssh_port" class="form-input" min="1" max="65535" placeholder="22">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaSshUser }}</label>
          <input type="text" v-model.trim="model.ssh_user" class="form-input" maxlength="64" placeholder="root">
        </div>
      </div>

      <div class="form-row">
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaPanelUrl }}</label>
          <input type="url" v-model.trim="model.panel_url" class="form-input" maxlength="512" placeholder="https://panel.example.com">
        </div>
        <div class="form-group flex-1">
          <label class="form-label">{{ trans.assetMetaRenewalUrl }}</label>
          <input type="url" v-model.trim="model.renewal_url" class="form-input" maxlength="512" placeholder="https://billing.example.com">
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">{{ trans.assetMetaExtraJson }}</label>
        <textarea
          v-model="extraText"
          rows="2"
          :class="['form-textarea', { 'input-invalid': extraError }]"
          placeholder='{"os_disk":"nvme","rack":"TYO-2"}'
          @blur="syncExtraToModel"
        ></textarea>
        <div v-if="extraError" class="field-error-text">{{ trans.assetMetaExtraInvalid }}</div>
      </div>
    </div>
  </details>
</template>

<script setup>
import { computed, ref, watch } from 'vue'

const model = defineModel({
  type: Object,
  default: () => ({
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
    replace_extra: true
  })
})

defineProps({
  trans: { type: Object, required: true }
})

const extraText = ref('{}')
const extraError = computed(() => {
  const raw = String(extraText.value || '').trim()
  if (!raw) return false
  try {
    const parsed = JSON.parse(raw)
    return !parsed || typeof parsed !== 'object' || Array.isArray(parsed)
  } catch (_) {
    return true
  }
})

const hasAnyValue = computed(() => {
  const m = model.value || {}
  const extraKeys = m.extra && typeof m.extra === 'object' ? Object.keys(m.extra).length : 0
  return Boolean(
    m.provider ||
    m.instance_id ||
    m.ssh_alias ||
    m.ssh_host ||
    (m.ssh_port && Number(m.ssh_port) !== 22) ||
    m.ssh_user ||
    m.panel_url ||
    m.renewal_url ||
    m.purpose ||
    extraKeys > 0
  )
})

watch(
  () => model.value?.extra,
  (val) => {
    const safeObj = val && typeof val === 'object' && !Array.isArray(val) ? val : {}
    const formatted = Object.keys(safeObj).length > 0 ? JSON.stringify(safeObj) : ''
    if (!extraError.value) {
      extraText.value = formatted
    }
  },
  { immediate: true, deep: true }
)

const syncExtraToModel = () => {
  const raw = String(extraText.value || '').trim()
  if (!raw) {
    model.value.extra = {}
    model.value.replace_extra = true
    return
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      model.value.extra = parsed
      model.value.replace_extra = true
    }
  } catch (_) {
    // Keep current model.extra when invalid; save button is disabled via parent
  }
}

watch(extraText, syncExtraToModel)

defineExpose({ hasExtraError: extraError })
</script>

<style scoped>
.asset-meta-section { margin: 12px 0; padding: 10px 12px; border: 1px solid var(--border-color, rgba(128, 128, 128, 0.25)); border-radius: 6px; }
.asset-meta-summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 600; font-size: 0.92em; user-select: none; }
.asset-meta-hint { font-weight: 400; opacity: 0.7; font-size: 0.85em; }
.asset-meta-body { margin-top: 12px; }
</style>
