import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

/**
 * 笔记页：地址固定 `/notebooks`（不带 ID），选中状态存内存/store。
 * 进入页面默认落到第一本，并自动打开其中第一条笔记。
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
  notebooks: [{ id: 1, name: '工作', sort: 0, pageCount: 3 }] as Array<{
    id: number
    name: string
    sort: number
    pageCount: number
  }>,
  loading: false,
  error: null,
  loaded: true,
  activeBookId: null as number | null,
  setActiveBook: vi.fn((id: number | null) => {
    notebookState.activeBookId = id
  }),
  refresh: vi.fn(() => Promise.resolve()),
  upsertLocal: vi.fn(),
  removeLocal: vi.fn(),
  bumpCount: vi.fn(),
})
vi.mock('@/stores/notebook', () => ({ useNotebookStore: () => notebookState }))

let navSig: { name: string } | null = null
vi.mock('@/composables/useNavReload', () => ({
  navSelect: {
    get value() {
      return navSig
    },
  },
  notifyNavSelect: vi.fn(),
}))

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
vi.mock('@/utils/date', () => ({ formatHeaderDate: () => '2026-12-16' }))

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
  updatedAt: '2026-12-16T10:00:00',
  createdAt: '2026-12-16T09:00:00',
}

async function settle(): Promise<void> {
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  navSig = null
  route.query = {}
  route.params = {}
  router.push.mockClear()
  router.replace.mockClear()
  listNotePages.mockReset()
  getNotePage.mockReset()
  notebookState.notebooks = [{ id: 1, name: '工作', sort: 0, pageCount: 3 }]
  notebookState.loaded = true
  notebookState.activeBookId = null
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
  it('进入页面自动落到第一本并打开其第一条笔记', async () => {
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(listNotePages).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ page: 1 }),
    )
    expect(getNotePage).toHaveBeenCalledWith(101)
    const editor = w.findComponent({ name: 'NoteEditor' })
    expect(editor.exists()).toBe(true)
    expect(editor.props('noteId')).toBe(101)
  })

  it('不会往地址里写任何 ID（router 不应被调用换址）', async () => {
    shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(router.push).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('一本笔记都没有时不打开任何笔记', async () => {
    listNotePages.mockResolvedValue({ list: [], total: 0, page: 1, size: 20 })
    shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(getNotePage).not.toHaveBeenCalled()
  })

  it('没有笔记本时保持空态', async () => {
    notebookState.notebooks = []
    shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(listNotePages).not.toHaveBeenCalled()
    expect(getNotePage).not.toHaveBeenCalled()
  })
})

describe('NotebookView · 列表项删除入口', () => {
  it('编辑器上方不再有标题栏，删除按钮在列表项上', async () => {
    const w = shallowMount(NotebookView, { global: globalStubs })
    await settle()

    expect(w.find('.nb-editor__bar').exists()).toBe(false)
    const card = w.find('[data-test^="nb-page-"]')
    expect(card.exists()).toBe(true)
    expect(card.find('[data-test="nb-delete-page"]').exists()).toBe(true)
  })

  it('点列表项的删除图标不会触发「打开这篇笔记」（不换址、不重新加载）', async () => {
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

    expect(router.push.mock.calls.length).toBe(before)
    expect(router.replace).not.toHaveBeenCalled()
  })
})
