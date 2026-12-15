/** 自由笔记类型（前端手写：后端 DTO 与 openapi 生成器解耦，避免新接口需先跑 gen:types）。 */

/** 笔记本（左栏列表项）。 */
export interface NotebookVO {
  id: number
  name: string
  sort: number
  /** 本内未删除笔记数 */
  pageCount: number
}

/** 新建/重命名笔记本入参。 */
export interface NotebookSaveReq {
  name: string
  sort?: number
}

/** 笔记列表项（中栏卡片，不含正文）。 */
export interface NotePageBrief {
  id: number
  /** 展示标题：为空时后端已回落成正文首个非空文本块 */
  title: string
  summary: string
  updatedAt?: string | null
  createdAt?: string | null
}

/**
 * 笔记详情（右栏编辑器回显）。
 *
 * <p>字段刻意与 `NoteDetailVO` 对齐（id/content/title/version/updatedAt），
 * 这样 `NoteEditor` 的 endpoints 注入可以几乎零转换地复用。
 */
export interface NotePageVO {
  id: number
  notebookId: number
  title?: string | null
  content: string
  summary?: string | null
  version?: number | null
  createdAt?: string | null
  updatedAt?: string | null
}

/** 新建笔记入参。 */
export interface NotePageCreateReq {
  title?: string
  content?: string
}

/** 更新笔记入参（version 必带）。 */
export interface NotePageUpdateReq {
  title?: string
  content?: string
  version?: number | null
}

/** 笔记附件视图。 */
export interface NotePageAttachmentVO {
  id: number
  attachmentId: number
  fileName: string
  size?: number | null
  contentType?: string | null
  downloadUrl: string
  previewUrl: string
  createdBy?: number | null
  createdAt?: string | null
}

/** 分页结果（与后端 PageResult 同构）。 */
export interface NotebookPageResult<T> {
  list: T[]
  total: number
  page: number
  size: number
}
