import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockFetch = vi.fn()
const mockToastError = vi.fn()

vi.stubGlobal('fetch', mockFetch)
vi.mock('../composables/useToast', () => ({
  useToast: () => ({
    error: mockToastError,
  }),
}))

let photoApi

beforeEach(async () => {
  vi.resetModules()
  mockFetch.mockReset()
  mockToastError.mockReset()
  const api = await import('../api/index.js')
  photoApi = api.photoApi
})

afterEach(() => {
  vi.useRealTimers()
  sessionStorage.clear()
})

describe('photoApi', () => {
  it('上传直接发送 File 请求体，不再先读取 ArrayBuffer', async () => {
    const file = new File(['image'], 'sample.jpg', { type: 'image/jpeg' })
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true, saved: 1 }),
    })

    await photoApi.upload(file, file.name)

    const [, options] = mockFetch.mock.calls[0]
    expect(options.body).toBe(file)
    expect(options.signal).toBeDefined()
  })

  it('上传请求一直不返回时会超时并标记结果未确认', async () => {
    vi.useFakeTimers()
    const file = new File(['image'], 'sample.jpg', { type: 'image/jpeg' })
    mockFetch.mockReturnValueOnce(new Promise(() => {}))

    const pending = photoApi.upload(file, file.name).catch(error => error)
    await vi.advanceTimersByTimeAsync(120_001)
    const error = await pending

    expect(error.isTimeout).toBe(true)
    expect(error.isUploadUncertain).toBe(true)
    expect(error.message).toContain('上传请求超时')
  })

  it('上传网络中断时标记结果未确认，供前端向服务器核对', async () => {
    const file = new File(['image'], 'sample.jpg', { type: 'image/jpeg' })
    mockFetch.mockRejectedValueOnce(new TypeError('Load failed'))

    const error = await photoApi.upload(file, file.name).catch(uploadError => uploadError)

    expect(error.isUploadUncertain).toBe(true)
    expect(error.message).toContain('正在核对照片是否已保存')
  })

  it('响应 200 但响应体一直不返回时也会超时结束', async () => {
    vi.useFakeTimers()
    const file = new File(['image'], 'sample.jpg', { type: 'image/jpeg' })
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => new Promise(() => {}),
    })

    const pending = photoApi.upload(file, file.name).catch(error => error)
    await vi.advanceTimersByTimeAsync(20_001)
    const error = await pending

    expect(error.isTimeout).toBe(true)
    expect(error.isUploadUncertain).toBe(true)
    expect(error.message).toContain('上传结果确认超时')
  })

  it('响应 200 但响应体无法解析时不会伪报成功', async () => {
    const file = new File(['image'], 'sample.jpg', { type: 'image/jpeg' })
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError('unexpected end of JSON input')),
    })

    const error = await photoApi.upload(file, file.name).catch(uploadError => uploadError)

    expect(error.isUploadUncertain).toBe(true)
    expect(error.message).toContain('上传结果无法读取')
  })

  it('上传失败时提示后端错误并抛出异常', async () => {
    const file = new File(['bad'], 'bad.txt', { type: 'text/plain' })
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ error: 'only image files are allowed' }),
    })

    await expect(photoApi.upload(file, file.name)).rejects.toThrow('only image files are allowed')
    expect(mockToastError).toHaveBeenCalledWith('only image files are allowed')
  })

  it('导入失败时提示后端错误并抛出异常', async () => {
    const file = new File(['bad zip'], 'photos.zip', { type: 'application/zip' })
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ error: 'invalid zip file' }),
    })

    await expect(photoApi.importZip(file)).rejects.toThrow('invalid zip file')
    expect(mockToastError).toHaveBeenCalledWith('invalid zip file')
  })

  it('分页查询携带页码、分类和关键词', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        items: [],
        total: 0,
        page: 2,
        page_size: 24,
        albums: [],
      }),
    })

    await photoApi.page({
      page: 2,
      page_size: 24,
      album: '旅行',
      q: '海边',
      sort: 'time_asc',
    })

    const [url] = mockFetch.mock.calls[0]
    expect(url).toBe('/photos/list?page=2&page_size=24&album=%E6%97%85%E8%A1%8C&q=%E6%B5%B7%E8%BE%B9&sort=time_asc')
  })

  it('文件名对账查询走轻量接口，超时退出且不额外弹网络错误', async () => {
    vi.useFakeTimers()
    mockFetch.mockReturnValueOnce(new Promise(() => {}))

    const pending = photoApi.names(
      { limit: 200 },
      {
        timeoutMs: 5_000,
        timeoutMessage: '核对上传结果超时',
        suppressErrorToast: true,
      },
    ).catch(error => error)
    await vi.advanceTimersByTimeAsync(5_001)
    const error = await pending

    expect(error.isTimeout).toBe(true)
    expect(error.message).toBe('核对上传结果超时')
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockFetch.mock.calls[0][0]).toBe('/photos/names?limit=200')
  })

  it('更新照片元数据使用编码后的文件名和 PUT', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true }),
    })

    await photoApi.update('海边 1.jpg', {
      description: '日落',
      album_category: '旅行',
    })

    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe('/photos/%E6%B5%B7%E8%BE%B9%201.jpg')
    expect(options.method).toBe('PUT')
    expect(JSON.parse(options.body)).toEqual({
      description: '日落',
      album_category: '旅行',
    })
  })

  it('批量删除提交文件名数组并生成原图下载地址', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true, deleted: ['a.jpg'] }),
    })

    await photoApi.bulkDelete(['a.jpg', 'b.jpg'])

    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe('/photos/bulk-delete')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({ filenames: ['a.jpg', 'b.jpg'] })
    expect(photoApi.downloadUrl('海边 1.jpg')).toBe('/photos/download/%E6%B5%B7%E8%BE%B9%201.jpg')
  })
})
