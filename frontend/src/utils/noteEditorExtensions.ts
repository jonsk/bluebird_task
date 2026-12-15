import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Highlight from '@tiptap/extension-highlight'
import { TextStyle } from '@tiptap/extension-text-style'
import { Color } from '@tiptap/extension-color'
import TaskList from '@tiptap/extension-task-list'
import Details, { DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import Image from '@tiptap/extension-image'
import { TableKit } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import { TableOfContents } from '@tiptap/extension-table-of-contents'
import { SlashCommand } from '@/utils/slashCommand'
import { NoteAttachment } from '@/utils/noteAttachment'
import { NoteEmoji } from '@/utils/noteEmoji'
import { NoteIndent } from '@/utils/noteIndent'
import { NoteLinkClick } from '@/utils/noteLinkClick'
import { NoteTaskItem } from '@/utils/noteTaskItem'
import { NoteTypography } from '@/utils/noteTypography'

export interface NoteExtensionOptions {
  /** editor = 可编辑（带占位符）；render = 只读详情渲染。 */
  mode?: 'editor' | 'render'
  placeholder?: string
  /**
   * note = 工作日志/每周记录（全功能）；
   * weekly = AI 周报编辑器：不注册依赖 noteId 的节点（附件/图片/斜杠菜单/链接点击）；
   * notebook = 自由笔记：**保留图片与附件**（端点可注入，不绑 note 目录），
   *            但不注册 NoteLinkClick（笔记没有「引用工作日志」语义）。
   */
  variant?: 'note' | 'weekly' | 'notebook'
}

export const NOTE_PLACEHOLDER = '记录今日工作…（Ctrl+Enter 保存）'
export const WEEKLY_PLACEHOLDER = '点击「AI 生成」自动生成 AI 周工作总结，或直接手动撰写…'
export const NOTEBOOK_PLACEHOLDER = '开始记笔记…（Ctrl+Enter 立即保存）'

/**
 * 日志编辑器 / 只读渲染共用的 Tiptap 扩展集合。
 *
 * 两边必须使用同一套 schema：否则详情页会把编辑器里合法的节点（折叠块、待办、颜色）
 * 当成未知标签丢掉，同一篇日志在编辑态与详情态排版不一致。
 *
 * Slash 菜单只在编辑态启用；它必须在扩展创建期注册，不能等编辑器创建后再挂插件。
 */
export function buildNoteExtensions(options: NoteExtensionOptions = {}) {
  const mode = options.mode ?? 'editor'
  const variant = options.variant ?? 'note'
  const isWeekly = variant === 'weekly'
  const isNotebook = variant === 'notebook'
  /** 依赖「笔记资源」的节点（图片/附件）：笔记同样需要，周报不需要。 */
  const hasResources = !isWeekly
  const extensions = [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      // 不提供行内代码 / 代码块：旧数据里的 <code>、<pre> 会按普通文本解析。
      code: false,
      codeBlock: false,
      link: {
        openOnClick: mode === 'render' && !isWeekly,
        autolink: true,
        linkOnPaste: true,
      },
    }),
    Highlight.configure({ multicolor: true }),
    TextStyle,
    Color,
    TaskList,
    NoteTaskItem.configure({ nested: true }),
    Details.configure({
      persist: true,
      openClassName: 'is-open',
      renderToggleButton: ({ element, isOpen }) => {
        element.classList.add('details-toggle')
        element.textContent = ''
        element.setAttribute('aria-label', isOpen ? '收起' : '展开')
      },
    }),
    DetailsSummary,
    DetailsContent,
    ...(hasResources
      ? [
          Image.configure({
            inline: false,
            allowBase64: false,
            HTMLAttributes: { class: 'note-image' },
            // 上游 3.33 内置的尺寸拖拽：松手后把像素宽高写进节点属性，
            // 只读态由 ResizableNodeView 自动移除手柄（CSS 再兜一层）。
            resize: {
              enabled: true,
              directions: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
              minWidth: 64,
              minHeight: 64,
              alwaysPreserveAspectRatio: true,
            },
          }),
        ]
      : []),
    TableKit.configure({
      table: {
        resizable: true,
        renderWrapper: true,
        HTMLAttributes: { class: 'note-table' },
      },
    }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    NoteTypography,
    NoteIndent,
    ...(hasResources ? [NoteAttachment] : []),
    NoteEmoji,
    TableOfContents.configure({
      anchorTypes: ['heading'],
      getId: (text) => {
        const slug = text
          .trim()
          .toLowerCase()
          .replace(/\s+/g, '-')
          .replace(/[^\w\u4e00-\u9fa5-]/g, '')
        return slug ? `toc-${slug}` : 'toc-heading'
      },
    }),
  ]

  if (mode === 'editor') {
    const defaultPlaceholder = isWeekly
      ? WEEKLY_PLACEHOLDER
      : isNotebook
        ? NOTEBOOK_PLACEHOLDER
        : NOTE_PLACEHOLDER
    return [
      ...extensions,
      // 笔记保留斜杠命令（标题/待办很方便），只有周报不需要；
      // 链接点击跳转是「引用工作日志」语义，周报与笔记都不注册。
      ...(isWeekly ? [] : [SlashCommand]),
      ...(isWeekly || isNotebook ? [] : [NoteLinkClick]),
      Placeholder.configure({
        placeholder: options.placeholder ?? defaultPlaceholder,
      }),
    ]
  }

  return extensions
}

