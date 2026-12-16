<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { Editor } from '@tiptap/vue-3'

const props = defineProps<{
  /** 可能为 null：useEditor 首帧 / 宿主 `:key` 重建时会短暂拿不到实例。 */
  editor: Editor | null
  persistent?: boolean
}>()

const emit = defineEmits<{ (e: 'close'): void }>()

/**
 * 编辑器实例可能比本组件晚一步就绪（`useEditor` 是 shallowRef，首次渲染为 null；
 * 宿主用 `:key` 重建编辑器时也会出现「新组件先挂载、editor 后赋值」）。
 * 因此所有访问都必须判空，目录刷新改为 watch 而非 onMounted 一次性调用。
 */
const ready = computed(() => Boolean(props.editor))

const items = computed(() => props.editor?.storage?.tableOfContents?.content ?? [])

const listRef = ref<HTMLElement | null>(null)
const activeId = computed<string | null>(() => items.value.find((i) => i.isActive)?.id ?? null)

/**
 * 大纲有自己的滚动区（高度受限时内部滚动）。当前所在标题可能滚出可视区，
 * 这里只调整大纲自身的 scrollTop，不惊动正文/页面的滚动位置。
 */
watch(activeId, async (id) => {
  if (id == null) return
  await nextTick()
  const box = listRef.value
  const el = box?.querySelector<HTMLElement>('[data-outline-active="true"]') ?? null
  if (!box || !el) return
  const b = box.getBoundingClientRect()
  const r = el.getBoundingClientRect()
  if (r.top < b.top) box.scrollTop -= b.top - r.top
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom
})

// editor 就绪（或换实例）后再刷新一次目录；immediate 覆盖「挂载时已就绪」的常态。
watch(
  ready,
  (ok) => {
    props.editor?.commands.updateTableOfContents()
    void ok
  },
  { immediate: true },
)

function jump(pos: number): void {
  if (!props.editor) return
  props.editor.chain().focus().setTextSelection(pos + 1).run()
  const dom = props.editor.view.nodeDOM(pos)
  if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: 'smooth', block: 'center' })
  if (!props.persistent) emit('close')
}
</script>

<template>
  <div class="note-outline" :data-test="persistent ? 'note-outline-panel-inner' : 'note-outline'">
    <div class="note-outline__title">文档目录</div>
    <div v-if="items.length" ref="listRef" class="note-outline__list">
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="note-outline__item"
        :class="{ 'is-active': item.isActive }"
        :data-outline-active="item.isActive ? 'true' : undefined"
        :style="{ paddingLeft: `${(item.level - 1) * 12 + 10}px` }"
        @click="jump(item.pos)"
      >
        {{ item.textContent || '未命名标题' }}
      </button>
    </div>
    <div v-else class="note-outline__empty">还没有标题</div>
  </div>
</template>
