<template>
  <div id="tab-servers" class="tab-content" :class="{ active: activeTab === 'servers' }">
    <form v-if="showAdd" class="toolbar" @submit.prevent="$emit('add-server', nameInput.value.trim(), selectedServerGroup ?? customGroup.trim())" @keydown.esc="$emit('cancel-add')">
      <input ref="nameInput" type="text" class="toolbar-input" required :placeholder="trans.serverName" :aria-label="trans.serverName">
      <div class="toolbar-select-wrapper">
        <select v-model="selectedServerGroup" class="toolbar-select" :aria-label="trans.group">
          <option v-for="group in serverGroupOptions" :key="group.value" :value="group.value">{{ group.label }}</option>
          <option :value="null">{{ trans.custom }}</option>
        </select>
        <input v-if="selectedServerGroup === null" type="text" v-model="customGroup" class="toolbar-select toolbar-custom-input"
          :placeholder="trans.group" :aria-label="trans.group">
      </div>
      <button type="submit" class="btn btn-primary">{{ trans.addServer }}</button>
      <button type="button" class="btn" @click="$emit('cancel-add')">{{ trans.cancel }}</button>
    </form>

    <div class="server-list">
      <div class="server-tools">
        <label class="server-search">
          <AdminIcon name="search" />
          <input type="search" v-model="search" class="form-input" :placeholder="searchLabel" :aria-label="searchLabel">
        </label>
        <select v-model="status" class="form-select" :aria-label="trans.status">
          <option value="">{{ trans.status }} / {{ trans.all }}</option>
          <option value="online">{{ trans.online }}</option>
          <option value="offline">{{ trans.offline }}</option>
        </select>
        <div class="admin-actions">
          <button class="btn btn-icon" @click="$emit('refresh')" :aria-label="trans.refresh" :title="trans.refresh"><AdminIcon name="refresh" /></button>
          <button class="btn" @click="$emit('refresh-cache')" :disabled="cacheRefreshing">{{ trans.refreshCache }}</button>
        </div>
      </div>
      <div v-if="selectedServers.length" class="server-batch admin-actions">
        <strong>{{ selectedServers.length }} / {{ visibleServers.length }}</strong>
        <button @click="$emit('batch-edit')" class="btn"><AdminIcon name="edit" /> {{ trans.batchEdit }}</button>
        <button @click="$emit('batch-delete')" class="btn btn-red"><AdminIcon name="remove" /> {{ trans.batchDelete }}</button>
      </div>
      <div class="table-wrapper">
        <table class="terminal-table">
          <thead>
            <tr>
              <th class="compact"><HelpTooltip :text="trans.dragSort" /></th>
              <th class="compact">
                <input type="checkbox" id="select-all" :aria-label="trans.selectAll" :disabled="!visibleServers.length"
                  :checked="!!visibleServers.length && selectedServers.length === visibleServers.length"
                  :indeterminate="selectedServers.length > 0 && selectedServers.length < visibleServers.length"
                  @change="$emit('select-all', $event.target.checked ? visibleServers.map(s => s.id) : [])">
              </th>
              <th>{{ trans.hostname }}</th>
              <th>{{ trans.status }}</th>
              <th class="ip-column">IP</th>
              <th class="group-column">{{ trans.group }}</th>
              <th class="tag-column">{{ trans.tags }}</th>
              <th class="agent-column">{{ trans.agentVersion }}</th>
              <th class="manage-column">{{ trans.actions }}</th>
              <th class="compact"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!visibleServers.length">
              <td colspan="10" class="empty-state">
                <AdminIcon :name="filtered ? 'search' : 'servers'" :size="32" />
                <strong>{{ filtered ? trans.noData : trans.noServers }}</strong>
                <button v-if="filtered" class="btn" @click="clearFilters">{{ trans.clear }}</button>
                <span v-else>{{ trans.installCommand }}</span>
              </td>
            </tr>
            <template v-for="server in visibleServers" :key="server.id">
              <tr class="server-row" :data-server-id="server.id" :class="{ selected: selectedServers.includes(server.id) }">
                <td class="compact" :class="{ 'drag-handle': !filtered }" :aria-label="trans.dragSort"
                  @pointerdown="!filtered && handlePointerDown($event, server.id)"
                  @pointermove="handlePointerMove" @pointerup="handlePointerUp" @pointercancel="handlePointerCancel">
                  <svg v-if="!filtered" width="12" height="16" viewBox="0 0 12 16" aria-hidden="true">
                    <path stroke="currentColor" stroke-width="2.5" stroke-linecap="round" d="M3 3h0m6 0h0M3 8h0m6 0h0M3 13h0m6 0h0"/>
                  </svg>
                </td>
                <td class="compact"><input type="checkbox" class="server-checkbox" :aria-label="server.name" :checked="selectedServers.includes(server.id)" @change="$emit('toggle-server', server.id)"></td>
                <td>
                  <div class="server-info">
                    <img v-if="server.region && server.region !== 'xx'" :src="getPublicAssetUrl('flags/' + getFlagRegionCode(server.region) + '.svg')" :alt="server.region" class="flag-img">
                    <a :href="getServerDetailHref(server)" class="server-name-link" :title="server.name">{{ server.name }}</a>
                  </div>
                </td>
                <td>
                  <span class="status-tag" :class="server.is_online ? 'online' : 'offline'">{{ server.is_online ? trans.online : trans.offline }}</span>
                </td>
                <td class="ip-column">
                  <div v-if="getServerIpRows(server).length" class="server-ip-list">
                    <button v-for="ip in getServerIpRows(server)" :key="ip.copyField" :title="ip.address"
                      class="spec-text" :class="{ 'spec-copied': isSpecCopied(server, ip.copyField) }"
                      @click="emitCopySpec(server, ip.copyField, ip.address)">{{ ip.address }}</button>
                  </div>
                  <span v-else>&mdash;</span>
                </td>
                <td class="group-column">{{ server.server_group || trans.default }}</td>
                <td class="tag-column">
                  <div v-if="server.tags" class="tag-list">
                    <span v-for="tag in splitTags(server.tags)" :key="tag">{{ tag }}</span>
                  </div>
                  <span v-else>&mdash;</span>
                </td>
                <td class="agent-column">
                  <div class="server-info">
                    <OsIcon :os="server.os" />
                    <button class="spec-text" :class="[getAgentVersionClass(server.agent_version), { 'spec-copied': isSpecCopied(server, 'agent_version') }]"
                      @click="emitCopySpec(server, 'agent_version', server.agent_version)">{{ server.agent_version || '-' }}</button>
                  </div>
                </td>
                <td class="manage-column">
                  <div class="admin-actions">
                    <button @click="$emit('copy-cmd', server.id)" class="btn btn-icon" :title="trans.installCommand" :aria-label="trans.installCommand"><AdminIcon :name="copiedServerId === server.id ? 'check' : 'copy'" /></button>
                    <button @click="$emit('edit', server)" class="btn btn-icon" :title="trans.edit" :aria-label="trans.edit"><AdminIcon name="edit" /></button>
                    <button @click="$emit('delete', server.id)" class="btn btn-icon btn-red" :title="trans.delete" :aria-label="trans.delete"><AdminIcon name="remove" /></button>
                  </div>
                </td>
                <td class="compact">
                  <button class="btn btn-icon expand-server" :aria-label="expanded === server.id ? trans.collapse : trans.expand"
                    :aria-expanded="expanded === server.id" @click="expanded = expanded === server.id ? null : server.id">
                    <AdminIcon name="chevron" />
                  </button>
                </td>
              </tr>
              <tr v-if="expanded === server.id" class="server-more">
                <td colspan="10">
                  <dl>
                    <div v-for="field in details(server)" :key="field.label">
                      <dt>{{ field.label }}</dt>
                      <dd>
                        <button v-if="field.key && field.value" class="spec-text" :class="{ 'spec-copied': isSpecCopied(server, field.key) }"
                          @click="emitCopySpec(server, field.key, field.value)">{{ field.value }}</button>
                        <span v-else>{{ field.value || '-' }}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>{{ trans.note }}</dt>
                      <dd><button class="note-text" :class="{ 'note-copied': copiedNoteServerId === server.id }"
                        @click="$emit('copy-note', server)">{{ server.note || '-' }}</button></dd>
                    </div>
                  </dl>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getFlagRegionCode, formatBytes } from '../../../utils/api'
import { getPublicAssetUrl } from '../../../utils/config'
import { currentLang } from '../../../utils/i18n'
import { detectBillingCycle, detectCurrencySymbol, getBillingCycleOption, getLocalizedOptionField, isEnabledFlag, isFreePrice, normalizeCurrency, normalizePrice } from '../../../utils/server.js'
import AdminIcon from './AdminIcon.vue'
import OsIcon from '../../../components/OsIcon.vue'
import HelpTooltip from '../../../components/HelpTooltip.vue'

const props = defineProps({
  showAdd: Boolean,
  trans: { type: Object, required: true },
  servers: { type: Array, default: () => [] },
  selectedServers: { type: Array, default: () => [] },
  groups: { type: Array, default: () => ['Default'] },
  activeTab: { type: String, default: 'servers' },
  selectedApiIndex: { type: Number, default: 0 },
  latestAgentVersion: { type: String, default: '' },
  cacheRefreshing: { type: Boolean, default: false },
  copiedServerId: { type: [String, Number], default: null },
  copiedNoteServerId: { type: [String, Number], default: null },
  copiedSpecKey: { type: String, default: null }
})

const selectedServerGroup = ref('')
const customGroup = ref('')

const emit = defineEmits([
  'add-server', 'cancel-add', 'refresh', 'batch-edit', 'batch-delete', 'refresh-cache', 'select-all',
  'reorder', 'toggle-server', 'copy-note',
  'copy-spec', 'copy-cmd', 'edit', 'delete'
])

const nameInput = ref(null)
const search = ref('')
const status = ref('')
const expanded = ref(null)
const searchLabel = computed(() => [props.trans.serverName, 'IP', props.trans.group, props.trans.tags].join(' / '))
const filtered = computed(() => !!(search.value.trim() || status.value))
const visibleServers = computed(() => {
  const query = search.value.trim().toLowerCase()
  return props.servers.filter(server => {
    if (status.value && !!server.is_online !== (status.value === 'online')) return false
    return !query || [server.name, server.server_group || props.trans.default, server.tags, ...getServerIpRows(server).map(ip => ip.address)]
      .some(field => String(field || '').toLowerCase().includes(query))
  })
})
const clearFilters = () => {
  search.value = ''
  status.value = ''
}
watch(() => props.showAdd, open => {
  if (open) {
    clearFilters()
    nameInput.value?.focus()
  } else {
    selectedServerGroup.value = ''
    customGroup.value = ''
  }
}, { flush: 'post' })
watch(visibleServers, rows => {
  const ids = new Set(rows.map(row => row.id))
  if (!ids.has(expanded.value)) expanded.value = null
  const selected = props.selectedServers.filter(id => ids.has(id))
  if (selected.length !== props.selectedServers.length) emit('select-all', selected)
})

const details = server => [
  { label: props.trans.hostname, value: server.name },
  ...getServerIpRows(server).map(ip => ({ label: ip.copyField === 'ip_v4' ? 'IPv4' : 'IPv6', key: ip.copyField, value: ip.address })),
  { label: props.trans.group, value: server.server_group || props.trans.default },
  { label: props.trans.tags, value: server.tags },
  { label: props.trans.agentVersion, key: 'agent_version', value: server.agent_version },
  { label: props.trans.price, key: 'price', value: formatServerPrice(server) },
  { label: props.trans.expirationDate, value: server.expire_date },
  { label: props.trans.autoRenewal, value: isServerAutoRenewal(server) ? props.trans.enabled : props.trans.disabled },
  { label: props.trans.traffic, key: 'traffic_limit', value: server.traffic_limit ? formatBytes(server.traffic_limit * 1024 ** 3) : '' }
]

const POINTER_DRAG_THRESHOLD = 6
let pointerDragState = null

const serverGroupOptions = computed(() => {
  const defaultLabel = props.trans.default || 'Default'
  const seen = new Set(['', defaultLabel])
  const options = [{ value: '', label: defaultLabel }]
  for (const group of props.groups) {
    const value = String(group || '').trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    options.push({ value, label: value })
  }
  return options
})

const getServerRow = (target) => target?.closest?.('.server-row') || null
const getServerRowAtPoint = (clientX, clientY) => {
  const element = document.elementFromPoint(clientX, clientY)
  return getServerRow(element)
}

const createDragGhost = () => {
  if (!pointerDragState?.row || pointerDragState.ghost) return
  const row = pointerDragState.row
  const rect = row.getBoundingClientRect()
  const table = row.closest('table')
  const ghost = document.createElement('div')
  ghost.className = 'server-row-drag-ghost'
  ghost.style.width = `${rect.width}px`

  const ghostTable = document.createElement('table')
  ghostTable.className = table?.className || 'terminal-table'
  const ghostBody = document.createElement('tbody')
  const rowClone = row.cloneNode(true)
  rowClone.classList.remove('dragging', 'drag-over')
  rowClone.removeAttribute('data-server-id')
  Array.from(row.children).forEach((cell, index) => {
    const cloneCell = rowClone.children[index]
    if (!cloneCell) return
    const width = cell.getBoundingClientRect().width
    cloneCell.style.width = `${width}px`
    cloneCell.style.minWidth = `${width}px`
  })
  ghostBody.appendChild(rowClone)
  ghostTable.appendChild(ghostBody)
  ghost.appendChild(ghostTable)
  row.closest('.admin-ui').appendChild(ghost)

  pointerDragState.ghost = ghost
  pointerDragState.ghostOffsetX = pointerDragState.startX - rect.left
  pointerDragState.ghostOffsetY = pointerDragState.startY - rect.top
}

const updateDragGhost = (event) => {
  if (!pointerDragState?.ghost) return
  pointerDragState.ghost.style.left = `${event.clientX - pointerDragState.ghostOffsetX}px`
  pointerDragState.ghost.style.top = `${event.clientY - pointerDragState.ghostOffsetY}px`
}

const clearPointerDragClasses = () => {
  document.querySelectorAll('.server-row.dragging, .server-row.drag-over').forEach(row => {
    row.classList.remove('dragging', 'drag-over')
  })
}

const updatePointerDragTarget = (event) => {
  if (!pointerDragState?.active) return null
  const targetRow = getServerRowAtPoint(event.clientX, event.clientY)
  const targetId = targetRow?.dataset?.serverId || ''

  if (targetId !== pointerDragState.targetId) {
    if (pointerDragState.targetRow) {
      pointerDragState.targetRow.classList.remove('drag-over')
    }
    pointerDragState.targetRow = targetRow
    pointerDragState.targetId = targetId
    if (targetRow && targetId !== pointerDragState.serverId) {
      targetRow.classList.add('drag-over')
    }
  }

  return targetRow
}

const cleanupPointerDrag = () => {
  if (pointerDragState?.handle?.releasePointerCapture && pointerDragState.pointerId !== undefined) {
    try {
      pointerDragState.handle.releasePointerCapture(pointerDragState.pointerId)
    } catch (_) {}
  }
  clearPointerDragClasses()
  pointerDragState?.ghost?.remove()
  document.body.classList.remove('server-row-drag-active')
  pointerDragState = null
}

const startPointerDrag = (event) => {
  if (!pointerDragState || pointerDragState.active) return
  pointerDragState.active = true
  pointerDragState.row?.classList.add('dragging')
  document.body.classList.add('server-row-drag-active')
  createDragGhost()
  updateDragGhost(event)
}

const handlePointerDown = (event, serverId) => {
  if (event.isPrimary === false) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const row = getServerRow(event.target)
  if (!row) return
  event.preventDefault()

  pointerDragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    serverId: String(serverId || ''),
    row,
    handle: event.currentTarget,
    active: false,
    targetId: '',
    targetRow: null,
    ghost: null,
    ghostOffsetX: 0,
    ghostOffsetY: 0
  }

  if (event.currentTarget?.setPointerCapture) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch (_) {}
  }
}

const handlePointerMove = (event) => {
  if (!pointerDragState || event.pointerId !== pointerDragState.pointerId) return

  const dx = Math.abs(event.clientX - pointerDragState.startX)
  const dy = Math.abs(event.clientY - pointerDragState.startY)
  if (!pointerDragState.active && Math.max(dx, dy) >= POINTER_DRAG_THRESHOLD) {
    startPointerDrag(event)
  }
  if (!pointerDragState.active) return

  event.preventDefault()
  updateDragGhost(event)
  updatePointerDragTarget(event)
}

const handlePointerUp = (event) => {
  if (!pointerDragState || event.pointerId !== pointerDragState.pointerId) return

  if (pointerDragState.active) {
    event.preventDefault()
    const targetId = updatePointerDragTarget(event)?.dataset.serverId
    if (targetId && !filtered.value) emit('reorder', pointerDragState.serverId, targetId)
  }

  cleanupPointerDrag()
}

const handlePointerCancel = (event) => {
  if (!pointerDragState || event.pointerId !== pointerDragState.pointerId) return
  cleanupPointerDrag()
}

onBeforeUnmount(() => {
  cleanupPointerDrag()
})

const getSpecCopyKey = (server, field) => `${server.id}:${field}`
const isSpecCopied = (server, field) => props.copiedSpecKey === getSpecCopyKey(server, field)
const emitCopySpec = (server, field, value) => {
  const text = String(value || '').trim()
  if (!text || text === '-') return
  emit('copy-spec', {
    key: getSpecCopyKey(server, field),
    text
  })
}

const splitTags = (value) => String(value || '')
  .split(',')
  .map(tag => tag.trim())
  .filter(Boolean)
const normalizePublicIpValue = (value) => String(value ?? '').trim()
const isPublicIpAvailable = (value) => {
  const normalized = normalizePublicIpValue(value)
  return normalized !== '' && normalized !== '0' && normalized.toLowerCase() !== 'false'
}
const getPublicIpAddress = (value) => {
  const normalized = normalizePublicIpValue(value)
  if (!isPublicIpAvailable(normalized) || normalized === '1') return ''
  return normalized
}
const getServerIpRows = (server) => [
  { copyField: 'ip_v4', address: getPublicIpAddress(server.ip_v4) },
  { copyField: 'ip_v6', address: getPublicIpAddress(server.ip_v6) }
].filter(item => item.address)
const trimDisplayPrice = (price) => String(price || '').replace(/\.00$/, '')
const formatServerPrice = (server) => {
  const price = normalizePrice(server.price)
  if (!price) return '-'
  if (isFreePrice(price)) return props.trans.free
  const currency = normalizeCurrency(server.currency || detectCurrencySymbol(server.price))
  const option = getBillingCycleOption(detectBillingCycle(server.price) || server.billing_cycle)
  const cycleLabel = getLocalizedOptionField(option, 'shortLabel', currentLang.value)
  return `${currency}${trimDisplayPrice(price)}/${cycleLabel}`
}
const isServerAutoRenewal = (server) => isEnabledFlag(server.auto_renewal)
const normalizeVersion = (version) => String(version || '').trim()
const getAgentVersionClass = (version) => {
  const latest = normalizeVersion(props.latestAgentVersion)
  if (!latest) return ''
  return normalizeVersion(version) === latest ? 'text-green' : 'text-red'
}
const getServerQuery = () => props.selectedApiIndex ? `?apiIndex=${props.selectedApiIndex}` : ''
// 详情页是公开页面，走域名根路径入口 /#/server/:id
const getServerDetailHref = (server) => `/#/server/${encodeURIComponent(server.id)}${getServerQuery()}`
</script>
