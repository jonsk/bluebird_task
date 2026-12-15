package com.bbtc.bluebird.modules.notebook.dto;

import java.time.Instant;

/**
 * 笔记附件视图。字段与 {@code NoteAttachmentVO} 对齐，便于前端复用同一套附件卡片渲染。
 *
 * @param id            关联 id（{@code note_page_attachment_ref.id}）
 * @param attachmentId  附件本体 id（下载/解绑用）
 * @param downloadUrl   下载地址（{@code /note-pages/{id}/attachments/{aid}/download}）
 * @param previewUrl    内联预览地址（正文 {@code ![]()} 引用它）
 */
public record NotePageAttachmentVO(
        Long id,
        Long attachmentId,
        String fileName,
        Long size,
        String contentType,
        String downloadUrl,
        String previewUrl,
        Long createdBy,
        Instant createdAt) {
}
