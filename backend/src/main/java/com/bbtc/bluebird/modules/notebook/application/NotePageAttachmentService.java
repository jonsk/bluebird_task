package com.bbtc.bluebird.modules.notebook.application;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.bbtc.bluebird.common.exception.HttpStatusException;
import com.bbtc.bluebird.common.model.UserContext;
import com.bbtc.bluebird.common.util.ContentTypes;
import com.bbtc.bluebird.modules.file.application.FileService;
import com.bbtc.bluebird.modules.file.domain.Attachment;
import com.bbtc.bluebird.modules.file.infrastructure.AttachmentMapper;
import com.bbtc.bluebird.modules.notebook.domain.NotePage;
import com.bbtc.bluebird.modules.notebook.domain.NotePageAttachmentRef;
import com.bbtc.bluebird.modules.notebook.dto.NotePageAttachmentVO;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotePageAttachmentRefMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 笔记附件：绑定 / 列出 / 解绑 / 下载。
 *
 * <p>与工作日志附件是**两套关联表**：本服务只认 {@code note_page_attachment_ref}，
 * 权限只看笔记 owner。附件本体（{@code attachment}）仍与日志共用，可被多篇笔记引用。
 */
@Service
@RequiredArgsConstructor
public class NotePageAttachmentService {

    private final NotePageAttachmentRefMapper refMapper;
    private final AttachmentMapper attachmentMapper;
    private final NotePageService pageService;
    private final FileService fileService;

    /**
     * 绑定附件到笔记。
     *
     * <p>只能绑定**自己上传的**附件（{@code canBind}），防止引用他人文件。
     */
    @Transactional
    public NotePageAttachmentVO bind(Long pageId, Long attachmentId) {
        NotePage np = pageService.requireOwned(pageId);
        Long me = UserContext.currentUserId();
        Attachment attachment = attachmentMapper.selectById(attachmentId);
        if (attachment == null || !fileService.canBind(attachmentId, me)) {
            throw HttpStatusException.forbidden();
        }
        NotePageAttachmentRef existing = refMapper.selectOne(
                Wrappers.<NotePageAttachmentRef>lambdaQuery()
                        .eq(NotePageAttachmentRef::getPageId, np.getId())
                        .eq(NotePageAttachmentRef::getAttachmentId, attachmentId)
                        .last("LIMIT 1"));
        if (existing == null) {
            NotePageAttachmentRef ref = new NotePageAttachmentRef();
            ref.setPageId(np.getId());
            ref.setAttachmentId(attachmentId);
            ref.setSort((int) Instant.now().getEpochSecond());
            refMapper.insert(ref);
        }
        return findVO(np.getId(), attachmentId);
    }

    public List<NotePageAttachmentVO> list(Long pageId) {
        NotePage np = pageService.requireOwned(pageId);
        List<NotePageAttachmentRef> refs = refMapper.selectList(
                Wrappers.<NotePageAttachmentRef>lambdaQuery()
                        .eq(NotePageAttachmentRef::getPageId, np.getId())
                        .orderByAsc(NotePageAttachmentRef::getSort)
                        .orderByAsc(NotePageAttachmentRef::getId));
        if (refs.isEmpty()) {
            return List.of();
        }
        Set<Long> ids = new HashSet<>();
        refs.forEach(r -> ids.add(r.getAttachmentId()));
        Map<Long, Attachment> files = new HashMap<>();
        attachmentMapper.selectBatchIds(ids).forEach(a -> files.put(a.getId(), a));

        List<NotePageAttachmentVO> out = new ArrayList<>(refs.size());
        for (NotePageAttachmentRef r : refs) {
            Attachment a = files.get(r.getAttachmentId());
            if (a == null) {
                continue;
            }
            out.add(toVO(np.getId(), r, a));
        }
        return out;
    }

    @Transactional
    public void remove(Long pageId, Long attachmentId) {
        NotePage np = pageService.requireOwned(pageId);
        NotePageAttachmentRef ref = refMapper.selectOne(
                Wrappers.<NotePageAttachmentRef>lambdaQuery()
                        .eq(NotePageAttachmentRef::getPageId, np.getId())
                        .eq(NotePageAttachmentRef::getAttachmentId, attachmentId)
                        .last("LIMIT 1"));
        if (ref == null) {
            throw HttpStatusException.notFound();
        }
        refMapper.deleteById(ref.getId());
    }

    /** 下载/预览：笔记可见（=自己）且关联存在，否则 404。 */
    public FileService.Download download(Long pageId, Long attachmentId) {
        NotePage np = pageService.requireOwned(pageId);
        Long cnt = refMapper.selectCount(Wrappers.<NotePageAttachmentRef>lambdaQuery()
                .eq(NotePageAttachmentRef::getPageId, np.getId())
                .eq(NotePageAttachmentRef::getAttachmentId, attachmentId));
        if (cnt == null || cnt == 0) {
            throw HttpStatusException.notFound();
        }
        return fileService.load(attachmentId);
    }

    private NotePageAttachmentVO findVO(Long pageId, Long attachmentId) {
        return list(pageId).stream()
                .filter(a -> a.attachmentId().equals(attachmentId))
                .findFirst()
                .orElseThrow(HttpStatusException::notFound);
    }

    private NotePageAttachmentVO toVO(Long pageId, NotePageAttachmentRef ref, Attachment a) {
        String prefix = "/note-pages/" + pageId + "/attachments/" + a.getId();
        return new NotePageAttachmentVO(
                ref.getId(),
                a.getId(),
                a.getFileName(),
                a.getSize(),
                ContentTypes.of(a.getFileName()),
                prefix + "/download",
                prefix + "/preview",
                a.getCreatedBy(),
                a.getCreatedAt());
    }
}
