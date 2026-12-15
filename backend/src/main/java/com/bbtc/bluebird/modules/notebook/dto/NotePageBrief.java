package com.bbtc.bluebird.modules.notebook.dto;

import java.time.Instant;

/**
 * 笔记列表项（中栏卡片，**不含正文**）。
 *
 * @param id       笔记 id
 * @param title    展示标题：{@code title} 为空时回落正文首个非空文本块（后端算好，前端不再兜底）
 * @param summary  正文纯文本摘要，前 200 码位
 * @param updatedAt 最后更新时间（中栏按它排序与展示）
 * @param createdAt 创建时间
 */
public record NotePageBrief(
        Long id,
        String title,
        String summary,
        Instant updatedAt,
        Instant createdAt) {
}
