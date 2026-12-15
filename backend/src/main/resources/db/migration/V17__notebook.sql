-- 自由笔记（2026-12-15）
-- 需求：类似印象笔记的自由笔记，两级结构 notebook → note_page，**无周期**、**仅自己可见**。
--
-- 与工作日志（note 表）的关系：完全独立。不复用 note 表，因为自由笔记的语义
-- （无日期、可多本、私密、长期不更新）与工作日志差异太大，塞进 period_type 会让
-- DAY/WEEK 的所有查询、日历、AI 周报数据源（in(period_type, DAY, WEEK)）全部变脏。
--
-- 复用的是**编辑器与富文本落库链路**（见前端 NoteEditor 的 endpoints 注入），
-- 而不是数据表。

-- ============ notebook（笔记本） ============
CREATE TABLE notebook (
    id         INTEGER PRIMARY KEY,
    owner_id   INTEGER NOT NULL,
    name       TEXT    NOT NULL,
    sort       INTEGER NOT NULL DEFAULT 0,
    version    INTEGER NOT NULL DEFAULT 0,          -- 乐观锁（实体 @Version）
    deleted    INTEGER NOT NULL DEFAULT 0,          -- 逻辑删除
    deleted_at TEXT,
    deleted_by INTEGER,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    created_by INTEGER,
    updated_at TEXT,
    updated_by INTEGER
);

-- 左栏「我的笔记本」按 sort 排序；私密场景唯一的过滤条件就是 owner_id
CREATE INDEX idx_nb_owner ON notebook(owner_id, sort) WHERE deleted = 0;

-- ============ note_page（笔记正文） ============
CREATE TABLE note_page (
    id          INTEGER PRIMARY KEY,
    notebook_id INTEGER NOT NULL,
    -- 冗余 owner_id：跨本查询（我的全部笔记 / 全局搜索）不必 JOIN notebook 判权限
    owner_id    INTEGER NOT NULL,
    -- 可空：空时列表展示正文首行（由后端 NotePageBrief 生成，前端不做回落）
    title       TEXT,
    content     TEXT    NOT NULL,                   -- Tiptap HTML，上限 20000（Service 校验）
    sort        INTEGER NOT NULL DEFAULT 0,
    version     INTEGER NOT NULL DEFAULT 0,
    deleted     INTEGER NOT NULL DEFAULT 0,
    deleted_at  TEXT,
    deleted_by  INTEGER,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    created_by  INTEGER,
    updated_at  TEXT,
    updated_by  INTEGER
);

-- 中栏列表：按本取、按 sort 排
CREATE INDEX idx_np_book ON note_page(owner_id, notebook_id, deleted, sort);
-- 全局搜索（跨本）按 owner 过滤 + 最近更新排序
CREATE INDEX idx_np_owner_updated ON note_page(owner_id, updated_at DESC) WHERE deleted = 0;

-- 同一本内标题不重名。title 为 NULL 不参与唯一约束（多篇未命名笔记可以共存）。
CREATE UNIQUE INDEX uq_np_book_title ON note_page(owner_id, notebook_id, title)
    WHERE deleted = 0 AND title IS NOT NULL;

-- ============ note_page_attachment_ref（笔记-附件关联） ============
-- 必须独立一张表，**不能复用 note_attachment_ref**：
-- 那张表的 note_id 是外键语义，把 note_page.id 塞进去会导致
--   1) NoteQueryService.attachmentVOs 按 note 查时串到笔记附件
--   2) FileService.delete 的「是否仍被引用」判定误判
--   3) 回收站彻底删除时错误级联
CREATE TABLE note_page_attachment_ref (
    id            INTEGER PRIMARY KEY,
    page_id       INTEGER NOT NULL,
    attachment_id INTEGER NOT NULL,
    sort          INTEGER,
    UNIQUE (page_id, attachment_id)
);

CREATE INDEX idx_npar_page ON note_page_attachment_ref(page_id);
CREATE INDEX idx_npar_att  ON note_page_attachment_ref(attachment_id);
