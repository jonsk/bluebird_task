package com.bbtc.bluebird.modules.notebook.application;

import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.bbtc.bluebird.common.domain.PageResult;
import com.bbtc.bluebird.common.exception.BusinessException;
import com.bbtc.bluebird.common.exception.ErrorCode;
import com.bbtc.bluebird.common.exception.HttpStatusException;
import com.bbtc.bluebird.common.model.UserContext;
import com.bbtc.bluebird.common.util.RichTextGuard;
import com.bbtc.bluebird.common.util.RichTextPlain;
import com.bbtc.bluebird.modules.notebook.domain.NotePage;
import com.bbtc.bluebird.modules.notebook.domain.Notebook;
import com.bbtc.bluebird.modules.notebook.dto.NotePageBrief;
import com.bbtc.bluebird.modules.notebook.dto.NotePageCreateReq;
import com.bbtc.bluebird.modules.notebook.dto.NotePageUpdateReq;
import com.bbtc.bluebird.modules.notebook.dto.NotePageVO;
import com.bbtc.bluebird.modules.notebook.infrastructure.NotePageMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.util.HtmlUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * 笔记正文读写。
 *
 * <p>校验、摘要、安全过滤与工作日志同源（{@link RichTextGuard} / {@link RichTextPlain}），
 * 只是权限判定简化成「只看 {@code owner_id}」。
 */
@Service
@RequiredArgsConstructor
public class NotePageService {

    private static final int CONTENT_LIMIT = 20_000;
    private static final int SUMMARY_LIMIT = 200;
    private static final int TITLE_FALLBACK_LIMIT = 60;

    private final NotePageMapper pageMapper;
    private final NotebookService notebookService;

    /* ==================== 列表 ==================== */

    /** 某本内的笔记列表（只返回摘要，不含正文）；按最近更新倒序。 */
    public PageResult<NotePageBrief> page(Long notebookId, String keyword, long page, long size) {
        Notebook nb = notebookService.requireOwned(notebookId);
        long p = Math.max(1, page);
        long s = size < 1 ? 20 : Math.min(size, 100);

        var w = NotebookService.ownedPages(nb.getOwnerId(), nb.getId());
        if (StringUtils.hasText(keyword)) {
            w.apply("note_page.content LIKE {0} ESCAPE '\\'", likePattern(keyword.trim()));
        }
        w.orderByDesc(NotePage::getUpdatedAt).orderByDesc(NotePage::getCreatedAt);

        IPage<NotePage> result = pageMapper.selectPage(new Page<>(p, s), w);
        List<NotePageBrief> list = new ArrayList<>(result.getRecords().size());
        for (NotePage np : result.getRecords()) {
            list.add(new NotePageBrief(np.getId(), displayTitle(np), summaryOf(np),
                    np.getUpdatedAt(), np.getCreatedAt()));
        }
        return PageResult.of(list, result.getTotal(), result.getCurrent(), result.getSize());
    }

    /** 跨本搜索「我的全部笔记」。 */
    public PageResult<NotePageBrief> searchAll(String keyword, long page, long size) {
        Long me = UserContext.currentUserId();
        long p = Math.max(1, page);
        long s = size < 1 ? 20 : Math.min(size, 100);

        var w = Wrappers.<NotePage>lambdaQuery().eq(NotePage::getOwnerId, me);
        if (StringUtils.hasText(keyword)) {
            w.apply("note_page.content LIKE {0} ESCAPE '\\'", likePattern(keyword.trim()));
        }
        w.orderByDesc(NotePage::getUpdatedAt).orderByDesc(NotePage::getCreatedAt);

        IPage<NotePage> result = pageMapper.selectPage(new Page<>(p, s), w);
        List<NotePageBrief> list = new ArrayList<>(result.getRecords().size());
        for (NotePage np : result.getRecords()) {
            list.add(new NotePageBrief(np.getId(), displayTitle(np), summaryOf(np),
                    np.getUpdatedAt(), np.getCreatedAt()));
        }
        return PageResult.of(list, result.getTotal(), result.getCurrent(), result.getSize());
    }

    /* ==================== 详情 ==================== */

    public NotePageVO detail(Long id) {
        return toVO(requireOwned(id));
    }

    private NotePageVO toVO(NotePage np) {
        return new NotePageVO(np.getId(), np.getNotebookId(), displayTitle(np),
                np.getContent(), summaryOf(np), versionOf(np),
                np.getCreatedAt(), np.getUpdatedAt());
    }

    /* ==================== 写 ==================== */

    /**
     * 新建笔记。
     *
     * <p>正文空白时**不落库**（返回 400），由前端保证只在有内容时才调——
     * 与工作日志「只有日期标题不建日志」同一个防呆目的。
     */
    @Transactional
    public NotePageVO create(Long notebookId, NotePageCreateReq req) {
        Notebook nb = notebookService.requireOwned(notebookId);
        String content = req.content() == null ? "" : req.content();
        validateContent(content);

        NotePage np = new NotePage();
        np.setNotebookId(nb.getId());
        np.setOwnerId(nb.getOwnerId());
        np.setTitle(normalizeTitle(req.title()));
        np.setContent(content);
        np.setSort(0);
        np.setVersion(0);
        np.setDeleted(0);
        pageMapper.insert(np);
        return toVO(np);
    }

    @Transactional
    public NotePageVO update(Long id, NotePageUpdateReq req) {
        NotePage np = requireOwned(id);
        if (req.version() == null) {
            throw new BusinessException(ErrorCode.VERSION_CONFLICT, "缺少 version（乐观锁）");
        }
        if (req.content() != null) {
            validateContent(req.content());
            np.setContent(req.content());
        }
        if (req.title() != null) {
            np.setTitle(normalizeTitle(req.title()));
        }
        // 显式刷新 updatedAt：MetaHandler 的 strictUpdateFill 只在字段为空时填充，
        // 从库里读出来的实体已带旧值，不覆盖会让「最近更新」永远停在创建时刻。
        np.setUpdatedAt(Instant.now());
        np.setUpdatedBy(UserContext.currentUserId());
        np.setVersion(req.version().intValue());
        if (pageMapper.updateById(np) == 0) {
            throw new BusinessException(ErrorCode.VERSION_CONFLICT);
        }
        return toVO(np);
    }

    @Transactional
    public void delete(Long id) {
        NotePage np = requireOwned(id);
        pageMapper.markDeleted(np.getId(), Instant.now(), UserContext.currentUserId());
    }

    /** 取自己的笔记，否则 404。 */
    public NotePage requireOwned(Long id) {
        Long me = UserContext.currentUserId();
        NotePage np = pageMapper.selectById(id);
        if (np == null || !me.equals(np.getOwnerId())) {
            throw HttpStatusException.notFound();
        }
        return np;
    }

    /* ==================== 校验与展示 ==================== */

    private void validateContent(String content) {
        RichTextGuard.assertSafe(content);
        String measured = RichTextPlain.plain(content);
        if (measured.codePointCount(0, measured.length()) > CONTENT_LIMIT) {
            throw new BusinessException(ErrorCode.NOTE_CONTENT_TOO_LONG);
        }
    }

    /** 标题去空白；空串归一成 null（唯一索引不约束 NULL，多篇未命名可共存）。 */
    private static String normalizeTitle(String raw) {
        if (raw == null) {
            return null;
        }
        String t = raw.trim();
        // 去掉用户可能粘进来的换行/连续空白，标题在列表里是单行展示的
        t = t.replaceAll("\\s+", " ");
        return t.isEmpty() ? null : t;
    }

    /** 展示标题：有 title 用它，否则回落正文首个非空文本块。 */
    private static String displayTitle(NotePage np) {
        if (StringUtils.hasText(np.getTitle())) {
            return np.getTitle();
        }
        String firstLine = firstTextLine(np.getContent());
        if (firstLine.isEmpty()) {
            return "未命名笔记";
        }
        return firstLine.codePointCount(0, firstLine.length()) <= TITLE_FALLBACK_LIMIT
                ? firstLine
                : firstLine.substring(0, firstLine.offsetByCodePoints(0, TITLE_FALLBACK_LIMIT));
    }

    /**
     * 取正文首个非空文本块（标题回落的来源）。
     *
     * <p>必须在**保留换行**的纯文本上切；先压成一行就只剩整段拼接了。
     */
    private static String firstTextLine(String html) {
        if (html == null) {
            return "";
        }
        for (String line : toPlainWithBreaks(html).split("\n")) {
            String t = line.replaceAll("[ \\t]+", " ").trim();
            if (!t.isEmpty()) {
                return t;
            }
        }
        return "";
    }

    /**
     * 正文纯文本摘要：剥标签 → 压缩空白 → 取前 200 码位。
     *
     * <p>块级边界保留为换行（用哨兵），列表里能看出段落结构；
     * 与 {@code NoteQueryService.summary} 的差别仅此一处（日志摘要压成一行）。
     */
    private static String summaryOf(NotePage np) {
        String html = np.getContent();
        if (html == null) {
            return "";
        }
        String plain = toPlainWithBreaks(html);
        if (plain.isEmpty()) {
            return "";
        }
        // 压缩多余空行，保留段落分隔
        String normalized = plain.replaceAll("[ \\t]+", " ")
                .replaceAll("\\n{3,}", "\n\n")
                .trim();
        if (normalized.codePointCount(0, normalized.length()) <= SUMMARY_LIMIT) {
            return normalized;
        }
        return normalized.substring(0, normalized.offsetByCodePoints(0, SUMMARY_LIMIT));
    }

    /**
     * HTML → 纯文本，**保留块级换行**。
     *
     * <p>不能用 {@code RichTextPlain.plain}：它为了「相邻段落不粘连」把所有块级边界
     * 连同换行一起压成单个空格，段落结构就没了。
     */
    private static String toPlainWithBreaks(String html) {
        String marked = html
                .replaceAll("(?i)<(script|style)\\b.*?</\\1>", " ")
                .replaceAll("(?i)</(p|h[1-6]|li|div|blockquote|pre|tr|td|th|ul|ol)>", "\n")
                .replaceAll("(?i)<br\\s*/?>", "\n")
                .replaceAll("(?i)<hr\\s*/?>", "\n")
                .replaceAll("</?[A-Za-z][^>]*>", "");
        return HtmlUtils.htmlUnescape(marked).replace('\u00a0', ' ');
    }

    private static String likePattern(String kw) {
        String escaped = kw.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        return "%" + escaped + "%";
    }

    private Long versionOf(NotePage np) {
        return np.getVersion() == null ? null : np.getVersion().longValue();
    }
}
