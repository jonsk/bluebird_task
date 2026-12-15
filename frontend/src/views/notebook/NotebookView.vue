<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, MoreFilled, Notebook as NotebookIcon, Plus, Search } from '@element-plus/icons-vue'
import BbPageHeader from '@/components/bb/BbPageHeader.vue'
import NoteEditor from '@/components/note/NoteEditor.vue'
import BbEmpty from '@/components/bb/BbEmpty.vue'
import {
  bindNotePageAttachment,
  createNotePage,
  deleteNotePage,
  deleteNotebook,
  getNotePage,
  listNotePages,
  searchNotePages,
  updateNotePage,
  updateNotebook,
} from '@/api/notebook'
import { BizError, HttpError } from '@/api/http'
import { useNotebookStore } from '@/stores/notebook'
import { formatHeaderDate } from '@/utils/date'
import type { NoteEditorEndpoints } from '@/components/note/NoteEditor.vue'
import type { NotePageBrief, NotePageVO } from '@/types/notebook'

/**
 * 自由笔记（NotebookView）。
 *
 * 布局 B：**列表常驻 + 编辑器在右**，三栏固定：
 *   笔记本 160px │ 笔记列表 260px │ 编辑器 flex:1
 *
 * 与工作日志的区别：无周期（不挂日历）、仅自己可见、按 updatedAt 排序。
 * 编辑器直接复用 `NoteEditor`，通过 `endpoints` 注入把 REST 调用换成本模块接口。
 */

const PAGE_SIZE = 20

type EditorExpose = {
  status: 'idle' | 'saving' | 'saved' | 'error'
  savedAt: string
  errorMessage: string
  saveNow: () => Promise<void>
}

const route = useRoute()
const router = useRouter()
const store = useNotebookStore()
const title = computed(() => (route.meta.title as string) || '笔记')
const headerDate = formatHeaderDate()

/* ==================== 当前笔记本 ==================== */

const activeBookId = ref<number | null>(null)

const activeBook = computed(
  () => store.notebooks.find((b) => b.id === activeBookId.value) ?? null,
)

/**
 * 切到某本（**不含导航**）：加载列表，并在没有指定笔记时**默认打开第一条**。
 *
 * <p>选本动作由左侧导航的 URL 驱动，页面通过 watch(route.params.bookId) 响应，
 * 因此这里不再 `syncUrl()`，避免和导航形成双向写。
 *
 * <p>「默认第一条」只在 URL 没有 `?page=` 时生效：从搜索/收藏直接带 page 进来时
 * 必须尊重那个 page，否则会把用户要看的笔记顶掉。
 */
async function openBook(id: number, opts: { keepPage?: boolean } = {}): Promise<void> {
  if (activeBookId.value === id) return
  await saveCurrent()
  activeBookId.value = id
  pageNo.value = 1
  keyword.value = ''
  // 切本时清空选中笔记：避免显示上一本的内容
  activePageId.value = null
  editing.value = null
  await loadPages()
  if (opts.keepPage) return
  // 默认展示本内第一条：省掉「选本 → 再点一次列表」这一步
  const first = pages.value[0]
  if (first?.id != null) {
    await openPage(first.id)
    // 把 pageId 写进路径，保证刷新/返回时仍停在这条
    void router.replace({
      name: 'Notebook',
      params: { bookId: String(id), pageId: String(first.id) },
    })
  }
}

/**
 * 页头「⋯」菜单：笔记本本身的操作。
 *
 * <p>新建笔记本已移到左侧导航（`BbFilterRail`），这里只剩重命名与删除。
 */
function onBookCommand(command: string): void {
  if (command === 'rename') void renameBook()
  else if (command === 'delete') void removeBook()
}

async function renameBook(): Promise<void> {
  const book = activeBook.value
  if (!book) return
  let name = ''
  try {
    const result = await ElMessageBox.prompt('笔记本名称', '重命名笔记本', {
      confirmButtonText: '保存',
      cancelButtonText: '取消',
      inputValue: book.name,
      inputPattern: /\S/,
      inputErrorMessage: '名称不能为空',
      inputValidator: (v: string) => (v && v.trim().length <= 50 ? true : '名称需为 1-50 字'),
    })
    name = (result.value || '').trim()
  } catch {
    return // 用户取消
  }
  try {
    const updated = await updateNotebook(book.id, { name })
    store.upsertLocal(updated)
    ElMessage.success('已重命名')
  } catch (e) {
    ElMessage.error(errorText(e, '重命名失败'))
  }
}

async function removeBook(): Promise<void> {
  const book = activeBook.value
  if (!book) return
  try {
    await ElMessageBox.confirm(
      `删除「${book.name}」会连同其中的 ${book.pageCount} 篇笔记一起删除，且无法恢复。`,
      '删除笔记本',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await deleteNotebook(book.id)
    store.removeLocal(book.id)
    // 删完自动落到剩下的第一本；一本不剩就回空态
    const next = store.notebooks[0]?.id ?? null
    activePageId.value = null
    pages.value = []
    pageTotal.value = 0
    if (next != null) {
      await openBook(next)
    } else {
      activeBookId.value = null
      syncUrl()
    }
    ElMessage.success('已删除笔记本')
  } catch (e) {
    ElMessage.error(errorText(e, '删除笔记本失败'))
  }
}

/* ==================== 中栏：笔记列表 ==================== */

const pages = ref<NotePageBrief[]>([])
const pageTotal = ref(0)
const pageNo = ref(1)
const listLoading = ref(false)
const keyword = ref('')
let listSeq = 0

const activePageId = ref<number | null>(null)

async function loadPages(): Promise<void> {
  const bookId = activeBookId.value
  if (bookId == null) {
    pages.value = []
    pageTotal.value = 0
    return
  }
  const seq = ++listSeq
  listLoading.value = true
  try {
    const data = await listNotePages(bookId, {
      keyword: keyword.value.trim() || undefined,
      page: pageNo.value,
      size: PAGE_SIZE,
    })
    if (seq !== listSeq) return
    pages.value = data.list ?? []
    pageTotal.value = data.total ?? 0
  } catch (e) {
    if (seq === listSeq) ElMessage.error(errorText(e, '笔记列表加载失败'))
  } finally {
    if (seq === listSeq) listLoading.value = false
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
function onKeywordChange(): void {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    pageNo.value = 1
    void loadPages()
  }, 250)
}

function onPageChange(p: number): void {
  pageNo.value = p
  void loadPages()
}

/* ==================== 右侧：编辑器 ==================== */

const editorRef = ref<EditorExpose | null>(null)
const editing = ref<NotePageVO | null>(null)
const detailLoading = ref(false)

/** 笔记端点：注入给 NoteEditor，替换掉 `/notes` 那一套。 */
const pageEndpoints: NoteEditorEndpoints = {
  load: (id) => getNotePage(id) as unknown as ReturnType<NoteEditorEndpoints['load']>,
  create: (content) => {
    const bookId = activeBookId.value
    if (bookId == null) throw new Error('请先选择笔记本')
    return createNotePage(bookId, { content }) as unknown as ReturnType<
      NoteEditorEndpoints['create']
    >
  },
  update: (id, content, version) =>
    updateNotePage(id, { content, version }) as unknown as ReturnType<
      NoteEditorEndpoints['update']
    >,
  bind: async (id, attachmentId) => {
    const att = await bindNotePageAttachment(id, attachmentId)
    // 显式映射：后端 VO 的必填字段映射到编辑器约定的可选字段
    return {
      attachmentId: att.attachmentId,
      fileName: att.fileName,
      size: att.size ?? undefined,
      contentType: att.contentType,
      previewUrl: att.previewUrl,
      downloadUrl: att.downloadUrl,
    }
  },
}

/** 用户点击列表卡片：改 URL（路径段），由 watch(route.params.pageId) 驱动加载。 */
function selectPage(id: number): void {
  if (activePageId.value === id) return
  void router.push({
    name: 'Notebook',
    params: { bookId: String(activeBookId.value), pageId: String(id) },
  })
}

/**
 * 打开某篇笔记（**只加载数据，不写 URL**）。
 *
 * <p>写 URL 由调用方负责：导航/点击列表会改路径段，`watch(route.params.pageId)`
 * 再驱动这里；若这里也写回 URL，就形成双向写（虽有幂等守卫不致命，但易混淆）。
 */
async function openPage(id: number): Promise<void> {
  if (activePageId.value === id) return
  await saveCurrent()
  detailLoading.value = true
  try {
    editing.value = await getNotePage(id)
    activePageId.value = id
  } catch (e) {
    ElMessage.error(errorText(e, '笔记加载失败'))
  } finally {
    detailLoading.value = false
  }
}

/** 新建笔记：右栏进入草稿态（noteId 为空），正文写出来才落库。 */
async function createPage(): Promise<void> {
  if (activeBookId.value == null) {
    ElMessage.warning('请先选择或新建笔记本')
    return
  }
  await saveCurrent()
  editing.value = null
  activePageId.value = null
  // 用一个不自增的 key 强制重建「新建态」编辑器
  draftKey.value += 1
  syncUrl()
}

const draftKey = ref(0)

/** 编辑器保存回调：首次落库后拿到 id，同步到列表与 URL。 */
async function onEditorSaved(detail: { id?: number | null }, meta: { created: boolean }): Promise<void> {
  if (detail.id != null) {
    activePageId.value = Number(detail.id)
    if (meta.created) {
      if (activeBookId.value != null) store.bumpCount(activeBookId.value, 1)
      syncUrl()
    }
  }
  await loadPages()
}

/**
 * 保存当前笔记。
 *
 * <p>切笔记/切本前**必须 await**：`NoteEditor` 卸载时的兜底保存是 fire-and-forget，
 * 靠它会导致「新笔记先加载完、旧笔记后保存」的错乱。
 */
async function saveCurrent(): Promise<void> {
  try {
    await editorRef.value?.saveNow()
  } catch {
    /* 保存失败由编辑器状态行自行提示，这里不阻断切换 */
  }
}

/**
 * 删除指定笔记（列表项上的 × 调用）。
 *
 * <p>删除前先 `saveCurrent()`：用户可能刚改了正文、自动保存还在 1.2s 延时里，
 * 直接删会把未保存的改动一起丢掉（尤其删的是「别的」那条时，当前编辑内容更应保住）。
 *
 * <p>删完按两种情况收尾：
 * - 删的是**当前打开**的那条 → 清空编辑区，并自动落到剩下第一条；
 * - 删的是别的那条 → 当前编辑内容与选中状态都不动，只刷新列表。
 */
async function removePageById(id: number): Promise<void> {
  const isCurrent = activePageId.value === id
  try {
    await ElMessageBox.confirm('删除这篇笔记？删除后无法恢复。', '删除笔记', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  try {
    await saveCurrent()
    await deleteNotePage(id)
    if (activeBookId.value != null) store.bumpCount(activeBookId.value, -1)
    if (isCurrent) {
      // 当前这条被删了：先清空，避免编辑器停留在已不存在的记录上
      activePageId.value = null
      editing.value = null
      draftKey.value = 0
      syncUrl()
    }
    await loadPages()
    if (isCurrent) {
      // 落到剩下第一条（没有就保持空态）
      const first = pages.value[0]
      if (first?.id != null) {
        await openPage(first.id)
        void router.replace({
          name: 'Notebook',
          params: { bookId: String(activeBookId.value), pageId: String(first.id) },
        })
      }
    }
    ElMessage.success('已删除笔记')
  } catch (e) {
    ElMessage.error(errorText(e, '删除笔记失败'))
  }
}

/* ==================== 跨本搜索 ==================== */

const searching = ref(false)
const searchResults = ref<NotePageBrief[]>([])
const searchLoading = ref(false)

async function runGlobalSearch(): Promise<void> {
  const kw = keyword.value.trim()
  if (!kw) {
    searching.value = false
    searchResults.value = []
    return
  }
  searchLoading.value = true
  try {
    const data = await searchNotePages({ keyword: kw, page: 1, size: 20 })
    searchResults.value = data.list ?? []
    searching.value = true
  } catch (e) {
    ElMessage.error(errorText(e, '搜索失败'))
  } finally {
    searchLoading.value = false
  }
}

/** 从搜索结果跳到所属笔记本并打开该笔记。 */
/**
 * 从搜索结果跳到所属笔记本并打开该笔记。
 *
 * <p>只写 URL（book + page 一次给全），加载交给两个 watch 统一处理，
 * 避免这里手动改 activeBookId/activePageId 与 watch 抢同一份状态。
 */
async function openSearchResult(item: NotePageBrief): Promise<void> {
  try {
    const detail = await getNotePage(item.id)
    searching.value = false
    await router.push({
      name: 'Notebook',
      query: { book: String(detail.notebookId), page: String(item.id) },
    })
  } catch (e) {
    ElMessage.error(errorText(e, '打开笔记失败'))
  }
}

/* ==================== URL 同步 ==================== */

/**
 * 与当前选中状态对齐 URL（路径段形态）。
 *
 * <p>`pageId` 为空时必须显式传空串：Vue Router 对路由 params 会**沿用上一次的值**，
 * 只省略字段的话 `/notebooks/12/345` 回不到 `/notebooks/12`。
 */
function syncUrl(): void {
  const params: Record<string, string> = {}
  params.bookId = activeBookId.value != null ? String(activeBookId.value) : ''
  params.pageId = activePageId.value != null ? String(activePageId.value) : ''
  void router.replace({ name: 'Notebook', params })
}

/* ==================== 初始化 ==================== */

function errorText(e: unknown, fallback: string): string {
  if (e instanceof BizError || e instanceof HttpError) return e.message
  if (e instanceof Error && e.message) return e.message
  return fallback
}

function formatUpdated(at?: string | null): string {
  if (!at) return ''
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  const pad = (n: number): string => (n < 10 ? `0${n}` : String(n))
  return sameYear
    ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

watch(keyword, () => onKeywordChange())

/**
 * 选中笔记本：URL 是唯一事实来源（左侧导航点选 → 改路径段 → 这里响应）。
 *
 * <p>`immediate` 同时承担首屏初始化：带了合法 `:bookId` 就用它，
 * 否则默认落到第一本（产品确认的默认行为）。
 */
watch(
  () => route.params.bookId,
  async (raw) => {
    if (!store.loaded) await store.refresh()
    const fromUrl = typeof raw === 'string' && raw !== '' ? Number(raw) : null
    const target =
      fromUrl != null && store.notebooks.some((b) => b.id === fromUrl)
        ? fromUrl
        : (store.notebooks[0]?.id ?? null)
    if (target == null) {
      activeBookId.value = null
      pages.value = []
      pageTotal.value = 0
      return
    }
    // 默认落到第一本时把路径补上，刷新/分享后能回到同一本
    if (fromUrl !== target) {
      void router.replace({
        name: 'Notebook',
        params: { bookId: String(target), pageId: (route.params.pageId as string) || '' },
      })
    }
    // URL 带了 pageId（搜索直达 / 刷新恢复）就尊重它，不要用「第一条」顶掉
    const pageFromUrl = route.params.pageId
    const keepPage = typeof pageFromUrl === 'string' && pageFromUrl !== ''
    await openBook(target, { keepPage })
  },
  { immediate: true },
)

/** 选中笔记：同样由 URL 驱动（`:pageId`），刷新可回到同一篇。 */
watch(
  () => route.params.pageId,
  async (raw) => {
    const id = typeof raw === 'string' && raw !== '' ? Number(raw) : null
    if (id == null) {
      // 切本时导航会去掉 pageId，这里同步清空编辑区
      if (activePageId.value != null) {
        activePageId.value = null
        editing.value = null
      }
      return
    }
    if (activePageId.value === id) return
    await openPage(id)
  },
  { immediate: true },
)
</script>

<template>
  <div class="right-box">
    <div class="right-box-div">
      <div class="right-main">
        <BbPageHeader
          class="page-shell--note"
          :title="title"
          :icon="NotebookIcon"
          :date="headerDate"
        >
          <template #title-extra>
            <span v-if="activeBook" class="nb-header__book" data-test="nb-active-book">
              {{ activeBook.name }}
            </span>
          </template>
          <template #search>
            <el-input
              v-model="keyword"
              class="nb-search"
              placeholder="搜索当前笔记本，回车跨本搜索"
              :prefix-icon="Search"
              clearable
              data-test="nb-search"
              @keyup.enter="runGlobalSearch"
            />
          </template>
          <template #actions>
            <span class="nb-header__status" data-test="nb-editor-status">
              <template v-if="editorRef?.status === 'saving'">
                <span class="nb-header__save is-saving">保存中…</span>
              </template>
              <template v-else-if="editorRef?.status === 'error'">
                <button
                  class="nb-header__save nb-header__retry"
                  type="button"
                  @click="editorRef?.saveNow()"
                >
                  {{ editorRef.errorMessage }}，点击重试
                </button>
              </template>
              <span v-else-if="editorRef?.savedAt" class="nb-header__save is-saved">
                已保存 {{ editorRef.savedAt }}
              </span>
            </span>
            <!-- 笔记本本身的操作：列表已提到导航，重命名/删除收到这里 -->
            <el-dropdown
              v-if="activeBook"
              trigger="click"
              data-test="nb-book-menu"
              @command="onBookCommand"
            >
              <el-button text size="small" :icon="MoreFilled" aria-label="笔记本操作" />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="rename">重命名</el-dropdown-item>
                  <el-dropdown-item command="delete" divided>删除笔记本</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </BbPageHeader>

        <section class="right-box-bottom">
          <div class="nb-page">
            <!-- 左侧笔记本列表已提升为导航层级（BbFilterRail），这里只剩「编辑器 + 笔记列表」两栏。
                 编辑器在左占视觉主导、列表在右当索引导航。 -->
            <section class="nb-editor" data-test="nb-editor">
              <div v-loading="detailLoading" class="nb-editor__body">
                <NoteEditor
                  v-if="activePageId != null || draftKey"
                  :key="activePageId ?? `draft-${draftKey}`"
                  ref="editorRef"
                  :note-id="activePageId"
                  :endpoints="pageEndpoints"
                  period="NOTE"
                  compact
                  @saved="onEditorSaved"
                />
                <div v-else class="nb-editor__placeholder">
                  <BbEmpty description="从右侧选择一篇笔记，或新建一篇" :image-size="72" />
                </div>
              </div>
            </section>

            <!-- 右：笔记列表 -->
            <section class="nb-list" data-test="nb-list">
              <div class="nb-list__head">
                <span class="nb-list__title">
                  <template v-if="activeBook">{{ activeBook.name }}</template>
                  <template v-else>笔记</template>
                </span>
                <el-tooltip content="新建笔记" placement="left">
                  <el-button
                    class="nb-list__add"
                    circle
                    size="small"
                    :icon="Plus"
                    aria-label="新建笔记"
                    data-test="nb-create-page"
                    @click="createPage"
                  />
                </el-tooltip>
              </div>

              <div v-loading="listLoading" class="nb-list__body">
                <div
                  v-for="item in pages"
                  :key="item.id"
                  class="nb-card"
                  :class="{ 'is-active': item.id === activePageId }"
                  :data-test="`nb-page-${item.id}`"
                  @click="selectPage(item.id)"
                >
                  <div class="nb-card__row">
                    <span class="nb-card__title">{{ item.title }}</span>
                    <span class="nb-card__time">{{ formatUpdated(item.updatedAt) }}</span>
                    <el-icon
                      class="nb-card__del"
                      data-test="nb-delete-page"
                      title="删除这篇笔记"
                      @click.stop="removePageById(item.id)"
                    >
                      <Delete />
                    </el-icon>
                  </div>
                </div>

                <div v-if="!listLoading && !pages.length" class="nb-list__empty">
                  <template v-if="keyword.trim()">没有匹配的笔记</template>
                  <template v-else>这一本还没有笔记</template>
                </div>
              </div>

              <div class="nb-list__pager">
                <el-pagination
                  small
                  layout="prev, pager, next"
                  :current-page="pageNo"
                  :page-size="PAGE_SIZE"
                  :total="pageTotal"
                  hide-on-single-page
                  @current-change="onPageChange"
                />
              </div>
            </section>
          </div>
        </section>
      </div>
    </div>

    <!-- 跨本搜索结果 -->
    <el-dialog v-model="searching" title="全部笔记中的搜索结果" width="560px" append-to-body>
      <div v-loading="searchLoading" class="nb-search-result">
        <div
          v-for="item in searchResults"
          :key="item.id"
          class="nb-search-result__item"
          @click="openSearchResult(item)"
        >
          <div class="nb-search-result__title">{{ item.title }}</div>
        </div>
        <BbEmpty
          v-if="!searchLoading && !searchResults.length"
          description="没有匹配的笔记"
          :image-size="64"
        />
      </div>
    </el-dialog>
  </div>
</template>

<style scoped>
/* 单层滚动：整页固定一屏高，只有各自的列表区纵向滚动。 */
.right-box {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.right-box-div {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.right-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.right-box-bottom {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

/* 两栏：编辑器自适应在左、笔记列表 280px 定宽在右（笔记本列表已移到左侧导航） */
.nb-page {
  height: 100%;
  display: flex;
  min-height: 0;
  /* 左右都要留出页面栅格：编辑器现在在最左，左侧不留白会直接贴住导航栏。
     与其他日志页（NoteHomeView / WeeklyNoteView）保持同一口径。 */
  padding: 0 var(--bb-page-padding);
  box-sizing: border-box;
}

.nb-list {
  /* 宽度固定：flex-basis 之外再锁 width 与 flex-shrink，
     避免内容（长标题/长笔记本名）把它撑开或窗口变窄时被压扁。
     280px ≈ 卡片内 260px 可用宽度：标题 + 日期 + 删除图标不至于互相挤。 */
  flex: 0 0 280px;
  width: 280px;
  min-width: 280px;
  max-width: 280px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 列表在右侧：分隔线画在左边缘 */
  border-left: 1px solid var(--el-border-color-lighter);
}
.nb-list__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px 6px;
}
.nb-list__title {
  flex: 1 1 auto;
  /* flex 子项必须 min-width:0 才能真正收缩，否则长笔记本名会顶开定宽栏 */
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--bb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nb-list__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 8px;
}
.nb-card {
  padding: 8px 10px;
  margin-bottom: 4px;
  border-radius: var(--bb-radius-sm);
  cursor: pointer;
}
.nb-card:hover {
  background: var(--el-fill-color-light);
}
.nb-card.is-active {
  background: var(--el-color-primary-light-9);
}
.nb-card__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.nb-card__title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13px;
  color: var(--bb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nb-card.is-active .nb-card__title {
  color: var(--el-color-primary);
  font-weight: 500;
}
.nb-card__time {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--bb-text-muted);
}
/* 删除按钮：常驻但很淡（触屏也能点），悬停变红提示危险 */
.nb-card__del {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--bb-text-muted);
  opacity: 0.45;
  cursor: pointer;
  transition: opacity 0.15s, color 0.15s;
}
.nb-card:hover .nb-card__del,
.nb-card__del:hover {
  opacity: 1;
}
.nb-card__del:hover {
  color: var(--el-color-danger);
}
.nb-list__empty {
  padding: 24px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--bb-text-muted);
}
.nb-list__pager {
  flex: 0 0 auto;
  display: flex;
  justify-content: center;
  padding: 4px 0 8px;
}

.nb-editor {
  flex: 1 1 auto;
  /* 长标题不能把编辑器撑破 */
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 编辑器在左侧：留出与右侧列表的分隔间距 */
  padding-right: 14px;
}
.nb-editor__body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}
.nb-editor__body :deep(.note-editor) {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
}
/* 只有正文区滚动；工具栏与大纲固定 */
.nb-editor__body :deep(.note-editor__content) {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-top: 0;
}
.nb-editor__body :deep(.note-editor__main) {
  flex: 1 1 auto;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
}
.nb-editor__body :deep(.note-editor__body) {
  min-height: 0;
  overflow-y: auto;
}
.nb-editor__body :deep(.note-editor__outline) {
  min-height: 0;
}
.nb-editor__body :deep(.note-outline) {
  position: static;
  height: 100%;
  max-height: none;
  box-sizing: border-box;
}
.nb-editor__placeholder {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.nb-header__book {
  margin-left: 10px;
  font-size: 12px;
  font-weight: 400;
  color: var(--bb-text-muted);
}
.nb-header__status {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}
.nb-header__save {
  font-size: 12px;
  font-weight: 400;
}
.nb-header__save.is-saving {
  color: var(--bb-text-secondary);
}
.nb-header__save.is-saved {
  color: var(--bb-success, #67c23a);
}
.nb-header__save.nb-header__retry {
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  color: var(--bb-danger, #f56c6c);
  text-decoration: underline;
}

.nb-search {
  width: 100%;
}
.nb-search-result {
  max-height: 60vh;
  overflow-y: auto;
}
.nb-search-result__item {
  padding: 10px 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  cursor: pointer;
}
.nb-search-result__item:hover {
  background: var(--el-fill-color-light);
}
.nb-search-result__title {
  font-size: 13px;
  color: var(--bb-text-secondary);
}
</style>

<!-- 页头共享样式：非 scoped，保证规则能作用到 BbPageHeader 组件内部的节点 -->
<style>
@import '../../styles/page-shell.css';
</style>
