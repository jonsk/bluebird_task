package com.bbtc.bluebird.modules.notebook.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

/**
 * 笔记-附件关联（关系表，无 deleted）。
 *
 * <p>与 {@code note_attachment_ref} 结构相同但**表必须独立**：那张表的 {@code note_id}
 * 是工作日志的外键语义，跨资源类型共用 id 列会让引用判定与级联删除出错。
 * 附件本体仍在 {@code attachment}，可被多个笔记引用。
 */
@Data
@TableName("note_page_attachment_ref")
public class NotePageAttachmentRef {

    @TableId(type = IdType.ASSIGN_ID)
    private Long id;

    private Long pageId;
    private Long attachmentId;
    private Integer sort;
}
