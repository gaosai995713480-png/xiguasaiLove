import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

const mockList = vi.fn()
const mockUpload = vi.fn()
const mockImportZip = vi.fn()
const mockUpdate = vi.fn()
const mockBulkDelete = vi.fn()
const mockDelete = vi.fn()
const mockVerify = vi.fn()
const mockPush = vi.fn()

vi.mock('../api/index.js', () => ({
  photoApi: {
    list: (...args) => mockList(...args),
    page: (...args) => mockList(...args),
    upload: (...args) => mockUpload(...args),
    importZip: (...args) => mockImportZip(...args),
    update: (...args) => mockUpdate(...args),
    bulkDelete: (...args) => mockBulkDelete(...args),
    delete: (...args) => mockDelete(...args),
    downloadUrl: (filename) => `/photos/download/${encodeURIComponent(filename)}`,
  },
  galleryApi: {
    verify: (...args) => mockVerify(...args),
  },
}))

vi.mock('../stores/context', () => ({
  useContextStore: () => ({
    setPageState: vi.fn(),
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}))

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

describe('GalleryView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    sessionStorage.setItem('gallery_unlocked', '1')
    vi.stubGlobal('confirm', vi.fn(() => true))
    mockList.mockResolvedValue([
      {
        id: 1,
        filename: 'sample.jpg',
        url: '/photos/sample.jpg',
        description: '',
        created_at: '2026-04-16 21:00:00',
      },
    ])
    mockUpload.mockRejectedValue(new Error('上传失败'))
    mockImportZip.mockResolvedValue({ ok: true })
    mockUpdate.mockResolvedValue({ ok: true })
    mockBulkDelete.mockResolvedValue({ ok: true, deleted: ['sample.jpg'], not_found: [], failed: [] })
    mockDelete.mockResolvedValue({ ok: true })
    mockVerify.mockResolvedValue({ ok: true })
  })

  it('上传失败时保留当前列表并展示错误信息', async () => {
    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })

    await flushPromises()

    const uploadInput = wrapper.find('input[type="file"][multiple]')
    const file = new File(['bad'], 'bad.txt', { type: 'text/plain' })
    Object.defineProperty(uploadInput.element, 'files', {
      value: [file],
      configurable: true,
    })
    await uploadInput.trigger('change')
    await flushPromises()

    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(mockList).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('上传失败')
  })

  it.each([
    '上传请求超时，请刷新相册确认照片是否已保存',
    '上传结果确认超时，请刷新相册确认照片是否已保存',
  ])('上传结果失联但服务器已保存时自动确认成功：%s', async (message) => {
    mockList
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
      ])
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
      ])
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
        { id: 2, filename: 'mobile.jpg', url: '/photos/mobile.jpg', description: '' },
      ])
    mockUpload.mockRejectedValueOnce(Object.assign(
      new Error(message),
      { isTimeout: true, isUploadUncertain: true },
    ))

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    const uploadInput = wrapper.find('input[type="file"][multiple]')
    Object.defineProperty(uploadInput.element, 'files', {
      value: [new File(['image'], 'mobile.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await uploadInput.trigger('change')
    await flushPromises()

    expect(mockUpload).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.upload-notice.is-progress').exists()).toBe(false)
    expect(wrapper.find('.upload-notice').text()).toContain('1 张照片上传成功')
    expect(wrapper.find('.upload-notice').text()).toContain('已自动核对服务器')
    expect(wrapper.find('.upload-notice').text()).not.toContain('上传结果未确认')
    expect(wrapper.find('.gallery-action-btn').text()).toContain('上传')
  })

  it('自动核对仍未找到照片时保持结果未确认并提示刷新', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockList
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
      ])
      .mockRejectedValueOnce(new Error('基线读取失败'))
    mockUpload.mockRejectedValueOnce(Object.assign(
      new Error('上传结果确认超时，请刷新相册确认照片是否已保存'),
      { isTimeout: true, isUploadUncertain: true },
    ))

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    const uploadInput = wrapper.find('input[type="file"][multiple]')
    Object.defineProperty(uploadInput.element, 'files', {
      value: [new File(['image'], 'mobile.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await uploadInput.trigger('change')
    await flushPromises()

    expect(wrapper.find('.upload-notice.is-progress').exists()).toBe(false)
    expect(wrapper.find('.upload-notice').text()).toContain('上传结果未确认')
    expect(wrapper.find('.upload-notice').text()).toContain('请刷新相册确认后再重试')
    expect(wrapper.find('.gallery-action-btn').text()).toContain('上传')
    warn.mockRestore()
  })

  it('批量上传部分成功时刷新已上传照片', async () => {
    mockUpload
      .mockResolvedValueOnce({ ok: true, saved: 1, name: 'ok.jpg' })
      .mockRejectedValueOnce(new Error('第二张失败'))
      .mockResolvedValueOnce({ ok: true, saved: 1, name: 'third.jpg' })

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()
    expect(mockList).toHaveBeenCalledTimes(1)

    const uploadInput = wrapper.find('input[type="file"][multiple]')
    Object.defineProperty(uploadInput.element, 'files', {
      value: [
        new File(['ok'], 'ok.jpg', { type: 'image/jpeg' }),
        new File(['bad'], 'bad.jpg', { type: 'image/jpeg' }),
        new File(['third'], 'third.jpg', { type: 'image/jpeg' }),
      ],
      configurable: true,
    })
    await uploadInput.trigger('change')
    await flushPromises()

    expect(mockUpload).toHaveBeenCalledTimes(3)
    expect(mockList).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('第二张失败')
    expect(wrapper.text()).toContain('成功 2 张')
    expect(wrapper.find('.upload-notice').text()).toContain('上传完成：成功 2 张，失败 1 张')
  })

  it('列表刷新卡住时也不会让上传状态一直停留', async () => {
    const refresh = deferred()
    mockList
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
      ])
      .mockResolvedValueOnce([
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '' },
      ])
      .mockReturnValueOnce(refresh.promise)
    mockUpload.mockResolvedValue({ ok: true, saved: 1, name: 'new.jpg' })

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    const uploadInput = wrapper.find('input[type="file"][multiple]')
    Object.defineProperty(uploadInput.element, 'files', {
      value: [new File(['ok'], 'new.jpg', { type: 'image/jpeg' })],
      configurable: true,
    })
    await uploadInput.trigger('change')
    await flushPromises()

    expect(wrapper.find('.upload-notice.is-progress').exists()).toBe(false)
    expect(wrapper.find('.upload-notice').text()).toContain('1 张照片上传成功')
    expect(wrapper.find('.gallery-action-btn').text()).toContain('上传')

    refresh.resolve([])
  })

  it('ZIP 导入成功后展示明确提示', async () => {
    mockImportZip.mockResolvedValue({ ok: true, saved: 2, skipped: 1 })
    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    const importInput = wrapper.find('input[accept=".zip"]')
    Object.defineProperty(importInput.element, 'files', {
      value: [new File(['zip'], 'photos.zip', { type: 'application/zip' })],
      configurable: true,
    })
    await importInput.trigger('change')
    await flushPromises()

    expect(wrapper.find('.upload-notice').text()).toContain('导入完成：成功 2 张')
    expect(wrapper.find('.upload-notice').text()).toContain('跳过 1 个非图片文件')
    expect(wrapper.text()).toContain('成功 2 张')
  })

  it('默认按上传时间倒序，并支持切换排序', async () => {
    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: 'time_desc',
    }))

    await wrapper.find('select[aria-label="照片排序"]').setValue('time_asc')
    await wrapper.find('select[aria-label="照片排序"]').trigger('change')
    await flushPromises()

    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({
      sort: 'time_asc',
    }))
  })

  it('灯箱保留可滚动长说明，照片日期是可访问按钮', async () => {
    const longDescription = `https://example.com/${'very-long-segment-'.repeat(40)}`
    mockList.mockResolvedValue([
      {
        id: 1,
        filename: 'long.jpg',
        url: '/photos/long.jpg',
        description: longDescription,
        created_at: '2026-04-16 21:00:00',
      },
    ])

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    const photoDate = wrapper.find('.photo-date')
    expect(photoDate.element.tagName).toBe('BUTTON')
    expect(photoDate.attributes('aria-label')).toContain('2026-04-16')

    await photoDate.trigger('click')
    expect(mockPush).toHaveBeenCalledWith('/day/2026-04-16')
    expect(wrapper.find('.lightbox').classes()).not.toContain('is-active')

    await wrapper.find('.gallery-item').trigger('click')
    const caption = wrapper.find('.lightbox-caption')
    expect(caption.attributes('tabindex')).toBe('0')
    expect(caption.text()).toContain(longDescription)
  })

  it('灯箱手势忽略多指和纵向滑动，只切换单指横滑', async () => {
    mockList.mockResolvedValue([
      { id: 1, filename: '1.jpg', url: '/photos/1.jpg', description: '第一张' },
      { id: 2, filename: '2.jpg', url: '/photos/2.jpg', description: '第二张' },
      { id: 3, filename: '3.jpg', url: '/photos/3.jpg', description: '第三张' },
    ])

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()
    await wrapper.find('.gallery-item').trigger('click')

    await wrapper.find('.lightbox-content img').trigger('touchstart', {
      touches: [{ clientX: 100, clientY: 100 }, { clientX: 120, clientY: 120 }],
    })
    await wrapper.find('.lightbox-content img').trigger('touchend', {
      changedTouches: [{ clientX: 10, clientY: 100 }],
    })
    expect(wrapper.find('.lightbox-counter').text()).toBe('1 / 3')

    await wrapper.find('.lightbox-content img').trigger('touchstart', {
      touches: [{ clientX: 200, clientY: 100 }],
    })
    await wrapper.find('.lightbox-content img').trigger('touchend', {
      changedTouches: [{ clientX: 100, clientY: 300 }],
    })
    expect(wrapper.find('.lightbox-counter').text()).toBe('1 / 3')

    await wrapper.find('.lightbox-content img').trigger('touchstart', {
      touches: [{ clientX: 200, clientY: 100 }],
    })
    await wrapper.find('.lightbox-content img').trigger('touchend', {
      changedTouches: [{ clientX: 100, clientY: 105 }],
    })
    expect(wrapper.find('.lightbox-counter').text()).toBe('2 / 3')
  })

  it('管理员可以编辑照片描述和相册分类', async () => {
    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    await wrapper.find('.photo-edit-btn').trigger('click')
    await wrapper.find('.photo-edit-form textarea').setValue('新的照片故事')
    await wrapper.find('.photo-edit-form input[list]').setValue('旅行')
    await wrapper.find('.photo-edit-actions .btn-primary').trigger('click')
    await flushPromises()

    expect(mockUpdate).toHaveBeenCalledWith('sample.jpg', {
      description: '新的照片故事',
      album_category: '旅行',
    })
  })

  it('支持分页响应、批量选择和原图下载链接', async () => {
    mockList.mockResolvedValue({
      items: [
        { id: 1, filename: 'sample.jpg', url: '/photos/sample.jpg', description: '第一张', album_category: '旅行' },
      ],
      total: 30,
      page: 1,
      page_size: 24,
      albums: [{ name: '旅行', count: 30 }],
    })

    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('共 30 张')
    expect(wrapper.find('.pagination').text()).toContain('第 1 / 2 页')

    await wrapper.find('.gallery-item').trigger('click')
    expect(wrapper.find('.lightbox-download').attributes('href')).toBe('/photos/download/sample.jpg')
    await wrapper.find('.lightbox-close').trigger('click')

    await wrapper.get('[aria-label="管理照片"]').trigger('click')
    expect(wrapper.find('.manage-bar').exists()).toBe(true)
    await wrapper.find('.gallery-item').trigger('click')
    expect(wrapper.find('.is-danger').text()).toContain('1')

    await wrapper.find('.is-danger').trigger('click')
    await flushPromises()
    expect(mockBulkDelete).toHaveBeenCalledWith(['sample.jpg'])
  })

  it('画廊解锁后所有登录用户都能看到照片管理入口', async () => {
    const { default: GalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(GalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('[aria-label="管理照片"]').exists()).toBe(true)
    expect(wrapper.find('.photo-edit-btn').exists()).toBe(true)
  })

  it('未解锁画廊时只显示密码锁，不显示管理入口', async () => {
    sessionStorage.clear()
    vi.resetModules()

    const { default: LockedGalleryView } = await import('../views/GalleryView.vue')
    const wrapper = mount(LockedGalleryView, {
      global: {
        stubs: {
          TopBar: { template: '<div><slot /></div>' },
          GlassModal: {
            props: ['modelValue'],
            template: '<div v-if="modelValue" class="glass-modal-stub"><slot /></div>',
          },
          Teleport: true,
        },
      },
    })

    expect(wrapper.find('.lock-screen').exists()).toBe(true)
    expect(wrapper.find('.manage-bar').exists()).toBe(false)
    expect(wrapper.find('.photo-edit-btn').exists()).toBe(false)
  })
})
