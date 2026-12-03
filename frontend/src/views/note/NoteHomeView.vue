<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import { Notebook } from '@element-plus/icons-vue'
import BbPageHeader from '@/components/bb/BbPageHeader.vue'
import BbMiniCalendar from '@/components/bb/BbMiniCalendar.vue'
import NoteEditor from '@/components/note/NoteEditor.vue'
import NoteMiniList from '@/components/note/NoteMiniList.vue'
import NoteSearchInput from '@/components/note/NoteSearchInput.vue'
import { calendar as noteCalendar, listNotes } from '@/api/note'
import { useNoteActions } from '@/composables/useNoteActions'
import { formatHeaderDate } from '@/utils/date'
import type { NoteBrief, NoteDetailVO, NoteQuery, NoteQueryPatch } from '@/types/note'

interface CalendarDayCount {
  date: string
  count: number
}

type InlineEditorExpose = {
  status: 'idle' | 'saving' | 'saved' | 'error'
  savedAt: string
  errorMessage: string
  saveNow: () => Promise<void>
}

/**
 * 每日工作记录：固定一屏布局，左侧只保留新建/编辑区，右侧日历下方浏览全部历史。
 *
 * 新建框首次自动落库后先隐藏，点「完成编辑」才进入历史列表；
 * 历史列表独立分页，按日期倒序加载，支持搜索和日历日期过滤。
 */
const route = useRoute()
const title = computed(() => (route.meta.title as string) || '每日工作记录')
const headerDate = formatHeaderDate()

const HISTORY_PAGE_SIZE = 30

const selectedDate = ref<string | null>(null)
const editId = ref<number | null>(null)
const composerOpen = ref(true)
const composerId = ref<number | null>(null)
const keyword = ref('')

const inlineEditorRef = ref<InlineEditorExpose | null>(null)
const composerEditorRef = ref<InlineEditorExpose | null>(null)

const history = ref<NoteBrief[]>([])
const historyTotal = ref(0)
const historyPage = ref(1)
const historyLoading = ref(false)
const historyError = ref<Error | null>(null)
const historyListRef = ref<HTMLElement | null>(null)
let historySeq = 0

const actions = useNoteActions()

const historyQuery = computed<NoteQuery>(() => ({
  scope: 'mine',
  period: 'DAY',
  keyword: keyword.value || undefined,
  date: selectedDate.value || undefined,
  sort: 'log_date_desc',
}))

const activeEditorRef = computed(() => (editId.value != null ? inlineEditorRef.value : composerEditorRef.value))
const editorStatus = computed(() => activeEditorRef.value?.status ?? 'idle')
const editorSavedAt = computed(() => activeEditorRef.value?.savedAt ?? '')
const editorError = computed(() => activeEditorRef.value?.errorMessage ?? '')

const visibleHistory = computed(() => {
  const draftId = composerOpen.value ? composerId.value : null
  if (draftId == null) return history.value
  return history.value.filter((note) => Number(note.id) !== draftId)
})

const historyTitle = computed(() =>
  selectedDate.value ? `日志 · ${selectedDate.value}` : '全部历史',
)

const historyEmptyText = computed(() =>
  selectedDate.value ? '该日期暂无日志' : '暂无历史日志',
)

const historyHasMore = computed(() => history.value.length < historyTotal.value)

async function loadHistory(reset = false): Promise<void> {
  const target = reset ? 1 : historyPage.value + 1
  if (!reset && (!historyHasMore.value || historyLoading.value)) return

  const seq = ++historySeq
  if (reset) {
    history.value = []
    historyTotal.value = 0
    historyPage.value = 1
    void nextTick(() => {
      if (historyListRef.value) historyListRef.value.scrollTop = 0
    })
  }
  historyLoading.value = true
  historyError.value = null
  try {
    const data = await listNotes({
      scope: 'mine',
      period: 'DAY',
      sort: 'log_date_desc',
      page: target,
      size: HISTORY_PAGE_SIZE,
      keyword: keyword.value || undefined,
      date: selectedDate.value || undefined,
    })
    if (seq !== historySeq) return
    const rows = data.list ?? []
    history.value = reset ? rows : [...history.value, ...rows]
    historyTotal.value = data.total ?? 0
    historyPage.value = target
  } catch (e) {
    if (seq !== historySeq) return
    historyError.value = e instanceof Error ? e : new Error('加载失败')
  } finally {
    if (seq === historySeq) historyLoading.value = false
  }
}

function onSearch(patch: NoteQueryPatch): void {
  keyword.value = patch.keyword ?? ''
  void loadHistory(true)
}

function onSelectDate(date: string | null): void {
  selectedDate.value = date
  void loadHistory(true)
}

function clearDateHistory(): void {
  selectedDate.value = null
  void loadHistory(true)
}

/** 日历取数：当月每天条数（后端 aggregate）。 */
async function calendarLoader(year: number, month: number): Promise<CalendarDayCount[]> {
  const days = await noteCalendar(year, month + 1, 'mine')
  return days.map((d) => ({ date: d.date ?? '', count: Number(d.count) || 0 }))
}

function openHistory(id: number): void {
  composerId.value = null
  editId.value = id
}

function closeInlineEditor(): void {
  editId.value = null
}

function openComposer(): void {
  composerId.value = null
  editId.value = null
  composerOpen.value = true
}

/**
 * 新建框自动保存：首次落库时记下草稿 id，右侧历史先隐藏这条草稿。
 */
function onComposerSaved(detail: { id?: number | null }, meta: { created: boolean }): void {
  if (meta.created && detail.id != null) {
    composerId.value = Number(detail.id)
  }
}

/**
 * 「完成编辑」：先保存，再收起新建框，清掉筛选并刷新历史，让新日志可见。
 */
async function finishComposer(): Promise<void> {
  try {
    await composerEditorRef.value?.saveNow()
  } finally {
    composerId.value = null
    composerOpen.value = false
    selectedDate.value = null
    keyword.value = ''
    await loadHistory(true)
  }
}

/** 行内自动保存：只更新历史摘要，不重拉列表，避免右栏滚动位置跳动。 */
function onInlineSaved(detail: NoteDetailVO): void {
  const id = Number(detail.id)
  const note = history.value.find((item) => Number(item.id) === id)
  if (note) note.contentSummary = detail.contentSummary ?? note.contentSummary
}

function retryActiveSave(): void {
  void activeEditorRef.value?.saveNow()
}

async function onRemoveHistory(id: number): Promise<void> {
  try {
    await ElMessageBox.confirm('删除后不可恢复，确认删除这条工作日志？', '删除日志', {
      type: 'warning',
      confirmButtonText: '删除',
    })
  } catch {
    return
  }

  // 先保存并卸载正在编辑的日志，避免删除后编辑器卸载时再向后端保存一次。
  if (editId.value === id) {
    await inlineEditorRef.value?.saveNow()
    editId.value = null
    await nextTick()
  }
  await actions.remove({ id })
  await loadHistory(true)
}

onMounted(() => {
  void loadHistory(true)
})
</script>

<template>
  <div class="daily-box">
    <div class="daily-box-div">
      <div class="daily-main">
        <BbPageHeader
          class="page-shell--note"
          :title="title"
          :icon="Notebook"
          :date="headerDate"
        >
          <template #search>
            <NoteSearchInput
              :query="historyQuery"
              :loading="historyLoading"
              @change="onSearch"
            />
          </template>
          <template #actions>
            <span
              class="daily-header__status"
              data-test="note-inline-status"
              :data-status="editorStatus"
            >
              <template v-if="editorStatus === 'saving'">
                <span class="daily-header__save is-saving">保存中…</span>
              </template>
              <template v-else-if="editorStatus === 'error'">
                <button
                  class="daily-header__save daily-header__retry"
                  type="button"
                  @click="retryActiveSave"
                >
                  {{ editorError }}，点击重试
                </button>
              </template>
              <span v-if="editorSavedAt" class="daily-header__save is-saved">
                <template v-if="editorStatus === 'saving' || editorStatus === 'error'">·</template>
                已保存 {{ editorSavedAt }}
              </span>
            </span>
          </template>
        </BbPageHeader>

        <section class="daily-body">
          <div class="note-page daily-page">
            <div v-if="editId != null" class="daily-editor" data-test="note-inline-editor">
              <NoteEditor
                ref="inlineEditorRef"
                :key="`edit:${editId}`"
                :note-id="editId"
                compact
                closable
                @saved="onInlineSaved"
                @cancel="closeInlineEditor"
              />
              <div class="daily-editor__actions">
                <el-button
                  size="small"
                  type="primary"
                  plain
                  data-test="note-inline-done"
                  @click="closeInlineEditor"
                >
                  完成编辑
                </el-button>
              </div>
            </div>

            <div v-else-if="composerOpen" class="daily-editor" data-test="note-composer">
              <NoteEditor ref="composerEditorRef" compact @saved="onComposerSaved" />
              <div class="daily-editor__actions">
                <el-button
                  size="small"
                  type="primary"
                  plain
                  data-test="note-composer-done"
                  @click="finishComposer"
                >
                  完成编辑
                </el-button>
              </div>
            </div>

            <div v-else class="daily-editor__empty">
              <el-button
                class="daily-composer__new"
                data-test="note-composer-reopen"
                @click="openComposer"
              >
                新建日志
              </el-button>
            </div>
          </div>
        </section>
      </div>

      <div class="note-side">
        <div class="note-side__calendar">
          <BbMiniCalendar
            :selected="selectedDate"
            :loader="calendarLoader"
            scope="mine"
            :height="280"
            @select-date="onSelectDate"
          />
        </div>

        <div ref="historyListRef" class="note-side__list">
          <div class="note-side__head">
            <h3 class="note-side__title">{{ historyTitle }}</h3>
            <el-button
              v-if="selectedDate"
              text
              size="small"
              data-test="note-history-clear"
              @click="clearDateHistory"
            >
              全部
            </el-button>
          </div>

          <div
            v-if="historyError && !visibleHistory.length"
            class="note-side__error"
            data-test="note-history-error"
          >
            <span>{{ historyError.message || '加载失败' }}</span>
            <el-button text size="small" @click="loadHistory(true)">重试</el-button>
          </div>

          <NoteMiniList
            v-else
            :notes="visibleHistory"
            :loading="historyLoading"
            :active-id="editId"
            period="DAY"
            :empty-text="historyEmptyText"
            :show-footer="false"
            show-remove
            data-test="note-history"
            @open="openHistory"
            @remove="onRemoveHistory"
          />

          <div
            v-if="historyError && visibleHistory.length"
            class="note-side__error-line"
          >
            加载失败，
            <el-button text size="small" @click="loadHistory(false)">重试</el-button>
          </div>

          <div
            v-if="historyHasMore && visibleHistory.length"
            class="note-side__more"
          >
            <el-button
              text
              size="small"
              :loading="historyLoading"
              data-test="note-history-more"
              @click="loadHistory(false)"
            >
              加载更多
            </el-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 与每周工作记录一致：页面固定一屏，只有编辑正文和右侧历史列表各自滚动。 */
.daily-box {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.daily-box-div {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  justify-content: space-between;
}
.daily-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.daily-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
.note-page {
  padding: 0 var(--bb-page-padding) 24px;
  box-sizing: border-box;
}
.daily-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding-bottom: 0;
}
.daily-editor {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.daily-editor :deep(.note-editor) {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
}
/* 编辑器占满可用高度，只有正文区滚动；工具栏与大纲保持不动。 */
.daily-editor :deep(.note-editor__content) {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-top: 0;
}
.daily-editor :deep(.note-editor__main) {
  flex: 1 1 auto;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
}
.daily-editor :deep(.note-editor__body) {
  min-height: 0;
  overflow-y: auto;
}
.daily-editor :deep(.note-editor__outline) {
  min-height: 0;
}
.daily-editor :deep(.note-outline) {
  position: static;
  height: 100%;
  max-height: none;
  box-sizing: border-box;
}
.daily-editor :deep(.note-toolbar) {
  border-top: 1px solid var(--bb-toolbar-border);
}
.daily-editor__actions {
  flex: 0 0 auto;
  display: flex;
  justify-content: flex-end;
  padding: 8px 0 12px;
}
.daily-editor__empty {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
}
.daily-composer__new {
  width: min(100%, 320px);
}
.daily-header__status {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  flex-wrap: wrap;
}
.daily-header__save {
  font-size: 12px;
  font-weight: 400;
}
.daily-header__save.is-saving {
  color: var(--bb-text-secondary);
}
.daily-header__save.is-saved {
  color: var(--bb-success, #67c23a);
}
.daily-header__save.daily-header__retry {
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  color: var(--bb-danger, #f56c6c);
  text-decoration: underline;
}
.note-side {
  flex: 0 0 var(--bb-calendar-width);
  width: var(--bb-calendar-width);
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.note-side__calendar {
  flex: 0 0 280px;
  height: 280px;
  margin-top: 20px;
  overflow: hidden;
}
.note-side__list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 12px 24px;
  box-sizing: border-box;
}
.note-side__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.note-side__title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--bb-text-secondary);
}
.note-side__more {
  display: flex;
  justify-content: center;
  margin-top: 4px;
}
.note-side__error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 16px 4px;
  color: var(--el-color-danger);
  font-size: 12px;
}
.note-side__error-line {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding-top: 6px;
  color: var(--el-color-danger);
  font-size: 12px;
}
</style>

<!-- 页头共享样式：非 scoped，保证规则能作用到 BbPageHeader 组件内部的节点 -->
<style>
@import '../../styles/page-shell.css';
</style>
