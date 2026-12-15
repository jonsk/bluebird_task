package com.bbtc.bluebird.modules.notebook.dto;

import jakarta.validation.constraints.Size;

/**
 * 新建笔记入参。
 *
 * <p>{@code content} 可空：新建态首次自动保存才落库，正文先到先算。
 * 标题也允许为空（列表回落正文首行）。
 */
public record NotePageCreateReq(
        @Size(max = 200, message = "标题不能超过 200 字") String title,
        String content) {
}
