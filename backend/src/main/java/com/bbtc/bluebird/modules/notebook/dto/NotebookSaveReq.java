package com.bbtc.bluebird.modules.notebook.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 新建/重命名笔记本入参。 */
public record NotebookSaveReq(
        @NotBlank(message = "笔记本名称不能为空")
        @Size(max = 50, message = "笔记本名称不能超过 50 字")
        String name,
        /** 排序值；新建时可空（默认排在末尾）。 */
        Integer sort) {
}
