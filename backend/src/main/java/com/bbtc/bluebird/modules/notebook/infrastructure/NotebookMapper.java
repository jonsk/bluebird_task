package com.bbtc.bluebird.modules.notebook.infrastructure;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.bbtc.bluebird.modules.notebook.domain.Notebook;
import org.apache.ibatis.annotations.Mapper;

/** 笔记本 Mapper（MP 自带逻辑删除，查询自动拼 {@code deleted = 0}）。 */
@Mapper
public interface NotebookMapper extends BaseMapper<Notebook> {
}
