import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isHeicImage, normalizeImageForUpload } from '../utils/imageUpload'

class FakeImage {
  naturalWidth = 4032
  naturalHeight = 3024
  width = 4032
  height = 3024

  set src(value) {
    this._src = value
    queueMicrotask(() => this.onload?.())
  }

  get src() {
    return this._src
  }
}

describe('imageUpload', () => {
  const originalToBlob = HTMLCanvasElement.prototype.toBlob

  beforeEach(() => {
    vi.stubGlobal('Image', FakeImage)
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:heic-preview'),
      revokeObjectURL: vi.fn(),
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    })
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      writable: true,
      value: vi.fn(callback => callback(new Blob(['jpeg'], { type: 'image/jpeg' }))),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    if (originalToBlob) {
      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
        configurable: true,
        writable: true,
        value: originalToBlob,
      })
    } else {
      delete HTMLCanvasElement.prototype.toBlob
    }
  })

  it('识别 HEIC/HEIF 的扩展名和 MIME 类型', () => {
    expect(isHeicImage({ name: 'IMG_0001.HEIC', type: '' })).toBe(true)
    expect(isHeicImage({ name: 'photo.heif', type: 'image/heif' })).toBe(true)
    expect(isHeicImage({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(false)
  })

  it('非 HEIC 图片直接返回原文件', async () => {
    const file = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' })

    await expect(normalizeImageForUpload(file)).resolves.toBe(file)
  })

  it('将 HEIC 转换为 JPEG 文件', async () => {
    const file = new File(['heic'], 'IMG_0001.HEIC', {
      type: 'image/heic',
      lastModified: 123,
    })

    const converted = await normalizeImageForUpload(file)

    expect(converted).toBeInstanceOf(File)
    expect(converted.name).toBe('IMG_0001.jpg')
    expect(converted.type).toBe('image/jpeg')
    expect(converted.lastModified).toBe(123)
    expect(URL.createObjectURL).toHaveBeenCalledWith(file)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:heic-preview')
  })

  it('HEIC 解码一直不回调时超时，不会无限等待', async () => {
    vi.useFakeTimers()
    class SilentImage {
      set src(_value) {}
    }
    vi.stubGlobal('Image', SilentImage)
    const file = new File(['heic'], 'IMG_0002.HEIC', { type: 'image/heic' })

    const pending = normalizeImageForUpload(file, { maxDimension: 4096 })
    const errorPromise = pending.catch(error => error)
    await vi.advanceTimersByTimeAsync(30_001)
    const error = await errorPromise

    expect(error.message).toContain('HEIC 照片解码超时')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:heic-preview')
  })
})
