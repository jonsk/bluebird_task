package com.bbtc.bluebird.modules.notebook.controller;

import com.bbtc.bluebird.common.annotation.RepeatSubmit;
import com.bbtc.bluebird.common.api.ApiResult;
import com.bbtc.bluebird.common.domain.PageResult;
import com.bbtc.bluebird.modules.audit.annotation.OperateLog;
import com.bbtc.bluebird.modules.notebook.application.NotePageService;
import com.bbtc.bluebird.modules.notebook.application.NotebookService;
import com.bbtc.bluebird.modules.notebook.dto.NotePageBrief;
import com.bbtc.bluebird.modules.notebook.dto.NotePageCreateReq;
import com.bbtc.bluebird.modules.notebook.dto.NotePageUpdateReq;
import com.bbtc.bluebird.modules.notebook.dto.NotePageVO;
import com.bbtc.bluebird.modules.notebook.dto.NotebookSaveReq;
import com.bbtc.bluebird.modules.notebook.dto.NotebookVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 自由笔记接口（全部需登录；**仅自己可见**，越权一律 404）。
 *
 * <p>路径分两段：{@code /notebooks} 管笔记本，{@code /note-pages} 管笔记正文，
 * 避免把两层结构压成一条深路径。
 */
@Tag(name = "notebook")
@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class NotebookController {

    private final NotebookService notebookService;
    private final NotePageService pageService;

    /* ==================== 笔记本 ==================== */

    @Operation(summary = "我的笔记本列表（含每本笔记数）")
    @GetMapping("/notebooks")
    public ApiResult<List<NotebookVO>> listNotebooks() {
        return ApiResult.ok(notebookService.list());
    }

    @Operation(summary = "新建笔记本")
    @RepeatSubmit
    @PostMapping("/notebooks")
    public ApiResult<NotebookVO> createNotebook(@Valid @RequestBody NotebookSaveReq req) {
        return ApiResult.ok(notebookService.create(req));
    }

    @Operation(summary = "重命名/排序笔记本")
    @PutMapping("/notebooks/{id}")
    public ApiResult<NotebookVO> updateNotebook(@PathVariable Long id,
                                                @Valid @RequestBody NotebookSaveReq req) {
        return ApiResult.ok(notebookService.rename(id, req));
    }

    @Operation(summary = "删除笔记本（级联删除本内笔记）")
    @OperateLog(module = "notebook", action = "delete-notebook")
    @DeleteMapping("/notebooks/{id}")
    public ApiResult<Void> deleteNotebook(@PathVariable Long id) {
        notebookService.delete(id);
        return ApiResult.ok();
    }

    /* ==================== 笔记 ==================== */

    @Operation(summary = "某本内的笔记列表（不含正文）")
    @GetMapping("/notebooks/{id}/pages")
    public ApiResult<PageResult<NotePageBrief>> listPages(
            @PathVariable Long id,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size) {
        return ApiResult.ok(pageService.page(id, keyword, page, size));
    }

    @Operation(summary = "在指定笔记本内新建笔记")
    @RepeatSubmit
    @PostMapping("/notebooks/{id}/pages")
    public ApiResult<NotePageVO> createPage(@PathVariable Long id,
                                            @Valid @RequestBody NotePageCreateReq req) {
        return ApiResult.ok(pageService.create(id, req));
    }

    @Operation(summary = "笔记详情（含正文）")
    @GetMapping("/note-pages/{id}")
    public ApiResult<NotePageVO> detail(@PathVariable Long id) {
        return ApiResult.ok(pageService.detail(id));
    }

    @Operation(summary = "更新笔记（携带 version）")
    @PutMapping("/note-pages/{id}")
    public ApiResult<NotePageVO> update(@PathVariable Long id,
                                        @RequestBody NotePageUpdateReq req) {
        return ApiResult.ok(pageService.update(id, req));
    }

    @Operation(summary = "删除笔记")
    @OperateLog(module = "notebook", action = "delete-page")
    @DeleteMapping("/note-pages/{id}")
    public ApiResult<Void> delete(@PathVariable Long id) {
        pageService.delete(id);
        return ApiResult.ok();
    }

    @Operation(summary = "跨本搜索我的笔记")
    @GetMapping("/note-pages")
    public ApiResult<PageResult<NotePageBrief>> search(
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "20") long size) {
        return ApiResult.ok(pageService.searchAll(keyword, page, size));
    }
}
