import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { mount } from '@vue/test-utils'

const mockList = vi.fn()
const mockCreate = vi.fn()
const mockUpdate = vi.fn()
const mockRemove = vi.fn()
const mockOpen = vi.fn()
const mockToastError = vi.fn()
const mockToastSuccess = vi.fn()
const authState = reactive({ isAdmin: true })

vi.mock('../api/index.js', () => ({
  capsuleApi: {
    list: (...args) => mockList(...args),
    create: (...args) => mockCreate(...args),
    update: (...args) => mockUpdate(...args),
    remove: (...args) => mockRemove(...args),
    open: (...args) => mockOpen(...args),
  },
}))

vi.mock('../stores/auth', () => ({
  useAuthStore: () => authState,
}))

vi.mock('../composables/useToast', () => ({
  useToast: () => ({
    error: mockToastError,
    success: mockToastSuccess,
  }),
}))

const flushPromises = () => Promise.resolve().then(() => Promise.resolve())

async function mountView() {
  const { default: CapsuleSection } = await import('../components/CapsuleSection.vue')
  return mount(CapsuleSection, {
    global: {
      stubs: {
        GlassModal: {
          props: ['modelValue'],
          template: '<div v-if="modelValue" class="capsule-modal-test"><slot /></div>',
        },
      },
    },
  })
}

describe('CapsuleSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authState.isAdmin = true
    mockList.mockResolvedValue([])
    mockCreate.mockResolvedValue({ ok: true, id: 1 })
    mockUpdate.mockResolvedValue({ ok: true })
    mockRemove.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('管理员在空胶囊状态也能创建胶囊', async () => {
    const wrapper = await mountView()
    await flushPromises()

    expect(wrapper.find('.capsule-create-btn').exists()).toBe(true)
    expect(wrapper.text()).toContain('还没有时间胶囊')

    await wrapper.find('.capsule-create-btn').trigger('click')
    await wrapper.find('.capsule-form textarea').setValue('给未来的信')
    await wrapper.find('.capsule-form input[type="date"]').setValue('2027-01-01')
    await wrapper.find('.capsule-form button.btn-primary').trigger('click')
    await flushPromises()

    expect(mockCreate).toHaveBeenCalledWith({
      content: '给未来的信',
      open_date: '2027-01-01',
    })
    expect(mockList).toHaveBeenCalledTimes(2)
    expect(mockToastSuccess).toHaveBeenCalled()
  })

  it('优先使用后端 can_open，而不是自行比较日期', async () => {
    mockList.mockResolvedValue([
      {
        id: 1,
        content: null,
        open_date: '2020-01-01',
        is_opened: false,
        can_open: false,
      },
    ])
    authState.isAdmin = false

    const wrapper = await mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('2020-01-01')
    expect(wrapper.findAll('button').some(button => button.text().includes('开启'))).toBe(false)
  })

  it('管理员可以编辑未开启胶囊，并删除任意胶囊', async () => {
    mockList.mockResolvedValue([
      {
        id: 3,
        content: '原来的未来信',
        open_date: '2027-01-01',
        is_opened: false,
        can_open: false,
      },
      {
        id: 4,
        content: '已经开启的胶囊',
        open_date: '2020-01-01',
        is_opened: true,
        can_open: true,
      },
    ])
    vi.stubGlobal('confirm', vi.fn(() => true))
    const wrapper = await mountView()
    await flushPromises()

    const editButton = wrapper.findAll('button').find(button => button.text() === '编辑')
    expect(editButton).toBeTruthy()
    await editButton.trigger('click')
    await wrapper.find('.capsule-form textarea').setValue('修改后的未来信')
    await wrapper.find('.capsule-form button.btn-primary').trigger('click')
    await flushPromises()

    expect(mockUpdate).toHaveBeenCalledWith(3, {
      content: '修改后的未来信',
      open_date: '2027-01-01',
    })

    const deleteButtons = wrapper.findAll('button').filter(button => button.text() === '删除')
    expect(deleteButtons).toHaveLength(2)
    await deleteButtons[1].trigger('click')
    await flushPromises()
    expect(mockRemove).toHaveBeenCalledWith(4)
  })

  it('已开启胶囊不显示编辑入口', async () => {
    mockList.mockResolvedValue([
      {
        id: 5,
        content: '已开启',
        open_date: '2020-01-01',
        is_opened: true,
        can_open: true,
      },
    ])
    const wrapper = await mountView()
    await flushPromises()

    expect(wrapper.findAll('button').some(button => button.text() === '编辑')).toBe(false)
    expect(wrapper.findAll('button').some(button => button.text() === '删除')).toBe(true)
  })
})
