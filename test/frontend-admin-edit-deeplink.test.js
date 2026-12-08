import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, reactive, ref } from 'vue'

import { resolveAdminEntryUrl } from '../src/frontend/router/adminEntryUrl.js'
import {
  findServerForEditDeepLink,
  resolveEditServerId,
  stripEditQuery,
  useAdminEditDeepLink
} from '../src/frontend/views/admin/composables/useAdminEditDeepLink.js'

test('resolveEditServerId 规范化字符串、数组与空值', () => {
  assert.equal(resolveEditServerId({ edit: 'srv-001' }), 'srv-001')
  assert.equal(resolveEditServerId({ edit: '  srv-002  ' }), 'srv-002')
  assert.equal(resolveEditServerId({ edit: ['', 'srv-003'] }), 'srv-003')
  assert.equal(resolveEditServerId({ edit: '' }), '')
  assert.equal(resolveEditServerId({}), '')
  assert.equal(resolveEditServerId(null), '')
})

test('findServerForEditDeepLink 与 stripEditQuery 行为正确', () => {
  const list = [
    { id: 'uuid-1', name: 'HK-01' },
    { id: 'uuid-2', name: 'JP-01' }
  ]
  assert.deepEqual(findServerForEditDeepLink(list, 'uuid-2'), list[1])
  assert.equal(findServerForEditDeepLink(list, 'uuid-999'), null)
  assert.equal(findServerForEditDeepLink([], 'uuid-1'), null)

  assert.deepEqual(stripEditQuery({ edit: 'uuid-1', apiIndex: '1' }), { apiIndex: '1' })
  assert.deepEqual(stripEditQuery({ edit: 'uuid-1' }), {})
})

test('adminEntryUrl 归一化保留 edit 与 apiIndex 查询参数', () => {
  assert.equal(
    resolveAdminEntryUrl({ pathname: '/admin', search: '?edit=uuid-1&apiIndex=2' }),
    '/admin#/admin?edit=uuid-1&apiIndex=2'
  )
  assert.equal(
    resolveAdminEntryUrl({ pathname: '/admin', hash: '#admin?edit=uuid-1' }),
    '/admin#/admin?edit=uuid-1'
  )
  assert.equal(
    resolveAdminEntryUrl({ pathname: '/admin', hash: '#/admin?edit=uuid-1&apiIndex=0' }),
    null
  )
})

test('useAdminEditDeepLink 在登录后加载完成服务器列表时自动打开编辑弹窗并清理 edit 参数', async () => {
  const scope = effectScope()
  const route = reactive({
    path: '/admin',
    query: { edit: 'uuid-2', apiIndex: '1' }
  })
  const replaceCalls = []
  const router = {
    replace(target) {
      replaceCalls.push(target)
      route.query = { ...target.query }
    }
  }
  const isLoggedIn = ref(false)
  const servers = ref([])
  const activeTab = ref('settings')
  const opened = []

  try {
    scope.run(() => {
      useAdminEditDeepLink({
        route,
        router,
        isLoggedIn,
        servers,
        activeTab,
        openEditModal: (server) => opened.push(server)
      })
    })

    // 未登录时不触发
    assert.equal(opened.length, 0)
    assert.equal(route.query.edit, 'uuid-2')

    // 登录后但列表尚未返回时不触发
    isLoggedIn.value = true
    await nextTick()
    assert.equal(opened.length, 0)

    // 列表返回后自动切回 servers 标签、打开对应弹窗并移除 edit 参数
    servers.value = [
      { id: 'uuid-1', name: 'HK-01' },
      { id: 'uuid-2', name: 'JP-01' }
    ]
    await nextTick()

    assert.equal(activeTab.value, 'servers')
    assert.deepEqual(opened, [{ id: 'uuid-2', name: 'JP-01' }])
    assert.deepEqual(replaceCalls, [{ path: '/admin', query: { apiIndex: '1' } }])
    assert.equal(route.query.edit, undefined)
    assert.equal(route.query.apiIndex, '1')

    // 后续服务器列表刷新不再重复触发
    servers.value = [...servers.value]
    await nextTick()
    assert.equal(opened.length, 1)
  } finally {
    scope.stop()
  }
})
