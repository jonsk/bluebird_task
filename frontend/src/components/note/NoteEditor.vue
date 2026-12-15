<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { BubbleMenu } from '@tiptap/vue-3/menus'
import DragHandle from '@tiptap/extension-drag-handle-vue-3'
import { getNote, createNote, createWeeklyNote, updateNote, bindAttachment } from '@/api/note'
import { uploadFile } from '@/api/file'
import { BizError, HttpError } from '@/api/http'
import { watchMarkdownImages, type ImageHydrator } from '@/utils/markdownImages'
import { clipboardHasHtmlTable, tableFromClipboard } from '@/utils/excelTablePaste'
import { buildNoteExtensions } from '@/utils/noteEditorExtensions'
import { isBlankHtml, plainTextFromHtml, toEditorHtml, visibleLength } from '@/utils/richText'
import { containsDangerousRichText } from '@/utils/sanitize'
import { formatClock } from '@/utils/format'
import { todayWeekStart, weekTemplateHtml } from '@/utils/date'
import { validateUploadFile } from '@/utils/upload'
import { useFileConfig } from '@/composables/useFileConfig'
import { useBlockDragHandle } from '@/composables/useBlockDragHandle'
import BbSaveStatus from '@/components/bb/BbSaveStatus.vue'
import NoteToolbar from './editor/NoteToolbar.vue'
import NoteBubbleMenu from './editor/NoteBubbleMenu.vue'
import NoteOutline from './editor/NoteOutline.vue'
import type { NoteDetailVO, NotePeriod } from '@/types/note'
import '@/styles/note-editor.css'

/**
 * NoteEditor — 新建 / 编辑日志（Tiptap 富文本编辑器，**自动保存**）。
 *
 * 与列表/详情共用 `buildNoteExtensions` 的 schema；正文以 HTML 落库。
 * 正文一律按 HTML 处理：进入编辑器前用 `toEditorHtml` 消毒，保存时写回 `getHTML()`。
 *
 * - 没有「保存 / 取消」按钮：停止输入 AUTO_SAVE_DELAY 后自动落库（Ctrl+S / Ctrl+Enter 立即保存，
 *   组件销毁前兜底保存一次）；状态行显示 保存中 / 已保存 HH:mm / 保存失败·点击重试。
 * - 新建：首行预置当天日期标题；正文非空才真正创建（只有标题不会凭空多一条日志）。
 * - 编辑：GET 详情回显，更新带 version；失败保留草稿在编辑器里。
 * - 宿主若监听 `cancel`，传 `closable`，用户可按 Esc 收起（行内编辑 / 详情编辑）。
 * 日志日期创建后不可修改（后端对携带 logDate 的更新返回 400）。
 */
const CONTENT_LIMIT = 20000
/** 停止输入多久后自动保存（毫秒） */
const AUTO_SAVE_DELAY = 1200

/**
 * 后端端点契约：把本组件从「工作日志专用」解耦成「通用富文本资源编辑器」。
 *
 * <p>默认值即工作日志的现有行为（DAY/WEEK 调用方一行不用改）；自由笔记
 * （NotebookView）传入自己的实现即可复用整套编辑/自动保存/附件能力。
 *
 * <p>只注入 4 个数据面调用——附件节点存的是后端返回的 URL 字符串，
 * 不认 noteId，因此换端点后图片/附件仍然可用。
 */
export interface NoteEditorEndpoints {
  /** 读详情（编辑态） */
  load: (id: number) => Promise<NoteDetailVO>
  /** 首次落库（新建态） */
  create: (content: string) => Promise<NoteDetailVO>
  /** 后续保存 */
  update: (id: number, content: string, version?: number) => Promise<NoteDetailVO>
  /** 绑定附件，返回附件的预览/下载地址与元信息（图片插入与附件卡片共用） */
  bind: (id: number, attachmentId: number) => Promise<BoundAttachment>
}

/** `bind` 的返回：图片只用两个 URL，附件卡片还要元信息。 */
export interface BoundAttachment {
  attachmentId?: number
  fileName?: string
  size?: number
  contentType?: string | null
  previewUrl?: string
  downloadUrl?: string
}

/** 工作日志默认端点（DAY/WEEK 共用；WEEK 的「一周一条」幂等由后端 `POST /notes/weekly` 兜底）。 */
function defaultEndpoints(): NoteEditorEndpoints {
  return {
    load: getNote,
    create: (content) =>
      props.period === 'WEEK' ? createWeeklyNote({ content }) : createNote({ content }),
    update: (id, content, version) => updateNote(id, { content, version }),
    bind: (id, attachmentId) => bindAttachment(id, { attachmentId }),
  }
}

const props = withDefaults(
  defineProps<{
    noteId?: number | null
    /**
     * 端点覆盖：不传 = 工作日志（`/notes`）；自由笔记传自己的 `/note-pages` 实现。
     * 见 {@link NoteEditorEndpoints}。
     */
    endpoints?: NoteEditorEndpoints | null
    initial?: { content?: string } | null
    /**
     * 字段级可编辑性（后端 `fieldPermissions` 原样透传：content）。
     * 新建或未传时视为可改；编辑态以 `GET /notes/{id}` 下发的值为准（后端是唯一事实来源）。
     */
    fieldPermissions?: { content?: boolean }
    /** 宿主是否监听 `cancel`（行内编辑 / 详情编辑为 true）；true 时状态行提示「按 Esc 收起」 */
    closable?: boolean
    /**
     * 紧凑模式：隐藏编辑器内部的状态行与「日志日期」提示，由宿主自行在标题栏展示保存状态。
     * 用于列表行内编辑（NoteHomeView）这类有独立「正在编辑」标题栏的场景。
     */
    compact?: boolean
    /**
     * 周期：DAY = 工作日志（新建预置当天日期标题）；WEEK = 每周工作记录
     * （新建预置 7 个日期标题，首次落库走 `POST /notes/weekly`，一周一条由后端兜底）；
     * NOTE = 自由笔记（正文留空，走注入的 endpoints）。
     */
    period?: NotePeriod | 'NOTE'
  }>(),
  {
    noteId: null,
    endpoints: null,
    initial: null,
    fieldPermissions: () => ({}),
    closable: false,
    compact: false,
    period: 'DAY',
  },
)

/** 实际使用的端点：注入优先，否则回落工作日志默认实现。 */
const endpoints = computed<NoteEditorEndpoints>(() => props.endpoints ?? defaultEndpoints())

/**
 * 字段是否可编辑：
 * 1) 编辑态使用详情接口下发的 `fieldPermissions`（后端唯一事实来源）；
 * 2) 未下发（旧后端 / mock 未升级）时按"可改"处理（只有 owner/ADMIN 能进编辑态）；
 * 3) 新建态不受限。
 */
const loadedPerms = ref<{ content?: boolean } | null>(null)

const canEditContent = computed(() => {
  const explicit = loadedPerms.value ?? props.fieldPermissions ?? null
  // 空对象 = 未下发，视为可改
  const perms = explicit && Object.keys(explicit).length > 0 ? explicit : null
  return perms == null || perms.content !== false
})

const emit = defineEmits<{
  /** 自动保存成功；`meta.created` 表示这次是首次落库（列表需要刷新） */
  (e: 'saved', detail: NoteDetailVO, meta: { created: boolean }): void
  /** 用户按 Esc 收起编辑（不再有「取消」按钮） */
  (e: 'cancel'): void
  /** 正文里插入了新图片（附件已绑定），宿主据此刷新附件列表。 */
  (e: 'attachments-changed'): void
}>()

const isEdit = computed(() => props.noteId != null)

const content = ref('')
const logDate = ref('')
const loading = ref(false)

/* ==================== 自动保存状态 ==================== */

/** 新建成功后拿到的 id：之后继续写就是 update 同一条，不必再点任何按钮。 */
const createdId = ref<number | null>(null)
/** 当前这条的乐观锁版本（新建/更新成功后由后端下发）。 */
const currentVersion = ref<number | undefined>(undefined)
/** 最近一次成功保存的内容，用来判断"是否还有未保存的改动"。 */
const lastSaved = ref('')
const status = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
const savedAt = ref('')
const errorMessage = ref('')

/** 附件配置（大小/扩展名上限）；三个上传入口共享一次请求。 */
const { config: fileConfig, load: loadFileConfig } = useFileConfig()

let saveTimer: ReturnType<typeof setTimeout> | undefined
let saving: Promise<void> | null = null
let loadToken = 0

/** 编辑态用 props.noteId；新建态首次保存后改用 createdId。 */
const currentId = computed(() => props.noteId ?? createdId.value)

/* ==================== Tiptap 实例 ==================== */

const hostRef = ref<HTMLElement | null>(null)
/** 工具栏是 sticky 的，大纲需要按它的实际高度让位；高度在运行时量，不能在 CSS 里写死。 */
const toolbarRef = ref<{ $el?: HTMLElement } | null>(null)
const toolbarHeight = ref(0)
let toolbarObserver: ResizeObserver | null = null

function observeToolbar(): void {
  const el = toolbarRef.value?.$el
  if (!el) return
  toolbarHeight.value = el.offsetHeight
  // jsdom（单测环境）没有 ResizeObserver：拿到初始高度即可。
  if (toolbarObserver || typeof ResizeObserver === 'undefined') return
  toolbarObserver = new ResizeObserver(() => {
    const target = toolbarRef.value?.$el
    if (target) toolbarHeight.value = target.offsetHeight
  })
  toolbarObserver.observe(el)
}

let hydrator: ImageHydrator | null = null
/** setContent 期间忽略 onUpdate，避免“回显”被误判成用户输入。 */
let hydrating = false

const editor = useEditor({
  content: '<p></p>',
  editable: canEditContent.value,
  extensions: buildNoteExtensions({
    mode: 'editor',
    // 笔记复用同一套 schema，但不注册「引用工作日志」的链接点击扩展
    variant: props.period === 'NOTE' ? 'notebook' : 'note',
  }),
  editorProps: {
    attributes: {
      class: 'note-prose note-editor__prose',
      spellcheck: 'false',
    },
    handlePaste: (_view, event) => {
      // Excel 复制区域时会把「表格 HTML」和「一张区域快照 PNG」同时放进剪贴板，
      // 所以先判表格再判图片。但只有「整段内容就是一张表」才在这里接管；
      // 正文里夹表格的整篇粘贴交给 ProseMirror 原生解析，否则只会剩下那张表。
      const table = tableFromClipboard(event.clipboardData)
      const ed = editor.value
      if (table && ed) {
        event.preventDefault()
        ed.chain().focus().insertContent(table).run()
        return true
      }
      const images = imageFilesFromEvent(event.clipboardData)
      const attachments = attachmentFilesFromEvent(event.clipboardData)
      if (!images.length && !attachments.length) return false
      // 剪贴板带 HTML 表格却没被上面接管，说明是「正文 + 表格」：同样交回原生解析，
      // 否则 Excel 附带的区域快照会被当图片上传，整段内容变成一张截图。
      if (clipboardHasHtmlTable(event.clipboardData)) return false
      event.preventDefault()
      if (images.length) void uploadImages(images)
      if (attachments.length) void uploadAttachments(attachments)
      return true
    },
    handleDrop: (_view, event) => {
      const images = imageFilesFromEvent(event.dataTransfer)
      const attachments = attachmentFilesFromEvent(event.dataTransfer)
      if (!images.length && !attachments.length) return false
      event.preventDefault()
      if (images.length) void uploadImages(images)
      if (attachments.length) void uploadAttachments(attachments)
      return true
    },
  },
  onCreate: () => {
    applyContent(toEditorHtml(content.value))
  },
  onUpdate: ({ editor: ed }) => {
    content.value = ed.getHTML()
    if (hydrating) return
    if (content.value === lastSaved.value) {
      status.value = 'idle'
      return
    }
    // 用户继续输入即视为「重新开始」：上一次的失败提示必须立刻消失，
    // 否则右上角会一直挂着「数据版本冲突，点击重试」，看起来像永远保存不上。
    status.value = 'idle'
    scheduleSave()
  },
  // 输入即消除错误态（点、选、拖选等不一定触发 onUpdate）
  onSelectionUpdate: () => {
    if (status.value === 'error') status.value = 'idle'
  },
})

watch(canEditContent, (editable) => {
  editor.value?.setEditable(editable)
})

onMounted(() => {
  init()
  attachHydrator()
  void loadFileConfig()
  observeToolbar()
})

/**
 * 正文容器会被加载态 v-if 整体替换（编辑态先出现、随后被移除、数据回来又重建），
 * 水合器必须跟着容器元素一起重建，否则观察器会绑在已经脱离文档的旧节点上，
 * 预览图（需要 Bearer）永远是裂图，只剩 alt 文件名。
 */
function attachHydrator(): void {
  hydrator?.stop()
  hydrator = null
  if (!hostRef.value) return
  hydrator = watchMarkdownImages(() => hostRef.value)
}

watch(hostRef, () => attachHydrator())

onUnmounted(() => {
  hydrator?.stop()
  hydrator = null
  toolbarObserver?.disconnect()
  toolbarObserver = null
})

watch(toolbarRef, () => observeToolbar())

/** 用 HTML 覆盖编辑器内容，并同步 content / lastSaved 基线。 */
function applyContent(html: string): void {
  const ed = editor.value
  if (!ed) {
    content.value = html
    return
  }
  hydrating = true
  try {
    ed.commands.setContent(html || '<p></p>', { emitUpdate: false })
    content.value = ed.getHTML()
  } finally {
    hydrating = false
  }
}

function syncBaseline(): void {
  applyContent(toEditorHtml(content.value))
  lastSaved.value = content.value
}

async function loadDetail(): Promise<void> {
  if (!isEdit.value || props.noteId == null) return
  const token = ++loadToken
  loading.value = true
  savedAt.value = ''
  status.value = 'idle'
  errorMessage.value = ''
  try {
    const d = await endpoints.value.load(props.noteId)
    if (token !== loadToken) return
    content.value = d.content ?? ''
    if (containsDangerousRichText(d.content ?? '')) {
      ElMessage.warning('本文含已被过滤的嵌入式内容（视频/脚本等），编辑保存后将永久移除')
    }
    logDate.value = d.logDate ?? ''
    currentVersion.value = d.version
    savedAt.value = formatClock(d.updatedAt)
    loadedPerms.value = (d as { fieldPermissions?: typeof loadedPerms.value }).fieldPermissions ?? null
    await nextTick()
    if (token !== loadToken) return
    syncBaseline()
  } catch (e) {
    const msg = e instanceof BizError || e instanceof HttpError ? e.message : (e as Error).message
    ElMessage.error(msg || '加载详情失败')
  } finally {
    if (token === loadToken) loading.value = false
  }
}

/**
 * 新建日志的默认首行：`2026年11月3日`（月/日不补零，符合「202X年X月X日」的写法）。
 * 用本地时区取日期，与后端「日志日期 = 当天」的口径一致。
 */
function todayHeading(): string {
  const d = new Date()
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

function applyNewDefaults(): void {
  // 新建才插入日期标题；编辑态由详情接口回显，宿主若传了 initial 则以传入内容为准
  const initial = props.initial?.content
  content.value = initial ?? defaultDraft()
  createdId.value = null
  currentVersion.value = undefined
  loadedPerms.value = null
  status.value = 'idle'
  savedAt.value = ''
  errorMessage.value = ''
  applyContent(toEditorHtml(content.value))
  // 预置标题不算"已保存内容"：正文写出来才会真正建这条日志
  lastSaved.value = initial ? content.value : ''
}

/** 新建态默认正文：日日志一行当天日期；周记录 7 个日期标题；笔记留空（不预置任何标题）。 */
function defaultDraft(): string {
  if (props.period === 'NOTE') return '<p></p>'
  if (props.period === 'WEEK') {
    return weekTemplateHtml(todayWeekStart())
  }
  return `<h1>${todayHeading()}</h1><p></p>`
}

function init(): void {
  if (isEdit.value) void loadDetail()
  else applyNewDefaults()
}

watch(
  () => props.noteId,
  () => {
    // 切到另一条记录时立即作废上一条的乐观锁版本与基线：
    // loadDetail 是异步的，在它回来之前若发生自动保存，
    // 会拿上一条的 version 去更新这一条 → 必然 10006。
    currentVersion.value = undefined
    lastSaved.value = ''
    createdId.value = null
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
    if (isEdit.value) void loadDetail()
    else applyNewDefaults()
  },
)

/* ==================== 自动保存 ==================== */

/**
 * 读编辑器实时值。
 *
 * 卸载过程中 Tiptap 实例可能已先释放，一旦这里抛异常，Vue 的卸载链会中断——
 * 表现为「路由变了但视图没换」。因此卸载中直接退回 content，平时也兜一层 try/catch。
 */
let tearingDown = false
function readValue(): string {
  if (tearingDown) return content.value
  try {
    return editor.value?.getHTML() ?? content.value
  } catch {
    return content.value
  }
}

/**
 * 正文是否非空。
 * 新建时首行是预置的日期标题，只有标题不建日志——否则用户一进页面就会凭空多一条日志。
 */
function hasBody(value: string): boolean {
  const lines = plainTextFromHtml(value)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return false
  if (props.period === 'WEEK') {
    // 周记录预置 7 个「YYYY年M月D日 周X」标题，只有标题同样不建记录
    return lines.some((line) => !/^\d{4}年\d{1,2}月\d{1,2}日\s*周[一二三四五六日]$/.test(line))
  }
  return !/^\d{4}年\d{1,2}月\d{1,2}日$/.test(lines[0]) || lines.length > 1
}

function scheduleSave(): void {
  if (!canEditContent.value) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = undefined
    void saveNow()
  }, AUTO_SAVE_DELAY)
}

/** 保存串行队列：保证同一时刻只有一个保存请求在飞（见 saveNow 的说明）。 */
let pending: Promise<void> = Promise.resolve()

/**
 * 立即保存。新建态首次保存会 create，之后（以及编辑态）走 update。
 * 失败的草稿留在编辑器里不丢，状态行给「保存失败，点击重试」。
 *
 * <p><b>互斥必须是同步的</b>：本函数是 async，`await` 之前的代码同步执行，
 * 但「等上一个保存」再「读取 version 并发请求」之间若出现间隙，
 * 两个并发调用（自动保存定时器 + Ctrl+S + 宿主切换前 saveNow）
 * 会同时读到同一个 version 发出两次 UPDATE，第二次必然被乐观锁判成
 * 「数据版本冲突（10006）」。这里用同步占位 `pending` 把并发调用串行化。
 */
async function saveNow(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = undefined
  }
  if (!canEditContent.value) return
  // 串行化：后来者排队等前一个保存结束，再基于**新的** version 保存
  pending = pending.then(() => performSave())
  return pending
}

/** 真正的保存动作；由 {@link saveNow} 保证同一时刻只有一个在跑。 */
async function performSave(): Promise<void> {
  const value = readValue()
  if (value === lastSaved.value) {
    // 没有待保存内容：若此前停在错误态（如上一次版本冲突其实已经写入成功），
    // 点「重试」必须能把这条提示清掉，否则会一直挂着、看起来点了没反应。
    if (status.value === 'error') {
      status.value = 'idle'
      errorMessage.value = ''
    }
    return
  }
  if (isBlankHtml(value)) return
  if (visibleLength(value) > CONTENT_LIMIT) {
    status.value = 'error'
    errorMessage.value = `内容不能超过 ${CONTENT_LIMIT} 字`
    return
  }
  // 新建：只写了预置日期标题就先不落库
  if (currentId.value == null && !hasBody(value)) return

  const id = currentId.value
  const created = id == null
  status.value = 'saving'
  errorMessage.value = ''

  saving = (async () => {
    try {
      const api = endpoints.value
      let detail: NoteDetailVO = created
        ? await api.create(value)
        : await api.update(id, value, currentVersion.value)

      if (created && props.period === 'WEEK' && detail.content != null && detail.content !== value) {
        // 该周已有记录（另一标签页/另一台设备先建了）：以本地这次输入为准覆盖，
        // 避免「返回已有记录」让用户以为保存成功、实际写的是旧内容。
        detail = await api.update(Number(detail.id), value, detail.version)
      }

      if (created) createdId.value = Number(detail.id)
      currentVersion.value = detail.version
      if (detail.logDate) logDate.value = detail.logDate
      lastSaved.value = value
      status.value = 'saved'
      savedAt.value = formatClock(detail.updatedAt) || formatClock()
      // 卸载中的兜底保存不再通知宿主（宿主可能已销毁，回调里 setQuery 会打乱新路由）
      if (!tearingDown) emit('saved', detail, { created })
    } catch (e) {
      status.value = 'error'
      // 草稿留在编辑器里不动：状态行会变成「保存失败，点击重试」。
      // 工作日志只有作者本人能改，不存在并发改同一条的场景，这里不做版本冲突的专门引导。
      errorMessage.value = (e as BizError | HttpError | Error)?.message || '保存失败'
    }
  })()

  try {
    await saving
  } finally {
    saving = null
  }
  // 保存过程中又敲了新内容 → 再排一次
  if (readValue() !== lastSaved.value) scheduleSave()
}

/** Tiptap 默认快捷键之外补 Ctrl+S / Ctrl+Enter（立即保存）与 Esc（收起编辑）。 */
function onKeydown(e?: Event): void {
  const event = e as KeyboardEvent | undefined
  if (!event || event.isComposing) return
  if (event.key === 'Escape') {
    // 斜杠菜单打开时 Esc 只关菜单（由 Suggestion 插件处理），不收起整个编辑器
    if (typeof document !== 'undefined' && document.querySelector('.slash-menu')) return
    emit('cancel')
    return
  }
  const mod = event.ctrlKey || event.metaKey
  if (mod && (event.key === 'Enter' || event.key.toLowerCase() === 's')) {
    event.preventDefault()
    void saveNow()
  }
}

/** 离开页面/组件销毁前把未保存的改动补存一次（请求发出后不等待结果）。 */
onBeforeUnmount(() => {
  tearingDown = true
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = undefined
  try {
    if (canEditContent.value && readValue() !== lastSaved.value) void saveNow()
  } catch {
    // 兜底保存不得影响卸载（否则路由切换会卡在旧视图）
  }
})

/* ==================== 图片上传 ==================== */

const IMAGE_ACCEPT = /^image\/(png|jpe?g|gif|webp|bmp)$/i

function imageFilesFromEvent(data: DataTransfer | null): File[] {
  if (!data) return []
  return Array.from(data.files).filter((file) => IMAGE_ACCEPT.test(file.type))
}

/** 拖拽 / 粘贴里除图片外的文件，统一走附件卡片。 */
function attachmentFilesFromEvent(data: DataTransfer | null): File[] {
  if (!data) return []
  return Array.from(data.files).filter((file) => !IMAGE_ACCEPT.test(file.type))
}

/**
 * 工具栏 / 粘贴 / 拖拽图片：先 `POST /files` 落盘，再 `POST /notes/{id}/attachments` 关联，
 * 插入正文的是 note 专用预览地址（`/notes/{id}/attachments/{aid}/preview`）——
 * 通用 `/files/{id}/preview` 只有上传者/ADMIN 能看，别人看到的日志会是一堆破图。
 *
 * 新建态还没有 noteId（首次自动保存前）无法关联，直接提示先保存。
 */
async function uploadImages(files: File[]): Promise<void> {
  if (!canEditContent.value) return
  const noteId = currentId.value
  if (noteId == null) {
    ElMessage.warning('请先保存日志，再插入图片')
    return
  }

  let inserted = 0
  let failed = 0
  for (const file of files) {
    const error = validateUploadFile(file, fileConfig.value, {
      allowedMime: IMAGE_ACCEPT,
      mimeLabel: '不是支持的图片格式（png/jpeg/gif/webp/bmp）',
      skipExtensionCheck: true,
    })
    if (error) {
      ElMessage.error(error)
      failed += 1
      continue
    }
    try {
      const vo = await uploadFile(file)
      const att = await endpoints.value.bind(noteId, Number(vo.id))
      const url = att.previewUrl || att.downloadUrl
      if (url) {
        editor.value?.chain().focus().setImage({ src: url, alt: file.name }).run()
        inserted += 1
      }
    } catch (e) {
      failed += 1
      ElMessage.error(`${file.name}：${(e as Error)?.message || '上传失败'}`)
    }
  }
  if (inserted) emit('attachments-changed')
  if (failed && !inserted) ElMessage.error('图片上传失败')
}

/* ==================== 附件上传 ==================== */

/**
 * 工具栏「附件」：任何非图片文件都插入一张附件卡片。
 * 和图片一样，先上传并绑定到当前日志，再把 note 专用下载地址写进正文；
 * 这样其他有日志查看权限的人下载时不会落到 `/files/{id}` 的创建者限制上。
 */
async function uploadAttachments(files: File[]): Promise<void> {
  if (!canEditContent.value) return
  const noteId = currentId.value
  if (noteId == null) {
    ElMessage.warning('请先保存日志，再插入附件')
    return
  }

  let inserted = 0
  let failed = 0
  for (const file of files) {
    const error = validateUploadFile(file, fileConfig.value)
    if (error) {
      ElMessage.error(error)
      failed += 1
      continue
    }
    try {
      const vo = await uploadFile(file)
      const att = await endpoints.value.bind(noteId, Number(vo.id))
      editor.value
        ?.chain()
        .focus()
        .insertContent({
          type: 'noteAttachment',
          attrs: {
            attachmentId: Number(att.attachmentId ?? vo.id),
            fileId: Number(vo.id),
            fileName: att.fileName || file.name,
            size: att.size ?? file.size,
            contentType: att.contentType || file.type,
            downloadUrl: att.downloadUrl || '',
            previewUrl: att.previewUrl || '',
          },
        })
        .run()
      inserted += 1
    } catch (e) {
      failed += 1
      ElMessage.error(`${file.name}：${(e as Error)?.message || '上传失败'}`)
    }
  }
  if (inserted) emit('attachments-changed')
  if (failed && !inserted) ElMessage.error('附件上传失败')
}

/* ==================== 拖拽手柄（与周报编辑器共用同一套逻辑） ==================== */

const { onNodeChange, insertBelow } = useBlockDragHandle(() => editor.value)

/* ==================== 暴露给宿主 ==================== */

/**
 * 紧凑模式（compact）下隐藏了编辑器内部的状态行，宿主需要自行渲染保存状态。
 * 这里把保存状态 ref 与重试函数暴露出去，宿主可直接读取 / 调用。
 */
defineExpose({
  status,
  savedAt,
  errorMessage,
  saveNow,
})
</script>

<template>
  <div
    class="note-editor"
    data-test="note-editor"
    :style="toolbarHeight ? { '--bb-note-toolbar-h': `${toolbarHeight}px` } : undefined"
    @keydown.capture="onKeydown"
  >
    <div v-if="isEdit && loading" v-loading="loading" class="note-editor__loading">加载中…</div>

    <template v-else>
      <div class="note-editor__content" :class="{ 'is-readonly': !canEditContent }">
        <NoteToolbar
          v-if="editor && canEditContent"
          ref="toolbarRef"
          :editor="editor"
          @upload-image="uploadImages"
          @upload-attachment="uploadAttachments"
        />

        <div class="note-editor__main">
          <aside
            v-if="editor && canEditContent"
            class="note-editor__outline"
            data-test="note-outline-panel"
          >
            <NoteOutline :editor="editor" persistent />
          </aside>

          <div ref="hostRef" class="note-editor__body" data-test="note-editor-content">
            <DragHandle
              v-if="editor && canEditContent"
              :editor="editor"
              class="drag-handle"
              :compute-position-config="{ placement: 'left-start' }"
              :on-node-change="onNodeChange"
            >
              <div class="drag-handle__inner">
                <button
                  class="dh-btn"
                  type="button"
                  title="在下方插入段落"
                  draggable="false"
                  @mousedown.stop
                  @click.stop="insertBelow"
                >
                  +
                </button>
                <button class="dh-btn dh-grip" type="button" title="拖拽排序" draggable="false">
                  ⠿
                </button>
              </div>
            </DragHandle>

            <EditorContent :editor="editor" class="note-editor__editor" />

            <BubbleMenu v-if="editor && canEditContent" :editor="editor" :options="{ placement: 'top' }">
              <NoteBubbleMenu :editor="editor" />
            </BubbleMenu>
          </div>
        </div>
      </div>

      <p v-if="isEdit && logDate && !compact" class="note-editor__meta" data-test="note-editor-logdate">
        日志日期：{{ logDate }}（创建后不可修改）
      </p>
      <p v-if="!canEditContent" class="note-editor__hint" data-test="note-editor-readonly-hint">
        当前为只读视图，无可编辑字段。
      </p>

      <!-- 自动保存：无常驻按钮，只显示状态；按 Esc 收起编辑 -->
      <BbSaveStatus
        v-if="canEditContent && !compact"
        :status="status"
        :saved-at="savedAt"
        :error-message="errorMessage"
        test-id="note-editor"
        idle-text="自动保存已开启 · Ctrl+S 立即保存"
        @retry="saveNow"
      />
    </template>
  </div>
</template>

<style scoped>
/* 外壳布局（内容区 / 大纲 / 正文 / 保存状态）在 @/styles/note-editor.css 中统一定义，
   周报编辑器复用同一套类名，避免两处漂移。这里只保留日志编辑器自己的部分。 */
.note-editor {
  padding: 4px 0;
}
.note-editor__loading {
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--bb-text-muted);
}
.note-editor__meta {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--bb-text-muted);
}
.note-editor__hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--bb-text-muted);
}
</style>
