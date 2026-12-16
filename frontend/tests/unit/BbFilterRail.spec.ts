import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

/**
 * BbFilterRail（方案 A：任务/工作日志两组）：
 * 1) 日志组只留普通入口（我的 / 被授权 / 员工(开关) / 授权管理），不含「全部日志」（已在后台 /admin/notes）
 * 2) 分组折叠按模块持久化到 localStorage，切模块时当前组必定展开
 * 3) 当前路由高亮 is-active
 */

const route = reactive({
  name: 'NoteHome',
  path: '/notes',
  query: {} as Record<string, string>,
  params: {} as Record<string, string>,
  meta: { module: 'note' } as Record<string, unknown>,
})
const router = { push: vi.fn(() => Promise.resolve()), replace: vi.fn(() => Promise.resolve()) }
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => router,
}))

const appStore = reactive({ leftCollapsed: false, toggleLeft: vi.fn(), theme: 'light', setTheme: vi.fn() })
vi.mock('@/stores/app', () => ({ useAppStore: () => appStore }))

const authState = reactive({
  user: { name: '张三', username: 'zhangli', managerCanReadSubordinate: false } as Record<string, unknown> | null,
  hasRole: (...roles: string[]) => roles.includes('USER'),
  isAuthenticated: true,
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => authState }))

const menuState = reactive({ menus: [] as unknown[], loaded: true, load: vi.fn() })
vi.mock('@/stores/menu', () => ({ useMenuStore: () => menuState }))

const taskState = reactive({
  menuId: null as number | null,
  counts: {} as Record<string, number>,
  setMenuId: vi.fn(),
  setMenuFilter: vi.fn(),
})
vi.mock('@/stores/task', () => ({ useTaskStore: () => taskState }))

/** 笔记本分组数据源：导航直接读 notebook store，测试里给一个可控的假实现。 */
const notebookState = reactive({
  notebooks: [] as Array<{ id: number; name: string; sort: number; pageCount: number }>,
  loading: false,
  error: null as Error | null,
  loaded: true,
  /** 当前选中的笔记本：地址不带 ID，选中状态放 store 由导航与页面共享。 */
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

const createNotebook = vi.fn()
vi.mock('@/api/notebook', () => ({
  createNotebook: (...a: unknown[]) => createNotebook(...a),
}))

vi.mock('@/utils/logout', () => ({ logoutEverywhere: vi.fn() }))

vi.mock('element-plus', () => {
  const confirm = vi.fn()
  return {
    ElMessage: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    ElMessageBox: Object.assign(confirm, { confirm }),
  }
})

vi.mock('@element-plus/icons-vue', () => {
  const icon = { template: '<i />' }
  const names = [
    'ArrowDown',
    'ArrowRight',
    'Brush',
    'Calendar',
    'ChatDotRound',
    'Delete',
    'Document',
    'Edit',
    'Fold',
    'Folder',
    'Key',
    'List',
    'Notebook',
    'OfficeBuilding',
    'Plus',
    'Search',
    'Setting',
    'Star',
    'Sunny',
    'SwitchButton',
    'User',
    'View',
  ]
  return Object.fromEntries(names.map((n) => [n, icon]))
})

import BbFilterRail from '@/components/bb/BbFilterRail.vue'
import { logoutEverywhere } from '@/utils/logout'

const stubs = {
  'el-icon': { template: '<i><slot /></i>' },
  'el-button': { template: '<button><slot /></button>' },
  'el-tooltip': { template: '<span><slot /></span>' },
  'el-scrollbar': { template: '<div><slot /></div>' },
  'el-input': { template: '<input />' },
  'el-dropdown': { template: '<div><slot /></div>' },
  'el-dropdown-menu': { template: '<div><slot /></div>' },
  'el-dropdown-item': { template: '<div><slot /></div>' },
}

function mountRail() {
  return mount(BbFilterRail, { global: { stubs } })
}

const navTests = (w: ReturnType<typeof mountRail>): string[] =>
  w.findAll('[data-test^="nav-note-"]').map((n) => n.attributes('data-test') ?? '')

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  route.name = 'NoteHome'
  route.path = '/notes'
  route.query = {}
  route.params = {}
  route.meta = { module: 'note' }
  authState.user = { name: '张三', username: 'zhangli', managerCanReadSubordinate: false }
  authState.hasRole = (...roles: string[]) => roles.includes('USER')
  router.push.mockClear()
  notebookState.notebooks = []
  notebookState.loaded = true
  notebookState.activeBookId = null
  notebookState.refresh.mockClear()
  notebookState.upsertLocal.mockClear()
  createNotebook.mockReset()
})

describe('BbFilterRail · 工作日志分组', () => {
  it('普通用户：只有每日工作记录，无员工、无全部日志、无授权入口', () => {
    const w = mountRail()
    const tests = navTests(w)
    // 笔记本不再是一条独立菜单项，而是可折叠分组（data-test="nav-books-group"），
    // 因此这里只剩日志类的三个导航项
    expect(tests).toEqual(['nav-note-mine', 'nav-note-weekly', 'nav-note-weekly-report'])
    expect(tests).not.toContain('nav-note-shared')
    expect(tests).not.toContain('nav-note-grants')
  })

  it('managerCanReadSubordinate=true 时出现「下属日志」', () => {
    authState.user = { name: '张三', username: 'zhangli', managerCanReadSubordinate: true }
    const w = mountRail()
    expect(navTests(w)).toContain('nav-note-subordinate')
    // 周记录同口径：可读下属日志才有「员工周记录」
    expect(navTests(w)).toContain('nav-note-weekly-subordinate')
  })

  it('ADMIN 也不出现「全部日志」（已移到后台 /admin/notes）', () => {
    authState.hasRole = (...roles: string[]) => roles.includes('ADMIN')
    const w = mountRail()
    expect(navTests(w)).not.toContain('nav-note-all')
  })

  it('日志页也渲染自定义栏和新增自定义任务栏入口', () => {
    const w = mountRail()
    expect(w.find('[data-test="menu-add"]').exists()).toBe(true)
  })

  it('两组分组都存在，且日志页时日志组展开', () => {
    const w = mountRail()
    expect(w.find('[data-test="nav-group-task"]').exists()).toBe(true)
    expect(w.find('[data-test="nav-group-note"]').exists()).toBe(true)
    const noteList = w.find('[data-test="nav-group-note"] ul')
    expect(noteList.attributes('style') ?? '').not.toContain('display: none')
  })

  it('点击分组头切换折叠并写入 localStorage；切模块后当前组强制展开', async () => {
    const w = mountRail()
    await w.find('[data-test="nav-group-note-head"]').trigger('click')
    expect(localStorage.getItem('bb.filter-rail.note.collapsed')).toBe('1')

    await w.find('[data-test="nav-group-note-head"]').trigger('click')
    expect(localStorage.getItem('bb.filter-rail.note.collapsed')).toBe('0')

    // 同一路由内手动收起 → 切到 task 再回 note，note 组必须再次展开
    await w.find('[data-test="nav-group-note-head"]').trigger('click')
    route.meta = { module: 'task' }
    await w.vm.$nextTick()
    route.meta = { module: 'note' }
    await w.vm.$nextTick()
    const ul = w.find('[data-test="nav-group-note"] ul')
    expect(ul.attributes('style') ?? '').not.toContain('display: none')
  })

  it('当前路由项高亮 is-active，点击项触发 router.push', async () => {
    authState.user = { name: '张三', username: 'zhangli', managerCanReadSubordinate: true }
    route.name = 'NoteSubordinate'
    const w = mountRail()
    const active = w.find('[data-test="nav-note-subordinate"]')
    expect(active.classes()).toContain('item-active')
    await w.find('[data-test="nav-note-mine"]').trigger('click')
    expect(router.push).toHaveBeenCalled()
  })
})

describe('BbFilterRail · 笔记本分组（笔记模块的一级入口）', () => {
  it('note 模块渲染笔记本分组，条目来自 notebook store', () => {
    notebookState.notebooks = [
      { id: 11, name: '工作', sort: 0, pageCount: 12 },
      { id: 22, name: '灵感', sort: 1, pageCount: 3 },
    ]
    const w = mountRail()
    expect(w.find('[data-test="nav-books-group"]').exists()).toBe(true)
    expect(w.find('[data-test="nav-book-11"]').text()).toContain('工作')
    expect(w.find('[data-test="nav-book-11"]').text()).toContain('12')
    expect(w.find('[data-test="nav-book-22"]').exists()).toBe(true)
  })

  it('笔记本列表为空时给出空提示', () => {
    const w = mountRail()
    expect(w.text()).toContain('还没有笔记本')
  })

  it('点击笔记本写入选中的本并通知页面（不改地址）', async () => {
    notebookState.notebooks = [{ id: 11, name: '工作', sort: 0, pageCount: 2 }]
    route.name = 'Notebook'
    route.path = '/notebooks'
    const w = mountRail()
    await w.find('[data-test="nav-book-11"]').trigger('click')
    // 选中状态写进 store；地址固定 /notebooks，不再 push 带 ID 的路由
    expect(notebookState.activeBookId).toBe(11)
    expect(router.push).not.toHaveBeenCalled()
  })

  it('折叠状态持久化到 localStorage', async () => {
    const w = mountRail()
    const list = (): ReturnType<typeof w.find> => w.find('.rail-books__list')
    // 默认展开
    expect((list().element as HTMLElement).style.display).not.toBe('none')
    await w.find('[data-test="nav-books-head"]').trigger('click')
    expect(localStorage.getItem('bb.filter-rail.books.collapsed')).toBe('1')
    // 重新挂载后保持收起
    const w2 = mountRail()
    expect((w2.find('.rail-books__list').element as HTMLElement).style.display).toBe('none')
  })

  it('当前笔记本高亮（route.name=Notebook 且 store.activeBookId 匹配）', () => {
    notebookState.notebooks = [{ id: 11, name: '工作', sort: 0, pageCount: 1 }]
    notebookState.activeBookId = 11
    route.name = 'Notebook'
    route.path = '/notebooks'
    const w = mountRail()
    expect(w.find('[data-test="nav-book-11"]').classes()).toContain('is-active')
  })

  it('任务模块下分组同样可见，且只加载一次笔记本列表', () => {
    notebookState.loaded = false
    route.name = 'index'
    route.path = '/index'
    route.meta = { module: 'task' }
    const w = mountRail()
    // 任务模块下「工作日志」组默认展开，用户同样看得到笔记本分组
    expect(w.find('[data-test="nav-books-group"]').exists()).toBe(true)
    // 首次挂载加载一次；已 loaded 时不重复请求
    expect(notebookState.refresh).toHaveBeenCalledTimes(1)
  })
})

describe('BbFilterRail · 左上角用户区', () => {
  it('只显示一个名字（姓名优先，没有姓名时回落到账号）', () => {
    const w = mountRail()
    const name = w.find('.left-title__name')
    expect(name.text()).toBe('张三')
    // 账号不再单独占一行
    expect(w.text()).not.toContain('zhangli')

    authState.user = { name: '', username: 'zhangli' }
    const w2 = mountRail()
    expect(w2.find('.left-title__name').text()).toBe('zhangli')
  })

  it('点退出图标直接退出，不弹二级下拉菜单', async () => {
    vi.mocked(logoutEverywhere).mockClear()
    const w = mountRail()
    expect(w.findComponent({ name: 'ElDropdown' }).exists()).toBe(false)
    await w.find('[data-test="rail-logout"]').trigger('click')
    expect(logoutEverywhere).toHaveBeenCalledTimes(1)
  })
})
