// Ping 节点显示名称：空值表示使用界面语言的默认名称。
// 旧版本把中文/英文默认名称写进了设置，这里把它们视为未设置，便于已有站点直接跟随界面语言。
export const PING_NODE_NAME_FIELDS = Object.freeze([
  'custom_ct_name',
  'custom_cu_name',
  'custom_cm_name',
  'custom_bd_name',
  'node_1_name',
  'node_2_name',
  'node_3_name',
  'node_4_name'
])

export const LEGACY_PING_NODE_NAME_DEFAULTS = Object.freeze({
  custom_ct_name: '电信',
  custom_cu_name: '联通',
  custom_cm_name: '移动',
  custom_bd_name: 'BGP',
  node_1_name: 'Node 1',
  node_2_name: 'Node 2',
  node_3_name: 'Node 3',
  node_4_name: 'Node 4'
})

export const PING_NODE_LABEL_KEYS = Object.freeze({
  custom_ct_name: 'customCt',
  custom_cu_name: 'customCu',
  custom_cm_name: 'customCm',
  node_1_name: 'customNode1',
  node_2_name: 'customNode2',
  node_3_name: 'customNode3',
  node_4_name: 'customNode4'
})

export const normalizePingNodeName = (field, value) => {
  const raw = String(value ?? '').trim()
  if (!raw || raw === LEGACY_PING_NODE_NAME_DEFAULTS[field]) return ''
  return raw
}

export const resolvePingNodeLabel = (field, value, translations = {}) => {
  const customName = normalizePingNodeName(field, value)
  if (customName) return customName
  const labelKey = PING_NODE_LABEL_KEYS[field]
  return (labelKey && translations?.[labelKey]) || LEGACY_PING_NODE_NAME_DEFAULTS[field] || ''
}
