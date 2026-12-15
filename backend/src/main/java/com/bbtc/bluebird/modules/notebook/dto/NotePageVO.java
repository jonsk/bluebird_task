package com.bbtc.bluebird.modules.notebook.dto;

import java.time.Instant;

/**
 * 笔记详情（右栏编辑器回显用，含正文）。
 *
 * <p>字段名刻意与 {@code NoteDetailVO} 对齐（{@code id/content/title/version/updatedAt}），
 * 这样前端 {@code NoteEditor} 的 endpoints 注入可以零转换直接吃这个结构。
 */
public record NotePageVO(
        Long id,
        Long notebookId,
        String title,
        String content,
        String summary,
        Long version,
        Instant createdAt,
        Instant updatedAt) {
}
