package com.bbtc.bluebird.modules.notebook.application;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.bbtc.bluebird.common.spi.AttachmentReferenceGuard;
import com.bbtc.bluebird.modules.notebook.domain.NotePage;
import com.bbtc.bluebird.modules.notebook.domain.NotePageAttachmentRef;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotePageAttachmentRefMapper;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotePageMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * 笔记侧引用保护：被未删除的笔记引用即不可物理删除。
 *
 * <p>走 {@link AttachmentReferenceGuard} 扩展点接入 {@code FileService.delete()}，
 * 避免 file 模块反向依赖 notebook。**这一步不能省**：否则笔记正文引用的图片
 * 会被通用删除接口当成「无引用」删掉，正文立刻变破图。
 */
@Component
@RequiredArgsConstructor
public class NotePageAttachmentGuard implements AttachmentReferenceGuard {

    private final NotePageAttachmentRefMapper refMapper;
    private final NotePageMapper pageMapper;

    @Override
    public boolean referencedByNote(Long attachmentId) {
        var refs = refMapper.selectList(Wrappers.<NotePageAttachmentRef>lambdaQuery()
                .eq(NotePageAttachmentRef::getAttachmentId, attachmentId));
        for (NotePageAttachmentRef r : refs) {
            // MP 逻辑删除会自动拼 deleted = 0：删掉的笔记不再保护附件
            NotePage page = pageMapper.selectById(r.getPageId());
            if (page != null) {
                return true;
            }
        }
        return false;
    }

    @Override
    public boolean referencedByTask(Long attachmentId) {
        return false;
    }
}
