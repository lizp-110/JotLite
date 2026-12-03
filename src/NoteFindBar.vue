<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { createSearchRegex, FindAndReplacePluginKey } from '@tiptap/extension-find-and-replace'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ editor: Editor; editable: boolean }>()
const emit = defineEmits<{ close: [] }>()
const searchField = useTemplateRef('searchField')
const replaceField = useTemplateRef('replaceField')
const term = ref('')
const replacement = ref('')
const showReplace = ref(false)
const caseSensitive = ref(false)
const wholeWord = ref(false)
const useRegex = ref(false)
const matches = computed(() => FindAndReplacePluginKey.getState(props.editor.state))
const invalidPattern = computed(() => useRegex.value && term.value.length > 0 && !createSearchRegex(
  term.value, { caseSensitive: caseSensitive.value, useRegex: true, wholeWord: false },
))
const count = computed(() => invalidPattern.value ? '正则表达式无效或不受支持'
  : term.value ? `${matches.value?.currentIndex == null ? 0 : matches.value.currentIndex + 1} / ${matches.value?.results.length ?? 0}` : '')

function scrollToMatch() {
  const state = FindAndReplacePluginKey.getState(props.editor.state)
  const result = state?.currentIndex == null ? undefined : state.results[state.currentIndex]
  if (!result) return
  const dom = props.editor.view.domAtPos(result.from).node
  const element = dom instanceof HTMLElement ? dom : dom.parentElement
  element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function updateSearch() {
  props.editor.commands.setSearchTerm(term.value)
}
watch(term, updateSearch)
watch(() => matches.value?.searchTerm, scrollToMatch)

function navigate(previous = false) {
  const commands = props.editor.commands
  if (previous) commands.goToPreviousResult()
  else commands.goToNextResult()
  scrollToMatch()
}

function replace(all: boolean) {
  if (!props.editable) return
  if (all) props.editor.commands.replaceAll()
  else props.editor.commands.replace()
  scrollToMatch()
}

async function open(replaceMode: boolean, selected: string) {
  if (!term.value && selected && !selected.includes('\n')) {
    term.value = selected
  }
  if (replaceMode && props.editable) {
    showReplace.value = true
    if (term.value) {
      await nextTick()
      replaceField.value?.select()
      return
    }
  }
  searchField.value?.select()
}

defineExpose({ open })
</script>

<template>
  <section class="note-find-bar" aria-label="正文查找替换" @keydown.esc.stop.prevent="emit('close')">
    <div class="note-find-row">
      <input ref="searchField" v-model="term" aria-label="查找文字" placeholder="查找当前笔记"
        :aria-invalid="invalidPattern || undefined"
        @keydown.enter.prevent="navigate($event.shiftKey)">
      <span class="note-find-count" aria-live="polite">{{ count }}</span>
      <button type="button" class="icon-button" aria-label="上一个匹配" :disabled="!matches?.results.length" @click="navigate(true)">↑</button>
      <button type="button" class="icon-button" aria-label="下一个匹配" :disabled="!matches?.results.length" @click="navigate()">↓</button>
      <button v-if="editable" type="button" class="text-button" :aria-expanded="showReplace"
        @click="showReplace = !showReplace">替换</button>
      <button type="button" class="icon-button" aria-label="关闭查找" @click="emit('close')">×</button>
    </div>
    <div v-if="editable && showReplace" class="note-find-row">
      <input ref="replaceField" v-model="replacement" aria-label="替换为" placeholder="替换为"
        @input="editor.commands.setReplaceTerm(replacement)" @keydown.enter.prevent="replace(false)">
      <button type="button" class="text-button" :disabled="!matches?.results.length" @click="replace(false)">替换当前</button>
      <button type="button" class="text-button" :disabled="!matches?.results.length" @click="replace(true)">全部替换</button>
    </div>
    <div class="note-find-options">
      <label><input v-model="caseSensitive" type="checkbox" @change="editor.commands.setCaseSensitive(caseSensitive); scrollToMatch()"> 区分大小写</label>
      <label><input v-model="wholeWord" type="checkbox" :disabled="useRegex" @change="editor.commands.setWholeWord(wholeWord); scrollToMatch()"> 全词匹配</label>
      <label><input v-model="useRegex" type="checkbox" @change="editor.commands.setUseRegex(useRegex); scrollToMatch()"> 正则表达式</label>
    </div>
  </section>
</template>
