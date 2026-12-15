package com.bbtc.bluebird.modules.notebook.dto;

/**
 * 笔记本视图（左栏列表项）。
 *
 * @param id        笔记本 id
 * @param name      名称
 * @param sort      排序值（升序）
 * @param pageCount 本内未删除笔记数
 */
public record NotebookVO(
        Long id,
        String name,
        Integer sort,
        long pageCount) {
}
