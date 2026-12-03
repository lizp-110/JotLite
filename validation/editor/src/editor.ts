import { Editor, type JSONContent } from '@tiptap/core'
import { editorExtensions, restoreEditorDocument } from '../../../src/rich-editor'

export { editorExtensions, restoreEditorDocument }

export const draftKey = 'jotlite.a04.editor.v1'
export const starterContent: JSONContent = {
  type: 'doc',
  content: [{
    type: 'paragraph',
    content: [{ type: 'text', text: '在这里输入中文，或在新行输入 Markdown 快捷格式。' }],
  }],
}

export function readDraft(): JSONContent | undefined {
  const stored = localStorage.getItem(draftKey)
  if (!stored) return
  const draft = JSON.parse(stored)
  if (draft?.version !== 1 || draft.content?.type !== 'doc' || !Array.isArray(draft.content.content)) {
    throw new Error('保存的编辑器草稿格式无效')
  }
  return draft.content
}

const imageUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a52QAAAAASUVORK5CYII='

const sample: JSONContent = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '验证示例' }] },
    { type: 'paragraph', content: [
      { type: 'text', text: '中文加粗', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' 与 ' },
      { type: 'text', text: '链接', marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }] },
      { type: 'text', text: '，行内公式 ' },
      { type: 'inlineMath', attrs: { latex: 'x^2' } },
    ] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '引用' }] }] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '已完成' }] }] }] },
    { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'const answer = 42' }] },
    { type: 'image', attrs: { src: imageUrl, alt: '本地验证图片' } },
    { type: 'blockMath', attrs: { latex: '\\frac{1}{2}' } },
  ],
}

function nodesOf(node: JSONContent): JSONContent[] {
  return [node, ...(node.content ?? []).flatMap(nodesOf)]
}

export interface ProbeResult {
  label: string
  passed: boolean
}

export function runEditorProbe(): ProbeResult[] {
  const probe = new Editor({
    element: document.createElement('div'),
    extensions: editorExtensions(),
    content: sample,
    enableContentCheck: true,
  })
  try {
    const saved = JSON.stringify(probe.getJSON())
    const restored = restoreEditorDocument(probe, JSON.parse(saved))
    const jsonPass = restored && saved === JSON.stringify(probe.getJSON())

    const markdown = probe.getMarkdown()
    probe.commands.setContent(markdown, { contentType: 'markdown', errorOnInvalidContent: true })
    const roundTrip = nodesOf(probe.getJSON())
    const has = (type: string) => roundTrip.some(node => node.type === type)
    const hasAttr = (type: string, attr: string, value: unknown) => roundTrip.some(
      node => node.type === type && node.attrs?.[attr] === value,
    )
    return [
      { label: 'JSON 保存和重载', passed: jsonPass },
      { label: 'Markdown 保留标题、加粗、链接与引用', passed:
        hasAttr('heading', 'level', 2) && has('blockquote') &&
        roundTrip.some(node => node.text === '中文加粗' && node.marks?.some(mark => mark.type === 'bold')) &&
        roundTrip.some(node => node.marks?.some(mark => mark.type === 'link' && mark.attrs?.href === 'https://example.com/')) },
      { label: 'Markdown 保留勾选状态和代码语言', passed:
        hasAttr('taskItem', 'checked', true) && hasAttr('codeBlock', 'language', 'js') },
      { label: 'Markdown 保留本地图片地址', passed: hasAttr('image', 'src', imageUrl) },
      { label: 'Markdown 保留行内和块公式', passed:
        hasAttr('inlineMath', 'latex', 'x^2') && hasAttr('blockMath', 'latex', '\\frac{1}{2}') },
    ]
  } finally {
    probe.destroy()
  }
}
