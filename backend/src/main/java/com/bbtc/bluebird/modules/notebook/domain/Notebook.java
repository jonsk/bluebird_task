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
 * 笔记本（自由笔记的一级容器）。
 *
 * <p>可见性固定「仅自己」：所有读写都以 {@code owner_id = 当前用户} 为前提，
 * 不走 {@code NoteVisibilitySqlBuilder} 那套授权体系。
 */
@Data
@EqualsAndHashCode(callSuper = true)
@TableName("notebook")
public class Notebook extends BaseEntity {

    @TableId(type = IdType.ASSIGN_ID)
    private Long id;

    private Long ownerId;
    private String name;
    private Integer sort;

    @Version
    private Integer version;

    @TableLogic
    private Integer deleted;

    private Instant deletedAt;
    private Long deletedBy;
}
