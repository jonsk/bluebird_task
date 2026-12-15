package com.bbtc.bluebird.modules.notebook.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.annotation.Version;
import com.bbtc.bluebird.common.domain.BaseEntity;
import lombok.Data;
import lombok.EqualsAndHashCode;

import java.time.Instant;

/**
 * 笔记正文（自由笔记的二级实体）。
 *
 * <p>{@code ownerId} 冗余自所属笔记本：跨本查询（我的全部笔记 / 全局搜索）
 * 不必 JOIN {@code notebook} 就能判权限。写入时由 Service 从笔记本同步，不接受客户端传入。
 *
 * <p>无周期字段——自由笔记按 {@code updatedAt} 排序，不挂日历。
 */
@Data
@EqualsAndHashCode(callSuper = true)
@TableName("note_page")
public class NotePage extends BaseEntity {

    @TableId(type = IdType.ASSIGN_ID)
    private Long id;

    private Long notebookId;
    /** 冗余自笔记本 owner，唯一权限依据。 */
    private Long ownerId;

    /** 可空：空时列表回落正文首行（见 {@code NotePageBrief}）。 */
    private String title;
    /** Tiptap HTML。 */
    private String content;
    private Integer sort;

    @Version
    private Integer version;

    @TableLogic
    private Integer deleted;

    private Instant deletedAt;
    private Long deletedBy;
}
