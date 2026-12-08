import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { mount } from '@vue/test-utils'

const mockList = vi.fn()
const mockLike = vi.fn()
const mockSend = vi.fn()
const mockRemove = vi.fn()
const authState = reactive({ isAdmin: true })
let setIntervalSpy
let clearIntervalSpy
const BASE_INTERVAL_MS = 1500
const RESUME_INTERVAL_MS = 2700
const RESUME_WARMUP_MS = 4000

vi.mock('../api/index.js', () => ({
  danmuApi: {
    list: (...args) => mockList(...args),
    like: (...args) => mockLike(...args),
    send: (...args) => mockSend(...args),
    remove: (...args) => mockRemove(...args),
  },
}))

vi.mock('../stores/auth', () => ({
  useAuthStore: () => authState,
}))

const flushPromises = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => state === 'hidden',
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('DanmuBar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    localStorage.clear()
    authState.isAdmin = true
    setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    mockList.mockResolvedValue([
      { id: 1, text: '第一条弹幕', likes: 0 },
      { id: 2, text: '第二条弹幕', likes: 0 },
      { id: 3, text: '第三条弹幕', likes: 0 },
    ])
    mockLike.mockResolvedValue({ ok: true, likes: 1, liked: true })
    mockSend.mockResolvedValue({ ok: true, id: 999 })
    mockRemove.mockResolvedValue({ ok: true })
    setVisibility('visible')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('页面隐藏时暂停弹幕并清空旧弹幕，恢复可见后先低密度暖启动再恢复正常速度', async () => {
    const { default: DanmuBar } = await import('../components/DanmuBar.vue')
    const wrapper = mount(DanmuBar, { attachTo: document.body })

    await flushPromises()

    expect(setIntervalSpy).toHaveBeenCalledTimes(1)
    expect(setIntervalSpy.mock.calls[0][1]).toBe(BASE_INTERVAL_MS)

    const layer = wrapper.find('#danmu-layer').element
    layer.appendChild(document.createElement('div'))
    layer.appendChild(document.createElement('div'))
    expect(layer.children.length).toBe(2)

    setVisibility('hidden')
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1)
    expect(layer.children.length).toBe(0)

    setVisibility('visible')
    expect(setIntervalSpy).toHaveBeenCalledTimes(2)
    expect(setIntervalSpy.mock.calls[1][1]).toBe(RESUME_INTERVAL_MS)

    await vi.advanceTimersByTimeAsync(RESUME_WARMUP_MS)
    expect(setIntervalSpy).toHaveBeenCalledTimes(3)
    expect(setIntervalSpy.mock.calls[2][1]).toBe(BASE_INTERVAL_MS)

    wrapper.unmount()
  })

  it('点击收起按钮会藏起发送框，再点入口可以放出来', async () => {
    const { default: DanmuBar } = await import('../components/DanmuBar.vue')
    const wrapper = mount(DanmuBar, { attachTo: document.body })
    await flushPromises()

    expect(wrapper.get('.danmu-bar').classes()).not.toContain('is-collapsed')
    expect(wrapper.find('[aria-label="展开发送框"]').exists()).toBe(false)
    expect(wrapper.get('.danmu-settings').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.danmu-settings').attributes('inert')).toBeDefined()
    expect(wrapper.get('.danmu-panel').attributes('inert')).toBeDefined()

    await wrapper.get('[aria-label="收起发送框"]').trigger('click')
    await nextTick()

    expect(wrapper.get('.danmu-bar').classes()).toContain('is-collapsed')
    expect(wrapper.get('.danmu-bar').attributes('inert')).toBeDefined()
    expect(wrapper.get('button[aria-label="弹幕设置"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="弹幕列表"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[aria-label="展开发送框"]').exists()).toBe(true)
    expect(localStorage.getItem('danmu_bar_collapsed')).toBe('1')

    await wrapper.get('[aria-label="展开发送框"]').trigger('click')
    await nextTick()

    expect(wrapper.get('.danmu-bar').classes()).not.toContain('is-collapsed')
    expect(wrapper.get('.danmu-bar').attributes('inert')).toBeUndefined()
    expect(wrapper.find('[aria-label="展开发送框"]').exists()).toBe(false)
    expect(localStorage.getItem('danmu_bar_collapsed')).toBe('0')

    wrapper.unmount()
  })

  it('记住收起状态，下次打开仍是折叠的', async () => {
    localStorage.setItem('danmu_bar_collapsed', '1')
    const { default: DanmuBar } = await import('../components/DanmuBar.vue')
    const wrapper = mount(DanmuBar, { attachTo: document.body })
    await flushPromises()

    expect(wrapper.get('.danmu-bar').classes()).toContain('is-collapsed')
    expect(wrapper.get('[aria-label="展开发送框"]').exists()).toBe(true)

    wrapper.unmount()
  })

  it('弹幕文本通过 textContent 渲染，不会执行后端 HTML', async () => {
    const payload = '<img src=x onerror="window.__danmuXss=1">'
    mockList.mockResolvedValue([
      { id: 42, text: payload, likes: 3 },
    ])

    const { default: DanmuBar } = await import('../components/DanmuBar.vue')
    const wrapper = mount(DanmuBar, { attachTo: document.body })
    await flushPromises()

    await vi.advanceTimersByTimeAsync(BASE_INTERVAL_MS)

    const layer = wrapper.find('#danmu-layer').element
    const item = layer.querySelector('.danmu-item')
    expect(item).not.toBeNull()
    expect(item.querySelector('img')).toBeNull()
    expect(item.querySelector('span').textContent).toBe(payload)
    expect(item.querySelector('.danmu-like').textContent).toContain('3')
    expect(item.querySelector('.danmu-like').dataset.id).toBe('42')

    wrapper.unmount()
  })

  it('管理员可以在弹幕列表中删除弹幕', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    const { default: DanmuBar } = await import('../components/DanmuBar.vue')
    const wrapper = mount(DanmuBar, { attachTo: document.body })
    await flushPromises()

    const deleteButton = wrapper.get('.danmu-panel-delete')
    await deleteButton.trigger('click')
    await flushPromises()

    expect(mockRemove).toHaveBeenCalledWith(1)
    expect(mockList).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })
})
