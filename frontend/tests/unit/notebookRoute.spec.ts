import { describe, it, expect } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { routes } from '@/router/routes'

/**
 * 笔记的地址形态必须与 `/weekly-notes` 一致：层级走**路径段**而不是 query。
 *
 * <p>回归背景：曾用 `/notebooks?book=381942931820544&page=381943011020800`，
 * 与 `/weekly-notes` 这种纯路径写法不统一，分享/收藏时也更容易被截断。
 */

function makeRouter() {
  return createRouter({ history: createMemoryHistory(), routes })
}

describe('路由 · 笔记地址形态', () => {
  it('/notebooks 解析为 Notebook', () => {
    const r = makeRouter()
    expect(r.resolve('/notebooks').name).toBe('Notebook')
  })

  it('/notebooks/{bookId} 解析出 bookId', () => {
    const r = makeRouter()
    const resolved = r.resolve('/notebooks/381942931820544')
    expect(resolved.name).toBe('Notebook')
    expect(resolved.params.bookId).toBe('381942931820544')
    // 可选段未命中时 Vue Router 给的是空串（不是 undefined），
    // 页面侧一律用 `raw !== ''` 判空，两种形态都能兼容
    expect(resolved.params.pageId ?? '').toBe('')
  })

  it('/notebooks/{bookId}/{pageId} 解析出两个段', () => {
    const r = makeRouter()
    const resolved = r.resolve('/notebooks/381942931820544/381943011020800')
    expect(resolved.name).toBe('Notebook')
    expect(resolved.params.bookId).toBe('381942931820544')
    expect(resolved.params.pageId).toBe('381943011020800')
  })

  it('按 name + params 反解出的地址是纯路径，不带 query', () => {
    const r = makeRouter()
    const href = r.resolve({
      name: 'Notebook',
      params: { bookId: '381942931820544', pageId: '381943011020800' },
    }).href
    expect(href).toBe('/notebooks/381942931820544/381943011020800')
    expect(href).not.toContain('?')
  })

  it('只给 bookId 时反解为一段，不带 pageId', () => {
    const r = makeRouter()
    const href = r.resolve({ name: 'Notebook', params: { bookId: '123' } }).href
    expect(href).toBe('/notebooks/123')
  })

  it('非数字段不会被吃进 bookId（避免与将来的静态子路由冲突）', () => {
    const r = makeRouter()
    // 字母段不应匹配到 :bookId(\d+)，会落到兜底路由
    expect(r.resolve('/notebooks/settings').name).not.toBe('Notebook')
  })
})
