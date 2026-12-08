const MAX_PHOTO_NAME_LENGTH = 255
const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
])

// 上传请求失联后，先立即核对一次，再按递增间隔等待后端完成落库。
export const UPLOAD_RECONCILE_DELAYS_MS = Object.freeze([
  500,
  1_500,
  3_000,
  6_000,
  10_000,
  15_000,
])

export function photoNameKey(name) {
  return String(name || '').normalize('NFC').toLowerCase()
}

export function sanitizeUploadName(rawName) {
  let name = String(rawName || '').trim().replace(/\0/g, '')
  if (!name) return ''

  const pathParts = name.replace(/\\/g, '/').split('/')
  name = pathParts[pathParts.length - 1].trim()
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[ .]+$/g, '')
  if (!name) return ''

  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  if (WINDOWS_RESERVED_NAMES.has(stem.toLowerCase())) {
    name = `_${name}`
  }
  return name
}

export function photoNamesFromPayload(payload) {
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : []
  const names = new Set()
  items.forEach((item) => {
    const filename = typeof item === 'string' ? item : item?.filename
    if (filename) names.add(photoNameKey(filename))
  })
  return names
}

function splitFilename(filename) {
  const dot = filename.lastIndexOf('.')
  if (dot <= 0 || dot === filename.length - 1) {
    return { stem: filename, suffix: '' }
  }
  return {
    stem: filename.slice(0, dot),
    suffix: filename.slice(dot),
  }
}

function isKnownPhoto(knownNames, filename) {
  return Boolean(knownNames?.has?.(photoNameKey(filename)))
}

function matchesUploadedName(candidate, uploadName) {
  const candidateSafe = sanitizeUploadName(candidate)
  const uploadSafe = sanitizeUploadName(uploadName)
  if (!candidateSafe || !uploadSafe) return false
  if (photoNameKey(candidateSafe) === photoNameKey(uploadSafe)) return true

  const candidateParts = splitFilename(candidateSafe)
  const uploadParts = splitFilename(uploadSafe)
  if (
    !uploadParts.suffix
    || photoNameKey(candidateParts.suffix) !== photoNameKey(uploadParts.suffix)
  ) {
    return false
  }

  // 后端遇到同名文件时会生成 stem_2.ext、stem_3.ext。
  const numbered = /^(.*)_([2-9]|[1-9]\d+)$/.exec(candidateParts.stem)
  if (!numbered) return false
  const index = numbered[2]
  const maxStemLength = MAX_PHOTO_NAME_LENGTH
    - uploadParts.suffix.length
    - index.length
    - 1
  if (maxStemLength < 1) return false
  const expectedStem = `${uploadParts.stem.slice(0, maxStemLength)}_${index}`
  return photoNameKey(candidateParts.stem) === photoNameKey(expectedStem)
}

export function findUploadedPhoto(payload, uploadName, knownNames) {
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : []
  const normalizedItems = items.map((item) => (
    typeof item === 'string' ? { filename: item } : item
  ))
  return normalizedItems.find((item) => (
    item?.filename
    && !isKnownPhoto(knownNames, item.filename)
    && matchesUploadedName(item.filename, uploadName)
  )) || null
}

export async function confirmUploadedPhoto({
  uploadName,
  knownNames,
  listPhotos,
  delays = UPLOAD_RECONCILE_DELAYS_MS,
  wait = (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
}) {
  if (!knownNames || typeof listPhotos !== 'function') return null

  let consecutiveFailures = 0
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (attempt > 0) await wait(delays[attempt - 1])

    let payload
    try {
      payload = await listPhotos()
    } catch (error) {
      if (error?.isUnauthorized) throw error
      consecutiveFailures += 1
      if (consecutiveFailures >= 2) break
      continue
    }
    consecutiveFailures = 0

    const photo = findUploadedPhoto(payload, uploadName, knownNames)
    if (photo) return photo
  }
  return null
}
