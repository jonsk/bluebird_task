package com.bbtc.bluebird.modules.notebook.infrastructure;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.bbtc.bluebird.modules.notebook.domain.NotePageAttachmentRef;
import org.apache.ibatis.annotations.Mapper;

/** 笔记-附件关联 Mapper。 */
@Mapper
public interface NotePageAttachmentRefMapper extends BaseMapper<NotePageAttachmentRef> {
}
