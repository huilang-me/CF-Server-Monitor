import { watch } from 'vue'

/**
 * 解析路由查询参数中的待编辑服务器 ID。
 * 兼容数组形式的重复 query（取首个非空值），并自动去除首尾空白。
 */
export const resolveEditServerId = (query) => {
  const raw = query?.edit
  const candidate = Array.isArray(raw) ? raw.find(item => item != null && String(item).trim() !== '') : raw
  if (candidate === null || candidate === undefined) return ''
  return String(candidate).trim()
}

/**
 * 按 ID 在已加载的服务器列表中匹配目标记录。
 */
export const findServerForEditDeepLink = (servers, editId) => {
  const targetId = String(editId || '').trim()
  if (!targetId || !Array.isArray(servers) || servers.length === 0) return null
  return servers.find(server => server && String(server.id) === targetId) || null
}

/**
 * 移除 query 中的 edit 参数，保留 apiIndex 等其余查询字段。
 */
export const stripEditQuery = (query) => {
  const nextQuery = { ...(query || {}) }
  delete nextQuery.edit
  return nextQuery
}

/**
 * 支持通过 /admin#/admin?edit=<serverId> 直接定位并打开对应服务器的编辑弹窗。
 * 仅在已登录且服务器列表加载完成后触发，消费一次后即从 URL 中清除 edit 参数，
 * 避免关闭弹窗或刷新页面时重复弹出。
 */
export const useAdminEditDeepLink = ({
  route,
  router,
  isLoggedIn,
  servers,
  activeTab,
  openEditModal
}) => {
  const tryOpenFromQuery = () => {
    if (!isLoggedIn?.value) return false
    const editId = resolveEditServerId(route?.query)
    if (!editId) return false

    const targetServer = findServerForEditDeepLink(servers?.value, editId)
    if (!targetServer) return false

    if (activeTab) {
      activeTab.value = 'servers'
    }
    openEditModal(targetServer)

    if (router && typeof router.replace === 'function') {
      router.replace({
        path: route?.path || '/admin',
        query: stripEditQuery(route?.query)
      })
    }
    return true
  }

  watch(
    [() => resolveEditServerId(route?.query), () => isLoggedIn?.value, () => servers?.value],
    () => {
      tryOpenFromQuery()
    },
    { immediate: true }
  )

  return { tryOpenFromQuery }
}
