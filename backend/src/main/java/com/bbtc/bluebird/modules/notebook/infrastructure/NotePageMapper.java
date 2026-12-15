package com.bbtc.bluebird.modules.notebook.infrastructure;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.bbtc.bluebird.modules.notebook.domain.NotePage;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 笔记 Mapper。 */
@Mapper
public interface NotePageMapper extends BaseMapper<NotePage> {

    /**
     * 每个笔记本的笔记数（左栏括号里的数字）。
     *
     * <p>一次聚合查完，避免前端为 N 个本发 N 次请求；只统计未删除且属于当前用户的行。
     *
     * @return 每行 {@code notebook_id} / {@code cnt}
     */
    @Select("""
            SELECT notebook_id, COUNT(*) AS cnt
              FROM note_page
             WHERE owner_id = #{ownerId} AND deleted = 0
             GROUP BY notebook_id
            """)
    List<Map<String, Object>> countByNotebook(@Param("ownerId") Long ownerId);

    /** 列出某本内全部未删除笔记的 id（删本时级联逻辑删除用）。 */
    @Select("SELECT id FROM note_page WHERE notebook_id = #{notebookId} AND owner_id = #{ownerId} AND deleted = 0")
    List<Long> selectIdsByNotebook(@Param("notebookId") Long notebookId, @Param("ownerId") Long ownerId);

    /** 逻辑删除单条笔记（带删除人/时间，供回收站语义复用）。 */
    @Update("""
            UPDATE note_page
               SET deleted = 1, deleted_at = #{deletedAt}, deleted_by = #{deletedBy}
             WHERE id = #{id} AND deleted = 0
            """)
    int markDeleted(@Param("id") Long id,
                    @Param("deletedAt") Instant deletedAt,
                    @Param("deletedBy") Long deletedBy);

    /** 备注：计数/级联都只在「自己」的数据内进行，owner 条件不可省。 */
}
