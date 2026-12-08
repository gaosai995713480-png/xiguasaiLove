/**
 * 统一 API 封装层
 * - 所有请求经过统一处理
 * - 401 自动跳转登录页
 * - 非 401 错误自动 Toast 提示
 */
import { useToast } from '../composables/useToast'

const BASE = ''
const UPLOAD_REQUEST_TIMEOUT_MS = 120_000
const UPLOAD_RESPONSE_TIMEOUT_MS = 20_000
const IMPORT_REQUEST_TIMEOUT_MS = 180_000
const IMPORT_RESPONSE_TIMEOUT_MS = 30_000

function createTimeoutError(message) {
  const error = new Error(message)
  error.isTimeout = true
  error.isUploadUncertain = true
  return error
}

function withTimeout(promise, timeoutMs, message) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(createTimeoutError(message)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export async function fetchWithAuth(url, options = {}) {
  const {
    timeoutMs = 0,
    timeoutMessage = '请求超时，请稍后重试',
    ...fetchOptions
  } = options
  const controller = timeoutMs > 0 ? new AbortController() : null
  let timeoutId = null
  let timedOut = false
  let timeoutPromise = null
  if (controller) {
    fetchOptions.signal = controller.signal
    timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true
        controller.abort()
        reject(createTimeoutError(timeoutMessage))
      }, timeoutMs)
    })
  }

  try {
    const res = await (controller
      ? Promise.race([fetch(`${BASE}${url}`, fetchOptions), timeoutPromise])
      : fetch(`${BASE}${url}`, fetchOptions))
    if (res.status === 401) {
      if (typeof window !== 'undefined') window.location.replace('/login')
      const error = new Error('unauthorized')
      error.isUnauthorized = true
      throw error
    }
    return res
  } catch (error) {
    if (timedOut) throw createTimeoutError(timeoutMessage)
    throw error
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

async function request(url, options = {}) {
  const {
    suppressErrorToast = false,
    ...requestOptions
  } = options
  try {
    const res = await fetchWithAuth(url, {
      ...requestOptions,
      headers: {
        'Content-Type': 'application/json',
        ...requestOptions.headers,
      },
    })
    if (!res.ok) {
      // 尝试读取后端返回的具体错误信息
      const data = await res.clone().json().catch(() => ({}))
      const msg = data.error || data.detail || ''
      const message = msg || `请求失败 (${res.status})`
      if (res.status === 403) {
        const { error } = useToast()
        error(msg || '权限不足')
      } else {
        // 400/409/500 等：优先展示后端返回的具体原因
        const { error } = useToast()
        error(message)
      }
      const apiError = new Error(message)
      apiError.isApiError = true
      apiError.status = res.status
      throw apiError
    }
    return res
  } catch (e) {
    if (
      !suppressErrorToast
      && e.message !== 'unauthorized'
      && !e.isApiError
    ) {
      const { error } = useToast()
      error('网络错误，请检查连接')
    }
    throw e
  }
}

async function get(url, options = {}) {
  const res = await request(url, options)
  return res.json()
}

async function post(url, body) {
  const res = await request(url, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return res.json()
}

async function put(url, body) {
  const res = await request(url, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
  return res.json()
}

async function del(url) {
  const res = await request(url, { method: 'DELETE' })
  return res.json()
}

async function handlePhotoResponse(
  res,
  responseTimeoutMs = 0,
  responseTimeoutMessage = '响应读取超时，请稍后重试',
  { requireJson = false } = {},
) {
  let parseFailed = false
  const dataPromise = res.json().catch(() => {
    parseFailed = true
    return {}
  })
  const data = responseTimeoutMs > 0
    ? await withTimeout(dataPromise, responseTimeoutMs, responseTimeoutMessage)
    : await dataPromise
  if (res.status === 403) {
    const { error } = useToast()
    const message = data.detail || data.error || '权限不足'
    error(message)
    throw new Error(message)
  }
  if (!res.ok) {
    const { error } = useToast()
    const message = data.detail || data.error || `请求失败 (${res.status})`
    error(message)
    throw new Error(message)
  }
  if (requireJson && parseFailed) {
    const error = new Error('上传结果无法读取，请刷新相册确认照片是否已保存')
    error.isUploadUncertain = true
    throw error
  }
  return data
}

// 上传文件（非 JSON）
async function uploadFile(
  url,
  file,
  fileName,
  { markNetworkErrorUncertain = false } = {},
) {
  let res
  try {
    res = await fetchWithAuth(url, {
      method: 'POST',
      headers: { 'X-File-Name': encodeURIComponent(fileName) },
      body: file,
      timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
      timeoutMessage: '上传请求超时，请刷新相册确认照片是否已保存',
    })
  } catch (error) {
    if (
      markNetworkErrorUncertain
      && !error?.isTimeout
      && !error?.isUnauthorized
    ) {
      const uncertainError = new Error('网络连接中断，正在核对照片是否已保存')
      uncertainError.cause = error
      uncertainError.isUploadUncertain = true
      throw uncertainError
    }
    throw error
  }
  return handlePhotoResponse(
    res,
    UPLOAD_RESPONSE_TIMEOUT_MS,
    '上传结果确认超时，请刷新相册确认照片是否已保存',
    { requireJson: true },
  )
}

// ===== 各模块 API =====

export const authApi = {
  // status 不走通用 request()，避免 401 触发 window.location.replace 导致无限刷新
  status: async () => {
    try {
      const res = await fetch('/auth/status', {
        headers: { 'Content-Type': 'application/json' },
      })
      if (res.ok) return res.json()
      return { authenticated: false }
    } catch {
      return { authenticated: false }
    }
  },
  login: async (username, password) => {
    // login 也不走通用 request()：登录失败本身就是 401，
    // 通用层会 replace 回 /login 整页刷新，导致错误提示永远显示不出来
    try {
      const res = await fetch('/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      return await res.json()
    } catch {
      return { error: '网络错误，请检查连接' }
    }
  },
  register: (username, password, invite_code) => post('/auth/register', { username, password, invite_code }),
  logout: () => post('/auth/logout', {}),
}

export const usersApi = {
  list: () => get('/api/users'),
  toggle: (id) => post(`/api/users/${id}/toggle`, {}),
  changeOwnPassword: (oldPassword, newPassword) => post('/api/users/password', {
    old_password: oldPassword,
    new_password: newPassword,
  }),
  resetUserPassword: (id, newPassword) => post(`/api/users/${id}/reset-password`, {
    new_password: newPassword,
  }),
  getInviteCode: () => get('/api/users/invite-code'),
  updateInviteCode: (code) => post('/api/users/invite-code', { code }),
}

export const danmuApi = {
  list: (limit = 50) => get(`/danmu?limit=${limit}`),
  send: (text) => post('/danmu', { text }),
  like: (id) => post('/danmu/like', { id }),
  remove: (id) => del(`/danmu?id=${id}`),
}

export const timelineApi = {
  list: () => get('/api/timeline'),
  create: (data) => post('/api/timeline', data),
  update: (id, data) => put(`/api/timeline/${id}`, data),
  remove: (id) => del(`/api/timeline?id=${id}`),
}

export const capsuleApi = {
  list: () => get('/api/capsules'),
  create: (data) => post('/api/capsules', data),
  update: (id, data) => put(`/api/capsules/${id}`, data),
  remove: (id) => del(`/api/capsules/${id}`),
  open: (id) => post('/api/capsules/open', { id }),
}

export const moodApi = {
  list: (year, month) => get(`/api/mood?year=${year}&month=${month}`),
  save: (data) => post('/api/mood', data),
  remove: (date) => del(`/api/mood?mood_date=${encodeURIComponent(date)}`),
}

export const wishApi = {
  list: () => get('/api/wishes'),
  create: (data) => post('/api/wishes', data),
  update: (id, data) => put(`/api/wishes/${id}`, data),
  achieve: (id, achieved = true) => post(`/api/wishes/${id}/achieve`, { achieved }),
  remove: (id) => del(`/api/wishes/${id}`),
}

export const dayApi = {
  get: (date) => get(`/api/day/${encodeURIComponent(date)}`),
  memory: () => get('/api/memory'),
  setMemory: (enabled) => put('/api/memory', { enabled }),
}

export const mapApi = {
  list: () => get('/api/map'),
  create: (data) => post('/api/map', data),
  update: (data) => put('/api/map', data),
  remove: (id) => del(`/api/map?id=${id}`),
  upload: (file, fileName) => uploadFile('/api/map/upload', file, fileName),
  cleanupUploads: (names) => post('/api/map/upload/cleanup', { names }),
}

export const musicApi = {
  list: () => get('/api/music'),
  add: (data) => post('/api/music', data),
  remove: (id) => del(`/api/music?id=${id}`),
  search: (keyword, platform = 'netease', limit = 8) =>
    get(`/api/music/search?keyword=${encodeURIComponent(keyword)}&platform=${platform}&limit=${limit}`),
  streamUrl: (id, platform = 'netease') => {
    const params = new URLSearchParams({
      id: String(id),
      platform: platform || 'netease',
    })
    return `/api/music/stream?${params.toString()}`
  },
  lyric: (id, platform = 'netease') =>
    get(`/api/music/lyric?id=${id}&platform=${platform}`),
}

// 首页背景音乐：管理员设置，所有登录用户共享同一首
export const bgmApi = {
  get: () => get('/api/music/bgm'),
  set: (data) => put('/api/music/bgm', data),
  clear: () => del('/api/music/bgm'),
  upload: (file) => uploadFile('/api/music/bgm/upload', file, file.name),
}

export const photoApi = {
  list: async () => {
    const res = await fetchWithAuth('/photos.json')
    return handlePhotoResponse(res)
  },
  page: (params = {}, options = {}) =>
    get(`/photos/list${toQuery(params)}`, options),
  names: (params = {}, options = {}) =>
    get(`/photos/names${toQuery(params)}`, options),
  upload: (file, fileName) => uploadFile(
    '/photos/upload-file',
    file,
    fileName,
    { markNetworkErrorUncertain: true },
  ),
  importZip: async (file) => {
    const res = await fetchWithAuth('/photos/import', {
      method: 'POST',
      body: file,
      timeoutMs: IMPORT_REQUEST_TIMEOUT_MS,
      timeoutMessage: '导入请求超时，请刷新相册确认照片是否已导入',
    })
    return handlePhotoResponse(
      res,
      IMPORT_RESPONSE_TIMEOUT_MS,
      '导入结果确认超时，请刷新相册确认照片是否已导入',
    )
  },
  update: (filename, data) => put(`/photos/${encodeURIComponent(filename)}`, data),
  bulkDelete: (filenames) => post('/photos/bulk-delete', { filenames }),
  downloadUrl: (filename) => `/photos/download/${encodeURIComponent(filename)}`,
  delete: (filename) => del(`/photos/${encodeURIComponent(filename)}`),
}

export const galleryApi = {
  verify: (password) => post('/api/gallery/verify', { password }),
  changePassword: (oldPassword, newPassword) => post('/api/gallery/password', {
    old_password: oldPassword,
    new_password: newPassword,
  }),
}

export const weatherApi = {
  weather: (city, extensions = 'base') =>
    get(`/api/weather?city=${city}&extensions=${extensions}`),
  district: (keywords, subdistrict = 1) =>
    get(`/api/weather/district?keywords=${encodeURIComponent(keywords)}&subdistrict=${subdistrict}`),
  locate: () => get('/api/weather/locate'),
}

export const configApi = {
  getCookies: () => get('/api/config/cookies'),
  updateCookies: (data) => post('/api/config/cookies', data),
  listKeys: () => get('/api/config/keys'),
  saveKey: (data) => post('/api/config/keys', data),
}

export const backupApi = {
  start: () => post('/api/backup/export', {}),
  status: () => get('/api/backup/export'),
  download: async () => {
    const res = await request('/api/backup/export/download')
    const blob = await res.blob()
    const filename = filenameFromDisposition(res.headers.get('content-disposition'))
    return { blob, filename }
  },
}

function filenameFromDisposition(header) {
  const value = header || ''
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1])
    } catch {
      return encoded[1]
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(value)
  return plain ? plain[1] : 'xiguasai-memory.zip'
}

export const jukeboxApi = {
  list: (limit = 50) => get(`/api/jukebox?limit=${limit}`),
  create: (data) => post('/api/jukebox', data),
  like: (id) => post('/api/jukebox/like', { id }),
  adopt: (id) => post('/api/jukebox/adopt', { id }),
  remove: (id) => del(`/api/jukebox?id=${id}`),
}

export const expressApi = {
  query: (num, com, phone = '') =>
    get(`/api/express/query?num=${encodeURIComponent(num)}&com=${encodeURIComponent(com)}&phone=${encodeURIComponent(phone)}`),
  detect: (num) =>
    get(`/api/express/detect?num=${encodeURIComponent(num)}`),
  companies: () => get('/api/express/companies'),
  getConfig: () => get('/api/express/config'),
  updateConfig: (data) => post('/api/express/config', data),
}

export const tripstarApi = {
  health: () => get('/api/tripstar/health'),
  createPlan: (data) => post('/api/tripstar/plan', data),
  getStatus: (taskId) => get(`/api/tripstar/status/${encodeURIComponent(taskId)}`),
  history: (limit = 10) => get(`/api/tripstar/history?limit=${limit}`),
  getMapConfig: () => get('/api/tripstar/map/config'),
  geocode: ({ city, keyword }) => get(`/api/tripstar/map/geocode${toQuery({ city, keyword })}`),
  searchPoi: ({ city, keyword, limit = 10 }) => get(`/api/tripstar/map/poi${toQuery({ city, keyword, limit })}`),
  planRoute: (data) => post('/api/tripstar/map/route', data),
  getXhsStatus: () => get('/api/tripstar/xhs/status'),
  searchXhs: ({ city, keyword = '', limit = 6 }) => get(`/api/tripstar/xhs/search${toQuery({ city, keyword, limit })}`),
}

function toQuery(params = {}) {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    search.set(key, String(value))
  })
  const query = search.toString()
  return query ? `?${query}` : ''
}

export const recipeApi = {
  list: (params = {}) => get(`/api/recipes${toQuery(params)}`),
  categories: () => get('/api/recipes/categories'),
  detail: (id) => get(`/api/recipes/${id}`),
  random: (params = {}) => get(`/api/recipes/random${toQuery(params)}`),
  updateState: (id, data) => post(`/api/recipes/${id}/state`, data),
  addRecord: (id, data) => post(`/api/recipes/${id}/records`, data),
  records: (id) => get(`/api/recipes/${id}/records`),
}

export const cookingApi = {
  records: () => get('/api/cooking/records'),
  menus: () => get('/api/cooking/menus'),
  createMenu: (data) => post('/api/cooking/menus', data),
  addMenuItem: (menuId, data) => post(`/api/cooking/menus/${menuId}/items`, data),
  completeMenu: (menuId) => post(`/api/cooking/menus/${menuId}/complete`, {}),
  removeMenuItem: (menuId, itemId) => del(`/api/cooking/menus/${menuId}/items/${itemId}`),
}

export const aiApi = {
  status: () => get('/api/ai/status'),
  getConfig: () => get('/api/ai/config'),
  updateConfig: (data) => post('/api/ai/config', data),
}
