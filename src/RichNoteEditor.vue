<script setup lang="ts">
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { BubbleMenu } from '@tiptap/vue-3/menus'
import { DragHandle } from '@tiptap/extension-drag-handle-vue-3'
import type { Editor, EditorEvents } from '@tiptap/core'
import { computed, nextTick, ref, toRaw, useTemplateRef, watch } from 'vue'
import 'katex/dist/katex.min.css'
import NoteFindBar from './NoteFindBar.vue'
import UiIcon from './UiIcon.vue'
import { type FormatId, type FormatValue, type InsertType, type tableActions } from './format-tools'
import {
  applyEditorFormat, editorExtensions, insertEditorContent, restoreEditorDocument, type NoteBody,
} from './rich-editor'

const props = defineProps<NoteBody & { noteId: string; editable: boolean }>()
const emit = defineEmits<{
  change: [noteId: string, content: NoteBody]
  error: []
  notice: [message: string]
}>()

let lastDocument: NoteBody['bodyDocument']
const contentError = ref(false)
const findOpen = ref(false)
const outlineOpen = ref(false)
const wordCountOpen = ref(false)
const dragEnabled = ref(false)
const findBar = useTemplateRef('findBar')
const imagePicker = useTemplateRef('imagePicker')
const formats = {
  bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strike', headings: 'heading',
  bullet: 'bulletList', ordered: 'orderedList', task: 'taskList', quote: 'blockquote',
  table: 'table', link: 'link', code: 'code', codeBlock: 'codeBlock', details: 'details',
  highlight: 'highlight', subscript: 'subscript', superscript: 'superscript',
}
const bubbleTools = [
  ['bold', '粗体'], ['italic', '斜体'], ['underline', '下划线'], ['strike', '删除线'],
] as const
const imageMimeTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

const editorAttributes = (editable: boolean) => ({
  class: 'rich-note-content',
  role: 'textbox',
  'aria-label': '笔记正文',
  'aria-multiline': 'true',
  'aria-readonly': String(!editable),
  spellcheck: 'false',
})
const editor = useEditor({
  extensions: editorExtensions(),
  content: props.bodyDocument ?? props.body,
  contentType: props.bodyDocument ? 'json' : 'markdown',
  editable: props.editable,
  enableContentCheck: true,
  editorProps: {
    attributes: editorAttributes(props.editable),
    handlePaste(view, event) {
      const clipboard = event.clipboardData
      if (!view.editable || !clipboard?.files.length || clipboard.getData('text/html') || clipboard.getData('text/plain')) {
        return false
      }
      const files = Array.from(clipboard.files)
      void insertImages(files)
      return true
    },
    handleDrop(view, event, _slice, moved) {
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (!view.editable || moved || !files.length) return false
      const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      void insertImages(files, position)
      return true
    },
  },
  onContentError({ editor }) {
    contentError.value = true
    editor.setOptions({
      editable: false, editorProps: { ...editor.options.editorProps, attributes: editorAttributes(false) },
    })
    emit('error')
  },
  onUpdate({ editor }) {
    if (!props.editable || contentError.value) return
    lastDocument = editor.getJSON()
    emit('change', props.noteId, {
      body: editor.getText({ blockSeparator: '\n' }),
      bodyDocument: lastDocument,
    })
  },
})

watch([() => props.editable, contentError], ([editable, invalid]) => {
  const writable = editable && !invalid
  const active = editor.value
  active?.setOptions({
    editable: writable, editorProps: { ...active.options.editorProps, attributes: editorAttributes(writable) },
  })
})

watch(() => [props.bodyDocument, props.body] as const, ([document, body]) => {
  if (document && toRaw(document) === lastDocument) return
  if (!editor.value) return
  try {
    contentError.value = !restoreEditorDocument(editor.value, document ?? body, {
      emitUpdate: false,
      contentType: document ? 'json' : 'markdown',
    })
  } catch {
    contentError.value = true
  }
  if (contentError.value) emit('error')
})

const outline = computed(() => {
  const headings: Array<{ label: string; level: number; position: number }> = []
  if (!outlineOpen.value) return headings
  editor.value?.state.doc.descendants((node, position) => {
    if (node.type.name === 'heading' && node.textContent.trim()) {
      headings.push({ label: node.textContent, level: node.attrs.level, position })
    }
  })
  return headings
})
const wordCount = computed(() => {
  if (!wordCountOpen.value) return ''
  const value = editor.value?.getText({ blockSeparator: '\n' }) ?? ''
  const characters = [...value.replace(/\s/gu, '')].length
  const words = [...segmenter.segment(value)].filter(item => item.isWordLike).length
  return `${characters} 字符 · ${words} 词`
})

function jumpToHeading(position: number) {
  const element = editor.value?.view.nodeDOM(position)
  if (!(element instanceof HTMLElement)) return
  let section = element.parentElement?.closest<HTMLElement>('[data-type="details"]')
  while (section) {
    if (!section.classList.contains('is-open')) section.querySelector<HTMLButtonElement>(':scope > button')?.click()
    section = section.parentElement?.closest<HTMLElement>('[data-type="details"]')
  }
  element.scrollIntoView({ block: 'center' })
  if (editor.value?.isEditable) editor.value.commands.focus(position + 1, { scrollIntoView: false })
}

function apply(id: FormatId, value?: FormatValue) {
  const active = editor.value
  if (!active?.isEditable) return false
  switch (id) {
    case 'find': void openFind(false); return true
    case 'outline': outlineOpen.value = !outlineOpen.value; return true
    case 'wordCount': wordCountOpen.value = !wordCountOpen.value; return true
    case 'drag': dragEnabled.value = !dragEnabled.value; return true
    case 'image': imagePicker.value?.click(); return true
    default: return applyEditorFormat(active, id, value)
  }
}

function pressed(id: FormatId) {
  const active = editor.value
  if (!active) return undefined
  void active.state
  switch (id) {
    case 'find': return findOpen.value
    case 'outline': return outlineOpen.value
    case 'wordCount': return wordCountOpen.value
    case 'drag': return dragEnabled.value
    case 'invisible': return active.storage.invisibleCharacters.visibility()
    case 'color': return Boolean(active.getAttributes('textStyle').color)
    default: return id in formats ? active.isActive(formats[id as keyof typeof formats]) : undefined
  }
}

function canUseTableAction(action: typeof tableActions[number][1]) {
  const active = editor.value
  return Boolean(active?.isEditable && active.can()[action]())
}

async function openFind(replaceMode: boolean) {
  if (!editor.value || contentError.value) return
  const selected = selectionText()
  findOpen.value = true
  await nextTick()
  findBar.value?.open(replaceMode, selected)
}

function closeFind() {
  editor.value?.chain().clearSearch().setCaseSensitive(false).setWholeWord(false)
    .setUseRegex(false).setReplaceTerm('').run()
  findOpen.value = false
  editor.value?.commands.focus()
}

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.onabort = () => reject(new Error('读取已取消'))
    reader.readAsDataURL(file)
  })
}

async function insertImages(files: File[], position?: number) {
  const active = editor.value
  if (!active?.isEditable) return
  const supported = files.filter(file => imageMimeTypes.includes(file.type) && file.size <= 1024 * 1024)
  if (supported.length < files.length) emit('notice', '仅支持不超过 1 MiB 的 PNG、JPEG、WebP 或 GIF 图片')
  if (!supported.length) return

  let { from, to } = active.state.selection
  if (position !== undefined) from = to = position
  const trackPosition = ({ transaction }: EditorEvents['transaction']) => {
    from = transaction.mapping.map(from, 1)
    to = Math.max(from, transaction.mapping.map(to, -1))
  }
  active.on('transaction', trackPosition)
  try {
    const images = await Promise.all(supported.map(async file => ({
      type: 'image',
      attrs: { src: await readImage(file), alt: file.name },
    })))
    if (active.isDestroyed || !active.isEditable || !props.editable || contentError.value) return
    if (!active.chain().focus().insertContentAt({ from, to }, images, { errorOnInvalidContent: true }).run()) {
      emit('notice', '当前选区无法插入图片')
    }
  } catch {
    emit('notice', '无法读取或插入图片')
  } finally {
    active.off('transaction', trackPosition)
  }
}

function onImageSelected(event: Event) {
  const input = event.target as HTMLInputElement
  void insertImages(Array.from(input.files ?? []))
  input.value = ''
}

function insert(kind: InsertType, value: string, blockMath: boolean) {
  return editor.value?.isEditable ? insertEditorContent(editor.value, kind, value, blockMath) : false
}

function selectionText() {
  const active = editor.value
  if (!active) return ''
  const { from, to } = active.state.selection
  return active.state.doc.textBetween(from, to, ' ')
}

defineExpose({
  apply,
  insert,
  openFind,
  pressed,
  canUseTableAction,
  selectionText,
  focus: () => editor.value?.commands.focus(),
  composing: () => editor.value?.view.composing ?? false,
  markdown: () => contentError.value ? undefined : editor.value?.getMarkdown(),
})
</script>

<template>
  <NoteFindBar v-if="editor && findOpen" ref="findBar" :editor="editor" :editable="editable && !contentError" @close="closeFind"/>
  <details v-if="outlineOpen" class="note-outline" open>
    <summary>标题目录</summary>
    <div v-if="outline.length" class="note-outline-links">
      <button v-for="heading in outline" :key="heading.position" type="button" class="text-button"
        :style="{ '--heading-indent': (heading.level - 1) + 'rem' }" @click="jumpToHeading(heading.position)">{{ heading.label }}</button>
    </div>
    <p v-else class="muted">当前笔记没有标题。</p>
  </details>
  <p v-if="contentError" class="error-text" role="alert">正文包含无法读取的格式，编辑已暂停。</p>
  <input ref="imagePicker" type="file" :accept="imageMimeTypes.join(',')" hidden multiple @change="onImageSelected">
  <!-- Tiptap can move or detach these tools. Keep Vue's conditional roots in place. -->
  <div v-if="editor && editable && !contentError && dragEnabled" class="editor-floating-tool">
    <DragHandle :editor="editor">
      <span class="note-drag-handle" title="拖动段落"><UiIcon name="drag"/></span>
    </DragHandle>
  </div>
  <div v-if="editor && editable && !contentError" class="editor-floating-tool">
    <BubbleMenu :editor="editor" :options="{ placement: 'bottom-start', offset: 8 }" class="note-selection-tools">
      <button v-for="[id, label] in bubbleTools" :key="id" type="button" class="format-button"
        :aria-label="label + '（选区）'" :title="label" :aria-pressed="pressed(id)"
        @mousedown.prevent @click="apply(id)"><UiIcon :name="id"/></button>
    </BubbleMenu>
  </div>
  <EditorContent :editor="editor" class="note-body rich-note-editor"/>
  <output v-if="wordCountOpen" class="note-word-count">{{ wordCount }}</output>
</template>
