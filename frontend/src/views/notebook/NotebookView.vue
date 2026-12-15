<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Delete, Notebook as NotebookIcon, Plus, Search } from '@element-plus/icons-vue'
import BbPageHeader from '@/components/bb/BbPageHeader.vue'
import NoteEditor from '@/components/note/NoteEditor.vue'
import BbEmpty from '@/components/bb/BbEmpty.vue'
import {
  bindNotePageAttachment,
  createNotePage,
  createNotebook,
  deleteNotePage,
  deleteNotebook,
  getNotePage,
  listNotePages,
  searchNotePages,
  updateNotePage,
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

/* ==================== 左栏：笔记本 ==================== */

const activeBookId = ref<number | null>(null)
const creatingBook = ref(false)

const activeBook = computed(
  () => store.notebooks.find((b) => b.id === activeBookId.value) ?? null,
)

async function openBook(id: number): Promise<void> {
  await saveCurrent()
  activeBookId.value = id
  pageNo.value = 1
  keyword.value = ''
  // 切本时清空选中笔记：右栏回空态，避免显示上一本的内容
  activePageId.value = null
  await loadPages()
  syncUrl()
}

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
  creatingBook.value = true
  try {
    const book = await createNotebook({ name })
    store.upsertLocal(book)
    await openBook(book.id)
    ElMessage.success('已创建笔记本')
  } catch (e) {
    ElMessage.error(errorText(e, '创建笔记本失败'))
  } finally {
    creatingBook.value = false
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
    activeBookId.value = null
    activePageId.value = null
    pages.value = []
    pageTotal.value = 0
    syncUrl()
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

async function openPage(id: number): Promise<void> {
  if (activePageId.value === id) return
  await saveCurrent()
  detailLoading.value = true
  try {
    editing.value = await getNotePage(id)
    activePageId.value = id
    syncUrl()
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

async function removeCurrentPage(): Promise<void> {
  const id = activePageId.value
  if (id == null) return
  try {
    await ElMessageBox.confirm('删除这篇笔记？', '删除笔记', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  try {
    await deleteNotePage(id)
    if (activeBookId.value != null) store.bumpCount(activeBookId.value, -1)
    activePageId.value = null
    editing.value = null
    syncUrl()
    await loadPages()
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
async function openSearchResult(item: NotePageBrief): Promise<void> {
  try {
    const detail = await getNotePage(item.id)
    const bookId = Number(detail.notebookId)
    if (activeBookId.value !== bookId) {
      activeBookId.value = bookId
      pageNo.value = 1
      keyword.value = ''
      pages.value = []
      pageTotal.value = 0
      await loadPages()
    }
    editing.value = detail
    activePageId.value = item.id
    searching.value = false
    syncUrl()
  } catch (e) {
    ElMessage.error(errorText(e, '打开笔记失败'))
  }
}

/* ==================== URL 同步 ==================== */

/** 单路由 + query：`/notebooks?book=12&page=345`，刷新可回到原位。 */
function syncUrl(): void {
  const query: Record<string, string> = {}
  if (activeBookId.value != null) query.book = String(activeBookId.value)
  if (activePageId.value != null) query.page = String(activePageId.value)
  void router.replace({ name: 'Notebook', query })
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

onMounted(async () => {
  await store.refresh()
  const q = route.query
  const bookFromUrl = q.book ? Number(q.book) : null
  const pageFromUrl = q.page ? Number(q.page) : null
  const target =
    bookFromUrl != null && store.notebooks.some((b) => b.id === bookFromUrl)
      ? bookFromUrl
      : (store.notebooks[0]?.id ?? null)
  if (target != null) {
    activeBookId.value = target
    await loadPages()
  }
  if (pageFromUrl != null) {
    await openPage(pageFromUrl)
  }
})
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
          </template>
        </BbPageHeader>

        <section class="right-box-bottom">
          <div class="nb-page">
            <!-- 左：笔记本 -->
            <aside class="nb-rail" data-test="nb-rail">
              <div class="nb-rail__head">
                <span class="nb-rail__title">笔记本</span>
                <el-tooltip content="新建笔记本" placement="right">
                  <el-button
                    class="nb-rail__add"
                    circle
                    size="small"
                    :icon="Plus"
                    :loading="creatingBook"
                    aria-label="新建笔记本"
                    data-test="nb-create-book"
                    @click="createBook"
                  />
                </el-tooltip>
              </div>
              <div
                v-for="book in store.notebooks"
                :key="book.id"
                class="nb-rail__item"
                :class="{ 'is-active': book.id === activeBookId }"
                :data-test="`nb-book-${book.id}`"
                @click="openBook(book.id)"
              >
                <span class="nb-rail__name">{{ book.name }}</span>
                <span class="nb-rail__count">{{ book.pageCount }}</span>
                <el-icon
                  v-if="book.id === activeBookId"
                  class="nb-rail__del"
                  data-test="nb-delete-book"
                  @click.stop="removeBook"
                >
                  <Delete />
                </el-icon>
              </div>
              <div v-if="!store.loading && !store.notebooks.length" class="nb-rail__empty">
                还没有笔记本，点 + 新建
              </div>
            </aside>

            <!-- 中：笔记列表 -->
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
                  @click="openPage(item.id)"
                >
                  <div class="nb-card__row">
                    <span class="nb-card__title">{{ item.title }}</span>
                    <span class="nb-card__time">{{ formatUpdated(item.updatedAt) }}</span>
                  </div>
                  <div class="nb-card__summary">{{ item.summary || '空笔记' }}</div>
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

            <!-- 右：编辑器 -->
            <section class="nb-editor" data-test="nb-editor">
              <div v-if="editing || draftKey" class="nb-editor__bar">
                <span class="nb-editor__title">{{ editing?.title || '新建笔记' }}</span>
                <el-button
                  v-if="activePageId != null"
                  text
                  size="small"
                  :icon="Delete"
                  data-test="nb-delete-page"
                  @click="removeCurrentPage"
                >
                  删除
                </el-button>
              </div>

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
                  <BbEmpty description="从左侧选择一篇笔记，或新建一篇" :image-size="72" />
                </div>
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
          <div class="nb-search-result__summary">{{ item.summary }}</div>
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

/* 三栏：笔记本 160px ＋ 列表 260px ＋ 编辑器自适应 */
.nb-page {
  height: 100%;
  display: flex;
  min-height: 0;
  padding: 0 var(--bb-page-padding) 0 0;
  box-sizing: border-box;
}
.nb-rail {
  flex: 0 0 160px;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 8px 16px;
  box-sizing: border-box;
  border-right: 1px solid var(--el-border-color-lighter);
}
.nb-rail__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  padding: 0 2px;
}
.nb-rail__title {
  font-size: 13px;
  font-weight: 500;
  color: var(--bb-text-secondary);
}
.nb-rail__add {
  flex: 0 0 auto;
}
.nb-rail__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--bb-radius-sm);
  font-size: 13px;
  color: var(--bb-text-secondary);
  cursor: pointer;
  user-select: none;
}
.nb-rail__item:hover {
  background: var(--el-fill-color-light);
}
.nb-rail__item.is-active {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 500;
}
.nb-rail__name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nb-rail__count {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--bb-text-muted);
}
.nb-rail__del {
  flex: 0 0 auto;
  font-size: 13px;
  color: var(--bb-text-muted);
}
.nb-rail__del:hover {
  color: var(--el-color-danger);
}
.nb-rail__empty {
  padding: 8px 4px;
  font-size: 12px;
  color: var(--bb-text-muted);
}

.nb-list {
  flex: 0 0 260px;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--el-border-color-lighter);
}
.nb-list__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px 6px;
}
.nb-list__title {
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
.nb-card__summary {
  margin-top: 2px;
  font-size: 12px;
  color: var(--bb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  padding-left: 14px;
}
.nb-editor__bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0 6px;
}
.nb-editor__title {
  font-size: 13px;
  font-weight: 500;
  color: var(--bb-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
.nb-search-result__summary {
  margin-top: 2px;
  font-size: 12px;
  color: var(--bb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<!-- 页头共享样式：非 scoped，保证规则能作用到 BbPageHeader 组件内部的节点 -->
<style>
@import '../../styles/page-shell.css';
</style>
