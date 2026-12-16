import { describe, it, expect } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { routes } from '@/router/routes'

/**
 * 笔记的地址形态：**只到栏目级**，不带任何 ID。
 *
 * <p>回归背景：曾用 `/notebooks?book=381942931820544&page=381943011020800`，
 * 后改为路径段 `/notebooks/381942931820544/381943011020800`，
 * 但用户反馈这两种都会在地址里露出雪花 ID 那种长串数字。
 * 现在固定为 `/notebooks`，与 `/notes`、`/weekly-notes` 完全一致。
 */

function makeRouter() {
  return createRouter({ history: createMemoryHistory(), routes })
}

describe('路由 · 笔记地址只到栏目级', () => {
  it('/notebooks 解析为 Notebook', () => {
    expect(makeRouter().resolve('/notebooks').name).toBe('Notebook')
  })

  it('按 name 反解出的地址是 /notebooks，不含 ID 也不含 query', () => {
    const href = makeRouter().resolve({ name: 'Notebook' }).href
    expect(href).toBe('/notebooks')
    expect(href).not.toContain('?')
  })

  it('不再接收 bookId / pageId 路径段（防止地址又长出数字）', () => {
    // 带数字段的路径不应再命中 Notebook
    expect(makeRouter().resolve('/notebooks/381942931820544').name).not.toBe('Notebook')
    expect(
      makeRouter().resolve('/notebooks/381942931820544/381943011020800').name,
    ).not.toBe('Notebook')
  })

  it('额外传入的 params 不会出现在地址里', () => {
    const href = makeRouter().resolve({
      name: 'Notebook',
      params: { bookId: '123', pageId: '456' },
    } as never).href
    expect(href).toBe('/notebooks')
    expect(href).not.toContain('123')
  })

  it('与日志页风格一致：都是单段栏目地址', () => {
    const r = makeRouter()
    expect(r.resolve('/notes').name).toBe('NoteHome')
    expect(r.resolve('/weekly-notes').name).toBe('WeeklyNoteHome')
    expect(r.resolve('/notebooks').name).toBe('Notebook')
  })
})
