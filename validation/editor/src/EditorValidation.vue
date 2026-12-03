<script setup lang="ts">
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { ref } from 'vue'
import {
  draftKey, editorExtensions, readDraft, restoreEditorDocument, runEditorProbe, starterContent, type ProbeResult,
} from './editor'

const message = ref('')
const isComposing = ref(false)
const compositions = ref(0)
const imageInput = ref<HTMLInputElement | null>(null)
const latex = ref('x^2 + y^2 = z^2')
const mathMode = ref<'inline' | 'block'>('inline')
const linkUrl = ref('')
const result = ref<ProbeResult[]>([])
const output = ref('')
const outputType = ref<'json' | 'md'>('json')

function startingContent() {
  try {
    return readDraft() ?? starterContent
  } catch {
    message.value = '无法读取上次保存的草稿，已打开示例。'
    return starterContent
  }
}

const editor = useEditor({
  content: startingContent(),
  extensions: editorExtensions(),
  editorProps: { attributes: { role: 'textbox', 'aria-label': '笔记正文', 'aria-multiline': 'true' } },
  onContentError: () => { message.value = '文档包含当前编辑器不支持的内容。' },
})

function finishComposition() {
  isComposing.value = false
  compositions.value += 1
}

function saveDraft() {
  if (!editor.value || isComposing.value || editor.value.view.composing) {
    message.value = '请先确认输入法候选词。'
    return
  }
  try {
    localStorage.setItem(draftKey, JSON.stringify({ version: 1, content: editor.value.getJSON() }))
    message.value = 'JSON 草稿已保存。可以重载或关闭后重新打开。'
  } catch {
    message.value = '保存失败。请检查本机浏览器存储是否可用，以及图片是否过大。'
  }
}

function reloadDraft() {
  if (!editor.value || isComposing.value || editor.value.view.composing) {
    message.value = '请先确认输入法候选词。'
    return
  }
  try {
    const saved = readDraft()
    if (!saved) {
      message.value = '还没有已保存的草稿。'
      return
    }
    if (!restoreEditorDocument(editor.value, saved)) {
      message.value = '草稿无法重载。当前编辑内容仍在。'
      return
    }
    message.value = '已从本机 JSON 草稿重载。'
  } catch {
    message.value = '草稿无法重载。当前编辑内容仍在。'
  }
}

function insertMath() {
  const value = latex.value.trim()
  if (!editor.value || !value) return
  const chain = editor.value.chain().focus()
  const options = { latex: value }
  const inserted = mathMode.value === 'inline'
    ? chain.insertInlineMath(options).run()
    : chain.insertBlockMath(options).run()
  if (!inserted) message.value = '当前位置无法插入该公式。'
}

function insertLink() {
  if (!editor.value) return
  const value = linkUrl.value.trim()
  let url: URL
  try {
    url = new URL(value)
  } catch {
    message.value = '请输入完整的 HTTP 或 HTTPS 地址。'
    return
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    message.value = '请输入完整的 HTTP 或 HTTPS 地址。'
    return
  }
  if (editor.value.state.selection.empty) {
    message.value = '请先在正文中选中要添加链接的文字。'
    editor.value.commands.focus()
    return
  }
  editor.value.chain().focus().setLink({ href: url.href }).run()
  message.value = '已添加链接。'
}

async function insertImage(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 1024 * 1024) {
    message.value = '请选择不超过 1 MiB 的 PNG、JPEG、WebP 或 GIF。'
    return
  }
  try {
    const src = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    })
    if (!editor.value?.chain().focus().setImage({ src, alt: file.name }).run()) {
      message.value = '当前位置无法插入图片。'
      return
    }
    message.value = '已插入本地图片。保存草稿后可关闭窗口再打开检查。'
  } catch {
    message.value = '无法读取所选图片。'
  }
}

function preview(format: 'json' | 'md') {
  if (!editor.value) return
  outputType.value = format
  try {
    output.value = format === 'md' ? editor.value.getMarkdown() : JSON.stringify(editor.value.getJSON(), null, 2)
  } catch {
    output.value = ''
    message.value = '导出失败，请保留当前 JSON 草稿。'
  }
}

function download() {
  const content = new Blob([output.value], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(content)
  const link = document.createElement('a')
  link.href = url
  link.download = 'JotLite-A04.' + outputType.value
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function runChecks() {
  result.value = []
  try {
    result.value = runEditorProbe()
    message.value = '已检查样例 JSON 重载与 Markdown 往返。'
  } catch (error) {
    message.value = '自检失败：' + (error instanceof Error ? error.message : String(error))
  }
}
</script>

<template>
  <main class="lab">
    <header class="lab-head">
      <div><span class="brand">JotLite</span><h1>编辑器验证</h1></div>
      <button class="primary" @click="runChecks">运行自检</button>
    </header>

    <article class="sheet">
      <div class="toolbar" role="group" aria-label="富文本格式">
        <button aria-label="一级标题" @mousedown.prevent @click="editor?.chain().focus().toggleHeading({ level: 1 }).run()">H1</button>
        <button aria-label="二级标题" @mousedown.prevent @click="editor?.chain().focus().toggleHeading({ level: 2 }).run()">H2</button>
        <button aria-label="三级标题" @mousedown.prevent @click="editor?.chain().focus().toggleHeading({ level: 3 }).run()">H3</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleBold().run()"><b>加粗</b></button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleItalic().run()"><i>斜体</i></button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleBulletList().run()">无序列表</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleOrderedList().run()">有序列表</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleTaskList().run()">清单</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleBlockquote().run()">引用</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleCode().run()">行内代码</button>
        <button @mousedown.prevent @click="editor?.chain().focus().toggleCodeBlock().run()">代码块</button>
        <button @mousedown.prevent @click="editor?.chain().focus().setHorizontalRule().run()">分隔线</button>
        <button @click="imageInput?.click()">本地图片</button>
        <input ref="imageInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="insertImage">
      </div>

      <div @compositionstart="isComposing = true" @compositionend="finishComposition">
        <EditorContent :editor="editor" />
      </div>

      <div class="editor-foot">
        <div>输入法组合结束 {{ compositions }} 次<span v-if="isComposing"> · 正在组字</span></div>
        <button @click="reloadDraft">重载 JSON</button>
        <button class="primary" @click="saveDraft">保存 JSON</button>
      </div>
    </article>

    <div class="inserts">
      <form @submit.prevent="insertLink">
        <label for="link-url">链接地址</label>
        <input id="link-url" v-model="linkUrl" placeholder="https://example.com">
        <button>插入链接</button>
      </form>
      <form @submit.prevent="insertMath">
        <label for="latex">LaTeX</label>
        <input id="latex" v-model="latex">
        <select v-model="mathMode" aria-label="公式类型"><option value="inline">行内</option><option value="block">独立块</option></select>
        <button>插入公式</button>
      </form>
    </div>

    <p class="status" role="status">{{ message }}</p>

    <section class="inspection">
      <div class="actions">
        <button @click="preview('json')">查看 JSON</button>
        <button @click="preview('md')">查看 Markdown</button>
        <button v-if="output" @click="download">下载 {{ outputType === 'md' ? 'Markdown' : 'JSON' }}</button>
      </div>
      <textarea v-if="output" :value="output" readonly :aria-label="outputType === 'md' ? 'Markdown 导出' : 'JSON 导出'"></textarea>
      <ul v-if="result.length" class="results">
        <li v-for="item in result" :key="item.label"><span :class="{ passed: item.passed }">{{ item.passed ? '通过' : '有差异' }}</span>{{ item.label }}</li>
      </ul>
    </section>
  </main>
</template>
