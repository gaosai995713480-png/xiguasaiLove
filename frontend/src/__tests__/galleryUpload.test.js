import { describe, expect, it, vi } from 'vitest'
import {
  confirmUploadedPhoto,
  findUploadedPhoto,
  photoNamesFromPayload,
  sanitizeUploadName,
} from '../utils/galleryUpload'

describe('gallery upload reconciliation', () => {
  it('能识别原文件名和后端重命名后的文件名', () => {
    const knownNames = photoNamesFromPayload({
      items: [{ filename: 'existing.jpg' }],
    })

    expect(findUploadedPhoto(
      [{ filename: 'mobile.jpg' }],
      'mobile.jpg',
      knownNames,
    )?.filename).toBe('mobile.jpg')

    expect(findUploadedPhoto(
      [{ filename: 'photo_2.jpg' }],
      'photo.jpg',
      knownNames,
    )?.filename).toBe('photo_2.jpg')
  })

  it('支持轻量文件名接口返回的 items 字符串数组', () => {
    const found = findUploadedPhoto(
      { items: ['sample.jpg', 'mobile_2.jpg'] },
      'mobile.jpg',
      photoNamesFromPayload(['sample.jpg']),
    )

    expect(found?.filename).toBe('mobile_2.jpg')
  })

  it('不会把上传前已有的同名照片当成本次上传', () => {
    const knownNames = photoNamesFromPayload([
      { filename: 'photo.jpg' },
      { filename: 'photo_2.jpg' },
    ])

    expect(findUploadedPhoto(
      [
        { filename: 'photo.jpg' },
        { filename: 'photo_2.jpg' },
      ],
      'photo.jpg',
      knownNames,
    )).toBeNull()
  })

  it('不会把相似文件名误判为后端重命名', () => {
    expect(findUploadedPhoto(
      [{ filename: 'photo_copy.jpg' }],
      'photo.jpg',
      new Set(),
    )).toBeNull()
    expect(findUploadedPhoto(
      [{ filename: 'other_2.jpg' }],
      'photo.jpg',
      new Set(),
    )).toBeNull()
  })

  it('按后端规则清理路径和非法字符', () => {
    expect(sanitizeUploadName('C:\\fakepath\\海边?.JPG')).toBe('海边_.JPG')
    expect(sanitizeUploadName('photo.jpg ')).toBe('photo.jpg')
  })

  it('首次核对未命中时会等待并继续查询', async () => {
    const listPhotos = vi.fn()
      .mockResolvedValueOnce({ items: [{ filename: 'old.jpg' }] })
      .mockResolvedValueOnce({ items: [{ filename: 'mobile_2.jpg' }] })
    const wait = vi.fn().mockResolvedValue()

    const photo = await confirmUploadedPhoto({
      uploadName: 'mobile.jpg',
      knownNames: photoNamesFromPayload([{ filename: 'old.jpg' }]),
      listPhotos,
      delays: [500, 1_500],
      wait,
    })

    expect(photo?.filename).toBe('mobile_2.jpg')
    expect(listPhotos).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledWith(500)
  })

  it('多次核对仍未命中时返回未确认，不会重传', async () => {
    const listPhotos = vi.fn().mockResolvedValue({
      items: [{ filename: 'old.jpg' }],
    })
    const wait = vi.fn().mockResolvedValue()

    const photo = await confirmUploadedPhoto({
      uploadName: 'mobile.jpg',
      knownNames: photoNamesFromPayload([{ filename: 'old.jpg' }]),
      listPhotos,
      delays: [500, 1_500],
      wait,
    })

    expect(photo).toBeNull()
    expect(listPhotos).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls).toEqual([[500], [1_500]])
  })

  it('单次核对请求失败后仍继续，最终可以确认成功', async () => {
    const listPhotos = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ items: [{ filename: 'mobile.jpg' }] })

    const photo = await confirmUploadedPhoto({
      uploadName: 'mobile.jpg',
      knownNames: new Set(),
      listPhotos,
      delays: [500],
      wait: vi.fn().mockResolvedValue(),
    })

    expect(photo?.filename).toBe('mobile.jpg')
    expect(listPhotos).toHaveBeenCalledTimes(2)
  })

  it('连续两次核对请求失败时停止等待，交给用户刷新确认', async () => {
    const listPhotos = vi.fn().mockRejectedValue(new Error('network'))
    const wait = vi.fn().mockResolvedValue()

    const photo = await confirmUploadedPhoto({
      uploadName: 'mobile.jpg',
      knownNames: new Set(),
      listPhotos,
      delays: [500, 1_500, 3_000],
      wait,
    })

    expect(photo).toBeNull()
    expect(listPhotos).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledTimes(1)
  })
})
