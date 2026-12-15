import { get, post, put, del } from './http'
import type {
  NotebookVO,
  NotebookSaveReq,
  NotePageBrief,
  NotePageVO,
  NotePageCreateReq,
  NotePageUpdateReq,
  NotePageAttachmentVO,
  NotebookPageResult,
} from '@/types/notebook'

/* ==================== 笔记本 ==================== */

/** 我的笔记本列表（含每本笔记数）。 */
export function listNotebooks(): Promise<NotebookVO[]> {
  return get<NotebookVO[]>('/notebooks')
}

export function createNotebook(payload: NotebookSaveReq): Promise<NotebookVO> {
  return post<NotebookVO>('/notebooks', payload)
}

export function updateNotebook(id: number, payload: NotebookSaveReq): Promise<NotebookVO> {
  return put<NotebookVO>(`/notebooks/${id}`, payload)
}

/** 删除笔记本（后端级联删除本内笔记）。 */
export function deleteNotebook(id: number): Promise<void> {
  return del<void>(`/notebooks/${id}`)
}

/* ==================== 笔记 ==================== */

/** 某本内的笔记列表（只返回摘要，不含正文）。 */
export function listNotePages(
  notebookId: number,
  params: { keyword?: string; page?: number; size?: number } = {},
): Promise<NotebookPageResult<NotePageBrief>> {
  return get<NotebookPageResult<NotePageBrief>>(`/notebooks/${notebookId}/pages`, { ...params })
}

export function createNotePage(
  notebookId: number,
  payload: NotePageCreateReq,
): Promise<NotePageVO> {
  return post<NotePageVO>(`/notebooks/${notebookId}/pages`, payload)
}

export function getNotePage(id: number): Promise<NotePageVO> {
  return get<NotePageVO>(`/note-pages/${id}`)
}

export function updateNotePage(id: number, payload: NotePageUpdateReq): Promise<NotePageVO> {
  return put<NotePageVO>(`/note-pages/${id}`, payload)
}

export function deleteNotePage(id: number): Promise<void> {
  return del<void>(`/note-pages/${id}`)
}

/** 跨本搜索我的笔记。 */
export function searchNotePages(
  params: { keyword?: string; page?: number; size?: number } = {},
): Promise<NotebookPageResult<NotePageBrief>> {
  return get<NotebookPageResult<NotePageBrief>>('/note-pages', { ...params })
}

/* ==================== 附件 ==================== */

export function bindNotePageAttachment(
  pageId: number,
  attachmentId: number,
): Promise<NotePageAttachmentVO> {
  return post<NotePageAttachmentVO>(`/note-pages/${pageId}/attachments`, { attachmentId })
}

export function listNotePageAttachments(pageId: number): Promise<NotePageAttachmentVO[]> {
  return get<NotePageAttachmentVO[]>(`/note-pages/${pageId}/attachments`)
}

export function removeNotePageAttachment(pageId: number, attachmentId: number): Promise<void> {
  return del<void>(`/note-pages/${pageId}/attachments/${attachmentId}`)
}
