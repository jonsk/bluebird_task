import { defineStore } from 'pinia'
import { ref } from 'vue'
import { listNotebooks } from '@/api/notebook'
import type { NotebookVO } from '@/types/notebook'

/**
 * 自由笔记的笔记本列表缓存。
 *
 * <p>刻意**不放进 note store**：笔记是独立模块，塞进 note store 会让
 * 工作日志的缓存淘汰逻辑（按 scope 分桶）误伤笔记本数据。
 *
 * <p>笔记正文列表不在这里缓存——它随「当前选中的本」高频变化，
 * 由页面本地状态持有更简单，也不会跨路由串数据。
 */
export const useNotebookStore = defineStore('notebook', () => {
  const notebooks = ref<NotebookVO[]>([])
  const loading = ref(false)
  const error = ref<Error | null>(null)
  /** 已成功加载过一次（用于区分「首屏骨架」与「真的没有笔记本」）。 */
  const loaded = ref(false)

  /**
   * 左侧导航当前选中的笔记本。
   *
   * <p>地址固定为 `/notebooks` 不带 ID，因此「选中哪一本」这一状态没有 URL 可放，
   * 只能放在 store 里由导航栏与笔记页共享：导航栏点选时写入，笔记页 watch 后切本。
   */
  const activeBookId = ref<number | null>(null)

  function setActiveBook(id: number | null): void {
    activeBookId.value = id
  }

  async function refresh(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      notebooks.value = await listNotebooks()
      loaded.value = true
    } catch (e) {
      error.value = e as Error
    } finally {
      loading.value = false
    }
  }

  /** 新建/重命名/删除后同步左栏计数，不必整表重拉。 */
  function upsertLocal(book: NotebookVO): void {
    const i = notebooks.value.findIndex((b) => b.id === book.id)
    if (i >= 0) notebooks.value[i] = book
    else notebooks.value.push(book)
  }

  function removeLocal(id: number): void {
    notebooks.value = notebooks.value.filter((b) => b.id !== id)
  }

  /** 笔记增删后改计数（避免为看一眼数字就重拉整个列表）。 */
  function bumpCount(id: number, delta: number): void {
    const book = notebooks.value.find((b) => b.id === id)
    if (book) book.pageCount = Math.max(0, book.pageCount + delta)
  }

  return {
    notebooks,
    loading,
    error,
    loaded,
    activeBookId,
    setActiveBook,
    refresh,
    upsertLocal,
    removeLocal,
    bumpCount,
  }
})
