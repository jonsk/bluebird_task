import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

/**
 * 回归：`Cannot read properties of null (reading 'commands')`
 *
 * <p>`NoteOutline` 的 editor 可能比组件晚一步就绪（useEditor 首帧为 null；
 * 宿主用 `:key` 重建编辑器时也会出现「新组件先挂载、editor 后赋值」）。
 * 旧实现直接在 onMounted 里 `props.editor.commands`，editor 为 null 时就抛这个错。
 */

import NoteOutline from '@/components/note/editor/NoteOutline.vue'

function fakeEditor() {
  return {
    storage: { tableOfContents: { content: [] } },
    commands: { updateTableOfContents: vi.fn() },
    chain: () => ({ focus: () => ({ setTextSelection: () => ({ run: vi.fn() }) }) }),
    view: { nodeDOM: () => null },
  }
}

describe('NoteOutline · editor 未就绪时不炸', () => {
  it('editor 为 null 时挂载不抛错，也不渲染任何条目', () => {
    expect(() => {
      mount(NoteOutline, { props: { editor: null as never } })
    }).not.toThrow()
  })

  it('editor 传 null 时读取目录为空数组', () => {
    const w = mount(NoteOutline, { props: { editor: null as never } })
    expect(w.text()).toContain('还没有标题')
  })

  it('editor 就绪后会调用 updateTableOfContents', async () => {
    const ed = fakeEditor()
    mount(NoteOutline, { props: { editor: ed as never } })
    expect(ed.commands.updateTableOfContents).toHaveBeenCalledTimes(1)
  })

  it('editor 从 null 变为有值后补一次目录刷新', async () => {
    const w = mount(NoteOutline, { props: { editor: null as never } })
    const ed = fakeEditor()
    await w.setProps({ editor: ed as never })
    expect(ed.commands.updateTableOfContents).toHaveBeenCalledTimes(1)
  })
})
