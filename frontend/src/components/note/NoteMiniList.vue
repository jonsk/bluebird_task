<script setup lang="ts">
import { ArrowRight, Delete } from '@element-plus/icons-vue'
import { plainSummary } from '@/utils/richText'
import type { NoteBrief, NotePeriod } from '@/types/note'
import { weekRangeLabel } from '@/utils/date'

/** NoteMiniList — 右栏小列表（无分页），底部「查看全部」跳转。 */
const props = withDefaults(
  defineProps<{
    notes: NoteBrief[]
    loading?: boolean
    activeId?: number | null
    /** DAY 显示日期；WEEK 显示 `2026-11-02 ~ 2026-11-08` */
    period?: NotePeriod
    /** 空态文案；不传按 period 使用默认文案 */
    emptyText?: string
    /** 是否显示底部「查看全部」；每周页右栏分组不需要 */
    showFooter?: boolean
    /** 条目上的标签文案（如「未来」）；不传不显示 */
    tagText?: string
    /** 是否在条目右侧显示删除按钮（每日页历史列表使用） */
    showRemove?: boolean
  }>(),
  {
    loading: false,
    activeId: null,
    period: 'DAY',
    emptyText: undefined,
    showFooter: true,
    tagText: undefined,
    showRemove: false,
  },
)

/** 周记录的 logDate 就是该周周一，展示时展开成区间。 */
function noteLabel(note: NoteBrief): string {
  const date = note.logDate ?? ''
  return props.period === 'WEEK' && date ? weekRangeLabel(date) : date
}

const emit = defineEmits<{
  (e: 'open', id: number): void
  (e: 'remove', id: number): void
  (e: 'view-all'): void
}>()
</script>

<template>
  <div class="note-mini-list">
    <el-skeleton v-if="loading && !notes.length" :rows="3" animated />
    <el-empty
      v-else-if="!notes.length"
      :description="emptyText ?? (period === 'WEEK' ? '本周暂无记录' : '今日暂无日志')"
      :image-size="48"
    />
    <ul v-else class="note-mini-list__items">
      <li
        v-for="note in notes"
        :key="note.id"
        class="note-mini-list__item"
        :class="{ 'is-active': activeId != null && note.id === activeId }"
        @click="note.id != null && emit('open', note.id)"
      >
        <span class="note-mini-list__date">{{ noteLabel(note) }}</span>
        <span v-if="tagText" class="note-mini-list__tag">{{ tagText }}</span>
        <span class="note-mini-list__summary">{{ plainSummary(note.contentSummary) || (period === 'WEEK' ? '暂无内容' : '（无内容）') }}</span>
        <button
          v-if="showRemove"
          class="note-mini-list__remove"
          type="button"
          aria-label="删除日志"
          @click.stop="note.id != null && emit('remove', note.id)"
        >
          <el-icon><Delete /></el-icon>
        </button>
      </li>
    </ul>
    <div v-if="showFooter" class="note-mini-list__footer">
      <el-button text size="small" :icon="ArrowRight" @click="emit('view-all')">查看全部</el-button>
    </div>
  </div>
</template>

<style scoped>
.note-mini-list__items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.note-mini-list__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 6px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  cursor: pointer;
  font-size: 13px;
}
.note-mini-list__item:hover {
  background: var(--bg-hover);
}
.note-mini-list__item.is-active {
  background: var(--bg-active);
}
.note-mini-list__date {
  flex: 0 0 auto;
  color: var(--bb-text-muted);
}
.note-mini-list__tag {
  flex: 0 0 auto;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--bg-accent);
  color: #fff;
  font-size: 10px;
  line-height: 16px;
}
.note-mini-list__summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--bb-text-secondary);
}
.note-mini-list__remove {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--bb-text-muted);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease;
}
.note-mini-list__item:hover .note-mini-list__remove,
.note-mini-list__item.is-active .note-mini-list__remove,
.note-mini-list__remove:focus-visible {
  opacity: 1;
}
.note-mini-list__remove:hover {
  background: var(--bg-hover);
  color: var(--el-color-danger);
}
.note-mini-list__footer {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}
</style>
