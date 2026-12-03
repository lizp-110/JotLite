import { Extension, isValidCSSStyleValue, type Editor, type JSONContent } from '@tiptap/core'
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import { FindAndReplace } from '@tiptap/extension-find-and-replace'
import { Highlight } from '@tiptap/extension-highlight'
import { Image } from '@tiptap/extension-image'
import { InvisibleCharacters } from '@tiptap/extension-invisible-characters'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Mathematics } from '@tiptap/extension-mathematics'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { Markdown, MarkdownManager } from '@tiptap/markdown'
import { StarterKit } from '@tiptap/starter-kit'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import plaintext from 'highlight.js/lib/languages/plaintext'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import { createLowlight } from 'lowlight'
import { tableActions, type FormatId, type FormatValue, type InsertType } from './format-tools'

export interface NoteBody {
  body: string
  bodyDocument?: JSONContent
}

const lowlight = createLowlight({ bash, css, java, javascript, json, plaintext, python, sql, typescript, xml })
const paragraphTypes = ['paragraph', 'heading']
const paragraphLineHeight = Extension.create({
  name: 'paragraphLineHeight',
  addGlobalAttributes() {
    return [{
      types: paragraphTypes,
      attributes: {
        lineHeight: {
          default: null,
          parseHTML: element => element.style.lineHeight || null,
          renderHTML: attributes => isValidCSSStyleValue(attributes.lineHeight)
            ? { style: `line-height: ${attributes.lineHeight}` }
            : {},
        },
      },
    }]
  },
})

export function editorExtensions() {
  return [
    StarterKit.configure({ codeBlock: false, heading: { levels: [1, 2, 3] }, link: { openOnClick: false } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Image.configure({ allowBase64: true }),
    Mathematics.configure({ katexOptions: { throwOnError: false, trust: false } }),
    CodeBlockLowlight.configure({ lowlight }),
    TextStyle, Color, FontFamily, FontSize,
    paragraphLineHeight,
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: paragraphTypes }),
    Subscript, Superscript,
    TableKit.configure({ table: { resizable: true, renderWrapper: true } }),
    Details.configure({
      persist: true,
      openWithoutDelay: true,
      renderToggleButton: ({ element, isOpen }) => {
        element.setAttribute('aria-expanded', String(isOpen))
        element.setAttribute('aria-label', isOpen ? '收起段落' : '展开段落')
      },
    }),
    DetailsSummary, DetailsContent,
    FindAndReplace.configure({ injectCSS: false }),
    InvisibleCharacters.configure({ visible: false }),
    Markdown,
  ]
}

let exportMarkdownManager: MarkdownManager | undefined

export function noteBodyMarkdown(note: NoteBody) {
  if (!note.bodyDocument) return note.body
  exportMarkdownManager ??= new MarkdownManager({ extensions: editorExtensions() })
  return exportMarkdownManager.serialize(note.bodyDocument)
}

export function restoreEditorDocument(
  editor: Editor,
  content: JSONContent | string,
  options: { emitUpdate?: boolean; contentType?: 'json' | 'markdown' } = {},
) {
  return editor.chain()
    .setMeta('skipTrailingNode', true)
    .setContent(content, { errorOnInvalidContent: true, ...options })
    .run()
}

export function applyEditorFormat(editor: Editor, id: FormatId, value?: FormatValue): boolean {
  if (!editor.isEditable) return false
  const action = editor.chain().focus()
  if (id === 'table') {
    if (typeof value === 'object') return action.insertTable(value).run()
    const operation = tableActions.find(([, command]) => command === value)
    return operation ? action[operation[1]]().run() : false
  }
  const text = typeof value === 'string' ? value : ''
  switch (id) {
    case 'headings': {
      const level = ({ h1: 1, h2: 2, h3: 3 } as const)[text as 'h1' | 'h2' | 'h3']
      return action.command(({ tr, state, commands }) => {
        const target = level ? state.schema.nodes.heading : state.schema.nodes.paragraph
        let converted = false
        tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, pos) => {
          if (!paragraphTypes.includes(node.type.name)) return
          tr.setBlockType(pos, pos + 1, target, { ...node.attrs, level })
          converted = true
        })
        return converted || (level ? commands.setHeading({ level }) : commands.setParagraph())
      }).run()
    }
    case 'bold': return action.toggleBold().run()
    case 'italic': return action.toggleItalic().run()
    case 'underline': return action.toggleUnderline().run()
    case 'strike': return action.toggleStrike().run()
    case 'undo': return action.undo().run()
    case 'redo': return action.redo().run()
    case 'bullet': return action.toggleBulletList().run()
    case 'ordered': return action.toggleOrderedList().run()
    case 'task': return action.toggleTaskList().run()
    case 'indent': return action.sinkListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem').run()
    case 'outdent': return action.liftListItem(editor.isActive('taskItem') ? 'taskItem' : 'listItem').run()
    case 'color': return (text ? action.setColor(text) : action.unsetColor()).run()
    case 'highlight': return (text ? action.setHighlight({ color: text }) : action.unsetHighlight()).run()
    case 'align': return (text === 'left' ? action.unsetTextAlign() : action.setTextAlign(text)).run()
    case 'typography': {
      const [kind, style] = text.split(':', 2)
      if (kind === 'font') return (style ? action.setFontFamily(style) : action.unsetFontFamily()).run()
      if (kind === 'size') return (style ? action.setFontSize(style) : action.unsetFontSize()).run()
      if (kind === 'line') {
        const attributes = { lineHeight: style || null }
        return action.updateAttributes('paragraph', attributes).updateAttributes('heading', attributes).run()
      }
      return false
    }
    case 'superscript': return action.toggleSuperscript().run()
    case 'subscript': return action.toggleSubscript().run()
    case 'quote': return action.toggleBlockquote().run()
    case 'code': return action.toggleCode().run()
    case 'codeBlock': {
      if (editor.isActive('codeBlock')) {
        return action.updateAttributes('codeBlock', { language: text === 'auto' ? null : text }).run()
      }
      return action.setCodeBlock(text === 'auto' ? undefined : { language: text }).run()
    }
    case 'rule': return action.setHorizontalRule().run()
    case 'emoji': return action.insertContent({ type: 'text', text }).run()
    case 'details': return (editor.isActive('details') ? action.unsetDetails() : action.setDetails()).run()
    case 'invisible': return action.toggleInvisibleCharacters().run()
    default: return false
  }
}

export function insertEditorContent(editor: Editor, kind: InsertType, value: string, blockMath = false) {
  const action = editor.chain().focus()
  if (kind === 'math') {
    return blockMath
      ? action.insertBlockMath({ latex: value }).run()
      : action.insertInlineMath({ latex: value }).run()
  }
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('请输入 HTTP 或 HTTPS 地址')
  if (kind === 'image') return action.setImage({ src: url.href }).run()
  if (editor.state.selection.empty) {
    return action.insertContent({ type: 'text', text: url.href, marks: [{ type: 'link', attrs: { href: url.href } }] }).run()
  }
  return action.setLink({ href: url.href }).run()
}
