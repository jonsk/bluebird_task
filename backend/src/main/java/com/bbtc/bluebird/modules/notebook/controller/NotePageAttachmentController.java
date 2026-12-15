package com.bbtc.bluebird.modules.notebook.controller;

import com.bbtc.bluebird.common.api.ApiResult;
import com.bbtc.bluebird.common.util.ContentTypes;
import com.bbtc.bluebird.modules.audit.annotation.OperateLog;
import com.bbtc.bluebird.modules.file.application.FileService;
import com.bbtc.bluebird.modules.notebook.application.NotePageAttachmentService;
import com.bbtc.bluebird.modules.notebook.dto.NotePageAttachmentVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * 笔记附件接口。
 *
 * <p>下载走**笔记专用端点**而非通用 {@code /files/{id}}：
 * 通用端点只认上传者/ADMIN，而笔记正文里的 {@code ![]()} 需要通过笔记归属来鉴权。
 */
@Tag(name = "notebook")
@RestController
@RequestMapping("/api/v1/note-pages")
@RequiredArgsConstructor
public class NotePageAttachmentController {

    private final NotePageAttachmentService attachmentService;

    /** 绑定请求体（与日志附件同一个形态）。 */
    public record BindReq(Long attachmentId) {
    }

    @Operation(summary = "关联附件到笔记")
    @PostMapping("/{id}/attachments")
    public ApiResult<NotePageAttachmentVO> bind(@PathVariable Long id,
                                                @RequestBody BindReq req) {
        return ApiResult.ok(attachmentService.bind(id, req.attachmentId()));
    }

    @Operation(summary = "笔记附件列表")
    @GetMapping("/{id}/attachments")
    public ApiResult<List<NotePageAttachmentVO>> list(@PathVariable Long id) {
        return ApiResult.ok(attachmentService.list(id));
    }

    @Operation(summary = "移除附件关联")
    @OperateLog(module = "notebook", action = "attachment-remove")
    @DeleteMapping("/{id}/attachments/{attachmentId}")
    public ApiResult<Void> remove(@PathVariable Long id, @PathVariable Long attachmentId) {
        attachmentService.remove(id, attachmentId);
        return ApiResult.ok();
    }

    @Operation(summary = "下载笔记附件")
    @GetMapping("/{id}/attachments/{attachmentId}/download")
    public ResponseEntity<Resource> download(@PathVariable Long id,
                                             @PathVariable Long attachmentId) {
        FileService.Download d = attachmentService.download(id, attachmentId);
        ContentDisposition cd = ContentDisposition.attachment()
                .filename(d.fileName(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, cd.toString())
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .body(d.resource());
    }

    /**
     * 内联预览：正文里的 {@code ![]()} 走这里。
     *
     * <p>与 download 的差别是 {@code inline} + 按扩展名给真实 Content-Type
     * （{@code octet-stream} 会让 {@code <img>} 渲染成破图）。
     * 不可内联的类型（HTML/SVG）降级为下载，避免上传内容被当同源页面执行。
     */
    @Operation(summary = "笔记附件内联预览")
    @GetMapping("/{id}/attachments/{attachmentId}/preview")
    public ResponseEntity<Resource> preview(@PathVariable Long id,
                                            @PathVariable Long attachmentId) {
        FileService.Download d = attachmentService.download(id, attachmentId);
        String contentType = ContentTypes.of(d.fileName());
        if (!ContentTypes.isInlineSafe(contentType)) {
            return download(id, attachmentId);
        }
        ContentDisposition cd = ContentDisposition.inline()
                .filename(d.fileName(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, cd.toString())
                .contentType(MediaType.parseMediaType(contentType))
                .body(d.resource());
    }
}
