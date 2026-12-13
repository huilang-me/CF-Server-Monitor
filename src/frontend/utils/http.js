import { getApiBases } from './config'
import { STORAGE } from './constants'

const DEFAULT_ERROR_MESSAGES = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  500: 'Internal Server Error'
}

const TURNSTILE_VERIFIED_KEY = STORAGE.TURNSTILE_VERIFIED
// 启动路径等关键请求的超时时长，需通过 options.timeoutMs 显式启用；
// 未启用的请求（如 /updateDatabase、长历史查询）保持无超时，避免误伤合法慢接口
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

const getAdminPath = () => {
  return '/admin'
}

const redirectToAdminLogin = () => {
  if (typeof window === 'undefined') return

  const adminPath = getAdminPath()
  if (window.location.pathname === adminPath || window.location.pathname.startsWith(`${adminPath}/`)) {
    // 401 时 handleResponse 已清除 jwt_token，reload 后后台落到登录页，不会再次触发 401
    window.location.reload()
    return
  }

  window.location.assign(adminPath)
}

const createHeaders = (includeAuth = true, includeTurnstile = true, baseUrl = null, options = {}) => {
  const {
    includeTurnstileToken = includeTurnstile,
    includeTurnstileVerified = true
  } = options
  const headers = {
    'Content-Type': 'application/json'
  }
  
  if (includeAuth) {
    const token = localStorage.getItem(STORAGE.JWT_TOKEN)
    if (token) {
      headers['Authorization'] = 'Bearer ' + token
    }
  }
  
  if (includeTurnstile && includeTurnstileToken) {
    const turnstileToken = localStorage.getItem(STORAGE.TURNSTILE_TOKEN)
    if (turnstileToken) {
      headers['X-Turnstile-Token'] = turnstileToken
    }
  }

  if (includeTurnstileVerified) {
    const turnstileVerified = localStorage.getItem(TURNSTILE_VERIFIED_KEY)
    if (turnstileVerified) {
      headers['X-Turnstile-Verified'] = turnstileVerified
    }
  }
  
  return headers
}

const pendingAuthVerifyByBase = new Map()

const syncRefreshedToken = (res) => {
  const refreshedToken = res?.headers?.get?.('X-Refreshed-Token')
  if (refreshedToken) {
    localStorage.setItem(STORAGE.JWT_TOKEN, refreshedToken)
  }
}

const verifyAuthSession = async (baseUrl = null) => {
  const base = baseUrl || getApiBases()[0] || ''
  if (pendingAuthVerifyByBase.has(base)) {
    return pendingAuthVerifyByBase.get(base)
  }

  const promise = (async () => {
    try {
      const headers = createHeaders(true, false, base, { includeTurnstileVerified: false })
      const res = await doFetch(`${base}/api/config`, {
        method: 'GET',
        headers,
        credentials: 'include'
      }, DEFAULT_REQUEST_TIMEOUT_MS)
      syncRefreshedToken(res)
      if (!res.ok) {
        console.warn('Auth verification returned non-OK status:', res.status)
        return { confirmedUnauthenticated: false, status: res.status }
      }
      const data = await res.json()
      const authorized = data?.authorization === true
      return { confirmedUnauthenticated: !authorized, authorized, status: res.status }
    } catch (err) {
      console.error('Failed to verify auth session:', err)
      return { confirmedUnauthenticated: false, status: 0 }
    } finally {
      pendingAuthVerifyByBase.delete(base)
    }
  })()

  pendingAuthVerifyByBase.set(base, promise)
  return promise
}

const handleResponse = async (res, options = {}) => {
  const { autoRedirect = true, baseUrl = null, skipAuthVerify = false } = options
  
  if (res.status === 401) {
    if (!skipAuthVerify) {
      const verifyResult = await verifyAuthSession(baseUrl)
      if (verifyResult.confirmedUnauthenticated) {
        localStorage.removeItem(STORAGE.JWT_TOKEN)
        if (autoRedirect) {
          redirectToAdminLogin()
        }
      }
    }
    return { error: DEFAULT_ERROR_MESSAGES[401], status: 401 }
  }
  
  if (res.status === 403) {
    localStorage.removeItem(STORAGE.TURNSTILE_TOKEN)
    localStorage.removeItem(TURNSTILE_VERIFIED_KEY)
    if (autoRedirect) {
      window.location.reload()
    }
    return { error: DEFAULT_ERROR_MESSAGES[403], status: 403 }
  }

  syncRefreshedToken(res)

  if (!res.ok) {
    let errorMessage = DEFAULT_ERROR_MESSAGES[res.status] || 'Request failed'
    let errorCode = res.status
    let errorMessageKey = null
    try {
      const data = await res.json()
      if (data.message) {
        errorMessageKey = data.message
      }
      if (data.error) {
        errorMessage = data.error
      }
      if (data.code) {
        errorCode = data.code
        if (!data.error && typeof data.code === 'string') {
          errorMessage = data.code
        }
      }
    } catch (e) {
      // ignore
    }
    return { error: errorMessage, code: errorCode, status: res.status, message: errorMessageKey }
  }
  
  try {
    const data = await res.json()
    if (data && data.turnstile_verified) {
      localStorage.setItem(TURNSTILE_VERIFIED_KEY, data.turnstile_verified)
      localStorage.removeItem(STORAGE.TURNSTILE_TOKEN)
    }
    return { data, status: res.status }
  } catch (e) {
    return { data: null, status: res.status }
  }
}

const doFetch = async (url, init, timeoutMs = null) => {
  if (!timeoutMs) {
    return fetch(url, init)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

const request = async (method, url, body, options = {}) => {
  const { includeAuth = true, includeTurnstile = true, autoRedirect = true, baseUrl = null, timeoutMs = null, skipAuthVerify = false } = options
  const headers = createHeaders(includeAuth, includeTurnstile, baseUrl, options)
  const base = baseUrl || getApiBases()[0]

  try {
    const res = await doFetch(`${base}${url}`, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
      credentials: 'include'
    }, timeoutMs)
    return { ...(await handleResponse(res, { autoRedirect, baseUrl: base, skipAuthVerify: skipAuthVerify || url.startsWith('/api/config') })), baseUrl: base }
  } catch (e) {
    if (e.name === 'AbortError') {
      return { error: 'timeout', status: 0, baseUrl: base, timeout: true }
    }
    return { error: e.message || 'Network error', status: 0, baseUrl: base }
  }
}

const fetchWithBase = async (baseUrl, url, options, method = 'GET', body = null) => {
  const { includeAuth = true, includeTurnstile = true, autoRedirect = true, timeoutMs = null, skipAuthVerify = false } = options
  const headers = createHeaders(includeAuth, includeTurnstile, baseUrl, options)

  try {
    const res = await doFetch(`${baseUrl}${url}`, {
      method,
      headers,
      body,
      credentials: 'include'
    }, timeoutMs)
    const result = await handleResponse(res, { autoRedirect, baseUrl, skipAuthVerify: skipAuthVerify || url.startsWith('/api/config') })
    return { ...result, baseUrl }
  } catch (e) {
    if (e.name === 'AbortError') {
      return { error: 'timeout', status: 0, baseUrl, timeout: true }
    }
    throw e
  }
}

export const http = {
  get(url, options = {}) {
    return request('GET', url, null, options)
  },

  post(url, body = {}, options = {}) {
    return request('POST', url, body, options)
  },

  put(url, body = {}, options = {}) {
    return request('PUT', url, body, options)
  },

  delete(url, options = {}) {
    return request('DELETE', url, null, options)
  },

  async getAll(url, options = {}) {
    const bases = getApiBases()
    if (bases.length === 0) {
      const result = await this.get(url, options)
      return [{ ...result, baseUrl: getApiBases()[0] }]
    }

    const promises = bases.map(baseUrl =>
      fetchWithBase(baseUrl, url, options, 'GET', null)
    )

    const settled = await Promise.allSettled(promises)
    return settled.map((r, i) => r.status === 'fulfilled' ? r.value : { error: r.reason?.message || 'Request failed', status: 0, baseUrl: bases[i] })
  },

  async getAllWithProgress(url, onResult, options = {}) {
    const bases = getApiBases()
    if (bases.length === 0) {
      const result = await this.get(url, options)
      onResult({ ...result, baseUrl: getApiBases()[0] })
      return
    }

    const promises = bases.map(baseUrl =>
      fetchWithBase(baseUrl, url, options, 'GET', null)
        .then(result => {
          onResult({ ...result, baseUrl })
        })
        .catch(e => {
          const isCors = /failed to fetch|networkerror|cors/i.test(e.message)
          onResult({ error: e.message, status: 0, baseUrl, corsError: isCors })
        })
    )

    await Promise.allSettled(promises)
  },

  async postAll(url, body = {}, options = {}) {
    const bases = getApiBases()
    if (bases.length === 0) {
      const result = await this.post(url, body, options)
      return [{ ...result, baseUrl: getApiBases()[0] }]
    }

    const promises = bases.map(baseUrl =>
      fetchWithBase(baseUrl, url, options, 'POST', JSON.stringify(body))
    )

    const settled = await Promise.allSettled(promises)
    return settled.map(r => r.status === 'fulfilled' ? r.value : { error: r.reason?.message || 'Request failed', status: 0, baseUrl: '' })
  },

  getByIndex(url, index = 0, options = {}) {
    const bases = getApiBases()
    const base = (bases.length > 0 && bases[index] !== undefined) ? bases[index] : getApiBases()[0]
    return this.get(url, { ...options, baseUrl: base })
  },

  postByIndex(url, body = {}, index = 0, options = {}) {
    const bases = getApiBases()
    const base = (bases.length > 0 && bases[index] !== undefined) ? bases[index] : getApiBases()[0]
    return this.post(url, body, { ...options, baseUrl: base })
  }
}

export const isAdminLoggedIn = () => {
  return !!localStorage.getItem(STORAGE.JWT_TOKEN)
}

export default http
