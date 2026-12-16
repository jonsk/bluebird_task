<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ArrowDown,
  ArrowRight,
  Brush,
  Calendar,
  ChatDotRound,
  Delete,
  Document,
  Edit,
  Fold,
  List,
  Notebook,
  Plus,
  Setting,
  Star,
  Sunny,
  SwitchButton,
  User,
} from '@element-plus/icons-vue'
import { useAppStore, type ThemeKey } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useMenuStore } from '@/stores/menu'
import { useNotebookStore } from '@/stores/notebook'
import { useTaskStore } from '@/stores/task'
import { notifyNavSelect } from '@/composables/useNavReload'
import { createNotebook } from '@/api/notebook'
import type { Menu } from '@/api/menu'
import { logoutEverywhere } from '@/utils/logout'

/**
 * BbFilterRail — 左栏（旧 `.left-box`）。逐项对齐旧系统：
 * ① 无顶部 header，用户块（姓名16/账号14）+ 折叠 Fold 在左栏顶部（`.left-title`，h64）；
 * ② 视图行 50px：18px 图标 + 14px 文案 + 右侧计数（`.tabs-item`）；
 * ③ 自定义栏与各视图**同一列表内联**（Notebook 图标，hover 显改/删）；
 * ④ 「新增自定义任务栏」行在列表末尾；⑤ 全部任务行带 2px 底边线；
 * ⑥ 分类树已移除（2026-10-13，左栏下方不再有分类区块）。
 * ⑦ 2026-10-24 方案 A：按 `route.meta.module` 分「任务 / 工作日志」两组，
 *    分组折叠状态按模块持久化（`bb.filter-rail.<module>.collapsed`），
 *    工作日志组 = 我的 / 员工（开关）；「全部日志」已移到后台（/admin/notes，仅 ADMIN）。
 *    2026-10-26 二轮减法：授权日志（被授权 / 授权管理）整体下线。
 *    task 组的自定义栏与「新增自定义任务栏」始终显示，不随页面模块隐藏。
 */
const app = useAppStore()
const auth = useAuthStore()
const taskStore = useTaskStore()
const menuStore = useMenuStore()
const route = useRoute()
const router = useRouter()

const taskNavItems = [
  { name: 'index', label: '我的一天', countKey: 'day', icon: Sunny },
  { name: 'myJoin', label: '我@Ta的任务', countKey: 'joined', icon: ChatDotRound },
  { name: 'myDo', label: '分配给我的任务', countKey: 'assigned', icon: User },
  { name: 'myCollect', label: '我的收藏', countKey: 'collect', icon: Star },
  { name: 'allTask', label: '全部任务', countKey: 'all', icon: List },
] as const

/** 当前模块（路由 meta.module 单一来源；无 meta → 任务模块）。 */
const module = computed<'task' | 'note'>(() => (route.meta.module === 'note' ? 'note' : 'task'))

/** 工作日志导航：员工日志入口看 `managerCanReadSubordinate`（全部日志在后台）。 */
const noteNavItems = computed<
  Array<{ name: string; label: string; icon: unknown; test: string }>
>(() => {
  const items: Array<{ name: string; label: string; icon: unknown; test: string }> = [
    { name: 'NoteHome', label: '每日工作记录', icon: Notebook, test: 'note-mine' },
  ]
  items.push({ name: 'WeeklyNoteHome', label: '每周工作记录', icon: Calendar, test: 'note-weekly' })
  if (auth.user?.managerCanReadSubordinate) {
    items.push({ name: 'NoteSubordinate', label: '员工日志', icon: User, test: 'note-subordinate' })
    items.push({
      name: 'WeeklyNoteSubordinate',
      label: '员工周记录',
      icon: User,
      test: 'note-weekly-subordinate',
    })
  }
  // 周报由工作日志生成，放在日志分组内，日志用户无需切到「任务」分组才能找到。
  items.push({ name: 'WeeklyReport', label: 'AI周工作总结', icon: Document, test: 'note-weekly-report' })
  return items
})

/* ==================== 笔记本（笔记模块的一级入口） ==================== */

/**
 * 笔记本直接渲染在左侧导航里，取代原来的「笔记」菜单项。
 *
 * - 只在 note 模块显示（与「每日/每周工作记录」同组），因此也只有进过日志模块才会拉列表；
 * - 数据直接读 notebook store，进过一次后切页面不再重复请求（`loaded` 守卫）；
 * - 折叠状态独立持久化，和 task/note 分组折叠互不影响。
 */
const notebookStore = useNotebookStore()
const BOOKS_COLLAPSE_KEY = 'bb.filter-rail.books.collapsed'
const booksCollapsed = ref(false)

function restoreBooksCollapse(): void {
  try {
    booksCollapsed.value = localStorage.getItem(BOOKS_COLLAPSE_KEY) === '1'
  } catch {
    booksCollapsed.value = false
  }
}
function toggleBooks(): void {
  booksCollapsed.value = !booksCollapsed.value
  try {
    localStorage.setItem(BOOKS_COLLAPSE_KEY, booksCollapsed.value ? '1' : '0')
  } catch {
    /* localStorage 不可用时仅内存态 */
  }
}
restoreBooksCollapse()

/**
 * 懒加载笔记本列表：挂载后按需请求一次。
 *
 * <p>不按 `module === 'note'` 判断：任务模块下「工作日志」整组默认是展开的
 * （`restoreCollapse` 只对**当前**模块读自己的折叠键），用户同样看得到笔记本分组。
 * 若只对 note 模块加载，任务页就会看到「有分组但列表为空」。
 *
 * <p>用 `onMounted` 而不是 watch store 状态：watch 依赖 store 字段会在
 * mock/失败的 refresh 下反复触发（`loaded` 不翻转就无限请求）。
 */
onMounted(() => {
  if (!notebookStore.loaded && !notebookStore.loading) void notebookStore.refresh()
})

/** 当前高亮：路由在笔记页且 store 里选中的本来条一致。 */
function isActiveBook(id: number): boolean {
  return currentName.value === 'Notebook' && notebookStore.activeBookId === id
}

/**
 * 点笔记本：切到笔记页并选中这一本。
 *
 * <p>地址固定为 `/notebooks`（不带 ID），所以选中状态写进 store 而不是 URL；
 * 已在笔记页时只发导航信号，由页面 watch 后切本（不重新挂载）。
 */
function openBook(id: number): void {
  taskStore.setMenuFilter(null)
  notebookStore.setActiveBook(id)
  notifyNavSelect('Notebook')
  if (currentName.value !== 'Notebook') void router.push({ name: 'Notebook' })
}

/** 新建笔记本：建完立刻出现在导航里，并直接跳进去。 */
async function createBook(): Promise<void> {
  let name = ''
  try {
    const result = await ElMessageBox.prompt('笔记本名称', '新建笔记本', {
      confirmButtonText: '创建',
      cancelButtonText: '取消',
      inputPattern: /\S/,
      inputErrorMessage: '名称不能为空',
      inputValidator: (v: string) => (v && v.trim().length <= 50 ? true : '名称需为 1-50 字'),
    })
    name = (result.value || '').trim()
  } catch {
    return // 用户取消
  }
  try {
    const book = await createNotebook({ name })
    notebookStore.upsertLocal(book)
    openBook(book.id)
    ElMessage.success('已创建笔记本')
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : '创建笔记本失败'
    ElMessage.error(msg)
  }
}

/** 分组折叠：分组级持久化，首访按"当前模块展开、另一模块收起"。 */
const COLLAPSE_KEY = (m: 'task' | 'note') => `bb.filter-rail.${m}.collapsed`
const collapsed = ref<Record<'task' | 'note', boolean>>({ task: false, note: true })
function restoreCollapse(): void {
  try {
    const stored = localStorage.getItem(COLLAPSE_KEY(module.value))
    collapsed.value = {
      task: module.value === 'task' ? stored !== '1' : localStorage.getItem(COLLAPSE_KEY('task')) === '1',
      note: module.value === 'note' ? stored !== '1' : localStorage.getItem(COLLAPSE_KEY('note')) === '1',
    }
  } catch {
    collapsed.value = { task: module.value === 'task', note: module.value === 'note' }
  }
}
function toggleGroup(m: 'task' | 'note'): void {
  collapsed.value[m] = !collapsed.value[m]
  try {
    localStorage.setItem(COLLAPSE_KEY(m), collapsed.value[m] ? '1' : '0')
  } catch {
    /* localStorage 不可用时仅内存态 */
  }
}
restoreCollapse()
watch(
  module,
  (m) => {
    // 切模块时**必定**展开当前分组：导航项必须随路由可见，否则进入某模块却看不到任何入口。
    // 用户在同一模块内的手动收起仍会持久化（module 不变 → 不触发本 watch）。
    collapsed.value[m] = false
  },
  { immediate: true },
)

const currentName = computed(() => String(route.name ?? ''))
/** 后台入口（独立布局）：ADMIN/AUDITOR/USER_MANAGER 三者任一即可进入，页面级再按角色收窄。 */
const canEnterAdmin = computed(() => auth.hasRole('ADMIN', 'AUDITOR', 'USER_MANAGER'))
const displayName = computed(() => auth.user?.name?.trim() || auth.user?.username || '未登录')
const menus = computed(() => menuStore.menus)
const activeMenuId = computed(() => taskStore.menuId)

const creating = ref(false)
const editingId = ref<number | null>(null)
const draftName = ref('')
const nameInput = shallowRef<{ focus: () => void } | null>(null)

function countOf(key: string): number | null {
  if (!key) return null
  const c = taskStore.counts
  if (!c) return null
  return Number((c as unknown as Record<string, number>)[key] ?? 0)
}

function goView(name: string): void {
  taskStore.setMenuFilter(null)
  // 无论是否真的跳转都广播一次：点当前页面的菜单项不会重新挂载，
  // 页面靠这个信号自己重新校验（如「每周工作记录」每次点都确保当周记录存在）。
  notifyNavSelect(name)
  if (route.name !== name) void router.push({ name })
}

/** 底部日历图标：按当前模块跳到对应日历页（任务 → /calendar；工作日志 → /notes/calendar）。 */
function goCalendar(): void {
  if (module.value === 'note') {
    if (route.name !== 'NoteCalendar') void router.push({ name: 'NoteCalendar' })
    return
  }
  goView('calendar')
}

/** 底部回收站图标：任务与工作日志共用一个入口（回收站内按类型筛选）。 */
function goRecycle(): void {
  if (route.name !== 'recycle') void router.push({ name: 'recycle' })
}

function selectMenu(menu: Menu): void {  if (menu.id == null) return
  if (editingId.value != null) return
  taskStore.setMenuFilter(Number(menu.id))
  if (route.name !== 'allTask') void router.push({ name: 'allTask' })
}

function focusDraft(): void {
  void nextTick(() => nameInput.value?.focus())
}

function startCreate(): void {
  if (creating.value || editingId.value != null) return
  creating.value = true
  draftName.value = ''
  focusDraft()
}

async function commitCreate(): Promise<void> {
  if (!creating.value) return
  const name = draftName.value.trim()
  creating.value = false
  if (!name) return
  try {
    await menuStore.create(name)
    ElMessage.success('已新建自定义栏')
  } catch (e) {
    ElMessage.error((e as Error)?.message || '新建失败')
  }
}

function startEdit(menu: Menu): void {
  if (creating.value || editingId.value != null) return
  editingId.value = Number(menu.id)
  draftName.value = menu.name ?? ''
  focusDraft()
}

async function commitEdit(menu: Menu): Promise<void> {
  if (editingId.value == null) return
  const id = editingId.value
  const name = draftName.value.trim()
  editingId.value = null
  if (!name || name === menu.name) return
  try {
    await menuStore.rename(id, name)
    ElMessage.success('已重命名')
  } catch (e) {
    ElMessage.error((e as Error)?.message || '重命名失败')
  }
}

async function onDelete(menu: Menu): Promise<void> {
  const count = menu.items?.length ?? 0
  const tip = count
    ? `「${menu.name}」含 ${count} 个任务，删除仅移除该栏（不影响任务）。确认删除？`
    : `确认删除自定义栏「${menu.name}」？`
  try {
    await ElMessageBox.confirm(tip, '删除自定义栏', { type: 'warning', confirmButtonText: '删除' })
  } catch {
    return
  }
  try {
    await menuStore.remove(Number(menu.id))
    if (taskStore.menuId === Number(menu.id)) taskStore.setMenuFilter(null)
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error((e as Error)?.message || '删除失败')
  }
}

/** 退出登录：点图标直接走，不再弹二级菜单（2026-11 用户要求）。 */
async function onLogout(): Promise<void> {
  await logoutEverywhere(router)
}

/** 内置主题清单（key 与 tokens.css data-theme 作用域一致，展示用色块）。 */
const themeList: ReadonlyArray<{ key: ThemeKey; label: string; color: string }> = [
  { key: 'light-soft', label: '浅色·柔和', color: '#8fbdf0' },
  { key: 'light-vivid', label: '浅色·鲜明', color: '#0065c0' },
  { key: 'light-contrast', label: '浅色·硬朗', color: '#0d6efd' },
  { key: 'dark-soft', label: '深色·柔和', color: '#3b82f6' },
  { key: 'dark-vivid', label: '深色·鲜明', color: '#4b8cfb' },
]

function onThemeCommand(command: string | number | object): void {
  app.setTheme(command as ThemeKey)
}
</script>

<template>
  <aside class="left-box">
    <div class="left-title">
      <div class="left-title__user">
        <p class="left-title__name" :title="displayName">{{ displayName }}</p>
        <el-tooltip content="退出登录" placement="bottom" effect="light">
          <el-icon class="left-title__logout" data-test="rail-logout" @click="onLogout">
            <SwitchButton />
          </el-icon>
        </el-tooltip>
      </div>

      <el-tooltip content="收起菜单" placement="bottom" effect="light">
        <el-icon class="left-title__fold" data-test="rail-fold" @click="app.toggleLeft()"><Fold /></el-icon>
      </el-tooltip>
    </div>

    <div class="left-box__scroll">
      <div class="main-tabs-box">
        <div class="nav-group" data-test="nav-group-task">
          <div
            class="nav-group__head"
            :class="{ 'is-active': module === 'task' }"
            data-test="nav-group-task-head"
            @click="toggleGroup('task')"
          >
            <span class="nav-group__title">任务</span>
            <el-icon class="nav-group__caret">
              <component :is="collapsed.task ? ArrowRight : ArrowDown" />
            </el-icon>
          </div>

          <ul v-show="!collapsed.task" class="main-tabs-left-top">
            <li v-for="item in taskNavItems" :key="item.name">
              <div
                class="tabs-item"
                :data-test="`nav-${item.name}`"
                :style="item.name === 'allTask' ? { borderBottom: '2px solid var(--bg-accent)' } : undefined"
                :class="{ 'item-active': currentName === item.name }"
                @click="goView(item.name)"
              >
                <div class="tabs-item-left">
                  <el-icon class="t-i-l-icon"><component :is="item.icon" /></el-icon>
                  <span class="t-i-l-text">{{ item.label }}</span>
                </div>
                <div class="tabs-item-right">
                  <span v-if="countOf(item.countKey) !== null" class="layout__count">{{ countOf(item.countKey) }}</span>
                </div>
              </div>
            </li>

            <li v-for="m in menus" :key="`menu-${m.id}`">
              <div
                class="tabs-item bb-menu-row"
                data-test="menu-row"
                :class="{ 'item-active': activeMenuId === Number(m.id) }"
                @click="selectMenu(m)"
              >
                <div class="tabs-item-left">
                  <el-icon class="t-i-l-icon"><Notebook /></el-icon>
                  <template v-if="editingId === Number(m.id)">
                    <el-input
                      ref="nameInput"
                      v-model="draftName"
                      size="small"
                      class="bb-menu-row__input"
                      @click.stop
                      @keyup.enter="commitEdit(m)"
                      @blur="commitEdit(m)"
                    />
                  </template>
                  <span v-else class="t-i-l-text">{{ m.name }}</span>
                </div>
                <div class="tabs-item-right">
                  <span class="bb-menu-row__ops">
                    <el-icon class="bb-menu-row__op" title="重命名" @click.stop="startEdit(m)"><Edit /></el-icon>
                    <el-icon class="bb-menu-row__op" title="删除" @click.stop="onDelete(m)"><Delete /></el-icon>
                  </span>
                </div>
              </div>
            </li>

            <li v-if="creating">
              <div class="tabs-item bb-menu-row">
                <div class="tabs-item-left">
                  <el-icon class="t-i-l-icon"><Notebook /></el-icon>
                  <el-input
                    ref="nameInput"
                    v-model="draftName"
                    size="small"
                    class="bb-menu-row__input"
                    placeholder="栏名称，回车保存"
                    @keyup.enter="commitCreate"
                    @blur="commitCreate"
                  />
                </div>
              </div>
            </li>

            <div class="tabs-item bb-add-row" data-test="menu-add" @click="startCreate">
              <div class="tabs-item-left">新增自定义任务栏</div>
              <div class="tabs-item-right">
                <el-icon class="t-i-l-icon"><Plus /></el-icon>
              </div>
            </div>
          </ul>
        </div>

        <div class="nav-group" data-test="nav-group-note">
          <div
            class="nav-group__head"
            :class="{ 'is-active': module === 'note' }"
            data-test="nav-group-note-head"
            @click="toggleGroup('note')"
          >
            <span class="nav-group__title">工作日志</span>
            <el-icon class="nav-group__caret">
              <component :is="collapsed.note ? ArrowRight : ArrowDown" />
            </el-icon>
          </div>

          <ul v-show="!collapsed.note" class="main-tabs-left-top">
            <template v-for="item in noteNavItems" :key="item.name">
              <!-- 笔记本：插在「每周工作记录」之后、「AI周工作总结」之前 -->
              <li v-if="item.name === 'WeeklyReport'" class="rail-books" data-test="nav-books-group">
                <div class="rail-books__head" data-test="nav-books-head" @click="toggleBooks">
                  <el-icon class="rail-books__caret">
                    <component :is="booksCollapsed ? ArrowRight : ArrowDown" />
                  </el-icon>
                  <span class="rail-books__title">笔记本</span>
                  <el-button
                    class="rail-books__add"
                    circle
                    size="small"
                    :icon="Plus"
                    aria-label="新建笔记本"
                    data-test="nav-create-book"
                    @click.stop="createBook"
                  />
                </div>
                <div v-show="!booksCollapsed" class="rail-books__list">
                  <div
                    v-for="book in notebookStore.notebooks"
                    :key="book.id"
                    class="rail-books__item"
                    :class="{ 'is-active': isActiveBook(book.id) }"
                    :data-test="`nav-book-${book.id}`"
                    @click="openBook(book.id)"
                  >
                    <span class="rail-books__name">{{ book.name }}</span>
                    <span class="rail-books__count">{{ book.pageCount }}</span>
                  </div>
                  <div v-if="!notebookStore.notebooks.length" class="rail-books__empty">
                    还没有笔记本
                  </div>
                </div>
              </li>
              <li>
                <div
                  class="tabs-item"
                  :data-test="`nav-${item.test}`"
                  :class="{ 'item-active': currentName === item.name }"
                  @click="goView(item.name)"
                >
                  <div class="tabs-item-left">
                    <el-icon class="t-i-l-icon"><component :is="item.icon" /></el-icon>
                    <span class="t-i-l-text">{{ item.label }}</span>
                  </div>
                  <div class="tabs-item-right"></div>
                </div>
              </li>
            </template>
          </ul>
        </div>
      </div>
    </div>

    <div class="left-box__bottom">
      <el-tooltip content="日历" placement="top" effect="light">
        <el-icon class="left-box__bottom-icon" title="日历" data-test="nav-calendar" @click="goCalendar"><Calendar /></el-icon>
      </el-tooltip>
      <el-tooltip content="回收站" placement="top" effect="light">
        <el-icon
          class="left-box__bottom-icon"
          title="回收站"
          data-test="nav-recycle"
          @click="goRecycle"
        ><Delete /></el-icon>
      </el-tooltip>
      <el-tooltip v-if="canEnterAdmin" content="后台管理" placement="top" effect="light">
        <el-icon class="left-box__bottom-icon" title="后台管理" data-test="nav-admin" @click="router.push('/admin')"><Setting /></el-icon>
      </el-tooltip>
      <el-tooltip content="主题" placement="top" effect="light">
        <el-dropdown trigger="click" @command="onThemeCommand">
          <el-icon class="left-box__bottom-icon" title="主题" data-test="nav-theme"><Brush /></el-icon>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                v-for="t in themeList"
                :key="t.key"
                :command="t.key"
                :class="{ 'theme-item-active': app.theme === t.key }"
              >
                <span class="theme-swatch" :style="{ background: t.color }"></span>
                <span>{{ t.label }}</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </el-tooltip>
    </div>
  </aside>
</template>

<style scoped>
.left-box {
  /* flex 项默认 min-width:auto 会被内部树内容撑宽 → 固定 300px */
  position: relative;
  display: flex;
  flex: 0 0 var(--bb-sidebar-left-width);
  flex-direction: column;
  width: var(--bb-sidebar-left-width);
  min-width: 0;
  height: 100vh;
  box-sizing: border-box;
  background: var(--bg-primary);
  box-shadow: var(--bb-shadow-flat);
  z-index: 2;
}
.left-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--bb-title-height);
  padding: 3px 10px;
  box-sizing: border-box;
  user-select: none;
  box-shadow: 0 0.5px 0 0 var(--bg-separator);
}
.left-title__user {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  width: calc(100% - 50px);
  padding-left: 10px;
  color: var(--bb-text-secondary);
}
.left-title__name {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font-size: 16px;
  line-height: 1.2;
  color: var(--bb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 退出登录：图标即按钮，点一下直接退出（原有的二级下拉菜单已按 2026-11 需求移除） */
.left-title__logout {
  flex: 0 0 auto;
  padding: 4px;
  border-radius: var(--bb-radius-sm);
  color: var(--bb-text-muted);
  font-size: 15px;
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}
.left-title__logout:hover {
  background: var(--bg-hover);
  color: var(--el-color-danger);
}
.left-title__fold {
  margin-right: 5px;
  font-size: 18px;
  cursor: pointer;
}
.left-box__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}
.main-tabs-left-top {
  margin: 0;
  padding: 0;
  list-style: none;
}
.nav-group + .nav-group {
  margin-top: 6px;
  border-top: 1px solid var(--bg-separator);
  padding-top: 6px;
}
.nav-group__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 12px 0 20px;
  box-sizing: border-box;
  font-size: 12px;
  color: var(--bb-text-muted);
  cursor: pointer;
  user-select: none;
}
.nav-group__head:hover {
  background: var(--bg-hover);
}
.nav-group__head.is-active .nav-group__title {
  color: var(--bb-text-secondary);
  font-weight: 700;
}
.nav-group__caret {
  font-size: 12px;
}

/* ==================== 笔记本分组（导航内的一级入口） ==================== */
.rail-books {
  list-style: none;
}
.rail-books__head {
  display: flex;
  align-items: center;
  gap: 4px;
  height: var(--bb-row-height);
  padding: 0 10px 0 20px;
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  color: var(--bb-text-secondary);
}
.rail-books__head:hover {
  background: var(--el-fill-color-light);
}
.rail-books__caret {
  font-size: 12px;
  color: var(--bb-text-muted);
}
.rail-books__title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-books__add {
  flex: 0 0 auto;
  height: 20px;
  width: 20px;
}
.rail-books__list {
  padding-bottom: 4px;
}
/* 缩进一层，与日志菜单项区分层级 */
.rail-books__item {
  display: flex;
  align-items: center;
  gap: 6px;
  height: calc(var(--bb-row-height) - 4px);
  padding: 0 10px 0 36px;
  box-sizing: border-box;
  font-size: 13px;
  color: var(--bb-text-secondary);
  cursor: pointer;
  user-select: none;
}
.rail-books__item:hover {
  background: var(--el-fill-color-light);
}
.rail-books__item.is-active {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 500;
}
.rail-books__name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-books__count {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--bb-text-muted);
}
.rail-books__item.is-active .rail-books__count {
  color: var(--el-color-primary);
}
.rail-books__empty {
  padding: 4px 10px 4px 36px;
  font-size: 12px;
  color: var(--bb-text-muted);
}
.tabs-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--bb-row-height);
  padding: 0 10px 0 20px;
  box-sizing: border-box;
  font-size: 14px;
  line-height: var(--bb-row-height);
  cursor: pointer;
}
.tabs-item:hover {
  background: var(--bg-hover);
}
.tabs-item.item-active {
  background: var(--bg-active);
  font-weight: 700;
}
.tabs-item-left {
  display: flex;
  align-items: center;
  min-width: 0;
}
.t-i-l-icon {
  margin-top: -2px;
  font-size: 18px;
}
.t-i-l-text {
  margin-left: 10px;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tabs-item-right {
  display: flex;
  flex: 1 1 0%;
  align-items: center;
  justify-content: flex-end;
  padding-right: 10px;
  font-size: 14px;
}
.bb-menu-row__ops {
  display: none;
  align-items: center;
  gap: 8px;
}
.bb-menu-row:hover .bb-menu-row__ops {
  display: inline-flex;
}
.bb-menu-row__op {
  color: var(--bb-text-muted);
}
.bb-menu-row__op:hover {
  color: var(--bg-accent);
}
.bb-menu-row__input {
  margin-left: 10px;
  width: 150px;
}
.bb-add-row {
  align-items: center;
  padding: 0 7px 0 20px;
  font-size: 14px;
  cursor: pointer;
}
.left-box__bottom {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  width: 100%;
  height: 50px;
  flex: 0 0 50px;
  box-shadow: 0 -0.5px 0 0 var(--bg-separator);
}
.left-box__bottom-icon {
  font-size: 18px;
  color: var(--bb-text-secondary);
  cursor: pointer;
}
.left-box__bottom-icon:hover {
  color: var(--bg-accent);
}
.theme-swatch {
  display: inline-block;
  width: 12px;
  height: 12px;
  margin-right: 8px;
  border-radius: 3px;
  vertical-align: -1px;
  border: 1px solid var(--bg-separator);
}
.theme-item-active {
  font-weight: 700;
  color: var(--bb-color-primary);
}
</style>
