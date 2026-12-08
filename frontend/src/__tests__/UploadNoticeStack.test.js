import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UploadNoticeStack from '../components/UploadNoticeStack.vue'

describe('UploadNoticeStack', () => {
  it('展示上传进度并提供可访问的通知区域', () => {
    const wrapper = mount(UploadNoticeStack, {
      props: {
        notices: [
          {
            id: 1,
            type: 'progress',
            title: '正在上传 2/3 张',
            detail: '海边日落.jpg',
            progress: 67,
          },
        ],
      },
    })

    expect(wrapper.get('.upload-notice-region').attributes('aria-live')).toBe('polite')
    const progress = wrapper.get('progress')
    expect(progress.attributes('value')).toBe('67')
    expect(progress.attributes('max')).toBe('100')
    expect(progress.attributes('aria-label')).toBe('上传进度 67%')
  })

  it('关闭和查看操作抛出对应事件', async () => {
    const wrapper = mount(UploadNoticeStack, {
      props: {
        notices: [
          {
            id: 9,
            type: 'success',
            title: '3 张照片上传成功',
            detail: '已加入相册',
            progress: 100,
            actionLabel: '查看',
          },
        ],
      },
    })

    await wrapper.get('.notice-action').trigger('click')
    await wrapper.get('.notice-close').trigger('click')

    expect(wrapper.emitted('action')).toEqual([[9]])
    expect(wrapper.emitted('dismiss')).toEqual([[9]])
  })
})
