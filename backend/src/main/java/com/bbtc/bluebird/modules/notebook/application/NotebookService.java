package com.bbtc.bluebird.modules.notebook.application;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.bbtc.bluebird.common.exception.HttpStatusException;
import com.bbtc.bluebird.common.model.UserContext;
import com.bbtc.bluebird.modules.notebook.domain.NotePage;
import com.bbtc.bluebird.modules.notebook.domain.Notebook;
import com.bbtc.bluebird.modules.notebook.dto.NotebookSaveReq;
import com.bbtc.bluebird.modules.notebook.dto.NotebookVO;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotePageMapper;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotebookMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 笔记本读写。
 *
 * <p>**可见性固定「仅自己」**：所有方法都以 {@code owner_id = 当前用户} 为前提，
 * 越权一律 404（不泄露存在性）。不接授权、不走部门可见。
 */
@Service
@RequiredArgsConstructor
public class NotebookService {

    /** 左栏允许的最大笔记本数：纯粹防误操作刷屏，不限制笔记条数。 */
    private static final int MAX_NOTEBOOKS = 100;

    private final NotebookMapper notebookMapper;
    private final NotePageMapper pageMapper;

    /** 我的笔记本列表（含每本笔记数），按 sort 升序。 */
    public List<NotebookVO> list() {
        Long me = UserContext.currentUserId();
        List<Notebook> books = notebookMapper.selectList(Wrappers.<Notebook>lambdaQuery()
                .eq(Notebook::getOwnerId, me)
                .orderByAsc(Notebook::getSort)
                .orderByAsc(Notebook::getCreatedAt));
        if (books.isEmpty()) {
            return List.of();
        }
        Map<Long, Long> counts = countsByNotebook(me);
        List<NotebookVO> out = new ArrayList<>(books.size());
        for (Notebook b : books) {
            out.add(new NotebookVO(b.getId(), b.getName(), b.getSort(),
                    counts.getOrDefault(b.getId(), 0L)));
        }
        return out;
    }

    /** 一次聚合取全部计数，避免为 N 本发 N 次查询。 */
    private Map<Long, Long> countsByNotebook(Long ownerId) {
        Map<Long, Long> out = new HashMap<>();
        for (Map<String, Object> row : pageMapper.countByNotebook(ownerId)) {
            Object id = row.get("notebook_id");
            Object cnt = row.get("cnt");
            if (id != null) {
                out.put(((Number) id).longValue(), cnt == null ? 0L : ((Number) cnt).longValue());
            }
        }
        return out;
    }

    @Transactional
    public NotebookVO create(NotebookSaveReq req) {
        Long me = UserContext.currentUserId();
        Long existing = notebookMapper.selectCount(Wrappers.<Notebook>lambdaQuery()
                .eq(Notebook::getOwnerId, me));
        if (existing != null && existing >= MAX_NOTEBOOKS) {
            throw HttpStatusException.badRequest("笔记本数量已达上限（" + MAX_NOTEBOOKS + "）");
        }
        Notebook nb = new Notebook();
        nb.setOwnerId(me);
        nb.setName(req.name().trim());
        nb.setSort(req.sort() != null ? req.sort() : nextSort(me));
        nb.setVersion(0);
        nb.setDeleted(0);
        notebookMapper.insert(nb);
        return new NotebookVO(nb.getId(), nb.getName(), nb.getSort(), 0L);
    }

    /** 新建时默认排到末尾。 */
    private int nextSort(Long ownerId) {
        Notebook last = notebookMapper.selectOne(Wrappers.<Notebook>lambdaQuery()
                .eq(Notebook::getOwnerId, ownerId)
                .orderByDesc(Notebook::getSort)
                .last("LIMIT 1"));
        return last == null || last.getSort() == null ? 0 : last.getSort() + 1;
    }

    @Transactional
    public NotebookVO rename(Long id, NotebookSaveReq req) {
        Notebook nb = requireOwned(id);
        if (req.name() != null) {
            nb.setName(req.name().trim());
        }
        if (req.sort() != null) {
            nb.setSort(req.sort());
        }
        nb.setUpdatedAt(Instant.now());
        nb.setUpdatedBy(UserContext.currentUserId());
        notebookMapper.updateById(nb);
        Map<Long, Long> counts = countsByNotebook(nb.getOwnerId());
        return new NotebookVO(nb.getId(), nb.getName(), nb.getSort(),
                counts.getOrDefault(nb.getId(), 0L));
    }

    /**
     * 删除笔记本：级联逻辑删除本内全部笔记。
     *
     * <p>不物理删除笔记——附件引用要保留到「彻底删除」，与工作日志的回收站语义一致。
     * v1 未接回收站，这些行暂时只能由后续版本恢复或清理。
     */
    @Transactional
    public void delete(Long id) {
        Notebook nb = requireOwned(id);
        Long me = UserContext.currentUserId();
        Instant now = Instant.now();
        for (Long pageId : pageMapper.selectIdsByNotebook(nb.getId(), me)) {
            pageMapper.markDeleted(pageId, now, me);
        }
        notebookMapper.deleteById(nb.getId());
    }

    /** 取自己的笔记本，否则 404（越权与不存在同码，不泄露存在性）。 */
    public Notebook requireOwned(Long id) {
        Long me = UserContext.currentUserId();
        Notebook nb = notebookMapper.selectById(id);
        if (nb == null || !me.equals(nb.getOwnerId())) {
            throw HttpStatusException.notFound();
        }
        return nb;
    }

    /** 列表查询条件收敛到一处：owner 条件不可省。 */
    static LambdaQueryWrapper<NotePage> ownedPages(Long ownerId, Long notebookId) {
        return Wrappers.<NotePage>lambdaQuery()
                .eq(NotePage::getOwnerId, ownerId)
                .eq(NotePage::getNotebookId, notebookId);
    }
}
