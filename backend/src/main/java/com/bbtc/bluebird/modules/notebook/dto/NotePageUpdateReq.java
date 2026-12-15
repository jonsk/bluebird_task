package com.bbtc.bluebird.modules.notebook.dto;

import jakarta.validation.constraints.Size;

/**
 * 更新笔记入参（乐观锁必带 {@code version}）。
 *
 * <p>三态语义：{@code null} = 不改该字段；标题传空串 = 清空标题（回落正文首行）。
 */
public record NotePageUpdateReq(
        @Size(max = 200, message = "标题不能超过 200 字") String title,
        String content,
        Long version) {
}
