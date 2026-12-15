import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

/**
 * 笔记本选中后默认打开第一条笔记。
 *
 * <p>同时要保证：URL 已带 `?page=` 时（搜索结果直达 / 刷新恢复）尊重它，
 * 不能用「第一条」把用户要看的笔记顶掉。
 */

const route = reactive({
  name: 'Notebook',
  path: '/notebooks',
  query: {} as Record<string, string>,
  params: {} as Record<string, string>,
  meta: { module: 'note', title: '笔记' },
})
const router = {
  push: vi.fn(() => Promise.resolve()),
  replace: vi.fn(() => Promise.resolve()),
}
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => router,
}))

const notebookState = reactive({
  notebooks: [{ id: 1, name: '工作', sort: 0, pageCount: 3 }],
  loading: false,
  error: null,
  loaded: true,
  refresh: vi.fn(() => Promise.resolve()),
  upsertLocal: vi.fn(),
  removeLocal: vi.fn(),
  bumpCount: vi.fn(),
})
vi.mock('@/stores/notebook', () => ({ useNotebookStore: () => notebookState }))

const listNotePages = vi.fn()
const getNotePage = vi.fn()
vi.mock('@/api/notebook', () => ({
  listNotePages: (...a: unknown[]) => listNotePages(...a),
  getNotePage: (...a: unknown[]) => getNotePage(...a),
  createNotePage: vi.fn(),
  updateNotePage: vi.fn(),
  deleteNotePage: vi.fn(),
  deleteNotebook: vi.fn(),
  updateNotebook: vi.fn(),
  bindNotePageAttachment: vi.fn(),
  searchNotePages: vi.fn(),
}))
vi.mock('@/api/http', () => ({
  BizError: class extends Error {},
  HttpError: class extends Error {},
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(), prompt: vi.fn() },
}))
vi.mock('@/components/bb/BbPageHeader.vue', () => ({
  default: {
    name: 'BbPageHeader',
    props: ['title', 'icon', 'date'],
    template: '<div><slot name="title-extra" /><slot name="search" /><slot name="actions" /></div>',
  },
}))
vi.mock('@/components/note/NoteEditor.vue', () => ({
  default: {
    name: 'NoteEditor',
    props: ['noteId', 'endpoints', 'period', 'compact'],
    template: '<div />',
  },
}))
vi.mock('@/components/bb/BbEmpty.vue', () => ({
  default: { name: 'BbEmpty', props: ['description', 'imageSize'], template: '<div />' },
}))
vi.mock('@/utils/date', () => ({ formatHeaderDate: () => '2026-12-15' }))

/** 元素组件用桩，避免 Vue 报「Failed to resolve component」。 */
const globalStubs = {
  directives: { loading: { mounted: () => undefined } },
  stubs: {
    'el-button': { template: '<button><slot /></button>' },
    'el-tooltip': { template: '<span><slot /></span>' },
    'el-input': { template: '<input />' },
    'el-icon': { template: '<i><slot /></i>' },
    'el-dropdown': { template: '<span><slot /></span>' },
    'el-dropdown-menu': { template: '<span><slot /></span>' },
    'el-dropdown-item': { template: '<span><slot /></span>' },
    'el-pagination': { template: '<div />' },
    'el-dialog': { template: '<div><slot /></div>' },
  },
}

import NotebookView from '@/views/notebook/NotebookView.vue'

const firstPage = {
  id: 101,
  title: '第一条',
  summary: '',
  updatedAt: '2026-12-15T10:00:00',
  createdAt: '2026-12-15T09:00:00',
}

async function settle(): Promise<void> {
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  route.query = {}
  route.params = {}
  router.push.mockClear()
  router.replace.mockClear()
  listNotePages.mockReset()
  getNotePage.mockReset()
  notebookState.notebooks = [{ id: 1, name: '工作', sort: 0, pageCount: 3 }]
  listNotePages.mockResolvedValue({ list: [firstPage], total: 1, page: 1, size: 20 })
  getNotePage.mockResolvedValue({
    id: 101,
    notebookId: 1,
    title: '第一条',
    content: '<p>内容</p>',
    version: 1,
  })
})

describe('NotebookView · 默认打开第一条', () => {
  it('选中笔记本后自动打开该本第一条笔记', async () => {
    route.params = { bookId: '1' }
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(listNotePages).toHaveBeenCalled()
    expect(getNotePage).toHaveBeenCalledWith(101)
    const editor = w.findComponent({ name: 'NoteEditor' })
    expect(editor.exists()).toBe(true)
    expect(editor.props('noteId')).toBe(101)
  })

  it('URL 已带 page 时尊重它，不被第一条顶掉', async () => {
    route.params = { bookId: '1', pageId: '999' }
    getNotePage.mockResolvedValue({
      id: 999,
      notebookId: 1,
      title: '指定的那条',
      content: '<p>x</p>',
      version: 1,
    })
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(getNotePage).toHaveBeenCalledWith(999)
    expect(getNotePage).not.toHaveBeenCalledWith(101)
    expect(w.findComponent({ name: 'NoteEditor' }).props('noteId')).toBe(999)
  })

  it('笔记本为空时不打开任何笔记', async () => {
    listNotePages.mockResolvedValue({ list: [], total: 0, page: 1, size: 20 })
    route.params = { bookId: '1' }
    shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(getNotePage).not.toHaveBeenCalled()
  })
})

describe('NotebookView · 列表项删除入口', () => {
  it('编辑器上方不再有标题栏，删除按钮在列表项上', async () => {
    route.params = { bookId: '1' }
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    // 旧的编辑器标题栏已移除
    expect(w.find('.nb-editor__bar').exists()).toBe(false)
    // 删除入口出现在列表项内部
    const card = w.find('[data-test^="nb-page-"]')
    expect(card.exists()).toBe(true)
    expect(card.find('[data-test="nb-delete-page"]').exists()).toBe(true)
  })

  it('点列表项的删除图标不会同时触发「打开这篇笔记」', async () => {
    route.params = { bookId: '1' }
    // 模拟用户在确认框点「取消」：Promise reject，删除不执行
    const { ElMessageBox } = await import('element-plus')
    ;(ElMessageBox.confirm as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('cancel'),
    )
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    const before = router.push.mock.calls.length
    const del = w.find('[data-test^="nb-page-"] [data-test="nb-delete-page"]')
    await del.trigger('click')
    await settle()

    // @click.stop 生效：不会冒泡成「打开这篇笔记」
    expect(router.push.mock.calls.length).toBe(before)
  })
})
