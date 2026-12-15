import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'

/**
 * 回归：「保存时右上角一直显示数据版本冲突，点击重试」
 *
 * <p>1) 并发保存：`saveNow` 是 async，旧实现里「等上一个保存」与实际赋值之间有同步间隙，
 *    多个调用会拿同一个 version 发两次 UPDATE，第二次被乐观锁判成 10006。
 * <p>2) 错误态粘滞：旧实现在 error 时**故意不重置**状态，用户继续输入也不会清掉提示，
 *    看起来像永远保存不上；内容未变时点「重试」还会直接提前 return，点了没反应。
 */

const state = vi.hoisted(() => ({
  html: '<p></p>',
  editable: true,
  options: null as Record<string, (...args: never[]) => unknown> | null,
}))

const chain = vi.hoisted(() => {
  const api: Record<string, unknown> = {}
  const methods = [
    'focus', 'deleteRange', 'setParagraph', 'setNode', 'toggleBlockquote', 'setCodeBlock',
    'toggleBulletList', 'toggleOrderedList', 'toggleTaskList', 'setHorizontalRule',
    'insertContent', 'insertContentAt', 'setTextSelection', 'setImage', 'toggleBold',
    'toggleItalic', 'toggleUnderline', 'toggleStrike', 'toggleCode', 'setColor',
    'toggleHighlight', 'toggleLink', 'extendMarkRange', 'unsetLink', 'unsetAllMarks',
    'clearNodes', 'undo', 'redo',
  ]
  for (const m of methods) api[m] = () => api
  api.run = () => true
  return api
})

const fakeEditor = vi.hoisted(() => ({
  getHTML: () => state.html,
  getText: () => state.html.replace(/<[^>]+>/g, ' '),
  commands: { setContent: (c: string) => { state.html = c } },
  setEditable: (e: boolean) => { state.editable = e },
  registerPlugin: () => undefined,
  chain: () => chain,
  can: () => ({ undo: () => true, redo: () => true }),
  isActive: () => false,
  getAttributes: () => ({}),
  state: { selection: { from: 0, to: 0 } },
  destroy: () => undefined,
}))

vi.mock('@tiptap/vue-3', async () => {
  const { shallowRef } = await import('vue')
  return {
    useEditor: (options: Record<string, (...a: never[]) => unknown>) => {
      state.options = options
      state.editable = Boolean(options.editable)
      return shallowRef(fakeEditor)
    },
    EditorContent: { name: 'EditorContent', template: '<div />' },
  }
})
vi.mock('@tiptap/vue-3/menus', () => ({
  BubbleMenu: { name: 'BubbleMenu', template: '<div><slot /></div>' },
}))
vi.mock('@tiptap/extension-drag-handle-vue-3', () => ({
  default: { name: 'DragHandle', template: '<div><slot /></div>' },
}))
vi.mock('@/api/note', () => ({
  getNote: vi.fn(),
  updateNote: vi.fn(),
  createNote: vi.fn(),
  createWeeklyNote: vi.fn(),
  bindAttachment: vi.fn(),
}))
vi.mock('@/api/file', () => ({
  uploadFile: vi.fn(),
  fetchFileConfig: async () => ({ maxSize: 1, allowedExt: [] }),
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

import NoteEditor from '@/components/note/NoteEditor.vue'

type Exposed = { saveNow: () => Promise<void> }

async function settle(): Promise<void> {
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
}

function exposed(w: VueWrapper): Exposed {
  return (w.vm as unknown as { $: { exposed: Exposed } }).$.exposed
}

function mountEditor(
  noteId: number,
  update: (id: number, content: string, version?: number) => Promise<unknown>,
  initial = '<p>初始</p>',
): VueWrapper {
  return shallowMount(NoteEditor, {
    props: {
      noteId,
      endpoints: {
        load: async () => ({ id: noteId, content: initial, version: 1 }),
        create: async () => ({ id: noteId, content: '', version: 0 }),
        update: update as never,
        bind: async () => ({}),
      },
    },
    global: {
      directives: { loading: { mounted: () => undefined } },
      stubs: { BbSaveStatus: false },
    },
  })
}

beforeEach(() => {
  state.html = '<p></p>'
  state.options = null
})

describe('NoteEditor · 版本冲突相关回归', () => {
  it('并发调用 saveNow 不会用同一个 version 发两次 UPDATE', async () => {
    const seen: Array<number | undefined> = []
    const update = (id: number, content: string, version?: number) => {
      seen.push(version)
      return new Promise<Record<string, unknown>>((resolve) => {
        setTimeout(
          () => resolve({ id, content, version: (version ?? 0) + 1, updatedAt: '2026-12-15T10:00:00' }),
          10,
        )
      })
    }

    const w = mountEditor(7, update)
    await settle()

    state.html = '<p>改了一次</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await flushPromises()

    const api = exposed(w)
    await Promise.all([api.saveNow(), api.saveNow(), api.saveNow()])
    await settle()

    expect(
      new Set(seen).size,
      `并发保存发出了 ${seen.length} 次 UPDATE，version 序列=${JSON.stringify(seen)}`,
    ).toBe(seen.length)
  })

  it('保存失败后继续输入，会立即清掉错误提示（不留粘滞错误）', async () => {
    const update = vi.fn(() =>
      Promise.reject(Object.assign(new Error('数据版本冲突'), { code: 10006 })),
    )
    const w = mountEditor(8, update as never)
    await settle()

    state.html = '<p>第一次改动</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await exposed(w).saveNow()
    await settle()
    expect(w.find('[data-test="note-editor-status"]').classes()).toContain('is-error')

    // 继续输入：提示必须消失，而不是一直挂着
    state.html = '<p>第二次改动</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await flushPromises()
    expect(w.find('[data-test="note-editor-status"]').classes()).not.toContain('is-error')
  })

  it('内容回到已保存基线时，错误提示立即清除', async () => {
    const update = vi.fn(() =>
      Promise.reject(Object.assign(new Error('数据版本冲突'), { code: 10006 })),
    )
    const w = mountEditor(9, update as never)
    await settle()

    state.html = '<p>临时改动</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await exposed(w).saveNow()
    await settle()
    expect(w.find('[data-test="note-editor-status"]').classes()).toContain('is-error')

    // 内容与基线一致（等价于「其实已经保存好了」）→ 提示清除
    state.html = '<p>初始</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await flushPromises()
    expect(w.find('[data-test="note-editor-status"]').classes()).not.toContain('is-error')
  })

  it('切换 noteId 时会作废旧版本，不会用上一条的 version 保存', async () => {
    const seen: Array<number | undefined> = []
    const update = vi.fn((id: number, content: string, version?: number) => {
      seen.push(version)
      return Promise.resolve({ id, content, version: (version ?? 0) + 1, updatedAt: '2026-12-15T10:00:00' })
    })
    const w = mountEditor(10, update as never)
    await settle()

    // 切到另一条：load 返回 version=5
    await w.setProps({
      noteId: 11,
      endpoints: {
        load: async () => ({ id: 11, content: '<p>第二条</p>', version: 5 }),
        create: async () => ({ id: 11, content: '', version: 0 }),
        update: update as never,
        bind: async () => ({}),
      },
    } as never)
    await settle()

    state.html = '<p>第二条改动</p>'
    state.options?.onUpdate?.({ editor: fakeEditor } as never)
    await exposed(w).saveNow()
    await settle()

    // 必须用新记录的 version(5)，而不是上一条的 1
    expect(seen.at(-1)).toBe(5)
  })
})
