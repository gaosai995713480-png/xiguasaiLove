const HEIC_EXTENSIONS = new Set(['heic', 'heif'])
const HEIC_MIME_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
])
const HEIC_DECODE_TIMEOUT_MS = 30_000
const HEIC_ENCODE_TIMEOUT_MS = 30_000

export function isHeicImage(file) {
  const type = String(file?.type || '').toLowerCase()
  if (HEIC_MIME_TYPES.has(type)) return true

  const name = String(file?.name || '').toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot >= 0 && HEIC_EXTENSIONS.has(name.slice(dot + 1))
}

function loadImage(url, timeoutMs = HEIC_DECODE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    let settled = false
    let timer = null
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      image.onload = null
      image.onerror = null
      callback(value)
    }
    timer = setTimeout(
      () => finish(reject, new Error('HEIC 照片解码超时')),
      timeoutMs,
    )
    image.onload = () => finish(resolve, image)
    image.onerror = () => finish(reject, new Error('HEIC 照片解码失败'))
    image.src = url
  })
}

function canvasToJpeg(canvas, quality, timeoutMs = HEIC_ENCODE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('HEIC 照片转换超时'))
    }, timeoutMs)
    canvas.toBlob(
      blob => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (blob) resolve(blob)
        else reject(new Error('HEIC 照片转换失败'))
      },
      'image/jpeg',
      quality,
    )
  })
}

export async function normalizeImageForUpload(
  file,
  { maxDimension = 4096, quality = 0.9 } = {},
) {
  if (!isHeicImage(file)) return file

  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const sourceWidth = image.naturalWidth || image.width
    const sourceHeight = image.naturalHeight || image.height
    if (!sourceWidth || !sourceHeight) throw new Error('HEIC 照片尺寸无效')

    const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(sourceWidth * scale))
    canvas.height = Math.max(1, Math.round(sourceHeight * scale))

    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法处理 HEIC 照片')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const blob = await canvasToJpeg(canvas, quality)
    const baseName = String(file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo'
    return new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    })
  } catch (error) {
    throw new Error(
      `${error?.message || 'HEIC 照片转换失败'}，请在 iPhone 设置中把相机格式改为“兼容性最佳”后重试`,
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
