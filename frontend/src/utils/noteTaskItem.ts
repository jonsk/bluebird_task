import TaskItem from '@tiptap/extension-task-item'
import { wrappingInputRule } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import type { EditorView } from '@tiptap/pm/view'

const TASK_ITEM_NAME = 'taskItem'
const TASK_LIST_NAME = 'taskList'
const TASK_ITEM_INPUT_REGEX = /^\s*(\[([( |x])?\])\s$/
const TASK_TIME_CLASS = 'note-task-time'
const TASK_UPDATE_META = 'noteTaskItemTimestamp'

/** 待办项时间的展示格式：2026-11-16 18:30（浏览器本地时区）。 */
export function formatTaskTime(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function taskTimeAttrs(date = new Date()) {
  return {
    at: date.toISOString(),
    label: formatTaskTime(date),
  }
}

/** 新建待办时创建时间和更新时间相同；机器可读 ISO 供后续排序，label 供展示。 */
export function createTaskCreatedAtAttrs(date = new Date()) {
  const { at, label } = taskTimeAttrs(date)
  return {
    createdAt: at,
    createdAtLabel: label,
    updatedAt: at,
    updatedAtLabel: label,
  }
}

function createTaskUpdatedAtAttrs(date = new Date()) {
  const { at, label } = taskTimeAttrs(date)
  return {
    updatedAt: at,
    updatedAtLabel: label,
  }
}

function isoToTaskLabel(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    return ''
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : formatTaskTime(date)
}

function taskCreatedLabel(attrs: Record<string, unknown>): string {
  return (
    (typeof attrs.createdAtLabel === 'string' && attrs.createdAtLabel) ||
    isoToTaskLabel(attrs.createdAt)
  )
}

function taskUpdatedLabel(attrs: Record<string, unknown>): string {
  return (
    (typeof attrs.updatedAtLabel === 'string' && attrs.updatedAtLabel) ||
    isoToTaskLabel(attrs.updatedAt)
  )
}

function taskDisplayLabel(attrs: Record<string, unknown>): string {
  return taskUpdatedLabel(attrs) || taskCreatedLabel(attrs)
}

function taskCreatedTitle(attrs: Record<string, unknown>): string {
  const created = taskCreatedLabel(attrs)
  return created ? `创建于 ${created}` : '创建时间未知'
}

function taskContent(node: ProseMirrorNode): unknown[] {
  const content: unknown[] = []
  node.forEach((child) => {
    // 子待办属于父项的结构，不属于父项自身内容：子项变化不应刷新父项时间。
    if (child.type.name !== TASK_LIST_NAME) {
      content.push(child.toJSON())
    }
  })
  return content
}

function taskContentSignature(node: ProseMirrorNode): string {
  return JSON.stringify(taskContent(node))
}

function taskOwnSignature(node: ProseMirrorNode): string {
  return JSON.stringify([Boolean(node.attrs.checked), taskContent(node)])
}

function sameTaskIdentity(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  // 用创建时间做稳定身份；历史待办没有创建时间时只能依赖位置比较。
  return !before.attrs.createdAt || before.attrs.createdAt === after.attrs.createdAt
}

function syncTaskTimeElement(element: HTMLElement, node: ProseMirrorNode): void {
  const label = taskDisplayLabel(node.attrs)
  if (!label) {
    element.hidden = true
    element.textContent = ''
    delete element.dataset.createdTitle
    element.removeAttribute('aria-label')
    return
  }

  const created = taskCreatedTitle(node.attrs)
  element.hidden = false
  element.textContent = label
  // 原生 title 的位置由浏览器决定；这里交给 CSS 在上方绘制提示。
  element.dataset.createdTitle = created
  element.setAttribute('aria-label', `${label}，${created}`)
}

function isDragging(view: EditorView): boolean {
  return Boolean((view as unknown as { dragging?: unknown }).dragging)
}

function stampMissingTaskItems(tr: Transaction, from: number, to: number): void {
  tr.doc.descendants((node: ProseMirrorNode, pos: number) => {
    if (node.type.name !== TASK_ITEM_NAME || node.attrs.createdAt) {
      return
    }

    const end = pos + node.nodeSize
    if (end <= from || pos >= to) {
      return
    }

    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      ...createTaskCreatedAtAttrs(),
    })
  })
}

function countTaskItems(doc: ProseMirrorNode): number {
  let count = 0
  doc.descendants((node) => {
    if (node.type.name === TASK_ITEM_NAME) {
      count += 1
    }
  })
  return count
}

function stampTaskItemAtSelection(tr: Transaction): boolean {
  const { $from } = tr.selection

  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth)
    if (node.type.name !== TASK_ITEM_NAME) {
      continue
    }

    if (!node.attrs.createdAt) {
      tr.setNodeMarkup($from.before(depth), undefined, {
        ...node.attrs,
        ...createTaskCreatedAtAttrs(),
      })
    }
    return true
  }

  return false
}

function selectedBlockRange(state: EditorState): { from: number; to: number } {
  const { $from, $to } = state.selection
  const from = $from.depth > 0 ? $from.before($from.depth) : $from.pos
  const to = $to.depth > 0 ? $to.after($to.depth) : $to.pos
  return { from, to }
}

function mapFragment(fragment: Fragment): Fragment {
  const children: ProseMirrorNode[] = []

  fragment.forEach((node) => {
    if (node.isText) {
      children.push(node)
      return
    }

    const attrs =
      node.type.name === TASK_ITEM_NAME
        ? { ...node.attrs, ...createTaskCreatedAtAttrs() }
        : node.attrs

    children.push(node.type.create(attrs, mapFragment(node.content), node.marks))
  })

  return Fragment.fromArray(children)
}

/**
 * 粘贴时把待办项视为新条目：剥掉原创建/更新时间并统一写入粘贴时刻。
 * 内部拖拽不经过这里（transformPasted 会检查 view.dragging），因此移动待办项保留原时间。
 */
function resetTaskItemTimestampsInSlice(slice: Slice): Slice {
  return new Slice(mapFragment(slice.content), slice.openStart, slice.openEnd)
}

/**
 * 待办项扩展：创建/更新时间戳 + NodeView 覆盖。
 *
 * 创建时间只在“新建”时写入：工具栏/斜杠命令切换待办清单、输入 `[ ] `、在待办项里回车、
 * 粘贴。更新时间在正文或勾选状态真正变化时刷新；拖动、光标移动、历史回显不刷新。
 * 历史待办没有 createdAt 属性时保持原样，不补造创建时间。
 */
export const NoteTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...(this.parent?.() ?? {}),
      createdAt: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-created-at') || null,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.createdAt ? { 'data-created-at': attributes.createdAt } : {},
      },
      createdAtLabel: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-created-at-label') || null,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.createdAt && attributes.createdAtLabel
            ? { 'data-created-at-label': attributes.createdAtLabel }
            : {},
      },
      updatedAt: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-updated-at') || null,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.updatedAt ? { 'data-updated-at': attributes.updatedAt } : {},
      },
      updatedAtLabel: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute('data-updated-at-label') || null,
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.updatedAt && attributes.updatedAtLabel
            ? { 'data-updated-at-label': attributes.updatedAtLabel }
            : {},
      },
    }
  },

  addCommands() {
    return {
      ...(this.parent?.() ?? {}),
      toggleTaskList:
        () =>
        ({ commands, state, tr }) => {
          const { from, to } = selectedBlockRange(state)
          const applied = commands.toggleList(this.name, this.options.taskListTypeName)
          if (!applied) {
            return false
          }

          stampMissingTaskItems(tr, tr.mapping.map(from, -1), tr.mapping.map(to, 1))
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      ...(this.parent?.() ?? {}),
      Enter: () => {
        const beforeCount = countTaskItems(this.editor.state.doc)
        return this.editor
          .chain()
          .splitListItem(this.name)
          .command(({ tr }) => {
            // splitListItem 在空项末尾等场景会失败；只有真的多出一项才写入时间。
            if (countTaskItems(tr.doc) > beforeCount) {
              stampTaskItemAtSelection(tr)
            }
            return true
          })
          .run()
      },
    }
  },

  addInputRules() {
    return [
      wrappingInputRule({
        find: TASK_ITEM_INPUT_REGEX,
        type: this.type,
        getAttributes: (match: RegExpMatchArray) => ({
          checked: match[match.length - 1] === 'x',
          ...createTaskCreatedAtAttrs(),
        }),
      }),
    ]
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          transformPasted: (slice, view: EditorView) => {
            // 内部拖拽移动保留原时间；只有粘贴/外部拖入才重置。
            if (isDragging(view)) {
              return slice
            }
            return resetTaskItemTimestampsInSlice(slice)
          },
        },
        appendTransaction: (transactions, oldState, newState) => {
          // 只读渲染器、纯光标移动、内容回显都不算待办更新。
          if (!this.editor.isEditable || !transactions.some((tr) => tr.docChanged)) {
            return null
          }
          if (
            transactions.some(
              (tr) => tr.getMeta(TASK_UPDATE_META) || tr.getMeta('preventUpdate'),
            )
          ) {
            return null
          }
          if (isDragging(this.editor.view)) {
            return null
          }

          const mapping = new Mapping()
          transactions.forEach((tr) => mapping.appendMapping(tr.mapping))

          const tr = newState.tr
          const nextUpdatedAt = createTaskUpdatedAtAttrs()
          let changed = false

          oldState.doc.descendants((node, pos) => {
            if (node.type.name !== TASK_ITEM_NAME) {
              return
            }

            const mapped = mapping.mapResult(pos, 1)
            // 勾选会以“替换节点”的形式提交，mapResult 会标记旧节点 deleted；
            // 此时回到原位置找同内容、仅勾选状态变化的节点。
            const candidates = mapped.deleted
              ? Array.from(new Set([pos, mapped.pos]))
              : [mapped.pos]

            for (const candidate of candidates) {
              const nextNode = newState.doc.nodeAt(candidate)
              if (!nextNode || nextNode.type.name !== TASK_ITEM_NAME) {
                continue
              }
              // 拖动/缩进会让位置对到别的待办，创建时间不同时不要误伤。
              if (!sameTaskIdentity(node, nextNode)) {
                continue
              }
              if (
                mapped.deleted &&
                taskContentSignature(node) !== taskContentSignature(nextNode)
              ) {
                continue
              }
              if (taskOwnSignature(node) === taskOwnSignature(nextNode)) {
                continue
              }
              // 分钟级展示：同一分钟内的连续输入不再反复改文档。
              if (
                nextNode.attrs.updatedAt &&
                nextNode.attrs.updatedAtLabel === nextUpdatedAt.updatedAtLabel
              ) {
                continue
              }

              tr.setNodeMarkup(candidate, undefined, {
                ...nextNode.attrs,
                ...nextUpdatedAt,
              })
              changed = true
              break
            }
          })

          if (!changed) {
            return null
          }
          // 时间戳是随内容派生的，不单独占一个撤销步骤。
          tr.setMeta(TASK_UPDATE_META, true)
          tr.setMeta('addToHistory', false)
          return tr
        },
      }),
    ]
  },

  /**
   * 待办项 NodeView 覆盖：不保留无障碍隐藏 span，并在正文 DOM 外补充时间元素。
   *
   * Tiptap 3.33 的 TaskItem NodeView 每次 update 都会执行
   * `checkboxStyler.textContent = label`。这不是单纯改文本——它在编辑器 DOM 内部
   * 先删掉旧的文本节点再插入新的，Chromium 在该结构变更后恢复选区会退回一格。
   * 组合输入（中文标点，如「。」）上屏时最明显，表现为打完标点光标左移一格，
   * 连续出现会累积成落后 2、4、6 格。普通段落与有序/无序列表没有这段代码，故不受影响。
   *
   * 这里在 NodeView 创建、dom 尚未插入文档的阶段摘掉 span：此时 ProseMirror 的
   * DOMObserver 观察不到该变更，不会触发重绘（在文档内直接删除会被重绘还原，
   * 甚至因反复增删卡死）。无障碍名称由 checkbox 自身的 aria-label 提供，
   * 上游的 updateA11Y 仍在维护它，屏幕阅读器不受影响。
   *
   * 时间元素必须放在 contentDOM 外，并让 NodeView 忽略它自身的 mutation，
   * 否则时间文本/提示更新会干扰正文选区和中文组合输入。
   */
  addNodeView() {
    const parentFactory = this.parent?.()
    if (!parentFactory) {
      return null
    }

    return (props) => {
      const nodeView = parentFactory(props)
      const dom = nodeView.dom
      if (!(dom instanceof HTMLElement)) {
        return nodeView
      }

      dom.querySelector('label > span')?.remove()

      const time = document.createElement('span')
      time.className = TASK_TIME_CLASS
      time.contentEditable = 'false'
      dom.append(time)
      syncTaskTimeElement(time, props.node)

      const parentUpdate = nodeView.update?.bind(nodeView)
      const parentIgnoreMutation = nodeView.ignoreMutation?.bind(nodeView)

      return {
        ...nodeView,
        update: (updatedNode, decorations, innerDecorations) => {
          if (parentUpdate && parentUpdate(updatedNode, decorations, innerDecorations) === false) {
            return false
          }
          syncTaskTimeElement(time, updatedNode)
          return true
        },
        ignoreMutation: (mutation) => {
          if (time.contains(mutation.target)) {
            return true
          }
          return parentIgnoreMutation ? parentIgnoreMutation(mutation) : false
        },
      }
    }
  },
})
