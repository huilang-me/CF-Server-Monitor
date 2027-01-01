import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

const storage = new Map()
globalThis.localStorage = {
  getItem: key => storage.get(key) || null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { language: 'en', languages: ['en'] }
})
globalThis.window = {
  location: { origin: 'http://localhost:8787', protocol: 'http:', host: 'localhost:8787', pathname: '/' },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
}

test('server card distinguishes no samples from a failed probe', async () => {
  const vite = await createServer({
    configFile: false,
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true }
  })

  try {
    const { useServerCardData } = await vite.ssrLoadModule('/src/frontend/composables/useServerCardData.js')
    const { setLanguage } = await vite.ssrLoadModule('/src/frontend/utils/i18n.js')
    const makeCard = (server, sysConfig = {}) => useServerCardData({
      server: {
        id: 'server-1',
        name: 'Test server',
        ping: [],
        loss: [],
        ...server
      },
      sysConfig: {
        show_three_net_details: true,
        latency_window: { points: 3, hours: 1 },
        ...sysConfig
      }
    })

    const noSample = makeCard({ ping_ct: null, loss_ct: null })
    assert.equal(noSample.threeNetDetails.value[0].latestPing, null)
    assert.equal(noSample.formatPingValue(null, null), 'No samples')
    assert.equal(noSample.formatLossValue(null), 'No samples')
    assert.equal(noSample.getPingColor(null, null), 'rgba(255, 255, 255, 0.08)')

    const failedProbe = makeCard({ ping_ct: null, loss_ct: 100 })
    assert.equal(failedProbe.formatPingValue(null, 100), 'TIMEOUT')
    assert.equal(failedProbe.formatLossValue(100), '100%')
    assert.equal(failedProbe.getPingColor(null, 100), 'var(--accent-red)')

    const zeroLoss = makeCard({ ping_ct: 42, loss_ct: 0 })
    assert.equal(zeroLoss.formatPingValue(42, 0), '42ms')
    assert.equal(zeroLoss.formatLossValue(0), '0%')
    assert.equal(zeroLoss.getLossColor(0), 'var(--accent-green)')

    const emptyBucket = makeCard({
      ping_ct: 42,
      loss_ct: 0,
      ping: [{ ts: 1, ct: null }],
      loss: [{ ts: 1, ct: null }]
    })
    assert.match(emptyBucket.threeNetDetails.value[0].points[0].pingTooltip, /No samples/)
    assert.doesNotMatch(emptyBucket.threeNetDetails.value[0].points[0].pingTooltip, /Offline/)
    assert.equal(emptyBucket.threeNetDetails.value[0].points[0].pingColor, 'rgba(255, 255, 255, 0.08)')

    for (const [lang, text] of [['zh', '无样本'], ['zh-TW', '無樣本'], ['ja', 'サンプルなし']]) {
      assert.equal(await setLanguage(lang), true)
      assert.equal(noSample.formatPingValue(null, null), text)
      assert.equal(noSample.formatLossValue(null), text)
    }
    await setLanguage('en')

    const legacyNames = {
      custom_ct_name: '电信',
      custom_cu_name: '联通',
      custom_cm_name: '移动',
      custom_bd_name: 'BGP',
      node_1_name: 'Node 1',
      theme_options: { three_net_panel_count: 5 }
    }
    const legacyCard = makeCard({
      ping_ct: 42,
      loss_ct: 0,
      ping_cu: 30,
      loss_cu: 0,
      ping_cm: 20,
      loss_cm: 0,
      ping_bd: 10,
      loss_bd: 0,
      ping_node_1: 15,
      loss_node_1: 0
    }, legacyNames)

    assert.deepEqual(legacyCard.threeNetDetails.value.map(row => row.label), [
      'Telecom', 'Union Telecom', 'Mobile Telecom', 'BGP', 'Node 1'
    ])
    assert.equal(await setLanguage('zh'), true)
    assert.deepEqual(legacyCard.threeNetDetails.value.map(row => row.label), [
      '电信', '联通', '移动', 'BGP', '节点 1'
    ])
    assert.deepEqual(legacyCard.pingList.value.map(row => row.label), [
      '电信', '联通', '移动', 'BGP', '节点 1', '节点 2', '节点 3', '节点 4'
    ])

    const customCard = makeCard({
      ping_ct: 42,
      loss_ct: 0
    }, {
      custom_ct_name: 'My CT'
    })
    assert.equal(customCard.threeNetDetails.value[0].label, 'My CT')
    await setLanguage('en')
  } finally {
    await vite.close()
  }
})
